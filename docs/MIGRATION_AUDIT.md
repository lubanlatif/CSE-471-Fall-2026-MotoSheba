# MotoSheba — Full Repository Migration Audit

## 1. Existing Project Architecture

MotoSheba is currently structured as a single-repository Astro static application (`output: 'static'`) paired with 85 Node.js serverless API handlers under `api/` and 19 shared server-side modules under `lib/`.

| Layer | Current Implementation | Target Implementation |
|---|---|---|
| Frontend | Astro 7 (`src/pages/`, `src/layouts/`, `public/js/api.js`, Alpine.js 3.14.8, Leaflet, Tesseract.js, PDF.js) | Retained as-is (static build on Vercel, `/api/*` proxied to FastAPI) |
| Local Dev API | Custom Vite middleware (`vercelApiDevPlugin` in `astro.config.mjs`) loading `api/**/*.js` via `require()` | Vite dev proxy forwarding `/api/*` to FastAPI (`http://localhost:8000`) |
| Backend Runtime | 85 JavaScript serverless files (`api/`) + 19 shared libraries (`lib/`) | Modular Python FastAPI application under `backend/app/` |
| Database | MongoDB Atlas (`mongodb` Node.js driver v6, DB `motosheba`, 51 collections, 80 indexes) | Same MongoDB Atlas database via PyMongo async (`AsyncMongoClient`) |
| Auth & Session | `jsonwebtoken` (HS256, 7d expiry), `bcryptjs` (10 rounds), HttpOnly cookie `ms_token` + Bearer fallback | PyJWT (HS256, 7d expiry), `bcrypt` compatible with `$2a$`/`$2b$`, same `ms_token` cookie & Bearer fallback |
| Email Delivery | Custom raw TCP/TLS SMTP client (`lib/notifications/emailAdapter.js`) | **Resend Python SDK** (`backend/app/integrations/resend.py`) |
| SMS Delivery | BulkBDSMS (`lib/smsHelper.js`) | BulkBDSMS (`backend/app/integrations/bulksmsbd.py`) using `BULKBDSMS_API_KEY` & `BULKBDSMS_SENDER_ID` |
| Payments | PayStation Bangladesh (`lib/paystation.js`) | PayStation (`backend/app/integrations/paystation.py`) |
| Calendar | Google Calendar API v3 (`lib/googleCalendar.js`) | Google Calendar API v3 (`backend/app/integrations/google_calendar.py`) |
| Maps | Google Maps Geocoding + Bangladesh Gazetteer + OpenStreetMap/Leaflet (`lib/googleMaps.js`) | Google Maps + Gazetteer (`backend/app/integrations/google_maps.py`) |
| OCR / Vision | Browser Tesseract.js + PDF.js (`src/scripts/document-ocr-member-c.js`), server Google Cloud Vision (`api/health/ocr-odometer.js`) | Browser OCR retained; server Vision migrated (`backend/app/integrations/google_vision.py`) |
| PDF Generation | `pdfkit` (`lib/inspection-pdf-member-b.js`) | `reportlab` in Python (`backend/app/modules/inspections/pdf_export.py`) |

**Key structural observation:** Zero files in `src/` import from `lib/` or `api/`. Keeping the Astro project at the repository root preserves `vercel.json`, `package.json`, `src/`, and `public/` with zero broken imports, while the new Python backend lives cleanly in `backend/`.

---

## 2. Existing API Endpoint Inventory Summary

Total: **85 JavaScript route handlers** across 18 functional groups:

1. **System / Health (1):** `/api/health`
2. **Authentication & Profile (4):** `/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`
3. **Admin & Moderation (6):** `/api/admin/audit`, `/api/admin/queue`, `/api/admin/users`, `/api/admin/listings/[id]`, `/api/admin/verify/[id]`, `/api/admin/sms`
4. **AI / Document Extraction & Signing (4):** `/api/ai/check`, `/api/ai/extract`, `/api/ai/flags/[id]`, `/api/documents/sign`
5. **Marketplace (6):** `/api/listings`, `/api/listings/[id]`, `/api/compare`, `/api/inquiries`, `/api/reservations`, `/api/reservations/[id]`
6. **Vehicles, Passport, Predictive Health & Legacy Inspections (5):** `/api/vehicles`, `/api/vehicles/public-passport`, `/api/health/dashboard`, `/api/health/ocr-odometer`, `/api/inspections`
7. **Digital 150-Point Inspections (5):** `/api/digital-inspections/template`, `/api/digital-inspections`, `/api/digital-inspections/[id]`, `/api/digital-inspections/reports`, `/api/digital-inspections/export-pdf`
8. **Garages, Locator, Legacy Bookings & Quotations (5):** `/api/garages`, `/api/garages/locator`, `/api/bookings`, `/api/bookings/[id]`, `/api/quotations`
9. **Appointments & Workshop Management (6):** `/api/appointments/slots`, `/api/appointments`, `/api/appointments/[id]`, `/api/workshop/orders`, `/api/workshop/orders/[id]`, `/api/workshop/invoices`
10. **B2B Wholesale Parts & Trade Credit (6):** `/api/b2b/catalog`, `/api/b2b/orders`, `/api/b2b/orders/[id]`, `/api/b2b/credit`, `/api/b2b/credit/repay`, `/api/b2b/credit/overdue-check`
11. **Used Parts, SOS, Subscriptions & Service Warranty Complaints (4):** `/api/parts`, `/api/sos`, `/api/subscriptions`, `/api/complaints`
12. **Payments — PayStation (7):** `/api/payments`, `/api/payments/initiate`, `/api/payments/simulate`, `/api/payments/verify`, `/api/payments/webhook`, `/api/payments/receipt`, `/api/payments/refund`
13. **Notifications Engine (4):** `/api/notifications`, `/api/notifications/preferences`, `/api/notifications/retry`, `/api/notifications/templates`
14. **Financing & Insurance Matcher (5):** `/api/matcher/evaluate`, `/api/matcher/financing-products`, `/api/matcher/insurance-policies`, `/api/matcher/profile`, `/api/matcher/history`
15. **Insurance Quotes, Policies & Claims (6):** `/api/insurance/compare`, `/api/insurance/quote`, `/api/insurance/quotes`, `/api/insurance/policies`, `/api/insurance/claims`, `/api/claims`
16. **Finance Calculator, Applications & Providers (6):** `/api/finance/calculate`, `/api/applications`, `/api/applications/[id]/status`, `/api/providers`, `/api/provider/queue`, `/api/provider/applications/[id]`
17. **Garage Business Financing (3):** `/api/garage-financing/evidence`, `/api/garage-financing`, `/api/garage-financing/[id]`
18. **Vehicle-Backed Loans (2):** `/api/vehicle-loans`, `/api/vehicle-loans/[id]`

See [API_MIGRATION_MAP.md](file:///C:/Users/victus/Documents/471_moto/CSE-471-Fall-2026-MotoSheba/docs/API_MIGRATION_MAP.md) for the complete endpoint-by-endpoint mapping.

---

## 3. Existing MongoDB Collection Inventory & Relationships

51 collections in database `motosheba` with 80 indexes defined in `lib/db.js`. See [DATABASE_SCHEMA.md](file:///C:/Users/victus/Documents/471_moto/CSE-471-Fall-2026-MotoSheba/docs/DATABASE_SCHEMA.md) for the complete schema, indexes, relationships, and module ownership table.

---

## 4. Existing Authentication & Authorization Implementation

- **JWT Signing**: `HS256`, secret from `JWT_SECRET` (fallback `AUTH_SECRET` or dev default `'motosheba_dev_jwt_secret_2026'`), 7-day expiration (`604800` seconds).
- **JWT Claims**: `{ sub: str(user._id), email, name, role, iat, exp }`.
- **Password Hashing**: `bcryptjs` with 10 salt rounds (`$2a$10$` / `$2b$10$`). Python's `bcrypt` library verifies both `$2a$` and `$2b$` natively.
- **Session Transport**:
  - Primary: HttpOnly cookie `ms_token` (`Path=/; SameSite=Lax; Max-Age=604800`, plus `Secure` in production).
  - Fallback: `Authorization: Bearer <token>` header.
- **Roles (`VALID_ROLES`)**: `buyer`, `seller`, `dealer`, `garage`, `mechanic`, `provider`, `admin`.
- **Account Status**: `active` vs `suspended` (`requireAuth` fetches live user from `users` collection and rejects `suspended` accounts with `403`).
- **Garage Access Control**: `assertGarageAccess(db, user, garageId)` grants access to `admin`, garage `ownerId`, or active `mechanics` linked to `garageId`.

---

## 5. External Integration Inventory

| Integration | Existing File | Target File | Auth / Env Vars | Local Fallback |
|---|---|---|---|---|
| **Resend (replaces SMTP)** | `lib/notifications/emailAdapter.js` (raw TCP SMTP) | `backend/app/integrations/resend.py` | `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | Local simulation mode (`status: 'simulated'`) |
| **BulkBDSMS** | `lib/smsHelper.js` | `backend/app/integrations/bulksmsbd.py` | `BULKBDSMS_API_KEY`, `BULKBDSMS_SENDER_ID` (also notes legacy `BULKSMSBD_*` typo in old `.env.example`) | Local simulation mode (`simulated: true`) |
| **PayStation** | `lib/paystation.js` | `backend/app/integrations/paystation.py` | `PAYSTATION_ENV`, `PAYSTATION_BASE_URL`, `PAYSTATION_MERCHANT_ID`, `PAYSTATION_PASSWORD`, `PAYSTATION_PAY_WITH_CHARGE` | Local sandbox simulator (`/payment-sandbox`) |
| **Google Calendar v3** | `lib/googleCalendar.js` | `backend/app/integrations/google_calendar.py` | `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET`, `GOOGLE_CALENDAR_REFRESH_TOKEN`, `GOOGLE_CALENDAR_ID` | `mock_sandbox_adapter` (`gcal_mock_*`) |
| **Google Maps** | `lib/googleMaps.js` | `backend/app/integrations/google_maps.py` | `GOOGLE_MAPS_API_KEY` | Bangladesh gazetteer (13 cities/areas) + OpenStreetMap/Leaflet |
| **Google Cloud Vision** | `api/health/ocr-odometer.js` | `backend/app/integrations/google_vision.py` | `GOOGLE_VISION_API_KEY` (optional) | Deterministic odometer OCR simulator |
| **Finance/Insurance Providers** | `lib/providerAdapter.js` | `backend/app/integrations/provider_adapter.py` | None (simulated underwriter) | `SimulatedProviderAdapter` (`isSimulated: true`) |

---

## 6. Frontend-to-Backend Dependency Mapping

- **Centralized Client**: `public/js/api.js` exposes `window.msApi` (`get`, `post`, `patch`, `del`) with `credentials: 'same-origin'` and `Content-Type: application/json`.
- **Error Contract**: `public/js/api.js` reads `data.error` on non-2xx responses (`throw new Error(data.error || \`Request failed (${res.status})\`)`). **FastAPI MUST return `{"error": "...", "detail": "..."}` on all error responses** to preserve 100% compatibility with all 51 Astro pages.
- **Auth Store**: `Alpine.store('auth')` calls `GET /api/auth/me` on `alpine:init` and `POST /api/auth/logout` on sign-out.
- **PDF Download**: `listing.astro`, `digital-inspection.astro`, and `vehicle-passport.astro` link directly via `href` to `/api/digital-inspections/export-pdf?inspectionId=...` or `?reportId=...`.

---

## 7. Existing Feature Status & Known Incomplete/Simulated Components

| Feature | Status in Legacy Backend | Notes |
|---|---|---|
| Marketplace, Listings, Compare, Inquiries, Reservations | Complete | Full MongoDB CRUD + duplicate chassis AI flag |
| Vehicle Digital Passport & Public Passport | Complete | Strict PII redaction on public passport |
| 150-Point Digital Inspection + PDF Export | Complete | 12 categories, 150 items, multi-page PDF |
| Predictive Car Health + Odometer OCR | Complete | Dhaka traffic factor (0.82), Google Vision + local fallback |
| Garage Locator + Service Appointments + Google Calendar | Complete | Bay/mechanic conflict check, auto RepairOrder creation |
| Workshop Portal + Job Cards + Invoices | Complete | 9 stages, customer `internalNotes` stripping, idempotent invoices |
| B2B Wholesale Parts + Trade Credit Scoring | Complete | Atomic stock decrement, 0-100 credit scoring, overdue freeze |
| Garage Business Financing | Complete | Verified platform evidence + pending_verification attachments |
| Vehicle-Backed Loan Origination | Complete | Strict separation of applicant vs verified ownership/valuation |
| Insurance Quotes, Policies & FNOL Claims | Complete | 7-stage claim lifecycle, 30-day renewal scan |
| Financing & Insurance Matcher | Complete | Reducing-balance EMI, DTI/income/vehicle scoring, NCB/VAT premium |
| PayStation Payments + Refunds + Receipts + Webhook | Complete | Server-side verification, duplicate guard, cross-module settlement |
| Centralized Notification Engine | Complete (SMTP → Resend) | 13 templates, deduplication, preferences, retry |
| Provider Underwriting Queue (`lib/providerAdapter.js`) | Simulated by design | Preserved as `SimulatedProviderAdapter` (`isSimulated: true`) |
| Document Signing (`/api/documents/sign`) | Metadata + TTL storage | Preserved as-is (signed URL metadata + TTL expiry in `documents`) |

---

## 8. Identified Technical Risks & Mitigations

1. **Error Payload Format Mismatch**: FastAPI defaults to `{"detail": "..."}`, whereas `public/js/api.js` expects `{"error": "..."}`. **Mitigation**: Global exception handlers in `backend/app/core/exceptions.py` emit both `"error"` and `"detail"`.
2. **MongoDB ObjectId & Datetime Serialization**: PyMongo returns `ObjectId` and naive UTC `datetime` objects. **Mitigation**: Centralized serializer converting `ObjectId` → string and `datetime` → ISO-8601 UTC (`...Z`), matching Node.js `JSON.stringify` output.
3. **Environment Variable Naming**: Old `.env.example` had `BULKSMSBD_API_KEY`/`BULKSMSBD_SENDER_ID`, whereas the migration spec mandates `BULKBDSMS_API_KEY`/`BULKBDSMS_SENDER_ID` and `RESEND_API_KEY`/`RESEND_FROM_EMAIL`. **Mitigation**: `config.py` and updated `.env.example` use the exact spec names (`BULKBDSMS_*`, `RESEND_*`).
4. **Concurrent Appointment Booking**: Two simultaneous requests for the same bay/mechanic slot must not double-book. **Mitigation**: Unique/conditional slot reservation check + MongoDB partial unique index on active appointments `(garageId, date, startTime, bayId)` where status is active, plus conflict check on mechanic.
5. **JWT Cross-Compatibility**: Tokens signed by Node.js `jsonwebtoken` must verify in Python `PyJWT` and vice-versa. **Mitigation**: Exact HS256 algorithm, `sub`/`email`/`name`/`role` claims, and same `JWT_SECRET`.
6. **Bcrypt Compatibility**: Existing hashes in MongoDB Atlas were generated by `bcryptjs` (`$2a$10$...`). **Mitigation**: Use Python `bcrypt` library directly (supports `$2a$` and `$2b$` natively without passlib deprecations on Python 3.13).

---

## 9. Migration Order & Dependencies

1. **Phase 1**: Audit & Documentation (`MIGRATION_AUDIT.md`, `API_MIGRATION_MAP.md`, `DATABASE_SCHEMA.md`, `MIGRATION_STATUS.md`).
2. **Phase 2**: FastAPI Foundation (`config.py`, `database.py`, `exceptions.py`, `logging.py`, `serializers.py`, `/health`, `/api/health`).
3. **Phase 3**: Authentication & RBAC (`security.py`, `dependencies.py`, `modules/auth/`, `modules/users/`).
4. **Phase 4**: External Integrations (`resend.py`, `bulksmsbd.py`, `paystation.py`, `google_calendar.py`, `google_maps.py`, `google_vision.py`, `provider_adapter.py`) + Notification Engine (`modules/notifications/`).
5. **Phase 5**: Core Business Modules (`vehicles`, `marketplace`, `garages`, `appointments`, `workshop`, `inspections`, `documents`).
6. **Phase 6**: Financial, Insurance, B2B, AI & Admin Modules (`payments`, `finance`, `insurance`, `ai`, `admin`, B2B/community).
7. **Phase 7**: Astro Proxy, `.env.example`, Docker, `DEPLOYMENT.md`, `README.md`.
8. **Phase 8**: Automated Pytest Suite + End-to-End Validation against live FastAPI & Astro build.
