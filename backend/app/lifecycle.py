"""Application lifecycle hooks kept outside the HTTP entry point."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.database import Base, SessionLocal, engine
from app.migrations import migrate_employee_table, migrate_medicine_unit, migrate_provisional_purchase_items, migrate_mobile_login
from app.services.settings import seed_settings


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    """Initialize the local database and default configuration during startup."""
    from app.database import initialize_schema
    initialize_schema()
    migrate_employee_table(engine)
    Base.metadata.create_all(bind=engine)
    migrate_mobile_login(engine)
    migrate_medicine_unit(engine)
    migrate_provisional_purchase_items(engine)
    from app.migrations import migrate_gst_and_purchase_deals
    migrate_gst_and_purchase_deals(engine)
    with SessionLocal() as db:
        seed_settings(db)
    import asyncio
    from app.services.whatsapp import worker
    task = asyncio.create_task(worker())
    try:
        yield
    finally:
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass
