"""Explicit platform acknowledgements and immutable, two-party order revisions."""
from datetime import datetime, timezone
from decimal import Decimal
from hashlib import sha256
from hmac import compare_digest
import json
import math

from sqlalchemy import select, update

from app.models.deal import Deal
from app.models.legal import (PlatformLegalAcceptance, OrderAgreementVersion,
                              OrderAgreementConfirmation)
from app.models.load import Load
from app.models.transport_offer import TransportOffer
from app.models.transport_request import TransportRequest
from app.models.user import User
from app.services.business_roles import lock_active_user
from app.services.deal_act_archive import canonical_payload, utc_iso
from app.services.document_names import require_document_names
from app.services.legal_catalog import (load_catalog, documents_by_type,
                                        validate_acceptance, error)


def _value(value):
    return getattr(value, 'value', value)


async def legal_status(db, user_id, catalog=None):
    catalog = catalog or load_catalog()
    documents = documents_by_type(catalog)
    accepted = set()
    if catalog['enabled']:
        rows = (await db.execute(select(PlatformLegalAcceptance.document_type,
                    PlatformLegalAcceptance.content_sha256).where(
                    PlatformLegalAcceptance.user_id == user_id))).all()
        accepted = set(rows)
    items = [{'type': kind, 'version': documents[kind]['version'],
              'sha256': documents[kind]['sha256'],
              'accepted': (kind, documents[kind]['sha256']) in accepted}
             for kind in ('terms', 'privacy')]
    return {'enabled': catalog['enabled'], 'status': catalog['status'],
            'bundle_version': catalog['bundle_version'],
            'required': catalog['enabled'] and not all(item['accepted'] for item in items),
            'documents': items}


async def record_acceptance(db, user_id, acceptance, catalog=None):
    catalog = catalog or load_catalog()
    validate_acceptance(catalog, acceptance)
    if not catalog['enabled']:
        return await legal_status(db, user_id, catalog)
    for kind in ('terms', 'privacy'):
        document = documents_by_type(catalog)[kind]
        existing = (await db.execute(select(PlatformLegalAcceptance.id).where(
            PlatformLegalAcceptance.user_id == user_id,
            PlatformLegalAcceptance.document_type == kind,
            PlatformLegalAcceptance.content_sha256 == document['sha256']))).first()
        if not existing:
            db.add(PlatformLegalAcceptance(user_id=user_id, document_type=kind,
                version=document['version'], content_sha256=document['sha256'],
                locale=acceptance.locale, snapshot=json.loads(canonical_payload(document)),
                accepted_at=datetime.now(timezone.utc)))
    await db.flush()
    return await legal_status(db, user_id, catalog)


async def require_platform_acceptance(db, user_id, catalog=None):
    catalog = catalog or load_catalog()
    if (await legal_status(db, user_id, catalog))['required']:
        raise error('platform_legal_acceptance_required')
    return catalog


async def selected_counterparty_requires_legal(db, user_id):
    return (await require_platform_acceptance(db, user_id))['enabled']


async def participant_deal(db, deal_id, viewer_id, *, lock=False):
    if lock and db.get_bind().dialect.name == 'sqlite':
        # Serialize before refreshing the candidate; SQLite ignores FOR UPDATE.
        await db.execute(update(Deal).where(Deal.id == deal_id,
            (Deal.shipper_id == viewer_id) | (Deal.carrier_id == viewer_id)).values(id=Deal.id))
    query = select(Deal).where(Deal.id == deal_id)
    if lock:
        query = query.with_for_update()
    deal = (await db.execute(query.execution_options(populate_existing=True))).scalar_one_or_none()
    if deal is None or viewer_id not in (deal.shipper_id, deal.carrier_id):
        raise error('order_not_found', 404)
    return deal


async def latest_order(db, deal_id, version=None):
    query = select(OrderAgreementVersion).where(OrderAgreementVersion.deal_id == deal_id)
    if version is not None:
        query = query.where(OrderAgreementVersion.version == version)
    return (await db.execute(query.order_by(OrderAgreementVersion.version.desc()).limit(1)
        .execution_options(populate_existing=True))).scalar_one_or_none()


def validated_snapshot(order):
    try:
        if (not isinstance(order.snapshot, dict) or order.snapshot.get('schema_version') != 1
                or order.snapshot.get('deal_id') != order.deal_id
                or not compare_digest(sha256(canonical_payload(order.snapshot)).hexdigest(), order.snapshot_sha256)):
            raise ValueError()
        return order.snapshot
    except Exception:
        raise error('order_snapshot_unavailable', 500) from None


async def confirmations(db, order, deal):
    rows = list((await db.execute(select(OrderAgreementConfirmation).where(
        OrderAgreementConfirmation.agreement_id == order.id).order_by(OrderAgreementConfirmation.id))).scalars())
    if any(row.user_id not in (deal.shipper_id, deal.carrier_id) or not row.authority_confirmed for row in rows):
        raise error('order_snapshot_unavailable', 500)
    return rows


def _confirmation_status(rows):
    return 'confirmed' if len(rows) == 2 else ('partially_confirmed' if rows else 'draft')


async def require_confirmed_order(db, deal):
    if not deal.legal_workflow_required:
        return None
    order = await latest_order(db, deal.id)
    if order is None:
        raise error('order_confirmation_required', deal_id=deal.id)
    payload = validated_snapshot(order)
    rows = await confirmations(db, order, deal)
    if {row.user_id for row in rows} != {deal.shipper_id, deal.carrier_id}:
        raise error('order_confirmation_required', deal_id=deal.id)
    return payload


async def order_metadata(db, deal):
    info = {'required': bool(deal.legal_workflow_required), 'status': None, 'version': None, 'sha256': None}
    if not deal.legal_workflow_required:
        return info
    order = await latest_order(db, deal.id)
    if order:
        info.update(status=_confirmation_status(await confirmations(db, order, deal)),
                    version=order.version, sha256=order.snapshot_sha256)
    return info


async def _source(db, deal):
    if deal.transport_offer_id:
        source = await db.get(TransportOffer, deal.transport_offer_id, populate_existing=True)
        request = await db.get(TransportRequest, deal.transport_request_id, populate_existing=True) if deal.transport_request_id else None
    else:
        source = await db.get(Load, deal.load_id, populate_existing=True) if deal.load_id else None
        request = None
    if source is None or (deal.transport_offer_id and request is None):
        raise error('order_source_unavailable')
    return source, request


def _source_cargo(source, request):
    description = request.cargo_description if request else source.cargo_desc
    weight = request.weight_kg if request else source.weight_kg
    missing = []
    if not isinstance(description, str) or not description.strip():
        missing.append('cargo_description')
    try:
        if not math.isfinite(float(weight)) or float(weight) <= 0:
            raise ValueError()
    except (TypeError, ValueError):
        missing.append('weight_kg')
    return {'cargo_description': description, 'weight_kg': weight}, missing


async def _capture(db, deal, viewer_id, data, catalog, previous=None):
    # Same ascending user order as profile edits and historical conversations.
    await lock_active_user(db, viewer_id, related_user_id=(deal.carrier_id if viewer_id == deal.shipper_id else deal.shipper_id))
    users = {uid: await db.get(User, uid, populate_existing=True) for uid in (deal.shipper_id, deal.carrier_id)}
    if any(user is None or user.is_deleted or not user.is_active for user in users.values()):
        raise error('order_participant_unavailable')
    names = require_document_names(users[deal.shipper_id], users[deal.carrier_id], viewer_id)
    source, request = await _source(db, deal)
    cargo, missing = _source_cargo(source, request)
    original_missing = set(missing)
    origin = None
    if previous is not None:
        prior_cargo = validated_snapshot(previous)['cargo']
        if prior_cargo.get('attestation_user_id') == deal.shipper_id:
            for field, key in (('cargo_description', 'description'), ('weight_kg', 'weight_kg')):
                if field in missing:
                    cargo[field] = prior_cargo[key]
                    missing.remove(field)
                    origin = deal.shipper_id
    supplied = set(data.model_fields_set) & {'cargo_description', 'weight_kg'}
    for field in supplied:
        if viewer_id != deal.shipper_id:
            raise error('order_cargo_shipper_required', 403)
        if field not in original_missing:
            raise error('order_cargo_override_forbidden')
        if getattr(data, field) is None:
            raise error('order_cargo_required', missing_fields=missing, can_supply_missing_cargo=True)
        cargo[field] = getattr(data, field)
        if field in missing:
            missing.remove(field)
        origin = viewer_id
    if missing:
        raise error('order_cargo_required', missing_fields=missing,
                    can_supply_missing_cargo=viewer_id == deal.shipper_id)
    if request and float(cargo['weight_kg']) > float(source.capacity_kg):
        raise error('order_cargo_capacity_exceeded', 422)
    from app.services.city_identity import city_registry
    from app.services.document_routes import document_endpoint
    registry = await city_registry(db)
    route = {field: getattr(source, field, None) for field in (
        'from_city', 'from_city_id', 'from_address', 'from_location',
        'to_city', 'to_city_id', 'to_address', 'to_location')}
    route['labels'] = {language: {side: document_endpoint(source, side, language, registry)
                                 for side in ('from', 'to')} for language in ('ru', 'ge')}
    parties = {}
    for role, uid in (('shipper', deal.shipper_id), ('carrier', deal.carrier_id)):
        user = users[uid]
        parties[role] = {'user_id': uid, 'legal_name_ka': names[role],
                         'inn': user.inn, 'org_type': user.org_type, 'phone': user.phone}
    docs = documents_by_type(catalog)
    snapshot = {'schema_version': 1, 'deal_id': deal.id,
        'source': {'type': deal.deal_source, 'id': source.id,
                   'response_id': deal.response_id, 'transport_request_id': deal.transport_request_id},
        'parties': parties, 'route': route,
        'cargo': {'description': cargo['cargo_description'], 'weight_kg': cargo['weight_kg'],
                  'volume_m3': getattr(source, 'volume_m3', None), 'truck_type': _value(source.truck_type),
                  'attestation_user_id': origin},
        'schedule': {field: utc_iso(getattr(source, field, None)) for field in (
                      'load_date', 'load_date_end', 'available_from', 'available_to')},
        'financial': {'agreed_price': str(data.agreed_price.quantize(Decimal('0.01'))), 'currency': data.currency,
                      'payment_conditions': data.payment_conditions},
        'legal': {'bundle_version': catalog['bundle_version'], 'operator': catalog['operator'],
                  'effective_at': catalog.get('effective_at'),
                  'payment_model': catalog['payment_model'],
                  'documents': [docs[kind] for kind in ('terms', 'order_terms')]}}
    return json.loads(canonical_payload(snapshot))


async def order_view(db, deal, viewer_id, *, version=None, catalog=None):
    catalog = catalog or load_catalog()
    order = await latest_order(db, deal.id, version)
    if version is not None and order is None:
        raise error('order_not_found', 404)
    result = {'required': bool(deal.legal_workflow_required), 'enabled': catalog['enabled'],
              'order': None, 'suggestions': {'agreed_price': str(deal.agreed_price) if deal.agreed_price is not None else None,
                 'currency': deal.currency, 'payment_conditions': None,
                 'cargo_description': None, 'weight_kg': None, 'missing_fields': [],
                 'can_supply_missing_cargo': False}, 'versions': []}
    if order is None and deal.legal_workflow_required:
        source, request = await _source(db, deal)
        cargo, missing = _source_cargo(source, request)
        result['suggestions'].update(cargo)
        result['suggestions']['missing_fields'] = missing
        result['suggestions']['can_supply_missing_cargo'] = bool(missing and viewer_id == deal.shipper_id)
    versions = list((await db.execute(select(OrderAgreementVersion).where(
        OrderAgreementVersion.deal_id == deal.id).order_by(OrderAgreementVersion.version.desc()).limit(100))).scalars())
    for item in versions:
        result['versions'].append({'version': item.version, 'sha256': item.snapshot_sha256,
            'created_at': utc_iso(item.created_at), 'status': _confirmation_status(await confirmations(db, item, deal))})
    if order is not None:
        stored = validated_snapshot(order)
        result['suggestions'].update(cargo_description=stored['cargo']['description'],
            weight_kg=stored['cargo']['weight_kg'])
        rows = await confirmations(db, order, deal)
        result['order'] = {'id': order.id, 'version': order.version, 'sha256': order.snapshot_sha256,
            'created_at': utc_iso(order.created_at), 'status': _confirmation_status(rows),
            'payload': stored,
            'viewer_confirmed': any(row.user_id == viewer_id for row in rows),
            'can_confirm': bool(catalog['enabled'] and deal.legal_workflow_required
                and _value(deal.status) == 'confirmed' and versions and versions[0].id == order.id
                and all(row.user_id != viewer_id for row in rows)),
            'confirmations': [{'user_id': row.user_id,
                'role': 'shipper' if row.user_id == deal.shipper_id else 'carrier',
                'authority_confirmed': True, 'confirmed_at': utc_iso(row.confirmed_at)} for row in rows]}
    return result


async def create_order(db, deal_id, viewer_id, data):
    deal = await participant_deal(db, deal_id, viewer_id, lock=True)
    catalog = await require_platform_acceptance(db, viewer_id)
    if not catalog['enabled']:
        raise error('legal_signing_disabled', 403)
    if not deal.legal_workflow_required:
        raise error('order_not_required')
    if _value(deal.status) != 'confirmed':
        raise error('order_not_editable')
    previous = await latest_order(db, deal.id)
    if previous and len(await confirmations(db, previous, deal)) == 2:
        raise error('order_already_confirmed')
    snapshot = await _capture(db, deal, viewer_id, data, catalog, previous)
    digest = sha256(canonical_payload(snapshot)).hexdigest()
    if previous is not None and compare_digest(previous.snapshot_sha256, digest):
        validated_snapshot(previous)
        return await order_view(db, deal, viewer_id, catalog=catalog)
    order = OrderAgreementVersion(deal_id=deal.id, version=previous.version + 1 if previous else 1,
        snapshot=snapshot, snapshot_sha256=digest, created_by=viewer_id, created_at=datetime.now(timezone.utc))
    db.add(order)
    await db.flush()
    return await order_view(db, deal, viewer_id, catalog=catalog)


async def confirm_order(db, deal_id, viewer_id, data):
    deal = await participant_deal(db, deal_id, viewer_id, lock=True)
    catalog = await require_platform_acceptance(db, viewer_id)
    if not catalog['enabled']:
        raise error('legal_signing_disabled', 403)
    if not deal.legal_workflow_required:
        raise error('order_not_required')
    if not data.authority_confirmed:
        raise error('representative_authority_required', 422)
    order = await latest_order(db, deal.id)
    if order is None or data.version != order.version or not compare_digest(data.sha256, order.snapshot_sha256):
        raise error('order_version_changed')
    payload = validated_snapshot(order)
    rows = await confirmations(db, order, deal)
    if any(row.user_id == viewer_id for row in rows):
        return await order_view(db, deal, viewer_id, catalog=catalog)
    if _value(deal.status) != 'confirmed':
        raise error('order_not_editable')
    await lock_active_user(db, viewer_id, related_user_id=(deal.carrier_id if viewer_id == deal.shipper_id else deal.shipper_id))
    peers = [await db.get(User, uid, populate_existing=True) for uid in (deal.shipper_id, deal.carrier_id)]
    if any(user is None or user.is_deleted or not user.is_active for user in peers):
        raise error('order_participant_unavailable')
    db.add(OrderAgreementConfirmation(agreement_id=order.id, user_id=viewer_id,
        authority_confirmed=True, confirmed_at=datetime.now(timezone.utc)))
    await db.flush()
    if len(rows) == 1:
        # Only a newly required order is updated from both parties' explicit price.
        deal.agreed_price = Decimal(payload['financial']['agreed_price'])
        deal.currency = payload['financial']['currency']
        deal.final_price_gel = deal.agreed_price if deal.currency == 'GEL' else None
        deal.final_price_usd = deal.agreed_price if deal.currency == 'USD' else None
        deal.exchange_rate_snapshot = None
    return await order_view(db, deal, viewer_id, catalog=catalog)
