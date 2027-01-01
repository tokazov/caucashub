"""External categories only. Inbox and identity verification are independent."""
from typing import Literal, get_args

Category = Literal["new_responses", "routes", "status"]


def preferences(stored):
    # Legacy profiles have no overrides. Malformed values must not enable a channel.
    values = stored if isinstance(stored, dict) else {}
    return {key: values.get(key, True) is True for key in get_args(Category)}


def allows_event(stored, kind):
    if kind in {"new_response", "new_transport_request"}:
        return preferences(stored)["new_responses"]
    if kind in {"deal_created", "deal_completed", "delivery_confirmation_required",
                "response_rejected", "transport_request_rejected"}:
        return preferences(stored)["status"]
    return False
