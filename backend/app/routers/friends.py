"""好友与专属 ID：搜索、申请、同意/拒绝、删除好友。"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import delete, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Book, BookShare, Friendship, User, now_local
from ..schemas import FriendAddIn, FriendAliasIn
from ..security import get_current_user

router = APIRouter()


def _card(user: User, alias: str | None = None) -> dict[str, Any]:
    return {
        "id": user.id,
        "username": user.username,
        "public_id": user.public_id,
        "avatar": user.avatar or "",
        "alias": alias or "",
    }


def _relation(db: Session, me: int, other: int) -> tuple[str, Friendship | None]:
    if me == other:
        return "self", None
    rows = db.scalars(
        select(Friendship).where(
            or_(
                (Friendship.requester_id == me) & (Friendship.addressee_id == other),
                (Friendship.requester_id == other) & (Friendship.addressee_id == me),
            )
        )
    ).all()
    for row in rows:
        if row.status == "accepted":
            return "friend", row
    for row in rows:
        if row.status == "pending":
            return ("outgoing" if row.requester_id == me else "incoming"), row
    return "none", None


def _request_payload(
    row: Friendship, other: User, alias: str | None = None
) -> dict[str, Any]:
    return {
        "id": row.id,
        "user": _card(other, alias),
        "created_at": str(row.created_at),
        "status": row.status,
        "responded_at": str(row.responded_at) if row.responded_at else None,
    }


def _find_by_public_id(db: Session, public_id: str) -> User:
    pid = (public_id or "").strip()
    if not pid.isdigit() or len(pid) != 8:
        raise HTTPException(status_code=422, detail="专属 ID 是 8 位数字")
    user = db.scalar(select(User).where(User.public_id == pid))
    if user is None:
        raise HTTPException(status_code=404, detail="没有找到这个 ID 的用户")
    return user


@router.get("/friends")
def list_friends(
    user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> dict[str, Any]:
    rows = db.scalars(
        select(Friendship).where(
            or_(
                Friendship.requester_id == user.id,
                Friendship.addressee_id == user.id,
            )
        )
    ).all()
    friend_ids: set[int] = set()
    friend_aliases: dict[int, str] = {}
    incoming: list[dict[str, Any]] = []
    outgoing: list[dict[str, Any]] = []
    for row in rows:
        other_id = row.addressee_id if row.requester_id == user.id else row.requester_id
        other = db.get(User, other_id)
        if other is None:
            continue
        if row.status == "accepted":
            friend_ids.add(other_id)
            alias = (
                row.addressee_alias
                if row.requester_id == user.id
                else row.requester_alias
            )
            if alias:
                friend_aliases[other_id] = alias
            # 自己发出去、对方已同意的申请也留在记录里，方便回看状态。
            if row.requester_id == user.id:
                outgoing.append(_request_payload(row, other, alias))
        elif row.status == "pending":
            (outgoing if row.requester_id == user.id else incoming).append(
                _request_payload(row, other)
            )
        elif row.status == "rejected" and row.requester_id == user.id:
            # 只有发起方需要看到“对方已拒绝”；被拒方不用再看到。
            outgoing.append(_request_payload(row, other))
    users = (
        {u.id: u for u in db.scalars(select(User).where(User.id.in_(friend_ids))).all()}
        if friend_ids
        else {}
    )
    friends = [
        _card(users[fid], friend_aliases.get(fid))
        for fid in sorted(
            friend_ids,
            key=lambda i: (friend_aliases.get(i) or users[i].username).lower(),
        )
    ]
    outgoing.sort(key=lambda item: (item["status"] != "pending", item["created_at"]))
    return {
        "friends": friends,
        "incoming": incoming,
        "outgoing": outgoing,
        "friend_count": len(friends),
    }


@router.get("/friends/search")
def search_user(
    public_id: str = Query(default="", max_length=12),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    other = _find_by_public_id(db, public_id)
    relation, row = _relation(db, user.id, other.id)
    alias = None
    if relation == "friend" and row is not None:
        alias = (
            row.addressee_alias if row.requester_id == user.id else row.requester_alias
        )
    return {
        "user": _card(other, alias),
        "relation": relation,
        "request_id": row.id if row is not None else None,
    }


@router.post("/friends/requests")
def add_friend(
    payload: FriendAddIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    other = _find_by_public_id(db, payload.public_id)
    if other.id == user.id:
        raise HTTPException(status_code=422, detail="不能添加自己为好友")
    relation, row = _relation(db, user.id, other.id)
    if relation == "friend":
        return {"status": "friend", "friend": _card(other)}
    if relation == "outgoing":
        return {"status": "pending", "request_id": row.id if row else None}
    if relation == "incoming" and row is not None:
        # 对方已经申请过我，直接同意，省一步。
        row.status = "accepted"
        row.responded_at = now_local()
        db.commit()
        return {"status": "friend", "friend": _card(other)}
    # 被拒绝过的旧申请不挡住重新申请：同一方向就复用，反方向就清掉重建。
    stale = db.scalar(
        select(Friendship).where(
            or_(
                (Friendship.requester_id == user.id)
                & (Friendship.addressee_id == other.id),
                (Friendship.requester_id == other.id)
                & (Friendship.addressee_id == user.id),
            ),
            Friendship.status == "rejected",
        )
    )
    if stale is not None:
        if stale.requester_id == user.id:
            stale.status = "pending"
            stale.responded_at = None
            db.commit()
            return {"status": "pending", "request_id": stale.id}
        db.delete(stale)
        db.flush()
    friendship = Friendship(
        requester_id=user.id, addressee_id=other.id, status="pending"
    )
    db.add(friendship)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        relation, row = _relation(db, user.id, other.id)
        return {
            "status": "friend" if relation == "friend" else "pending",
            "request_id": row.id if row is not None else None,
        }
    db.refresh(friendship)
    return {"status": "pending", "request_id": friendship.id}


@router.post("/friends/requests/{request_id}/accept")
def accept_friend(
    request_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = db.get(Friendship, request_id)
    if row is None:
        raise HTTPException(status_code=404, detail="申请不存在")
    if row.addressee_id != user.id:
        raise HTTPException(status_code=403, detail="只能处理发给自己的申请")
    if row.status != "pending":
        raise HTTPException(status_code=409, detail="这条申请已经处理过了")
    row.status = "accepted"
    row.responded_at = now_local()
    db.commit()
    other = db.get(User, row.requester_id)
    return {"friend": _card(other) if other is not None else None}


@router.post("/friends/requests/{request_id}/reject")
def reject_friend(
    request_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = db.get(Friendship, request_id)
    if row is None:
        raise HTTPException(status_code=404, detail="申请不存在")
    if row.addressee_id != user.id:
        raise HTTPException(status_code=403, detail="只能处理发给自己的申请")
    if row.status != "pending":
        raise HTTPException(status_code=409, detail="这条申请已经处理过了")
    # 保留 rejected 行，让对方能看到“对方已拒绝”；重新申请时会复用/清掉。
    row.status = "rejected"
    row.responded_at = now_local()
    db.commit()
    return {"rejected": True}


@router.put("/friends/{user_id}/alias")
def set_friend_alias(
    user_id: int,
    payload: FriendAliasIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """给好友设置/清除备注名；只影响自己的显示。"""
    relation, row = _relation(db, user.id, user_id)
    if relation != "friend" or row is None:
        raise HTTPException(status_code=404, detail="你们还不是好友")
    alias = payload.alias.strip()
    if row.requester_id == user.id:
        row.addressee_alias = alias or None
    else:
        row.requester_alias = alias or None
    db.commit()
    return {"alias": alias}


@router.delete("/friends/{user_id}")
def remove_friend(
    user_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    relation, row = _relation(db, user.id, user_id)
    if relation != "friend" or row is None:
        raise HTTPException(status_code=404, detail="你们还不是好友")
    db.delete(row)
    # 删好友双向撤回团体共享：我共享给 TA 的、TA 共享给我的，都清掉。
    my_book_ids = select(Book.id).where(Book.owner_id == user.id)
    their_book_ids = select(Book.id).where(Book.owner_id == user_id)
    db.execute(
        delete(BookShare).where(
            or_(
                (BookShare.user_id == user_id) & (BookShare.book_id.in_(my_book_ids)),
                (BookShare.user_id == user.id)
                & (BookShare.book_id.in_(their_book_ids)),
            )
        )
    )
    db.commit()
    return {"removed": True}
