"""Public listing text is masked; authenticated private originals are retained."""
from copy import deepcopy
import json

import pytest
import pytest_asyncio

from app.models.load import Load
from app.models.transport_offer import TransportOffer
from app.models.user import User
from app.services.public_location_text import redact_public_route_metadata
from app.services.public_text import PHONE_REDACTION
from tests.test_access_ownership import access, notification_db  # noqa: F401
from tests.test_publication_journeys import cargo


PHONE = '+995 (599) 12-34-56'
PHONE_LOCAL = '599 98 76 54'
NOTE = 'Доставка 3000 кг за 500 GEL; телефон ' + PHONE


def point():
    return {
        'kind': 'point', 'key': 'ge:fixture:987654321', 'label_mode': 'custom',
        'label': 'Ворота ' + PHONE, 'address': 'Тбилиси, улица Серго Закариадзе, 5; ' + PHONE_LOCAL,
        'country_iso': 'GE', 'lat': 41.70123456789, 'lon': 44.81234567891,
        'settlement_id': None, 'settlement_key': None,
        'aliases': ['Тбилиси', PHONE, PHONE_LOCAL],
        'name_ru': 'Склад ' + PHONE, 'name_ge': 'საწყობი ' + PHONE,
        'name_en': 'Warehouse ' + PHONE,
        'localized': {'ru': {'label': 'Склад ' + PHONE, 'address': 'Улица, 5; ' + PHONE_LOCAL},
                      'ka': {'label': 'საწყობი ' + PHONE, 'address': 'ქუჩა, 5; ' + PHONE_LOCAL}},
        'context': {'relation': 'nearby', 'names': {'ru': 'Рядом ' + PHONE, 'ka': 'ახლოს ' + PHONE_LOCAL},
                    'source': 'fixture', 'key': 'ge:context:987654321',
                    'country_iso': 'GE', 'distance_m': 125.5},
    }


def text_snapshot(row):
    fields = ('from_city', 'to_city', 'from_location', 'to_location')
    if isinstance(row, Load):
        fields += ('from_address', 'to_address', 'cargo_desc', 'payment_type')
    else:
        fields += ('notes',)
    return deepcopy({key: getattr(row, key) for key in fields})


@pytest_asyncio.fixture
async def privacy(access):
    async with access['sessions']() as db:
        for model, key, role in ((Load, 'load', 'shipper'), (TransportOffer, 'offer', 'carrier')):
            row = await db.get(model, access['ids'][key])
            row.from_city = 'Погрузка ' + PHONE
            row.to_city = 'Разгрузка ' + PHONE_LOCAL
            row.from_location, row.to_location = point(), point()
            if model is Load:
                row.from_address = 'Отправление ' + PHONE
                row.to_address = 'Доставка ' + PHONE_LOCAL
                row.cargo_desc, row.payment_type = NOTE, 'Нал; ' + PHONE
            else:
                row.notes = NOTE
            owner = await db.get(User, access['profiles'][role]['id'])
            owner.company_name = 'Перевозки ' + PHONE
        await db.commit()
    yield access


def assert_public(row, source):
    rendered = json.dumps(row, ensure_ascii=False)
    assert PHONE not in rendered and PHONE_LOCAL not in rendered
    assert PHONE_REDACTION in rendered
    assert row['owner_phone'] is None and row['owner_email'] is None
    assert row['from_location']['label'].startswith('Ворота ')
    assert row['from_location']['key'] == 'ge:fixture:987654321'
    assert row['from_location']['lat'] == 41.70123456789
    assert row['from_location']['lon'] == 44.81234567891
    assert row['from_location']['context']['key'] == 'ge:context:987654321'
    assert row['from_location']['context']['distance_m'] == 125.5
    assert row['route_scope'] == 'local'
    assert row['from_country_iso'] == row['to_country_iso'] == 'GE'
    assert row['price'] == 500
    if source == 'loads':
        assert row['kg'] == 3000
        assert row['desc'].startswith('Доставка 3000 кг за 500 GEL; телефон ')
        assert row['load_date']
    else:
        assert row['capacity_kg'] == 10000
        assert row['notes'].startswith('Доставка 3000 кг за 500 GEL; телефон ')
        assert row['available_from']


@pytest.mark.asyncio
@pytest.mark.parametrize('source,model,key,collection,owner', [
    ('loads', Load, 'load', 'loads', 'shipper'),
    ('transport', TransportOffer, 'offer', 'offers', 'carrier'),
])
@pytest.mark.parametrize('viewer', [None, 'outsider', 'owner'])
async def test_public_lists_pages_and_details_mask_text_even_for_owner(privacy, source, model, key, collection, owner, viewer):
    headers = privacy['headers'][owner if viewer == 'owner' else viewer] if viewer else {}
    async with privacy['sessions']() as db:
        before = text_snapshot(await db.get(model, privacy['ids'][key]))
    public_rows = []
    for offset in (0, 1):
        response = await privacy['client'].get('/api/' + source + '/',
            params={'limit': 1, 'offset': offset, 'scope': 'local',
                    'public_text': 'false', 'show_contacts': 'true'}, headers=headers)
        assert response.status_code == 200, response.text
        assert response.json()['total'] == 2
        public_rows.extend(response.json()[collection])
    assert len({row['id'] for row in public_rows}) == 2
    assert_public(next(row for row in public_rows if row['id'] == privacy['ids'][key]), source)
    detail = await privacy['client'].get(f'/api/{source}/{privacy["ids"][key]}',
        params={'public_text': 'false', 'show_contacts': 'true'}, headers=headers)
    assert detail.status_code == 200, detail.text
    assert_public(detail.json(), source)
    async with privacy['sessions']() as db:
        assert text_snapshot(await db.get(model, privacy['ids'][key])) == before


@pytest.mark.asyncio
@pytest.mark.parametrize('source,model,key,owner,field', [
    ('loads', Load, 'load', 'shipper', 'cargo_desc'),
    ('transport', TransportOffer, 'offer', 'carrier', 'notes'),
])
async def test_owner_my_and_edit_keep_original_text_but_public_stays_masked(privacy, source, model, key, owner, field):
    url = '/api/loads/my/loads' if source == 'loads' else '/api/transport/my'
    collection, text_field = ('loads', 'desc') if source == 'loads' else ('offers', 'notes')
    result = await privacy['client'].get(url, headers=privacy['headers'][owner])
    assert result.status_code == 200
    row = next(row for row in result.json()[collection] if row['id'] == privacy['ids'][key])
    assert row[text_field] == NOTE and row['from_location'] == point()
    assert PHONE in row['co' if source == 'loads' else 'company_name']
    original = 'Изменено владельцем; ' + PHONE
    method = 'PUT' if source == 'loads' else 'PATCH'
    url = f'/api/{source}/{privacy["ids"][key]}'
    forbidden = await privacy['client'].request(method, url, json={field: 'Forbidden ' + PHONE},
                                                headers=privacy['headers']['outsider'])
    assert forbidden.status_code == 403
    edited = await privacy['client'].request(method, url, json={field: original}, headers=privacy['headers'][owner])
    assert edited.status_code == 200, edited.text
    body = edited.json() if source == 'loads' else edited.json()['offer']
    assert body[text_field] == original and body['from_location'] == point()
    public = await privacy['client'].get(url)
    assert PHONE not in json.dumps(public.json(), ensure_ascii=False)
    async with privacy['sessions']() as db:
        stored = await db.get(model, privacy['ids'][key])
        assert getattr(stored, field) == original and stored.from_location == point()


@pytest.mark.asyncio
@pytest.mark.parametrize('source,owner', [('loads', 'shipper'), ('transport', 'carrier')])
async def test_owner_create_response_preserves_original_editor_text(privacy, source, owner):
    if source == 'loads':
        body = {**cargo(), 'cargo_desc': NOTE}
    else:
        body = {'from_city': 'Тбилиси', 'to_city': 'Батуми', 'truck_type': 'tent',
                'capacity_kg': 10000, 'available_from': cargo()['load_date'], 'price': 500, 'notes': NOTE}
    created = await privacy['client'].post('/api/' + source + '/', json=body, headers=privacy['headers'][owner])
    assert created.status_code in (200, 201), created.text
    row = created.json() if source == 'loads' else created.json()['offer']
    assert row['desc' if source == 'loads' else 'notes'] == NOTE
    public = await privacy['client'].get(f'/api/{source}/{row["id"]}')
    assert PHONE not in json.dumps(public.json(), ensure_ascii=False)


@pytest.mark.asyncio
async def test_legacy_free_text_body_label_is_masked_without_changing_saved_category(privacy):
    label = 'Неизвестный тип ' + PHONE
    async with privacy['sessions']() as db:
        offer = await db.get(TransportOffer, privacy['ids']['offer'])
        offer.truck_type = label
        await db.commit()
    public = await privacy['client'].get('/api/transport/')
    assert public.status_code == 200
    row = next(row for row in public.json()['offers'] if row['id'] == privacy['ids']['offer'])
    assert PHONE not in row['truck_type'] and PHONE_REDACTION in row['truck_type']
    assert row['capacity_valid'] is False
    async with privacy['sessions']() as db:
        assert (await db.get(TransportOffer, privacy['ids']['offer'])).truck_type == label


@pytest.mark.asyncio
@pytest.mark.parametrize('source', ['loads', 'transport'])
async def test_accepted_counterparties_keep_authorized_private_contacts(privacy, source):
    if source == 'loads':
        accepted = await privacy['client'].post('/api/responses/accept/' + str(privacy['ids']['response']),
                                               headers=privacy['headers']['shipper'])
    else:
        accepted = await privacy['client'].post('/api/transport-requests/' + str(privacy['ids']['request']) + '/accept',
                                               headers=privacy['headers']['carrier'])
    assert accepted.status_code == 200, accepted.text
    deal_id = accepted.json()['deal_id']
    for role in ('shipper', 'carrier'):
        detail = await privacy['client'].get('/api/deals/my', headers=privacy['headers'][role])
        assert detail.status_code == 200, detail.text
        row = next(row for row in detail.json()['deals'] if row['id'] == deal_id)
        assert PHONE in json.dumps(row, ensure_ascii=False)
        counterpart = privacy['profiles']['carrier' if role == 'shipper' else 'shipper']
        assert counterpart['phone'] in json.dumps(row, ensure_ascii=False)
    unrelated = await privacy['client'].get('/api/deals/my', headers=privacy['headers']['outsider'])
    assert unrelated.status_code == 200 and unrelated.json()['deals'] == []


def test_public_route_projection_never_mutates_input_or_machine_identity():
    original = {'from_location': point(), 'to_location': None,
                'from_city_aliases': ['Тбилиси', PHONE], 'to_city_aliases': [],
                'from_city_id': 987654321, 'from_city_key': 'ge:987654321',
                'from_country_iso': 'GE', 'route_scope': 'local'}
    before = deepcopy(original)
    public = redact_public_route_metadata(original)
    assert original == before
    assert PHONE not in json.dumps(public, ensure_ascii=False)
    assert public['from_city_id'] == original['from_city_id']
    assert public['from_city_key'] == original['from_city_key']
    for field in ('kind', 'key', 'label_mode', 'country_iso', 'lat', 'lon', 'settlement_id', 'settlement_key'):
        assert public['from_location'][field] == original['from_location'][field]
    public['from_location']['aliases'].append('caller change')
    assert original == before
