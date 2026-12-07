"""Explicit, versioned private acknowledgements; never inferred from old activity."""
from sqlalchemy import (Boolean, CheckConstraint, Column, DateTime, ForeignKey,
                        Integer, JSON, String, UniqueConstraint)
from sqlalchemy.sql import func
from app.database import Base


class PlatformLegalAcceptance(Base):
    __tablename__ = 'platform_legal_acceptances'
    __table_args__ = (
        CheckConstraint("document_type IN ('terms','privacy')", name='ck_platform_legal_acceptance_type'),
        CheckConstraint("locale IN ('ru','ge')", name='ck_platform_legal_acceptance_locale'),
        CheckConstraint('length(content_sha256) = 64', name='ck_platform_legal_acceptance_sha'),
        UniqueConstraint('user_id', 'document_type', 'content_sha256', name='uq_platform_legal_acceptance_user_document_hash'),
    )
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey('users.id'), nullable=False)
    document_type = Column(String(16), nullable=False)
    version = Column(String(80), nullable=False)
    content_sha256 = Column(String(64), nullable=False)
    locale = Column(String(2), nullable=False)
    accepted_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    snapshot = Column(JSON, nullable=False)


class OrderAgreementVersion(Base):
    __tablename__ = 'order_agreement_versions'
    __table_args__ = (
        CheckConstraint('version > 0', name='ck_order_agreement_version_positive'),
        CheckConstraint('length(snapshot_sha256) = 64', name='ck_order_agreement_snapshot_sha'),
        UniqueConstraint('deal_id', 'version', name='uq_order_agreement_deal_version'),
    )
    id = Column(Integer, primary_key=True)
    deal_id = Column(Integer, ForeignKey('deals.id'), nullable=False)
    version = Column(Integer, nullable=False)
    snapshot = Column(JSON, nullable=False)
    snapshot_sha256 = Column(String(64), nullable=False)
    created_by = Column(Integer, ForeignKey('users.id'), nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())


class OrderAgreementConfirmation(Base):
    __tablename__ = 'order_agreement_confirmations'
    __table_args__ = (
        CheckConstraint('authority_confirmed = true', name='ck_order_agreement_authority_confirmed'),
        UniqueConstraint('agreement_id', 'user_id', name='uq_order_agreement_confirmation_user'),
    )
    id = Column(Integer, primary_key=True)
    agreement_id = Column(Integer, ForeignKey('order_agreement_versions.id'), nullable=False)
    user_id = Column(Integer, ForeignKey('users.id'), nullable=False)
    authority_confirmed = Column(Boolean, nullable=False)
    confirmed_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
