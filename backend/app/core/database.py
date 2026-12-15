from __future__ import annotations

import asyncio
from typing import Any
from pymongo import ASCENDING, DESCENDING, TEXT, AsyncMongoClient
from pymongo.asynchronous.collection import AsyncCollection
from pymongo.asynchronous.database import AsyncDatabase

from app.core.config import settings
from app.core.logging import logger


class DatabaseManager:
    def __init__(self) -> None:
        self.client: AsyncMongoClient | None = None
        self.db: AsyncDatabase | None = None
        self._indexes_ensured: bool = False
        self._index_task: asyncio.Task[None] | None = None

    async def connect(self) -> AsyncDatabase:
        if self.db is not None:
            return self.db
        uri = settings.MONGODB_URI
        if not uri:
            raise RuntimeError("MONGODB_URI environment variable is not set")

        self.client = AsyncMongoClient(
            uri,
            maxPoolSize=10,
            maxIdleTimeMS=20000,
            serverSelectionTimeoutMS=8000,
            connectTimeoutMS=8000,
        )
        self.db = self.client[settings.MONGODB_DB]
        logger.info("MongoDB async client initialized for database '%s'", settings.MONGODB_DB)
        if not self._indexes_ensured:
            self._indexes_ensured = True
            self._index_task = asyncio.create_task(self._ensure_indexes_background(self.db))
        return self.db

    async def _ensure_indexes_background(self, db: AsyncDatabase) -> None:
        try:
            await ensure_indexes(db)
            logger.info("MongoDB indexes verified in background")
        except Exception as exc:
            logger.warning("Background index verification skipped or partially failed: %s", exc)

    async def close(self) -> None:
        if self._index_task and not self._index_task.done():
            self._index_task.cancel()
        if self.client is not None:
            await self.client.close()
            self.client = None
            self.db = None
            self._indexes_ensured = False
            logger.info("MongoDB async client closed")

    async def get_db(self) -> AsyncDatabase:
        if self.db is None:
            await self.connect()
        assert self.db is not None
        return self.db

    async def col(self, name: str) -> AsyncCollection:
        db = await self.get_db()
        return db[name]


db_manager = DatabaseManager()


async def get_db() -> AsyncDatabase:
    return await db_manager.get_db()


async def ensure_indexes(db: AsyncDatabase) -> None:
    """Idempotently ensure all 80 existing indexes across MotoSheba's 51 collections."""
    specs: list[tuple[str, list[tuple[str, Any]], dict[str, Any]]] = [
        ("users", [("email", ASCENDING)], {"unique": True}),
        ("profiles", [("userId", ASCENDING)], {"unique": True}),
        ("listings", [("title", TEXT), ("description", TEXT), ("make", TEXT), ("model", TEXT)], {}),
        ("listings", [("make", ASCENDING), ("model", ASCENDING), ("price", ASCENDING)], {}),
        ("listings", [("sellerId", ASCENDING), ("status", ASCENDING)], {}),
        ("inquiries", [("listingId", ASCENDING), ("buyerId", ASCENDING)], {}),
        ("reservations", [("listingId", ASCENDING), ("buyerId", ASCENDING)], {}),
        ("auditLogs", [("at", DESCENDING)], {}),
        ("providers", [("type", ASCENDING)], {}),
        ("applications", [("applicantId", ASCENDING), ("type", ASCENDING)], {}),
        ("applications", [("providerId", ASCENDING), ("status", ASCENDING)], {}),
        ("documents", [("expiresAt", ASCENDING)], {"expireAfterSeconds": 0}),
        ("garages", [("city", ASCENDING)], {}),
        ("bookings", [("garageId", ASCENDING), ("buyerId", ASCENDING)], {}),
        ("complaints", [("raisedBy", ASCENDING), ("status", ASCENDING)], {}),
        ("aiFlags", [("documentId", ASCENDING), ("reviewStatus", ASCENDING)], {}),
        ("payments", [("invoiceNumber", ASCENDING)], {"unique": True}),
        ("payments", [("userId", ASCENDING), ("createdAt", DESCENDING)], {}),
        ("vehicles", [("ownerId", ASCENDING), ("createdAt", DESCENDING)], {}),
        ("vehicles", [("registrationNumber", ASCENDING)], {"unique": True, "sparse": True}),
        ("serviceRecords", [("vehicleId", ASCENDING), ("serviceDate", DESCENDING)], {}),
        ("vehicleInspections", [("vehicleId", ASCENDING), ("inspectionDate", DESCENDING)], {}),
        ("maintenanceBaselines", [("vehicleId", ASCENDING)], {"unique": True}),
        ("subscriptions", [("userId", ASCENDING), ("createdAt", DESCENDING)], {}),
        ("sosDispatches", [("userId", ASCENDING), ("status", ASCENDING)], {}),
        ("usedParts", [("status", ASCENDING), ("createdAt", DESCENDING)], {}),
        ("financialProfiles", [("userId", ASCENDING)], {"unique": True}),
        ("financingProducts", [("code", ASCENDING)], {"unique": True, "sparse": True}),
        ("financingProducts", [("active", ASCENDING), ("institutionName", ASCENDING)], {}),
        ("insurancePolicies", [("code", ASCENDING)], {"unique": True, "sparse": True}),
        ("insurancePolicies", [("active", ASCENDING), ("providerName", ASCENDING)], {}),
        ("matchingResults", [("userId", ASCENDING), ("createdAt", DESCENDING)], {}),
        ("matchingResults", [("vehicleRefId", ASCENDING)], {}),
        ("inspectionTemplates", [("version", ASCENDING)], {"unique": True}),
        ("digitalInspections", [("vehicleId", ASCENDING), ("inspectionDate", DESCENDING)], {}),
        ("digitalInspections", [("inspectorId", ASCENDING), ("status", ASCENDING)], {}),
        ("digitalInspections", [("referenceCode", ASCENDING)], {"unique": True, "sparse": True}),
        ("inspectionReports", [("reportId", ASCENDING)], {"unique": True}),
        ("inspectionReports", [("inspectionId", ASCENDING), ("generatedAt", DESCENDING)], {}),
        ("inspectionReports", [("vehicleId", ASCENDING), ("generatedAt", DESCENDING)], {}),
        ("serviceBays", [("garageId", ASCENDING), ("code", ASCENDING)], {"unique": True}),
        ("mechanics", [("garageId", ASCENDING), ("userId", ASCENDING)], {}),
        ("appointments", [("garageId", ASCENDING), ("date", ASCENDING), ("startTime", ASCENDING)], {}),
        ("appointments", [("customerId", ASCENDING), ("createdAt", DESCENDING)], {}),
        ("calendarEvents", [("appointmentId", ASCENDING)], {"unique": True, "sparse": True}),
        ("repairOrders", [("garageId", ASCENDING), ("status", ASCENDING), ("createdAt", DESCENDING)], {}),
        ("repairOrders", [("customerId", ASCENDING), ("createdAt", DESCENDING)], {}),
        ("repairOrders", [("assignedMechanicId", ASCENDING), ("status", ASCENDING)], {}),
        ("vehicleJobCards", [("repairOrderId", ASCENDING)], {"unique": True}),
        ("laborRecords", [("repairOrderId", ASCENDING), ("createdAt", DESCENDING)], {}),
        ("partsUsage", [("repairOrderId", ASCENDING), ("createdAt", DESCENDING)], {}),
        ("invoices", [("invoiceNumber", ASCENDING)], {"unique": True}),
        ("invoices", [("repairOrderId", ASCENDING)], {}),
        ("invoices", [("customerId", ASCENDING), ("createdAt", DESCENDING)], {}),
        ("garageFinancingApplications", [("garageId", ASCENDING), ("createdAt", DESCENDING)], {}),
        ("garageFinancingApplications", [("status", ASCENDING), ("createdAt", DESCENDING)], {}),
        ("financingDocuments", [("applicationId", ASCENDING), ("createdAt", DESCENDING)], {}),
        ("vehicleLoanApplications", [("ownerId", ASCENDING), ("createdAt", DESCENDING)], {}),
        ("vehicleLoanApplications", [("vehicleId", ASCENDING), ("status", ASCENDING)], {}),
        ("vehicleOwnershipVerifications", [("loanApplicationId", ASCENDING)], {"unique": True}),
        ("insuranceQuotes", [("customerId", ASCENDING), ("createdAt", DESCENDING)], {}),
        ("insuranceClaims", [("claimNumber", ASCENDING)], {"unique": True}),
        ("insuranceClaims", [("customerId", ASCENDING), ("createdAt", DESCENDING)], {}),
        ("userInsurancePolicies", [("policyNumber", ASCENDING)], {"unique": True}),
        ("userInsurancePolicies", [("holderId", ASCENDING), ("renewalDate", ASCENDING)], {}),
        ("notifications", [("dedupeKey", ASCENDING)], {"unique": True, "sparse": True}),
        ("notifications", [("userId", ASCENDING), ("createdAt", DESCENDING)], {}),
        ("notificationTemplates", [("eventKey", ASCENDING)], {"unique": True}),
        ("notificationPreferences", [("userId", ASCENDING)], {"unique": True}),
        ("wholesaleParts", [("sku", ASCENDING)], {"unique": True}),
        ("wholesaleParts", [("category", ASCENDING), ("active", ASCENDING)], {}),
        ("partsPurchaseOrders", [("poNumber", ASCENDING)], {"unique": True}),
        ("partsPurchaseOrders", [("garageId", ASCENDING), ("createdAt", DESCENDING)], {}),
        ("partsPurchaseOrders", [("paymentStatus", ASCENDING), ("creditDueDate", ASCENDING)], {}),
        ("garageCreditAccounts", [("garageId", ASCENDING)], {"unique": True}),
        ("creditLedgerEntries", [("garageId", ASCENDING), ("createdAt", DESCENDING)], {}),
    ]

    for collection_name, keys, kwargs in specs:
        try:
            await db[collection_name].create_index(keys, **kwargs)
        except Exception as exc:
            logger.debug("Index creation note on %s: %s", collection_name, exc)
