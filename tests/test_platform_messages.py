"""Participant-only chat through HTTP on disposable SQLite and PostgreSQL."""
import asyncio
from datetime import datetime, timedelta, timezone
import json
from unittest.mock import AsyncMock
from uuid import uuid4

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
import pytest
import pytest_asyncio
from sqlalchemy import func, select, update

from app.database import get_db
from app.models.chat_message import ChatMessage
from app.models.conversation import Conversation
from app.models.deal import Deal, DealStatus
from app.models.load import Load
from app.models.notification import Notification, NotificationDelivery
from app.models.response import Response, ResponseStatus
from app.models.transport_offer import TransportOffer
from app.models.transport_request import TransportRequest
from app.models.user import User
from app.routers import conversations, responses, transport_requests
from app.services import exchange_rate, platform_messages as service
from tests.test_notification_inbox import notification_db  # noqa: F401

pytestmark = pytest.mark.asyncio
SOURCES = pytest.mark.parametrize("source", ["transport", "cargo"])


@pytest_asyncio.fixture
async def chat(notification_db, monkeypatch):
    context = dict(notification_db)
    ids = {role: profile["id"] for role, profile in context["profiles"].items()}
    now = datetime.now(timezone.utc)
    async with context["sessions"]() as db:
        load = Load(user_id=ids["shipper"], from_city="Тбилиси", to_city="Батуми",
                    weight_kg=3000, truck_type="tent", load_date=now+timedelta(days=1), price_gel=500)
        offer = TransportOffer(user_id=ids["carrier"], from_city="Владикавказ", to_city="Тбилиси",
            truck_type="tent", capacity_kg=10000, available_from=now+timedelta(days=1), price=500,
            status="active", is_demo=False)
        db.add_all([load, offer])
        await db.flush()
        request = TransportRequest(transport_offer_id=offer.id, user_id=ids["shipper"], status="pending")
        response = Response(load_id=load.id, user_id=ids["carrier"], status=ResponseStatus.pending, price_gel=500)
        db.add_all([request, response])
        await db.commit()
        context["ids"] = {"offer": offer.id, "load": load.id, "transport": request.id, "cargo": response.id}
    app = FastAPI()
    for router in (conversations.router, responses.router, transport_requests.router):
        app.include_router(router)
    async def isolated_db():
        async with context["sessions"]() as db:
            yield db
    app.dependency_overrides[get_db] = isolated_db
    monkeypatch.setattr(exchange_rate, "get_usd_gel_rate", AsyncMock(return_value=2.7))
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
        context["client"] = client
        yield context


async def open_thread(chat, source="transport", role="shipper", **payload):
    body = payload or {"transport_request_id" if source == "transport" else "response_id": chat["ids"][source]}
    response = await chat["client"].post("/api/conversations", json=body, headers=chat["headers"][role])
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "private, no-store"
    return response.json()["conversation"]


async def send(chat, conversation_id, role="carrier", text="Уточните время погрузки", key=None):
    return await chat["client"].post(f"/api/conversations/{conversation_id}/messages",
        headers=chat["headers"][role], json={"text": text, "client_message_id": key or str(uuid4())})


async def count(chat, model):
    async with chat["sessions"]() as db:
        return (await db.execute(select(func.count()).select_from(model))).scalar_one()


@SOURCES
async def test_pending_participants_open_one_persisted_thread_without_contacts(chat, source):
    first = await open_thread(chat, source)
    second = await open_thread(chat, source, "carrier")
    assert first["id"] == second["id"] and await count(chat, Conversation) == 1
    assert first["source_type"] == source and first["source_id"] == chat["ids"][source]
    assert first["deal_id"] is None and first["can_send"] is True and first["last_message"] is None
    assert first["counterparty"]["id"] == chat["profiles"]["carrier"]["id"]
    encoded = json.dumps(first)
    assert not any(profile[field] in encoded for profile in chat["profiles"].values() for field in ("phone", "email"))
    listed = await chat["client"].get("/api/conversations?limit=1", headers=chat["headers"]["carrier"])
    assert listed.status_code == 200 and listed.json()["total"] == 1 and listed.json()["unread_total"] == 0
    outsider = await chat["client"].get("/api/conversations", headers=chat["headers"]["outsider"])
    assert outsider.json() == {"conversations": [], "total": 0, "unread_total": 0}
    assert await count(chat, NotificationDelivery) == 0


@SOURCES
async def test_outsider_cannot_open_read_send_or_mark_even_with_admin_headers(chat, source):
    conversation = await open_thread(chat, source)
    identifier = conversation["id"]
    message = await send(chat, identifier)
    assert message.status_code == 201
    headers = {**chat["headers"]["outsider"], "X-Admin": "true"}
    requests = [
        ("POST", "/api/conversations", {"transport_request_id" if source == "transport" else "response_id": chat["ids"][source]}),
        ("GET", f"/api/conversations/{identifier}/messages", None),
        ("POST", f"/api/conversations/{identifier}/messages", {"text": "IDOR", "client_message_id": str(uuid4())}),
        ("POST", f"/api/conversations/{identifier}/read", {"last_read_message_id": message.json()["message"]["id"]}),
    ]
    for method, path, body in requests:
        denied = await chat["client"].request(method, path, json=body, headers=headers)
        assert denied.status_code == 404 and denied.headers["cache-control"] == "private, no-store"
        assert "IDOR" not in denied.text
    assert await count(chat, ChatMessage) == 1 and await count(chat, Notification) == 1
    anonymous = await chat["client"].get(f"/api/conversations/{identifier}/messages")
    assert anonymous.status_code in (401, 403) and anonymous.headers["cache-control"] == "private, no-store"


async def test_validation_plain_text_normalization_uuid_replay_and_body_privacy(chat):
    conversation = await open_thread(chat)
    identifier, key = conversation["id"], str(uuid4())
    first = await send(chat, identifier, text="  <script>alert('x')</script>\r\nგამარჯობა  ", key=key)
    assert first.status_code == 201 and first.headers["content-type"].startswith("application/json")
    assert first.json()["message"]["text"] == "<script>alert('x')</script>\nგამარჯობა"
    replay = await send(chat, identifier, text="<script>alert('x')</script>\nგამარჯობა", key=key)
    assert replay.status_code == 200 and replay.json()["message"] == first.json()["message"]
    conflict = await send(chat, identifier, text="Different private body", key=key)
    assert conflict.status_code == 409 and "Different private body" not in conflict.text
    for text in ("   ", "x"*3001, "secret\x00text", "secret\x01text"):
        invalid = await send(chat, identifier, text=text)
        assert invalid.status_code == 422 and "secret" not in invalid.text
        assert invalid.headers["cache-control"] == "private, no-store"
    for body in ({}, {"recipient_id": chat["profiles"]["outsider"]["id"]},
                 {"transport_request_id": chat["ids"]["transport"], "response_id": chat["ids"]["cargo"]},
                 {"transport_request_id": True}):
        invalid = await chat["client"].post("/api/conversations", headers=chat["headers"]["carrier"], json=body)
        assert invalid.status_code == 422
    async with chat["sessions"]() as db:
        event = (await db.execute(select(Notification))).scalar_one()
        assert event.kind == "new_message" and event.data == {"conversation_id": identifier}
        assert event.recipient_id == chat["profiles"]["shipper"]["id"]
        assert event.actor_id == chat["profiles"]["carrier"]["id"]
    assert await count(chat, ChatMessage) == 1 and await count(chat, NotificationDelivery) == 0


async def test_history_cursors_and_monotonic_read_watermarks_are_bound_to_the_thread(chat):
    conversation, other = await open_thread(chat), await open_thread(chat, "cargo")
    identifier = conversation["id"]
    sent = [(await send(chat, identifier, text=f"Message {number}")).json()["message"] for number in range(4)]
    ids = [message["id"] for message in sent]
    headers = chat["headers"]["shipper"]
    history = await chat["client"].get(f"/api/conversations/{identifier}/messages?limit=2", headers=headers)
    payload = history.json()
    assert [message["id"] for message in payload["messages"]] == ids[2:]
    assert payload["has_more"] is True and payload["next_before_id"] == ids[2]
    older = await chat["client"].get(f"/api/conversations/{identifier}/messages?limit=2&before_id={ids[2]}", headers=headers)
    assert [message["id"] for message in older.json()["messages"]] == ids[:2]
    assert older.json()["has_more"] is False
    newer = await chat["client"].get(f"/api/conversations/{identifier}/messages?limit=2&after_id={ids[0]}", headers=headers)
    assert [message["id"] for message in newer.json()["messages"]] == ids[1:3]
    assert newer.json()["has_more_after"] is True
    assert (await chat["client"].get("/api/conversations?limit=1&offset=0", headers=headers)).json()["unread_total"] == 4
    for target in (ids[2], ids[0]):
        read = await chat["client"].post(f"/api/conversations/{identifier}/read", headers=headers,
                                       json={"last_read_message_id": target})
        assert read.json() == {"ok": True, "unread_count": 1}
    foreign = (await send(chat, other["id"], text="Other conversation")).json()["message"]["id"]
    for target in (foreign, 999999):
        denied = await chat["client"].post(f"/api/conversations/{identifier}/read", headers=headers,
                                         json={"last_read_message_id": target})
        assert denied.status_code == 422
    listed = (await chat["client"].get("/api/conversations", headers=headers)).json()
    assert listed["total"] == 2 and listed["unread_total"] == 2
    assert next(item for item in listed["conversations"] if item["id"] == identifier)["unread_count"] == 1


async def test_after_zero_bootstraps_empty_and_nonempty_threads_in_ascending_pages(chat):
    conversation = await open_thread(chat)
    path = f'/api/conversations/{conversation["id"]}/messages'
    headers = chat["headers"]["shipper"]
    empty = await chat["client"].get(path, params={"after_id": 0, "limit": 2}, headers=headers)
    assert empty.status_code == 200 and empty.json()["messages"] == []
    assert empty.json()["has_more_after"] is False
    messages = [(await send(chat, conversation["id"], text=f"Catch up {index}")).json()["message"]
                for index in range(3)]
    first = await chat["client"].get(path, params={"after_id": 0, "limit": 2}, headers=headers)
    assert first.status_code == 200
    assert [message["id"] for message in first.json()["messages"]] == [message["id"] for message in messages[:2]]
    assert first.json()["has_more_after"] is True
    tail = await chat["client"].get(path, params={"after_id": messages[1]["id"], "limit": 2}, headers=headers)
    assert [message["id"] for message in tail.json()["messages"]] == [messages[2]["id"]]
    assert tail.json()["has_more_after"] is False
    assert (await chat["client"].get(path, params={"before_id": 0}, headers=headers)).status_code == 422


@SOURCES
async def test_acceptance_resolves_same_thread_and_completed_deals_allow_followup(chat, source):
    conversation = await open_thread(chat, source)
    assert (await send(chat, conversation["id"])).status_code == 201
    path, role = ((f'/api/transport-requests/{chat["ids"][source]}/accept', "carrier") if source == "transport"
                  else (f'/api/responses/accept/{chat["ids"][source]}', "shipper"))
    accepted = await chat["client"].post(path, headers=chat["headers"][role])
    assert accepted.status_code == 200, accepted.text
    deal_id = accepted.json()["deal_id"]
    by_deal = await open_thread(chat, deal_id=deal_id)
    assert by_deal["id"] == conversation["id"] and by_deal["deal_id"] == deal_id
    async with chat["sessions"]() as db:
        await db.execute(update(Deal).where(Deal.id == deal_id).values(status=DealStatus.completed))
        await db.commit()
    assert (await send(chat, conversation["id"], text="Спасибо за доставку")).status_code == 201
    assert await count(chat, Conversation) == 1 and await count(chat, ChatMessage) == 2


@pytest.mark.parametrize("model,key,changes", [
    (TransportRequest, "transport", {"status": "rejected"}),
    (TransportRequest, "transport", {"status": "canceled"}),
    (TransportOffer, "offer", {"status": "taken"}),
    (TransportOffer, "offer", {"status": "canceled"}),
    (Response, "cargo", {"status": ResponseStatus.rejected}),
    (Response, "cargo", {"status": ResponseStatus.withdrawn}),
])
async def test_closed_sources_keep_private_history_but_disable_new_messages(chat, model, key, changes):
    source = "cargo" if key == "cargo" else "transport"
    conversation = await open_thread(chat, source)
    assert (await send(chat, conversation["id"], text="Existing history")).status_code == 201
    async with chat["sessions"]() as db:
        await db.execute(update(model).where(model.id == chat["ids"][key]).values(**changes))
        await db.commit()
    response = await chat["client"].get(f'/api/conversations/{conversation["id"]}/messages', headers=chat["headers"]["carrier"])
    assert response.status_code == 200 and response.json()["messages"][0]["text"] == "Existing history"
    assert response.json()["conversation"]["can_send"] is False
    assert (await send(chat, conversation["id"])).status_code == 409


async def test_deleted_counterparty_history_is_private_and_current_relationships_are_rechecked(chat):
    conversation = await open_thread(chat)
    assert (await send(chat, conversation["id"])).status_code == 201
    async with chat["sessions"]() as db:
        await db.execute(update(User).where(User.id == chat["profiles"]["shipper"]["id"]).values(
            is_deleted=True, company_name="Deleted synthetic participant"))
        await db.commit()
    history = await chat["client"].get(f'/api/conversations/{conversation["id"]}/messages', headers=chat["headers"]["carrier"])
    assert history.status_code == 200 and history.json()["conversation"]["can_send_reason"] == "participant_unavailable"
    assert (await send(chat, conversation["id"])).status_code == 409
    deleted = await chat["client"].get("/api/conversations", headers=chat["headers"]["shipper"])
    assert deleted.status_code == 401
    async with chat["sessions"]() as db:
        await db.execute(update(TransportOffer).where(TransportOffer.id == chat["ids"]["offer"]).values(
            user_id=chat["profiles"]["outsider"]["id"]))
        await db.commit()
    assert (await chat["client"].get(f'/api/conversations/{conversation["id"]}/messages', headers=chat["headers"]["carrier"])).status_code == 404
    assert (await chat["client"].get("/api/conversations", headers=chat["headers"]["carrier"])).json()["total"] == 0


async def test_legacy_deal_opens_lazily_without_backfill_or_arbitrary_recipient(chat):
    async with chat["sessions"]() as db:
        deal = Deal(load_id=chat["ids"]["load"], shipper_id=chat["profiles"]["shipper"]["id"],
                    carrier_id=chat["profiles"]["carrier"]["id"], status=DealStatus.completed)
        db.add(deal)
        await db.commit()
        identifier = deal.id
    assert await count(chat, Conversation) == 0
    first = await open_thread(chat, deal_id=identifier)
    second = await open_thread(chat, role="carrier", deal_id=identifier)
    assert first["id"] == second["id"] and first["source_type"] == "deal" and first["can_send"] is True
    assert first["deal_id"] == identifier and (await send(chat, first["id"])).status_code == 201


async def test_message_and_in_app_notification_roll_back_together_without_private_errors(chat, monkeypatch):
    conversation = await open_thread(chat)
    original = service.enqueue_event
    async def fail_after_enqueue(*args, **kwargs):
        await original(*args, **kwargs)
        raise RuntimeError("MUST NOT EXPOSE PRIVATE MESSAGE OR DATABASE DETAILS")
    monkeypatch.setattr(service, "enqueue_event", fail_after_enqueue)
    failed = await send(chat, conversation["id"], text="Sensitive synthetic message")
    assert failed.status_code == 503 and "Sensitive" not in failed.text and "PRIVATE" not in failed.text
    assert await count(chat, ChatMessage) == await count(chat, Notification) == await count(chat, NotificationDelivery) == 0


async def test_read_cursor_clears_only_actual_incoming_notification_keys_up_to_watermark(chat):
    conversation, other = await open_thread(chat), await open_thread(chat, "cargo")
    first = (await send(chat, conversation["id"], text="First incoming")).json()["message"]
    second = (await send(chat, conversation["id"], text="Still unread")).json()["message"]
    await send(chat, other["id"], text="Other conversation stays unread")
    path = f'/api/conversations/{conversation["id"]}/read'
    result = await chat["client"].post(path, headers=chat["headers"]["shipper"],
        json={"last_read_message_id": first["id"]})
    assert result.json() == {"ok": True, "unread_count": 1}
    async with chat["sessions"]() as db:
        notices = (await db.execute(select(Notification).order_by(Notification.id))).scalars().all()
        assert [notice.read_at is not None for notice in notices] == [True, False, False]
        assert notices[0].event_key == f'chat_message:{first["id"]}'
        assert notices[1].event_key == f'chat_message:{second["id"]}'
    denied = await chat["client"].post(path, headers=chat["headers"]["outsider"],
        json={"last_read_message_id": second["id"]})
    assert denied.status_code == 404
    complete = await chat["client"].post(path, headers=chat["headers"]["shipper"],
        json={"last_read_message_id": second["id"]})
    assert complete.json()["unread_count"] == 0
    repeated = await chat["client"].post(path, headers=chat["headers"]["shipper"],
        json={"last_read_message_id": first["id"]})
    assert repeated.json()["unread_count"] == 0
    async with chat["sessions"]() as db:
        notices = (await db.execute(select(Notification).order_by(Notification.id))).scalars().all()
        assert [notice.read_at is not None for notice in notices] == [True, True, False]


async def test_concurrent_open_and_uuid_retry_create_one_thread_message_and_notification(chat):
    opened = await asyncio.wait_for(asyncio.gather(open_thread(chat), open_thread(chat, role="carrier")), timeout=15)
    assert opened[0]["id"] == opened[1]["id"]
    key = str(uuid4())
    sent = await asyncio.wait_for(asyncio.gather(
        send(chat, opened[0]["id"], key=key), send(chat, opened[0]["id"], key=key)), timeout=15)
    assert sorted(response.status_code for response in sent) == [200, 201]
    assert sent[0].json()["message"] == sent[1].json()["message"]
    assert await count(chat, Conversation) == await count(chat, ChatMessage) == await count(chat, Notification) == 1
    assert await count(chat, NotificationDelivery) == 0


async def test_sender_rate_limit_is_global_across_threads_and_replays_are_free(chat):
    first, second = await open_thread(chat), await open_thread(chat, "cargo")
    sender_id = chat["profiles"]["carrier"]["id"]
    async with chat["sessions"]() as db:
        db.add_all([ChatMessage(conversation_id=first["id"], sender_id=sender_id,
            text="Earlier synthetic message", client_message_id=str(uuid4())) for _ in range(29)])
        await db.commit()
    results = await asyncio.wait_for(asyncio.gather(send(chat, first["id"]), send(chat, second["id"])), timeout=15)
    assert sorted(response.status_code for response in results) == [201, 429]
    assert await count(chat, ChatMessage) == 30
    successful = next(response for response in results if response.status_code == 201).json()["message"]
    replay = await send(chat, successful["conversation_id"], text=successful["text"], key=successful["client_message_id"])
    assert replay.status_code == 200
    assert (await send(chat, first["id"], role="shipper", text="Ответ другой стороны")).status_code == 201
