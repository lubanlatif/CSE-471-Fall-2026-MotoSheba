# MotoSheba — Code-Verified Technical Audit

> Verified strictly against source code (`package.json`, `astro.config.mjs`, `vercel.json`, `lib/**`, `api/**`, `public/js/api.js`, `src/**`). Excludes `node_modules`, `.git`, lockfiles, and build outputs.

---

### 1. Tech Stack & Project Structure

- **Languages & Runtime**: Node.js CommonJS (no `"type": "module"` in `package.json`), Astro templates (`.astro`), vanilla browser JS (ES modules for `src/scripts/document-ocr-member-c.js`, IIFE in `public/js/api.js`), CSS (`src/styles/ein-ui.css`).
- **Frontend Stack**:
  - `astro ^7.4.13` (`output: 'static'`, `trailingSlash: 'never'` in `astro.config.mjs`).
  - Tailwind CSS Play CDN (`https://cdn.tailwindcss.com`) + Alpine.js `3.14.8` CDN loaded in `src/layouts/AppLayout.astro`.
  - Leaflet `1.9.4` CDN (`unpkg.com`) + OpenStreetMap tiles in `src/pages/garages.astro`.
  - Client-side OCR/PDF: `tesseract.js ^7.0.0`, `tesseract.js-core ^7.0.0`, `@tesseract.js-data/eng ^1.0.0`, `@tesseract.js-data/ben ^1.0.0`, `pdfjs-dist ^6.5.438` (imported by `src/scripts/document-ocr-member-c.js`).
- **Backend Stack**:
  - 78 Vercel-style CommonJS serverless route handlers under `api/**/*.js`.
  - Local dev routing via custom Vite middleware `motosheba-vercel-api-dev` in `astro.config.mjs` (loads `.env`/`.env.local`, resolves static & `[param]` routes under `api/`, injects `req.query`, `res.status`, `res.json`, `res.send`, clears `require.cache` per request).
  - Server-side PDF generation: `pdfkit ^0.21.0` (`lib/inspection-pdf-member-b.js`).
- **Database**: MongoDB via official native driver `mongodb ^6.3.0` (`lib/db.js`, no ORM/Mongoose). Cached `MongoClient` singleton (`maxPoolSize: 5`, `serverSelectionTimeoutMS: 8000`).
- **Authentication**: `jsonwebtoken ^9.0.2` (7-day JWT) + `bcryptjs ^3.0.2` (cost 10) stored in HttpOnly cookie `ms_token` (`lib/auth.js`), with `Authorization: Bearer <token>` fallback.
- **Deployment Config (`vercel.json`)**: `version: 2`, `framework: "astro"`, `buildCommand: "npm run build"`, `outputDirectory: "dist"`, `cleanUrls: true`, `trailingSlash: false`. Global security headers: `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: strict-origin-when-cross-origin`.
- **Scripts (`package.json`)**: `dev` (`astro dev --port 4321`), `build` (`astro build`), `preview` (`astro preview`), `seed` (`node lib/seed.js`), `astro` (`astro`).

#### Directory Tree (Max Depth 3)
```text
.
├── astro.config.mjs            # Astro static config + custom /api/* Vercel dev router plugin
├── package.json                # Dependencies & scripts
├── tsconfig.json               # Extends astro/tsconfigs/base; excludes dist & api
├── vercel.json                 # Vercel deployment & HTTP security headers
├── .env.example                # Env var reference template
├── api/                        # 78 Vercel CJS serverless API handlers
│   ├── admin/                  # Admin queue, user management, audit logs, verification, moderation, SMS
│   ├── ai/                     # Document OCR extraction, chassis cross-check, AI flag review
│   ├── applications/           # Legacy finance/insurance/claim applications + status updates
│   ├── appointments/           # Slot/bay/mechanic availability + Google Calendar-synced appointments
│   ├── auth/                   # Login, logout, register, current session/profile (me)
│   ├── bookings/               # Legacy garage bookings & job card completion
│   ├── digital-inspections/    # 150-point inspection CRUD, template, versioned reports, PDF export
│   ├── documents/              # Consent-gated document upload signing
│   ├── finance/                # Stateless deterministic EMI loan calculator
│   ├── garage-financing/       # Garage equipment/working-capital financing + platform evidence
│   ├── garages/                # Geolocation workshop locator (/api/garages/locator)
│   ├── health/                 # Predictive maintenance dashboard & OCR odometer scan
│   ├── insurance/              # Policies, quotes, FNOL claims, legacy quote/compare
│   ├── listings/               # Marketplace vehicle listings CRUD
│   ├── matcher/                # Rule-based financing & insurance matcher, profile, history, products
│   ├── notifications/          # Centralized notification logs, preferences, templates, retries
│   ├── payments/               # PayStation initiation, verification, webhook, simulate, refund, receipt
│   ├── provider/               # Simulated lender/insurer review queue & decisions
│   ├── reservations/           # Vehicle listing reservations & timeline
│   ├── vehicle-loans/          # Vehicle-backed loan origination & ownership verification
│   ├── vehicles/               # Owner vehicle garage/passport & public PII-stripped passport
│   ├── workshop/               # Repair orders (9-stage), job cards, labor, parts, service invoices
│   └── *.js                    # Top-level handlers: claims, compare, garages, health, inquiries, inspections, parts, providers, quotations, sos, subscriptions
├── lib/                        # Shared backend modules, DB connector, auth, domain engines & external adapters
│   └── notifications/          # Centralized notification engine (engine.js) & raw SMTP client (emailAdapter.js)
├── public/                     # Static assets served at /
│   ├── images/                 # Sample vehicle & showroom JPGs
│   └── js/                     # Shared client fetch wrapper, formatters & Alpine auth store (api.js)
├── src/                        # Astro frontend source
│   ├── layouts/                # Shared page shell, nav, role-gated dropdown, CDN scripts (AppLayout.astro)
│   ├── pages/                  # 52 .astro pages + sitemap.xml.js + ocr-assets-member-c/ traineddata route
│   ├── scripts/                # Browser-side Tesseract.js + PDF.js OCR runner (document-ocr-member-c.js)
│   └── styles/                 # Custom glass/Ein UI styles (ein-ui.css)
└── test/                       # Node native test runner unit tests (4 test files, 27 tests)
```

---

### 2. Roles & Authentication

- **Enforced Roles (`lib/auth.js:7`)**:
  `VALID_ROLES = ['buyer', 'seller', 'dealer', 'garage', 'mechanic', 'provider', 'admin']`
- **Password & Token Mechanism (`lib/auth.js`)**:
  - Passwords hashed with `bcryptjs.hash(plain, 10)` and verified via `bcryptjs.compare`.
  - `signToken(user)` signs `{ sub: String(user._id), email, name, role }` with `JWT_SECRET || AUTH_SECRET || 'motosheba_dev_jwt_secret_2026'` (`expiresIn: '7d'`).
  - `setAuthCookie(res, token)` sets `ms_token=<jwt>; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800` (+ `Secure` if `NODE_ENV === 'production' || Boolean(VERCEL)`).
  - `clearAuthCookie(res)` sets `ms_token=; Max-Age=0`.
  - Self-registration (`api/auth/register.js`) explicitly blocks `role === 'admin'` (coerced to `'buyer'`); sets `verified: role === 'buyer'`, `verificationStatus: role === 'buyer' ? 'verified' : 'pending'`.
- **Session Extraction & Route Protection**:
  - `getSessionUser(req)`: Reads `ms_token` cookie first, falls back to `Authorization: Bearer <token>`, verifies JWT signature, returns `{ id, email, name, role }` or `null`.
  - `requireAuth(req, res, allowedRoles = null)`:
    1. Rejects `401` if `getSessionUser` returns `null`.
    2. Looks up live user record in `users` (excluding `passwordHash`); rejects `403` if missing or `status === 'suspended'`.
    3. If `allowedRoles` is a non-empty array and `!allowedRoles.includes(dbUser.role)`, rejects `403`.
    4. Returns `{ id, _id, email, name, phone, role, verified, status }`.
  - **Frontend Guarding**: Because Astro outputs static HTML (`output: 'static'`), there is **no server-side page middleware**. `public/js/api.js` calls `GET /api/auth/me` on `alpine:init` to populate `$store.auth.{user, profile, loaded}`. Pages conditionally show/hide buttons via `x-show` and rely on API `401`/`403` responses for actual enforcement.
  - **Audit Logging (`lib/auth.js:112`)**: `writeAuditLog({ actorId, actorRole, action, targetId, targetType, details })` appends timestamped records to `auditLogs`.

---

### 3. Database Schema & Data Models

All 47 collections indexed in `lib/db.js:73-118` (MongoDB schemaless collections; fields below reflect exact shapes read/written in `lib/` and `api/`):

#### Auth, Users & Governance
- **`users`** (`email` unique): `_id`, `email (string)`, `passwordHash (string)`, `name (string)`, `phone (string)`, `role (enum: VALID_ROLES)`, `status ('active'|'suspended')`, `verified (boolean)`, `createdAt`, `updatedAt`.
- **`profiles`** (`userId` unique): `userId (-> users._id)`, `businessName`, `licenseNo`, `city`, `bio`, `verificationStatus ('pending'|'verified'|'rejected')`, `reviewNote`, `createdAt`, `updatedAt`.
- **`auditLogs`** (`at: -1`): `actorId`, `actorRole`, `action`, `targetId`, `targetType`, `details (object)`, `at (Date)`.
- **`documents`** (`expiresAt` TTL 0s): `ownerId`, `applicationId`, `docType`, `fileName`, `fileUrl`, `consent (boolean)`, `expiresAt (Date)`, `createdAt`.
- **`aiFlags`** (`documentId, reviewStatus`): `ownerId`, `targetType ('document'|'cross_check'|'listing')`, `documentId`, `extracted (object)`, `flags (array)`, `reviewStatus ('pending'|'clear'|'confirmed'|'dismissed')`, `reviewedBy`, `reviewNote`, `reviewedAt`, `createdAt`.
- **`complaints`** (`raisedBy, status`): Indexed in `lib/db.js` and counted in `api/admin/queue.js`, **no writer endpoint exists**.

#### Marketplace & Used Parts
- **`listings`** (text on `title, description, make, model`; `{make, model, price}`; `{sellerId, status}`): `title`, `make`, `model`, `year`, `price`, `condition ('new'|'reconditioned'|'used')`, `bodyType`, `fuelType`, `transmission`, `engineCc`, `mileageKm`, `city`, `chassisNo`, `imageUrl`, `description`, `sellerId (-> users._id)`, `sellerName`, `sellerRole`, `sellerVerified`, `status ('pending_review'|'approved'|'rejected'|'flagged'|'sold'|'paused')`, `moderationNote`, `createdAt`, `updatedAt`.
- **`inquiries`** (`listingId, buyerId`): `listingId (-> listings._id)`, `listingTitle`, `buyerId`, `buyerName`, `sellerId`, `message`, `reply`, `status ('open'|'replied'|'closed')`, `createdAt`, `updatedAt`.
- **`reservations`** (`listingId, buyerId`): `listingId`, `listingTitle`, `buyerId`, `buyerName`, `sellerId`, `preferredDate`, `notes`, `status ('requested'|'confirmed'|'inspection_scheduled'|'completed'|'cancelled')`, `paymentStatus`, `paymentInvoice`, `timeline ([{status, note, by, at}])`, `createdAt`, `updatedAt`.
- **`usedParts`** (`status, createdAt: -1`): `sellerId`, `sellerName`, `sellerVerified`, `title`, `category`, `compatibleModels`, `conditionGrade ('Grade A (Like New)'|'Grade B (Good)'|'Grade C (Fair)')`, `city`, `askingPrice`, `highestBid`, `highestBidderId`, `highestBidderName`, `bids ([{bidderId, bidderName, amount, at}])`, `status ('open'|'accepted'|'sold')`, `finalPrice`, `paymentStatus`, `paymentInvoice`, `description`, `createdAt`, `updatedAt`.

#### Vehicles, Inspections & Predictive Health
- **`vehicles`** (`ownerId, createdAt: -1`; `registrationNumber` unique sparse): `ownerId (-> users._id)`, `ownerName`, `registrationNumber`, `chassisNo`, `make`, `model`, `year`, `mileageKm`, `brtaExpiries ({taxTokenExpiry, fitnessExpiry, insuranceExpiry})`, `lastExpiryAlertSentAt`, `lastOcrScanAt`, `publicPassportEnabled (boolean)`, `documents ([{type, url, verificationStatus, uploadedAt}])`, `createdAt`, `updatedAt`.
- **`serviceRecords`** (`vehicleId, serviceDate: -1`): `bookingId`, `repairOrderId`, `invoiceNumber`, `vehicleId (-> vehicles._id)`, `garageId (-> garages._id)`, `garageName`, `workCompleted`, `partsUsed`, `invoiceTotal`, `serviceDate`, `provenanceStatus ('verified'|'owner_reported')`, `submittedBy`, `createdAt`.
- **`vehicleInspections`** (legacy, `vehicleId, inspectionDate: -1`): `vehicleId`, `vehicleLabel`, `inspectorId`, `inspectorName`, `inspectorRole`, `score (0-100)`, `summary`, `checklistItems ([{category, status, notes}])`, `inspectionDate`, `createdAt`.
- **`inspectionTemplates`** (`version` unique): `version ('2026.1-BD-150')`, `categories (12)`, `items (150)`, `statuses (['Passed','Minor Issue','Major Issue','Not Applicable','Not Inspected'])`, `active`.
- **`digitalInspections`** (`vehicleId, inspectionDate: -1`; `inspectorId, status`; `referenceCode` unique sparse): `vehicleId`, `vehicleLabel`, `vehicleImageUrl`, `templateVersion`, `referenceCode`, `inspectionDate`, `mileageKm`, `inspectorId`, `inspectorName`, `inspectorRole`, `inspectorOrganization`, `notes`, `supportingImages`, `responses (150 items)`, `summary (computed)`, `status ('draft'|'submitted')`, `submittedAt`, `createdAt`, `updatedAt`.
- **`inspectionReports`** (`reportId` unique; `inspectionId, generatedAt: -1`; `vehicleId, generatedAt: -1`): `reportId`, `verificationCode`, `reportVersion`, `inspectionId (-> digitalInspections._id)`, `vehicleId`, `vehicleLabel`, `generatedBy`, `generatedByName`, `generatedAt`, `summary`, `historySnapshot`.
- **`maintenanceBaselines`** (`vehicleId` unique): `vehicleId`, `baselines (object of service km/date baselines)`, `updatedAt`.
- **`subscriptions`** (`userId, createdAt: -1`): `userId`, `planCode`, `planName`, `monthlyPrice`, `status ('active'|'paused'|'cancelled')`, `paymentStatus`, `createdAt`, `updatedAt`.
- **`sosDispatches`** (`userId, status`): `userId`, `userName`, `phone`, `vehicleInfo`, `issueType`, `locationText`, `coords ({lat, lng})`, `techCoords`, `etaMinutes`, `laborHours`, `status ('dispatched'|'en_route'|'arrived'|'in_progress'|'completed'|'cancelled')`, `timeline`, `createdAt`, `updatedAt`.

#### Garages, Appointments, Workshop & Invoicing
- **`garages`** (`city`): `ownerId (-> users._id)`, `name`, `city`, `address`, `location ({lat, lng, area})`, `phone`, `verified (boolean)`, `rating`, `services ([{name, price, durationMin}])`, `calendarConfig ({calendarId})`, `createdAt`, `updatedAt`.
- **`serviceBays`** (`garageId, code` unique): `garageId (-> garages._id)`, `code`, `name`, `specialty`, `active`, `createdAt`.
- **`mechanics`** (`garageId, userId`): `garageId (-> garages._id)`, `userId (-> users._id|null)`, `name`, `specialty`, `hourlyRate`, `active`, `createdAt`.
- **`bookings`** (legacy, `garageId, buyerId`): `garageId`, `garageName`, `buyerId`, `buyerName`, `buyerPhone`, `vehicleId`, `vehicleInfo`, `serviceName`, `price`, `slot`, `notes`, `status ('scheduled'|'quoted'|'approved'|'in_progress'|'completed'|'cancelled')`, `quotation ({amount, notes, approvalCodeHash, approvedByCustomer, approvedVia, ...})`, `jobCard`, `paymentStatus`, `paymentInvoice`, `createdAt`, `updatedAt`.
- **`appointments`** (`garageId, date, startTime`; `customerId, createdAt: -1`): `garageId`, `garageName`, `garageAddress`, `garageOwnerId`, `customerId`, `customerName`, `customerPhone`, `customerEmail`, `vehicleId`, `vehicleInfo`, `serviceName`, `price`, `depositAmount`, `depositStatus ('unpaid'|'paid')`, `date (YYYY-MM-DD)`, `startTime`, `endTime`, `bayId`, `bayName`, `mechanicId`, `mechanicUserId`, `mechanicName`, `notes`, `status ('requested'|'confirmed'|'completed'|'cancelled')`, `calendarSync ({status, mode, externalEventId, htmlLink, lastSyncedAt, error})`, `repairOrderId (-> repairOrders._id)`, `statusHistory`, `createdAt`, `updatedAt`.
- **`calendarEvents`** (`appointmentId` unique sparse): `appointmentId (-> appointments._id)`, `garageId`, `calendarId`, `externalEventId`, `htmlLink`, `mode`, `syncStatus`, `lastError`, `createdAt`, `updatedAt`.
- **`repairOrders`** (`garageId, status, createdAt: -1`; `customerId, createdAt: -1`; `assignedMechanicId, status`): `orderNumber`, `appointmentId`, `garageId`, `garageName`, `customerId`, `customerName`, `customerPhone`, `customerEmail`, `vehicleId`, `vehicleInfo`, `serviceName`, `bayId`, `bayName`, `assignedMechanicId`, `assignedMechanicName`, `estimatedTotal`, `finalTotal`, `status (9-stage enum: 'Pending'|'Accepted'|'Vehicle Received'|'Diagnosis'|'In Progress'|'Awaiting Parts'|'Quality Check'|'Completed'|'Delivered')`, `statusHistory`, `internalNotes ([{text, by, role, at}])`, `serviceRecommendations ([{text, priority, by, at}])`, `managerReviewed (boolean)`, `invoiceId`, `invoiceNumber`, `paymentStatus ('unpaid'|'paid')`, `createdAt`, `updatedAt`.
- **`vehicleJobCards`** (`repairOrderId` unique): `repairOrderId (-> repairOrders._id)`, `garageId`, `vehicleId`, `vehicleInfo`, `assignedMechanicId`, `assignedMechanicName`, `customerComplaint`, `diagnosisSummary`, `workPerformed`, `odometerKm`, `qualityCheckPassed`, `createdAt`, `updatedAt`.
- **`laborRecords`** (`repairOrderId, createdAt: -1`): `repairOrderId`, `garageId`, `mechanicId`, `mechanicName`, `description`, `hours`, `hourlyRate`, `totalCost`, `createdAt`.
- **`partsUsage`** (`repairOrderId, createdAt: -1`): `repairOrderId`, `garageId`, `partName`, `partNumber`, `quantity`, `unitPrice`, `totalCost`, `addedBy`, `createdAt`.
- **`invoices`** (`invoiceNumber` unique; `repairOrderId`; `customerId, createdAt: -1`): `invoiceNumber`, `repairOrderId`, `orderNumber`, `garageId`, `garageName`, `customerId`, `customerName`, `vehicleId`, `vehicleInfo`, `serviceSummary`, `lineItems`, `laborTotal`, `partsTotal`, `subtotal`, `vatPct`, `vatAmount`, `grandTotal`, `currency ('BDT')`, `status ('unpaid'|'paid')`, `paymentTransactionId`, `paidAt`, `issuedBy`, `createdAt`, `updatedAt`.

#### Payments, Financing, Matcher & Insurance
- **`payments`** (`invoiceNumber` unique; `userId, createdAt: -1`): `invoiceNumber`, `userId`, `userName`, `userEmail`, `userPhone`, `purpose ('reservation_deposit'|'appointment_deposit'|'garage_booking'|'service_invoice'|'spare_parts'|'insurance_premium'|'finance_fee')`, `targetId`, `title`, `amount`, `currency ('BDT')`, `gateway ('paystation')`, `environment`, `mode`, `status ('initiated'|'processing'|'paid'|'failed'|'cancelled'|'refunded')`, `trxId`, `paymentMethod`, `paymentUrl`, `refund`, `webhookReceivedAt`, `createdAt`, `updatedAt`.
- **`providers`** (`type`): `type ('lender'|'insurer')`, `name`, `isSimulated`, `products`, `rules`, `createdAt`.
- **`applications`** (legacy, `applicantId, type`; `providerId, status`): `type ('finance'|'insurance'|'claim'|'garage_finance')`, `applicantId`, `providerId`, `providerName`, `externalRef`, `vehicleTitle`, `chassisNo`, `requestedAmount`, `downPayment`, `termMonths`, `monthlyIncome`, `notes`, `checklist`, `status`, `statusHistory`, `paymentStatus`, `createdAt`, `updatedAt`.
- **`garageFinancingApplications`** (`garageId, createdAt: -1`; `status, createdAt: -1`): `applicationRef`, `garageId`, `garageName`, `applicantId`, `businessInfo ({tradeLicenseNo, tinNumber, yearsInOperation, monthlyRevenueDeclaredBdt, employeeCount, bankAccountTitle, declarationStatus: 'applicant_declared_unverified'})`, `financingType ('equipment_financing'|'working_capital')`, `requestedAmount`, `tenureMonths`, `purpose`, `platformActivityEvidence (snapshot)`, `invoiceVerificationSummary`, `status ('Draft'|'Submitted'|'Under Review'|'Additional Information Required'|'Approved'|'Rejected'|'Disbursed')`, `reviewerRemarks`, `statusHistory`, `createdAt`, `updatedAt`.
- **`financingDocuments`** (`applicationId, createdAt: -1`): `applicationId`, `garageId`, `uploadedBy`, `fileName`, `mimeType`, `sizeBytes`, `category`, `url`, `verificationStatus ('pending_verification'|'verified'|'rejected')`, `verifiedBy`, `verifiedAt`, `verifierRemarks`, `uploadedAt`.
- **`vehicleLoanApplications`** (`ownerId, createdAt: -1`; `vehicleId, status`): `applicationRef`, `ownerId`, `vehicleId`, `submittedVehicleInfo (provenance: 'applicant_submitted_unverified')`, `verifiedVehicleInfo ({ownershipVerified, brtaMatchStatus, independentValuationBdt, valuationSource, encumbranceCleared, verifiedBy, verifiedAt})`, `requestedAmount`, `tenureMonths`, `loanPurpose`, `encumbranceChecklist`, `documents`, `assignedLenderName`, `status ('Draft'|'Submitted'|'Ownership Verification'|'Document Verification'|'Lender Review'|'Approved'|'Rejected'|'Completed')`, `reviewerRemarks`, `statusHistory`, `createdAt`, `updatedAt`.
- **`vehicleOwnershipVerifications`** (`loanApplicationId` unique): `loanApplicationId`, `vehicleId`, `registrationNumber`, `chassisNo`, `status ('pending'|'in_progress'|'verified'|'failed')`, `brtaRegistryChecked`, `nidMatched`, `encumbranceVerifiedClear`, `independentValuationBdt`, `verifierNotes`, `verifiedBy`, `verifiedAt`, `createdAt`, `updatedAt`.
- **`financialProfiles`** (`userId` unique): `userId`, `monthlyIncome`, `employmentType`, `employmentYears`, `existingMonthlyObligations`, `availableDownPayment`, `preferredTenureMonths`, `creditCategory`, `creditScore`, `updatedAt`.
- **`financingProducts`** (`code` unique sparse; `active, institutionName`): Matcher product rules (`minAmount`, `maxAmount`, `minMonthlyIncome`, `interestRatePct`, `maxDtiRatio`, `allowedEmploymentTypes`, `active`, `isSampleData`).
- **`insurancePolicies`** (`code` unique sparse; `active, providerName`): Matcher policy rules (`coverageType`, `premiumRules`, `exclusions`, `cashlessGarages`, `active`, `isSampleData`).
- **`matchingResults`** (`userId, createdAt: -1`; `vehicleRefId`): Saved matcher evaluation snapshots.
- **`userInsurancePolicies`** (`policyNumber` unique; `holderId, renewalDate`): `policyNumber`, `quoteId`, `holderId`, `vehicleId`, `vehicleLabel`, `registrationNumber`, `providerName`, `planName`, `coverageType`, `annualPremiumBdt`, `deductibleBdt`, `durationMonths`, `coverageSummary`, `exclusionsSummary`, `startDate`, `renewalDate`, `status ('active')`, `createdAt`, `updatedAt`.
- **`insuranceQuotes`** (`customerId, createdAt: -1`): `quoteRef`, `customerId`, `vehicleId`, `vehicleLabel`, `registrationNumber`, `vehicleValue`, `vehicleYear`, `engineCc`, `coverageType`, `claimFreeYears`, `baselineEstimate`, `quotations ([{quotationId, providerName, planName, annualPremiumBdt, deductibleBdt, durationMonths, ...}])`, `selectedQuotationId`, `issuedPolicyNumber`, `status ('requested'|'quoted'|'accepted')`, `createdAt`, `updatedAt`.
- **`insuranceClaims`** (`claimNumber` unique; `customerId, createdAt: -1`): `claimNumber (CLM-YYYY-XXXXXX)`, `customerId`, `policyNumber`, `providerName`, `vehicleId`, `vehicleLabel`, `incidentType`, `incidentDate`, `incidentLocation`, `incidentDescription`, `policeGdNumber`, `estimatedDamageBdt`, `approvedSettlementBdt`, `documents`, `status ('Submitted'|'Initial Review'|'Documents Required'|'Under Assessment'|'Approved'|'Rejected'|'Settlement Processing'|'Closed')`, `reviewerRemarks`, `statusHistory`, `createdAt`, `updatedAt`.

#### Notifications
- **`notifications`** (`dedupeKey` unique sparse; `userId, createdAt: -1`): `eventKey`, `eventId`, `dedupeKey`, `userId`, `category`, `channel ('in_app'|'sms'|'email')`, `recipient`, `subject`, `body`, `provider`, `status ('sent'|'simulated'|'delivered'|'failed'|'skipped_preference')`, `attempts`, `error`, `providerResponse`, `read`, `createdAt`, `updatedAt`.
- **`notificationTemplates`** (`eventKey` unique): `eventKey`, `category`, `subject`, `sms`, `email`, `active`, `updatedBy`, `updatedAt`.
- **`notificationPreferences`** (`userId` unique): `userId`, `smsEnabled`, `emailEnabled`, `inAppEnabled`, `categories (object)`, `updatedAt`.

---

### 4. Backend Routes / Endpoints / Server Actions

#### Auth (`api/auth/*`)
- `POST /api/auth/login` (`api/auth/login.js`) | Public | Verifies credentials in `users`, sets `ms_token`, writes `auditLogs`.
- `POST /api/auth/logout` (`api/auth/logout.js`) | Public | Clears `ms_token` cookie.
- `POST /api/auth/register` (`api/auth/register.js`) | Public | Creates `users` (blocks `admin`) + `profiles`, sets `ms_token`, writes `auditLogs`.
- `GET / PATCH /api/auth/me` (`api/auth/me.js`) | Any auth | `GET`: returns `user` + `profiles`. `PATCH`: updates `users` (`name`, `phone`) & upserts `profiles`, writes `auditLogs`.

#### Admin (`api/admin/*`)
- `GET /api/admin/audit` (`api/admin/audit.js`) | `admin` | Reads latest 150 `auditLogs`.
- `GET /api/admin/queue` (`api/admin/queue.js`) | `admin` | Aggregates pending `profiles`, pending/flagged `listings`, `users` count, `aiFlags` metrics, `applications` count, open `complaints`.
- `GET / PATCH /api/admin/users` (`api/admin/users.js`) | `admin` | Lists `users`; updates `role`, `status`, `verified` + `auditLogs`.
- `PATCH /api/admin/listings/:id` (`api/admin/listings/[id].js`) | `admin` | Moderates `listings.status` + `auditLogs`.
- `PATCH /api/admin/verify/:id` (`api/admin/verify/[id].js`) | `admin` | Verifies/rejects `profiles` & syncs `users.verified` + `auditLogs`.
- `POST /api/admin/sms` (`api/admin/sms.js`) | `admin` | `?action=brta-alerts` scans `vehicles` expiring <=15d and sends BulkSMSBD alerts; otherwise sends manual SMS + `auditLogs`.

#### Marketplace, Inquiries, Reservations & Used Parts
- `GET / POST /api/listings` (`api/listings/index.js`) | `GET` Public (`?mine=true` requires `seller|dealer|admin`); `POST` `seller|dealer|admin` | Paginated search; `POST` creates listing + checks duplicate `chassisNo` -> writes `aiFlags`.
- `GET / PATCH /api/listings/:id` (`api/listings/[id].js`) | `GET` Public; `PATCH` `seller|dealer|admin` (owner/admin) | `GET` joins `profiles`, `vehicles`, `digitalInspections`; `PATCH` updates fields/status.
- `GET /api/compare` (`api/compare.js`) | Public | Fetches up to 3 `listings` by `?ids=` or latest 3 approved.
- `GET / POST / PATCH /api/inquiries` (`api/inquiries.js`) | `buyer|seller|dealer|admin` | Buyer inquiry creation and seller/buyer replies on `inquiries`.
- `GET / POST /api/reservations` (`api/reservations/index.js`) | `buyer|seller|dealer|admin` | Lists/creates `reservations` on `listings`.
- `PATCH /api/reservations/:id` (`api/reservations/[id].js`) | `buyer|seller|dealer|admin` (participant/admin) | Updates `reservations.status` & pushes `timeline`.
- `GET / POST / PATCH /api/parts` (`api/parts.js`) | `GET` Public; `POST/PATCH` Any auth | Lists `usedParts`, posts listings, places `bid`, or seller `accept_bid`.

#### Garages, Locator & Appointments
- `GET / POST /api/garages` (`api/garages.js`) | `GET` Public (`?mine=true` `garage|admin`); `POST` `garage|admin` | Lists/creates `garages`.
- `GET /api/garages/locator` (`api/garages/locator.js`) | Public | Geocodes `?q=`, computes Haversine `distanceKm`, counts open slots from `serviceBays` + `appointments`, returns directions URLs & Maps config.
- `GET /api/appointments/slots` (`api/appointments/slots.js`) | Public | Auto-provisions default `serviceBays`/`mechanics` if missing; computes available bays & mechanics per hourly slot.
- `GET / POST /api/appointments` (`api/appointments/index.js`) | Any auth | `POST`: prevents bay/mechanic double-booking, writes `appointments` + `calendarEvents` (via `lib/googleCalendar.js`), auto-creates `repairOrders` + `vehicleJobCards`, dispatches `appointment.confirmed` & `appointment.incoming_garage` notifications.
- `GET / PATCH /api/appointments/:id` (`api/appointments/[id].js`) | Owner or `garage|mechanic|admin` | `modify`, `cancel`, `resync` with double-booking guard, Google Calendar sync, and customer notifications.
- `GET / POST /api/bookings` (`api/bookings/index.js`) & `PATCH /api/bookings/:id` (`api/bookings/[id].js`) | `buyer|seller|garage|admin` | Legacy garage booking flow + Driver-Proof quotation gate + verified `serviceRecords` creation on completion.
- `POST / PATCH /api/quotations` (`api/quotations.js`) | `buyer|seller|garage|admin` | Garage submits itemized quote with bcrypt-hashed 4-digit SMS code; owner approves directly or garage verifies 4-digit code.

#### Workshop Management Portal & Invoicing
- `GET / POST /api/workshop/orders` (`api/workshop/orders/index.js`) | `GET` Any auth (strips `internalNotes` for customers); `POST` `garage|admin` | Paginated `repairOrders` list & walk-in creation + `vehicleJobCards`.
- `GET / PATCH /api/workshop/orders/:id` (`api/workshop/orders/[id].js`) | `GET` Workshop/customer; `PATCH` `garage|mechanic|admin` | Manages `assign`, `update_status` (9 stages + customer notification), `update_job_card`, `add_labor`, `add_part`, `add_internal_note`, `add_recommendation`, `manager_review`.
- `GET / POST /api/workshop/invoices` (`api/workshop/invoices/index.js`) | `GET` Any auth; `POST` `garage|admin` | Generates itemized `invoices` from `laborRecords` + `partsUsage` + VAT, links `repairOrders`, appends verified `serviceRecords` to Vehicle Passport.

#### Garage Financing, Vehicle Loans, Matcher & Legacy Finance
- `GET /api/garage-financing/evidence` (`api/garage-financing/evidence.js`) | `garage|provider|admin` | Aggregates verified `repairOrders`, paid `invoices`, `bookings`, `serviceRecords` for a garage.
- `GET / POST /api/garage-financing` (`api/garage-financing/index.js`) | `GET` `garage|provider|admin`; `POST` `garage|admin` | Creates `garageFinancingApplications` + validated `financingDocuments` (`pending_verification`) + attaches platform evidence snapshot + notifies applicant.
- `GET / PATCH /api/garage-financing/:id` (`api/garage-financing/[id].js`) | `garage|provider|admin` | `upload_document`, `verify_document` (`admin|provider`), `submit`, `review_status` (7 statuses + notifications).
- `GET / POST /api/vehicle-loans` (`api/vehicle-loans/index.js`) | Any auth | Creates `vehicleLoanApplications` (reusing `vehicles`) + `vehicleOwnershipVerifications` (`pending`) + notifications.
- `GET / PATCH /api/vehicle-loans/:id` (`api/vehicle-loans/[id].js`) | Owner or `admin|provider` | `GET` returns structured Lender Handoff Summary; `PATCH` handles `upload_document`, `submit`, `verify_ownership` (`admin|provider`), `review_status` (8 statuses; blocks `Approved` without `ownershipVerified`).
- `POST /api/finance/calculate` (`api/finance/calculate.js`) | Public | Deterministic reducing-balance EMI calculation (`lib/validate.js`).
- `POST /api/matcher/evaluate` (`api/matcher/evaluate.js`) | Optional auth | Evaluates `financingProducts` & `insurancePolicies`; saves `matchingResults` if authenticated.
- `GET / POST / PUT / PATCH /api/matcher/profile` (`api/matcher/profile.js`) | Any auth | Upserts `financialProfiles`.
- `GET / DELETE /api/matcher/history` (`api/matcher/history.js`) | Any auth | Lists/deletes `matchingResults`.
- `GET / POST / PATCH /api/matcher/financing-products` & `/api/matcher/insurance-policies` | `GET` Public; `POST/PATCH` `provider|admin` | Manages matcher product/policy catalogs.
- `GET / POST /api/applications` (`api/applications/index.js`), `PATCH /api/applications/:id/status` (`api/applications/[id]/status.js`), `GET /api/provider/queue` (`api/provider/queue.js`), `PATCH /api/provider/applications/:id` (`api/provider/applications/[id].js`), `GET /api/providers` (`api/providers.js`) | Simulated Phase-2 applications & provider queue.

#### Insurance Lifecycle & Legacy Claims
- `GET / POST /api/insurance/policies` (`api/insurance/policies.js`) | `GET` Optional auth; `POST` Any auth | Returns 3-plan catalog + user's `userInsurancePolicies`; `POST` scans renewals <=30d and dispatches `insurance.renewal_reminder`.
- `GET / POST / PATCH /api/insurance/quotes` (`api/insurance/quotes.js`) | Any auth (`add_quotation`: `admin|provider`) | Quote requests reusing `vehicles`, partner offers, customer acceptance -> issues `userInsurancePolicies`.
- `GET / POST / PATCH /api/insurance/claims` (`api/insurance/claims.js`) | Any auth (`update_status`: `admin|provider`) | FNOL claim creation (`CLM-YYYY-XXXXXX`), photo/doc uploads, 7-stage status updates + notifications.
- `GET /api/insurance/compare`, `POST /api/insurance/quote`, `GET / POST /api/claims` | Legacy Phase-2 insurer comparison, stateless quote calculator, and `applications`-backed claims.

#### Payments (PayStation)
- `GET /api/payments` (`api/payments/index.js`) | Any auth | Paginated `payments` history (admin all, users own).
- `POST /api/payments/initiate` (`api/payments/initiate.js`) | Any auth + rate limit (20/min) | Duplicate-payment guard on `(targetId, purpose, status:'paid')`, initiates PayStation session, writes `payments`.
- `GET /api/payments/verify` (`api/payments/verify.js`) | Public | Server-to-server PayStation verify + `propagatePaidStatus` to `reservations`, `bookings`, `appointments`, `invoices`+`repairOrders`, `usedParts`, `applications` + `payment.verified` notification.
- `POST /api/payments/webhook` (`api/payments/webhook.js`) | Public IPN | Re-verifies transaction server-side with PayStation before updating DB.
- `POST /api/payments/simulate` (`api/payments/simulate.js`) | Public | Local sandbox checkout outcome simulator (`paid`/`failed`/`cancelled`).
- `POST /api/payments/refund` (`api/payments/refund.js`) | `admin|garage` | Calls `refundPayStationTransaction`, marks `payments.status = 'refunded'` + `auditLogs`.
- `GET /api/payments/receipt` (`api/payments/receipt.js`) | Owner or `admin` | Returns structured receipt JSON for an invoice.

#### Notifications, Vehicles, Inspections, AI, Health, SOS & Subscriptions
- `GET / PATCH /api/notifications` (`api/notifications/index.js`) | Any auth (`?all=true` `admin`) | Paginated delivery logs/inbox + mark read.
- `GET / PATCH /api/notifications/preferences` (`api/notifications/preferences.js`) | Any auth | Manages `notificationPreferences`.
- `GET / POST / PATCH /api/notifications/templates` (`api/notifications/templates.js`) | `admin` | Manages `notificationTemplates`.
- `POST /api/notifications/retry` (`api/notifications/retry.js`) | `admin` | Retries failed SMS/Email dispatch via `retryNotification`.
- `GET / POST / PATCH /api/vehicles` (`api/vehicles/index.js`) & `GET /api/vehicles/public-passport` (`api/vehicles/public-passport.js`) | Owner vehicle passport CRUD & public PII-stripped passport.
- `GET /api/digital-inspections/template`, `GET / POST /api/digital-inspections`, `GET / PATCH /api/digital-inspections/:id`, `GET / POST /api/digital-inspections/reports`, `GET /api/digital-inspections/export-pdf`, `GET / POST /api/inspections` | 150-point inspection lifecycle, PDF export, and legacy inspections.
- `POST /api/ai/extract`, `POST /api/ai/check`, `GET / PATCH /api/ai/flags/:id`, `POST /api/documents/sign` | Bilingual BRTA OCR extraction, chassis cross-check, human flag review, consent doc signing.
- `GET /api/health`, `GET / POST /api/health/dashboard`, `POST /api/health/ocr-odometer` | DB ping, predictive maintenance health dashboard, odometer OCR scan.
- `GET / POST / PATCH /api/sos` (`api/sos.js`) | Any auth (`garage|admin` all) | Roadside SOS dispatch + BulkSMSBD confirmation + live technician updates.
- `GET / POST / PATCH /api/subscriptions` (`api/subscriptions.js`) | Auth | Wash subscription plans & active membership management.

---

### 5. Frontend Pages & User Flows

All 52 `.astro` pages use `src/layouts/AppLayout.astro` (Tailwind CDN + Alpine.js + `/js/api.js`):

- **Public & Auth**: `/` (`index.astro` -> featured listings), `/login` (6 demo role quick-fill buttons; missing `mechanic`), `/register` (5 roles; missing `mechanic`), `/profile` (edit profile + request verification).
- **Marketplace & Dealers**: `/listings` (search/filter/compare), `/listing` (detail + reservation + inquiry + linked passport/150-pt inspection), `/compare`, `/my-listings`, `/storefront`, `/inventory`, `/leads`, `/staff` *(static stub)*, `/inquiries`, `/reservations`, `/used-parts` (bidding).
- **Customer & Workshop Ecosystem**:
  - `/garages` (`garages.astro`): Leaflet interactive map, geolocation + manual search fallback, radius/city/service/certified filters -> links to `/booking?garageId=...`.
  - `/booking` (`booking.astro`): Live slot/bay/mechanic picker (`/api/appointments/slots`) -> `POST /api/appointments` -> Google Calendar sync + auto `repairOrders` creation + PayStation deposit link.
  - `/workshop-portal` (`workshop-portal.astro`, `garage|mechanic|admin`): Repair Orders (9 stages, mechanic assignment, job card, labor hours, parts usage, internal notes, recommendations, manager review) + Calendar Schedule (re-sync/cancel) + Invoice Generator (`POST /api/workshop/invoices`).
  - `/customer-dashboard` (`customer-dashboard.astro`): Customer-safe Repair Progress (no internal notes), Appointments, Invoices (PayStation settlement link), Notification Inbox & Preferences.
  - `/garage` (single garage detail), `/garage-dashboard` *(legacy bookings + 4-digit SMS quotation gate)*, `/technician` (SOS technician dispatch), `/sos-dispatch` (customer SOS + OSM embed), `/subscriptions`.
- **Financing, Loans & Matcher**:
  - `/garage-financing` (`garage-financing.astro`): Auto-loaded verified platform evidence, draft/submit form, invoice attachment (`pending_verification`), admin/provider invoice verification & 7-stage status review.
  - `/vehicle-loans` (`vehicle-loans.astro`): Reuses registered vehicles, encumbrance checklist, applicant-submitted vs. independently verified panel, structured Lender Handoff Summary, admin/provider verification & 8-stage review.
  - `/matcher` (`matcher.astro`): 6-tab rule-based financing & insurance matcher, profile editor, history, provider catalog manager.
  - `/loan-calculator`, `/lenders`, `/finance-apply`, `/my-applications`, `/provider-queue`, `/provider-application`.
- **Insurance & Claims**:
  - `/insurance-hub` (`insurance-hub.astro`): Policy catalog & active policies/renewal alert trigger, quote request/partner offers/accept-to-issue-policy, FNOL claim submission (`CLM-*`) & 7-stage review.
  - Legacy Phase-2 pages: `/insurance-quote`, `/policies`, `/claim-prep`, `/renewals` *(static stub)*.
- **Payments**: `/payments` (PayStation checkout, history, printable receipt modal, admin/garage refund), `/payment-sandbox` (local simulator), `/payment-callback` (server-verified receipt).
- **Vehicle Passport, Inspections, Health & AI**: `/vehicle-passport` (owner + public PII-stripped mode), `/digital-inspection` (150-pt checklist, versioned reports, diff compare, PDF export), `/inspection-report` *(legacy)*, `/health-dashboard` (predictive maintenance + odometer OCR), `/ai-review` (browser Tesseract.js/PDF.js OCR + chassis check + admin flag review).
- **Admin Console**: `/admin-hub` (unified queues for garage financing, vehicle loans, insurance claims, notification logs + retry + template editor), `/admin-verify`, `/admin-moderation`, `/admin-users` (missing `mechanic` in role dropdown), `/admin-operations` (BRTA alerts & manual SMS), `/admin-audit`.
- **Non-HTML Routes**: `/sitemap.xml` (`src/pages/sitemap.xml.js`), `/ocr-assets-member-c/[member_c_language].traineddata.gz` (serves Tesseract `ben`/`eng` models).

#### Verified End-to-End Wired Flows
1. **Locator -> Booking -> Calendar Sync -> Workshop Portal -> Invoice -> PayStation -> Passport**: `/garages` -> `/booking` (`POST /api/appointments`) -> creates `appointments`, `calendarEvents`, `repairOrders`, `vehicleJobCards` + dispatches notifications -> `/workshop-portal` logs labor/parts & calls `POST /api/workshop/invoices` (creates `invoices` + verified `serviceRecords`) -> `/customer-dashboard` links to `/payments?purpose=service_invoice&targetId=...` -> PayStation verify marks `invoices.status = 'paid'` & `repairOrders.paymentStatus = 'paid'`.
2. **Workshop Activity -> Garage Financing**: `/garage-financing` fetches `GET /api/garage-financing/evidence` (live aggregation of `repairOrders`, paid `invoices`, `bookings`, `serviceRecords`) -> `POST /api/garage-financing` -> admin/provider verifies `financingDocuments` & advances status -> dispatches notification.
3. **Vehicles -> Vehicle-Backed Loans & Insurance**: `/vehicle-passport` (`vehicles`) -> reused in `/vehicle-loans` (ownership verification + lender handoff) and `/insurance-hub` (quote -> accept -> `userInsurancePolicies` -> renewal alerts & FNOL `insuranceClaims`).

---

### 6. External APIs & Integrations

| Service | Code Location | Required Env Var Names | Actual Status |
|---|---|---|---|
| **MongoDB** | `lib/db.js` | `MONGODB_URI` (or `MONGO_URI`), `MONGODB_DB` | **Live / Wired** (required for app operation). |
| **PayStation Payment Gateway** | `lib/paystation.js`, `api/payments/*` | `PAYSTATION_ENV`, `PAYSTATION_BASE_URL`, `PAYSTATION_MERCHANT_ID`, `PAYSTATION_PASSWORD`, `PAYSTATION_PAY_WITH_CHARGE`, `APP_URL` (`SITE_URL`) | **Live/Sandbox Wired** when `MERCHANT_ID` + `PASSWORD` set; falls back to **`local_sandbox_simulator`** (`/payment-sandbox`). |
| **BulkSMSBD (BulkBDSMS)** | `lib/smsHelper.js`, `lib/notifications/engine.js` | `BULKSMSBD_API_KEY`, `BULKSMSBD_SENDER_ID` | **Live Wired** (`https://bulksmsbd.net/api/smsapi`) when env vars set; otherwise **local simulation** (`simulated: true`). |
| **SMTP Email** | `lib/notifications/emailAdapter.js` | `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | **Live Wired** (raw Node `net`/`tls` SMTP client with STARTTLS & AUTH LOGIN) when env vars set; otherwise **`smtp_mock_sandbox`**. |
| **Google Calendar API v3** | `lib/googleCalendar.js` | `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET`, `GOOGLE_CALENDAR_REFRESH_TOKEN`, `GOOGLE_CALENDAR_ID` | **Live Wired** (OAuth2 refresh token + Events REST API) when env vars set; otherwise **`mock_sandbox_adapter`** (`gcal_mock_*`). |
| **Google Maps Platform** | `lib/googleMaps.js`, `api/garages/locator.js` | `GOOGLE_MAPS_API_KEY` | **Partially Wired**: Geocoding REST API is live when key is set; frontend map (`src/pages/garages.astro`) **always renders Leaflet + OpenStreetMap** tiles (never loads Google Maps JS SDK). |
| **Google Cloud Vision OCR** | `api/health/ocr-odometer.js` | `GOOGLE_VISION_API_KEY` | **Live Wired** (`vision.googleapis.com/v1/images:annotate`) when key is set; falls back to deterministic local simulation. |
| **Browser Document OCR** | `src/scripts/document-ocr-member-c.js`, `lib/vehicle-document-member-c.js` | None (local npm assets served via `/ocr-assets-member-c/*`) | **Live Local** (`tesseract.js` + `pdfjs-dist` in browser; regex parser server-side). |
| **Lender / Insurer Partners** | `lib/providerAdapter.js` | None | **Mocked / Simulated only** (`SimulatedProviderAdapter`, generates `SIM-*` refs). |
| **Document Storage** | `api/documents/sign.js`, `lib/fileValidation.js` | None | **Metadata / Base64 in MongoDB** (no external S3/GCS/Cloudinary upload). |

---

### 7. Reality Check: Implemented vs. Stubbed vs. Broken

#### Fully Functional (End-to-End UI + API + DB)
- Core JWT auth, registration, profile verification, admin user management, listing moderation, audit logging.
- Marketplace listings, search, compare, inquiries, reservations, and vehicle digital passport (owner + public PII-stripped).
- 150-point digital inspection workflow, versioned reports, historical comparison, and `pdfkit` PDF export.
- Rule-based financing & insurance matcher (`api/matcher/*`, `/matcher`).
- Predictive car health dashboard (`/health-dashboard`) and bilingual browser Tesseract/PDF.js document OCR (`/ai-review`).
- Geolocation workshop locator (Leaflet/OSM + Haversine + manual fallback), slot/bay/mechanic booking with double-booking prevention, auto-created repair orders, 9-stage workshop management portal, customer-safe progress view, and service invoice generation.
- Garage business financing (with live platform revenue evidence & invoice verification), vehicle-backed loan origination (with separate submitted vs. verified ownership/valuation & lender handoff), and insurance policy/quote/FNOL claim lifecycle.
- Centralized BulkBDSMS + SMTP notification engine (templates, preferences, deduplication, logs, retries).

#### Partial / Mocked
- **Static / Hardcoded Pages**: `src/pages/staff.astro` (hardcoded 2-row dealer staff list, 0 API calls) and `src/pages/renewals.astro` (static NCB card, 0 API calls).
- **Google Maps Frontend Rendering**: `src/pages/garages.astro` shows a `"Google Maps Platform"` badge when `GOOGLE_MAPS_API_KEY` is configured, but `renderMap()` only renders Leaflet/OSM tiles and never loads Google Maps JS.
- **Simulated External Providers**: `lib/providerAdapter.js` is permanently simulated; PayStation, BulkSMSBD, SMTP, Google Calendar, and Google Vision run in mock/sandbox fallback unless env vars are populated.
- **Legacy vs. New Overlap**: Four legacy subsystems remain active alongside newer replacements: `api/bookings/*` vs. `api/appointments/*` + `api/workshop/*`; `api/claims.js` vs. `api/insurance/claims.js`; `api/inspections.js` vs. `api/digital-inspections/*`; `api/insurance/policies.js` vs. `api/matcher/insurance-policies.js`.
- **Unused Backend Endpoints (no frontend caller)**: `api/applications/[id]/status.js`, `api/digital-inspections/template.js`, `api/health.js`, `api/payments/webhook.js` (IPN receiver). `complaints` collection is read in `api/admin/queue.js` with no writer endpoint.

#### Dead Code / Broken Wiring & Critical Security Bugs
1. **Broken — `api/subscriptions.js:34-40` + `src/pages/subscriptions.astro:79`**: `requireAuth(req, res)` executes *before* checking `req.query.plansOnly === 'true'`, causing unauthenticated requests to return `401` and crash with `ERR_HTTP_HEADERS_SENT`. PayStation link on line 56 also omits `targetId`, and `api/payments/verify.js` has no handler to mark subscriptions `paid`.
2. **Broken Wiring — `src/pages/used-parts.astro:84`**: "Pay Winning Bid" links to `/payments?purpose=garage_booking` without `targetId` instead of `purpose=spare_parts&targetId=<part._id>`, so winning part payments never mark `usedParts` as `paid`/`sold`.
3. **Broken Form Field — `src/pages/vehicle-loans.astro:40-46`**: Inputs labeled "Make / Model" and "Model & Year" bind to `form.make` and `form.model`; there is no input bound to `form.year` (stays `2022` on manual entry).
4. **Broken Badge — `src/pages/garage.astro:15`**: Hardcodes `"Certified Partner Garage"` even when `garage.verified === false`.
5. **Broken Role Lists in UI**: `src/pages/login.astro`, `src/pages/register.astro`, and `src/pages/admin-users.astro` omit the `'mechanic'` role (even though `lib/auth.js` and `lib/seed.js` include it). `src/pages/sitemap.xml.js` omits newer routes (`/matcher`, `/digital-inspection`, `/insurance-hub`, `/vehicle-loans`, `/garage-financing`).
6. **Critical Security — `api/payments/simulate.js`**: Public endpoint with no authentication and no check that PayStation is in simulator mode; any caller with an `invoiceNumber` can mark any payment `paid`.
7. **Critical Security — `api/bookings/[id].js`**: No ownership/garage check; any logged-in `buyer`/`seller`/`garage` can PATCH any booking to `completed` and forge a `verified` record in `serviceRecords`.
8. **Critical Security — `api/digital-inspections/index.js:54-56` & `reports.js:61-63`**: Unauthenticated `?vehicleId=<public>&status=draft` overrides `filter.status = 'submitted'` to leak draft inspections; `GET /api/digital-inspections/reports?inspectionId=...` lacks any auth check.
9. **Critical Security — `api/applications/[id]/status.js` & `api/vehicle-loans/[id].js`**: Applicants can self-approve their own legacy applications (`conditionally_approved`/`active`); `vehicle-loans` `PATCH(submit)` does not check `loan.status === 'Draft'`.
10. **Critical Security — Cross-Garage IDOR**: `garage`/`mechanic` role checks do not verify garage ownership in `api/appointments/[id].js`, `api/appointments/index.js` (mechanic), `api/quotations.js`, `api/workshop/orders/index.js` (`q.garageId` override & mechanic fallback `filter = {}`), `api/workshop/orders/[id].js`, `api/workshop/invoices/index.js`, and `api/payments/refund.js` (any `garage` can refund any payment).
11. **Bug — `api/payments/verify.js:138-140`**: In local simulator mode, every `GET /api/payments/verify` re-runs `propagatePaidStatus`, appending duplicate timeline/history entries on refresh.
12. **Minor Security — Unescaped `RegExp` & Public Listing Leak**: `api/listings/index.js`, `api/garages.js`, and `api/garages/locator.js` build unescaped `new RegExp(...)` from `city`/`make`; `GET /api/listings?status=pending_review` and `GET /api/compare?ids=...` expose unapproved listings without auth.
