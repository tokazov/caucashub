from app.services.admin_auth import admin_secret_matches
import os
import asyncio
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from app.database import get_db
from app.models.user import User, UserPlan, UserRole
from app.routers.loads import require_user         # same User dependency as auth
from app.routers.auth import require_user as require_user_obj  # возвращает User object
from pydantic import BaseModel, Field, StrictBool, field_validator
from typing import Annotated, Literal, Optional
import re as _re

from app.carrier_profile import CarrierProfileFields
from app.services.transport_capacity import validate_transport_capacity
from app.services.public_ratings import public_ratings, public_rating_fields
from app.services.document_names import apply_name_update, normalize_legal_name, private_name_fields
from app.services.business_roles import lock_active_user
from app.services.notification_preferences import Category, preferences
from app.services.plan_check import FREE_PILOT, plan_terms, platform_fee_mode

router = APIRouter()


class UpdateProfileRequest(CarrierProfileFields):
    notification_preferences: dict[Category, StrictBool] = Field(default_factory=dict)
    role: Optional[UserRole] = None
    company_name: Optional[str] = None
    legal_name_ka: Optional[str] = Field(None, max_length=255)
    legal_name_ka_confirmed: StrictBool = False
    # phone убран из прямого обновления — используй /me/request-phone-change (Фикс 3)
    inn:          Optional[str] = None
    org_type:     Optional[str] = None
    city:         Optional[str] = None
    lang:         Optional[str] = None
    # Compatibility input only; linking/unlinking uses the verified Telegram flow.
    telegram_id:  Optional[str] = None

    @field_validator("role", mode="before")
    @classmethod
    def validate_role(cls, value):
        if value is None:
            raise ValueError("Выберите роль: carrier, shipper или both")
        return value

    @field_validator('legal_name_ka', mode='before')
    @classmethod
    def validate_legal_name_ka(cls, value):
        return normalize_legal_name(value)

    @field_validator("inn")
    @classmethod
    def validate_inn(cls, v: Optional[str]) -> Optional[str]:
        """Task 12: ИНН Грузии — ровно 9 цифр. None и "" — валидны (отсутствие ИНН)."""
        if v is None or v == "":
            return None
        digits = _re.sub(r"\D", "", v)
        if len(digits) != 9:
            raise ValueError("ИНН должен содержать ровно 9 цифр")
        return digits


class DeleteAccountRequest(BaseModel):
    confirmation: str  # должно быть "УДАЛИТЬ"
    current_password: str = Field(..., min_length=1, max_length=255,
                                  description="Текущий пароль пользователя")


class SetPlanRequest(BaseModel):
    plan:   str
    secret: str


@router.get("/me")
async def get_me(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_user_obj),  # проверяет is_deleted → 401
):
    user = current_user
    if not user:
        raise HTTPException(404, "User not found")
    # Обновляем last_seen для online tracking
    from datetime import datetime as _dt
    user.last_seen = _dt.utcnow()
    await db.commit()
    plan_val = user.plan.value if hasattr(user.plan, "value") else str(user.plan)
    fee_mode, limits = plan_terms(user)
    ratings = public_rating_fields((await public_ratings(db, [user.id])).get(user.id))
    return {
        "id":                    user.id,
        "email":                 user.email,
        "company_name":          user.company_name,
        **private_name_fields(user),
        "notification_preferences": preferences(user.notification_preferences),
        "phone":                 user.phone,
        "role":                  user.role,
        "plan":                  plan_val,
        "responses_this_month":  user.responses_this_month or 0,
        "responses_limit":       limits["responses"],
        "platform_fee_mode":     fee_mode,
        **ratings,
        "trips_count":           user.trips_count or 0,
        "completed_deals_count": getattr(user, 'completed_deals_count', 0) or 0,   # 3.1
        "ratings_received_count": ratings["review_count"],
        "is_verified":           user.is_verified,
        "inn":                   user.inn,
        "org_type":              user.org_type,
        "city":                  user.city,
        "lang":                  user.lang,
        "telegram_id":           user.telegram_id,
        "truck_type":            user.truck_type,
        "tonnage":               user.tonnage,
    }


@router.put("/me")
async def update_me(
    data: UpdateProfileRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_user),
):
    user_id = current_user.id
    user = await lock_active_user(db, user_id)

    # Profile edits can supply body or capacity separately; validate their merged
    # state before mutating even unrelated fields in this request.
    if {"truck_type", "tonnage"} & data.model_fields_set:
        merged_body = data.truck_type if "truck_type" in data.model_fields_set else user.truck_type
        merged_tonnage = data.tonnage if "tonnage" in data.model_fields_set else user.tonnage
        if merged_body is not None and merged_tonnage is not None:
            try:
                validate_transport_capacity(merged_body, merged_tonnage * 1000)
            except ValueError as error:
                raise HTTPException(422, str(error)) from error

    if data.telegram_id is not None and data.telegram_id != user.telegram_id:
        raise HTTPException(403, "Telegram подключается только через подтверждённую ссылку; используйте раздел Telegram")

    try:
        apply_name_update(user, data)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error

    if data.company_name is not None:
        user.company_name = data.company_name
    if data.inn is not None:
        user.inn = data.inn
    if data.org_type is not None:
        user.org_type = data.org_type
    if data.city is not None:
        user.city = data.city
    if data.notification_preferences:
        user.notification_preferences = {**preferences(user.notification_preferences),
                                         **data.notification_preferences}
    if data.lang is not None:
        user.lang = data.lang
    if "role" in data.model_fields_set:
        user.role = data.role

    # Absent defaults preserve prior values; explicit null clears them.
    if "truck_type" in data.model_fields_set:
        user.truck_type = data.truck_type.value if data.truck_type is not None else None
    if "tonnage" in data.model_fields_set:
        user.tonnage = data.tonnage

    await db.commit()
    await db.refresh(user)

    return {
        "ok": True,
        "id":           user.id,
        "company_name": user.company_name,
        "role":         user.role,
        **private_name_fields(user),
        "notification_preferences": preferences(user.notification_preferences),
        "phone":        user.phone,
        "inn":          user.inn,
        "org_type":     user.org_type,
        "city":         user.city,
        "truck_type":   user.truck_type,
        "tonnage":      user.tonnage,
    }


# ── Фикс 3: Подтверждение смены телефона через email ──────────────────────────

# In-memory хранилище кодов подтверждения телефона
# {user_id: {"new_phone": str, "code": str, "expires_at": float}}
_phone_change_codes: dict = {}


class PhoneChangeRequest(BaseModel):
    new_phone: str


class PhoneChangeConfirm(BaseModel):
    code: str


@router.post("/me/request-phone-change")
async def request_phone_change(
    data: PhoneChangeRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_user_obj),
):
    """
    Шаг 1: Запросить смену телефона.
    Отправляет 6-значный код на email пользователя.
    Новый телефон НЕ сохраняется до подтверждения.
    """
    import secrets
    from app.services.normalizers import normalize_phone

    new_phone = normalize_phone(data.new_phone)
    if not new_phone:
        raise HTTPException(status_code=422, detail="Неверный формат телефона")

    user_id, email = current_user.id, (current_user.email or "").strip()
    if not email:
        raise HTTPException(status_code=503, detail="Нет email для подтверждения смены телефона.")

    # Проверяем что такой телефон не занят другим пользователем
    existing = await db.execute(
        select(User).where(User.phone == new_phone, User.id != current_user.id)
    )
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="Этот телефон уже используется другим аккаунтом")

    await db.commit()  # Do not hold a connection while waiting on the provider.
    code = str(secrets.randbelow(900000) + 100000)
    # Do not enable a code before the provider accepts the message. The entry
    # also identifies superseded requests and concurrent password revocation.
    pending = {
        "new_phone": new_phone,
        "code": None,
        "expires_at": __import__("time").time() + 900,  # 15 минут
    }
    _phone_change_codes[user_id] = pending

    html = f"""
        <div style="font-family:Arial;padding:20px;max-width:480px">
          <div style="background:#1a1a2e;padding:16px;text-align:center;border-radius:10px 10px 0 0">
            <span style="color:#fff;font-weight:900;font-size:20px">Caucas<span style="color:#f7b731">Hub</span></span>
          </div>
          <div style="background:#fff;padding:24px;border-radius:0 0 10px 10px;border:1px solid #eee">
            <p style="margin:0 0 12px;font-size:15px;color:#333">Подтверждение смены телефона</p>
            <p style="color:#666;font-size:14px">Новый номер: <b>{new_phone}</b></p>
            <div style="background:#f8f9fa;border:2px solid #f7b731;border-radius:10px;padding:16px;text-align:center;margin:16px 0">
              <div style="font-size:36px;font-weight:900;letter-spacing:10px;color:#1a1a2e">{code}</div>
            </div>
            <p style="font-size:12px;color:#888">⏱ Код действует 15 минут. Если вы не запрашивали смену — проигнорируйте.</p>
          </div>
        </div>"""
    from app.services import notification_channels
    try:
        result = await notification_channels.send_email(
            email, "CaucasHub — подтверждение нового телефона", html,
            idempotency_key=f"phone-change:{user_id}:{secrets.token_urlsafe(16)}")
        accepted = result.status == "sent"
    except Exception:
        accepted = False
    if _phone_change_codes.get(user_id) is not pending:
        raise HTTPException(status_code=409, detail="Запрос смены телефона уже неактуален.")
    if not accepted:
        _phone_change_codes.pop(user_id, None)
        raise HTTPException(status_code=503, detail="Не удалось отправить код. Попробуйте позднее.")
    pending["code"] = code
    return {"message": "Код подтверждения отправлен на ваш email"}


@router.post("/me/confirm-phone-change")
async def confirm_phone_change(
    data: PhoneChangeConfirm,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_user_obj),
):
    """
    Шаг 2: Подтвердить смену телефона кодом из email.
    """
    import time

    entry = _phone_change_codes.get(current_user.id)
    if not entry or not entry.get("code"):
        raise HTTPException(status_code=400, detail="Нет активного запроса смены телефона")
    if time.time() > entry["expires_at"]:
        _phone_change_codes.pop(current_user.id, None)
        raise HTTPException(status_code=400, detail="Код истёк. Запросите новый")
    if entry["code"] != data.code.strip():
        raise HTTPException(status_code=400, detail="Неверный код")

    old_phone = current_user.phone
    current_user.phone = entry["new_phone"]
    _phone_change_codes.pop(current_user.id, None)
    await db.commit()

    # Уведомление на email о смене телефона
    if current_user.email and old_phone:
        from app.services import notification_channels
        from html import escape
        try:
            await notification_channels.send_email(
                current_user.email, "CaucasHub — ваш телефон изменён",
                f"<p>Ваш телефон в CaucasHub изменён с <b>{escape(old_phone)}</b> "
                f"на <b>{escape(current_user.phone)}</b>.</p>")
        except Exception:
            pass  # The phone update is already committed; delivery is advisory.


    return {"ok": True, "phone": current_user.phone}


@router.post("/me/plan")
async def set_my_plan(
    data: SetPlanRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_user),
):
    """Admin устанавливает план пользователя вручную после оплаты."""
    user_id = current_user.id
    if not admin_secret_matches(data.secret):
        raise HTTPException(status_code=403, detail="Forbidden")

    if platform_fee_mode() == FREE_PILOT:
        raise HTTPException(403, detail={"code": FREE_PILOT})

    try:
        new_plan = UserPlan(data.plan)
    except ValueError:
        raise HTTPException(status_code=400, detail=f"Unknown plan: {data.plan}")

    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(404, "User not found")

    user.plan = new_plan
    await db.commit()
    await db.refresh(user)

    plan_val = user.plan.value if hasattr(user.plan, "value") else str(user.plan)
    return {"ok": True, "plan": plan_val}


@router.delete("/me")
async def delete_account(
    data: DeleteAccountRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_user_obj),  # нужен User-объект, не int
):
    """
    ADR-010 GDPR: Soft delete аккаунта.
    Требует подтверждения словом 'УДАЛИТЬ'.
    Блокируется при наличии активных сделок.
    """
    from app.models.deal import Deal, DealStatus
    from app.models.load import Load, LoadStatus
    from app.models.response import Response, ResponseStatus
    from app.services.audit_log import log_status_change, log_failed_deletion_attempt
    from app.services.rate_limit import check_rate_limit
    from datetime import timedelta

    user_id = current_user.id

    # 0. Rate limit: 3 попытки в час на user_id
    if not check_rate_limit(f"delete_account:{user_id}", limit=3, window=timedelta(hours=1)):
        await log_failed_deletion_attempt(db, user_id, reason="rate_limit")
        await db.commit()
        raise HTTPException(
            status_code=429,
            detail="Слишком много попыток удаления. Попробуйте через час."
        )

    # 1. Проверка подтверждения (case-sensitive)
    if data.confirmation != "УДАЛИТЬ":
        await log_failed_deletion_attempt(db, user_id, reason="wrong_confirmation")
        await db.commit()
        raise HTTPException(
            status_code=400,
            detail="Для подтверждения введите слово УДАЛИТЬ (точно, с учётом регистра)"
        )

    # 1b. Проверка пароля
    from app.routers.auth import pwd_context
    if not pwd_context.verify(data.current_password, current_user.hashed_password):
        await log_failed_deletion_attempt(db, user_id, reason="wrong_password")
        await db.commit()
        raise HTTPException(status_code=400, detail="Неверный пароль")

    # 2. Проверяем активные сделки (confirmed, loading, in_transit, delivered, disputed)
    BLOCKING_STATUSES = [
        DealStatus.confirmed, DealStatus.loading,
        DealStatus.in_transit, DealStatus.delivered, DealStatus.disputed,
    ]
    active_deals_res = await db.execute(
        select(Deal).where(
            (Deal.shipper_id == user_id) | (Deal.carrier_id == user_id),
            Deal.status.in_(BLOCKING_STATUSES)
        )
    )
    active_deals = active_deals_res.scalars().all()
    if active_deals:
        raise HTTPException(
            status_code=400,
            detail={
                "message": "Нельзя удалить аккаунт с активными сделками. "
                           "Завершите или отмените все сделки и попробуйте снова.",
                "active_deal_ids": [d.id for d in active_deals],
            }
        )

    # 3. Сохраняем email для письма (до анонимизации)
    old_email = current_user.email
    now = datetime.now(timezone.utc)

    # === ОДНА ТРАНЗАКЦИЯ: анонимизация ===

    # 3a. Отменяем все активные грузы
    loads_res = await db.execute(
        select(Load).where(Load.user_id == user_id, Load.status == LoadStatus.active)
    )
    canceled_count = 0
    notify_responders: list = []  # (load, [responses]) для уведомлений после commit
    for load in loads_res.scalars().all():
        load.status = LoadStatus.canceled
        canceled_count += 1
        # Собираем перевозчиков с pending/accepted откликами для уведомления
        resp_for_load_res = await db.execute(
            select(Response).where(
                Response.load_id == load.id,
                Response.status.in_([ResponseStatus.pending, ResponseStatus.accepted])
            )
        )
        notify_responders.append((load, resp_for_load_res.scalars().all()))

    # 3b. Отзываем все pending-отклики
    resp_res = await db.execute(
        select(Response).where(
            Response.user_id == user_id,
            Response.status == ResponseStatus.pending,
        )
    )
    withdrawn_count = 0
    notify_shippers: list = []  # (response, load) для уведомлений грузовладельцев
    for resp in resp_res.scalars().all():
        resp.status = ResponseStatus.withdrawn
        withdrawn_count += 1
        # Собираем грузовладельцев для уведомления
        load_obj = await db.get(Load, resp.load_id)
        if load_obj:
            notify_shippers.append((resp, load_obj))

    # 3c. Анонимизируем пользователя
    # email: уникальный индекс + NOT NULL → используем placeholder вместо NULL
    # (полная анонимизация — у placeholder нет смысловой информации)
    current_user.email         = f"deleted_{user_id}@caucashub.deleted"
    current_user.phone         = None
    current_user.company_name  = f"Удалённый пользователь #{user_id}"
    current_user.full_name     = None
    current_user.legal_name_ka = None
    current_user.legal_name_ka_confirmed_at = None
    current_user.telegram_id   = None
    current_user.hashed_password = "<deleted>"
    current_user.password_changed_at = now  # Фикс 3: инвалидируем все активные токены
    current_user.is_active     = False
    current_user.is_deleted    = True
    current_user.deleted_at    = now
    current_user.plan          = UserPlan.free  # сброс плана (будущая платная подписка)
    # inn — сохраняем для rs.ge (налоговое хранение 6 лет)

    # 3d. Audit log
    await log_status_change(
        db, "user", user_id,
        from_status="active",
        to_status="deleted",
        user_id=user_id,
        reason=f"account_deleted: {canceled_count} loads canceled, {withdrawn_count} responses withdrawn",
    )

    await db.commit()
    # Инвалидируем кеш счётчиков (пользователь удалён — Трек 11.2)
    from app.routers.stats import invalidate_counters_cache
    invalidate_counters_cache()

    # 4. Email-уведомление (асинхронно, не блокирует ответ)
    if old_email:
        asyncio.create_task(_send_deletion_email(old_email, user_id, now))

    # 5. Уведомления другой стороне (после commit, асинхронно)
    from app.services.telegram_notify import (
        notify_load_canceled_by_owner_deletion,
        notify_response_withdrawn_by_carrier_deletion,
    )
    for load_obj, responders in notify_responders:
        for resp in responders:
            responder = await db.get(User, resp.user_id)
            if responder and responder.telegram_id:
                asyncio.create_task(notify_load_canceled_by_owner_deletion(
                    chat_id=responder.telegram_id,
                    load_id=load_obj.id,
                    from_city=getattr(load_obj, 'from_city', ''),
                    to_city=getattr(load_obj, 'to_city', ''),
                    lang=getattr(responder, 'lang', 'ru') or 'ru',
                ))
    for resp_obj, load_obj in notify_shippers:
        shipper = await db.get(User, load_obj.user_id)
        if shipper and shipper.telegram_id:
            asyncio.create_task(notify_response_withdrawn_by_carrier_deletion(
                chat_id=shipper.telegram_id,
                load_id=load_obj.id,
                from_city=getattr(load_obj, 'from_city', ''),
                to_city=getattr(load_obj, 'to_city', ''),
                lang=getattr(shipper, 'lang', 'ru') or 'ru',
            ))

    return {
        "deleted": True,
        "loads_canceled": canceled_count,
        "responses_withdrawn": withdrawn_count,
    }


async def _send_deletion_email(email: str, user_id: int, deleted_at: datetime):
    """Отправляет email-уведомление об удалении аккаунта (ADR-010)."""
    try:
        import httpx
        RESEND_KEY = os.getenv("RESEND_API_KEY") or os.getenv("BREVO_API_KEY", "")
        html = f"""
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
          <div style="background:#1a1a2e;padding:20px;text-align:center">
            <h2 style="color:#f7b731;margin:0">CaucasHub.ge</h2>
          </div>
          <div style="padding:24px;background:#fff">
            <h3>Ваш аккаунт удалён</h3>
            <p>Ваш аккаунт на CaucasHub.ge был удалён <b>{deleted_at.strftime('%d.%m.%Y в %H:%M UTC')}</b>.</p>
            <div style="background:#f8f9fa;border-radius:8px;padding:16px;margin:16px 0">
              <p style="margin:0;font-size:14px;color:#555">
                📋 Данные профиля (email, телефон, имя) удалены из профиля.
                Уже выданные акты с зафиксированными реквизитами сохраняются
                в истории сделок и доступны их участникам.
              </p>
            </div>
            <p>Если это было сделано по ошибке — свяжитесь с нами: <a href="mailto:support@caucashub.ge">support@caucashub.ge</a></p>
          </div>
          <div style="background:#f0f2f5;padding:12px;text-align:center;font-size:12px;color:#999">
            CaucasHub.ge — Биржа грузов Кавказа
          </div>
        </div>
        """
        async with httpx.AsyncClient() as client:
            await client.post(
                "https://api.resend.com/emails",
                headers={"Authorization": f"Bearer {RESEND_KEY}"},
                json={
                    "from": "CaucasHub <noreply@caucashub.ge>",
                    "to": [email],
                    "subject": "Ваш аккаунт CaucasHub удалён",
                    "html": html,
                },
                timeout=10,
            )
    except Exception:
        pass  # Email не критичен — данные уже анонимизированы


@router.post("/admin/{user_id}/block")
async def admin_block_user(
    user_id: int,
    secret: str,
    reason: str = "",
    db: AsyncSession = Depends(get_db),
):
    """Admin: заблокировать пользователя (2.4.2)."""
    if not admin_secret_matches(secret):
        raise HTTPException(403, "Forbidden")
    from app.services.account_actions import block_user
    try:
        return await block_user(db, user_id, reason=reason)
    except ValueError as e:
        raise HTTPException(404, str(e))


@router.post("/admin/{user_id}/verify")
async def admin_verify_user(
    user_id: int,
    secret: str,
    verified: bool = True,
    db: AsyncSession = Depends(get_db),
):
    """
    Admin: установить/снять верификацию пользователя (2.4.4).
    POST /api/users/admin/{id}/verify?secret=...&verified=true
    """
    if not admin_secret_matches(secret):
        raise HTTPException(403, "Forbidden")
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(404, "User not found")
    user.is_verified = verified
    await db.commit()
    return {"ok": True, "user_id": user_id, "is_verified": verified}


@router.post("/admin/{user_id}/unblock")
async def admin_unblock_user(
    user_id: int,
    secret: str,
    reason: str = "",
    db: AsyncSession = Depends(get_db),
):
    """Admin: разблокировать пользователя."""
    if not admin_secret_matches(secret):
        raise HTTPException(403, "Forbidden")
    from app.services.account_actions import unblock_user
    try:
        return await unblock_user(db, user_id, reason=reason)
    except ValueError as e:
        raise HTTPException(400, str(e))


@router.get("/{user_id}/profile")
async def get_public_profile(
    user_id: int, limit: int = Query(10, ge=1, le=50), offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
    score: Annotated[Optional[int], Query(ge=1, le=5)] = None,
    sort: Literal["newest", "oldest", "lowest", "highest"] = "newest",
):
    from app.services.public_profiles import public_profile
    return await public_profile(db, user_id, limit=limit, offset=offset, score=score, sort=sort)


@router.get("/{user_id}")
async def get_user(user_id: int, db: AsyncSession = Depends(get_db)):
    from app.services.public_profiles import public_profile
    profile = (await public_profile(db, user_id, limit=1))['profile']
    return {**profile, 'trips_count': profile['completed_deals_count'],
            'ratings_received_count': profile['review_count']}
