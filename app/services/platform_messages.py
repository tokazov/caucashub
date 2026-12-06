"""Private source-bound conversations; no arbitrary-recipient direct messages."""
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import String, and_, case, cast, exists, func, literal, or_, select, update

from app.models.chat_message import ChatMessage
from app.models.conversation import Conversation
from app.models.deal import Deal, DealStatus
from app.models.load import Load
from app.models.notification import Notification
from app.models.response import Response
from app.models.transport_offer import TransportOffer
from app.models.transport_request import TransportRequest
from app.models.user import User
from app.services.public_text import redact_public_phones
from app.services.user_display import display_name
from app.services.notifications import enqueue_event


def _value(value):
    return value.value if hasattr(value, "value") else value


def _missing():
    raise HTTPException(404, {"code": "conversation_not_found"})


def _iso(value):
    return (value.replace(tzinfo=timezone.utc) if value.tzinfo is None
            else value.astimezone(timezone.utc)).isoformat()


def message_view(message):
    return {"id": message.id, "conversation_id": message.conversation_id,
            "sender_id": message.sender_id, "text": message.text,
            "client_message_id": message.client_message_id, "created_at": _iso(message.created_at)}


@dataclass
class Context:
    column: str
    source_id: int
    shipper_id: int
    carrier_id: int
    source: object
    deal: object
    writable: bool


async def _one(db, model, identifier, *, lock=False):
    query = select(model).where(model.id == identifier).execution_options(populate_existing=True)
    if lock:
        query = query.with_for_update()
    return (await db.execute(query)).scalar_one_or_none()


def _parties(shipper_id, carrier_id, viewer_id):
    if shipper_id == carrier_id or viewer_id not in (shipper_id, carrier_id):
        _missing()


async def _linked_deal(db, column, identifier, *, lock=False):
    query = select(Deal).where(getattr(Deal, column) == identifier).order_by(
        (Deal.status == DealStatus.canceled).asc(), Deal.id.desc()).limit(1)
    if lock:
        query = query.with_for_update()
    return (await db.execute(query.execution_options(populate_existing=True))).scalar_one_or_none()


async def context(db, viewer_id, *, transport_request_id=None, response_id=None,
                  deal_id=None, legacy_deal_id=None, lock=False):
    if deal_id is not None:
        deal = await _one(db, Deal, deal_id)
        if deal is None:
            _missing()
        _parties(deal.shipper_id, deal.carrier_id, viewer_id)
        if deal.transport_request_id is not None and deal.response_id is not None:
            _missing()
        if deal.transport_request_id is not None:
            resolved = await context(db, viewer_id, transport_request_id=deal.transport_request_id, lock=lock)
        elif deal.response_id is not None:
            resolved = await context(db, viewer_id, response_id=deal.response_id, lock=lock)
        else:
            resolved = await context(db, viewer_id, legacy_deal_id=deal.id, lock=lock)
        if (resolved.shipper_id, resolved.carrier_id) != (deal.shipper_id, deal.carrier_id):
            _missing()
        return resolved
    if transport_request_id is not None:
        request = await _one(db, TransportRequest, transport_request_id)
        source = await _one(db, TransportOffer, request.transport_offer_id) if request else None
        if source is None:
            _missing()
        _parties(request.user_id, source.user_id, viewer_id)
        if lock:
            source = await _one(db, TransportOffer, source.id, lock=True)
            request = await _one(db, TransportRequest, transport_request_id, lock=True)
        shipper_id, carrier_id = request.user_id, source.user_id
        deal = await _linked_deal(db, "transport_request_id", request.id, lock=lock)
        if deal is not None and deal.transport_offer_id != source.id:
            _missing()
        writable = (_value(request.status) == "accepted" and deal is not None
                    and _value(deal.status) != "canceled") if deal else (
                    _value(request.status) == "pending" and _value(source.status) == "active")
        column, source_id = "transport_request_id", request.id
    elif response_id is not None:
        response = await _one(db, Response, response_id)
        source = await _one(db, Load, response.load_id) if response else None
        if source is None:
            _missing()
        _parties(source.user_id, response.user_id, viewer_id)
        if lock:
            source = await _one(db, Load, source.id, lock=True)
            response = await _one(db, Response, response_id, lock=True)
        shipper_id, carrier_id = source.user_id, response.user_id
        deal = await _linked_deal(db, "response_id", response.id, lock=lock)
        if deal is not None and deal.load_id != source.id:
            _missing()
        writable = (_value(response.status) == "accepted" and deal is not None
                    and _value(deal.status) != "canceled") if deal else (
                    _value(response.status) == "pending" and _value(source.status) == "active")
        column, source_id = "response_id", response.id
    else:
        deal = await _one(db, Deal, legacy_deal_id, lock=lock)
        if deal is None:
            _missing()
        shipper_id, carrier_id = deal.shipper_id, deal.carrier_id
        source = (await _one(db, TransportOffer, deal.transport_offer_id) if deal.transport_offer_id
                  else await _one(db, Load, deal.load_id) if deal.load_id else None)
        column, source_id = "legacy_deal_id", deal.id
        writable = (_value(deal.status) != "canceled" and deal.transport_request_id is None
                    and deal.response_id is None)
    _parties(shipper_id, carrier_id, viewer_id)
    if deal is not None and (deal.shipper_id, deal.carrier_id) != (shipper_id, carrier_id):
        _missing()
    return Context(column, source_id, shipper_id, carrier_id, source, deal, bool(writable))


def membership(viewer_id):
    """Filter by persisted membership AND current source relationships before paging."""
    transport = exists(select(TransportRequest.id).join(TransportOffer,
        TransportOffer.id == TransportRequest.transport_offer_id).where(
        TransportRequest.id == Conversation.transport_request_id,
        TransportRequest.user_id == Conversation.shipper_id, TransportOffer.user_id == Conversation.carrier_id))
    cargo = exists(select(Response.id).join(Load, Load.id == Response.load_id).where(
        Response.id == Conversation.response_id, Load.user_id == Conversation.shipper_id,
        Response.user_id == Conversation.carrier_id))
    legacy = exists(select(Deal.id).where(Deal.id == Conversation.legacy_deal_id,
        Deal.shipper_id == Conversation.shipper_id, Deal.carrier_id == Conversation.carrier_id))
    return and_(or_(Conversation.shipper_id == viewer_id, Conversation.carrier_id == viewer_id),
                or_(transport, cargo, legacy))


async def get_conversation(db, conversation_id, viewer_id, *, lock=False):
    query = select(Conversation).where(Conversation.id == conversation_id, membership(viewer_id))
    conversation = (await db.execute(query.execution_options(populate_existing=True))).scalar_one_or_none()
    if conversation is None:
        _missing()
    if lock and db.get_bind().dialect.name == "sqlite":
        # A no-op write serializes SQLite writers, including cross-thread rate
        # checks. PostgreSQL uses source/conversation/user row locks instead.
        await db.execute(update(Conversation).where(Conversation.id == conversation.id).values(
            shipper_last_read_message_id=Conversation.shipper_last_read_message_id))
    resolved = await context(db, viewer_id, transport_request_id=conversation.transport_request_id,
        response_id=conversation.response_id, legacy_deal_id=conversation.legacy_deal_id, lock=lock)
    if lock:
        conversation = (await db.execute(query.with_for_update().execution_options(
            populate_existing=True))).scalar_one_or_none()
    if conversation is None or (conversation.shipper_id, conversation.carrier_id) != (
            resolved.shipper_id, resolved.carrier_id):
        _missing()
    return conversation, resolved


async def open_conversation(db, viewer_id, **source):
    resolved = await context(db, viewer_id, lock=True, **source)
    dialect = db.get_bind().dialect.name
    if dialect == "postgresql":
        from sqlalchemy.dialects.postgresql import insert
    elif dialect == "sqlite":
        from sqlalchemy.dialects.sqlite import insert
    else:
        raise RuntimeError("Unsupported conversation store")
    await db.execute(insert(Conversation).values(**{resolved.column: resolved.source_id},
        shipper_id=resolved.shipper_id, carrier_id=resolved.carrier_id).on_conflict_do_nothing(
            index_elements=[resolved.column]))
    conversation = (await db.execute(select(Conversation).where(
        getattr(Conversation, resolved.column) == resolved.source_id))).scalar_one()
    if (conversation.shipper_id, conversation.carrier_id) != (resolved.shipper_id, resolved.carrier_id):
        _missing()
    return conversation, resolved


def _watermark(viewer_id):
    return case((Conversation.shipper_id == viewer_id, Conversation.shipper_last_read_message_id),
                else_=Conversation.carrier_last_read_message_id)


async def unread(db, conversation, viewer_id):
    value = (conversation.shipper_last_read_message_id if conversation.shipper_id == viewer_id
             else conversation.carrier_last_read_message_id)
    return (await db.execute(select(func.count(ChatMessage.id)).where(
        ChatMessage.conversation_id == conversation.id, ChatMessage.sender_id != viewer_id,
        ChatMessage.id > value))).scalar_one()


async def conversation_view(db, conversation, viewer_id, resolved=None):
    if resolved is None:
        resolved = await context(db, viewer_id, transport_request_id=conversation.transport_request_id,
            response_id=conversation.response_id, legacy_deal_id=conversation.legacy_deal_id)
    users = (await db.execute(select(User).where(User.id.in_(
        [conversation.shipper_id, conversation.carrier_id])))).scalars().all()
    available = len(users) == 2 and all(user.is_active and not user.is_deleted for user in users)
    peer_id = conversation.carrier_id if viewer_id == conversation.shipper_id else conversation.shipper_id
    peer = next((user for user in users if user.id == peer_id), None)
    last = (await db.execute(select(ChatMessage).where(ChatMessage.conversation_id == conversation.id)
                            .order_by(ChatMessage.id.desc()).limit(1))).scalar_one_or_none()
    subject = " → ".join(str(getattr(resolved.source, field, "") or "—") for field in ("from_city", "to_city"))
    return {"id": conversation.id, "subject": redact_public_phones(subject),
        "source_type": {"transport_request_id": "transport", "response_id": "cargo", "legacy_deal_id": "deal"}[resolved.column],
        "source_id": resolved.source_id, "deal_id": resolved.deal.id if resolved.deal else None,
        "counterparty": {"id": peer_id, "name": redact_public_phones(display_name(peer))},
        "can_send": resolved.writable and available,
        "can_send_reason": None if resolved.writable and available else (
            "participant_unavailable" if not available else "source_unavailable"),
        "unread_count": await unread(db, conversation, viewer_id),
        "last_message": message_view(last) if last else None}


async def list_conversations(db, viewer_id, limit, offset):
    allowed = membership(viewer_id)
    total = (await db.execute(select(func.count(Conversation.id)).where(allowed))).scalar_one()
    unread_total = (await db.execute(select(func.count(ChatMessage.id)).join(Conversation,
        Conversation.id == ChatMessage.conversation_id).where(allowed,
        ChatMessage.sender_id != viewer_id, ChatMessage.id > _watermark(viewer_id)))).scalar_one()
    last_id = select(func.max(ChatMessage.id)).where(ChatMessage.conversation_id == Conversation.id).correlate(
        Conversation).scalar_subquery()
    query = select(Conversation).outerjoin(ChatMessage, ChatMessage.id == last_id).where(allowed).order_by(
        func.coalesce(ChatMessage.created_at, Conversation.created_at).desc(), Conversation.id.desc())
    records = (await db.execute(query.limit(limit).offset(offset))).scalars().all()
    return {"conversations": [await conversation_view(db, record, viewer_id) for record in records],
            "total": total, "unread_total": unread_total}


async def send_message(db, conversation_id, viewer_id, text, client_message_id):
    conversation, resolved = await get_conversation(db, conversation_id, viewer_id, lock=True)
    users = (await db.execute(select(User).where(User.id.in_(
        [conversation.shipper_id, conversation.carrier_id])).order_by(User.id).with_for_update()
        .execution_options(populate_existing=True))).scalars().all()
    existing = (await db.execute(select(ChatMessage).where(ChatMessage.conversation_id == conversation.id,
        ChatMessage.sender_id == viewer_id, ChatMessage.client_message_id == client_message_id))).scalar_one_or_none()
    if existing:
        if existing.text != text:
            raise HTTPException(409, {"code": "message_retry_conflict"})
        return existing, conversation, resolved, False
    if len(users) != 2 or any(user.is_deleted or not user.is_active for user in users):
        raise HTTPException(409, {"code": "participant_unavailable"})
    if not resolved.writable:
        raise HTTPException(409, {"code": "conversation_read_only"})
    count = (await db.execute(select(func.count(ChatMessage.id)).where(
        ChatMessage.sender_id == viewer_id,
        ChatMessage.created_at >= datetime.now(timezone.utc)-timedelta(minutes=1)))).scalar_one()
    if count >= 30:
        raise HTTPException(429, {"code": "message_rate_limit"}, headers={"Retry-After": "60"})
    message = ChatMessage(conversation_id=conversation.id, sender_id=viewer_id,
                          text=text, client_message_id=client_message_id)
    db.add(message)
    await db.flush()
    recipient = conversation.carrier_id if viewer_id == conversation.shipper_id else conversation.shipper_id
    await enqueue_event(db, event_key=f"chat_message:{message.id}", kind="new_message",
        recipient_ids=[recipient], actor_id=viewer_id,
        data={"conversation_id": conversation.id}, in_app_only=True)
    return message, conversation, resolved, True


async def mark_read(db, conversation_id, viewer_id, message_id):
    conversation, _ = await get_conversation(db, conversation_id, viewer_id)
    target = (await db.execute(select(ChatMessage.id).where(ChatMessage.id == message_id,
        ChatMessage.conversation_id == conversation.id))).scalar_one_or_none()
    if target is None:
        raise HTTPException(422, {"code": "invalid_read_message"})
    column = (Conversation.shipper_last_read_message_id if viewer_id == conversation.shipper_id
              else Conversation.carrier_last_read_message_id)
    changed = await db.execute(update(Conversation).where(Conversation.id == conversation.id, membership(viewer_id)).values(
        {column.key: case((column < message_id, message_id), else_=column)}))
    if changed.rowcount != 1:
        _missing()
    conversation = await _one(db, Conversation, conversation.id)
    watermark = (conversation.shipper_last_read_message_id if viewer_id == conversation.shipper_id
                 else conversation.carrier_last_read_message_id)
    read_keys = select(literal("chat_message:") + cast(ChatMessage.id, String)).where(
        ChatMessage.conversation_id == conversation.id, ChatMessage.id <= watermark,
        ChatMessage.sender_id != viewer_id)
    await db.execute(update(Notification).where(Notification.recipient_id == viewer_id,
        Notification.kind == "new_message", Notification.read_at.is_(None),
        Notification.event_key.in_(read_keys)).values(read_at=datetime.now(timezone.utc)))
    return {"ok": True, "unread_count": await unread(db, conversation, viewer_id)}
