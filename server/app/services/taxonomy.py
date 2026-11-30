from __future__ import annotations

from typing import Any

from app.repositories import ConflictError, TaxonomyRepository
from app.services.auth import ServiceError


class TaxonomyService:
    def __init__(self, taxonomies: TaxonomyRepository) -> None:
        self.taxonomies = taxonomies

    def get_taxonomy(self, user_id: int) -> dict[str, Any]:
        rec = self.taxonomies.get_taxonomy(user_id)
        if rec is None:
            return {"data": None, "revision": 0, "updatedAt": None}
        return {
            "data": rec.data,
            "revision": rec.revision,
            "updatedAt": rec.updated_at,
        }

    def update_taxonomy(
        self, user_id: int, data: dict[str, Any], expected_revision: int
    ) -> dict[str, Any]:
        try:
            rec = self.taxonomies.upsert_taxonomy(user_id, data, expected_revision)
        except ConflictError as exc:
            raise ServiceError(409, exc.message, exc.detail) from exc
        return {
            "data": rec.data,
            "revision": rec.revision,
            "updatedAt": rec.updated_at,
        }
