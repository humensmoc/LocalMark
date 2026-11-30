from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field


class RegisterRequest(BaseModel):
    email: str
    password: str
    displayName: str = ""


class LoginRequest(BaseModel):
    email: str
    password: str
    client_type: Literal["web", "extension"] = "web"
    device_desc: str = ""


class PageCreateRequest(BaseModel):
    pageId: str
    data: dict[str, Any]


class PageUpdateRequest(BaseModel):
    data: dict[str, Any]


class TaxonomyUpdateRequest(BaseModel):
    data: dict[str, Any] = Field(...)


class ShareCreateRequest(BaseModel):
    pageId: str
    annotationIds: list[str] | None = None
    videoMarkIds: list[str] | None = None
    includeComment: bool = False
    expiresInDays: int | None = Field(default=None, ge=1, le=365)
