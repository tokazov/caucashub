"""Contact protection for pre-deal inboxes and mocked transactional delivery."""
from types import SimpleNamespace

import pytest
from sqlalchemy import func, select

from app.models.deal import Deal
from app.models.load import Load
from app.models.notification import Notification
from app.models.user import User
from app.routers import notifications
from app.services import notification_channels as channels
from app.services.notification_delivery import dispatch_once
from app.services.notifications import clean_data, public_data, render_message
from tests.test_publication_journeys import journey, cargo  # noqa: F401
from tests.test_deal_completion_http import accepted_deal, outsider, personal


@pytest.mark.parametrize("field", ["source", "deal_number", "from_city", "to_city", "currency"])
def test_all_legacy_text_fields_are_masked_before_500_character_display_limit(field):
    original = "x" * 496 + "599 123 456"
    data = {field: original, "load_id": 7, "price": 1500}
    result = public_data(data)
    assert result[field] == "x" * 496 + "•••"
    assert result["load_id"] == 7 and result["price"] == 1500
    assert data[field] == original
    # Storage cleanup keeps its existing behavior; displaying never rewrites it.
    assert clean_data(data)[field] == original[:500]


@pytest.mark.parametrize("language", ["ru", "ge"])
def test_delivery_render_masks_actor_and_route_before_escaping_in_both_languages(language):
    data = {"from_city": "Тбилиси +995599123456", "to_city": "Батуми",
            "deal_number": "CH-2030-0001", "currency": "GEL", "price": 400}
    notification = SimpleNamespace(kind="response_rejected", data=data)
    message = render_message(notification, language, "<b>Owner</b> 577123456")
    for field in ("text", "html"):
        assert "995599123456" not in message[field] and "577123456" not in message[field]
        assert "•••" in message[field] and "CH-2030-0001" in message[field]
        assert "400.00 GEL" in message[field]
    assert "&lt;b&gt;Owner&lt;/b&gt;" in message["html"] and "<b>Owner</b>" not in message["html"]
    assert notification.data == data and data["from_city"].endswith("+995599123456")


@pytest.mark.asyncio
@pytest.mark.parametrize("language", ["ru", "ge"])
async def test_rejection_before_any_deal_masks_inbox_and_delivery_without_changing_snapshots(journey, monkeypatch, language):
    client, headers = journey["client"], journey["headers"]
    client._transport.app.include_router(notifications.router)
    created = await client.post("/api/loads/", headers=headers["shipper"], json=cargo())
    assert created.status_code == 200, created.text
    load_id = created.json()["id"]
    route = "Тбилиси +995599123456"
    names = {"shipper": "Owner 599654321", "carrier": "Carrier 577123456"}
    async with journey["sessions"]() as db:
        load = await db.get(Load, load_id)
        load.from_city = route  # A legacy free-text record; no live data involved.
        users = (await db.execute(select(User))).scalars().all()
        raw_phones = {user.role.value: user.phone for user in users}
        for user in users:
            user.company_name = names[user.role.value]
            user.lang = language
        await db.commit()
    responded = await client.post(f"/api/responses/load/{load_id}", headers=headers["carrier"], json={"price": 400})
    assert responded.status_code in (200, 201), responded.text
    response_id = responded.json()["response_id"]
    owner_inbox = await client.get("/api/notifications", headers=headers["shipper"])
    assert owner_inbox.status_code == 200
    event = owner_inbox.json()["notifications"][0]
    assert event["type"] == "new_response"
    assert event["data"]["actor_name"] == "Carrier •••"
    assert event["data"]["from_city"] == "Тбилиси •••"
    rejected = await client.post(f"/api/responses/reject/{response_id}", headers=headers["shipper"])
    assert rejected.status_code == 200, rejected.text
    async with journey["sessions"]() as db:
        assert (await db.execute(select(func.count(Deal.id)))).scalar_one() == 0
        events = (await db.execute(select(Notification).order_by(Notification.id))).scalars().all()
        snapshots = {row.id: dict(row.data) for row in events}
        assert all(row.data["from_city"] == route for row in events)
    inbox = await client.get("/api/notifications", headers=headers["carrier"])
    assert inbox.status_code == 200
    item = inbox.json()["notifications"][0]
    assert item["type"] == "response_rejected"
    assert item["data"]["actor_name"] == "Owner •••"
    assert item["data"]["from_city"] == "Тбилиси •••"
    assert item["data"]["response_id"] == response_id
    assert (await client.get("/api/notifications")).status_code in (401, 403)
    unrelated = await outsider(journey)
    other_inbox = await client.get("/api/notifications", headers=unrelated)
    assert other_inbox.status_code == 200 and other_inbox.json()["notifications"] == []
    assert (await client.post(f"/api/notifications/{item['id']}/read", headers=unrelated)).status_code == 404

    captured = []
    async def fake_email(recipient, subject, html, *, idempotency_key):
        captured.append(html)
        return channels.DeliveryResult("sent", provider_id="synthetic-email")
    async def fake_telegram(chat_id, text, *, idempotency_key):
        captured.append(text)
        return channels.DeliveryResult("sent", provider_id="synthetic-telegram")
    monkeypatch.setattr(channels, "send_email", fake_email)
    monkeypatch.setattr(channels, "send_telegram", fake_telegram)
    await dispatch_once(sessions=journey["sessions"], limit=100)
    assert len(captured) == 2  # Two email captures; these fake users have no Telegram link.
    for message in captured:
        assert "•••" in message
        assert all(phone not in message for phone in ("995599123456", "599654321", "577123456"))
    async with journey["sessions"]() as db:
        events = (await db.execute(select(Notification).order_by(Notification.id))).scalars().all()
        assert {row.id: row.data for row in events} == snapshots
        assert (await db.get(Load, load_id)).from_city == route
        for user in (await db.execute(select(User).where(User.email.in_(["shipper@example.test", "carrier@example.test"])))).scalars():
            assert user.company_name == names[user.role.value]

    # The existing accepted-deal contact channel keeps the actual private phones.
    deal_id = await accepted_deal(journey, "cargo")
    participant = await personal(journey, "carrier", deal_id)
    assert participant["shipper"]["phone"] == raw_phones["shipper"]
    assert participant["carrier"]["phone"] == raw_phones["carrier"]
