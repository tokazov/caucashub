from .user import User as User
from .load import Load as Load
from .truck import Truck as Truck
from .response import Response as Response
from .deal import Deal as Deal
from .city import City as City
from .status_change import StatusChange as StatusChange
from .subscription import RouteSubscription as RouteSubscription
from .transport_offer import TransportOffer as TransportOffer
from .transport_request import TransportRequest as TransportRequest
from .transport_subscription import TransportSubscription as TransportSubscription
from .idempotency_key import IdempotencyKey as IdempotencyKey
from .deal_review import DealReview as DealReview
from .deal_act_archive import DealActArchive as DealActArchive

from .notification import Notification as Notification, NotificationDelivery as NotificationDelivery
from .conversation import Conversation as Conversation
from .chat_message import ChatMessage as ChatMessage
from app.models.legal import PlatformLegalAcceptance, OrderAgreementVersion, OrderAgreementConfirmation
from .session_revocation import SessionRevocation as SessionRevocation
