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


class ApiTokenCreateRequest(BaseModel):
    name: str = Field(default="Personal API Token", min_length=1, max_length=120)
    expiresInDays: int | None = Field(default=None, ge=1, le=3650)


class MarkdownDocUpsertRequest(BaseModel):
    source_path: str = Field(min_length=1, max_length=1000)
    title: str = Field(default="", max_length=1000)
    markdown_body: str = Field(min_length=1, max_length=2_000_000)
    tags: list[str] = Field(default_factory=list, max_length=500)
    category: str = Field(default="未分类", max_length=120)
    doc_origin: str = Field(default="ai_generated", max_length=64)
    content_sha256: str = Field(default="", max_length=128)
    source_type: Literal["markdown_doc", "podcast_transcript", "video_transcript"] = "markdown_doc"
    url: str = Field(default="", max_length=2000)
    author: str = Field(default="", max_length=500)
    published: str = Field(default="", max_length=200)
    site: str = Field(default="", max_length=500)
    force: bool = False


class MarkdownBatchCheckItem(BaseModel):
    source_path: str = Field(min_length=1, max_length=1000)
    content_sha256: str = Field(default="", max_length=128)


class MarkdownBatchCheckRequest(BaseModel):
    items: list[MarkdownBatchCheckItem] = Field(default_factory=list, max_length=5000)


class ThreadCreateRequest(BaseModel):
    pageId: str = Field(min_length=1, max_length=100)
    annotationId: str = Field(default="", max_length=128)
    quoteText: str = Field(default="", max_length=100000)
    headingContext: str = Field(default="", max_length=500)
    color: str = Field(default="yellow", max_length=32)
    question: str = Field(default="", max_length=100000)
    needAi: bool = False


class ThreadReplyCreateRequest(BaseModel):
    role: Literal["user", "assistant"]
    bodyMarkdown: str = Field(min_length=1, max_length=500000)
    modelName: str = Field(default="", max_length=200)
    parentReplyId: str | None = Field(default=None, max_length=128)


class ThreadPatchRequest(BaseModel):
    status: Literal["note", "open", "pending_review", "resolved"] | None = None
    question: str | None = Field(default=None, max_length=100000)
    color: str | None = Field(default=None, max_length=32)
    needAi: bool | None = None


class XiaoyuzhouPodcastRequest(BaseModel):
    url: str = Field(min_length=10, max_length=2000)
    category: str = Field(default="访谈", max_length=120)
    tags: list[str] = Field(default_factory=list, max_length=100)
    asrProvider: Literal["auto", "volcengine", "dashscope", "local"] | None = None
    deepseekApiKey: str | None = Field(default=None, max_length=500)
    deepseekModel: str | None = Field(default=None, max_length=200)
    deepseekBaseUrl: str | None = Field(default=None, max_length=500)
    skipClean: bool = False
    force: bool = False


class PodcastBatchRequest(BaseModel):
    urls: list[str] = Field(min_length=1, max_length=50)
    category: str = Field(default="访谈", max_length=120)
    tags: list[str] = Field(default_factory=list, max_length=100)
    asrProvider: Literal["auto", "volcengine", "dashscope", "local"] | None = None
    deepseekApiKey: str | None = Field(default=None, max_length=500)
    skipClean: bool = False
    force: bool = False


class DocCleanStartRequest(BaseModel):
    instruction: str = Field(default="", max_length=10000)
    baseVersionId: str = Field(default="", max_length=128)
    deepseekApiKey: str | None = Field(default=None, max_length=500)
    deepseekModel: str | None = Field(default=None, max_length=200)
    deepseekBaseUrl: str | None = Field(default=None, max_length=500)
