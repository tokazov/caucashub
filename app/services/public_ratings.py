"""Public ratings come from attributable reviews of confirmed completed deals.

Legacy User.rating/counters remain history and are never a public rating source.
"""
from sqlalchemy import and_, or_, select, func

from app.models.deal import Deal, DealStatus
from app.models.deal_review import DealReview


def public_rating_fields(summary=None):
    summary = summary or {}
    count = int(summary.get("review_count", 0))
    return {"rating": summary.get("rating") if count else None,
            "review_count": count, "rating_verified": bool(count),
            "is_new_carrier": not bool(count)}


async def public_ratings(db, user_ids, *, include_breakdown=False):
    ids = {int(value) for value in user_ids if value is not None}
    if not ids:
        return {}
    # The full profile needs all five buckets from the same snapshot as the mean.
    # Keep the cheaper query for lists of loads, trucks and transport offers.
    buckets = [func.count().filter(DealReview.score == score)
               for score in range(1, 6)] if include_breakdown else []
    result = await db.execute(
        select(DealReview.recipient_id, func.avg(DealReview.score), func.count(DealReview.id), *buckets)
        .join(Deal, Deal.id == DealReview.deal_id)
        .where(DealReview.recipient_id.in_(ids),
               eligible_public_review())
        .group_by(DealReview.recipient_id)
    )
    summaries = {}
    for recipient, mean, count, *counts in result.all():
        summaries[recipient] = {"rating": round(float(mean), 1), "review_count": count}
        if include_breakdown:
            summaries[recipient]["score_counts"] = counts
    return summaries


def confirmed_completed_deal():
    """One real completed deal confirmed by both distinct participants."""
    return and_(Deal.status.in_([DealStatus.completed, DealStatus.rated]),
                Deal.shipper_confirmed.is_(True), Deal.carrier_confirmed.is_(True),
                Deal.shipper_id != Deal.carrier_id)


def eligible_public_review():
    """Shared by public aggregates and public review lists; no legacy counters."""
    return and_(confirmed_completed_deal(),
                or_(and_(DealReview.rater_id == Deal.shipper_id,
                         DealReview.recipient_id == Deal.carrier_id),
                    and_(DealReview.rater_id == Deal.carrier_id,
                         DealReview.recipient_id == Deal.shipper_id)))
