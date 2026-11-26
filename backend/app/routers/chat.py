from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.deps import get_current_user
from app.database import get_db
from app.models import Conversation, Message, User
from app.schemas.chat import ChatIn, ChatOut, ConversationDetail, ConversationOut
from app.services.llm import ChatTurn, get_provider

router = APIRouter(prefix="/api/chat", tags=["chat"])


def _owned(db: Session, conv_id: int, user: User) -> Conversation:
    conv = db.get(Conversation, conv_id)
    # 404 (not 403) so other users' conversation IDs can't be probed.
    if conv is None or conv.user_id != user.id:
        raise HTTPException(404, "Conversation not found")
    return conv


@router.post("", response_model=ChatOut)
def send_message(body: ChatIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    text = body.message.strip()
    if not text:
        raise HTTPException(422, "Message must not be empty")
    conv = _owned(db, body.conversation_id, user) if body.conversation_id else None
    if conv is None:
        conv = Conversation(user_id=user.id, title=text[:60])
        db.add(conv)
        db.flush()
    user_msg = Message(conversation_id=conv.id, role="user", content=text)
    db.add(user_msg)
    db.flush()

    provider = get_provider()
    rows = db.scalars(select(Message).where(Message.conversation_id == conv.id).order_by(Message.id)).all()
    history = [ChatTurn(m.role, m.content) for m in rows]  # already includes the new user message
    try:
        reply = provider.generate(history)
    except Exception:
        db.rollback()
        raise HTTPException(502, "The AI provider failed to respond")
    assistant_msg = Message(conversation_id=conv.id, role="assistant", content=reply)
    db.add(assistant_msg)
    db.commit()
    db.refresh(conv)
    return ChatOut(conversation=conv, user_message=user_msg, assistant_message=assistant_msg,
                   llm_configured=provider.configured)


@router.get("/conversations", response_model=list[ConversationOut])
def list_conversations(q: str | None = None, user: User = Depends(get_current_user),
                       db: Session = Depends(get_db)):
    stmt = select(Conversation).where(Conversation.user_id == user.id)
    if q:
        in_msgs = select(Message.conversation_id).where(Message.content.contains(q, autoescape=True))
        stmt = stmt.where(or_(Conversation.title.contains(q, autoescape=True), Conversation.id.in_(in_msgs)))
    return db.scalars(stmt.order_by(Conversation.updated_at.desc(), Conversation.id.desc())).all()


@router.get("/conversations/{conv_id}", response_model=ConversationDetail)
def get_conversation(conv_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return _owned(db, conv_id, user)


@router.delete("/conversations/{conv_id}", status_code=204)
def delete_conversation(conv_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    db.delete(_owned(db, conv_id, user))
    db.commit()
