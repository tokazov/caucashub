"""
plan_check.py — лимиты тарифных планов CaucasHub.

Архив тарифов. Квоты действуют только после явного включения платных услуг.
  free:     5 активных грузов, 10 откликов/мес, 1 подписка
  standard: 20 активных грузов, 50 откликов/мес, 10 подписок
  pro:      50 активных грузов, 100 откликов/мес, 20 подписок
  pro_plus: безлимит (0 = ∞)
  business: безлимит (0 = ∞)
"""
from datetime import datetime
import os
from typing import Tuple
from zoneinfo import ZoneInfo

from app.services import legal_catalog

PLAN_LIMITS = {
    "free":     {"loads": 5,  "responses": 10,  "subscriptions": 1},
    "standard": {"loads": 20, "responses": 50,  "subscriptions": 10},
    "pro":      {"loads": 50, "responses": 100, "subscriptions": 20},
    "pro_plus": {"loads": 0,  "responses": 0,   "subscriptions": 0},
    "business": {"loads": 0,  "responses": 0,   "subscriptions": 0},
}

UPGRADE_URL = "/pricing"
FREE_PILOT = "free_pilot"
PAID_MODE = "price_shown_before_order"


def platform_fee_mode(catalog=None) -> str:
    """Default to the pilot. Neither stale environment flags nor a draft can enable sales."""
    if os.getenv("PAYMENTS_ENABLED", "").strip().lower() != "true":
        return FREE_PILOT
    if catalog is None:
        catalog = legal_catalog.load_catalog()
    if (catalog["enabled"] and catalog["payment_model"].get("platform_fee_mode") == PAID_MODE
            and catalog["effective_at"] <= datetime.now(ZoneInfo("Asia/Tbilisi")).date().isoformat()):
        return PAID_MODE
    return FREE_PILOT


def assistant_fee_guidance(lang: str = "ru") -> str:
    if platform_fee_mode() == FREE_PILOT:
        if lang == "ge":
            return ("CaucasHub-ზე განცხადებების განთავსება, გამოხმაურება და მარშრუტების გამოწერა უფასოა. "
                    "გადაზიდვის ფასსა და გადახდაზე მხარეები პირდაპირ თანხმდებიან. ფასიან გეგმებს ნუ შესთავაზებ.")
        return ("Размещение грузов и транспорта, отклики и подписки на маршруты в CaucasHub бесплатны. "
                "Перевозку оплачивают напрямую по договорённости сторон. Не предлагай покупать тарифы.")
    return ("მოქმედი ფასები გადაამოწმეთ პლატფორმაზე შეკვეთამდე." if lang == "ge"
            else "Цены на услуги платформы уточняйте перед оформлением заказа на сайте.")


def _plan_key(user) -> str:
    plan = user.plan
    if hasattr(plan, "value"):
        plan = plan.value
    return str(plan) if plan else "free"


def plan_terms(user) -> tuple[str, dict]:
    mode = platform_fee_mode()
    if mode == FREE_PILOT:
        # Tariff quotas only. Safety caps, roles and stored entitlements are independent.
        return mode, {"loads": 0, "responses": 0, "subscriptions": 0}
    return mode, PLAN_LIMITS.get(_plan_key(user), PLAN_LIMITS["free"])


def get_limits(user) -> dict:
    return plan_terms(user)[1]


def check_loads_limit(user, active_loads_count: int) -> Tuple[bool, dict | None]:
    """Проверяет лимит активных грузов. Возвращает (ok, error_body)."""
    lim = get_limits(user)["loads"]
    if lim == 0:
        return True, None
    if active_loads_count >= lim:
        return False, {
            "error": "limit_exceeded",
            "resource": "loads",
            "plan": _plan_key(user),
            "limit": lim,
            "current": active_loads_count,
            "upgrade_url": UPGRADE_URL,
        }
    return True, None


def check_responses_limit(user) -> Tuple[bool, dict | None]:
    """Проверяет лимит откликов в месяц."""
    lim = get_limits(user)["responses"]
    if lim == 0:
        return True, None
    used = user.responses_this_month or 0
    if used >= lim:
        return False, {
            "error": "limit_exceeded",
            "resource": "responses",
            "plan": _plan_key(user),
            "limit": lim,
            "current": used,
            "upgrade_url": UPGRADE_URL,
        }
    return True, None


def check_subscriptions_limit(user, current_count: int) -> Tuple[bool, dict | None]:
    """Проверяет лимит подписок."""
    lim = get_limits(user)["subscriptions"]
    if lim == 0:
        return True, None
    if current_count >= lim:
        return False, {
            "error": "limit_exceeded",
            "resource": "subscriptions",
            "plan": _plan_key(user),
            "limit": lim,
            "current": current_count,
            "upgrade_url": UPGRADE_URL,
        }
    return True, None


# --- Обратная совместимость ---

def check_can_respond(user) -> Tuple[bool, str]:
    ok, err = check_responses_limit(user)
    return ok, "ok" if ok else str(err)


def is_paid_plan(user) -> bool:
    return _plan_key(user) in ("pro", "pro_plus", "business", "standard")


def get_responses_limit(user) -> str:
    lim = get_limits(user)["responses"]
    return "∞" if lim == 0 else str(lim)
