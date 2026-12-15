# MotoSheba — MongoDB Atlas Database Schema & Collection Ownership

Database Name: `motosheba` (configured via `MONGODB_DB`, connection via `MONGODB_URI`).
All 51 existing collections, document shapes, `ObjectId` references, field names, and 80 indexes are preserved without destructive modifications.

## Collection Inventory, Ownership & Indexes

| Collection | Authoritative Module | Key Relationships | Indexes (Preserved) |
|---|---|---|---|
| `users` | `auth` / `admin` | Referenced by `userId`, `ownerId`, `sellerId`, `buyerId`, `customerId`, `applicantId`, `actorId` | `{ email: 1 }` (unique) |
| `profiles` | `auth` / `admin` | `userId` -> `users._id` (string) | `{ userId: 1 }` (unique) |
| `auditLogs` | `core/audit` | `actorId` -> `users._id` | `{ at: -1 }` |
| `listings` | `marketplace` | `sellerId` -> `users._id`; `chassisNo` links to `vehicles` | text(`title`, `description`, `make`, `model`), `{ make: 1, model: 1, price: 1 }`, `{ sellerId: 1, status: 1 }` |
| `inquiries` | `marketplace` | `listingId` -> `listings._id`, `buyerId`/`sellerId` -> `users._id` | `{ listingId: 1, buyerId: 1 }` |
| `reservations` | `marketplace` | `listingId` -> `listings._id`, `buyerId`/`sellerId` -> `users._id` | `{ listingId: 1, buyerId: 1 }` |
| `usedParts` | `marketplace` | `sellerId` -> `users._id` | `{ status: 1, createdAt: -1 }` |
| `vehicles` | `vehicles` | `ownerId` -> `users._id` | `{ ownerId: 1, createdAt: -1 }`, `{ registrationNumber: 1 }` (unique, sparse) |
| `serviceRecords` | `vehicles` / `workshop` | `vehicleId` -> `vehicles._id`, `garageId` -> `garages._id`, `bookingId` | `{ vehicleId: 1, serviceDate: -1 }` |
| `maintenanceBaselines` | `vehicles` | `vehicleId` -> `vehicles._id` | `{ vehicleId: 1 }` (unique) |
| `vehicleInspections` | `inspections` | `vehicleId` -> `vehicles._id`, `inspectorId` -> `users._id` | `{ vehicleId: 1, inspectionDate: -1 }` |
| `inspectionTemplates` | `inspections` | Referenced by `digitalInspections.templateVersion` | `{ version: 1 }` (unique) |
| `digitalInspections` | `inspections` | `vehicleId` -> `vehicles._id`, `inspectorId` -> `users._id` | `{ vehicleId: 1, inspectionDate: -1 }`, `{ inspectorId: 1, status: 1 }`, `{ referenceCode: 1 }` (unique, sparse) |
| `inspectionReports` | `inspections` | `inspectionId` -> `digitalInspections._id`, `vehicleId` -> `vehicles._id` | `{ reportId: 1 }` (unique), `{ inspectionId: 1, generatedAt: -1 }`, `{ vehicleId: 1, generatedAt: -1 }` |
| `garages` | `garages` | `ownerId` -> `users._id` | `{ city: 1 }` |
| `bookings` | `garages` | `garageId` -> `garages._id`, `buyerId` -> `users._id`, `vehicleId` | `{ garageId: 1, buyerId: 1 }` |
| `sosDispatches` | `garages` | `userId` -> `users._id` | `{ userId: 1, status: 1 }` |
| `subscriptions` | `garages` | `userId` -> `users._id` | `{ userId: 1, createdAt: -1 }` |
| `complaints` | `garages` | `raisedBy` -> `users._id`, `invoiceId` -> `invoices._id`, `garageId` | `{ raisedBy: 1, status: 1 }` |
| `serviceBays` | `appointments` | `garageId` -> `garages._id` | `{ garageId: 1, code: 1 }` (unique) |
| `mechanics` | `appointments` | `garageId` -> `garages._id`, `userId` -> `users._id` | `{ garageId: 1, userId: 1 }` |
| `appointments` | `appointments` | `garageId`, `customerId`, `bayId`, `mechanicId`, `vehicleId` | `{ garageId: 1, date: 1, startTime: 1 }`, `{ customerId: 1, createdAt: -1 }` |
| `calendarEvents` | `appointments` | `appointmentId` -> `appointments._id` | `{ appointmentId: 1 }` (unique, sparse) |
| `repairOrders` | `workshop` | `garageId`, `customerId`, `appointmentId`, `assignedMechanicId`, `vehicleId` | `{ garageId: 1, status: 1, createdAt: -1 }`, `{ customerId: 1, createdAt: -1 }`, `{ assignedMechanicId: 1, status: 1 }` |
| `vehicleJobCards` | `workshop` | `repairOrderId` -> `repairOrders._id` | `{ repairOrderId: 1 }` (unique) |
| `laborRecords` | `workshop` | `repairOrderId` -> `repairOrders._id` | `{ repairOrderId: 1, createdAt: -1 }` |
| `partsUsage` | `workshop` | `repairOrderId` -> `repairOrders._id` | `{ repairOrderId: 1, createdAt: -1 }` |
| `invoices` | `workshop` | `repairOrderId` -> `repairOrders._id`, `garageId`, `customerId` | `{ invoiceNumber: 1 }` (unique), `{ repairOrderId: 1 }`, `{ customerId: 1, createdAt: -1 }` |
| `wholesaleParts` | `workshop` (B2B) | Referenced by `partsPurchaseOrders.items` | `{ sku: 1 }` (unique), `{ category: 1, active: 1 }` |
| `partsPurchaseOrders` | `workshop` (B2B) | `garageId`, `repairOrderId` | `{ poNumber: 1 }` (unique), `{ garageId: 1, createdAt: -1 }`, `{ paymentStatus: 1, creditDueDate: 1 }` |
| `garageCreditAccounts` | `workshop` (B2B) | `garageId` -> `garages._id` | `{ garageId: 1 }` (unique) |
| `creditLedgerEntries` | `workshop` (B2B) | `garageId` -> `garages._id`, `poId` | `{ garageId: 1, createdAt: -1 }` |
| `payments` | `payments` | `userId`, `targetId` (polymorphic via `purpose`) | `{ invoiceNumber: 1 }` (unique), `{ userId: 1, createdAt: -1 }` |
| `notifications` | `notifications` | `userId`, `dedupeKey` | `{ dedupeKey: 1 }` (unique, sparse), `{ userId: 1, createdAt: -1 }` |
| `notificationTemplates` | `notifications` | Keyed by `eventKey` | `{ eventKey: 1 }` (unique) |
| `notificationPreferences` | `notifications` | `userId` -> `users._id` | `{ userId: 1 }` (unique) |
| `providers` | `finance` | Referenced by `applications.providerId` | `{ type: 1 }` |
| `applications` | `finance` | `applicantId` -> `users._id`, `providerId` -> `providers._id` | `{ applicantId: 1, type: 1 }`, `{ providerId: 1, status: 1 }` |
| `financialProfiles` | `finance` | `userId` -> `users._id` | `{ userId: 1 }` (unique) |
| `financingProducts` | `finance` | Referenced by `matchingResults` | `{ code: 1 }` (unique, sparse), `{ active: 1, institutionName: 1 }` |
| `insurancePolicies` | `finance` | Referenced by `matchingResults` | `{ code: 1 }` (unique, sparse), `{ active: 1, providerName: 1 }` |
| `matchingResults` | `finance` | `userId`, `vehicleRefId` | `{ userId: 1, createdAt: -1 }`, `{ vehicleRefId: 1 }` |
| `garageFinancingApplications` | `finance` | `garageId`, `applicantId` | `{ garageId: 1, createdAt: -1 }`, `{ status: 1, createdAt: -1 }` |
| `financingDocuments` | `finance` | `applicationId` -> `garageFinancingApplications._id` | `{ applicationId: 1, createdAt: -1 }` |
| `vehicleLoanApplications` | `finance` | `ownerId`, `vehicleId` | `{ ownerId: 1, createdAt: -1 }`, `{ vehicleId: 1, status: 1 }` |
| `vehicleOwnershipVerifications` | `finance` | `loanApplicationId` -> `vehicleLoanApplications._id` | `{ loanApplicationId: 1 }` (unique) |
| `insuranceQuotes` | `insurance` | `customerId`, `vehicleId` | `{ customerId: 1, createdAt: -1 }` |
| `insuranceClaims` | `insurance` | `customerId`, `vehicleId`, `policyNumber` | `{ claimNumber: 1 }` (unique), `{ customerId: 1, createdAt: -1 }` |
| `userInsurancePolicies` | `insurance` | `holderId`, `vehicleId` | `{ policyNumber: 1 }` (unique), `{ holderId: 1, renewalDate: 1 }` |
| `documents` | `documents` | `ownerId`, `applicationId` | `{ expiresAt: 1 }` (TTL `expireAfterSeconds: 0`) |
| `aiFlags` | `ai` | `ownerId`, `documentId`, `targetId` | `{ documentId: 1, reviewStatus: 1 }` |

## Data Integrity Rules
1. All `ObjectId` primary keys (`_id`) remain BSON `ObjectId`, while foreign keys stored as strings (e.g., `userId`, `garageId`, `vehicleId`) remain strings to match existing Atlas documents.
2. Indexes are created idempotently on startup (`ensure_indexes`) without dropping existing indexes.
3. No destructive schema migrations are performed.
