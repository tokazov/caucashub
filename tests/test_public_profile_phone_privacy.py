"""Public views redact phones without changing private names, reviews or contacts."""
import pytest
from sqlalchemy import select

from app.models.deal_review import DealReview
from app.models.user import User
from app.services.public_text import PHONE_REDACTION
from tests.test_publication_journeys import journey  # noqa: F401
from tests.test_public_profiles import profile, get_profile, rate  # noqa: F401
from tests.test_deal_completion_http import complete, personal

pytestmark = pytest.mark.asyncio


@pytest.mark.parametrize("phone", [
    "+995 / 599 / 123 / 456",
    "+995\u200b599\u200b123\u200b456",
    "＋９９５５９９１２３４５６",
    "+995 (599) 123-456",
])
async def test_public_profile_and_legacy_account_route_hide_phone_in_names_without_rewriting_user(profile, phone):
    user_id = profile["ids"]["carrier"]
    original = {"company_name": "Carrier " + phone, "full_name": "Fallback " + phone,
                "city": "Тбилиси " + phone}
    async with profile["sessions"]() as db:
        user = await db.get(User, user_id)
        for key, value in original.items():
            setattr(user, key, value)
        legal_name, contact = user.legal_name_ka, user.phone
        await db.commit()

    public = (await get_profile(profile))["profile"]
    legacy = await profile["client"].get(f"/api/users/{user_id}")
    assert legacy.status_code == 200
    for value in (public, legacy.json()):
        assert value["name"] == "Carrier " + PHONE_REDACTION
        assert value["company_name"] == "Carrier " + PHONE_REDACTION
        assert value["city"] is None  # Unknown text is never a public city fallback.
        assert "phone" not in value and "legal_name_ka" not in value
    async with profile["sessions"]() as db:
        user = await db.get(User, user_id)
        assert {key: getattr(user, key) for key in original} == original
        assert user.legal_name_ka == legal_name and user.phone == contact
    own = await profile["client"].get("/api/users/me", headers=profile["headers"]["carrier"])
    assert own.status_code == 200
    assert own.json()["company_name"] == original["company_name"]
    assert own.json()["phone"] == contact and own.json()["legal_name_ka"] == legal_name


async def test_public_full_name_fallback_redacts_phone_without_using_an_email_as_a_name(profile):
    user_id = profile["ids"]["carrier"]
    async with profile["sessions"]() as db:
        user = await db.get(User, user_id)
        user.company_name = "+995 / 599 / 123 / 456"
        user.full_name = "Real name +995 / 599 / 123 / 456"
        await db.commit()
    public = (await get_profile(profile))["profile"]
    assert public["company_name"] is None
    assert public["name"] == "Real name " + PHONE_REDACTION
    assert "@" not in public["name"]


@pytest.mark.parametrize("source", ["cargo", "transport"])
async def test_public_review_and_author_mask_phones_but_participants_keep_original_review_and_contacts(profile, source):
    deal_id, _ = await complete(profile, source)
    original = "Перевозка 1500 кг за 400 GEL. Телефон +995 / 599 / 123 / 456, private@example.test"
    author_name = "Author +995\u200b599\u200b123\u200b456"
    async with profile["sessions"]() as db:
        author = await db.get(User, profile["ids"]["shipper"])
        author.company_name = author_name
        author_phone = author.phone
        recipient = await db.get(User, profile["ids"]["carrier"])
        recipient_phone = recipient.phone
        await db.commit()
    saved = await rate(profile, deal_id, public_comment=True, comment=original)
    assert saved.status_code == 200, saved.text
    data = await get_profile(profile)
    public = data["reviews"][0]
    assert public["comment"] == f"Перевозка 1500 кг за 400 GEL. Телефон {PHONE_REDACTION}, •••"
    assert public["author"]["name"] == "Author " + PHONE_REDACTION
    assert public["public_comment"] is True and public["score"] == 4
    assert data["profile"]["review_count"] == 1 and data["profile"]["rating"] == 4
    for role in ("shipper", "carrier"):
        own = await personal(profile, role, deal_id)
        review = own["my_review"] if role == "shipper" else own["counterparty_review"]
        assert review["comment"] == original
        assert own["shipper"]["phone"] == author_phone
        assert own["carrier"]["phone"] == recipient_phone
    async with profile["sessions"]() as db:
        review = (await db.execute(select(DealReview).where(DealReview.deal_id == deal_id))).scalar_one()
        author = await db.get(User, profile["ids"]["shipper"])
        assert review.comment == original and review.public_comment is True
        assert author.company_name == author_name


async def test_existing_email_and_long_numeric_identifier_protection_remains_in_public_reviews(profile):
    deal_id, _ = await complete(profile, "cargo")
    original = "OK private@example.test, ИНН404123456, цена 400 GEL"
    saved = await rate(profile, deal_id, public_comment=True, comment=original)
    assert saved.status_code == 200
    public = (await get_profile(profile))["reviews"][0]["comment"]
    assert "private@example.test" not in public and "404123456" not in public
    assert "400 GEL" in public
    assert (await personal(profile, "shipper", deal_id))["my_review"]["comment"] == original
