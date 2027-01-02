"""Durable logout markers. No bearer credentials or account data are stored."""
from sqlalchemy import Column, DateTime, String
from app.database import Base


class SessionRevocation(Base):
    __tablename__ = "session_revocations"

    digest = Column(String(64), primary_key=True)
    expires_at = Column(DateTime(timezone=True), nullable=False, index=True)
