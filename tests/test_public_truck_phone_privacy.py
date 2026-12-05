"""The legacy unauthenticated truck catalogue is a public display boundary."""
from datetime import datetime, timezone

import pytest
from sqlalchemy import select

from app.models.truck import Truck
from app.models.user import User
from app.routers import trucks, users
from app.services.public_text import PHONE_REDACTION
from tests.test_publication_journeys import journey  # noqa: F401
from tests.test_deal_completion_http import outsider

pytestmark = pytest.mark.asyncio


@pytest.mark.parametrize("phone", ["+995 / 599 / 123 / 456", "+995\u200b599\u200b123\u200b456", "＋９９５５９９１２３４５６"])
async def test_guest_and_outsider_catalogue_redact_display_contacts_and_leave_owner_data_intact(journey, phone):
    client = journey["client"]
    client._transport.app.include_router(trucks.router, prefix="/api/trucks")
    client._transport.app.include_router(users.router, prefix="/api/users")
    other = await outsider(journey)
    original = {"plate": "AA-123-BB; " + phone,
                "available_from": "Тбилиси, склад 7; " + phone,
                "available_to": "Батуми; " + phone}
    async with journey["sessions"]() as db:
        owner = (await db.execute(select(User).where(User.email == "carrier@example.test"))).scalar_one()
        owner.company_name = "Carrier " + phone
        owner_id, owner_phone = owner.id, owner.phone
        truck = Truck(user_id=owner.id, truck_type="tent", capacity_kg=12000,
                      volume_m3=45, available_date=datetime(2035, 10, 27, tzinfo=timezone.utc), **original)
        db.add(truck)
        await db.commit()
        truck_id = truck.id
    for headers in ({}, other):
        result = await client.get("/api/trucks/", headers=headers)
        assert result.status_code == 200, result.text
        assert result.json()["total"] == 1
        row = result.json()["trucks"][0]
        assert row["id"] == truck_id and row["user_id"] == owner_id
        assert row["phone"] is None
        assert row["company"] == "Carrier " + PHONE_REDACTION
        assert row["plate"] == "AA-123-BB; " + PHONE_REDACTION
        assert row["available_from"] == "Тбилиси, склад 7; " + PHONE_REDACTION
        assert row["available_to"] == "Батуми; " + PHONE_REDACTION
        assert row["truck_type"] == "tent" and row["capacity_kg"] == 12000
        assert row["volume_m3"] == 45 and row["available_date"] == "27.10.35"
        assert row["capacity_valid"] is True and row["rating"] is None
    async with journey["sessions"]() as db:
        truck = await db.get(Truck, truck_id)
        owner = await db.get(User, owner_id)
        assert {key: getattr(truck, key) for key in original} == original
        assert owner.company_name == "Carrier " + phone and owner.phone == owner_phone
    me = await client.get("/api/users/me", headers=journey["headers"]["carrier"])
    assert me.status_code == 200 and me.json()["company_name"] == "Carrier " + phone
    assert me.json()["phone"] == owner_phone


async def test_catalogue_preserves_ordinary_vehicle_route_fields_and_empty_destination(journey):
    client = journey["client"]
    client._transport.app.include_router(trucks.router, prefix="/api/trucks")
    async with journey["sessions"]() as db:
        owner = (await db.execute(select(User).where(User.email == "carrier@example.test"))).scalar_one()
        db.add(Truck(user_id=owner.id, truck_type="gazel", capacity_kg=3500,
                     plate="AA-123-BB", available_from="Тбилиси, склад 7", available_to=None))
        await db.commit()
    result = await client.get("/api/trucks/")
    assert result.status_code == 200
    row = result.json()["trucks"][0]
    assert row["plate"] == "AA-123-BB" and row["available_from"] == "Тбилиси, склад 7"
    assert row["available_to"] == "Любое направление" and row["available_date"] is None
    assert row["truck_type"] == "gazel" and row["capacity_kg"] == 3500
