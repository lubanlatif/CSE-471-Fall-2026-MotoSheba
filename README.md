# MotoSheba — Astro + FastAPI + MongoDB Atlas + Resend

**MotoSheba** is an all-in-one automotive platform for Bangladesh covering vehicle buying/selling, certified workshop discovery & appointment booking, garage workshop management, vehicle & garage financing, motor insurance & claims, 150-point digital inspections, predictive car health, and PayStation payments.

## Architecture

```text
  Astro Static Frontend (Vercel / localhost:4321)
           |  /api/* (Vercel Rewrite / Vite Dev Proxy)
           v
  FastAPI Modular Backend (backend/app/main.py — localhost:8000)
           |
           +---> MongoDB Atlas (`motosheba` database, PyMongo AsyncMongoClient)
           +---> Resend Python SDK (Email Delivery)
           +---> BulkBDSMS (SMS Delivery)
           +---> PayStation (Payments, Verification & Refunds)
           +---> Google Calendar API v3 / Google Maps / Google Cloud Vision
```

---

## Quick Start (Local Development)

### 1. Configure Environment Variables
Copy `.env.example` to `.env` and set `MONGODB_URI` and `JWT_SECRET`. Configure optional credentials for **Resend** (`RESEND_API_KEY`, `RESEND_FROM_EMAIL`), **BulkBDSMS** (`BULKBDSMS_API_KEY`, `BULKBDSMS_SENDER_ID`), **PayStation**, **Google Calendar**, and **Google Maps** (blank optional credentials automatically use clearly labeled local simulation/sandbox adapters).

### 2. Start the FastAPI Backend (`http://localhost:8000`)
```bash
cd backend
python -m venv .venv
# Windows PowerShell:
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```
- Swagger API Docs: **http://localhost:8000/docs**
- Health Check: **http://localhost:8000/health** and **http://localhost:8000/api/health**

### 3. Start the Astro Frontend (`http://localhost:4321`)
```bash
cd frontend
npm install
npm run dev
```
Astro automatically proxies all `/api/*` requests to FastAPI (`FASTAPI_URL`, default `http://127.0.0.1:8000`).

### 4. Run Automated Tests & Build
```bash
# Backend pytest suite (from repo root)
$env:PYTHONPATH="backend"; backend\.venv\Scripts\pytest.exe backend\tests -v

# Frontend static production build
cd frontend
npm run build
```

### 5. Docker & Deployment
- Local stack: `docker compose up --build`
- Production deployment (Vercel + FastAPI + MongoDB Atlas + Resend): see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
- Migration documentation: [docs/MIGRATION_AUDIT.md](docs/MIGRATION_AUDIT.md), [docs/API_MIGRATION_MAP.md](docs/API_MIGRATION_MAP.md), [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md), [docs/MIGRATION_STATUS.md](docs/MIGRATION_STATUS.md).

---

## Demo Login Accounts

All demo accounts share the same password: **`demo1234`**

| User Type (Role) | Email | Password | Main Starting Page |
|---|---|---|---|
| **Guest (Not Signed In)** | — | — | `/` (Home), `/listings`, `/garages` |
| **Customer / Buyer** | `buyer@motosheba.com` | `demo1234` | `/customer-dashboard` |
| **Private Seller** | `seller@motosheba.com` | `demo1234` | `/my-listings` |
| **Dealer** | `dealer@motosheba.com` | `demo1234` | `/storefront` |
| **Garage Manager** | `garage@motosheba.com` | `demo1234` | `/workshop-portal` |
| **Mechanic** | `mechanic@motosheba.com` | `demo1234` | `/workshop-portal` |
| **Finance / Insurance Partner** | `provider@motosheba.com` | `demo1234` | `/provider-queue`, `/insurance-hub` |
| **Administrator** | `admin@motosheba.com` | `demo1234` | `/admin-hub`, `/admin-verify` |

> **Tip:** Go to `/login` and click any of the quick-fill role buttons (or type `mechanic@motosheba.com` / `demo1234` for the Mechanic account) to sign in immediately.

---

## Guide by User Type (Every Page, Button, API & Action)

---

### 1. Guest (Public Visitor — No Login Required)

Guests can browse cars, compare vehicles, locate workshops on the map, estimate loans/insurance, and view public vehicle passports.

| Page | Button / Control | Calls (Page or API) | What It Does |
|---|---|---|---|
| **Home** (`/`) | Search bar + **Search** | Navigates to `/listings?search=...` | Searches marketplace vehicles by make, model, or keyword. |
| **Home** (`/`) | Featured car card | `GET /api/listings?limit=6` -> `/listing?id=...` | Loads featured approved vehicles and opens a vehicle's detail page. |
| **Marketplace** (`/listings`) | Filter / Search / Pagination | `GET /api/listings?page=&search=&condition=&bodyType=&maxPrice=&sort=` | Filters approved vehicles by condition, body type, max price, and sort order. |
| **Marketplace** (`/listings`) | **Compare** checkboxes + **Compare Selected** | Navigates to `/compare?ids=...` | Selects up to 3 vehicles to compare side by side. |
| **Compare** (`/compare`) | Page load | `GET /api/compare?ids=...` | Displays a side-by-side specification and price comparison table. |
| **Vehicle Detail** (`/listing?id=...`) | Page load | `GET /api/listings/:id` | Shows vehicle specs, seller profile, linked Digital Passport, and 150-pt inspection summary. |
| **Vehicle Detail** (`/listing?id=...`) | **Download PDF Report** | `GET /api/digital-inspections/export-pdf?inspectionId=...` | Downloads a multi-page PDF of the vehicle's submitted 150-point inspection. |
| **Workshop Locator** (`/garages`) | **Use My Location** | Browser GPS + `GET /api/garages/locator?lat=&lng=` | Requests browser GPS permission and sorts workshops by distance (km). |
| **Workshop Locator** (`/garages`) | Area search / City / Service / Radius / **Certified only** + **Search** | `GET /api/garages/locator?q=&city=&service=&radiusKm=&verifiedOnly=` | Manual search fallback; plots Certified (green) vs. Unverified (amber) workshops on the interactive map with open slot counts. |
| **Workshop Locator** (`/garages`) | **Directions** | Opens Google Maps Directions URL | Opens driving directions from your location to the selected workshop. |
| **Workshop Locator** (`/garages`) | **Details** / **Book Available Slot** | Navigates to `/garage?id=...` or `/booking?garageId=...` | Views workshop service packages or goes straight to booking an open slot. |
| **Loan Calculator** (`/loan-calculator`) | **Calculate EMI** | `POST /api/finance/calculate` | Calculates monthly EMI, total interest, and processing fee using a fixed reducing-balance formula. |
| **Matcher** (`/matcher`) | **Evaluate Matches** | `POST /api/matcher/evaluate` | Scores and ranks matching financing products and insurance policies based on vehicle & income inputs. |
| **Lenders** (`/lenders`) | Page load / **Apply** | `GET /api/providers?type=lender` -> `/finance-apply` | Lists partner lenders and their loan products. |
| **Insurance Hub** (`/insurance-hub`) | **Policies & Renewals** tab | `GET /api/insurance/policies` | Displays available motor insurance plans with coverage details, deductibles, and exclusions. |
| **Public Passport** (`/vehicle-passport?public=ID`) | Page load | `GET /api/vehicles/public-passport?id=...` | Shows a vehicle's verified service history and inspections without exposing owner personal info. |
| **Sign In / Register** (`/login`, `/register`) | **Sign in** / **Create account** | `POST /api/auth/login`, `POST /api/auth/register` | Authenticates the user and sets a 7-day HttpOnly session cookie (`ms_token`). |

---

### 2. Customer / Buyer (`buyer@motosheba.com`)

Customers can buy/reserve cars, manage their personal vehicles, book workshop appointments, track live repairs, pay invoices, apply for vehicle-backed loans, buy insurance, submit claims, and dispatch roadside SOS.

#### A. Customer Dashboard (`/customer-dashboard`)
| Tab / Section | Button / Control | Calls (Page or API) | What It Does |
|---|---|---|---|
| **Repair Progress** | Page load | `GET /api/workshop/orders` | Displays your vehicle's live repair status across all 9 stages (`Pending` -> `Delivered`) and mechanic recommendations. Internal workshop notes are hidden. |
| **Appointments** | **Pay Deposit** | Navigates to `/payments?purpose=appointment_deposit&amount=&targetId=` | Opens PayStation checkout to pay the appointment reservation deposit. |
| **Appointments** | **Cancel** | `PATCH /api/appointments/:id` (`{ action: 'cancel' }`) | Cancels the appointment, removes the Google Calendar event, and sends a cancellation notification. |
| **Invoices** | **Pay via PayStation** | Navigates to `/payments?purpose=service_invoice&amount=&targetId=` | Opens PayStation checkout to settle a completed workshop service invoice. |
| **Notifications & Preferences** | Channel & category checkboxes + **Save Preferences** | `PATCH /api/notifications/preferences` | Turns BulkSMSBD SMS, SMTP Email, and In-App alerts on or off by category. |
| **Notifications & Preferences** | **Mark all read** | `PATCH /api/notifications` (`{ markAllRead: true }`) | Marks all in-app notifications as read. |

#### B. Booking a Workshop Appointment (`/booking`)
| Button / Control | Calls (Page or API) | What It Does |
|---|---|---|
| Select **Workshop** & **Appointment Date** | `GET /api/appointments/slots?garageId=&date=` | Checks live bay and mechanic availability for every hourly slot on that day. |
| Click an **Available Time Slot**, pick **Service Bay**, **Mechanic**, **Service Package**, & **Registered Vehicle** | `GET /api/vehicles` (loads your cars) | Pre-fills your vehicle details and locks in your chosen bay and mechanic. |
| **Confirm Appointment & Sync Calendar** | `POST /api/appointments` | Prevents double-booking, saves the appointment, syncs it with Google Calendar, **automatically creates a Repair Order** in the Workshop Portal, and dispatches SMS/Email/In-App confirmation. |
| **Pay Reservation Deposit via PayStation** | Navigates to `/payments?purpose=appointment_deposit&targetId=...` | Lets you pay the booking deposit right away. |

#### C. Vehicle Digital Passport & Car Health (`/vehicle-passport`, `/health-dashboard`)
| Page | Button / Control | Calls (Page or API) | What It Does |
|---|---|---|---|
| **Vehicle Passport** (`/vehicle-passport`) | **Register Vehicle** | `POST /api/vehicles` | Adds your vehicle (registration #, chassis #, make/model/year, mileage, BRTA expiry dates). |
| **Vehicle Passport** (`/vehicle-passport`) | **Public Passport Toggle** | `PATCH /api/vehicles` (`{ publicPassportEnabled }`) | Enables or disables the shareable public vehicle history link. |
| **Vehicle Passport** (`/vehicle-passport`) | **Add Owner Service Entry** | `PATCH /api/vehicles` (`{ addOwnerRecord }`) | Logs a self-reported service entry (tagged `owner_reported`, distinct from garage `verified` records). |
| **Car Health** (`/health-dashboard`) | **Scan Odometer Photo** | `POST /api/health/ocr-odometer` | Reads odometer mileage from a photo and updates your vehicle's health score & maintenance queue. |
| **Car Health** (`/health-dashboard`) | **Save Maintenance Baseline** | `POST /api/health/dashboard` | Saves last service dates/km to calculate upcoming maintenance due dates. |

#### D. Vehicle-Backed Loan Origination (`/vehicle-loans`)
| Button / Control | Calls (Page or API) | What It Does |
|---|---|---|
| Select **Registered Vehicle** | Populates from `GET /api/vehicles` | Reuses your saved vehicle registration, chassis #, make, model, and year. |
| Fill loan amount, **Encumbrance Checklist**, & attach BRTA/NID file + **Save Draft** or **Submit Request** | `POST /api/vehicle-loans` | Creates a vehicle-backed loan application (`Draft` or `Submitted`). Marks applicant info as `unverified` until independently verified by a lender/admin. |
| **Submit Draft** | `PATCH /api/vehicle-loans/:id` (`{ action: 'submit' }`) | Moves a saved draft to `Submitted` for verification. |
| **Lender Handoff & Verification** | `GET /api/vehicle-loans/:id` | Expands the application to show applicant-submitted vs. independently verified ownership/valuation and the Lender Handoff Summary. |

#### E. Insurance & Claims Hub (`/insurance-hub`)
| Tab | Button / Control | Calls (Page or API) | What It Does |
|---|---|---|---|
| **Policies & Renewals** | **Check Renewal Alerts** | `POST /api/insurance/policies` | Scans active policies renewing within 30 days and dispatches renewal reminders. |
| **Policies & Renewals** | **Request Quote for This Plan** | Switches to **Insurance Quotes** tab | Pre-selects that coverage type in the quote request form. |
| **Insurance Quotes** | **Submit Quote Request** | `POST /api/insurance/quotes` | Reuses your registered vehicle to create a quote request with an initial baseline offer. |
| **Insurance Quotes** | **Accept & Issue Policy** | `PATCH /api/insurance/quotes` (`{ action: 'accept_quotation' }`) | Accepts a partner quotation and issues an active policy (`POL-YYYY-XXXXXX`) with a renewal date. |
| **FNOL & Claims** | **Submit FNOL Claim** (with optional damage photo/GD copy) | `POST /api/insurance/claims` | Files a First Notice of Loss (FNOL), generates a claim reference (`CLM-YYYY-XXXXXX`), and notifies you via SMS/Email. |

#### F. Payments, Marketplace, SOS, Subscriptions & Used Parts
| Page | Button / Control | Calls (Page or API) | What It Does |
|---|---|---|---|
| **Payments** (`/payments`) | **Pay with PayStation** | `POST /api/payments/initiate` -> redirects to PayStation / `/payment-sandbox` | Initiates a PayStation payment (blocks duplicate payments for the same target). |
| **Payment Sandbox** (`/payment-sandbox`) | **Simulate Success / Fail / Cancel** | `POST /api/payments/simulate` -> `/payment-callback` | Simulates a PayStation checkout outcome in local sandbox mode; `/payment-callback` calls `GET /api/payments/verify` to verify server-side and settle the linked invoice/deposit/reservation. |
| **Payments** (`/payments`) | **Receipt** | `GET /api/payments/receipt?invoice=...` | Opens a printable official transaction receipt modal. |
| **Vehicle Detail** (`/listing?id=...`) | **Request Reservation** / **Send Inquiry** | `POST /api/reservations`, `POST /api/inquiries` | Reserves a car or messages the seller. |
| **Reservations** (`/reservations`) | **Pay ৳10,000 Deposit** / **Cancel** | `/payments?purpose=reservation_deposit&targetId=...`, `PATCH /api/reservations/:id` | Pays reservation deposit or updates reservation status. |
| **SOS Dispatch** (`/sos-dispatch`) | **Capture GPS** + **Dispatch SOS** | `POST /api/sos` | Sends your GPS coordinates and issue to nearby workshop technicians and sends SMS confirmation. |
| **Used Parts** (`/used-parts`) | **Place Bid** / **List Part** | `PATCH /api/parts` (`{ action: 'bid' }`), `POST /api/parts` | Places a bid on a used car part or lists your own part for bidding. |
| **Wash Subscriptions** (`/subscriptions`) | **Subscribe** / **Pause** / **Resume** | `POST /api/subscriptions`, `PATCH /api/subscriptions` | Enrolls in or pauses/resumes a monthly car wash plan. |
| **AI Document Review** (`/ai-review`) | **Scan Document (OCR)** + **Extract** / **Cross-Check** | Client Tesseract.js + `POST /api/ai/extract`, `POST /api/ai/check` | Scans BRTA Registration, Tax Token, or Fitness PDF/images in-browser (English + Bangla) and checks for mismatched dates or duplicate chassis numbers. |
| **Profile** (`/profile`) | **Save Profile** / **Submit for Verification** | `PATCH /api/auth/me` | Updates name, phone, business info, and requests admin verification. |

---

### 3. Private Seller (`seller@motosheba.com`) & Dealer (`dealer@motosheba.com`)

Sellers and dealers can do everything a Customer can, plus publish and manage vehicle listings, reply to buyer inquiries, and manage dealer storefronts.

| Page | Button / Control | Calls (Page or API) | What It Does |
|---|---|---|---|
| **My Listings** (`/my-listings`) | **Publish Listing** | `POST /api/listings` | Creates a new car listing (`pending_review` until admin approves) and runs a duplicate chassis check. |
| **My Listings** (`/my-listings`) | **Mark Sold** | `PATCH /api/listings/:id` (`{ status: 'sold' }`) | Marks the vehicle as sold. |
| **Dealer Storefront** (`/storefront`) | Page load | `GET /api/auth/me`, `GET /api/listings?mine=true`, `GET /api/inquiries`, `GET /api/reservations` | Displays dealer KPI counts (active listings, leads, reservations) and showroom profile. |
| **Inventory** (`/inventory`) | Page load | `GET /api/listings?mine=true` | Shows a table of all dealer vehicle inventory. |
| **Leads** (`/leads`) & **Inquiries** (`/inquiries`) | **Send Reply** | `PATCH /api/inquiries` (`{ id, reply }`) | Replies to buyer messages on your listings. |
| **Used Parts** (`/used-parts`) | **Accept Winning Bid** | `PATCH /api/parts` (`{ id, action: 'accept_bid' }`) | Accepts the highest community bid on your listed spare part. |

---

### 4. Garage Manager (`garage@motosheba.com`)

Garage Managers run the workshop portal, manage appointments & calendar sync, assign mechanics, generate invoices, conduct 150-point inspections, and apply for garage business financing.

#### A. Workshop Management Portal (`/workshop-portal`)
| Tab | Button / Control | Calls (Page or API) | What It Does |
|---|---|---|---|
| **Repair Orders** | Click an order card | `GET /api/workshop/orders/:id` | Loads the repair order, vehicle job card, labor hours, parts usage, internal notes, and recommendations. |
| **Repair Orders** | **Update Status & Notify** | `PATCH /api/workshop/orders/:id` (`{ action: 'update_status' }`) | Moves the repair order through the 9-stage lifecycle (`Pending` -> `Delivered`) and automatically sends an SMS/Email/In-App update to the customer. |
| **Repair Orders** | **Assign Tech** | `PATCH /api/workshop/orders/:id` (`{ action: 'assign' }`) | Assigns a mechanic to the repair order and job card. |
| **Repair Orders** | **Approve Completed Work** | `PATCH /api/workshop/orders/:id` (`{ action: 'manager_review' }`) | Records manager sign-off on completed repairs. |
| **Repair Orders** | **Generate Service Invoice** | `POST /api/workshop/invoices` | Totals all labor hours + spare parts + 5% VAT into an invoice (`INV-YYYY-XXXXXX`), makes it payable by the customer via PayStation, and appends a **Verified Service Record** to the vehicle's Digital Passport. |
| **Repair Orders** | **Save Job Card** / **Add Labor** / **Add Part** / **Add Internal Note** / **Add Recommendation** | `PATCH /api/workshop/orders/:id` | Updates diagnosis/work performed, logs billable labor & parts, saves staff-only internal notes (hidden from customers), and adds customer-facing recommendations. |
| **Calendar Schedule** | **Re-sync** | `PATCH /api/appointments/:id` (`{ action: 'resync' }`) | Retries or refreshes synchronization with the workshop's Google Calendar. |
| **Calendar Schedule** | **Cancel** | `PATCH /api/appointments/:id` (`{ action: 'cancel' }`) | Cancels the appointment, deletes the calendar event, and notifies the customer. |
| **Generated Invoices** | Page load | `GET /api/workshop/invoices` | Lists all issued workshop invoices and whether they are `unpaid` or `paid`. |

#### B. Garage Business Financing (`/garage-financing`)
| Button / Control | Calls (Page or API) | What It Does |
|---|---|---|
| Page load (Evidence Banner) | `GET /api/garage-financing/evidence` | Automatically pulls verified platform metrics (repair orders, paid invoices, total verified revenue) to back your loan application. |
| **Save Draft** / **Submit Application** (with Supplier Invoice upload) | `POST /api/garage-financing` | Applies for **Equipment Financing** or **Working Capital**. Uploaded invoices are strictly marked `pending_verification` until reviewed by an admin/partner. |
| **Inspect Docs & History** / **Submit Now** | `GET /api/garage-financing/:id`, `PATCH /api/garage-financing/:id` (`{ action: 'submit' }`) | Views document verification statuses, reviewer remarks, and submits drafts. |

#### C. 150-Point Digital Inspection, Legacy Bookings & SOS
| Page | Button / Control | Calls (Page or API) | What It Does |
|---|---|---|---|
| **150-Pt Inspection** (`/digital-inspection`) | **+ New 150-Point Inspection** -> **Save Draft** / **Submit Final** | `POST /api/digital-inspections`, `PATCH /api/digital-inspections/:id` | Conducts a standardized 150-point inspection across 12 categories and locks the submitted report. |
| **150-Pt Inspection** (`/digital-inspection`) | **Generate Versioned Report** / **Export PDF** | `POST /api/digital-inspections/reports`, `GET /api/digital-inspections/export-pdf` | Issues a timestamped report snapshot and downloads a multi-page PDF. |
| **Legacy Garage Dashboard** (`/garage-dashboard`) | **Submit Quote (4-Digit SMS)** / **Verify Owner Code** / **Start Work** / **Complete Job Card** | `POST /api/quotations`, `PATCH /api/quotations`, `PATCH /api/bookings/:id` | Legacy Driver-Proof booking flow requiring the vehicle owner's 4-digit SMS code before starting work. |
| **Technician SOS** (`/technician`) | **En Route** / **Arrived** / **Complete & Log Hours** | `PATCH /api/sos` | Updates live roadside SOS dispatch status and logs technician labor hours. |

---

### 5. Mechanic (`mechanic@motosheba.com`)

Mechanics have focused workshop access to update vehicle job cards, log labor and parts, record internal notes, and handle SOS dispatches (without manager-only controls like assigning techs or generating invoices).

| Page | Button / Control | Calls (Page or API) | What It Does |
|---|---|---|---|
| **Workshop Portal** (`/workshop-portal`) | **Update Status & Notify** | `PATCH /api/workshop/orders/:id` (`{ action: 'update_status' }`) | Moves assigned jobs through `Diagnosis`, `In Progress`, `Awaiting Parts`, `Quality Check`, `Completed` and notifies the customer. |
| **Workshop Portal** (`/workshop-portal`) | **Save Job Card** | `PATCH /api/workshop/orders/:id` (`{ action: 'update_job_card' }`) | Records OBD-II diagnosis, work performed, odometer reading, and Quality Check pass status. |
| **Workshop Portal** (`/workshop-portal`) | **Add** (Labor Hours) / **Add** (Spare Parts) | `PATCH /api/workshop/orders/:id` (`add_labor`, `add_part`) | Logs billable hours, hourly rates, and spare parts/consumables used. |
| **Workshop Portal** (`/workshop-portal`) | **Add** (Internal Note) / **Add** (Recommendation) | `PATCH /api/workshop/orders/:id` (`add_internal_note`, `add_recommendation`) | Saves private technician notes (invisible to customers) and customer service recommendations. |
| **Technician SOS** (`/technician`) | **En Route** / **Arrived** / **Complete** | `PATCH /api/sos` | Responds to active roadside SOS dispatches. |

---

### 6. Financing & Insurance Partner (`provider@motosheba.com`)

Authorized partners review garage financing applications, perform vehicle ownership & valuation checks for vehicle-backed loans, issue insurance quotations, assess FNOL insurance claims, and manage Matcher product catalogs.

| Page | Button / Control | Calls (Page or API) | What It Does |
|---|---|---|---|
| **Garage Financing** (`/garage-financing`) | **Verify** / **Reject** (on each uploaded invoice) | `PATCH /api/garage-financing/:id` (`{ action: 'verify_document' }`) | Independently verifies or rejects supplier invoices attached by garages. |
| **Garage Financing** (`/garage-financing`) | **Update Status** | `PATCH /api/garage-financing/:id` (`{ action: 'review_status' }`) | Moves applications through `Under Review`, `Additional Information Required`, `Approved`, `Rejected`, `Disbursed` with remarks & notifies the garage. |
| **Vehicle Loans** (`/vehicle-loans`) | **Save Verification** (BRTA Matched, NID Matched, Encumbrance Clear, Independent Valuation) | `PATCH /api/vehicle-loans/:id` (`{ action: 'verify_ownership' }`) | Records independent ownership verification & appraised valuation (required before a loan can be Approved) and computes verified LTV%. |
| **Vehicle Loans** (`/vehicle-loans`) | **Update Status** | `PATCH /api/vehicle-loans/:id` (`{ action: 'review_status' }`) | Advances loan status (`Ownership Verification` -> `Document Verification` -> `Lender Review` -> `Approved`/`Rejected` -> `Completed`) and notifies the owner. |
| **Insurance Hub** (`/insurance-hub`) | **Submit Partner Quote** (Quotes tab) | `PATCH /api/insurance/quotes` (`{ action: 'add_quotation' }`) | Adds an official insurer quotation (plan, annual premium, deductible) to a customer's quote request. |
| **Insurance Hub** (`/insurance-hub`) | **Update Claim** (FNOL & Claims tab) | `PATCH /api/insurance/claims` (`{ action: 'update_status' }`) | Advances FNOL claims through `Initial Review`, `Documents Required`, `Under Assessment`, `Approved`/`Rejected`, `Settlement Processing`, `Closed` with settlement amount & remarks, notifying the policyholder. |
| **Matcher** (`/matcher`) | **Manage Products & Policies** tab -> **Add / Edit** | `POST / PATCH /api/matcher/financing-products`, `/api/matcher/insurance-policies` | Adds or updates financing loan products and insurance policy rules used by the Matcher engine. |
| **Provider Console** (`/provider-queue`, `/provider-application`) | **Approve / Request Docs / Decline** | `GET /api/provider/queue`, `PATCH /api/provider/applications/:id` | Reviews legacy Phase-2 simulated finance/insurance applications. |

---

### 7. Administrator (`admin@motosheba.com`)

Administrators have full oversight across all modules, including the centralized Admin Review Hub, user/role governance, listing moderation, payment refunds, notification templates/logs, BRTA SMS alerts, and audit logs.

| Page | Button / Control | Calls (Page or API) | What It Does |
|---|---|---|---|
| **Admin Review Hub** (`/admin-hub`) | **Review Queues** tab | `GET /api/garage-financing`, `GET /api/vehicle-loans`, `GET /api/insurance/claims` | Displays KPI counts and latest pending applications across garage financing, vehicle loans, and insurance claims with direct links to review. |
| **Admin Review Hub** (`/admin-hub`) | **Notification Delivery Logs** tab -> **Retry** | `GET /api/notifications?all=true`, `POST /api/notifications/retry` | Inspects all SMS (BulkSMSBD), Email (SMTP), and In-App delivery logs across the platform and retries failed deliveries. |
| **Admin Review Hub** (`/admin-hub`) | **Notification Templates** tab -> **Save Template** | `GET /api/notifications/templates`, `POST /api/notifications/templates` | Customizes SMS and Email notification templates (`{{variable}}` placeholders) for each platform event. |
| **Admin Verification** (`/admin-verify`) | **Approve** / **Reject** | `GET /api/admin/queue`, `PATCH /api/admin/verify/:id` | Approves or rejects pending seller, dealer, garage, and provider business verifications. |
| **Listing Moderation** (`/admin-moderation`) | **Approve** / **Flag** / **Reject** | `GET /api/admin/queue`, `PATCH /api/admin/listings/:id` | Moderates pending or flagged marketplace vehicle listings. |
| **User Management** (`/admin-users`) | Change **Role** / **Suspend** / **Activate** | `GET /api/admin/users`, `PATCH /api/admin/users` | Updates user roles or suspends/reactivates accounts. |
| **Admin Operations** (`/admin-operations`) | **Run 15-Day BRTA Expiry Scan** / **Send Manual SMS** | `POST /api/admin/sms?action=brta-alerts`, `POST /api/admin/sms` | Scans all vehicles for expiring Tax Token, Fitness, or Insurance dates and sends BulkSMSBD alerts. |
| **Payments** (`/payments`) | **Refund** | `POST /api/payments/refund` | Processes an authorized PayStation refund for a paid transaction and records it in the audit log. |
| **AI Document Review** (`/ai-review`) | **Confirm Flag** / **Dismiss (False Positive)** | `PATCH /api/ai/flags/:id` | Reviews AI-flagged document discrepancies and records human adjudication. |
| **Audit Log** (`/admin-audit`) | Page load | `GET /api/admin/audit` | Displays the chronological immutable audit trail of all authentication, financial, moderation, workshop, and insurance actions. |

---

## Key End-to-End Workflows to Try

1. **Locate -> Book -> Repair -> Invoice -> Pay**:
   Sign in as `buyer@motosheba.com` -> open `/garages` -> click **Book Available Slot** -> pick a time slot & confirm on `/booking` -> sign in as `garage@motosheba.com` (or `mechanic@motosheba.com`) -> open `/workshop-portal` -> advance status, log labor & parts, click **Generate Service Invoice** -> sign back in as `buyer@motosheba.com` -> open `/customer-dashboard` -> check **Notifications** & click **Pay via PayStation** on the invoice.
2. **Workshop Revenue -> Garage Financing**:
   Sign in as `garage@motosheba.com` -> open `/garage-financing` (verified platform revenue loads automatically) -> attach a PDF/JPG invoice and submit -> sign in as `admin@motosheba.com` or `provider@motosheba.com` -> inspect & **Verify** the uploaded invoice and update status to **Approved** / **Disbursed**.
3. **Vehicle Passport -> Vehicle-Backed Loan**:
   Sign in as `buyer@motosheba.com` -> open `/vehicle-loans` -> pick your seeded Toyota Crown, complete the encumbrance checklist, and submit -> sign in as `provider@motosheba.com` -> complete **Independent Ownership & Valuation Verification** -> advance to **Approved**.
4. **Insurance Quote -> Active Policy -> FNOL Claim**:
   Sign in as `buyer@motosheba.com` -> open `/insurance-hub` -> request a quote & click **Accept & Issue Policy** -> switch to **FNOL & Claims** and file a claim -> sign in as `provider@motosheba.com` or `admin@motosheba.com` -> update claim status and approved settlement amount.
