"""
TransportSubscription CRUD — подписки грузовладельцев на транспорт (ADR-016).

Аналог /api/subscriptions/ но для транспортных предложений.
"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from sqlalchemy.exc import IntegrityError
from pydantic import BaseModel, field_validator
from typing import Optional

from app.database import get_db
from app.models.transport_subscription import (
    ACTIVE_ROUTE_INDEX, TRANSPORT_SUBSCRIPTION_LIMIT, TransportSubscription, same_transport_route,
)
from app.services.business_roles import lock_active_user
from app.routers.auth import require_user

router = APIRouter(prefix="/api/transport-subscriptions", tags=["transport-subscriptions"])


class TransportSubCreate(BaseModel):
    from_city:    str
    to_city:      str
    notify_tg:    bool = True
    notify_email: bool = False
    truck_type:   Optional[str] = None
    max_weight_t: Optional[int] = None

    @field_validator("from_city", "to_city")
    @classmethod
    def normalize_city(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Город не может быть пустым")
        return v.lower()


class TransportSubPatch(BaseModel):
    is_active:    Optional[bool] = None
    notify_tg:    Optional[bool] = None
    notify_email: Optional[bool] = None
    truck_type:   Optional[str]  = None
    max_weight_t: Optional[int]  = None


def _sub_to_dict(s: TransportSubscription) -> dict:
    return {
        "id":           s.id,
        "from_city":    s.from_city,
        "to_city":      s.to_city,
        "notify_tg":    s.notify_tg,
        "notify_email": s.notify_email,
        "truck_type":   s.truck_type,
        "max_weight_t": s.max_weight_t,
        "is_active":    s.is_active,
        "created_at":   s.created_at.isoformat() if s.created_at else None,
    }


_DUPLICATE = "Подписка на этот маршрут уже существует"


async def _require_distinct_route(db, user_id, origin, destination):
    # Owner lock is held through commit. Keep multilingual aliases consistent
    # with matching, even when their stored spellings differ.
    rows = await db.execute(
        select(TransportSubscription.from_city, TransportSubscription.to_city).where(
            TransportSubscription.user_id == user_id, TransportSubscription.is_active.is_(True)
        )
    )
    if any(same_transport_route(a, b, origin, destination) for a, b in rows):
        raise HTTPException(409, _DUPLICATE)


async def _commit_route(db):
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        # Only translate a collision on the active route, not other integrity errors.
        cause = exc.orig.__cause__ or exc.orig
        sqlite_key = ("UNIQUE constraint failed: transport_subscriptions.user_id, "
                      "transport_subscriptions.from_city, transport_subscriptions.to_city")
        if getattr(cause, "constraint_name", None) == ACTIVE_ROUTE_INDEX or str(exc.orig) == sqlite_key:
            raise HTTPException(409, _DUPLICATE) from None
        raise


@router.get("/")
async def list_transport_subscriptions(
    db: AsyncSession = Depends(get_db),
    current_user=Depends(require_user),
):
    result = await db.execute(
        select(TransportSubscription)
        .where(TransportSubscription.user_id == current_user.id)
        .order_by(TransportSubscription.created_at.desc())
    )
    subs = result.scalars().all()
    return {"subscriptions": [_sub_to_dict(s) for s in subs], "total": len(subs)}


@router.post("/", status_code=201)
async def create_transport_subscription(
    data: TransportSubCreate,
    db:   AsyncSession = Depends(get_db),
    current_user=Depends(require_user),
):
    current_user = await lock_active_user(db, current_user.id)
    await _require_distinct_route(db, current_user.id, data.from_city, data.to_city)
    count_res = await db.execute(
        select(func.count()).where(TransportSubscription.user_id == current_user.id)
    )
    if count_res.scalar_one() >= TRANSPORT_SUBSCRIPTION_LIMIT:
        raise HTTPException(400, f"Превышен лимит подписок ({TRANSPORT_SUBSCRIPTION_LIMIT})")

    sub = TransportSubscription(
        user_id      = current_user.id,
        from_city    = data.from_city,
        to_city      = data.to_city,
        notify_tg    = data.notify_tg,
        notify_email = data.notify_email,
        truck_type   = data.truck_type,
        max_weight_t = data.max_weight_t,
        is_active    = True,
    )
    db.add(sub)
    await _commit_route(db)
    await db.refresh(sub)
    return {"ok": True, "subscription": _sub_to_dict(sub)}


@router.patch("/{sub_id}")
async def update_transport_subscription(
    sub_id: int,
    data:   TransportSubPatch,
    db:     AsyncSession = Depends(get_db),
    current_user=Depends(require_user),
):
    current_user = await lock_active_user(db, current_user.id)
    result = await db.execute(
        select(TransportSubscription).where(
            TransportSubscription.id == sub_id,
            TransportSubscription.user_id == current_user.id,
        )
    )
    sub = result.scalar_one_or_none()
    if not sub:
        raise HTTPException(404, "Подписка не найдена")

    if data.is_active and not sub.is_active:
        await _require_distinct_route(db, current_user.id, sub.from_city, sub.to_city)
    if data.is_active is not None:
        sub.is_active = data.is_active
    if data.notify_tg is not None:
        sub.notify_tg = data.notify_tg
    if data.notify_email is not None:
        sub.notify_email = data.notify_email
    if data.truck_type is not None:
        sub.truck_type = data.truck_type or None
    if data.max_weight_t is not None:
        sub.max_weight_t = data.max_weight_t

    await _commit_route(db)
    await db.refresh(sub)
    return {"ok": True, "subscription": _sub_to_dict(sub)}


@router.delete("/{sub_id}")
async def delete_transport_subscription(
    sub_id: int,
    db:     AsyncSession = Depends(get_db),
    current_user=Depends(require_user),
):
    current_user = await lock_active_user(db, current_user.id)
    result = await db.execute(
        select(TransportSubscription).where(
            TransportSubscription.id == sub_id,
            TransportSubscription.user_id == current_user.id,
        )
    )
    sub = result.scalar_one_or_none()
    if not sub:
        raise HTTPException(404, "Подписка не найдена")
    await db.delete(sub)
    await db.commit()
    return {"ok": True, "deleted_id": sub_id}
