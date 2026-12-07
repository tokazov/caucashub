"""Real participant HTTP, synthetic catalogues and disposable SQLite/PostgreSQL."""
import asyncio
import copy
import io
import json
import re

import pytest
import pytest_asyncio
from pypdf import PdfReader
from sqlalchemy import func, select, update

from app.models.deal import Deal
from app.models.deal_act_archive import DealActArchive
from app.models.legal import PlatformLegalAcceptance, OrderAgreementVersion, OrderAgreementConfirmation
from app.models.load import Load
from app.models.transport_request import TransportRequest
from app.models.user import User
from app.routers import legal, users
from app.services import legal_catalog
from tests.test_publication_journeys import journey, cargo  # noqa: F401
from tests.test_deal_completion_http import accepted_deal, confirm, outsider
from tests.test_document_requisites import confirm_names, NAMES

pytestmark = pytest.mark.asyncio


def synthetic_bundle(status='draft'):
    return {'schema_version': 1, 'status': status, 'bundle_version': 'synthetic-v1',
        'effective_at': '2026-12-07' if status == 'published' else None,
        'international_processing': {'review_status': 'confirmed',
            'legal_basis_and_safeguards': 'Synthetic test grounds; never a production approval.'},
        'operator': {'legal_name_ka': 'შპს სატესტო პლატფორმა', 'legal_name_ru': 'Тестовый оператор',
            'identification_code': '000000000', 'address_ka': 'სატესტო მისამართი',
            'address_ru': 'Тестовый адрес', 'contact_email': 'operator@example.test', 'contact_phone': '+995555000000'},
        'payment_model': {'shipment_payment': 'direct_between_parties', 'platform_fee_mode': 'free_pilot',
            'description': {'ru': 'Тест: прямой расчёт сторон.', 'ge': 'ტესტი: მხარეთა პირდაპირი ანგარიშსწორება.'}},
        'documents': {kind: {'version': kind + '-v1', 'title': {'ru': 'Тест ' + kind, 'ge': 'ტესტი ' + kind},
            'body': {'ru': 'Синтетические условия для теста.\n\nНикакой подписи не приписываем.',
                     'ge': 'სინთეტიკური პირობები ტესტისთვის.'}} for kind in ('terms', 'privacy', 'order_terms')}}


@pytest.fixture(autouse=True)
def bundle_file(tmp_path, monkeypatch):
    path = tmp_path / 'bundle.json'
    path.write_text(json.dumps(synthetic_bundle(), ensure_ascii=False), encoding='utf-8')
    monkeypatch.setattr(legal_catalog, 'BUNDLE_PATH', path)
    return path


@pytest_asyncio.fixture
async def context(journey, bundle_file):
    app = journey['client']._transport.app
    app.include_router(legal.router)
    app.include_router(users.router, prefix='/api/users')
    journey['bundle_file'] = bundle_file
    yield journey


async def publish(context, *, accept=True):
    context['bundle_file'].write_text(json.dumps(synthetic_bundle('published'), ensure_ascii=False), encoding='utf-8')
    if accept:
        for role in ('shipper', 'carrier'):
            await agree(context, role)


def acceptance(catalog):
    docs = {item['type']: item for item in catalog['documents']}
    return {'terms_version': docs['terms']['version'], 'terms_sha256': docs['terms']['sha256'],
            'terms_accepted': True, 'privacy_version': docs['privacy']['version'],
            'privacy_sha256': docs['privacy']['sha256'], 'privacy_acknowledged': True, 'locale': 'ge'}


async def agree(context, role):
    client = context['client']
    catalog = (await client.get('/api/legal/catalog')).json()
    response = await client.post('/api/legal/accept', json=acceptance(catalog), headers=context['headers'][role])
    assert response.status_code == 200, response.text
    assert response.json()['required'] is False
    return response


async def count(context, model):
    async with context['sessions']() as db:
        return (await db.execute(select(func.count()).select_from(model))).scalar_one()


async def make_order(context, deal_id, role='shipper', **changes):
    body = {'agreed_price': '525.00', 'currency': 'GEL', 'payment_conditions': 'Безналичный расчёт после доставки.'}
    response = await context['client'].post(f'/api/deals/{deal_id}/order',
        headers=context['headers'][role], json={**body, **changes})
    assert response.status_code == 200, response.text
    return response.json()['order']


async def sign(context, deal_id, order, role='shipper', **changes):
    return await context['client'].post(f'/api/deals/{deal_id}/order/confirm',
        headers=context['headers'][role], json={'version': order['version'], 'sha256': order['sha256'],
            'authority_confirmed': True, **changes})


async def ready(context, source='cargo'):
    await publish(context)
    await confirm_names(context)
    deal_id = await accepted_deal(context, source)
    return deal_id, await make_order(context, deal_id)


async def test_draft_is_inert_and_never_manufactures_legacy_consent(context):
    catalog = (await context['client'].get('/api/legal/catalog')).json()
    assert catalog['documents'] == [] and 'operator' not in catalog and 'payment_model' not in catalog
    assert catalog['operator_information_published'] is False
    status = await context['client'].get('/api/legal/status', headers=context['headers']['shipper'])
    assert status.json()['enabled'] is False and status.json()['required'] is False
    assert await count(context, PlatformLegalAcceptance) == 0
    deal_id = await accepted_deal(context, 'cargo')
    await publish(context)
    async with context['sessions']() as db:
        assert (await db.get(Deal, deal_id)).legal_workflow_required is False
    # Existing service and delivery are not converted to retrospective contracts.
    assert (await context['client'].post(f'/api/deals/{deal_id}/confirm', headers=context['headers']['shipper'])).status_code == 200
    denied = await context['client'].post(f'/api/deals/{deal_id}/order', headers=context['headers']['shipper'],
        json={'agreed_price': 500, 'currency': 'GEL', 'payment_conditions': 'Тест'})
    assert denied.status_code == 409 and denied.json()['detail']['code'] == 'order_not_required'


async def test_draft_operator_information_does_not_publish_contracts_or_enable_consent_gates(context):
    bundle = synthetic_bundle()
    bundle.update(public_operator_information=True, effective_at=None)
    bundle['international_processing'] = {'review_status': 'pending_operator_confirmation',
                                          'legal_basis_and_safeguards': ''}
    context['bundle_file'].write_text(json.dumps(bundle, ensure_ascii=False), encoding='utf-8')
    client, headers = context['client'], context['headers']
    result = await client.get('/api/legal/catalog')
    assert result.status_code == 200, result.text
    public = result.json()
    assert public['operator_information_published'] is True
    assert public['enabled'] is False and public['status'] == 'draft' and public['documents'] == []
    assert not {'operator', 'payment_model', 'international_processing'} & set(public)
    assert 'Синтетические условия' not in result.text and '000000000' not in result.text
    status = (await client.get('/api/legal/status', headers=headers['shipper'])).json()
    assert status['required'] is False and status['enabled'] is False
    # Even an explicit request must not manufacture acceptance of draft terms.
    posted = await client.post('/api/legal/accept', headers=headers['shipper'],
                               json=acceptance(legal_catalog.load_catalog()))
    assert posted.status_code == 200 and posted.json()['enabled'] is False
    assert await count(context, PlatformLegalAcceptance) == 0
    deal_id = await accepted_deal(context, 'cargo')
    async with context['sessions']() as db:
        assert (await db.get(Deal, deal_id)).legal_workflow_required is False
    assert await count(context, PlatformLegalAcceptance) == 0


async def test_malformed_public_operator_information_fails_closed_without_publishing_draft(context):
    valid = synthetic_bundle()
    valid['public_operator_information'] = True
    mutations = [('operator', key) for key in valid['operator']]
    mutations.extend([('description', 'ru'), ('description', 'ge')])
    for category, key in mutations:
        bundle = copy.deepcopy(valid)
        if category == 'operator':
            bundle['operator'][key] = ''
        else:
            bundle['payment_model']['description'][key] = ''
        context['bundle_file'].write_text(json.dumps(bundle, ensure_ascii=False), encoding='utf-8')
        response = await context['client'].get('/api/legal/catalog')
        assert response.status_code == 503, (category, key, response.text)
        assert response.json()['detail']['code'] == 'legal_configuration_unavailable'
    for invalid in ('true', 1, None):
        bundle = copy.deepcopy(valid)
        bundle['public_operator_information'] = invalid
        context['bundle_file'].write_text(json.dumps(bundle, ensure_ascii=False), encoding='utf-8')
        assert (await context['client'].get('/api/legal/catalog')).status_code == 503
    assert await count(context, PlatformLegalAcceptance) == 0


async def test_server_requires_exact_explicit_terms_and_separate_privacy_ack(context):
    await publish(context, accept=False)
    client, headers = context['client'], context['headers']['shipper']
    blocked = await client.post('/api/loads/', headers=headers, json=cargo())
    assert blocked.status_code == 409 and blocked.json()['detail']['code'] == 'platform_legal_acceptance_required'
    body = acceptance((await client.get('/api/legal/catalog')).json())
    for changed in ({'terms_accepted': False}, {'privacy_acknowledged': False}, {'terms_sha256': '0' * 64}):
        result = await client.post('/api/legal/accept', headers=headers, json={**body, **changed})
        assert result.status_code == 409
    assert await count(context, PlatformLegalAcceptance) == 0
    await agree(context, 'shipper')
    await agree(context, 'shipper')
    assert await count(context, PlatformLegalAcceptance) == 2
    async with context['sessions']() as db:
        records = list((await db.execute(select(PlatformLegalAcceptance))).scalars())
        assert {item.document_type for item in records} == {'terms', 'privacy'}
        assert all(item.accepted_at and item.locale == 'ge' and item.snapshot['sha256'] == item.content_sha256 for item in records)
    changed = synthetic_bundle('published')
    changed['documents']['terms']['body']['ru'] += ' Новая редакция.'
    context['bundle_file'].write_text(json.dumps(changed, ensure_ascii=False), encoding='utf-8')
    assert (await client.get('/api/legal/status', headers=headers)).json()['required'] is True
    assert (await client.post('/api/legal/accept', headers=headers, json=body)).status_code == 409
    assert await count(context, PlatformLegalAcceptance) == 2


async def test_registration_is_atomic_with_current_document_acceptance(context):
    await publish(context, accept=False)
    client = context['client']
    body = {'email': 'new@example.test', 'password': 'JourneyTest39!', 'phone': '+995599888888',
            'company_name': 'New synthetic participant', 'role': 'shipper'}
    assert (await client.post('/api/auth/register', json=body)).status_code == 409
    assert await count(context, User) == 2
    body['legal_acceptance'] = acceptance((await client.get('/api/legal/catalog')).json())
    response = await client.post('/api/auth/register', json=body)
    assert response.status_code == 200, response.text
    assert await count(context, PlatformLegalAcceptance) == 2
    headers = {'Authorization': 'Bearer ' + response.json()['token']}
    assert (await client.get('/api/legal/status', headers=headers)).json()['required'] is False


@pytest.mark.parametrize('source', ['cargo', 'transport'])
async def test_two_parties_confirm_one_snapshot_before_progress_and_act(context, source):
    deal_id, order = await ready(context, source)
    assert order['status'] == 'draft' and order['confirmations'] == []
    assert order['payload']['cargo']['weight_kg'] == 3000
    assert order['payload']['parties']['shipper']['legal_name_ka'] == NAMES['shipper']
    client = context['client']
    for endpoint, body in ((f'/api/deals/{deal_id}/confirm', None),
                           (f'/api/deals/{deal_id}/status', {'status': 'loading'})):
        result = await client.post(endpoint, headers=context['headers']['carrier'], json=body)
        assert result.status_code == 409 and result.json()['detail']['code'] == 'order_confirmation_required'
    assert (await sign(context, deal_id, order, authority_confirmed=False)).status_code == 422
    assert (await sign(context, deal_id, order)).json()['order']['status'] == 'partially_confirmed'
    assert (await client.post(f'/api/deals/{deal_id}/confirm', headers=context['headers']['carrier'])).status_code == 409
    both = await sign(context, deal_id, order, 'carrier')
    assert both.status_code == 200 and both.json()['order']['status'] == 'confirmed'
    assert len(both.json()['order']['confirmations']) == 2
    assert (await sign(context, deal_id, order, 'carrier')).status_code == 200
    assert await count(context, OrderAgreementConfirmation) == 2
    assert (await client.post(f'/api/deals/{deal_id}/status', headers=context['headers']['carrier'], json={'status': 'loading'})).status_code == 200
    for role in ('shipper', 'carrier'):
        await confirm(context, role, deal_id)
    pdf = await client.get(f'/api/deals/{deal_id}/act.pdf?lang=ge', headers=context['headers']['shipper'])
    assert pdf.status_code == 200, pdf.text
    text = '\n'.join(page.extract_text() for page in PdfReader(io.BytesIO(pdf.content)).pages)
    assert NAMES['shipper'] in text and '525' in text and '3000' in text
    assert await count(context, DealActArchive) == 1


async def test_revisions_are_immutable_and_stale_confirmation_cannot_sign_new_terms(context):
    deal_id, first = await ready(context)
    assert (await sign(context, deal_id, first)).status_code == 200
    second = await make_order(context, deal_id, 'carrier', agreed_price='650.00')
    assert second['version'] == 2 and second['confirmations'] == [] and second['sha256'] != first['sha256']
    stale = await sign(context, deal_id, first)
    assert stale.status_code == 409 and stale.json()['detail']['code'] == 'order_version_changed'
    original = await context['client'].get(f'/api/deals/{deal_id}/order?version=1', headers=context['headers']['shipper'])
    assert original.json()['order']['payload'] == first['payload']
    assert original.json()['order']['status'] == 'partially_confirmed' and original.json()['order']['can_confirm'] is False
    assert await count(context, OrderAgreementVersion) == 2
    assert await count(context, OrderAgreementConfirmation) == 1


async def test_snapshot_and_issued_act_survive_profile_and_source_edits(context):
    deal_id, order = await ready(context)
    for role in ('shipper', 'carrier'):
        assert (await sign(context, deal_id, order, role)).status_code == 200
    async with context['sessions']() as db:
        deal = await db.get(Deal, deal_id)
        await db.execute(update(Load).where(Load.id == deal.load_id).values(cargo_desc='Changed later', weight_kg=9000, from_city='Changed route'))
        await db.execute(update(User).where(User.id.in_([deal.shipper_id, deal.carrier_id])).values(legal_name_ka='შპს შეცვლილი სახელი', legal_name_ka_confirmed_at=None, inn='000000001'))
        await db.commit()
    for role in ('shipper', 'carrier'):
        await confirm(context, role, deal_id)
    headers = context['headers']['shipper']
    first = await context['client'].get(f'/api/deals/{deal_id}/act.pdf', headers=headers)
    assert first.status_code == 200, first.text
    text = '\n'.join(page.extract_text() for page in PdfReader(io.BytesIO(first.content)).pages)
    assert NAMES['shipper'] in text and 'Changed later' not in text
    assert not re.search(r'(?<!\d)9\s?000(?:[.,]0)?\s*кг', text)
    async with context['sessions']() as db:
        archived = await db.get(DealActArchive, deal_id)
        assert archived.payload['document']['weight_kg'] == 3000
    again = await context['client'].get(f'/api/deals/{deal_id}/act.pdf', headers=headers)
    assert first.content == again.content
    exported = await context['client'].get('/api/deals/export?format=csv', headers=headers)
    assert exported.status_code == 200 and NAMES['shipper'] in exported.text and 'Changed later' not in exported.text
    current = (await context['client'].get('/api/deals/my', headers=headers)).json()['deals'][0]
    assert current['document_readiness']['ready'] is True and current['order_agreement']['status'] == 'confirmed'


async def test_private_access_and_pdf_show_real_confirmation_status(context):
    other = await outsider(context)
    deal_id, order = await ready(context)
    client = context['client']
    for suffix in ('order', 'order.pdf'):
        assert (await client.get(f'/api/deals/{deal_id}/{suffix}', headers=other)).status_code == 404
        assert (await client.get(f'/api/deals/{deal_id}/{suffix}')).status_code == 403
    pdf = await client.get(f'/api/deals/{deal_id}/order.pdf?lang=ge&version=1', headers=context['headers']['shipper'])
    assert pdf.status_code == 200 and pdf.headers['cache-control'] == 'private, no-store'
    text = '\n'.join(page.extract_text() for page in PdfReader(io.BytesIO(pdf.content)).pages)
    assert order['sha256'] in text and NAMES['shipper'] in text and 'პროექტი' in text
    assert await count(context, OrderAgreementConfirmation) == 0
    assert (await sign(context, deal_id, order)).status_code == 200
    single = await client.get(f'/api/deals/{deal_id}/order.pdf?lang=ru', headers=context['headers']['shipper'])
    assert 'Подтверждено одной стороной' in '\n'.join(page.extract_text() for page in PdfReader(io.BytesIO(single.content)).pages)


async def test_corrupt_snapshot_fails_closed_and_never_creates_confirmation(context):
    deal_id, order = await ready(context)
    async with context['sessions']() as db:
        saved = await db.get(OrderAgreementVersion, order['id'])
        corrupt = copy.deepcopy(saved.snapshot)
        corrupt['financial']['agreed_price'] = '1.00'
        saved.snapshot = corrupt
        await db.commit()
    response = await sign(context, deal_id, order)
    assert response.status_code == 500 and response.json()['detail']['code'] == 'order_snapshot_unavailable'
    assert await count(context, OrderAgreementConfirmation) == 0


async def test_late_commit_failure_rolls_back_confirmation_and_price_without_private_error(context, monkeypatch):
    deal_id, order = await ready(context)
    assert (await sign(context, deal_id, order, 'shipper')).status_code == 200
    from sqlalchemy.ext.asyncio import AsyncSession
    from sqlalchemy.exc import OperationalError
    original = AsyncSession.commit
    async def fail_commit(session):
        raise OperationalError('synthetic SQL', {'private': 'do-not-expose-snapshot'}, Exception('synthetic failure'))
    monkeypatch.setattr(AsyncSession, 'commit', fail_commit)
    failed = await sign(context, deal_id, order, 'carrier')
    assert failed.status_code == 503 and failed.json()['detail']['code'] == 'legal_operation_unavailable'
    assert 'do-not-expose' not in failed.text
    monkeypatch.setattr(AsyncSession, 'commit', original)
    assert await count(context, OrderAgreementConfirmation) == 1
    async with context['sessions']() as db:
        assert (await db.get(Deal, deal_id)).agreed_price == 500
    assert (await sign(context, deal_id, order, 'carrier')).json()['order']['status'] == 'confirmed'
    assert await count(context, OrderAgreementConfirmation) == 2


async def test_all_new_commercial_entrypoints_enforce_server_acceptance(context):
    client, headers = context['client'], context['headers']
    load = await client.post('/api/loads/', headers=headers['shipper'], json={**cargo(), 'cargo_desc': 'Test'})
    load_id = load.json()['id']
    response = await client.post(f'/api/responses/load/{load_id}', headers=headers['carrier'], json={'price': 500})
    response_id = response.json()['response_id']
    offer_body = {'from_city': 'Тбилиси', 'to_city': 'Батуми', 'truck_type': 'ref',
                  'capacity_kg': 10000, 'available_from': cargo()['load_date'], 'price': 500}
    offer = await client.post('/api/transport/', headers=headers['carrier'], json=offer_body)
    offer_id = offer.json()['offer']['id']
    request_body = {'cargo_description': 'Test', 'weight_kg': 3000}
    requested = await client.post(f'/api/transport/{offer_id}/request', headers=headers['shipper'], json=request_body)
    request_id = requested.json()['request']['id']
    await publish(context, accept=False)
    attempts = [('/api/loads/', 'shipper', cargo()), ('/api/transport/', 'carrier', offer_body),
        (f'/api/responses/load/{load_id}', 'carrier', {'price': 500}),
        (f'/api/transport/{offer_id}/request', 'shipper', request_body),
        (f'/api/responses/accept/{response_id}', 'shipper', None),
        (f'/api/transport-requests/{request_id}/accept', 'carrier', None),
        ('/api/deals/', 'shipper', {'load_id': load_id, 'carrier_id': None, 'response_id': response_id})]
    async with context['sessions']() as db:
        carrier = (await db.execute(select(User).where(User.email == 'carrier@example.test'))).scalar_one()
        attempts[-1][2]['carrier_id'] = carrier.id
    for path, role, body in attempts:
        result = await client.post(path, headers=headers[role], json=body)
        assert result.status_code == 409, (path, result.status_code, result.text)
        assert result.json()['detail']['code'] == 'platform_legal_acceptance_required'
    assert await count(context, Deal) == 0


async def test_concurrent_retries_create_one_revision_and_one_confirmation_per_party(context):
    deal_id, first = await ready(context)
    created = await asyncio.wait_for(asyncio.gather(make_order(context, deal_id), make_order(context, deal_id)), 20)
    assert {item['id'] for item in created} == {first['id']}
    signed = await asyncio.wait_for(asyncio.gather(sign(context, deal_id, first), sign(context, deal_id, first, 'carrier')), 20)
    assert all(response.status_code == 200 for response in signed)
    assert {response.json()['order']['status'] for response in signed} == {'partially_confirmed', 'confirmed'}
    assert await count(context, OrderAgreementVersion) == 1 and await count(context, OrderAgreementConfirmation) == 2
    replayed = await asyncio.wait_for(asyncio.gather(sign(context, deal_id, first), sign(context, deal_id, first)), 20)
    assert all(response.status_code == 200 for response in replayed)
    assert await count(context, OrderAgreementConfirmation) == 2


@pytest.mark.parametrize('change', ['date', 'processing', 'unfinished', 'reserved'])
async def test_published_configuration_requires_effective_date_and_actual_review(context, change):
    bundle = synthetic_bundle('published')
    if change == 'date':
        bundle['effective_at'] = '2026-02-30'
    elif change == 'processing':
        bundle['international_processing']['review_status'] = 'pending_operator_confirmation'
    elif change == 'unfinished':
        bundle['documents']['privacy']['body']['ge'] += ' ეს აბზაცი პროექტის დაუსრულებელი ნაწილია'
    else:
        bundle['documents']['terms']['operator'] = {'legal_name_ka': 'Must not override sealed metadata'}
    context['bundle_file'].write_text(json.dumps(bundle, ensure_ascii=False), encoding='utf-8')
    response = await context['client'].get('/api/legal/catalog')
    assert response.status_code == 503 and response.json()['detail']['code'] == 'legal_configuration_unavailable'
    assert await count(context, PlatformLegalAcceptance) == 0


async def test_mixed_script_mtavruli_name_remains_searchable_in_private_pdf(context):
    await publish(context)
    await confirm_names(context)
    mtavruli = 'ᲨᲞᲡ ᲡᲐᲢᲔᲡᲢᲝ ᲒᲐᲓᲐᲛᲖᲘᲓᲐᲕᲘ'
    saved = await context['client'].put('/api/users/me', headers=context['headers']['carrier'],
        json={'legal_name_ka': mtavruli, 'legal_name_ka_confirmed': True})
    assert saved.status_code == 200
    deal_id = await accepted_deal(context, 'cargo')
    order = await make_order(context, deal_id)
    for role in ('shipper', 'carrier'):
        assert (await sign(context, deal_id, order, role)).status_code == 200
    for language in ('ru', 'ge'):
        pdf = await context['client'].get(f'/api/deals/{deal_id}/order.pdf?lang={language}', headers=context['headers']['shipper'])
        assert pdf.status_code == 200
        text = '\n'.join(page.extract_text() for page in PdfReader(io.BytesIO(pdf.content)).pages)
        assert mtavruli in text and order['sha256'] in text


async def test_only_shipper_can_attest_missing_legacy_cargo_without_rewriting_request(context):
    await publish(context)
    await confirm_names(context)
    deal_id = await accepted_deal(context, 'transport')
    # Synthetic pre-validation request shape: missing fields remain in history.
    async with context['sessions']() as db:
        deal = await db.get(Deal, deal_id)
        request_id = deal.transport_request_id
        await db.execute(update(TransportRequest).where(TransportRequest.id == request_id).values(
            cargo_description=None, weight_kg=None))
        await db.commit()
    client, headers = context['client'], context['headers']
    view = (await client.get(f'/api/deals/{deal_id}/order', headers=headers['shipper'])).json()
    assert view['suggestions']['missing_fields'] == ['cargo_description', 'weight_kg']
    assert view['suggestions']['can_supply_missing_cargo'] is True
    body = {'agreed_price': 500, 'currency': 'GEL', 'payment_conditions': 'Тест',
            'cargo_description': '  Автомобиль как груз  ', 'weight_kg': 1500}
    carrier = await client.post(f'/api/deals/{deal_id}/order', headers=headers['carrier'], json=body)
    assert carrier.status_code == 403 and carrier.json()['detail']['code'] == 'order_cargo_shipper_required'
    response = await client.post(f'/api/deals/{deal_id}/order', headers=headers['shipper'], json=body)
    assert response.status_code == 200, response.text
    order = response.json()['order']
    assert order['payload']['cargo']['description'] == 'Автомобиль как груз'
    assert order['payload']['cargo']['weight_kg'] == 1500
    assert order['payload']['cargo']['attestation_user_id'] == order['payload']['parties']['shipper']['user_id']
    # Same exact request is a replay, not a new revision or a source edit.
    again = await client.post(f'/api/deals/{deal_id}/order', headers=headers['shipper'], json=body)
    assert again.json()['order']['id'] == order['id']
    revision = await make_order(context, deal_id, 'carrier', agreed_price=650)
    assert revision['payload']['cargo'] == order['payload']['cargo']
    async with context['sessions']() as db:
        original = await db.get(TransportRequest, request_id)
        assert original.cargo_description is None and original.weight_kg is None


@pytest.mark.parametrize('raw', ['NaN', 'Infinity', '-Infinity'])
async def test_nonfinite_price_is_safe_422_without_partial_snapshot(context, raw):
    await publish(context)
    await confirm_names(context)
    deal_id = await accepted_deal(context, 'cargo')
    result = await context['client'].post(f'/api/deals/{deal_id}/order', headers={
        **context['headers']['shipper'], 'Content-Type': 'application/json'},
        content='{"agreed_price":' + raw + ',"currency":"GEL","payment_conditions":"test"}')
    assert result.status_code == 422 and await count(context, OrderAgreementVersion) == 0
