from app.services.admin_auth import admin_secret_matches
from fastapi import APIRouter, Depends, Query, HTTPException, Header, Request, BackgroundTasks
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, or_
from app.database import get_db
from app.models.load import Load, LoadStatus
from app.models.user import User
from pydantic import BaseModel, field_validator, Field
from typing import Optional, Literal, Annotated
from datetime import datetime, timezone
# ADR-010: require_user из auth — проверяет is_deleted, is_active, password_changed_at
from app.routers.auth import require_user
from app.services.city_identity import (
    city_registry, city_filter_clause, route_scope_clause,
    public_route_metadata, apply_publication_cities, route_scope,
)

from app.services.listing_freshness import (
    current_load_conditions, date_is_current, loading_day, parse_loading_day,
)
from app.services.route_locations import RouteLocationInput, location_filter_clause
from app.services.public_ratings import public_ratings, public_rating_fields
from app.services.public_text import redact_public_phones
from app.services.public_location_text import redact_public_route_metadata
from app.services.business_roles import lock_active_user, require_business_role

router = APIRouter()

class LoadCreate(BaseModel):
    from_location: Optional[RouteLocationInput] = None
    to_location: Optional[RouteLocationInput] = None
    from_city: str
    from_address: Optional[str] = None
    to_city: str
    from_city_id: Optional[int] = Field(None, ge=1, strict=True)
    to_city_id: Optional[int] = Field(None, ge=1, strict=True)
    from_city_key: Optional[str] = Field(None, max_length=150)
    to_city_key: Optional[str] = Field(None, max_length=150)
    to_address: Optional[str] = None
    scope: Literal["local", "intl"] = "local"
    weight_kg: float
    volume_m3: Optional[float] = None
    truck_type: str = "tent"
    cargo_desc: Optional[str] = None
    price_usd: Optional[float] = None
    price_gel: Optional[float] = None
    payment_type: Optional[str] = None
    load_date: Optional[datetime] = None
    load_date_end: Optional[datetime] = None
    is_urgent: bool = False
    company_name: Optional[str] = None   # название компании для отображения

    @field_validator("load_date", "load_date_end", mode="before")
    @classmethod
    def validate_loading_day(cls, value):
        return parse_loading_day(value)

    @field_validator("from_city", "to_city")
    @classmethod
    def validate_city(cls, value):
        value = value.strip()
        if not value or len(value) > 100:
            raise ValueError("Укажите город длиной от 1 до 100 символов")
        return value

class LoadUpdate(BaseModel):
    from_location: Optional[RouteLocationInput] = None
    to_location: Optional[RouteLocationInput] = None
    from_city: Optional[str] = None
    from_address: Optional[str] = None
    to_city: Optional[str] = None
    from_city_id: Optional[int] = Field(None, ge=1, strict=True)
    to_city_id: Optional[int] = Field(None, ge=1, strict=True)
    from_city_key: Optional[str] = Field(None, max_length=150)
    to_city_key: Optional[str] = Field(None, max_length=150)
    to_address: Optional[str] = None
    weight_kg: Optional[float] = None
    truck_type: Optional[str] = None
    cargo_desc: Optional[str] = None
    price_usd: Optional[float] = None
    price_gel: Optional[float] = None
    payment_type: Optional[str] = None
    load_date: Optional[datetime] = None
    load_date_end: Optional[datetime] = None
    is_urgent: Optional[bool] = None

    @field_validator("load_date", "load_date_end", mode="before")
    @classmethod
    def validate_loading_day(cls, value):
        return parse_loading_day(value)

    @field_validator("from_city", "to_city")
    @classmethod
    def validate_city(cls, value):
        if value is None:
            return value
        return LoadCreate.validate_city(value)

def validate_loading_period(start, end):
    if start is None:
        raise HTTPException(status_code=422, detail="Укажите дату загрузки")
    if end is not None and loading_day(end) < loading_day(start):
        raise HTTPException(status_code=422, detail="Дата окончания не может быть раньше даты начала")
    if not date_is_current(end or start):
        raise HTTPException(status_code=400, detail="load_date cannot be in the past")


def load_to_dict(load: Load, company_name: str = None, user: object = None, show_contacts: bool = False, review_summary=None, registry=None, *, public_text: bool = True) -> dict:  # noqa: E741
    """Конвертируем Load в dict для фронтенда."""
    # Берём company_name: явный параметр → user объект → fallback
    from app.services.user_display import display_name
    co = company_name
    if not co and user:
        co = display_name(user)
    if not co:
        co = "CaucasHub"

    # Рейтинг и рейсы из профиля
    verified = public_rating_fields(review_summary)
    rat = str(verified["rating"]) if verified["rating"] is not None else None
    trips = 0
    completed_deals = 0
    ratings_received = 0
    if user:
        trips = user.trips_count or 0
        completed_deals = getattr(user, 'completed_deals_count', 0) or 0
        ratings_received = verified["review_count"]

    text = redact_public_phones if public_text else lambda value: value
    route = public_route_metadata(load, registry)
    if public_text:
        route = redact_public_route_metadata(route)
    show_contacts = show_contacts and not public_text
    return {
        "id": load.id,
        **route,
        "from": text(load.from_city),
        "from2": text(load.from_address or load.from_city),
        "to": text(load.to_city),
        "to2": text(load.to_address or load.to_city),
        "declared_scope": load.scope.value if hasattr(load.scope, 'value') else str(load.scope),
        "scope": route["route_scope"],
        "kg": load.weight_kg,
        "type": load.truck_type.value if hasattr(load.truck_type, 'value') else str(load.truck_type),
        "typeLabel": {"tent":"Тент","ref":"Рефрижератор","reftent":"Рефтент","megatent":"Мегатент","bort":"Бортовой","termos":"Термос","gazel":"Фургон","container":"Контейнер","auto":"Автовоз","evacuator":"Эвакуатор","cistern":"Цистерна","grain":"Зерновоз","dump":"Самосвал","other":"Другой"}.get(
            load.truck_type.value if hasattr(load.truck_type,'value') else str(load.truck_type), "Тент"),
        "price": load.price_gel or load.price_usd or 0,
        "cur": "₾" if load.price_gel else ("$" if load.price_usd else "₾"),
        "desc": text(load.cargo_desc or ""),
        "pay": text(load.payment_type or "Нал"),
        "urgent": load.is_urgent,
        "status": load.status.value if hasattr(load.status, 'value') else str(load.status),
        "badge": "urgent" if load.is_urgent else None,
        "date": loading_day(load.load_date).strftime("%d.%m.%y") if load.load_date else None,
        "date2": loading_day(load.load_date_end).strftime("%d.%m.%y") if load.load_date_end else None,
        "load_date": loading_day(load.load_date).isoformat() if load.load_date else None,
        "load_date_end": loading_day(load.load_date_end).isoformat() if load.load_date_end else None,
        "co": text(co),
        "rat": rat,
        **verified,
        "trips": trips,
        "completed_deals": completed_deals,   # 3.1
        "ratings_received": ratings_received,  # 3.1
        "user_id": load.user_id,
        "views": load.views or 0,
        "is_demo": getattr(load, 'is_demo', False),  # ADR-012
        "is_promoted": bool(getattr(load, 'is_boosted', False)),
        "promoted_until": None,
        "owner_verified": bool(user.is_verified) if user else False,  # 2.4.4
        "created_at": load.created_at.isoformat() if load.created_at else None,
        # Контакты владельца — только для платных планов
        "owner_phone": (user.phone if user else None) if show_contacts else None,
        "owner_email": (user.email if user else None) if show_contacts else None,
    }

@router.get("/")
async def get_loads(
    scope: Annotated[Optional[Literal["local", "intl"]], Query()] = None,
    from_city: Optional[str] = Query(None),
    to_city: Optional[str] = Query(None),
    truck_type: Optional[str] = Query(None),
    limit: int = Query(50, le=200),
    offset: int = Query(0),
    db: AsyncSession = Depends(get_db),
    from_city_id: Annotated[Optional[int], Query(ge=1)] = None,
    to_city_id: Annotated[Optional[int], Query(ge=1)] = None,
    from_city_key: Annotated[Optional[str], Query(max_length=150)] = None,
    to_city_key: Annotated[Optional[str], Query(max_length=150)] = None,
    from_location_key: Annotated[Optional[str], Query(max_length=150)] = None,
    to_location_key: Annotated[Optional[str], Query(max_length=150)] = None,
):
    registry = await city_registry(db)
    q = select(Load).where(*current_load_conditions())

    try:
        for prefix, text, identity, key, location_key in (
            ("from", from_city, from_city_id, from_city_key, from_location_key),
            ("to", to_city, to_city_id, to_city_key, to_location_key),
        ):
            if text or identity is not None or key or location_key:
                special = location_filter_clause(Load, prefix, text=text, key=location_key)
                if location_key:
                    if special is None:
                        raise ValueError("Неизвестный идентификатор точки")
                    q = q.where(special)
                else:
                    legacy = await city_filter_clause(db, registry,
                        getattr(Load, prefix + "_city"), getattr(Load, prefix + "_city_id"),
                        text=text, city_id=identity, city_key=key)
                    q = q.where(or_(legacy, special) if special is not None else legacy)
        if scope:
            q = q.where(await route_scope_clause(db, registry, Load, scope))
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    if truck_type:
        q = q.where(Load.truck_type == truck_type)

    total = (await db.execute(select(func.count()).select_from(q.subquery()))).scalar_one()

    # Продвинутые грузы первые, потом срочные, потом по дате
    q = q.order_by(Load.is_boosted.desc(), Load.is_urgent.desc(), Load.created_at.desc())
    q = q.limit(limit).offset(offset)

    result = await db.execute(q)
    loads = result.scalars().all()

    # Подгружаем пользователей одним запросом
    user_ids = list({lo.user_id for lo in loads if lo.user_id})
    users_map: dict = {}
    if user_ids:
        uq = await db.execute(select(User).where(User.id.in_(user_ids)))
        for u in uq.scalars().all():
            users_map[u.id] = u

    ratings = await public_ratings(db, user_ids)
    return {"loads": [load_to_dict(lo, user=users_map.get(lo.user_id),
                    review_summary=ratings.get(lo.user_id), registry=registry) for lo in loads], "total": total}

@router.post("/")
async def create_load(data: LoadCreate, request: Request,
                      background_tasks: BackgroundTasks,
                      db: AsyncSession = Depends(get_db),
                      current_user: User = Depends(require_user)):
    from app.services.exchange_rate import get_usd_gel_rate, convert_gel_to_usd, convert_usd_to_gel
    from app.services.idempotency import check_idempotency, save_idempotency, make_idempotent_response
    from app.services.plan_check import check_loads_limit
    user_id = current_user.id
    cached, replayed = await check_idempotency(request, db, scope="create_load", user_id=user_id)
    if replayed:
        return make_idempotent_response(cached)

    current_user = await lock_active_user(db, user_id)
    cached, replayed = await check_idempotency(request, db, scope="create_load", user_id=user_id)
    if replayed:
        return make_idempotent_response(cached)
    require_business_role(current_user, "shipper")
    from app.services.legal_workflow import require_platform_acceptance
    await require_platform_acceptance(db, user_id)

    # Проверяем лимит активных грузов по тарифу
    active_count_res = await db.execute(
        select(func.count()).where(Load.user_id == user_id, *current_load_conditions())
    )
    active_count = active_count_res.scalar_one()
    ok, limit_err = check_loads_limit(current_user, active_count)
    if not ok:
        raise HTTPException(status_code=403, detail=limit_err)

    load_data = data.model_dump(exclude={"company_name"})

    # Фикс 1: Серверная валидация веса и цены (P1 Cat4)
    w = load_data.get("weight_kg")
    if w is None or w <= 0 or w > 50000:
        raise HTTPException(status_code=422, detail="weight_kg должен быть от 1 до 50000 кг")
    p_gel = load_data.get("price_gel") or 0
    p_usd = load_data.get("price_usd") or 0
    if p_gel <= 0 and p_usd <= 0:
        raise HTTPException(status_code=422, detail="Укажите цену груза (price_gel или price_usd > 0)")

    if not load_data.get("load_date"):
        load_data["load_date"] = parse_loading_day(datetime.now(timezone.utc))
    validate_loading_period(load_data["load_date"], load_data["load_date_end"])

    # Трек 9: нормализуем payment_type
    if load_data.get("payment_type"):
        from app.services.dictionaries import normalize_payment_type
        load_data["payment_type"] = normalize_payment_type(load_data["payment_type"])

    # Категория 4 Part A: XSS-санитизация текстовых полей
    from app.services.normalizers import sanitize_text
    if load_data.get("cargo_desc"):
        load_data["cargo_desc"] = sanitize_text(load_data["cargo_desc"], max_length=1000)
    if load_data.get("from_city"):
        load_data["from_city"] = sanitize_text(load_data["from_city"], max_length=100)
    if load_data.get("to_city"):
        load_data["to_city"] = sanitize_text(load_data["to_city"], max_length=100)
    if load_data.get("from_address"):
        load_data["from_address"] = sanitize_text(load_data["from_address"], max_length=200)
    if load_data.get("to_address"):
        load_data["to_address"] = sanitize_text(load_data["to_address"], max_length=200)

    # ADR-006: получаем курс NBG и заполняем обе валюты
    rate = await get_usd_gel_rate()
    load_data["exchange_rate_at_creation"] = rate
    if load_data.get("price_gel") and not load_data.get("price_usd"):
        load_data["price_usd"] = convert_gel_to_usd(load_data["price_gel"], rate)
    elif load_data.get("price_usd") and not load_data.get("price_gel"):
        load_data["price_gel"] = convert_usd_to_gel(load_data["price_usd"], rate)

    try:
        registry = await apply_publication_cities(db, load_data)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    actual_scope = public_route_metadata(Load(**load_data), registry)["route_scope"]
    if actual_scope in {"local", "intl"}:
        load_data["scope"] = actual_scope
    load = Load(**load_data, user_id=user_id)
    db.add(load)
    # Commit the listing and its replayable response together. A cache failure
    # must not leave a saved listing behind an error shown to the user.
    await db.flush()
    await db.refresh(load)
    ratings = await public_ratings(db, [user_id])
    response_dict = load_to_dict(load, data.company_name, review_summary=ratings.get(user_id), registry=registry, public_text=False)
    await save_idempotency(request, db, scope="create_load", user_id=user_id,
                           response_status=200, response_body=response_dict, strict=True)
    await db.commit()
    # Инвалидируем кеш счётчиков (Трек 11.2)
    from app.routers.stats import invalidate_counters_cache
    invalidate_counters_cache()

    # Этап 2 подписок (ADR-014): матчинг и уведомления в фоне
    from app.services.subscription_matcher import notify_subscribers
    background_tasks.add_task(notify_subscribers, load, db)

    return response_dict

@router.put("/{load_id}")
async def update_load(load_id: int, data: LoadUpdate, db: AsyncSession = Depends(get_db),
                      current_user: User = Depends(require_user)):
    user_id = current_user.id
    result = await db.execute(select(Load).where(Load.id == load_id))
    load = result.scalar_one_or_none()
    if not load:
        raise HTTPException(status_code=404, detail="Not found")
    if load.user_id != user_id:
        raise HTTPException(status_code=403, detail="Not your load")
    # 7.6.4: нельзя редактировать отменённый/завершённый груз
    current_status = load.status.value if hasattr(load.status, "value") else str(load.status)
    if current_status in ("canceled", "completed"):
        raise HTTPException(status_code=400, detail=f"Нельзя редактировать груз со статусом {current_status}")
    updates = data.model_dump(exclude_none=True)
    date_fields = data.model_fields_set & {"load_date", "load_date_end"}
    if date_fields:
        if "load_date_end" in date_fields:
            updates["load_date_end"] = data.load_date_end  # explicit null clears the period
        start = data.load_date if "load_date" in date_fields else load.load_date
        end = updates.get("load_date_end", load.load_date_end)
        validate_loading_period(start, end)
        # Renewing a hidden listing consumes a tariff slot just like creation.
        was_current = date_is_current(load.load_date_end or load.load_date)
        if not was_current and load.status == LoadStatus.active:
            from app.services.plan_check import check_loads_limit
            count = (await db.execute(select(func.count()).select_from(Load).where(
                Load.user_id == user_id, Load.id != load_id, *current_load_conditions()
            ))).scalar_one()
            ok, limit_err = check_loads_limit(current_user, count)
            if not ok:
                raise HTTPException(status_code=403, detail=limit_err)
    # Фикс 1: Валидация при обновлении
    if "weight_kg" in updates:
        w = updates["weight_kg"]
        if w <= 0 or w > 50000:
            raise HTTPException(status_code=422, detail="weight_kg должен быть от 1 до 50000 кг")
    if "price_gel" in updates or "price_usd" in updates:
        new_gel = updates.get("price_gel", load.price_gel or 0)
        new_usd = updates.get("price_usd", load.price_usd or 0)
        if (new_gel or 0) <= 0 and (new_usd or 0) <= 0:
            raise HTTPException(status_code=422, detail="Укажите цену груза > 0")
    try:
        registry = await apply_publication_cities(db, updates, existing=load)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    for k, v in updates.items():
        if hasattr(load, k):
            setattr(load, k, v)
    actual_scope = public_route_metadata(load, registry)["route_scope"]
    if actual_scope in {"local", "intl"}:
        load.scope = actual_scope
    await db.commit()
    await db.refresh(load)
    # Инвалидируем кеш (статус мог измениться — Трек 11.2)
    from app.routers.stats import invalidate_counters_cache
    invalidate_counters_cache()
    ratings = await public_ratings(db, [load.user_id])
    return load_to_dict(load, review_summary=ratings.get(load.user_id), registry=registry, public_text=False)

@router.delete("/{load_id}")
async def delete_load(load_id: int, db: AsyncSession = Depends(get_db),
                      current_user: User = Depends(require_user)):
    user_id = current_user.id
    result = await db.execute(select(Load).where(Load.id == load_id))
    load = result.scalar_one_or_none()
    if not load:
        raise HTTPException(status_code=404, detail="Not found")
    if load.user_id != user_id:
        raise HTTPException(status_code=403, detail="Not your load")
    # Нельзя отменить груз с активной сделкой
    if load.status == LoadStatus.taken:
        from app.models.deal import Deal, DealStatus
        active_deal = await db.execute(
            select(Deal).where(
                Deal.load_id == load_id,
                Deal.status.notin_([DealStatus.canceled, DealStatus.completed, DealStatus.rated])
            )
        )
        if active_deal.scalar_one_or_none():
            raise HTTPException(
                status_code=400,
                detail="Cannot cancel load with active deal. Cancel the deal first."
            )
    load.status = LoadStatus.canceled
    await db.commit()
    # Инвалидируем кеш (груз снят — Трек 11.2)
    from app.routers.stats import invalidate_counters_cache
    invalidate_counters_cache()
    return {"ok": True}

@router.get("/my/loads")
async def get_my_loads(db: AsyncSession = Depends(get_db),
                       current_user: User = Depends(require_user)):
    user_id = current_user.id
    result = await db.execute(
        select(Load).where(Load.user_id == user_id, Load.status != LoadStatus.canceled)
        .order_by(Load.created_at.desc())
    )
    loads = result.scalars().all()
    owner = current_user
    ratings = await public_ratings(db, [user_id])
    return {"loads": [load_to_dict(lo, user=owner, review_summary=ratings.get(user_id), public_text=False) for lo in loads]}

@router.get("/{load_id}")
async def get_load(
    load_id: int,
    db: AsyncSession = Depends(get_db),
    authorization: Optional[str] = Header(None),
):
    result = await db.execute(select(Load).where(Load.id == load_id))
    load = result.scalar_one_or_none()
    if not load:
        return {"error": "Not found"}
    load.views += 1
    await db.commit()
    # Загружаем профиль владельца
    ur = await db.execute(select(User).where(User.id == load.user_id))
    owner = ur.scalar_one_or_none()

    # ADR-013 Вариант B: контакты только через сделку
    # GET /api/loads/{id} никогда не раскрывает контакты напрямую.
    # Контакты видны участнику сделки через GET /api/deals/my или /api/deals/{id}.
    show_contacts = False
    # get_user_id вызов убран — контакты не раскрываются независимо от авторизации (ADR-013 B)

    ratings = await public_ratings(db, [load.user_id])
    return load_to_dict(load, user=owner, show_contacts=show_contacts,
                        review_summary=ratings.get(load.user_id))


@router.delete("/admin/bulk-delete")
async def admin_bulk_delete(
    ids: list[int],
    secret: str,
    db: AsyncSession = Depends(get_db)
):
    """Admin: удалить несколько грузов"""
    import os
    if not admin_secret_matches(secret):
        raise HTTPException(status_code=403, detail="Forbidden")
    from sqlalchemy import delete as sql_delete
    await db.execute(sql_delete(Load).where(Load.id.in_(ids)))
    await db.commit()
    return {"deleted": ids}


@router.post("/admin/set-status")
async def admin_set_status(
    ids: list[int],
    status: str,
    secret: str,
    db: AsyncSession = Depends(get_db)
):
    """Admin: изменить статус грузов. status: active|taken|expired|canceled"""
    import os
    if not admin_secret_matches(secret):
        raise HTTPException(status_code=403, detail="Forbidden")
    try:
        new_status = LoadStatus(status)
    except ValueError:
        raise HTTPException(status_code=400, detail=f"Unknown status: {status}")
    from sqlalchemy import update as sql_update
    await db.execute(
        sql_update(Load).where(Load.id.in_(ids)).values(status=new_status)
    )
    await db.commit()
    return {"updated": ids, "status": status}


@router.post("/{load_id}/promote")
async def promote_load(
    load_id: int,
    hours: int = 24,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_user)
):
    """Legacy endpoint. Only settlement of an existing order can grant a paid boost."""
    from app.services.plan_check import FREE_PILOT, platform_fee_mode
    if hours not in (24, 72, 168):
        raise HTTPException(status_code=400, detail="hours must be 24, 72 or 168")

    load_res = await db.execute(select(Load).where(Load.id == load_id))
    load = load_res.scalar_one_or_none()
    if not load:
        raise HTTPException(status_code=404, detail="Load not found")
    if load.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Not your load")

    code = FREE_PILOT if platform_fee_mode() == FREE_PILOT else "payment_required"
    raise HTTPException(403, detail={"code": code})
