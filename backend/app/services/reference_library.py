"""The supplied reference directory, independent of a pharmacy's live records."""
from functools import lru_cache
import json
from pathlib import Path

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

DATA_PATH = Path(__file__).resolve().parents[1] / 'data/reference-library.json'


class ReferenceMedicine(BaseModel):
    model_config = ConfigDict(extra='forbid')
    id: str
    name: str = Field(min_length=1, max_length=150)
    generic_name: str | None = Field(default=None, max_length=150)
    unit: str = Field(min_length=1, max_length=30)


class ReferenceSupplier(BaseModel):
    model_config = ConfigDict(extra='forbid')
    id: str
    name: str = Field(min_length=1, max_length=150)
    contact_person: str | None = Field(default=None, max_length=100)
    phone: str | None = Field(default=None, max_length=30)
    email: str | None = Field(default=None, max_length=150)
    address: str | None = None


class ReferenceSnapshot(BaseModel):
    model_config = ConfigDict(extra='forbid')
    version: int
    source: str
    exported_at: str
    medicines: list[ReferenceMedicine]
    suppliers: list[ReferenceSupplier]


@lru_cache(maxsize=1)
def load_library():
    if not DATA_PATH.is_file():
        raise HTTPException(503, 'The supplied reference library is unavailable')
    data = ReferenceSnapshot.model_validate(json.loads(DATA_PATH.read_text(encoding='utf-8')))
    for rows in (data.medicines, data.suppliers):
        if len({row.id for row in rows}) != len(rows):
            raise RuntimeError('Duplicate reference identifiers')
    return data


def directory(kind, search, page, page_size):
    snapshot = load_library()
    rows = getattr(snapshot, kind)
    term = ' '.join(search.casefold().split())
    matches = [row for row in rows if not term or any(
        term in ' '.join(str(value or '').casefold().split())
        for key, value in row.model_dump().items() if key != 'id')]
    return dict(items=[row.model_dump() for row in matches[(page-1)*page_size:page*page_size]],
                total=len(matches), page=page, page_size=page_size,
                supplied_count=len(rows), snapshot_date=snapshot.exported_at)
