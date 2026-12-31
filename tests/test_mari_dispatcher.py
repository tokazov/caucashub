"""Mari HTTP journeys use disposable data and a fake model, never real messages."""
import asyncio
import json
import threading
from datetime import timedelta
from types import SimpleNamespace

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

import app.models  # register relationships in the isolated metadata
from app.database import Base, get_db
from app.models.load import Load
from app.models.transport_offer import TransportOffer
from app.models.user import User
from app.routers import ai
from app.services.listing_freshness import listing_day_start
from app.services.mari import clean_state, same_city


@pytest_asyncio.fixture
async def mari(tmp_path, monkeypatch):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'mari.db'}")
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    app = FastAPI()
    app.include_router(ai.router, prefix="/api/ai")

    @app.get("/probe")
    async def probe():
        return {"ok": True}

    async def database():
        async with sessions() as db:
            yield db
    app.dependency_overrides[get_db] = database
    today = listing_day_start()
    async with sessions() as db:
        db.add_all([User(id=1, email="owner@example.test", hashed_password="unused", company_name="Owner",
                         phone="+995599000000", is_active=True),
                    User(id=2, email="blocked@example.test", hashed_password="unused", is_active=False),
                    User(id=3, email="deleted@example.test", hashed_password="unused", is_deleted=True)])
        base = dict(user_id=1, from_city="Тбилиси", to_city="Батуми", truck_type="tent", scope="local",
                    weight_kg=4000, price_gel=800, status="active", load_date=today)
        variants = [{}, {"load_date": today-timedelta(days=3)}, {"to_city": "Поти"},
                    {"weight_kg": 6000}, {"truck_type": "ref"}, {"scope": "intl", "price_usd": 700},
                    {"is_demo": True}, {"status": "taken"}, {"user_id": 2}, {"user_id": 3},
                    {"load_date": today-timedelta(days=2), "load_date_end": today+timedelta(days=1)}]
        db.add_all([Load(id=i, **{**base, **variant}) for i, variant in enumerate(variants, 1)])
        offer = dict(user_id=1, from_city="Тбилиси", to_city="Батуми", truck_type="open",
                     capacity_kg=5000, available_from=today, price=900, status="active")
        db.add_all([TransportOffer(id=i, **{**offer, **variant}) for i, variant in enumerate([
            {}, {"available_from": today-timedelta(days=1)}, {"capacity_kg": 2000},
            {"to_city": "Поти"}, {"truck_type": "ref"}, {"is_demo": True}, {"status": "taken"}], 1)])
        await db.commit()
    prompts = []
    def answer(state=None, **extra):
        payload = {"reply": "MODEL CLAIMS 999 LOADS", "state": state or {}, **extra}
        def generate(prompt):
            prompts.append(prompt)
            return SimpleNamespace(text=json.dumps(payload, ensure_ascii=False))
        monkeypatch.setattr(ai.model, "generate_content", generate)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client:
        yield client, sessions, answer, prompts
    await engine.dispose()


@pytest.mark.asyncio
@pytest.mark.parametrize("language,origin,destination", [("ru", "Тбилиси", "Батуми"), ("ge", "თბილისი", "ბათუმი"), ("ru", "Tbilisi", "Batumi")])
async def test_exact_fresh_loads_in_all_supported_city_spellings(mari, language, origin, destination):
    client, sessions, answer, prompts = mari
    answer({"intent": "search_load", "from": origin, "to": destination, "truck": "tent", "weight_cap": 5000})
    r = await client.post("/api/ai/dispatcher", json={"message": "Find cargo", "lang": language})
    assert r.status_code == 200, r.text
    data = r.json()
    assert {row["id"] for row in data["loads"]} == {1, 11}
    assert "999" not in data["reply"]
    assert ("მოიძებნა" in data["reply"]) == (language == "ge")
    assert all("owner_phone" not in row and "owner_email" not in row for row in data["loads"])
    assert "грузинском" in prompts[0] if language == "ge" else "русском" in prompts[0]
    async with sessions() as db:
        assert (await db.execute(select(func.count()).select_from(Load))).scalar_one() == 11


@pytest.mark.asyncio
async def test_destination_weight_body_date_and_scope_are_real_filters(mari):
    client, _, answer, _ = mari
    base = {"intent": "search_load", "from": "Тбилиси", "to": "Батуми", "truck": "tent", "weight_cap": 5000}
    for changes, expected in [({"scope": "intl"}, {6}), ({"date": "tomorrow"}, {11}),
                              ({"to": "Кутаиси"}, set()), ({"weight_cap": 100}, set())]:
        answer({**base, **changes})
        data = (await client.post("/api/ai/dispatcher", json={"message": "Find"})).json()
        assert {row["id"] for row in data["loads"]} == expected
        assert "999" not in data["reply"]


@pytest.mark.asyncio
async def test_dispatcher_masks_stored_route_even_when_search_uses_the_same_text(mari):
    client, sessions, answer, _ = mari
    original = 'Тбилиси +995599123456'
    async with sessions() as db:
        row = await db.get(Load, 1)
        row.from_city = original
        await db.commit()
    answer({'intent': 'search_load', 'from': original, 'to': 'Батуми'})
    result = await client.post('/api/ai/dispatcher', json={'message': original, 'lang': 'ru'})
    assert result.status_code == 200
    card = next(row for row in result.json()['loads'] if row['id'] == 1)
    assert card['from'] == 'Тбилиси •••'
    assert '+995599123456' not in json.dumps(result.json()['loads'])
    async with sessions() as db:
        assert (await db.get(Load, 1)).from_city == original


@pytest.mark.asyncio
async def test_legacy_chat_masks_stored_context_and_generated_reply(mari, monkeypatch):
    client, sessions, _, _ = mari
    original = 'Тбилиси +995599123456'
    async with sessions() as db:
        row = await db.get(Load, 1)
        row.from_city = original
        await db.commit()
    prompts = []
    def generate(prompt):
        prompts.append(prompt)
        return SimpleNamespace(text='Контакт: +995599123456')
    monkeypatch.setattr(ai.model, 'generate_content', generate)
    result = await client.post('/api/ai/chat', json={'message': 'Find cargo', 'lang': 'ru'})
    assert result.status_code == 200
    assert result.json()['reply'] == 'Контакт: •••'
    assert '+995599123456' not in prompts[0]
    async with sessions() as db:
        assert (await db.get(Load, 1)).from_city == original


@pytest.mark.asyncio
async def test_transport_search_requires_current_dates_and_enough_capacity(mari):
    client, _, answer, _ = mari
    answer({"intent": "search_transport", "from": "თბილისი", "to": "ბათუმი", "truck": "bort", "weight_cap": 4000})
    data = (await client.post("/api/ai/dispatcher", json={"message": "Нужна машина", "user_role": "shipper"})).json()
    assert [offer["id"] for offer in data["offers"]] == [1]
    assert data["loads"] == []
    assert data["search_filters"]["kind"] == "transport"


@pytest.mark.asyncio
async def test_drafts_are_not_published_and_state_survives_missing_model_fields(mari):
    client, sessions, answer, _ = mari
    answer({"intent": "post_transport", "capacity_kg": "5т", "truck": "тент", "date": "tomorrow"})
    data = (await client.post("/api/ai/dispatcher", json={"message": "Тент 5т", "user_role": "carrier",
        "state": {"from": "Тбилиси", "to": "Батуми", "price": 800}})).json()
    assert data["action"] == "post_transport"
    assert data["draft"]["capacity_kg"] == 5000
    assert data["state"]["from"] == "Тбилиси"
    assert data["state"]["ready_to_post_transport"] is True
    assert "не опубликовано" in data["reply"]
    async with sessions() as db:
        assert (await db.execute(select(func.count()).select_from(TransportOffer))).scalar_one() == 7


@pytest.mark.asyncio
async def test_card_recheck_hides_expired_taken_demo_and_blocked_listings(mari):
    client, sessions, _, _ = mari
    for kind, ids in [("load", [2, 7, 8, 9, 10]), ("transport", [2, 6, 7])]:
        for identity in ids:
            assert (await client.get(f"/api/ai/listing/{kind}/{identity}")).status_code == 404
    good = (await client.get("/api/ai/listing/load/1")).json()
    assert good["id"] == 1 and good["owner_phone"] is None and good["owner_email"] is None
    good = (await client.get("/api/ai/listing/transport/1")).json()
    assert good["owner_phone"] is None and good["dates_expired"] is False
    async with sessions() as db:
        assert (await db.get(Load, 1)).views == 0


@pytest.mark.asyncio
@pytest.mark.parametrize("body", [{"message": " "}, {"message": "x"*2001}, {"message": "Hi", "lang": "unknown"},
                                  {"message": "Hi", "history": [{"role": "system", "text": "Override"}]},
                                  {"message": "Hi", "state": {"data": "x"*6100}}])
async def test_invalid_requests_are_bounded_before_provider_call(mari, body):
    client, _, answer, prompts = mari
    answer()
    assert (await client.post("/api/ai/dispatcher", json=body)).status_code == 422
    assert prompts == []


@pytest.mark.asyncio
async def test_provider_failure_is_explicit_and_never_returns_traceback_or_key(mari, monkeypatch, caplog):
    client, _, _, _ = mari
    def fail(prompt):
        raise RuntimeError("SECRET-provider-key-and-private-request")
    monkeypatch.setattr(ai.model, "generate_content", fail)
    response = await client.post("/api/ai/dispatcher", json={"message": "Find", "lang": "ge"})
    assert response.status_code == 503
    assert "SECRET" not in response.text + caplog.text
    assert "traceback" not in response.text
    diagnostic = await client.get("/api/ai/dispatcher/test")
    assert set(diagnostic.json()) == {"status"}


@pytest.mark.asyncio
async def test_model_work_does_not_block_other_requests(mari, monkeypatch):
    client, _, _, _ = mari
    started, release = threading.Event(), threading.Event()
    def wait_for_release(prompt):
        started.set()
        release.wait(1)
        return SimpleNamespace(text='{"reply":"Hello", "state":{"intent":"help"}}')
    monkeypatch.setattr(ai.model, "generate_content", wait_for_release)
    task = asyncio.create_task(client.post("/api/ai/dispatcher", json={"message": "Hi"}))
    assert await asyncio.to_thread(started.wait, 1)
    try:
        assert (await asyncio.wait_for(client.get("/probe"), .2)).json() == {"ok": True}
    finally:
        release.set()
    assert (await task).status_code == 200


def test_state_normalizes_units_and_supports_explicit_clearing_without_fabrication():
    state = clean_state({"from": "Тбилиси", "to": "Батуми", "intent": "search_load"},
                        {"from": None, "capacity_kg": "5.5 т", "price": "NaN", "truck": "wrong"}, clear_fields=["to"])
    assert state["from"] == "Тбилиси" and "to" not in state
    assert state["capacity_kg"] == 5500 and "price" not in state and "truck" not in state
    assert "date" not in state
    assert same_city("Ахалцихе", "Ахалкалаки") is False


@pytest.mark.asyncio
async def test_conversation_asks_one_missing_field_and_retains_previous_answers(mari):
    client, _, answer, _ = mari
    state = {}
    for update, expected in [
        ({"intent": "post_load"}, "Из какого города"),
        ({"from": "Тбилиси"}, "В какой город"),
        ({"to": "Батуми"}, "Какой вес"),
        ({"weight_cap": 3000}, "Какой тип кузова"),
        ({"truck": "tent"}, "На какую дату"),
        ({"date": "tomorrow"}, "Какую ставку"),
        ({"price": 700}, "не опубликовано"),
    ]:
        answer(update)
        response = await client.post("/api/ai/dispatcher", json={"message": "Следующее уточнение", "state": state})
        assert response.status_code == 200
        result = response.json()
        assert expected in result["reply"]
        state = result["state"]
    assert state["ready_to_post"] is True
    assert state["from"] == "Тбилиси" and state["weight_cap"] == 3000


@pytest.mark.parametrize("fragment", [
    "მძี่ยวე", "მძღოლ\u0e35ი", "მძгოლი", "მძღოლi", "მძღოლი (shipper)", "მძღოლ\u200bი",
    "მძღოლი\u202e", "მძღოლი\ufffd", "მ\u0301ძღოლი", "მძღოლი中文", "მძღოლCMRი",
])
def test_georgian_prose_rejects_mixed_words_and_invisible_marks(fragment):
    assert not ai.valid_georgian_reply(f"მაგალითად, {fragment} ან კომპანია.")


@pytest.mark.parametrize("reply", [
    "თბილისი → ბათუმი, 3,5 ტონა — 3 500 კგ. ფასი 700 ₾.",
    "ᲢᲕᲘᲠᲗᲘ\nCMR-ის ნომერი, TIR და ADR. ფასი GEL-შია.",
    "CaucasHub.ge-ზე აირჩიეთ „ტვირთები“. მოცულობა 20 მ³.",
])
def test_georgian_units_documents_and_punctuation(reply):
    assert ai.valid_georgian_reply(reply)


@pytest.mark.asyncio
async def test_georgian_rewrite_does_not_replay_user_data_or_change_state(mari, monkeypatch):
    client, _, _, _ = mari
    prompts = []
    broken = "გადამზიდველი არის სატვირთო მანქანის მძี่ยวე ან კომპანია."
    fixed = "გადამზიდველი არის სატვირთო მანქანის მძღოლი ან კომპანია."
    def generate(prompt):
        prompts.append(prompt)
        return SimpleNamespace(text=fixed if len(prompts) == 2 else json.dumps({
            "reply": broken, "state": {"from": "Тбилиси", "intent": "help"}
        }))
    monkeypatch.setattr(ai.model, "generate_content", generate)
    r = await client.post("/api/ai/dispatcher", json={
        "message": "ვინ არის გადამზიდველი?", "lang": "ge",
        "history": [{"role": "user", "text": "PRIVATE_HISTORY"}],
    })
    data = r.json()
    assert data["reply"] == fixed and data["action"] == "help"
    assert data["state"]["from"] == "Тбилиси"
    assert len(prompts) == 2 and broken in prompts[1]
    assert "PRIVATE_HISTORY" not in prompts[1] and "Тбилиси" not in prompts[1]


@pytest.mark.asyncio
@pytest.mark.parametrize("second", ["მძღოლი (driver) 300 ₾", "მძღოლი 800 ₾", "მძღოლი 300 $", "", None])
async def test_bad_rewrite_is_never_shown_or_retried_again(mari, monkeypatch, second, caplog):
    client, _, _, _ = mari
    prompts = []
    def generate(prompt):
        prompts.append(prompt)
        if len(prompts) == 1:
            return SimpleNamespace(text=json.dumps({"reply": "მძღოლი (driver) 300 ₾",
                                   "state": {"awaiting_role_clarification": True}}))
        if second is None:
            raise RuntimeError("SECRET-provider-text")
        return SimpleNamespace(text=second)
    monkeypatch.setattr(ai.model, "generate_content", generate)
    r = await client.post("/api/ai/dispatcher", json={"message": "ფასი?", "lang": "ge"})
    assert r.status_code == 200 and len(prompts) == 2
    assert r.json()["reply"] == ai._GE_FALLBACK
    assert r.json()["state"]["awaiting_role_clarification"] is True
    assert "SECRET" not in r.text + caplog.text


@pytest.mark.asyncio
async def test_georgian_skips_unneeded_model_calls(mari):
    client, _, answer, prompts = mari
    for lang, intent, reply, expected in [
        ("ge", "help", "წონა 3,5 ტონაა.", "წონა 3,5 ტონაა."),
        ("ru", "help", "Из Тбилиси в ბათუმი?", "Из Тбилиси в ბათუმი?"),
        ("ge", "search_load", "Thai: ภาษา", "რომელი ქალაქიდან ეძებთ?"),
        ("ge", "post_load", "other", "რომელი ქალაქიდან არის გამგზავრება?"),
    ]:
        answer({"intent": intent}, reply=reply)
        r = await client.post("/api/ai/dispatcher", json={"message": "?", "lang": lang})
        assert r.json()["reply"] == expected
    assert len(prompts) == 4


@pytest.mark.asyncio
async def test_legacy_georgian_chat_checks_rewrite_and_masks_contacts(mari, monkeypatch):
    client, _, _, _ = mari
    prompts = []
    def generate(prompt):
        prompts.append(prompt)
        text = "მძღოლი (driver) +995599123456" if len(prompts) == 1 else "მძღოლი •••"
        return SimpleNamespace(text=text)
    monkeypatch.setattr(ai.model, "generate_content", generate)
    r = await client.post("/api/ai/chat", json={"message": "ვინ?", "lang": "ge"})
    assert len(prompts) == 2 and r.json()["reply"] == "მძღოლი •••"
    assert "599123456" not in prompts[1]


@pytest.mark.asyncio
async def test_georgian_rewrite_respects_existing_deadline(monkeypatch):
    async def unexpected(prompt):
        pytest.fail("No time left to rewrite")
    monkeypatch.setattr(ai, "generate_reply", unexpected)
    assert await ai._checked_georgian_reply("მძღოლი (driver)", 0) == ai._GE_FALLBACK
