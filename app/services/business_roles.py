"""Database-authoritative roles for new business actions, never old history."""
from typing import Literal

from fastapi import HTTPException
from sqlalchemy import select, update

from app.models.user import User


async def lock_active_user(db, user_id: int, *, related_user_id: int | None = None) -> User:
    """Serialize profile changes and creation, refreshing a stale auth identity."""
    user_ids = sorted({user_id} | ({related_user_id} if related_user_id is not None else set()))
    if db.get_bind().dialect.name == "sqlite":
        # SQLite has no FOR UPDATE. Acquire its writer lock without changing data.
        await db.execute(update(User).where(User.id.in_(user_ids)).values(id=User.id))
    # PostgreSQL NO KEY UPDATE still serializes role/profile changes, while
    # allowing notification/response foreign keys to take compatible KEY SHARE.
    # Match historical chat's ascending participant order before acquiring either
    # user lock; only the actor is validated, never a legacy source owner's role.
    users = (await db.execute(select(User).where(User.id.in_(user_ids)).order_by(User.id)
                             .with_for_update(key_share=True)
                             .execution_options(populate_existing=True))).scalars().all()
    user = next((row for row in users if row.id == user_id), None)
    if user is None or user.is_deleted or not user.is_active:
        raise HTTPException(403, {"code": "account_unavailable"})
    return user


def require_business_role(user: User, required: Literal["shipper", "carrier"]) -> None:
    if getattr(user.role, "value", user.role) in (required, "both"):
        return
    name = "грузовладельца" if required == "shipper" else "перевозчика"
    raise HTTPException(403, {
        "code": f"{required}_role_required",
        "message": f"Для этого действия выберите роль {name} или «Оба» в профиле.",
    })
