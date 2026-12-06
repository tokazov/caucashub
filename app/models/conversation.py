"""One private two-party thread for an existing request, response or legacy deal."""
from sqlalchemy import CheckConstraint, Column, DateTime, ForeignKey, Index, Integer, UniqueConstraint
from sqlalchemy.sql import func

from app.database import Base


class Conversation(Base):
    __tablename__ = "conversations"
    __table_args__ = (
        UniqueConstraint("transport_request_id", name="uq_conversations_transport_request"),
        UniqueConstraint("response_id", name="uq_conversations_response"),
        UniqueConstraint("legacy_deal_id", name="uq_conversations_legacy_deal"),
        CheckConstraint("(CASE WHEN transport_request_id IS NOT NULL THEN 1 ELSE 0 END + "
                        "CASE WHEN response_id IS NOT NULL THEN 1 ELSE 0 END + "
                        "CASE WHEN legacy_deal_id IS NOT NULL THEN 1 ELSE 0 END) = 1",
                        name="ck_conversations_source_one"),
        CheckConstraint("shipper_id <> carrier_id", name="ck_conversations_people"),
        CheckConstraint("shipper_last_read_message_id >= 0", name="ck_conversations_shipper_read"),
        CheckConstraint("carrier_last_read_message_id >= 0", name="ck_conversations_carrier_read"),
        Index("ix_conversations_shipper_id_id", "shipper_id", "id"),
        Index("ix_conversations_carrier_id_id", "carrier_id", "id"),
    )
    id = Column(Integer, primary_key=True)
    transport_request_id = Column(Integer, ForeignKey("transport_requests.id"), nullable=True)
    response_id = Column(Integer, ForeignKey("responses.id"), nullable=True)
    legacy_deal_id = Column(Integer, ForeignKey("deals.id"), nullable=True)
    shipper_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    carrier_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    shipper_last_read_message_id = Column(Integer, nullable=False, default=0, server_default="0")
    carrier_last_read_message_id = Column(Integer, nullable=False, default=0, server_default="0")
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
