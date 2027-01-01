from sqlalchemy import Column, Integer, String, Float, Boolean, DateTime, Enum, JSON
from sqlalchemy.sql import func
from sqlalchemy.orm import relationship
import enum
from app.database import Base

class UserRole(str, enum.Enum):
    carrier = "carrier"      # перевозчик
    shipper = "shipper"      # грузовладелец
    both = "both"            # оба

class UserPlan(str, enum.Enum):
    free = "free"
    standard = "standard"
    pro = "pro"
    pro_plus = "pro_plus"

class User(Base):
    __tablename__ = "users"

    id            = Column(Integer, primary_key=True, index=True)
    email         = Column(String, unique=True, index=True, nullable=False)
    phone         = Column(String, nullable=True)
    hashed_password = Column(String, nullable=False)
    company_name  = Column(String, nullable=True)
    full_name     = Column(String, nullable=True)
    legal_name_ka = Column(String(255), nullable=True)
    legal_name_ka_confirmed_at = Column(DateTime(timezone=True), nullable=True)
    role          = Column(Enum(UserRole), default=UserRole.carrier)
    plan          = Column(Enum(UserPlan), default=UserPlan.free)
    is_verified   = Column(Boolean, default=False)
    is_active     = Column(Boolean, default=True)
    notification_preferences = Column(JSON, nullable=True)
    telegram_id   = Column(String, nullable=True)
    rating        = Column(Integer, default=50)  # 0-50 → display as 0-5.0
    trips_count   = Column(Integer, default=0)   # DEPRECATED alias → completed_deals_count
    completed_deals_count = Column(Integer, default=0)  # 3.1: сделок завершено
    ratings_received_count = Column(Integer, default=0)  # 3.1: получено оценок
    lang          = Column(String, default="ru")  # ru / ge / en
    # Реквизиты (для документов / rs.ge)
    inn           = Column(String, nullable=True)   # ИНН / ID код Грузия
    org_type      = Column(String, nullable=True)   # ООО / ИП / АО
    city          = Column(String, nullable=True)   # Город работы
    # Optional carrier defaults, independent of concrete vehicles/offers.
    truck_type    = Column(String(32), nullable=True)
    tonnage       = Column(Float, nullable=True)    # tonnes
    created_at    = Column(DateTime(timezone=True), server_default=func.now())
    # Тарификация — счётчик откликов
    responses_this_month  = Column(Integer, default=0)
    responses_month_reset = Column(DateTime, nullable=True)
    # Фикс 3: инвалидация JWT при смене пароля (OQ-008 partial)
    password_changed_at = Column(DateTime(timezone=True), nullable=True)
    password_version = Column(Integer, nullable=False, default=0, server_default="0")
    # Online tracking
    last_seen = Column(DateTime, nullable=True)  # naive UTC, обновляется при /api/users/me
    # Demo mode (ADR-012)
    is_demo     = Column(Boolean, default=False, nullable=False)
    # Soft delete (ADR-010 GDPR)
    is_deleted  = Column(Boolean, default=False, nullable=False)
    deleted_at  = Column(DateTime(timezone=True), nullable=True)

    # Подписки на маршруты (ADR-014)
    subscriptions = relationship("RouteSubscription", back_populates="user", cascade="all, delete-orphan")


class ResetCode(Base):
    __tablename__ = "reset_codes"
    id         = Column(Integer, primary_key=True)
    email      = Column(String, index=True)
    code       = Column(String)
    expires_at = Column(DateTime)
    attempts = Column(Integer, nullable=False, default=0, server_default="0")
    request_count = Column(Integer, nullable=False, default=0, server_default="0")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
