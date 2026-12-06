"""Source-preserving transport duplicate detection and explicit daily promotion."""
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
import math
import re

from fastapi import HTTPException
from sqlalchemy import DateTime, bindparam, select, text, update

from app.models.transport_offer import TransportOffer
from app.models.user import User
from app.services.listing_freshness import date_is_current, listing_day_start, loading_day
from app.services.route_locations import catalogue_identity, catalogue_key_for_alias
from app.services.transport_capacity import canonical_truck_type


def utc(value):
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def now_utc():
    return datetime.now(timezone.utc)


def bump_fields(offer, now=None):
    now = now or now_utc()
    stored = getattr(offer, "bumped_at", None)
    bumped = utc(stored) if stored else None
    next_time = bumped + timedelta(hours=24) if bumped else None
    eligible = (offer.status == "active" and offer.is_demo is False
                and date_is_current(offer.available_to or offer.available_from, now))
    return {"bumped_at": bumped.isoformat() if bumped else None,
            "next_bump_at": next_time.isoformat() if next_time else None,
            "can_bump": bool(eligible and (next_time is None or next_time <= now))}


def _get(row, key):
    return row.get(key) if isinstance(row, dict) else getattr(row, key, None)


def endpoint(row, side, registry):
    location = _get(row, side + "_location")
    label, city_id = _get(row, side + "_city"), _get(row, side + "_city_id")
    if location is not None and not isinstance(location, dict):
        return None
    if isinstance(location, dict):
        kind = location.get("kind")
        if kind == "settlement":
            identifier = location.get("settlement_id")
            key = location.get("key") or location.get("settlement_key")
            if (identifier is not None and (type(identifier) is not int or identifier < 1)
                    or key is not None and not isinstance(key, str)):
                return None
            city = registry.resolve(city_id=identifier, city_key=key)
            if city and (not key or city.key == key):
                return ("city", city.key)
        elif kind == "border_checkpoint" and isinstance(location.get("key"), str) and location["key"]:
            if catalogue_identity(location["key"]):
                return ("catalog", location["key"])
        elif kind == "point":
            lat, lon = location.get("lat"), location.get("lon")
            country = location.get("country_iso")
            if (isinstance(lat, (float, int)) and not isinstance(lat, bool)
                    and isinstance(lon, (float, int)) and not isinstance(lon, bool)
                    and math.isfinite(lat) and math.isfinite(lon)
                    and -90 <= lat <= 90 and -180 <= lon <= 180
                    and isinstance(country, str) and re.fullmatch(r"[A-Z]{2}", country.upper())):
                # Approx. 0.1 m; never replace a street/POI pin with its city.
                return ("point", country.upper(), round(lat, 6), round(lon, 6))
        # Unknown/malformed saved precision stays individually visible.
        return None
    if city_id is not None and type(city_id) is not int:
        return None
    city = registry.endpoint(label, city_id)
    if city:
        return ("city", city.key)
    checkpoint = catalogue_key_for_alias(label)
    if checkpoint:
        return ("catalog", checkpoint)
    return None


def identity(row, registry):
    """Same owner/precise route/body/capacity; money and display flags are not identity."""
    try:
        capacity = Decimal(str(_get(row, "capacity_kg")))
        start = _get(row, "available_from")
        end = _get(row, "available_to") or start
        if not capacity.is_finite() or start is None or end is None:
            return None
        span = loading_day(start), loading_day(end)
        if span[1] < span[0]:
            return None
    except (InvalidOperation, TypeError, ValueError):
        return None
    origin, destination = endpoint(row, "from", registry), endpoint(row, "to", registry)
    if origin is None or destination is None:
        return None
    key = (_get(row, "user_id"), origin, destination,
           canonical_truck_type(_get(row, "truck_type")), capacity)
    return key, span


async def lock_owner(db, user_id):
    if db.get_bind().dialect.name == "sqlite":
        # SQLite has no FOR UPDATE; take its writer lock without changing data.
        await db.execute(update(User).where(User.id == user_id).values(id=User.id))
    user = (await db.execute(select(User).where(User.id == user_id).with_for_update()
                            .execution_options(populate_existing=True))).scalar_one_or_none()
    if user is None or user.is_deleted or not user.is_active:
        raise HTTPException(403, {"code": "account_unavailable"})


async def reject_duplicate(db, candidate, registry, *, exclude_id=None):
    expected = identity(candidate, registry)
    if expected is None:
        raise HTTPException(422, {"code": "invalid_transport_identity"})
    result = await db.execute(select(TransportOffer).where(
        TransportOffer.user_id == _get(candidate, "user_id"), TransportOffer.status == "active",
        TransportOffer.is_demo.is_(False)).order_by(TransportOffer.id.desc()))
    for row in result.scalars():
        if row.id == exclude_id:
            continue
        actual = identity(row, registry)
        if (actual is not None and actual[0] == expected[0]
                and actual[1][0] <= expected[1][1] and expected[1][0] <= actual[1][1]):
            raise HTTPException(409, {"code": "duplicate_transport_offer", "offer_id": row.id})


def collapse(rows, registry):
    """Read-only exact-span grouping, preserving the query's ranked representative.

Overlapping but nonidentical historic ranges are deliberately not transitively
collapsed. Unknown malformed legacy identity remains individually visible.
"""
    groups, ordered = {}, []
    for row in rows:
        key = identity(row, registry) or ("unresolved", row.id)
        if key not in groups:
            groups[key] = []
            ordered.append(row)
        groups[key].append(row.id)
    hints = {}
    for ids in groups.values():
        for identifier in ids:
            hints[identifier] = {"duplicate_count": len(ids)-1,
                "duplicate_of_offer_id": ids[0] if identifier != ids[0] else None}
    return ordered, hints


async def bump(db, offer, now=None):
    now = now or now_utc()
    fields = bump_fields(offer, now)
    if not (offer.status == "active" and offer.is_demo is False
            and date_is_current(offer.available_to or offer.available_from, now)):
        raise HTTPException(409, {"code": "transport_offer_not_bumpable"})
    if not fields["can_bump"]:
        raise HTTPException(429, {"code": "bump_cooldown", "next_bump_at": fields["next_bump_at"]})
    # Literal, bound DML intentionally bypasses ORM updated_at/onupdate defaults:
    # promotion changes only bumped_at, never dates, creation or confirmation.
    statement = text("UPDATE transport_offers SET bumped_at=:bumped "
        "WHERE id=:id AND user_id=:owner AND status='active' AND is_demo=false "
        "AND coalesce(available_to,available_from)>=:day_start "
        "AND (bumped_at IS NULL OR bumped_at<=:cooldown)").bindparams(
            bindparam("bumped", type_=DateTime(timezone=True)),
            bindparam("day_start", type_=DateTime(timezone=True)),
            bindparam("cooldown", type_=DateTime(timezone=True)))
    changed = await db.execute(statement, {"bumped": now, "id": offer.id, "owner": offer.user_id,
        "day_start": listing_day_start(now), "cooldown": now-timedelta(hours=24)})
    await db.refresh(offer)
    if changed.rowcount != 1:
        fields = bump_fields(offer, now)
        if fields["next_bump_at"] and utc(offer.bumped_at)+timedelta(hours=24) > now:
            raise HTTPException(429, {"code": "bump_cooldown", "next_bump_at": fields["next_bump_at"]})
        raise HTTPException(409, {"code": "transport_offer_not_bumpable"})
