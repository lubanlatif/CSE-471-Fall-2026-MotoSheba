# MotoSheba — Complete API Migration Map (85 Endpoints)

Every existing JavaScript handler under `api/` is mapped 1-to-1 to its FastAPI endpoint with identical URL paths, HTTP methods, authentication rules, and response contracts.

| Existing Endpoint | HTTP Method | FastAPI Endpoint | Module | Authentication | Migration Status |
|---|---|---|---|---|---|
| `/api/health` | `GET` | `/api/health` (also `/health`) | `main` | Public | Migrated |
| `/api/auth/register` | `POST` | `/api/auth/register` | `auth` | Public | Migrated |
| `/api/auth/login` | `POST` | `/api/auth/login` | `auth` | Public | Migrated |
| `/api/auth/logout` | `POST` | `/api/auth/logout` | `auth` | Public | Migrated |
| `/api/auth/me` | `GET`, `PATCH` | `/api/auth/me` | `auth` | Authenticated | Migrated |
| `/api/admin/audit` | `GET` | `/api/admin/audit` | `admin` | Role: `admin` | Migrated |
| `/api/admin/queue` | `GET` | `/api/admin/queue` | `admin` | Role: `admin` | Migrated |
| `/api/admin/users` | `GET`, `PATCH` | `/api/admin/users` | `admin` | Role: `admin` | Migrated |
| `/api/admin/listings/[id]` | `PATCH` | `/api/admin/listings/{id}` | `admin` | Role: `admin` | Migrated |
| `/api/admin/verify/[id]` | `PATCH` | `/api/admin/verify/{id}` | `admin` | Role: `admin` | Migrated |
| `/api/admin/sms` | `POST` | `/api/admin/sms` | `admin` | Role: `admin` | Migrated |
| `/api/ai/check` | `POST` | `/api/ai/check` | `ai` | Authenticated | Migrated |
| `/api/ai/extract` | `POST` | `/api/ai/extract` | `ai` | Authenticated | Migrated |
| `/api/ai/flags/[id]` | `GET`, `PATCH` | `/api/ai/flags/{id}` | `ai` | `GET`: Auth; `PATCH`: `admin` | Migrated |
| `/api/documents/sign` | `POST` | `/api/documents/sign` | `documents` | Authenticated | Migrated |
| `/api/listings` | `GET`, `POST` | `/api/listings` | `marketplace` | `GET`: Public (`mine=true`: `seller/dealer/admin`); `POST`: `seller/dealer/admin` | Migrated |
| `/api/listings/[id]` | `GET`, `PATCH` | `/api/listings/{id}` | `marketplace` | `GET`: Public; `PATCH`: Owner/`admin` | Migrated |
| `/api/compare` | `GET` | `/api/compare` | `marketplace` | Public | Migrated |
| `/api/inquiries` | `GET`, `POST`, `PATCH` | `/api/inquiries` | `marketplace` | Roles: `buyer/seller/dealer/admin` | Migrated |
| `/api/reservations` | `GET`, `POST` | `/api/reservations` | `marketplace` | Roles: `buyer/seller/dealer/admin` | Migrated |
| `/api/reservations/[id]` | `PATCH` | `/api/reservations/{id}` | `marketplace` | Roles: `buyer/seller/dealer/admin` (participant/`admin`) | Migrated |
| `/api/parts` | `GET`, `POST`, `PATCH` | `/api/parts` | `marketplace` | `GET`: Public; `POST/PATCH`: Authenticated | Migrated |
| `/api/vehicles` | `GET`, `POST`, `PATCH` | `/api/vehicles` | `vehicles` | Authenticated (`all=true`: `admin/garage`) | Migrated |
| `/api/vehicles/public-passport` | `GET` | `/api/vehicles/public-passport` | `vehicles` | Public (if `publicPassportEnabled`) | Migrated |
| `/api/health/dashboard` | `GET`, `POST` | `/api/health/dashboard` | `vehicles` | Authenticated | Migrated |
| `/api/health/ocr-odometer` | `POST` | `/api/health/ocr-odometer` | `vehicles` | Authenticated (owner/`admin`) | Migrated |
| `/api/inspections` | `GET`, `POST` | `/api/inspections` | `inspections` | `GET`: Public; `POST`: `garage/admin` | Migrated |
| `/api/digital-inspections/template` | `GET` | `/api/digital-inspections/template` | `inspections` | Public | Migrated |
| `/api/digital-inspections` | `GET`, `POST` | `/api/digital-inspections` | `inspections` | `GET`: Public-if-passport or Auth; `POST`: `garage/admin` | Migrated |
| `/api/digital-inspections/[id]` | `GET`, `PATCH` | `/api/digital-inspections/{id}` | `inspections` | `GET`: Public-if-passport or Auth; `PATCH`: `garage/admin` | Migrated |
| `/api/digital-inspections/reports` | `GET`, `POST` | `/api/digital-inspections/reports` | `inspections` | `GET`: Public-if-passport or Auth; `POST`: Authenticated | Migrated |
| `/api/digital-inspections/export-pdf` | `GET` | `/api/digital-inspections/export-pdf` | `inspections` | Public-if-passport or Auth | Migrated |
| `/api/garages` | `GET`, `POST` | `/api/garages` | `garages` | `GET`: Public (`mine=true`: `garage/admin`); `POST`: `garage/admin` | Migrated |
| `/api/garages/locator` | `GET` | `/api/garages/locator` | `garages` | Public | Migrated |
| `/api/bookings` | `GET`, `POST` | `/api/bookings` | `garages` | Roles: `buyer/seller/garage/admin` | Migrated |
| `/api/bookings/[id]` | `PATCH` | `/api/bookings/{id}` | `garages` | Roles: `buyer/seller/garage/admin` | Migrated |
| `/api/quotations` | `POST`, `PATCH` | `/api/quotations` | `garages` | Roles: `buyer/seller/garage/admin` | Migrated |
| `/api/sos` | `GET`, `POST`, `PATCH` | `/api/sos` | `garages` | Authenticated | Migrated |
| `/api/subscriptions` | `GET`, `POST`, `PATCH` | `/api/subscriptions` | `garages` | `GET(plansOnly)`: Public; else Auth | Migrated |
| `/api/complaints` | `GET`, `POST`, `PATCH` | `/api/complaints` | `garages` | `GET`: Auth; `POST`: `buyer/seller/dealer/admin`; `PATCH`: `admin` | Migrated |
| `/api/appointments/slots` | `GET` | `/api/appointments/slots` | `appointments` | Public | Migrated |
| `/api/appointments` | `GET`, `POST` | `/api/appointments` | `appointments` | Authenticated | Migrated |
| `/api/appointments/[id]` | `GET`, `PATCH` | `/api/appointments/{id}` | `appointments` | Authenticated (owner or garage access) | Migrated |
| `/api/workshop/orders` | `GET`, `POST` | `/api/workshop/orders` | `workshop` | `GET`: Auth; `POST`: `garage/admin` | Migrated |
| `/api/workshop/orders/[id]` | `GET`, `PATCH` | `/api/workshop/orders/{id}` | `workshop` | `GET`: Auth; `PATCH`: `garage/mechanic/admin` | Migrated |
| `/api/workshop/invoices` | `GET`, `POST` | `/api/workshop/invoices` | `workshop` | `GET`: Auth; `POST`: `garage/admin` | Migrated |
| `/api/b2b/catalog` | `GET`, `POST`, `PATCH` | `/api/b2b/catalog` | `workshop` | `GET`: `garage/mechanic/admin`; `POST/PATCH`: `admin` | Migrated |
| `/api/b2b/orders` | `GET`, `POST` | `/api/b2b/orders` | `workshop` | Roles: `garage/mechanic/admin` | Migrated |
| `/api/b2b/orders/[id]` | `PATCH` | `/api/b2b/orders/{id}` | `workshop` | Roles: `garage/admin` | Migrated |
| `/api/b2b/credit` | `GET`, `POST` | `/api/b2b/credit` | `workshop` | Roles: `garage/mechanic/provider/admin` | Migrated |
| `/api/b2b/credit/repay` | `POST` | `/api/b2b/credit/repay` | `workshop` | Roles: `garage/admin` | Migrated |
| `/api/b2b/credit/overdue-check` | `POST` | `/api/b2b/credit/overdue-check` | `workshop` | Role: `admin` | Migrated |
| `/api/payments` | `GET` | `/api/payments` | `payments` | Authenticated | Migrated |
| `/api/payments/initiate` | `POST` | `/api/payments/initiate` | `payments` | Authenticated (rate-limited) | Migrated |
| `/api/payments/simulate` | `POST` | `/api/payments/simulate` | `payments` | Authenticated (sandbox only) | Migrated |
| `/api/payments/verify` | `GET` | `/api/payments/verify` | `payments` | Public (callback) | Migrated |
| `/api/payments/webhook` | `POST` | `/api/payments/webhook` | `payments` | Public (IPN, server-verified) | Migrated |
| `/api/payments/receipt` | `GET` | `/api/payments/receipt` | `payments` | Authenticated (owner/`admin`) | Migrated |
| `/api/payments/refund` | `POST` | `/api/payments/refund` | `payments` | Roles: `admin/garage` | Migrated |
| `/api/notifications` | `GET`, `PATCH` | `/api/notifications` | `notifications` | Authenticated | Migrated |
| `/api/notifications/preferences` | `GET`, `PATCH` | `/api/notifications/preferences` | `notifications` | Authenticated | Migrated |
| `/api/notifications/retry` | `POST` | `/api/notifications/retry` | `notifications` | Role: `admin` | Migrated |
| `/api/notifications/templates` | `GET`, `POST`, `PATCH` | `/api/notifications/templates` | `notifications` | Role: `admin` | Migrated |
| `/api/matcher/evaluate` | `POST` | `/api/matcher/evaluate` | `finance` | Public (optional Auth) | Migrated |
| `/api/matcher/financing-products` | `GET`, `POST`, `PATCH` | `/api/matcher/financing-products` | `finance` | `GET`: Public; `POST/PATCH`: `provider/admin` | Migrated |
| `/api/matcher/insurance-policies` | `GET`, `POST`, `PATCH` | `/api/matcher/insurance-policies` | `finance` | `GET`: Public; `POST/PATCH`: `provider/admin` | Migrated |
| `/api/matcher/profile` | `GET`, `POST`, `PUT`, `PATCH` | `/api/matcher/profile` | `finance` | Authenticated | Migrated |
| `/api/matcher/history` | `GET`, `DELETE` | `/api/matcher/history` | `finance` | Authenticated | Migrated |
| `/api/finance/calculate` | `POST` | `/api/finance/calculate` | `finance` | Public | Migrated |
| `/api/applications` | `GET`, `POST` | `/api/applications` | `finance` | Authenticated | Migrated |
| `/api/applications/[id]/status` | `PATCH` | `/api/applications/{id}/status` | `finance` | Roles: `provider/admin/buyer/seller/garage` | Migrated |
| `/api/providers` | `GET` | `/api/providers` | `finance` | Public | Migrated |
| `/api/provider/queue` | `GET` | `/api/provider/queue` | `finance` | Roles: `provider/admin` | Migrated |
| `/api/provider/applications/[id]` | `PATCH` | `/api/provider/applications/{id}` | `finance` | Roles: `provider/admin` | Migrated |
| `/api/garage-financing/evidence` | `GET` | `/api/garage-financing/evidence` | `finance` | Roles: `garage/provider/admin` | Migrated |
| `/api/garage-financing` | `GET`, `POST` | `/api/garage-financing` | `finance` | `GET`: `garage/provider/admin`; `POST`: `garage/admin` | Migrated |
| `/api/garage-financing/[id]` | `GET`, `PATCH` | `/api/garage-financing/{id}` | `finance` | Roles: `garage/provider/admin` | Migrated |
| `/api/vehicle-loans` | `GET`, `POST` | `/api/vehicle-loans` | `finance` | Authenticated | Migrated |
| `/api/vehicle-loans/[id]` | `GET`, `PATCH` | `/api/vehicle-loans/{id}` | `finance` | Authenticated | Migrated |
| `/api/insurance/compare` | `GET` | `/api/insurance/compare` | `insurance` | Public | Migrated |
| `/api/insurance/quote` | `POST` | `/api/insurance/quote` | `insurance` | Public | Migrated |
| `/api/insurance/quotes` | `GET`, `POST`, `PATCH` | `/api/insurance/quotes` | `insurance` | Authenticated | Migrated |
| `/api/insurance/policies` | `GET`, `POST` | `/api/insurance/policies` | `insurance` | `GET`: Public+Auth; `POST`: Authenticated | Migrated |
| `/api/insurance/claims` | `GET`, `POST`, `PATCH` | `/api/insurance/claims` | `insurance` | Authenticated | Migrated |
| `/api/claims` | `GET`, `POST` | `/api/claims` | `insurance` | Authenticated | Migrated |

**Total Accounted For:** 85 / 85 existing API handlers (100%).
