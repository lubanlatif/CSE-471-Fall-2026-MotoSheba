# MotoSheba — 8-Feature Ecosystem Implementation Report

## 1. Setup & Installation Instructions

1. **Install dependencies**:
   ```bash
   npm install
   ```
2. **Configure environment variables**:
   Copy `.env.example` to `.env` and populate `MONGODB_URI`, `JWT_SECRET`, and any optional live external API credentials (Google Calendar, Google Maps, PayStation, BulkBDSMS, SMTP).
3. **Seed demo accounts & ecosystem data**:
   ```bash
   npm run seed
   ```
4. **Run the development server**:
   ```bash
   npm run dev
   ```
   Open `http://localhost:4321/`.
5. **Run automated tests & production build**:
   ```bash
   node --test test/*.test.js
   npm run build
   ```

## 2. Test Accounts (Password for all roles: `demo1234`)

| Role | Email | Key Dashboards |
|---|---|---|
| **Customer (Buyer)** | `buyer@motosheba.com` | `/customer-dashboard`, `/garages`, `/booking`, `/vehicle-loans`, `/insurance-hub`, `/payments` |
| **Garage Manager** | `garage@motosheba.com` | `/workshop-portal`, `/garage-financing`, `/garage-dashboard` |
| **Mechanic** | `mechanic@motosheba.com` | `/workshop-portal` (job cards, labor, parts, internal notes) |
| **Financing / Insurance Partner** | `provider@motosheba.com` | `/garage-financing`, `/vehicle-loans`, `/insurance-hub`, `/provider-queue` |
| **Administrator** | `admin@motosheba.com` | `/admin-hub`, `/admin-verify`, `/admin-audit`, `/payments` (refunds) |
| **Dealer** | `dealer@motosheba.com` | `/my-listings`, `/storefront` |
| **Seller** | `seller@motosheba.com` | `/my-listings`, `/vehicle-passport` |

## 3. API Endpoint Reference

- **Geolocation & Workshop Locator**: `GET /api/garages/locator` (`lat`, `lng`, `q`, `city`, `service`, `radiusKm`, `verifiedOnly`)
- **Service Appointments & Google Calendar Sync**:
  - `GET /api/appointments/slots?garageId=...&date=YYYY-MM-DD`
  - `GET / POST /api/appointments`
  - `GET / PATCH /api/appointments/[id]` (`modify`, `cancel`, `resync`)
- **Garage Workshop Management Portal & Invoicing**:
  - `GET / POST /api/workshop/orders`
  - `GET / PATCH /api/workshop/orders/[id]` (`assign`, `update_status`, `update_job_card`, `add_labor`, `add_part`, `add_internal_note`, `add_recommendation`, `manager_review`)
  - `GET / POST /api/workshop/invoices`
- **Garage Business Financing**:
  - `GET /api/garage-financing/evidence`
  - `GET / POST /api/garage-financing`
  - `GET / PATCH /api/garage-financing/[id]` (`upload_document`, `verify_document`, `submit`, `review_status`)
- **Vehicle-Backed Loan Origination**:
  - `GET / POST /api/vehicle-loans`
  - `GET / PATCH /api/vehicle-loans/[id]` (`upload_document`, `submit`, `verify_ownership`, `review_status`)
- **Insurance Coverage & Claim Lifecycle**:
  - `GET / POST /api/insurance/policies` (catalog, user policies, renewal reminder scan)
  - `GET / POST / PATCH /api/insurance/quotes` (`add_quotation`, `accept_quotation`)
  - `GET / POST / PATCH /api/insurance/claims` (FNOL, `upload_document`, `update_status`)
- **Secure Payment Gateway (PayStation)**:
  - `GET /api/payments` (paginated)
  - `POST /api/payments/initiate` (with duplicate prevention & rate limiting)
  - `GET /api/payments/verify` (server-side verification + cross-module settlement)
  - `POST /api/payments/webhook` (server-to-server IPN verification)
  - `POST /api/payments/refund` (authorized refund workflow)
  - `GET /api/payments/receipt?invoice=...`
- **Centralized Notification Engine (BulkBDSMS + SMTP)**:
  - `GET / PATCH /api/notifications`
  - `GET / PATCH /api/notifications/preferences`
  - `GET / POST / PATCH /api/notifications/templates`
  - `POST /api/notifications/retry`

## 4. Feature Completion & External Adapter Transparency Report

| Feature | Business Logic & DB Persistence | Cross-Module Integration | External API Status |
|---|---|---|---|
| 1. Service Appointment Sync | Complete (`appointments`, `serviceBays`, `mechanics`, `calendarEvents`) | Locator -> Booking -> Auto RepairOrder + Notifications | **Google Calendar API v3** adapter implemented (`lib/googleCalendar.js`); uses clearly-labeled `mock_sandbox_adapter` until `GOOGLE_CALENDAR_*` env vars are provided. |
| 2. Garage Business Financing | Complete (`garageFinancingApplications`, `financingDocuments`) | Pulls verified platform revenue/orders from Workshop & Invoices + Notifications | Self-contained + server-side file validation (`pending_verification` enforced). |
| 3. Geolocation & Workshop Locator | Complete (`/api/garages/locator`, `/garages`) | Direct slot booking link to `/booking?garageId=...` | **Google Maps Platform** adapter (`lib/googleMaps.js`); falls back to OpenStreetMap/Leaflet interactive map + Bangladesh gazetteer until `GOOGLE_MAPS_API_KEY` is provided. |
| 4. Vehicle-Backed Loan Origination | Complete (`vehicleLoanApplications`, `vehicleOwnershipVerifications`) | Reuses `vehicles` records + Notifications + AuditLog | Self-contained with strict separation between applicant-submitted and independently verified ownership/valuation. |
| 5. Garage Workshop Portal | Complete (`repairOrders`, `vehicleJobCards`, `laborRecords`, `partsUsage`, `invoices`) | Auto-created from Appointments -> Notifications -> Invoices -> PayStation + Vehicle Passport | Self-contained; customer view strictly strips `internalNotes`. |
| 6. Automated Notification Engine | Complete (`notifications`, `notificationTemplates`, `notificationPreferences`) | Triggered by Appointments, Workshop, Financing, Loans, Insurance, Payments | **BulkBDSMS** (`lib/smsHelper.js`) + **SMTP** (`lib/notifications/emailAdapter.js`); runs in clearly-labeled simulation/sandbox mode until `BULKSMSBD_*` / `SMTP_*` env vars are set. |
| 7. Secure Payment Gateway | Complete (`payments`, receipts, refunds, webhook, duplicate guard) | Settles Workshop Invoices, Appointment Deposits, Spare Parts, Reservations + Notifications | **PayStation** (`lib/paystation.js`); runs in local sandbox simulator until `PAYSTATION_MERCHANT_ID` & `PAYSTATION_PASSWORD` are configured. |
| 8. Insurance Claim & Coverage Manager | Complete (`userInsurancePolicies`, `insuranceQuotes`, `insuranceClaims`) | Reuses `vehicles` + Renewal & Claim Status Notifications | Self-contained with FNOL reference numbers, 7-stage lifecycle, and audit logs. |
