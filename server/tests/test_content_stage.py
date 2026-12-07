from __future__ import annotations

from app.repositories.base import PageRecord
from app.services.pages import infer_content_stage


def _rec(**overrides) -> PageRecord:
    base = dict(
        user_id=1,
        page_id="0123456789abcdef",
        url="https://example.com/article",
        title="Test",
        category_id="cat-1",
        tags=[],
        data={"annotations": []},
        revision=1,
        sync_seq=1,
        created_at=100,
        updated_at=100,
        deleted_at=None,
        source_type="web",
        doc_origin="",
        source_path="",
        content_sha256="",
        markdown_body="",
    )
    base.update(overrides)
    return PageRecord(**base)


def test_infer_content_stage_across_media_types():
    # Stage 1: raw web page without markdown
    assert infer_content_stage(_rec()) == 1

    # Stage 2: uncleaned podcast transcript
    assert (
        infer_content_stage(
            _rec(
                source_type="podcast_transcript",
                markdown_body="# 标题\n\n> 转写引擎：local（未精校原始逐字稿）\n\n内容",
            )
        )
        == 2
    )

    # Stage 2: video with subtitle marks only
    assert (
        infer_content_stage(
            _rec(
                source_type="video_transcript",
                data={"videoMarks": [{"kind": "subtitle", "text": "hello"}]},
            )
        )
        == 2
    )

    # Stage 3: web page with markdown body
    assert (
        infer_content_stage(_rec(source_type="web", markdown_body="# Heading\n\nParagraph"))
        == 3
    )

    # Stage 4: podcast/video with AI-cleaned markers
    assert (
        infer_content_stage(
            _rec(
                source_type="podcast_transcript",
                markdown_body="# 标题\n\n## 摘要\n\n整理后的内容",
            )
        )
        == 4
    )

    # Stage 4: explicit cleaned version in document_versions overrides raw markdown
    assert (
        infer_content_stage(
            _rec(source_type="markdown_doc", markdown_body="# Raw Doc"),
            has_cleaned_version=True,
        )
        == 4
    )
