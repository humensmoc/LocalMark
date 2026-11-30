from __future__ import annotations

import base64
import hashlib
import hmac
import re
import secrets
import threading
import time
from collections import deque

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
PAGE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$")
IMAGE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")


def now_ts() -> int:
    return int(time.time())


def validate_email(value: str) -> str:
    cleaned = value.strip().lower()
    if not EMAIL_RE.fullmatch(cleaned):
        raise ValueError("邮箱格式无效")
    return cleaned


def validate_password(value: str) -> str:
    if len(value) < 8 or len(value) > 200:
        raise ValueError("密码长度必须为 8 到 200 个字符")
    return value


def validate_page_id(value: str) -> str:
    if not PAGE_ID_RE.fullmatch(value):
        raise ValueError("网页 ID 格式无效")
    return value


def validate_image_id(value: str) -> str:
    if not IMAGE_ID_RE.fullmatch(value) or ".." in value:
        raise ValueError("图片 ID 格式无效")
    return value


def _scrypt_digest(password: str, salt: bytes) -> str:
    raw = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1)
    return base64.urlsafe_b64encode(raw).decode("ascii")


def hash_password(password: str) -> tuple[str, str]:
    salt = secrets.token_bytes(16)
    salt_b64 = base64.urlsafe_b64encode(salt).decode("ascii")
    return salt_b64, _scrypt_digest(password, salt)


def verify_password(password: str, salt_b64: str, expected_hash: str) -> bool:
    try:
        salt = base64.urlsafe_b64decode(salt_b64.encode("ascii"))
    except Exception:
        return False
    actual = _scrypt_digest(password, salt)
    return hmac.compare_digest(actual, expected_hash)


def generate_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


class SlidingWindowRateLimiter:
    """In-memory sliding-window rate limiter keyed by (ip, email)."""

    def __init__(self, max_requests: int = 5, window_seconds: int = 60) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = {}

    def check_and_record(self, key: str, now: float | None = None) -> tuple[bool, int]:
        ts = time.monotonic() if now is None else now
        cutoff = ts - self.window_seconds
        with self._lock:
            bucket = self._buckets.setdefault(key, deque())
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= self.max_requests:
                retry_after = max(1, int(self.window_seconds - (ts - bucket[0])) + 1)
                return False, retry_after
            bucket.append(ts)
            return True, 0

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()
