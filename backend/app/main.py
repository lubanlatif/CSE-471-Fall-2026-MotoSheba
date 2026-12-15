from __future__ import annotations

from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.core.config import settings
from app.core.database import db_manager
from app.core.exceptions import register_exception_handlers
from app.core.logging import logger
from app.core.serializers import format_iso, utc_now
from app.modules.admin.router import router as admin_router
from app.modules.ai.router import router as ai_router
from app.modules.appointments.router import router as appointments_router
from app.modules.auth.router import router as auth_router
from app.modules.documents.router import router as documents_router
from app.modules.finance.router import router as finance_router
from app.modules.garages.router import router as garages_router
from app.modules.inspections.router import router as inspections_router
from app.modules.insurance.router import router as insurance_router
from app.modules.marketplace.router import router as marketplace_router
from app.modules.notifications.router import router as notifications_router
from app.modules.payments.router import router as payments_router
from app.modules.vehicles.router import router as vehicles_router
from app.modules.workshop.router import router as workshop_router


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if settings.MONGODB_URI:
        try:
            await db_manager.connect()
        except Exception as exc:
            logger.warning("MongoDB initial connect deferred/failed: %s", exc)
    else:
        logger.warning("MONGODB_URI is not set; database endpoints will fail until configured.")
    yield
    await db_manager.close()


app = FastAPI(
    title="MotoSheba API",
    description="Modular FastAPI backend for MotoSheba (Astro + FastAPI + MongoDB Atlas + Resend + BulkBDSMS + PayStation).",
    version="3.0.0",
    docs_url="/docs",
    openapi_url="/openapi.json",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

register_exception_handlers(app)


async def _health_payload() -> JSONResponse:
    ts = format_iso(utc_now())
    try:
        db = await db_manager.get_db()
        await db.command({"ping": 1})
        return JSONResponse(
            status_code=200,
            content={
                "ok": True,
                "service": "motosheba-fastapi",
                "database": settings.MONGODB_DB,
                "timestamp": ts,
            },
        )
    except Exception as exc:
        return JSONResponse(
            status_code=503,
            content={
                "ok": False,
                "service": "motosheba-fastapi",
                "error": str(exc),
                "timestamp": ts,
            },
        )


@app.get("/health", tags=["System"])
async def health_root() -> JSONResponse:
    return await _health_payload()


@app.get("/api/health", tags=["System"])
async def health_api() -> JSONResponse:
    return await _health_payload()


# Register all business module routers
for _router in (
    auth_router,
    vehicles_router,
    marketplace_router,
    garages_router,
    appointments_router,
    workshop_router,
    inspections_router,
    payments_router,
    notifications_router,
    finance_router,
    insurance_router,
    documents_router,
    ai_router,
    admin_router,
):
    app.include_router(_router)
