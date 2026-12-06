"""Participant chat notices stay neutral and entirely on-platform."""
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app.models.notification import Notification, NotificationDelivery
from app.services.notifications import enqueue_event, render_message
from app.services.notification_delivery import dispatch_once
from tests.test_notification_inbox import notification_db, notice_rows, delivery_rows  # noqa: F401
from tests.test_notification_delivery import install_channels


CHAT_DATA = {"conversation_id": 27, "text": "Private cargo +995599123456 user@example.test",
             "message": "Private chat", "from_city": "Warehouse 599123456", "to_city": "Batumi",
             "price": 1500, "deal_number": "PRIVATE", "phone": "+995599123456"}


@pytest.mark.asyncio
@pytest.mark.parametrize("requested_in_app", [False, True])
async def test_new_message_is_forced_in_app_and_stores_only_target(notification_db, monkeypatch, requested_in_app):
    ctx = notification_db
    calls = install_channels(monkeypatch)
    async with ctx["sessions"]() as db:
        for _ in range(2):
            await enqueue_event(db, event_key="chat_message:1", kind="new_message",
                recipient_ids=[ctx["profiles"]["shipper"]["id"]], actor_id=ctx["profiles"]["carrier"]["id"],
                data=CHAT_DATA, in_app_only=requested_in_app)
        await db.commit()
    events = await notice_rows(ctx)
    assert len(events) == 1 and events[0].data == {"conversation_id": 27}
    assert await delivery_rows(ctx) == []
    stats = await dispatch_once(sessions=ctx["sessions"])
    assert stats["claimed"] == 0 and calls == []
    inbox = await ctx["client"].get("/api/notifications", headers=ctx["headers"]["shipper"])
    item = inbox.json()["notifications"][0]
    assert item["type"] == "new_message" and item["data"] == {"conversation_id": 27}
    assert item["target"] == {"type": "conversation", "id": 27}
    assert (await ctx["client"].get("/api/notifications", headers=ctx["headers"]["outsider"])).json()["notifications"] == []
    assert (await ctx["client"].post(f"/api/notifications/{item['id']}/read", headers=ctx["headers"]["outsider"])).status_code == 404
    assert (await ctx["client"].get("/api/notifications")).status_code in (401, 403)


@pytest.mark.asyncio
async def test_legacy_injected_chat_metadata_is_hidden_and_stray_tasks_never_send(notification_db, monkeypatch):
    ctx = notification_db
    calls = install_channels(monkeypatch)
    async with ctx["sessions"]() as db:
        notice = Notification(event_key="chat_message:legacy", kind="new_message",
            recipient_id=ctx["profiles"]["shipper"]["id"], actor_id=ctx["profiles"]["carrier"]["id"], data=CHAT_DATA)
        db.add(notice)
        await db.flush()
        db.add_all([NotificationDelivery(notification_id=notice.id, channel=channel) for channel in ("email", "telegram")])
        await db.commit()
    inbox = await ctx["client"].get("/api/notifications", headers=ctx["headers"]["shipper"])
    assert inbox.json()["notifications"][0]["data"] == {"conversation_id": 27}
    stats = await dispatch_once(sessions=ctx["sessions"])
    assert stats["claimed"] == stats["skipped"] == 2 and calls == []
    assert {(row.status, row.last_error) for row in await delivery_rows(ctx)} == {("skipped", "in_app_only")}
    assert (await notice_rows(ctx))[0].data == CHAT_DATA, "Rendering must not rewrite stored historical snapshots"


@pytest.mark.parametrize("language,expected", [("ru", "Новое сообщение"), ("ge", "ახალი შეტყობინება")])
def test_chat_renderer_is_neutral_even_with_injected_private_fields(language, expected):
    rendered = render_message(SimpleNamespace(kind="new_message", data=CHAT_DATA), language,
                              actor_name="Owner private@example.test +995577654321")
    assert expected in rendered["subject"] and expected in rendered["text"]
    for field in rendered.values():
        assert all(secret not in field for secret in ("Private", "PRIVATE", "Warehouse", "599123456", "577654321", "@example.test", "1,500"))


@pytest.mark.asyncio
@pytest.mark.parametrize("identifier", [None, 0, -1, True, "27", 27.5])
async def test_chat_requires_positive_integer_target_without_partial_event(notification_db, identifier):
    async with notification_db["sessions"]() as db:
        with pytest.raises(ValueError, match="conversation"):
            await enqueue_event(db, event_key="chat_message:invalid", kind="new_message",
                recipient_ids=[notification_db["profiles"]["shipper"]["id"]], data={"conversation_id": identifier})
        await db.commit()
    assert await notice_rows(notification_db) == [] and await delivery_rows(notification_db) == []


@pytest.mark.asyncio
async def test_in_app_option_preserves_defaults_and_chat_rollback_is_atomic(notification_db):
    ctx = notification_db
    recipient = ctx["profiles"]["shipper"]["id"]
    async with ctx["sessions"]() as db:
        await enqueue_event(db, event_key="chat_message:rollback", kind="new_message", recipient_ids=[recipient], data={"conversation_id": 27})
        await db.rollback()
        await enqueue_event(db, event_key="regular:default", kind="new_response", recipient_ids=[recipient], data={"load_id": 42})
        await enqueue_event(db, event_key="regular:in_app", kind="new_response", recipient_ids=[recipient], data={"load_id": 42}, in_app_only=True)
        await db.commit()
    rows = await notice_rows(ctx)
    assert {row.event_key for row in rows} == {"regular:default", "regular:in_app"}
    standard = next(row for row in rows if row.event_key == "regular:default")
    assert len(await delivery_rows(ctx)) == 2
    assert {row.notification_id for row in await delivery_rows(ctx)} == {standard.id}
