"""The reviewed public bundle is the only source of current legal documents."""
from hashlib import sha256
from datetime import date
import json
from pathlib import Path
import re

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictBool
from typing import Literal

from app.services.deal_act_archive import canonical_payload

BUNDLE_PATH = Path(__file__).resolve().parents[2] / 'frontend/legal/bundle.json'
REQUIRED_DOCUMENTS = ('terms', 'privacy', 'order_terms')


class LegalAcceptanceInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    terms_version: str = Field(max_length=80)
    terms_sha256: str = Field(pattern=r'^[a-f0-9]{64}$')
    terms_accepted: StrictBool
    privacy_version: str = Field(max_length=80)
    privacy_sha256: str = Field(pattern=r'^[a-f0-9]{64}$')
    privacy_acknowledged: StrictBool
    locale: Literal['ru', 'ge'] = 'ru'


def error(code, status=409, **fields):
    return HTTPException(status, {'code': code, **fields})


def _text(value, maximum=200000):
    return isinstance(value, str) and bool(value.strip()) and len(value) <= maximum


def load_catalog():
    """Fail closed on invalid configuration, but explicitly drafted text is inert."""
    try:
        raw = BUNDLE_PATH.read_bytes()
        if len(raw) > 2_000_000:
            raise ValueError()
        bundle = json.loads(raw)
        public_operator = bundle.get('public_operator_information', False)
        if (bundle.get('schema_version') != 1 or bundle.get('status') not in ('draft', 'published')
                or not isinstance(public_operator, bool)
                or not _text(bundle.get('bundle_version'), 80)
                or not isinstance(bundle.get('operator'), dict)
                or not isinstance(bundle.get('payment_model'), dict)
                or not isinstance(bundle.get('documents'), dict)):
            raise ValueError()
        documents = []
        for kind, document in bundle['documents'].items():
            if (not isinstance(kind, str) or not re.fullmatch(r'[a-z_]{1,32}', kind)
                    or not isinstance(document, dict) or set(document) != {'version', 'title', 'body'}
                    or not _text(document.get('version'), 80)
                    or any(not isinstance(document.get(field), dict) or
                           any(not _text(document[field].get(lang)) for lang in ('ru', 'ge'))
                           for field in ('title', 'body'))):
                raise ValueError()
            snapshot = {'schema_version': 1, 'bundle_version': bundle['bundle_version'],
                        'effective_at': bundle.get('effective_at'),
                        'operator': bundle['operator'], 'payment_model': bundle['payment_model'],
                        'international_processing': bundle.get('international_processing'),
                        'type': kind, **document}
            documents.append({**snapshot, 'sha256': sha256(canonical_payload(snapshot)).hexdigest()})
        if not set(REQUIRED_DOCUMENTS).issubset(bundle['documents']):
            raise ValueError()
        if public_operator or bundle['status'] == 'published':
            if any(not _text(bundle['operator'].get(key), 1000) for key in (
                    'legal_name_ka', 'legal_name_ru', 'identification_code', 'address_ka',
                    'address_ru', 'contact_email', 'contact_phone')):
                raise ValueError()
            description = bundle['payment_model'].get('description')
            if (not isinstance(description, dict)
                    or any(not _text(description.get(lang), 5000) for lang in ('ru', 'ge'))):
                raise ValueError()
        if bundle['status'] == 'published':
            effective = bundle.get('effective_at')
            if not isinstance(effective, str) or re.fullmatch(r'\d{4}-\d{2}-\d{2}', effective) is None:
                raise ValueError()
            date.fromisoformat(effective)
            payment = bundle['payment_model']
            if (payment.get('shipment_payment') != 'direct_between_parties'
                    or payment.get('platform_fee_mode') not in ('free_pilot', 'price_shown_before_order')
                    or not isinstance(payment.get('description'), dict)
                    or any(not _text(payment['description'].get(lang), 5000) for lang in ('ru', 'ge'))):
                raise ValueError()
            processing = bundle.get('international_processing')
            if (not isinstance(processing, dict) or processing.get('review_status') != 'confirmed'
                    or not _text(processing.get('legal_basis_and_safeguards'), 10000)):
                raise ValueError()
            unfinished = ('Этот абзац является незавершённой частью проекта',
                          'ეს აბზაცი პროექტის დაუსრულებელი ნაწილია')
            if any(marker in text for document in bundle['documents'].values()
                   for text in document['body'].values() for marker in unfinished):
                raise ValueError()
        return {'enabled': bundle['status'] == 'published', 'status': bundle['status'],
                'operator_information_published': public_operator or bundle['status'] == 'published',
                'bundle_version': bundle['bundle_version'], 'effective_at': bundle.get('effective_at'),
                'international_processing': bundle.get('international_processing'), 'operator': bundle['operator'],
                'payment_model': bundle['payment_model'], 'documents': documents}
    except Exception:
        raise error('legal_configuration_unavailable', 503) from None


def documents_by_type(catalog):
    return {document['type']: document for document in catalog['documents']}


def validate_acceptance(catalog, acceptance):
    if not catalog['enabled']:
        return
    if acceptance is None or not acceptance.terms_accepted or not acceptance.privacy_acknowledged:
        raise error('platform_legal_acceptance_required')
    for kind in ('terms', 'privacy'):
        document = documents_by_type(catalog)[kind]
        if (getattr(acceptance, kind + '_version') != document['version']
                or getattr(acceptance, kind + '_sha256') != document['sha256']):
            raise error('legal_document_changed')
