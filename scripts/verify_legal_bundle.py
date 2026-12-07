"""Check static legal material without treating a draft as an active agreement."""
from datetime import date
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
KINDS = {'terms', 'privacy', 'order_terms', 'operator', 'documents_help'}


def verify(bundle):
    if bundle.get('schema_version') != 1 or bundle.get('status') not in {'draft', 'published'}:
        raise ValueError('Invalid legal bundle status or schema')
    if not re.fullmatch(r'\d{4}-\d{2}-\d{2}\.\d+', bundle.get('bundle_version', '')):
        raise ValueError('A dated immutable bundle version is required')
    documents = bundle.get('documents', {})
    if not KINDS.issubset(documents):
        raise ValueError('The five public legal documents are required')
    for kind in KINDS:
        document = documents[kind]
        if set(document) != {'version', 'title', 'body'}:
            raise ValueError('Unexpected legal document fields: ' + kind)
        if document.get('version') != bundle['bundle_version']:
            raise ValueError('Document and bundle versions differ: ' + kind)
        for field in ('title', 'body'):
            for locale in ('ru', 'ge'):
                value = document.get(field, {}).get(locale)
                if not isinstance(value, str) or not value.strip():
                    raise ValueError('Missing localized legal text: ' + kind)
                if '\x00' in value or '<script' in value.lower():
                    raise ValueError('Legal documents must be plain text')
    public_info = bundle.get('public_operator_information', False)
    if not isinstance(public_info, bool):
        raise ValueError('Operator information publication must be an explicit boolean')
    if bundle['status'] == 'draft' and not public_info:
        return {'status': 'draft', 'active': False, 'documents': len(KINDS)}
    operator = bundle.get('operator', {})
    for key in ('legal_name_ka', 'legal_name_ru', 'identification_code', 'address_ka',
                'address_ru', 'contact_email', 'contact_phone'):
        value = operator.get(key)
        if not isinstance(value, str) or not value.strip():
            raise ValueError('Confirmed operator information is missing: ' + key)
        if re.search(r'example\.(?:com|test)|localhost|placeholder|TODO|TBD', value, re.I):
            raise ValueError('Test or placeholder operator information cannot be published')
    if not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', operator['contact_email']):
        raise ValueError('Invalid operator contact email')
    if bundle['status'] == 'published':
        effective = bundle.get('effective_at')
        if not isinstance(effective, str) or re.fullmatch(r'\d{4}-\d{2}-\d{2}', effective) is None:
            raise ValueError('A publication effective date is required')
        date.fromisoformat(effective)
    payment = bundle.get('payment_model', {})
    if payment.get('shipment_payment') != 'direct_between_parties':
        raise ValueError('Freight collection/payout requires a separately implemented model')
    if payment.get('platform_fee_mode') not in {'price_shown_before_order', 'free_pilot'}:
        raise ValueError('The actual platform fee model is required')
    if any(not isinstance(payment.get('description', {}).get(lang), str)
           or not payment['description'][lang].strip() for lang in ('ru', 'ge')):
        raise ValueError('Describe the actual payment model in both languages')
    if bundle['status'] == 'draft':
        return {'status': 'draft', 'active': False, 'documents': len(KINDS),
                'operator_information_published': True}
    processing = bundle.get('international_processing', {})
    if (processing.get('review_status') != 'confirmed'
            or not isinstance(processing.get('legal_basis_and_safeguards'), str)
            or not processing['legal_basis_and_safeguards'].strip()):
        raise ValueError('International processing grounds and safeguards remain unconfirmed')
    unfinished = ('Этот абзац является незавершённой частью проекта',
                  'ეს აბზაცი პროექტის დაუსრულებელი ნაწილია')
    if any(marker in text for document in documents.values()
           for text in document['body'].values() for marker in unfinished):
        raise ValueError('Unfinished review instructions cannot become published policy')
    return {'status': 'published', 'active': True, 'documents': len(KINDS)}


if __name__ == '__main__':
    bundle = json.loads((ROOT / 'frontend/legal/bundle.json').read_text(encoding='utf-8'))
    print(json.dumps(verify(bundle), ensure_ascii=False))
