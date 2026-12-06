"""Authenticated participant-only persisted messages, with no provider delivery."""
from contextlib import asynccontextmanager
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field, StrictStr, field_validator, model_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.database import get_db
from app.models.chat_message import ChatMessage
from app.models.user import User
from app.routers.auth import require_user
from app.services import platform_messages as service

PRIVATE_HEADERS = {"Cache-Control": "private, no-store"}


class PrivateRoute(APIRoute):
    def get_route_handler(self):
        original = super().get_route_handler()

        async def handler(request):
            try:
                response = await original(request)
            except StarletteHTTPException as error:
                error.headers = {**(error.headers or {}), **PRIVATE_HEADERS}
                raise
            except RequestValidationError:
                # Validation errors must not echo private text through input/ctx.
                return JSONResponse({"detail": {"code": "invalid_conversation_request"}},
                                    status_code=422, headers=PRIVATE_HEADERS)
            response.headers.update(PRIVATE_HEADERS)
            return response
        return handler


router = APIRouter(prefix="/api/conversations", tags=["conversations"], route_class=PrivateRoute)
PositiveId = Annotated[int, Field(strict=True, ge=1)]


class ConversationOpen(BaseModel):
    model_config = ConfigDict(extra="forbid")
    transport_request_id: PositiveId | None = None
    response_id: PositiveId | None = None
    deal_id: PositiveId | None = None

    @model_validator(mode="after")
    def one_source(self):
        if sum(value is not None for value in (self.transport_request_id, self.response_id, self.deal_id)) != 1:
            raise ValueError("Choose exactly one existing request, response or deal")
        return self


class MessageSend(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: StrictStr = Field(min_length=1, max_length=3000)
    client_message_id: UUID

    @field_validator("text", mode="before")
    @classmethod
    def plain_text(cls, value):
        if isinstance(value, str):
            value = value.replace("\r\n", "\n").replace("\r", "\n").strip()
            if any((ord(char) < 32 and char not in "\n\t")
                   or 0xD800 <= ord(char) <= 0xDFFF for char in value):
                raise ValueError("Invalid plain text")
        return value


class ReadMessages(BaseModel):
    model_config = ConfigDict(extra="forbid")
    last_read_message_id: PositiveId


async def _rollback(db):
    try:
        await db.rollback()
    except Exception:
        pass


@asynccontextmanager
async def _guard(db, *, commit=False):
    try:
        yield
        if commit:
            await db.commit()
    except HTTPException as error:
        await _rollback(db)
        raise error from None
    except Exception:
        await _rollback(db)
        # Driver bind parameters may contain private text. Never expose or log
        # an underlying exception, including a failure of rollback itself.
        raise HTTPException(503, {"code": "messages_unavailable"}) from None
    except BaseException:
        await _rollback(db)
        raise


@router.post("")
async def open_thread(data: ConversationOpen, db: AsyncSession = Depends(get_db),
                      current_user: User = Depends(require_user)):
    async with _guard(db, commit=True):
        conversation, resolved = await service.open_conversation(db, current_user.id, **data.model_dump())
        payload = {"conversation": await service.conversation_view(db, conversation, current_user.id, resolved)}
    return payload


@router.get("")
async def list_threads(limit: int = Query(50, ge=1, le=100), offset: int = Query(0, ge=0),
                       db: AsyncSession = Depends(get_db), current_user: User = Depends(require_user)):
    async with _guard(db):
        return await service.list_conversations(db, current_user.id, limit, offset)


@router.get("/{conversation_id}/messages")
async def history(conversation_id: int, before_id: int | None = Query(None, ge=1),
                  after_id: int | None = Query(None, ge=0), limit: int = Query(50, ge=1, le=100),
                  db: AsyncSession = Depends(get_db), current_user: User = Depends(require_user)):
    if before_id is not None and after_id is not None:
        raise HTTPException(422, {"code": "choose_one_message_cursor"})
    async with _guard(db):
        conversation, resolved = await service.get_conversation(db, conversation_id, current_user.id)
        query = select(ChatMessage).where(ChatMessage.conversation_id == conversation.id)
        if after_id is not None:
            query = query.where(ChatMessage.id > after_id).order_by(ChatMessage.id)
        else:
            if before_id is not None:
                query = query.where(ChatMessage.id < before_id)
            query = query.order_by(ChatMessage.id.desc())
        messages = list((await db.execute(query.limit(limit+1))).scalars())
        more, messages = len(messages) > limit, messages[:limit]
        if after_id is None:
            messages.reverse()
        return {"conversation": await service.conversation_view(db, conversation, current_user.id, resolved),
            "messages": [service.message_view(message) for message in messages],
            "has_more": more if after_id is None else False,
            "next_before_id": messages[0].id if more and after_id is None else None,
            "has_more_after": more if after_id is not None else False}


@router.post("/{conversation_id}/messages")
async def send(conversation_id: int, data: MessageSend, db: AsyncSession = Depends(get_db),
               current_user: User = Depends(require_user)):
    async with _guard(db, commit=True):
        message, conversation, resolved, created = await service.send_message(
            db, conversation_id, current_user.id, data.text, str(data.client_message_id))
        payload = {"message": service.message_view(message),
                   "conversation": await service.conversation_view(db, conversation, current_user.id, resolved)}
    return JSONResponse(payload, status_code=201 if created else 200)


@router.post("/{conversation_id}/read")
async def mark_read(conversation_id: int, data: ReadMessages, db: AsyncSession = Depends(get_db),
                    current_user: User = Depends(require_user)):
    async with _guard(db, commit=True):
        payload = await service.mark_read(db, conversation_id, current_user.id, data.last_read_message_id)
    return payload
