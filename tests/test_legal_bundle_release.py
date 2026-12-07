import copy
import importlib.util
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('legal_release_check', ROOT / 'scripts/verify_legal_bundle.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def sample():
    value = json.loads((ROOT / 'frontend/legal/bundle.json').read_text(encoding='utf-8'))
    value['status'] = 'published'
    value['effective_at'] = '2026-12-07'
    value['operator'] = dict(legal_name_ka='სატესტო ოპერატორი', legal_name_ru='Тестовый оператор',
        identification_code='000000001', address_ka='სატესტო მისამართი', address_ru='Тестовый адрес',
        contact_email='legal@synthetic.invalid', contact_phone='+995555000000')
    value['payment_model']['shipment_payment'] = 'direct_between_parties'
    value['payment_model']['description'] = {'ru': 'Синтетическая модель', 'ge': 'სატესტო მოდელი'}
    value['international_processing'] = {'review_status': 'confirmed',
        'legal_basis_and_safeguards': 'Synthetic test evidence only; never production approval'}
    for document in value['documents'].values():
        document['body'] = {'ru': 'Синтетический проверенный текст', 'ge': 'სატესტო ტექსტი'}
    return value


def test_real_draft_has_all_text_but_no_active_contract():
    value = json.loads((ROOT / 'frontend/legal/bundle.json').read_text(encoding='utf-8'))
    if value['status'] == 'draft':
        assert module.verify(value) == {'status': 'draft', 'active': False, 'documents': 5}
    else:
        assert module.verify(value)['active'] is True


@pytest.mark.parametrize('field', ['legal_name_ka', 'identification_code', 'address_ka',
                                  'contact_email', 'contact_phone'])
def test_published_material_requires_operator_facts(field):
    value = sample()
    value['operator'][field] = ''
    with pytest.raises(ValueError):
        module.verify(value)


@pytest.mark.parametrize('change', ['unreviewed_transfer', 'missing_transfer_basis', 'freight_collection',
                                  'unfinished_text', 'unlocalized_text', 'placeholder', 'missing_date',
                                  'invalid_date', 'basic_date', 'reserved_document_field'])
def test_publication_refuses_material_gaps(change):
    value = sample()
    if change == 'unreviewed_transfer':
        value['international_processing']['review_status'] = 'pending'
    elif change == 'missing_transfer_basis':
        value['international_processing']['legal_basis_and_safeguards'] = ''
    elif change == 'freight_collection':
        value['payment_model']['shipment_payment'] = 'collect_and_remit'
    elif change == 'unfinished_text':
        value['documents']['privacy']['body']['ru'] = 'Этот абзац является незавершённой частью проекта'
    elif change == 'unlocalized_text':
        value['documents']['privacy']['body']['ge'] = ''
    elif change == 'placeholder':
        value['operator']['contact_email'] = 'name@example.test'
    elif change == 'missing_date':
        value['effective_at'] = None
    elif change == 'invalid_date':
        value['effective_at'] = '2026-02-30'
    elif change == 'basic_date':
        value['effective_at'] = '20261207'
    elif change == 'reserved_document_field':
        value['documents']['terms']['operator'] = {'legal_name_ka': 'unreviewed override'}
    with pytest.raises(ValueError):
        module.verify(value)


def test_complete_synthetic_bundle_passes_without_mutation():
    value = sample()
    before = copy.deepcopy(value)
    assert module.verify(value)['active'] is True
    assert value == before
