"""Real API handlers, two independent sign-ins, no provider I/O."""
import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from jose import jwt
from sqlalchemy import func, select, text

from app.database import get_db
from app.models.session_revocation import SessionRevocation
from app.routers import auth, notifications, subscriptions, transport_subscriptions, users
from app.services.schema_readiness import SchemaNotReady, verify_application_schema
from scripts import prepare_loading_period as release
from tests.test_notification_inbox import notification_db  # noqa: F401


LISTS = ("/api/subscriptions/", "/api/transport-subscriptions/")
PRIVATE = (*LISTS, "/api/users/me", "/api/notifications")
LOGOUT = "/api/auth/logout"
ROUTE = {"from_city": "Поти", "to_city": "Гори", "notify_email": True, "notify_tg": False}


def session_api(fixture):
    app = FastAPI()
    app.include_router(auth.router, prefix="/api/auth")
    app.include_router(users.router, prefix="/api/users")
    for module in (subscriptions, transport_subscriptions, notifications):
        app.include_router(module.router)

    async def database():
        async with fixture["sessions"]() as db:
            yield db

    app.dependency_overrides[get_db] = database
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver")


def bearer(value):
    return {"Authorization": "Bearer " + value}


@pytest.mark.asyncio
async def test_current_session_only_and_persisted_on_reopen(notification_db, monkeypatch):
    ctx = notification_db
    now = datetime.now(timezone.utc)
    monkeypatch.setattr(auth, "_utcnow", lambda: now)
    uid = ctx["profiles"]["shipper"]["id"]
    first = bearer(auth.create_token(uid))
    parallel = bearer(auth.create_token(uid))
    other = ctx["headers"]["carrier"]
    async with session_api(ctx) as client:
        ids = {}
        for path in LISTS:
            post = await client.post(path, headers=first, json=ROUTE)
            assert post.status_code == 201
            ids[path] = post.json()["subscription"]["id"]
        for path in PRIVATE:
            assert (await client.get(path, headers=first)).status_code == 200
        replies = await asyncio.gather(*(client.post(LOGOUT, headers=first) for _ in range(2)))
        assert all(r.status_code == 200 and r.json() == {"ok": True} for r in replies)
        for path in PRIVATE:
            assert (await client.get(path, headers=first)).status_code == 401
    # New FastAPI app, new DB connections, no shared browser session.
    await ctx["engine"].dispose()
    async with session_api(ctx) as client:
        for path in PRIVATE:
            assert (await client.get(path, headers=first)).status_code == 401
            for valid in (parallel, other):
                assert (await client.get(path, headers=valid)).status_code == 200
        for path, key in ids.items():
            target = path + str(key)
            assert (await client.patch(target, headers=first, json={"is_active": False})).status_code == 401
            assert (await client.delete(target, headers=first)).status_code == 401
            assert (await client.post(path, headers=first, json=ROUTE)).status_code == 401
            rows = (await client.get(path, headers=parallel)).json()["subscriptions"]
            assert len(rows) == 1 and rows[0]["id"] == key and rows[0]["is_active"]
            assert not (await client.get(path, headers=other)).json()["subscriptions"]
        assert (await client.post(LOGOUT)).status_code in (401, 403)
    async with ctx["sessions"]() as db:
        assert await db.scalar(select(func.count()).select_from(SessionRevocation)) == 1


@pytest.mark.asyncio
async def test_legacy_session_logout_and_cleanup(notification_db):
    ctx = notification_db
    now = datetime.now(timezone.utc)
    uid = ctx["profiles"]["shipper"]["id"]
    old = bearer(jwt.encode({"sub": str(uid), "iat": int(now.timestamp()),
                             "exp": now + timedelta(minutes=10)},
                            auth.settings.SECRET_KEY, algorithm=auth.settings.ALGORITHM))
    async with ctx["sessions"]() as db:
        db.add(SessionRevocation(digest="a"*64, expires_at=now-timedelta(days=2)))
        await db.commit()
    async with session_api(ctx) as client:
        assert (await client.get(LISTS[0], headers=old)).status_code == 200
        assert (await client.post(LOGOUT, headers=old)).status_code == 200
        assert (await client.get(LISTS[0], headers=old)).status_code == 401
        assert (await client.get(LISTS[0], headers=ctx["headers"]["shipper"])).status_code == 200
    async with ctx["sessions"]() as db:
        assert await db.get(SessionRevocation, "a"*64) is None
        assert await db.scalar(select(func.count()).select_from(SessionRevocation)) == 1


@pytest.mark.asyncio
async def test_upgrade_and_readiness_preserve_markers(notification_db):
    engine = notification_db["engine"]
    async with engine.begin() as conn:
        await conn.run_sync(SessionRevocation.__table__.drop)
    with pytest.raises(SchemaNotReady):
        await verify_application_schema(engine)
    async with engine.begin() as conn:
        await conn.run_sync(release.prepare_session_revocations)
    async with session_api(notification_db) as client:
        old = notification_db["headers"]["shipper"]
        assert (await client.post(LOGOUT, headers=old)).status_code == 200
        async with engine.begin() as conn:
            await conn.run_sync(release.prepare_session_revocations)
        assert (await client.get(LISTS[1], headers=old)).status_code == 401
    await verify_application_schema(engine)
    async with engine.begin() as conn:
        await conn.execute(text("DROP INDEX uq_transport_subscriptions_active_route"))
    with pytest.raises(SchemaNotReady):
        await verify_application_schema(engine)
    async with engine.begin() as conn:
        await conn.execute(text(
            "CREATE UNIQUE INDEX uq_transport_subscriptions_active_route "
            "ON transport_subscriptions (user_id, from_city, to_city) WHERE is_active IS FALSE"
        ))
    with pytest.raises(SchemaNotReady):
        await verify_application_schema(engine)
