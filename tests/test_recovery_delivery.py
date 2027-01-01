"""Password/phone challenges never use real delivery or the default database."""
import asyncio
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
import pytest_asyncio
from fastapi import BackgroundTasks
from sqlalchemy import select, update

from app.models.user import ResetCode, User
from app.routers import auth, users
from app.services import notification_channels as channels
from tests.test_notification_inbox import notification_db  # noqa: F401


pytestmark = pytest.mark.asyncio
ACCEPTED = channels.DeliveryResult("sent", provider_id="fixture")
EMAIL = "shipper@example.test"


@pytest_asyncio.fixture
async def isolated(notification_db, monkeypatch):
    app = notification_db["client"]._transport.app
    app.include_router(auth.router, prefix="/api/auth")
    app.include_router(users.router, prefix="/api/users")
    sender = AsyncMock(return_value=ACCEPTED)
    monkeypatch.setattr(channels, "send_email", sender)
    monkeypatch.setattr(auth, "_login_attempts", {})
    monkeypatch.setattr(users, "_phone_change_codes", {})
    now = [datetime.now(timezone.utc)]
    monkeypatch.setattr(auth, "_utcnow", lambda: now[0])
    values = iter((101010, 202020, 303030))
    monkeypatch.setattr(auth, "secrets", SimpleNamespace(
        token_urlsafe=auth.secrets.token_urlsafe, randbelow=lambda _: next(values)))
    return SimpleNamespace(client=notification_db["client"], sessions=notification_db["sessions"],
                           headers=notification_db["headers"]["shipper"], now=now, sender=sender)


async def request(ctx, email=EMAIL):
    response = await ctx.client.post("/api/auth/forgot-password", json={"email": email})
    assert response.status_code == 200 and response.json() == {"message": auth._FORGOT_MESSAGE}


async def reset_row(ctx):
    async with ctx.sessions() as db:
        return (await db.scalars(select(ResetCode))).one_or_none()


async def reset(ctx, code):
    return await ctx.client.post("/api/auth/reset-password", json={
        "email": EMAIL, "code": code, "new_password": "FixtureChanged84!"})


@pytest.mark.parametrize("state", ["failed", "skipped", "retry", "unknown", "exception"])
async def test_unconfirmed_mail_never_activates_code_and_retry_respects_limits(isolated, state):
    ctx = isolated
    if state == "exception":
        ctx.sender.side_effect = RuntimeError("synthetic")
    else:
        ctx.sender.return_value = channels.DeliveryResult(state)
    await request(ctx)
    initial = await reset_row(ctx)
    assert not auth._reset_matches(EMAIL, "101010", initial.code)
    assert (await reset(ctx, "101010")).status_code == 400
    await request(ctx)
    assert ctx.sender.await_count == 1
    ctx.now[0] += timedelta(seconds=61)
    ctx.sender.side_effect = None
    ctx.sender.return_value = ACCEPTED
    await request(ctx)
    confirmed = await reset_row(ctx)
    assert confirmed.expires_at == initial.expires_at
    assert (confirmed.attempts, confirmed.request_count) == (1, 2)
    assert auth._reset_matches(EMAIL, "202020", confirmed.code)
    assert (await reset(ctx, "202020")).status_code == 200
    assert await reset_row(ctx) is None


@pytest.mark.parametrize("state", ["failed", "unknown"])
async def test_failed_resend_preserves_only_last_accepted_code(isolated, state):
    ctx = isolated
    await request(ctx)
    before = await reset_row(ctx)
    ctx.sender.return_value = channels.DeliveryResult(state)
    ctx.now[0] += timedelta(seconds=61)
    await request(ctx)
    after = await reset_row(ctx)
    assert after.code == before.code and after.expires_at == before.expires_at
    assert after.request_count == 2
    assert (await reset(ctx, "202020")).status_code == 400
    assert (await reset(ctx, "101010")).status_code == 200


async def test_response_precedes_lookup_and_uses_injected_bind_after_session_close(isolated):
    ctx = isolated
    jobs = BackgroundTasks()
    async with ctx.sessions() as db:
        result = await auth.forgot_password(auth.ForgotRequest(email=EMAIL),
            SimpleNamespace(client=None), jobs, db)
        assert result == {"message": auth._FORGOT_MESSAGE}
        assert not db.in_transaction() and not ctx.sender.called
    assert await reset_row(ctx) is None
    await jobs()
    assert ctx.sender.await_count == 1
    assert auth._reset_matches(EMAIL, "101010", (await reset_row(ctx)).code)


@pytest.mark.parametrize("action", ["newer", "consumed", "expired", "suspended", "incorrect"])
async def test_delayed_ack_cannot_restore_revoked_state_or_erase_attempts(isolated, action):
    ctx = isolated
    await request(ctx)
    ctx.now[0] += timedelta(seconds=61)
    entered, release = asyncio.Event(), asyncio.Event()

    async def deliver(*args, **kwargs):
        if not entered.is_set():
            entered.set()
            await release.wait()
        return ACCEPTED

    ctx.sender.side_effect = deliver
    delayed = asyncio.create_task(request(ctx))
    try:
        await asyncio.wait_for(entered.wait(), 5)
        # The sender is still waiting, so taking the same user lock proves
        # provider I/O is outside both database transactions.
        async with ctx.sessions() as db:
            await asyncio.wait_for(auth._locked_password_user(db, email=EMAIL), 5)
            pending = await asyncio.wait_for(auth._latest_reset(db, EMAIL), 5)
            assert not auth._reset_matches(EMAIL, "202020", pending.code)
            if action == "suspended":
                await db.execute(update(User).where(User.email == EMAIL).values(is_active=False))
            await db.commit()
        if action == "newer":
            ctx.now[0] += timedelta(seconds=61)
            await request(ctx)
        elif action == "consumed":
            assert (await reset(ctx, "101010")).status_code == 200
        elif action == "expired":
            ctx.now[0] += timedelta(minutes=16)
        elif action == "incorrect":
            assert (await reset(ctx, "000000")).status_code == 400
    finally:
        release.set()
        await asyncio.wait_for(delayed, 5)
    row = await reset_row(ctx)
    if action == "consumed":
        assert row is None
    elif action == "incorrect":
        assert row.attempts == 1 and auth._reset_matches(EMAIL, "202020", row.code)
    else:
        assert not auth._reset_matches(EMAIL, "202020", row.code)
        if action == "newer":
            assert auth._reset_matches(EMAIL, "303030", row.code)


async def phone_request(ctx):
    return await ctx.client.post("/api/users/me/request-phone-change", headers=ctx.headers,
                                 json={"new_phone": "+995599830004"})


@pytest.mark.parametrize("state", ["empty", "failed", "unknown", "exception"])
async def test_phone_no_unconfirmed_code(isolated, state):
    ctx = isolated
    if state == "empty":
        async with ctx.sessions() as db:
            await db.execute(update(User).where(User.email == EMAIL).values(email="  "))
            await db.commit()
    elif state == "exception":
        ctx.sender.side_effect = RuntimeError("synthetic")
    else:
        ctx.sender.return_value = channels.DeliveryResult(state)
    assert (await phone_request(ctx)).status_code == 503
    assert ctx.sender.await_count == (0 if state == "empty" else 1)
    assert not users._phone_change_codes


async def test_older_phone_failure_cannot_clear_newer_verification(isolated):
    ctx = isolated
    entered, release = asyncio.Event(), asyncio.Event()

    async def deliver(*args, **kwargs):
        if not entered.is_set():
            entered.set()
            await release.wait()
            return channels.DeliveryResult("failed")
        return ACCEPTED

    ctx.sender.side_effect = deliver
    delayed = asyncio.create_task(phone_request(ctx))
    try:
        await asyncio.wait_for(entered.wait(), 5)
        assert users._phone_change_codes[1]["code"] is None
        assert (await phone_request(ctx)).status_code == 200
        newest = users._phone_change_codes[1]
    finally:
        release.set()
        response = await asyncio.wait_for(delayed, 5)
    assert response.status_code == 409
    assert users._phone_change_codes[1] is newest and newest["code"]
