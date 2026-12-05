"""Subscription previews reveal no free-text phones; providers are always mocked."""
from types import SimpleNamespace
from types import ModuleType
import sys

import pytest

from app.services import subscription_matcher, transport_matcher
from app.services.mari import public_listing


def listing():
    return SimpleNamespace(id=7, from_city='Тбилиси +995599123456', to_city='ბათუმი 577 12 34 56',
        truck_type='tent', capacity_kg=2500, weight_kg=2500, price=900, price_gel=900,
        price_usd=None, scope='local',
        cargo_desc='Груз <b>важный</b> ' + 'x' * 60 + ' 599123456',
        notes='მანქანა <b>სუფთა</b> ' + 'x' * 60 + ' 599123456')


@pytest.mark.parametrize('transport', [False, True])
def test_mari_public_card_masks_customer_entered_route_text(transport):
    row = listing()
    value = public_listing(row, transport)
    assert value['from'] == 'Тбилиси •••'
    assert value['to'] == 'ბათუმი •••'
    assert value['kg'] == 2500 and value['price'] == 900
    assert row.from_city.endswith('+995599123456')


@pytest.mark.asyncio
@pytest.mark.parametrize('module', [subscription_matcher, transport_matcher])
async def test_telegram_subscription_preview_masks_before_truncation(module, monkeypatch):
    row, sent = listing(), []
    row.notes = row.cargo_desc = 'x' * 77 + '599123456'
    monkeypatch.setenv('CAUCASHUB_TG_BOT_TOKEN', 'synthetic-provider-not-used')
    class FakeClient:
        def __init__(self, **kwargs):
            pass
        async def __aenter__(self):
            return self
        async def __aexit__(self, *args):
            pass
        async def post(self, url, json):
            sent.append(json)
            return SimpleNamespace(status_code=200)
    import httpx
    monkeypatch.setattr(httpx, 'AsyncClient', FakeClient)
    assert await module._send_tg_notification('synthetic-chat', row)
    text = sent[0]['text']
    assert sent[0]['chat_id'] == 'synthetic-chat'
    assert '995599' not in text and '577 12' not in text and '599123' not in text
    assert '_' + 'x' * 77 + '•••_' in text
    assert row.notes.endswith('599123456') and row.cargo_desc.endswith('599123456')


@pytest.mark.asyncio
@pytest.mark.parametrize('module,lang', [(subscription_matcher, None), (transport_matcher, 'ru'), (transport_matcher, 'ka')])
async def test_email_subscription_preview_masks_subject_and_escapes_text(module, lang, monkeypatch):
    row, sent = listing(), []
    row.notes = row.cargo_desc = 'x' * 97 + '599123456'
    async def fake_send(recipient, subject, html):
        sent.append((recipient, subject, html))
        return True
    email_service = ModuleType('app.services.email_service')
    email_service.send_email = fake_send
    monkeypatch.setitem(sys.modules, 'app.services.email_service', email_service)
    kwargs = {'lang': lang} if module is transport_matcher else {}
    assert await module._send_email_notification('recipient@example.test', row, **kwargs)
    recipient, subject, html = sent[0]
    assert recipient == 'recipient@example.test'
    for text in (subject, html):
        assert '995599' not in text and '577 12' not in text and '599123' not in text
        assert '•••' in text
    assert 'x' * 97 + '•••' in html
    assert '900' in html and row.notes.endswith('599123456')


@pytest.mark.asyncio
@pytest.mark.parametrize('module', [subscription_matcher, transport_matcher])
async def test_email_preview_does_not_interpret_encoded_or_html_contacts(module, monkeypatch):
    row, sent = listing(), []
    row.notes = row.cargo_desc = '<b>phone</b> &#53;&#57;&#57;&#49;&#50;&#51;&#52;&#53;&#54;'
    async def fake_send(recipient, subject, html):
        sent.append(html)
    email_service = ModuleType('app.services.email_service')
    email_service.send_email = fake_send
    monkeypatch.setitem(sys.modules, 'app.services.email_service', email_service)
    assert await module._send_email_notification('recipient@example.test', row)
    assert '<b>' not in sent[0] and '&lt;b&gt;' in sent[0]
    assert '&#53;' not in sent[0] and '&amp;#53;' in sent[0]
