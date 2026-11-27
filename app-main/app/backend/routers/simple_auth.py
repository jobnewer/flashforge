"""Simple username + password authentication, independent of the platform account system.

Issues the same app JWT used by every other router, so `get_current_user` keeps working and
per-user tables (e.g. `projects`) are scoped to `sub = "acct_<id>"`.
"""

import hashlib
import hmac
import logging
import re
import secrets

from core.auth import create_access_token
from core.database import get_db
from dependencies.auth import get_current_user
from fastapi import APIRouter, Depends, HTTPException, status
from models.accounts import Accounts
from pydantic import BaseModel
from schemas.auth import UserResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/simple-auth", tags=["simple-auth"])

SUBJECT_PREFIX = "acct_"
PBKDF2_ITERATIONS = 240_000
USERNAME_PATTERN = re.compile(r"^[A-Za-z0-9_\u4e00-\u9fa5]{3,24}$")
MIN_PASSWORD = 6
MAX_PASSWORD = 64


class CredentialsRequest(BaseModel):
    username: str
    password: str


class SessionUser(BaseModel):
    id: str
    username: str


class SessionResponse(BaseModel):
    token: str
    user: SessionUser


def _hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), PBKDF2_ITERATIONS)
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt}${digest.hex()}"


def _verify_password(password: str, stored: str) -> bool:
    try:
        algorithm, iterations, salt, expected = stored.split("$")
        if algorithm != "pbkdf2_sha256":
            return False
        digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), int(iterations))
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(digest.hex(), expected)


def _normalize_username(raw: str) -> str:
    username = (raw or "").strip()
    if not USERNAME_PATTERN.fullmatch(username):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="用户名需为 3-24 位，只能包含字母、数字、下划线或中文",
        )
    return username.lower()


def _validate_password(password: str) -> None:
    if not isinstance(password, str) or not (MIN_PASSWORD <= len(password) <= MAX_PASSWORD):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"密码长度需为 {MIN_PASSWORD}-{MAX_PASSWORD} 位",
        )


def _issue_session(account_id: int, username: str) -> SessionResponse:
    subject = f"{SUBJECT_PREFIX}{account_id}"
    token = create_access_token({"sub": subject, "email": username, "name": username, "role": "user"})
    return SessionResponse(token=token, user=SessionUser(id=subject, username=username))


@router.post("/register", response_model=SessionResponse, status_code=201)
async def register(data: CredentialsRequest, db: AsyncSession = Depends(get_db)):
    username = _normalize_username(data.username)
    _validate_password(data.password)

    existing = await db.scalar(select(Accounts.id).where(Accounts.username == username))
    if existing is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="该用户名已被注册")

    account = Accounts(username=username, password_hash=_hash_password(data.password))
    db.add(account)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="该用户名已被注册")

    return _issue_session(account.id, username)


@router.post("/login", response_model=SessionResponse)
async def login(data: CredentialsRequest, db: AsyncSession = Depends(get_db)):
    username = (data.username or "").strip().lower()
    account = await db.scalar(select(Accounts).where(Accounts.username == username))
    if account is None or not _verify_password(data.password or "", account.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="用户名或密码错误")

    account_id, account_name = account.id, account.username
    await db.commit()
    return _issue_session(account_id, account_name)


@router.get("/me", response_model=SessionUser)
async def me(current_user: UserResponse = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    if not current_user.id.startswith(SUBJECT_PREFIX):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="请重新登录")
    try:
        account_id = int(current_user.id[len(SUBJECT_PREFIX):])
    except ValueError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="请重新登录")

    username = await db.scalar(select(Accounts.username).where(Accounts.id == account_id))
    if username is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="账号不存在，请重新登录")
    return SessionUser(id=current_user.id, username=username)
