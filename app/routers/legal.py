"""Legal publication and private acknowledgements. No approval is inferred."""
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.responses import Response as FileResponse
from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.user import User
from app.routers.auth import require_user
from app.services.business_roles import lock_active_user
from app.services.legal_catalog import LegalAcceptanceInput, load_catalog, error
from app.services import legal_workflow as service


def private_response(response: Response):
    response.headers['Cache-Control'] = 'private, no-store'


router = APIRouter(tags=['legal'], dependencies=[Depends(private_response)])


async def _mutate(db, operation):
    try:
        result = await operation
        await db.commit()
        return result
    except BaseException as failure:
        try:
            await db.rollback()
        except Exception:
            pass
        if isinstance(failure, HTTPException):
            raise failure from None
        if not isinstance(failure, Exception):
            raise failure from None
        raise error('legal_operation_unavailable', 503) from None


@router.get('/api/legal/catalog')
async def catalog():
    current = load_catalog()
    if not current['enabled']:
        return {key: current[key] for key in ('enabled', 'status', 'bundle_version', 'effective_at',
                                             'operator_information_published')} | {'documents': []}
    return current


@router.get('/api/legal/status')
async def status(db: AsyncSession = Depends(get_db), user: User = Depends(require_user)):
    return await service.legal_status(db, user.id)


@router.post('/api/legal/accept')
async def accept(data: LegalAcceptanceInput, db: AsyncSession = Depends(get_db),
                 user: User = Depends(require_user)):
    async def action():
        await lock_active_user(db, user.id)
        return await service.record_acceptance(db, user.id, data)
    return await _mutate(db, action())


class OrderInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    agreed_price: Decimal = Field(ge=0, le=999999999, max_digits=12, decimal_places=2, allow_inf_nan=False)
    currency: Literal['GEL', 'USD']
    payment_conditions: str = Field(min_length=1, max_length=2000, strict=True)
    cargo_description: str | None = Field(None, min_length=1, max_length=2000, strict=True)
    weight_kg: float | None = Field(None, gt=0, le=50000, strict=True, allow_inf_nan=False)

    @field_validator('agreed_price', mode='before')
    @classmethod
    def finite_amount(cls, value):
        # Never include NaN/Infinity in a validation error's JSON input.
        try:
            if isinstance(value, bool) or not Decimal(str(value)).is_finite():
                raise ValueError()
        except Exception:
            raise HTTPException(422, {'code': 'order_price_invalid'}) from None
        return value

    @field_validator('weight_kg', mode='before')
    @classmethod
    def finite_weight(cls, value):
        if value is None:
            return value
        try:
            if isinstance(value, bool) or not Decimal(str(value)).is_finite():
                raise ValueError()
        except Exception:
            raise HTTPException(422, {'code': 'order_weight_invalid'}) from None
        return value

    @field_validator('payment_conditions', 'cargo_description', mode='before')
    @classmethod
    def plain_conditions(cls, value):
        if isinstance(value, str):
            value = value.strip()
            if any(ord(char) < 32 and char not in '\n\r\t' for char in value):
                raise ValueError('Control characters are not permitted')
        return value


class ConfirmationInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    version: int = Field(ge=1)
    sha256: str = Field(pattern=r'^[a-f0-9]{64}$')
    authority_confirmed: StrictBool


@router.get('/api/deals/{deal_id}/order')
async def get_order(deal_id: int, version: int | None = Query(None, ge=1),
                    db: AsyncSession = Depends(get_db), user: User = Depends(require_user)):
    deal = await service.participant_deal(db, deal_id, user.id)
    return await service.order_view(db, deal, user.id, version=version)


@router.post('/api/deals/{deal_id}/order')
async def create_order(deal_id: int, data: OrderInput, db: AsyncSession = Depends(get_db),
                       user: User = Depends(require_user)):
    return await _mutate(db, service.create_order(db, deal_id, user.id, data))


@router.post('/api/deals/{deal_id}/order/confirm')
async def confirm_order(deal_id: int, data: ConfirmationInput, db: AsyncSession = Depends(get_db),
                        user: User = Depends(require_user)):
    return await _mutate(db, service.confirm_order(db, deal_id, user.id, data))


@router.get('/api/deals/{deal_id}/order.pdf')
async def download_order(deal_id: int, version: int | None = Query(None, ge=1),
                         lang: Literal['ru', 'ge'] = 'ru', db: AsyncSession = Depends(get_db),
                         user: User = Depends(require_user)):
    deal = await service.participant_deal(db, deal_id, user.id)
    view = await service.order_view(db, deal, user.id, version=version)
    if view['order'] is None:
        raise error('order_not_found', 404)
    from app.services.order_pdf import generate_order_pdf
    content = generate_order_pdf(view['order'], lang)
    return FileResponse(content, media_type='application/pdf', headers={
        'Cache-Control': 'private, no-store',
        'Content-Disposition': f'attachment; filename="order-{deal_id}-v{view["order"]["version"]}-{lang}.pdf"'})
