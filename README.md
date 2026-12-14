# MotoSheba — Smart Automotive Commerce, Care & Trust Platform

**MotoSheba** is a full-stack Bangladesh-focused automotive ecosystem uniting a verified vehicle marketplace, deterministic financing and motor insurance tools, certified garage operations with Driver-Proof 4-digit SMS quotation approvals, a Vehicle Digital Passport with PII-stripped public sharing, a Predictive Car Health & OCR Odometer engine, One-Tap SOS roadside dispatch with live geolocation tracking, a community Used Parts bidding marketplace, PayStation Bangladesh Sandbox payments, and human-reviewed AI document checks.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend Framework** | [Astro](https://astro.build/) (Static SSG — 44 pages + dynamic `/sitemap.xml`) |
| **UI System & Interactivity** | Minimalist [Ein UI](https://ui.eindev.ir/) frosted-glass styling (`src/styles/ein-ui.css`), Tailwind CSS, Alpine.js |
| **Backend API** | 41 Node.js Vercel-style Serverless Functions (`/api/**`) + local Astro Vite API middleware (`astro.config.mjs`) |
| **Database** | MongoDB Atlas (official `mongodb` Node driver with cached connection pooling & 21 indexed collections in `lib/db.js`) |
| **Authentication & Security** | `bcryptjs` password hashing, `jsonwebtoken` (JWT in `HttpOnly` cookie `ms_token`), server-side 6-role RBAC (`lib/auth.js`), append-only `auditLogs` |
| **Payment Gateway** | **PayStation Bangladesh Sandbox** (`lib/paystation.js`) — `POST /initiate-payment` & server-to-server `POST /transaction-status` verification |
| **SMS & Alerts** | **BulkSMSBD** (`lib/smsHelper.js`) — BD phone normalization (`01XXXXXXXXX → 8801XXXXXXXXX`), Driver-Proof 4-digit codes, BRTA 15-day expiry alerts, SOS dispatches, & local simulation fallback |
| **AI / OCR & Maps / Calendar** | Google Cloud Vision OCR (`api/health/ocr-odometer.js` + local fallback), deterministic cross-document checks (`api/ai/*`), OpenStreetMap & Google Maps live routing, Google Calendar sync |

---

## 1. Graphical Feature Map

```mermaid
flowchart TD
    ROOT["MotoSheba Platform (Astro + Node /api + MongoDB Atlas)"]

    ROOT --> M1["1. Auth, Roles & Governance"]
    ROOT --> M2["2. Vehicle Marketplace & Dealer Hub"]
    ROOT --> M3["3. Finance & Motor Insurance (Simulated)"]
    ROOT --> M4["4. Garages & Driver-Proof Approvals"]
    ROOT --> M5["5. Vehicle Digital Passport & Inspections"]
    ROOT --> M6["6. Smart Car Health, OCR & Subscriptions"]
    ROOT --> M7["7. SOS Dispatch, Geolocation & Technician"]
    ROOT --> M8["8. Used Parts Bidding & PayStation Payments"]
    ROOT --> M9["9. AI Trust & Human Review Layer"]

    M1 --> M1A["/login · /register · /profile"]
    M1 --> M1B["/admin-verify · /admin-moderation"]
    M1 --> M1C["/admin-users · /admin-operations · /admin-audit"]

    M2 --> M2A["/listings · /listing · /compare (up to 3)"]
    M2 --> M2B["/my-listings · /inquiries · /reservations"]
    M2 --> M2C["/storefront · /inventory · /leads · /staff"]

    M3 --> M3A["/loan-calculator (Deterministic EMI)"]
    M3 --> M3B["/lenders · /finance-apply · /my-applications"]
    M3 --> M3C["/insurance-quote · /policies · /claim-prep · /renewals"]
    M3 --> M3D["/provider-queue · /provider-application (Simulated)"]

    M4 --> M4A["/garages · /garage · /booking"]
    M4 --> M4B["/garage-dashboard (4-Digit SMS Quote + Job Cards)"]

    M5 --> M5A["/vehicle-passport (Owner Mode + BRTA Expiries)"]
    M5 --> M5B["/vehicle-passport?public=ID (PII-Stripped Share)"]
    M5 --> M5C["/inspection-report (0-100 Score + Checklist)"]

    M6 --> M6A["/health-dashboard (Dhaka 0.82x Predictive Score)"]
    M6 --> M6B["OCR Odometer Scanner + PDF Logbook + Calendar Sync"]
    M6 --> M6C["Smart OEM Product Recommender"]
    M6 --> M6D["/subscriptions (Monthly vs On-Demand Car Wash)"]

    M7 --> M7A["/sos-dispatch (One-Tap GPS + Live Map & ETA)"]
    M7 --> M7B["/technician (Accept Jobs, Push ETA, Log Hours)"]

    M8 --> M8A["/used-parts (Community BDT Bidding)"]
    M8 --> M8B["/payments · /payment-sandbox · /payment-callback"]

    M9 --> M9A["/ai-review (Document Extract + Mismatch Check)"]
    M9 --> M9B["Chassis Duplicate Detection + Precision Metrics"]
```

---

## 2. How Every Feature Connects Together

Rather than isolated pages, every module in MotoSheba reads from and writes to shared MongoDB Atlas records, creating a closed-loop trust and commerce architecture:

```mermaid
flowchart LR
    %% Core Entities
    USER["Users & Profiles<br/>(6 Roles + RBAC)"]
    LIST["Listings<br/>(/listings · /listing)"]
    VEH["Vehicles & BRTA Expiries<br/>(/vehicle-passport)"]
    BOOK["Garage Bookings & Quotes<br/>(/booking · /garage-dashboard)"]
    HEALTH["Predictive Health & OCR<br/>(/health-dashboard)"]
    FIN["Finance & Insurance<br/>(/loan-calculator · /insurance-quote)"]
    SOS["SOS & Technician<br/>(/sos-dispatch · /technician)"]
    PARTS["Used Parts & Subscriptions<br/>(/used-parts · /subscriptions)"]
    PAY["PayStation Sandbox<br/>(/payments · /payment-callback)"]
    SMS["BulkSMSBD Alerts<br/>(lib/smsHelper.js)"]
    AI["AI Trust Layer<br/>(/ai-review · aiFlags)"]
    ADMIN["Admin & Audit Log<br/>(/admin-* · auditLogs)"]

    %% Marketplace <-> Passport & Finance
    LIST -->|"Matching chassisNo links<br/>Public Read-Only Passport"| VEH
    LIST -->|"Pre-fills vehicle price & year"| FIN
    LIST -->|"Pre-fills pre-purchase inspection"| BOOK
    LIST -->|"Duplicate chassis check raises<br/>For Human Review flag"| AI
    LIST -->|"Reservation ৳10,000 Deposit"| PAY

    %% Passport <-> Inspections, Garages, Health & BRTA Alerts
    BOOK -->|"4-Digit bcrypt code SMS"| SMS
    BOOK -->|"Completed Job Card appends<br/>Verified serviceRecords"| VEH
    ADMIN -->|"0-100 Inspection Report"| VEH
    ADMIN -->|"15-Day BRTA Expiry Scanner"| SMS
    VEH -->|"Reads mileage & serviceRecords<br/>for PDF Logbook & Health Score"| HEALTH

    %% Health <-> OCR, Calendar, Recommender & SOS
    HEALTH -->|"OCR Scanner updates vehicle mileageKm"| VEH
    HEALTH -->|"Overdue tasks link to<br/>Google Calendar & Booking"| BOOK
    HEALTH -->|"Smart Consumable Recommender"| PAY
    HEALTH -->|"Quick Emergency Trigger"| SOS

    %% SOS <-> Technician & SMS
    SOS -->|"GPS Dispatch SMS Alert"| SMS
    SOS <-->|"Live ETA, Coords & Labor Hours"| BOOK

    %% Payments <-> Everything
    PARTS -->|"Winning Bid Checkout &<br/>Subscription Billing"| PAY
    FIN -->|"Insurance Premium Checkout"| PAY
    BOOK -->|"Service Fee Checkout"| PAY
    PAY -->|"Server-side /transaction-status<br/>updates Reservation, Booking & Policy"| ADMIN

    %% Governance & Audit
    USER --> ADMIN
    FIN -->|"Consent-gated documents (TTL)<br/>& Cross-document checks"| AI
    AI -->|"Precision & False-Positive<br/>Metrics on Admin Queue"| ADMIN
```

### Key Cross-Module Sequence: Garage Driver-Proof Approval → Verified Passport → Health Score

```mermaid
sequenceDiagram
    actor Owner as Vehicle Owner (Buyer)
    participant App as MotoSheba API (/api)
    participant Garage as Certified Garage
    participant SMS as BulkSMSBD (lib/smsHelper.js)
    participant DB as MongoDB Atlas

    Owner->>App: POST /api/bookings (links registered vehicleId)
    App->>DB: Insert booking (status: scheduled)
    Garage->>App: POST /api/quotations (itemized BDT amount + notes)
    App->>DB: Store bcrypt hash of 4-digit code (status: quoted)
    App->>SMS: Send 4-digit approval code to Owner's verified phone
    Note over Garage,App: Driver-Proof Gate: PATCH /api/bookings/:id -> in_progress<br/>is BLOCKED (HTTP 409) until approvedByCustomer === true
    Owner->>Garage: Shares 4-digit code (or clicks Approve in Dashboard)
    Garage->>App: PATCH /api/quotations (action: verify_code)
    App->>DB: bcrypt.compare() passes -> approvedByCustomer = true
    Garage->>App: PATCH /api/bookings/:id (status: completed + jobCard)
    App->>DB: Auto-insert immutable Verified record into serviceRecords
    Owner->>App: GET /api/health/dashboard & /vehicle-passport?public=ID
    App-->>Owner: Updated Health Score, Printable PDF Logbook & Public Passport
```

### Feature Connection Matrix

| Source Feature | Connected Feature(s) | How They Connect |
| :--- | :--- | :--- |
| **Vehicle Listing (`/listing`)** | **Digital Passport**, **Loan Calculator**, **Insurance Quote**, **Garage Booking**, **Reservations** | `GET /api/listings/:id` checks `vehicles` by `chassisNo` (`publicPassportEnabled: true`) to surface **"View Verified Digital Passport"**. Action buttons pre-fill vehicle price/year/title into `/loan-calculator`, `/insurance-quote`, and `/booking`. |
| **Listing Creation (`/my-listings`)** | **AI Trust Layer (`/ai-review`)**, **Admin Moderation** | `POST /api/listings` hashes image + chassis and queries existing listings; duplicate chassis numbers automatically insert a `DUPLICATE_CHASSIS` prompt into `aiFlags` labeled `"For human review"`. |
| **Reservations (`/reservations`)** | **PayStation Sandbox (`/payments`)**, **Audit Logs** | **"Pay ৳10,000 Deposit"** sends `purpose=reservation_deposit&targetId=<id>` to `/payments`. Server-side `GET /api/payments/verify` appends `deposit_paid` to `reservations.timeline[]` and logs to `auditLogs`. |
| **Garage Booking (`/booking`)** | **Vehicle Passport**, **Driver-Proof Quotes**, **Garage Dashboard**, **PayStation** | Bookings optionally attach `vehicleId`. Quotes require 4-digit `bcryptjs` SMS code or owner approval before `in_progress`. Job Card completion auto-writes a `Verified` record to `serviceRecords`. |
| **Vehicle Digital Passport (`/vehicle-passport`)** | **Public Share (`?public=`)**, **Inspections**, **Admin BRTA Scanner**, **Health Dashboard** | `api/vehicles/public-passport.js` strips all owner PII and exposes only specs, BRTA dates, verified `serviceRecords`, and `vehicleInspections`. Admin's 15-day BRTA scanner queries `vehicles.brtaExpiries` and sends renewal SMS linking to `/insurance-quote`. |
| **Car Health Dashboard (`/health-dashboard`)** | **OCR Odometer**, **Manufacturer Specs**, **Google Calendar**, **Smart Recommender**, **PDF Logbook** | Reads `vehicles`, `maintenanceBaselines`, and `serviceRecords`. OCR updates `vehicles.mileageKm` and immediately recomputes health score & due dates. Tasks generate Google Calendar event links; recommended consumables route straight to PayStation checkout. |
| **SOS Dispatch (`/sos-dispatch`)** | **Technician Companion (`/technician`)**, **BulkSMSBD**, **Google Maps / OSM** | `POST /api/sos` captures browser GPS, creates an `sosDispatches` doc, sends SMS confirmation, and notifies `/technician`. Technician updates (`en_route`, `arrived`, `completed`, labor hours) live-update the customer's map & ETA. |
| **Finance & Insurance (`/finance-apply`, `/insurance-quote`)** | **Simulated Provider Console (`/provider-queue`)**, **Consent Documents (TTL)**, **PayStation** | Applications route through `lib/providerAdapter.js` to `/provider-queue` (`isSimulated: true`). Supporting documents require explicit consent and store a MongoDB TTL `expiresAt`. Insurance premiums can be paid via PayStation. |
| **Used Parts (`/used-parts`) & Subscriptions (`/subscriptions`)** | **PayStation Sandbox (`/payments`)**, **Audit Logs** | Accepted community bids and monthly/on-demand wash plans hand off directly to `/payments` for server-verified PayStation Sandbox checkout. |

---

## 3. Detailed Breakdown of Every Feature Added & How It Was Built

### A. Core Platform Foundation & Architecture
- **Cached MongoDB Atlas Layer (`lib/db.js`):** Maintains a singleton `MongoClient` (`maxPoolSize: 5`) cached on `global._msMongoClient` so serverless invocations stay within Atlas free-tier limits. Automatically creates unique, text, compound, and TTL indexes across all **21 collections** via `ensureIndexes()`.
- **RBAC Authentication & Audit Trail (`lib/auth.js`):**
  - Passwords hashed with `bcryptjs` (10 salt rounds).
  - Stateless JWT signed with `JWT_SECRET` and stored in an `HttpOnly; SameSite=Lax` cookie (`ms_token`).
  - `requireAuth(req, res, allowedRoles)` re-validates every API call server-side against MongoDB for all 6 roles (`buyer`, `seller`, `dealer`, `garage`, `provider`, `admin`).
  - `writeAuditLog()` writes an append-only record to `auditLogs` on auth events, verifications, moderations, status changes, document uploads, payments, and SMS dispatches.
- **Minimalist Ein UI Shell (`src/styles/ein-ui.css`, `src/layouts/AppLayout.astro`, `public/js/api.js`):**
  - Clean neutral slate palette with frosted-glass `.ein-card` panels, hairline borders, semantic status pills (`.ein-badge-ok`, `.ein-badge-warn`, `.ein-badge-err`, `.ein-badge-sim`), and tabular BDT currency numerals.
  - Shared `public/js/api.js` provides `window.msApi` (`get/post/patch/del`), `window.msFmt` (`bdt/date/datetime`), and a reactive Alpine `$store.auth` session store.
- **Local Serverless API Middleware (`astro.config.mjs`):** A Vite dev middleware maps `/api/**` (including nested dynamic `[id]` segments such as `/api/applications/[id]/status` and `/api/admin/verify/[id]`) directly to the Vercel serverless handlers in `api/` and automatically loads `.env`.

### B. Phase 1 — Marketplace, Dealer Storefront & Admin Governance
- **Marketplace (`/listings`, `/listing`, `/compare`, `/my-listings`, `/inquiries`, `/reservations`):**
  - Full search, condition/bodyType/price filtering, sorting, and pagination via `GET /api/listings`.
  - Side-by-side comparison of up to 3 vehicles (`GET /api/compare?ids=`).
  - Seller/dealer listing creation with SHA-256 image/chassis hashing and automatic duplicate chassis flagging (`POST /api/listings`).
  - Direct buyer–seller inquiry threads (`api/inquiries.js`) and reservations with an append-only step-by-step `timeline[]` (`api/reservations/`).
- **Dealer Storefront (`/storefront`, `/inventory`, `/leads`, `/staff`):** Dedicated dealer workspace summarizing active showroom stock, incoming inquiries, reservations, and showroom staff roles.
- **Admin Console (`/admin-verify`, `/admin-moderation`, `/admin-users`, `/admin-operations`, `/admin-audit`):**
  - Verification queue for seller/dealer/garage credentials (`PATCH /api/admin/verify/:id`).
  - Listing moderation (`PATCH /api/admin/listings/:id`), user role & suspension controls (`api/admin/users.js`), immutable audit log viewer (`api/admin/audit.js`), and live AI precision/false-positive metrics (`api/admin/queue.js`).

### C. Phase 2 — Deterministic Financing, Insurance & Simulated Provider Console
- **Server-Side Deterministic Math (`lib/validate.js`):**
  - **Loan EMI (`POST /api/finance/calculate`):** Computes `EMI = P × [r(1 + r)^n] / [(1 + r)^n - 1]`, processing fee, total interest, and upfront cash, returning the exact formula and explicit disclaimer assumptions (never AI-generated, never presented as a credit score or pre-approval).
  - **Insurance Quote (`POST /api/insurance/quote`):** Computes annual premium from vehicle value, age loading, engine CC loading, No-Claim Bonus (up to 25%), 15% VAT, and ৳500 stamp duty across simulated insurers.
- **Applications & Consent-Gated Documents (`/finance-apply`, `/my-applications`, `/claim-prep`, `/policies`, `/renewals`):**
  - `POST /api/documents/sign` enforces explicit checkbox consent, generates a short-lived signed reference with a MongoDB TTL `expiresAt` (auto-deleted after retention window), and writes an audit log entry.
  - `lib/providerAdapter.js` isolates simulated lender/insurer logic behind a clean adapter interface so real Phase 4 bank/insurer APIs can be swapped in without touching routes.
- **Simulated Provider Console (`/provider-queue`, `/provider-application`):** Visibly labeled **Simulated Environment** where `provider` or `admin` reviews finance, insurance, garage-finance, and claim applications (`PATCH /api/provider/applications/:id`), appending every transition to `statusHistory[]`.

### D. Phase 3 — AI Trust Layer (`/ai-review`)
- **Member C vehicle document OCR:** Scan a JPEG, PNG, or PDF (3 MB max, up to 5 PDF pages) for a Blue Book, tax token, or fitness certificate. Tesseract.js reads Bangla and English in the browser, and PDF.js renders scanned PDF pages. MotoSheba receives the recognized text with user consent and saves extracted fields, evidence snippets, and review flags in the existing queue. No cloud credentials are required for document scanning.
- **Document Field Extraction (`POST /api/ai/extract`):** Extracts applicant name, chassis/VIN, NID, and monetary amount from document text and stores structured findings in `aiFlags`.
- **Cross-Document & Duplicate Checks (`POST /api/ai/check`):** Detects name mismatches, chassis mismatches, >৳50,000 amount variances, and duplicate chassis listings.
- **Strict Human-Review Boundary:** Every flag is visibly labeled **"For human review"** with an explicit disclaimer. Admins confirm or dismiss flags (`PATCH /api/ai/flags/:id`) to track extraction precision and false-positive rates in the Admin Console.

### E. PayStation Bangladesh Payment Gateway (Sandbox)
- **Server-Only Adapter (`lib/paystation.js`):**
  - Calls `POST https://sandbox.paystation.com.bd/initiate-payment` using server-side `PAYSTATION_MERCHANT_ID` and `PAYSTATION_PASSWORD` from `.env` (never exposed to frontend JS).
  - Enforces a sandbox safety guard preventing sandbox credentials from ever hitting the live PayStation URL.
  - Includes a local simulator fallback (`/payment-sandbox`, `POST /api/payments/simulate`) if credentials are omitted.
- **Server-to-Server Verification (`GET /api/payments/verify` + `/payment-callback`):** Queries `POST https://sandbox.paystation.com.bd/transaction-status` with `merchantId` in HTTP headers before marking any payment `paid` and automatically propagating paid status to linked reservations, garage bookings, or insurance policies.

### F. Vehicle Digital Passport, Inspections, Driver-Proof Approvals & BulkSMSBD
- **Vehicle Digital Passport (`/vehicle-passport`):** Owners register vehicles with BRTA Tax Token, Fitness, and Insurance expiry dates, log owner-reported maintenance (`provenanceStatus: 'owner_reported'`), and toggle public sharing.
- **PII-Stripped Public Passport (`GET /api/vehicles/public-passport?id=`):** Unauthenticated read-only endpoint that strictly strips owner name, phone, email, and address while exposing specs, BRTA compliance dates, verified garage `serviceRecords`, and official `vehicleInspections`.
- **Verified Inspection Reports (`/inspection-report`, `api/inspections.js`):** Standardized 0–100 condition reports with 6-category `Pass / Advisory / Fail` checklists linked to Vehicle Passports.
- **Driver-Proof 4-Digit Garage Quotations (`api/quotations.js`, `api/bookings/[id].js`, `/garage-dashboard`):**
  - Garage submits itemized quotation → server generates a 4-digit code, stores only its `bcryptjs` hash (`quotation.approvalCodeHash`), and dispatches an SMS via `lib/smsHelper.js`.
  - Moving a quoted booking to `in_progress` is **blocked (HTTP 409)** until the owner approves directly in the dashboard or provides the 4-digit code.
  - Completing a job card automatically appends an immutable **`Verified`** `serviceRecords` entry to the vehicle's Digital Passport.
- **Admin Operations (`/admin-operations`, `api/admin/sms.js`):** One-click **15-Day BRTA Expiry Alert Scanner** (with 7-day dedup cooldown) + manual BulkSMSBD SMS outreach.

### G. Healthy-Car Extensions — Predictive Health, OCR Odometer, Subscriptions, SOS & Used Parts
- **Dynamic Digital Garage & Predictive Maintenance Algorithm (`lib/predictive.js`, `api/health/dashboard.js`, `/health-dashboard`):**
  - Matches vehicle make/model to manufacturer oil grades, fluid capacities, and service intervals.
  - Applies a **Dhaka Severe Traffic factor (`0.82×`)** against the user's logged Maintenance Baseline to compute exact due km, estimated due dates, urgency status (`Good` / `Due Soon` / `Overdue`), and a real-time **Health Score (0–100)**.
  - Includes **Add to Google Calendar** links for every upcoming task, a **Smart Consumable Recommender** (OEM oils, filters, pads, fluids linked to PayStation checkout), and a print-optimized **Download PDF Service Logbook**.
- **OCR Odometer Scanner (`POST /api/health/ocr-odometer`):** Accepts dashboard photos (base64) and runs Google Cloud Vision `TEXT_DETECTION` when `GOOGLE_VISION_API_KEY` is configured (with a deterministic local fallback), updating `vehicles.mileageKm` and immediately recalculating predictive schedules.
- **Car Wash & Care Subscription Engine (`/subscriptions`, `api/subscriptions.js`):** Monthly recurring plans (`Monthly Essential Care`, `Monthly Executive Care + Fluids`) vs single `On-Demand Doorstep Wash`, pause/resume controls, and PayStation checkout.
- **SOS Quick Response, Live Geolocation & Technician Companion (`/sos-dispatch`, `/technician`, `api/sos.js`):**
  - One-tap emergency button captures browser GPS coordinates (`navigator.geolocation`), assigns the nearest verified rescue unit, fires an SMS confirmation via BulkSMSBD, and displays an embedded live map + Google Maps route + live ETA.
  - Field mechanics use `/technician` to mark `En Route` / `Arrived` / `Completed`, push live GPS/ETA updates, and log labor hours.
- **Used Parts Marketplace (`/used-parts`, `api/parts.js`):** Community bidding marketplace for verified second-hand car parts with BDT bid placement, seller bid acceptance, and PayStation settlement.

---

## 4. Project Structure

```text
MotoSheba/
├── astro.config.mjs              # Astro static config + dynamic /api/** dev middleware
├── vercel.json                   # Vercel Astro deployment & security headers
├── package.json                  # dev, build, preview, seed scripts
├── .env                          # Local secrets (gitignored: MongoDB, PayStation, BulkSMSBD)
├── lib/                          # 8 Shared Backend Modules
│   ├── db.js                     # Cached MongoClient + 21-collection index manager
│   ├── auth.js                   # bcryptjs, JWT HttpOnly cookies, 6-role RBAC, auditLogs
│   ├── validate.js               # Input validation + deterministic EMI & insurance math
│   ├── paystation.js             # PayStation Bangladesh Sandbox/Live adapter
│   ├── smsHelper.js              # BulkSMSBD wrapper + BD phone normalizer + local fallback
│   ├── predictive.js             # Manufacturer specs, Dhaka 0.82x predictive engine & recommender
│   ├── providerAdapter.js        # Phase 4 simulated provider adapter interface
│   └── seed.js                   # Idempotent MongoDB seeder (6 roles, cars, passports, parts)
├── api/                          # 41 Vercel Serverless Functions
│   ├── health.js                 # GET /api/health
│   ├── auth/                     # register, login, logout, me
│   ├── listings/                 # index (search/filter/create), [id] (detail + passport link)
│   ├── compare.js, inquiries.js, reservations/
│   ├── admin/                    # queue, verify/[id], listings/[id], users, audit, sms
│   ├── finance/calculate.js, providers.js, applications/, documents/sign.js
│   ├── insurance/                # quote, compare, + claims.js
│   ├── garages.js, bookings/, quotations.js
│   ├── provider/                 # queue, applications/[id] (simulated console)
│   ├── ai/                       # extract, check, flags/[id]
│   ├── payments/                 # index, initiate, verify, simulate (PayStation)
│   ├── vehicles/                 # index, public-passport (PII-stripped)
│   ├── inspections.js
│   ├── health/                   # dashboard, ocr-odometer
│   └── subscriptions.js, sos.js, parts.js
├── src/
│   ├── styles/ein-ui.css         # Minimalist Ein UI frosted-glass design tokens & components
│   ├── layouts/AppLayout.astro   # Shared navbar, role menu, footer & Alpine session shell
│   └── pages/                    # 44 Astro pages + sitemap.xml.js
└── public/
    ├── images/                   # Studio automotive photography (hero-showroom, car-sedan, car-suv)
    ├── js/api.js                 # Shared fetch wrapper, BDT formatters & Alpine auth store
    └── robots.txt
```

---

## 5. MongoDB Atlas Collections (21 Collections)

| Collection | Purpose | Key Indexes |
| :--- | :--- | :--- |
| `users` | Accounts, bcrypt hashes, roles (`buyer`, `seller`, `dealer`, `garage`, `provider`, `admin`) | `email` (unique) |
| `profiles` | Seller, dealer, garage & provider business credentials and verification status | `userId` (unique) |
| `listings` | Marketplace vehicle listings with chassis/image hash | Text index (`title`, `description`, `make`, `model`), compound (`make`, `model`, `price`), (`sellerId`, `status`) |
| `inquiries` | Buyer–seller Q&A threads | (`listingId`, `buyerId`) |
| `reservations` | Vehicle reservations with append-only `timeline[]` & deposit status | (`listingId`, `buyerId`) |
| `auditLogs` | Immutable trail of admin, auth, document, payment & SMS actions | `at` (desc) |
| `providers` | Simulated lenders & insurers (`isSimulated: true`) | `type` |
| `applications` | Finance, insurance, garage-finance & claim applications + `statusHistory[]` | (`applicantId`, `type`), (`providerId`, `status`) |
| `documents` | Consent-gated upload metadata with short-lived retention | TTL index on `expiresAt` (`expireAfterSeconds: 0`) |
| `garages` | Certified partner workshops & service packages | `city` |
| `bookings` | Garage appointments, Driver-Proof `quotation` (bcrypt 4-digit code) & `jobCard` | (`garageId`, `buyerId`) |
| `complaints` | Platform dispute tracking | (`raisedBy`, `status`) |
| `aiFlags` | Document extraction & cross-check flags (`reviewStatus`: `pending`/`confirmed`/`dismissed`) | (`documentId`, `reviewStatus`) |
| `payments` | PayStation Sandbox checkout sessions & verified transactions | `invoiceNumber` (unique), (`userId`, `createdAt`) |
| `vehicles` | Registered owner vehicles, BRTA expiries & public passport toggle | (`ownerId`, `createdAt`), `registrationNumber` (unique sparse) |
| `serviceRecords` | Append-only `verified` (garage) & `owner_reported` maintenance history | (`vehicleId`, `serviceDate`) |
| `vehicleInspections` | Official 0–100 condition reports & checklists | (`vehicleId`, `inspectionDate`) |
| `maintenanceBaselines` | Per-vehicle consumable baseline km, battery age & Dhaka traffic toggle | `vehicleId` (unique) |
| `subscriptions` | Monthly recurring & on-demand car wash subscriptions | (`userId`, `createdAt`) |
| `sosDispatches` | Emergency roadside GPS dispatches, live technician coords, ETA & labor hours | (`userId`, `status`) |
| `usedParts` | Community second-hand car parts listings & competitive BDT `bids[]` | (`status`, `createdAt`) |

---

## 6. Getting Started Locally

### Prerequisites
- Node.js 20+
- MongoDB Atlas cluster (whitelist your IP or `0.0.0.0/0` under **Network Access**)

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure `.env`
Create a `.env` file in the project root (already ignored by `.gitignore`):

```env
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority
MONGODB_DB=motosheba
JWT_SECRET=replace_with_a_long_random_secret
SITE_URL=https://www.motosheba.com
APP_URL=http://localhost:4321

# PayStation Bangladesh Sandbox (server-only)
PAYSTATION_ENV=sandbox
PAYSTATION_BASE_URL=https://sandbox.paystation.com.bd
PAYSTATION_MERCHANT_ID=104-1653730183
PAYSTATION_PASSWORD=gamecoderstorepass
PAYSTATION_PAY_WITH_CHARGE=0

# BulkSMSBD (optional — runs in safe local simulation mode if omitted)
BULKSMSBD_API_KEY=your_bulksmsbd_api_key
BULKSMSBD_SENDER_ID=your_sender_id

# Optional Google Cloud Vision OCR for the odometer scanner
GOOGLE_VISION_API_KEY=
```

### 3. Seed Demo Data & Indexes
```bash
npm run seed
```

### 4. Run Locally
```bash
npm run dev
```
Open **http://localhost:4321/**.

### 5. Production Build (Vercel)
```bash
npm run build
```
Deploy directly to Vercel (`framework: "astro"`, `outputDirectory: "dist"` in `vercel.json`) and set the environment variables from `.env` in the Vercel Project Settings.

---

## 7. Demo Testing Accounts & Sandbox Card

All 6 role accounts are seeded with password **`demo1234`** (also available as 1-click buttons on `/login`):

| Role | Email | Key Pages to Test |
| :--- | :--- | :--- |
| **Buyer** | `buyer@motosheba.com` | `/listings`, `/compare`, `/reservations`, `/health-dashboard`, `/vehicle-passport`, `/subscriptions`, `/sos-dispatch`, `/used-parts`, `/payments` |
| **Seller** | `seller@motosheba.com` | `/my-listings`, `/inquiries`, `/reservations`, `/used-parts` |
| **Dealer** | `dealer@motosheba.com` | `/storefront`, `/inventory`, `/leads`, `/staff`, `/my-listings` |
| **Garage** | `garage@motosheba.com` | `/garage-dashboard` (4-Digit SMS Quote & Verified Job Cards), `/technician` (SOS Dispatch), `/inspection-report` |
| **Provider (Sim)** | `provider@motosheba.com` | `/provider-queue`, `/provider-application` |
| **Admin** | `admin@motosheba.com` | `/admin-verify`, `/admin-moderation`, `/admin-users`, `/admin-operations` (BRTA Alerts & SMS), `/admin-audit`, `/ai-review` |

### PayStation Bangladesh Sandbox Test Card
When testing checkout on `/payments` (or deposits/subscriptions/insurance premiums):
- **Card Number:** `5123 4500 0000 0008`
- **Expiry:** `12/30`
- **CVV:** `123`

> **Security & Governance Boundaries:**
> - Secrets (`MONGODB_URI`, `JWT_SECRET`, `PAYSTATION_PASSWORD`, `BULKSMSBD_API_KEY`) are server-only and never exposed to client JS.
> - Loan EMI and insurance figures are computed deterministically on the server with explicit formulas and assumptions.
> - Simulated lenders and insurers are labeled as simulations across every UI view.
> - AI document extraction and cross-check flags are labeled **"For human review"** only and never presented as official credit scores, approvals, or verified ownership proofs.

---

## 8. Module 2 Implementation — Member A & Member B

### Feature A (Member A) — Rule-Based Financing & Insurance Matcher (`/matcher`)
- **Backend Service:** `lib/matcher-member-a.js` — Deterministic, server-side financing & insurance matching engine for the Bangladesh automotive market (BDT ৳).
- **Financing Matching Algorithm:**
  - Evaluates saved/supplied private financial profile (`monthlyIncome`, `employmentType`, `employmentYears`, `existingMonthlyObligations`, `availableDownPayment`, `preferredTenureMonths`, `creditCategory`) against existing marketplace listings (`listings`), registered vehicles (`vehicles`), or custom vehicle specs.
  - Transparent 100-point scoring breakdown: **Income eligibility (25)**, **Down payment eligibility (20)**, **Vehicle eligibility (20)**, **Debt affordability / DTI (20)**, **Tenure compatibility (15)**.
  - Classifies every product as **`Eligible`**, **`Potentially Eligible`**, or **`Not Eligible`** with explicit reasons, warnings, rejection explanations, and a mandatory non-approval disclaimer.
- **Insurance Matching Algorithm:**
  - Computes estimated annual premiums using configurable database rules (`baseRatePct`, age loading, engine CC tiers, commercial loading, No-Claim Bonus, 15% Bangladesh VAT, ৳500 stamp duty).
  - Supports side-by-side comparison of up to 3 policies in `/matcher`.
- **New Collections:** `financialProfiles`, `financingProducts`, `insurancePolicies`, `matchingResults` (seeded with 6 sample BD financing products and 6 sample BD insurance policies via `npm run seed`, clearly labeled `isSampleData: true`).
- **API Endpoints:**
  - `GET/POST /api/matcher/profile` — Private user financial profile (auth required, user-scoped).
  - `GET/POST/PATCH /api/matcher/financing-products` — Configurable financing products (`POST`/`PATCH` restricted to `provider`/`admin`).
  - `GET/POST/PATCH /api/matcher/insurance-policies` — Configurable insurance policies (`POST`/`PATCH` restricted to `provider`/`admin`).
  - `POST /api/matcher/evaluate` — Runs financing and/or insurance matching and saves snapshot to `matchingResults`.
  - `GET/DELETE /api/matcher/history` — User matching history (and admin review with `?all=true`).

### Feature B (Member B) — Standardized 150-Point Digital Inspection & History Exporter (`/digital-inspection`)
- **Backend Services:** `lib/inspection-member-b.js` (150-point checklist catalog, summary engine, vehicle history compiler, historical comparison) and `lib/inspection-pdf-member-b.js` (multi-page PDFKit exporter).
- **150-Point Standardized Checklist:** Exactly **150** configurable items across **12 categories** (Exterior Body & Paint, Interior & Cabin, Engine & Mechanical, Transmission & Drivetrain, Braking System, Suspension & Steering, Electrical & Electronics, Tires & Wheels, Safety Equipment, Documents & Registration, Chassis & Structural Condition, Cooling & Exhaust Systems).
- **Strict Integrity Rules:**
  - Every item initializes to `Not Inspected` (never artificially marked `Passed`).
  - Inspection completion percentage is reported separately from observed condition findings; the engine never auto-classifies a vehicle as safe or unsafe.
  - Submitted inspections (`status: 'submitted'`) are locked against edits (`HTTP 409`).
  - Integrated vehicle history pulls from `vehicles`, `serviceRecords`, `vehicleInspections`, `digitalInspections`, `bookings`, and `aiFlags`, explicitly displaying **"No recorded information available"** for missing sections.
- **Downloadable Multi-Page PDF Report:**
  - Page 1: Vehicle Overview, MotoSheba branding, Report ID, Verification Code, Inspector info, Completion vs. Condition summary.
  - Page 2: 12-Category Breakdown Table & Critical Findings.
  - Page 3+: All 150 checklist items with individual statuses and notes.
  - Final Section: Integrated Vehicle History, Data Sources, Generation Timestamp, Version, and Disclaimer.
- **New Collections:** `inspectionTemplates`, `digitalInspections`, `inspectionReports`.
- **API Endpoints:**
  - `GET /api/digital-inspections/template` — Active 150-point inspection template.
  - `GET/POST /api/digital-inspections` — List inspections (RBAC + public passport gated) and create draft (`garage`/`admin` only).
  - `GET/PATCH /api/digital-inspections/:id` — Fetch inspection + compiled vehicle history; save draft or submit/lock (`garage`/`admin` only).
  - `GET/POST /api/digital-inspections/reports` — List/compare (`?compareIds=id1,id2`) reports and generate versioned snapshots.
  - `GET /api/digital-inspections/export-pdf?inspectionId=...` — Generates and downloads the `application/pdf` condition report.

### Running Automated Tests
```bash
node --test test/matcher-member-a.test.js test/inspection-member-b.test.js test/vehicle-document-member-c.test.js
```

### AI / External API Usage Disclosure
- **Feature A (Matcher)** and **Feature B (150-Point Inspection & PDF Exporter)** use **100% deterministic, rule-based server-side logic** and `pdfkit` for PDF generation. No external AI APIs are used to calculate EMI, eligibility scores, insurance premiums, or inspection summaries. All sample lender and insurer products are clearly labeled as sample demonstration data.
