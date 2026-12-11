# Architecture — UK Deal Discovery & Price-Intelligence Platform

Status: **Proposal (Stage 1)**. Nothing in this document is implemented yet.
Scope and product rules: see [`../PRODUCT.md`](../PRODUCT.md).

Contents

1. System architecture
2. Database ERD & relationships
3. Proposed Prisma schema
4. Folder structure
5. API structure
6. Retailer adapter architecture
7. Pricing & deal engine (deterministic calculations)
8. Background-job architecture
9. Authentication & authorisation
10. Affiliate tracking architecture
11. Testing strategy
12. Deployment strategy
13. Implementation roadmap
14. Risks & open decisions

---

## 1. System architecture

A **single Next.js (App Router) application** with strict internal module
boundaries — a "modular monolith". This is the right size for one team on Vercel:
one deploy, one database, no network hops between services. Boundaries are
enforced with ESLint `no-restricted-imports` rules so modules can be extracted
later if ever needed.

```
                         ┌───────────────────────────────────────────────────────────┐
  Browser / crawler ───► │  Next.js on Vercel                                        │
                         │                                                           │
                         │  PRESENTATION                                             │
                         │   app/(public)   Server Components, ISR, minimal JS       │
                         │   app/admin      Server Components + Server Actions       │
                         │   app/go/[code]  outbound redirect (click tracking)       │
                         │   app/api/*      Route Handlers (cron, alerts, health)    │
                         │            │                                              │
                         │            ▼  (only via service interfaces)               │
                         │  APPLICATION SERVICES  src/server/services/*              │
                         │   deals · products · catalogue · alerts · admin · search  │
                         │            │                                              │
                         │   ┌────────┼──────────┬───────────┬──────────┬─────────┐  │
                         │   ▼        ▼          ▼           ▼          ▼         ▼  │
                         │ pricing  deal-     retailers  affiliate  notifica-  analy-│
                         │ engine   engine    (adapters) tracking   tions      tics  │
                         │ (pure)   (pure)       │                    │              │
                         │            │          │                    │              │
                         │            ▼          ▼                    ▼              │
                         │  DATA ACCESS  src/server/db (Prisma client + repositories)│
                         └────────────┬──────────┬────────────────────┬──────────────┘
                                      │          │                    │
                           ┌──────────▼───┐  ┌───▼──────────────┐  ┌──▼────────────┐
                           │ PostgreSQL   │  │ Retailer APIs /  │  │ Email provider│
                           │ (Neon etc.)  │  │ affiliate feeds  │  │ (TBD)         │
                           └──────────────┘  └──────────────────┘  └───────────────┘
  GitHub Actions ──► /api/cron/*  (import · price refresh · detect · expire · alerts · X)
      Redis (Upstash, optional) ──► rate limiting, locks, cache
```

### Layer rules

| Layer             | Location                    | May depend on                                   | Must NOT depend on                     |
| ----------------- | --------------------------- | ----------------------------------------------- | -------------------------------------- |
| UI (public/admin) | `src/app`, `src/components` | services, `lib`                                 | Prisma, adapters                       |
| Services          | `src/server/services`       | engines, db, adapters, affiliate, notifications | React / Next UI                        |
| Pricing engine    | `src/server/pricing`        | `lib/money` only                                | db, network, clock (time is passed in) |
| Deal engine       | `src/server/deals/engine`   | pricing engine, `lib`                           | db, network, AI                        |
| Retailer adapters | `src/server/retailers`      | `lib`, Zod                                      | db (they return plain data)            |
| Jobs              | `src/server/jobs`           | services                                        | UI                                     |
| Data access       | `src/server/db`             | Prisma                                          | everything above                       |

Key principles:

- **Pure engines.** Pricing and deal logic are pure TypeScript functions that take
  data in and return results — no DB, no `Date.now()`, no randomness. This makes
  them deterministic and exhaustively unit-testable.
- **Money as integers.** All prices stored as integer minor units (pence) with an
  ISO currency code. No floats in money arithmetic. Percentages stored as basis
  points (1% = 100 bps) where persisted.
- **Server-first rendering.** Public pages are React Server Components with
  ISR/tag-based revalidation. Client components only for genuinely interactive bits
  (search filters, alert form, price chart).
- **`server-only` imports.** Everything in `src/server` imports `server-only`, so
  secrets and Prisma can never leak into client bundles.
- **Validate at every boundary** with Zod: env vars, adapter output, form input,
  route params, query strings, cron payloads.

---

## 2. Database ERD & relationships

```
                               ┌────────────┐
                               │  Category  │──┐ parentId (self: tree)
                               └─────┬──────┘◄─┘
                                     │ 1
                                     │ *
  ┌────────────┐ 1            * ┌────┴───────┐ 1           * ┌────────────────┐
  │  Retailer  │───────────────►│  Product   │──────────────►│ ProductVariant │
  └─┬───┬───┬──┘                └─┬───┬───┬──┘               └───────┬────────┘
    │   │   │                     │   │   │ 1                        │ 1
    │   │   │                     │   │   │ *                        │ *
    │   │   │                     │   │ ┌─▼──────────┐ * 1 ┌─────┐  ┌▼─────────────┐
    │   │   │                     │   │ │ ProductTag │────►│ Tag │  │ PriceHistory │
    │   │   │                     │   │ └────────────┘     └──▲──┘  └──────────────┘
    │   │   │ 1                   │ 1 │                        │ 1   (also → Product,
    │   │   │ *                   │ * │                        │ *    → ImportRun)
    │   │   │  (denormalised)   ┌─▼───┴──────┐ 1       * ┌─────┴───┐
    │   │   └──────────────────►│    Deal    │──────────►│ DealTag │
    │   │                       └─┬───┬───┬──┘           └─────────┘
    │   │ 1                       │ 1 │   │ *
    │   │ *                       │ * │   │ reviewedBy 0..1
    │   │   ┌──────────┐ 0..1     │   │   ▼
    │   └──►│  Coupon  │◄─────────┘   │  ┌──────┐ 1        * ┌───────┐ 1     * ┌──────────────┐
    │       └──────────┘              │  │ User │───────────►│ Alert │────────►│ Notification │
    │ 1                               │  └──┬───┘            └───────┘         └──────────────┘
    │ *                               │ *   │ 0..1            filters (all optional):   ▲ *
  ┌─▼─────────────┐ 1          *  ┌───▼───┐ │                 keyword, Product,         │ 1
  │ AffiliateLink │──────────────►│ Click │◄┘                 Category, Retailer    User─┘
  └───────────────┘               └───────┘                                 (+ Deal 0..1)
   (→ Product 0..1, → Deal 0..1)   (→ Deal/Product 0..1, anonymous allowed)

 Supporting tables (not in the original entity list, recommended):
   Account / Session / Verification ──► User           (Better Auth; RateLimit standalone)
   ImportRun ──► Retailer                              (job observability)
   AuditLog  ──► User                                  (admin action trail)
```

### Relationship explanations

- **Retailer 1—\* Product.** A `Product` row is _one retailer's listing_ of an item,
  uniquely identified by `(retailerId, externalId)`. This matches the required
  product fields (retailer, external ID, product URL, current price) and makes
  every adapter import a simple idempotent upsert.
- **Product 1—\* ProductVariant.** Colour/size/storage options under a listing.
  Every product gets at least one variant (a "default" variant) so price history
  always has a consistent anchor. Variants have their own external ID and price.
- **ProductVariant 1—\* PriceHistory.** Append-only price observations
  (price, availability, observed time, source run). Also carries `productId`
  (denormalised) for fast per-product queries. Rows are only written when the
  price/availability changes, plus one daily "heartbeat" row so the engine can
  distinguish "unchanged" from "not observed".
- **Product — denormalised price snapshot.** `Product.currentPrice`,
  `previousPrice`, `lowestPrice`, `highestPrice`, `avg30Price` etc. are a
  _cache_ of the pricing engine's output for the default variant, recomputed on
  each import. The source of truth is always `PriceHistory`.
- **Category 1—\* Product**, with `Category.parentId` forming a tree
  (Electronics › Audio › Headphones).
- **Product 1—\* Deal.** A deal is a _time-bounded editorial event_ about a
  product at a price. It snapshots the prices and computed metrics at detection
  time (so a published deal remains explainable even after prices move) and
  carries a workflow `status`. A product can have many deals over its lifetime,
  but at most one _active_ (pending/approved/published) deal per variant —
  enforced in the service layer and by a partial unique index.
- **Deal → Retailer** is denormalised (`retailerId`) for fast retailer-page queries.
- **Tag \*—\* Product / Deal** through the explicit join tables `ProductTag` and
  `DealTag` (explicit so we can store `source` = manual/rule/ai and timestamps).
- **Coupon → Retailer** (required) and optionally → **Deal**; a coupon can be
  retailer-wide or specific to one deal.
- **AffiliateLink** is the _only_ place outbound retailer URLs are stored for
  redirecting. It belongs to a Retailer and optionally a Product/Deal, and has a
  short opaque `code` used in `/go/[code]`.
- **Click → AffiliateLink** (required), optionally → Deal, Product and User.
  Anonymous clicks are allowed; IPs are stored only as salted hashes.
- **User 1—\* Alert 1—\* Notification.** An alert has optional filters
  (keyword, product, category, retailer) plus `maxPrice`. A Notification is
  one delivery attempt to a user, optionally linked to the alert and deal that
  triggered it — this gives us dedupe ("don't notify twice for the same
  deal/alert") and an audit trail.
- **User → Deal (reviewedBy)** records who approved/rejected a deal.

---

## 3. Proposed Prisma schema

> **Implemented in Stage 3.** [`prisma/schema.prisma`](../prisma/schema.prisma) and
> `prisma/migrations/` are now the source of truth; the listing below is the original
> proposal. Differences made during implementation:
>
> - **Prisma 7:** `prisma-client` generator writing to `src/generated/prisma` (git-ignored,
>   generated on `postinstall`); connection URLs live in `prisma.config.ts`, not the schema;
>   the runtime uses the `@prisma/adapter-pg` driver adapter.
> - `Deal.variantId` is **required** (every product has a default variant), and
>   `Deal.referenceType` is an enum (`ReferencePriceType`). `ImportRun.jobType` is an enum.
> - All timestamps are `timestamptz`; explicit `onDelete` behaviour on every relation.
> - Raw-SQL rules in the initial migration: CHECK constraints (non-negative pence, ISO
>   currency format, rating 0–5, trust score 0–100, `saving = reference − deal price`,
>   discount 0–10 000 bps, score 0–100, alert needs a keyword/product/category, category
>   not its own parent), plus partial unique indexes for **one default variant per
>   product** and **one active deal per variant**.
> - Full-text search indexes were added in Stage 12 (see §5, Search).

```prisma
generator client {
  provider = "prisma-client-js"
  previewFeatures = ["fullTextSearchPostgres"]
}

datasource db {
  provider  = "postgresql"
  url       = env("DATABASE_URL")        // pooled
  directUrl = env("DATABASE_URL_UNPOOLED") // migrations
}

// ───────────── Enums ─────────────

enum Role               { USER EDITOR ADMIN }
enum Availability       { IN_STOCK LOW_STOCK OUT_OF_STOCK PREORDER DISCONTINUED UNKNOWN }
enum DealStatus         { DETECTED PENDING_REVIEW APPROVED PUBLISHED REJECTED EXPIRED REMOVED }
enum DealSource         { ENGINE MANUAL }
enum RetailerStatus     { ACTIVE PAUSED DISABLED }
enum IntegrationType    { MOCK AFFILIATE_FEED RETAILER_API MERCHANT_FEED MANUAL }
enum TagSource          { MANUAL RULE AI }
enum NotificationChannel{ EMAIL IN_APP }
enum NotificationStatus { PENDING SENT FAILED SKIPPED }
enum ImportRunStatus    { RUNNING SUCCEEDED PARTIAL FAILED }

// ───────────── Users & auth (Auth.js-compatible) ─────────────

model User {
  id            String    @id @default(cuid())
  email         String    @unique
  emailVerified DateTime?
  name          String?
  image         String?
  role          Role      @default(USER)
  createdAt     DateTime  @default(now())
  updatedAt     DateTime  @updatedAt

  accounts      Account[]
  sessions      Session[]
  alerts        Alert[]
  notifications Notification[]
  clicks        Click[]
  reviewedDeals Deal[]     @relation("DealReviewer")
  auditLogs     AuditLog[]
}

model Account {            // OAuth accounts (Auth.js)
  id                String  @id @default(cuid())
  userId            String
  type              String
  provider          String
  providerAccountId String
  refresh_token     String? @db.Text
  access_token      String? @db.Text
  expires_at        Int?
  token_type        String?
  scope             String?
  id_token          String? @db.Text
  session_state     String?
  user              User    @relation(fields: [userId], references: [id], onDelete: Cascade)
  @@unique([provider, providerAccountId])
}

model Session {
  id           String   @id @default(cuid())
  sessionToken String   @unique
  userId       String
  expires      DateTime
  user         User     @relation(fields: [userId], references: [id], onDelete: Cascade)
}

model VerificationToken {
  identifier String
  token      String   @unique
  expires    DateTime
  @@unique([identifier, token])
}

// ───────────── Catalogue ─────────────

model Retailer {
  id              String          @id @default(cuid())
  slug            String          @unique
  name            String
  websiteUrl      String
  logoUrl         String?
  description     String?
  status          RetailerStatus  @default(ACTIVE)
  adapterKey      String          // e.g. "mock", "awin-feed" — selects the adapter
  integrationType IntegrationType
  adapterConfig   Json?           // non-secret config only; secrets live in env
  trustScore      Int             @default(50)   // 0–100, admin-set, used by deal engine
  deliveryInfo    String?
  createdAt       DateTime        @default(now())
  updatedAt       DateTime        @updatedAt

  products        Product[]
  deals           Deal[]
  coupons         Coupon[]
  affiliateLinks  AffiliateLink[]
  alerts          Alert[]
  importRuns      ImportRun[]
}

model Category {
  id          String     @id @default(cuid())
  slug        String     @unique
  name        String
  description String?
  parentId    String?
  parent      Category?  @relation("CategoryTree", fields: [parentId], references: [id])
  children    Category[] @relation("CategoryTree")
  sortOrder   Int        @default(0)
  createdAt   DateTime   @default(now())
  updatedAt   DateTime   @updatedAt

  products    Product[]
  alerts      Alert[]
  @@index([parentId])
}

model Product {
  id            String       @id @default(cuid())
  retailerId    String
  externalId    String       // retailer's own ID (SKU/ASIN/etc.)
  slug          String       @unique
  title         String
  brand         String?
  model         String?
  gtin          String?      // EAN/UPC — future cross-retailer matching
  description   String?      @db.Text
  imageUrl      String?
  productUrl    String       // canonical retailer page (never linked directly — see AffiliateLink)
  categoryId    String?
  currency      String       @default("GBP") @db.Char(3)
  availability  Availability @default(UNKNOWN)
  rating        Decimal?     @db.Decimal(3, 2)
  reviewCount   Int?
  isActive      Boolean      @default(true)

  // Denormalised pricing snapshot (cache of pricing engine output; source of truth = PriceHistory)
  currentPrice   Int?        // pence
  previousPrice  Int?
  lowestPrice    Int?
  highestPrice   Int?
  avg7Price      Int?
  avg30Price     Int?
  avg90Price     Int?
  priceUpdatedAt DateTime?

  lastSeenAt    DateTime?    // last time the adapter returned this product
  createdAt     DateTime     @default(now())
  updatedAt     DateTime     @updatedAt

  retailer       Retailer        @relation(fields: [retailerId], references: [id])
  category       Category?       @relation(fields: [categoryId], references: [id])
  variants       ProductVariant[]
  priceHistory   PriceHistory[]
  deals          Deal[]
  tags           ProductTag[]
  affiliateLinks AffiliateLink[]
  alerts         Alert[]
  clicks         Click[]

  @@unique([retailerId, externalId])
  @@index([categoryId])
  @@index([brand, model])
  @@index([gtin])
}

model ProductVariant {
  id           String       @id @default(cuid())
  productId    String
  externalId   String
  name         String       // "Default", "Black / 256GB"
  attributes   Json?        // { colour: "Black", storage: "256GB" }
  isDefault    Boolean      @default(false)
  currentPrice Int?
  availability Availability @default(UNKNOWN)
  createdAt    DateTime     @default(now())
  updatedAt    DateTime     @updatedAt

  product      Product        @relation(fields: [productId], references: [id], onDelete: Cascade)
  priceHistory PriceHistory[]
  deals        Deal[]

  @@unique([productId, externalId])
}

model PriceHistory {
  id           String       @id @default(cuid())
  productId    String       // denormalised for fast per-product queries
  variantId    String
  price        Int          // pence
  currency     String       @db.Char(3)
  availability Availability
  observedAt   DateTime
  importRunId  String?

  product      Product        @relation(fields: [productId], references: [id], onDelete: Cascade)
  variant      ProductVariant @relation(fields: [variantId], references: [id], onDelete: Cascade)
  importRun    ImportRun?     @relation(fields: [importRunId], references: [id])

  @@index([variantId, observedAt])
  @@index([productId, observedAt])
}

// ───────────── Deals ─────────────

model Deal {
  id              String      @id @default(cuid())
  slug            String      @unique
  productId       String
  variantId       String?
  retailerId      String      // denormalised
  status          DealStatus  @default(DETECTED)
  source          DealSource  @default(ENGINE)

  title           String
  summary         String?
  description     String?     @db.Text
  imageUrl        String?
  isFeatured      Boolean     @default(false)

  // Snapshot at detection (explainability — never recomputed silently)
  dealPrice        Int
  referencePrice   Int         // price the saving is measured against
  referenceType    String      // "PREVIOUS" | "AVG_30" | "AVG_90"
  savingAmount     Int
  discountBps      Int         // 2500 = 25.00%
  historicalLow    Int?
  avg30Price       Int?
  avg90Price       Int?
  score            Int         // 0–100 deterministic score
  scoreBreakdown   Json        // per-rule contributions + reasons
  engineVersion    String      // e.g. "deal-engine@1"

  detectedAt      DateTime    @default(now())
  reviewedAt      DateTime?
  reviewedById    String?
  rejectionReason String?
  publishedAt     DateTime?
  expiresAt       DateTime?
  expiredAt       DateTime?
  createdAt       DateTime    @default(now())
  updatedAt       DateTime    @updatedAt

  product        Product         @relation(fields: [productId], references: [id])
  variant        ProductVariant? @relation(fields: [variantId], references: [id])
  retailer       Retailer        @relation(fields: [retailerId], references: [id])
  reviewedBy     User?           @relation("DealReviewer", fields: [reviewedById], references: [id])
  tags           DealTag[]
  coupons        Coupon[]
  affiliateLinks AffiliateLink[]
  clicks         Click[]
  notifications  Notification[]

  @@index([status, publishedAt])
  @@index([retailerId, status])
  @@index([productId, status])
  // + raw-SQL partial unique index in migration:
  //   UNIQUE (variantId) WHERE status IN ('DETECTED','PENDING_REVIEW','APPROVED','PUBLISHED')
}

model Coupon {
  id          String    @id @default(cuid())
  retailerId  String
  dealId      String?
  code        String?   // null for "no code needed" offers
  title       String
  description String?
  terms       String?   @db.Text
  validFrom   DateTime?
  validUntil  DateTime?
  isActive    Boolean   @default(true)
  createdAt   DateTime  @default(now())
  updatedAt   DateTime  @updatedAt

  retailer    Retailer  @relation(fields: [retailerId], references: [id])
  deal        Deal?     @relation(fields: [dealId], references: [id])
  @@index([retailerId, isActive])
}

// ───────────── Tags ─────────────

model Tag {
  id        String       @id @default(cuid())
  slug      String       @unique
  name      String
  createdAt DateTime     @default(now())
  products  ProductTag[]
  deals     DealTag[]
}

model ProductTag {
  productId String
  tagId     String
  source    TagSource @default(MANUAL)
  createdAt DateTime  @default(now())
  product   Product   @relation(fields: [productId], references: [id], onDelete: Cascade)
  tag       Tag       @relation(fields: [tagId], references: [id], onDelete: Cascade)
  @@id([productId, tagId])
  @@index([tagId])
}

model DealTag {
  dealId    String
  tagId     String
  source    TagSource @default(MANUAL)
  createdAt DateTime  @default(now())
  deal      Deal      @relation(fields: [dealId], references: [id], onDelete: Cascade)
  tag       Tag       @relation(fields: [tagId], references: [id], onDelete: Cascade)
  @@id([dealId, tagId])
  @@index([tagId])
}

// ───────────── Affiliate & clicks ─────────────

model AffiliateLink {
  id             String   @id @default(cuid())
  code           String   @unique   // short opaque id used in /go/[code]
  retailerId     String
  productId      String?
  dealId         String?
  destinationUrl String   // fully-built outbound URL (validated against retailer allow-list)
  network        String?  // "awin", "cj", "direct", "mock"
  isActive       Boolean  @default(true)
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt

  retailer       Retailer @relation(fields: [retailerId], references: [id])
  product        Product? @relation(fields: [productId], references: [id])
  deal           Deal?    @relation(fields: [dealId], references: [id])
  clicks         Click[]
  @@index([productId])
  @@index([dealId])
}

model Click {
  id              String        @id @default(cuid())
  affiliateLinkId String
  dealId          String?
  productId       String?
  userId          String?
  ipHash          String?       // salted SHA-256, never raw IP
  userAgent       String?
  referrer        String?
  placement       String?       // "deal-page-cta", "listing-card", ...
  isBot           Boolean       @default(false)
  createdAt       DateTime      @default(now())

  affiliateLink   AffiliateLink @relation(fields: [affiliateLinkId], references: [id])
  deal            Deal?         @relation(fields: [dealId], references: [id])
  product         Product?      @relation(fields: [productId], references: [id])
  user            User?         @relation(fields: [userId], references: [id])
  @@index([createdAt])
  @@index([dealId, createdAt])
  @@index([affiliateLinkId, createdAt])
}

// ───────────── Alerts & notifications ─────────────

model Alert {
  id              String    @id @default(cuid())
  userId          String
  keyword         String?
  productId       String?
  categoryId      String?
  retailerId      String?
  maxPrice        Int?      // pence
  minDiscountBps  Int?
  isActive        Boolean   @default(true)
  lastTriggeredAt DateTime?
  createdAt       DateTime  @default(now())
  updatedAt       DateTime  @updatedAt

  user          User           @relation(fields: [userId], references: [id], onDelete: Cascade)
  product       Product?       @relation(fields: [productId], references: [id])
  category      Category?      @relation(fields: [categoryId], references: [id])
  retailer      Retailer?      @relation(fields: [retailerId], references: [id])
  notifications Notification[]
  @@index([isActive])
  @@index([productId])
  // Zod + service rule: at least one of keyword/productId/categoryId required
}

model Notification {
  id        String              @id @default(cuid())
  userId    String
  alertId   String?
  dealId    String?
  channel   NotificationChannel
  status    NotificationStatus  @default(PENDING)
  subject   String
  body      String              @db.Text
  dedupeKey String              @unique  // e.g. `${alertId}:${dealId}` — prevents duplicates
  attempts  Int                 @default(0)
  lastError String?
  sentAt    DateTime?
  readAt    DateTime?
  createdAt DateTime            @default(now())

  user      User   @relation(fields: [userId], references: [id], onDelete: Cascade)
  alert     Alert? @relation(fields: [alertId], references: [id], onDelete: SetNull)
  deal      Deal?  @relation(fields: [dealId], references: [id], onDelete: SetNull)
  @@index([status, createdAt])
}

// ───────────── Operations ─────────────

model ImportRun {
  id           String          @id @default(cuid())
  retailerId   String
  jobType      String          // "catalogue-import" | "price-refresh"
  status       ImportRunStatus @default(RUNNING)
  cursor       String?         // resume point for chunked imports
  itemsSeen    Int             @default(0)
  itemsUpserted Int            @default(0)
  itemsFailed  Int             @default(0)
  errorSample  Json?
  startedAt    DateTime        @default(now())
  finishedAt   DateTime?

  retailer     Retailer        @relation(fields: [retailerId], references: [id])
  priceHistory PriceHistory[]
  @@index([retailerId, startedAt])
}

model AuditLog {
  id         String   @id @default(cuid())
  actorId    String?
  action     String   // "deal.approve", "deal.expire", ...
  entityType String
  entityId   String
  diff       Json?
  createdAt  DateTime @default(now())
  actor      User?    @relation(fields: [actorId], references: [id])
  @@index([entityType, entityId])
}
```

Notes:

- `Product.affiliateUrl` from the spec is deliberately **not** a column on Product:
  it is represented by `AffiliateLink` (see §10), so there is one central place for
  outbound URLs.
- Full-text search (Stage 12): an immutable SQL function `product_search_document(title,
brand, model, description)` with a GIN expression index, plus a `pg_trgm` GIN index on
  `lower(title)`, added via raw SQL migration. No extra column, so Prisma's schema is unchanged.
- `PriceHistory` is the only high-volume table. Writing on change + daily heartbeat
  keeps it modest; monthly range partitioning can be added later without app changes.

---

## 4. Folder structure

```
/
├── PRODUCT.md
├── docs/
│   ├── ARCHITECTURE.md
│   └── adr/                         # architecture decision records (one per decision)
├── prisma/
│   ├── schema.prisma
│   ├── migrations/
│   └── seed.ts                      # minimal reference data (categories, mock retailer)
├── public/                          # original brand assets only
├── src/
│   ├── app/
│   │   ├── (public)/
│   │   │   ├── layout.tsx
│   │   │   ├── page.tsx                     # /
│   │   │   ├── deals/page.tsx               # /deals
│   │   │   ├── deals/[slug]/page.tsx        # /deals/[slug]
│   │   │   ├── categories/[slug]/page.tsx
│   │   │   ├── retailers/[slug]/page.tsx
│   │   │   ├── search/page.tsx
│   │   │   ├── alerts/page.tsx
│   │   │   └── (legal)/{privacy,terms,affiliate-disclosure}/page.tsx
│   │   ├── admin/
│   │   │   ├── layout.tsx                   # role guard + admin shell
│   │   │   ├── page.tsx                     # overview metrics
│   │   │   ├── deals/{page.tsx,[id]/page.tsx,actions.ts}
│   │   │   ├── products/{page.tsx,[id]/page.tsx}      # incl. price history inspector
│   │   │   ├── retailers/ categories/ users/ alerts/ clicks/ imports/
│   │   ├── go/[code]/route.ts               # outbound redirect + click tracking
│   │   ├── api/
│   │   │   ├── auth/[...all]/route.ts
│   │   │   ├── cron/{import,refresh-prices,detect-deals,expire-deals,process-alerts,send-notifications}/route.ts
│   │   │   ├── alerts/route.ts, alerts/[id]/route.ts
│   │   │   ├── search/route.ts              # (optional JSON API for client filters)
│   │   │   └── health/route.ts
│   │   ├── sitemap.ts
│   │   ├── robots.ts
│   │   ├── layout.tsx
│   │   └── not-found.tsx / error.tsx
│   ├── components/
│   │   ├── ui/                      # design-system primitives (Button, Card, Badge…)
│   │   ├── public/                  # DealCard, PriceBlock, PriceHistoryChart, Breadcrumbs…
│   │   └── admin/                   # DataTable, DealReviewPanel, MetricsCard…
│   ├── server/                      # server-only code (imports 'server-only')
│   │   ├── db/
│   │   │   ├── client.ts            # Prisma singleton
│   │   │   └── repositories/        # product.repo.ts, deal.repo.ts, price-history.repo.ts…
│   │   ├── services/                # use-cases orchestrating engines + repos
│   │   │   ├── catalogue.service.ts
│   │   │   ├── ingestion.service.ts # adapter output → upsert + price history
│   │   │   ├── deal.service.ts      # detection, workflow transitions
│   │   │   ├── search.service.ts
│   │   │   ├── alert.service.ts
│   │   │   └── admin-metrics.service.ts
│   │   ├── pricing/                 # PURE: stats, averages, change %
│   │   │   ├── price-stats.ts
│   │   │   └── price-stats.test.ts
│   │   ├── deals/
│   │   │   ├── engine/              # PURE: rules, scoring, thresholds
│   │   │   │   ├── rules.ts  score.ts  config.ts  engine.test.ts
│   │   │   └── workflow.ts          # allowed status transitions (state machine)
│   │   ├── retailers/
│   │   │   ├── types.ts             # RetailerAdapter interface, NormalisedProduct
│   │   │   ├── schemas.ts           # Zod schemas for adapter output
│   │   │   ├── registry.ts          # adapterKey → factory
│   │   │   ├── contract.test-kit.ts # shared contract tests every adapter must pass
│   │   │   └── adapters/
│   │   │       └── mock/            # MockRetailerAdapter (+ fixtures)
│   │   ├── affiliate/               # link builder, URL allow-list, click recorder
│   │   ├── notifications/           # Notifier interface, email provider, templates
│   │   ├── analytics/               # click aggregation, bot detection
│   │   ├── jobs/                    # job handlers, locking, run bookkeeping
│   │   ├── auth/                    # Better Auth config, requireRole(), session helpers
│   │   ├── rate-limit/              # RateLimiter interface (memory / Upstash)
│   │   └── env.ts                   # Zod-validated environment
│   ├── lib/                         # isomorphic, dependency-free helpers
│   │   ├── money.ts                 # pence ↔ display, bps maths
│   │   ├── slug.ts
│   │   ├── seo.ts                   # metadata + JSON-LD builders
│   │   └── validation/              # shared Zod schemas (search params, alert form)
│   └── proxy.ts                     # (Next 16 "proxy", formerly middleware) admin route gating, security headers
├── tests/
│   ├── e2e/                         # Playwright specs
│   ├── integration/                 # Vitest against a real Postgres
│   └── fixtures/
├── .github/workflows/ci.yml
├── .env.example                     # names only, no values
├── next.config.ts  tailwind/postcss config  tsconfig.json
├── vitest.config.ts  playwright.config.ts
└── package.json
```

Unit tests are colocated (`*.test.ts`); integration and E2E tests live in `tests/`.

---

## 5. API structure

The app favours **Server Components for reads** and **Server Actions for admin
mutations**, so there is little need for a large JSON API. Route Handlers exist
where an HTTP endpoint is genuinely required.

| Endpoint                       | Method     | Auth                 | Purpose                               |
| ------------------------------ | ---------- | -------------------- | ------------------------------------- |
| `/go/[code]`                   | GET / HEAD | public, rate-limited | Record click, 302 to retailer         |
| `/api/auth/[...all]`           | *          | —                    | Better Auth                           |
| `/api/search`                  | GET        | public, rate-limited | JSON search for client-side filter UI |
| `/api/cron/import`             | POST       | `CRON_SECRET`        | Catalogue import per retailer         |
| `/api/cron/refresh-prices`     | POST       | `CRON_SECRET`        | Price refresh                         |
| `/api/cron/detect-deals`       | POST       | `CRON_SECRET`        | Run deal engine                       |
| `/api/cron/expire-deals`       | POST       | `CRON_SECRET`        | Expire stale deals                    |
| `/api/cron/process-alerts`     | POST       | `CRON_SECRET`        | Match alerts → in-app notifications   |
| `/api/cron/post-social`        | POST       | `CRON_SECRET`        | Post big drops / price errors to X    |
| `/api/cron/send-notifications` | POST       | `CRON_SECRET`        | _Future:_ deliver queued emails       |
| `/api/health`                  | GET        | public               | Liveness + DB check                   |
| `/api/v1/*`                    | —          | API key              | _Future_ public/partner API           |

### Admin dashboard (implemented in Stage 9)

| Page                       | Who         | What                                                                                                                 |
| -------------------------- | ----------- | -------------------------------------------------------------------------------------------------------------------- |
| `/admin`                   | EDITOR+     | Counts (deals by status, products, retailers, users, alerts, 7-day clicks), recent imports and audit                 |
| `/admin/deals`             | EDITOR+     | Filter by status, search title/brand, paginate                                                                       |
| `/admin/deals/[id]`        | EDITOR+     | Snapshot figures, engine reasons and score breakdown, 180-day price chart and stats, actions, edit form, audit trail |
| `/admin/products`, `/[id]` | EDITOR+     | Search, active/delisted filter; variants, price chart, every observation, the product's deals                        |
| `/admin/retailers`         | ADMIN edits | Status (active/paused/disabled) and trust score; editors see read-only                                               |
| `/admin/categories`        | ADMIN edits | Tree view, create (slug from name), rename/move/reorder (slug fixed, cycles refused)                                 |
| `/admin/users`             | ADMIN only  | Search/filter, change roles (not your own; never the last admin); 404 for editors                                    |
| `/admin/alerts`            | EDITOR+     | Read-only list of every user's alerts (users manage their own on `/alerts`) — Stage 13                               |
| `/admin/clicks`            | EDITOR+     | 7-day clicks by people vs likely bots, most-clicked deals, click list (bots hidden unless asked for) — Stage 11      |

Server Actions (`src/app/admin/**/actions.ts`): `dealAction` (approve / reject with a required
reason / publish / expire / remove), `updateDealContent` (title, summary, description,
featured, end date — never prices or scores), `updateRetailer`, `createCategory`,
`updateCategory`, `setUserRole`. Each one: (1) `requireRole()` itself, (2) Zod-parses the
form (`src/lib/validation/admin.ts`), (3) calls a service in `src/server/services/admin/`
that re-checks the role, applies the workflow and writes the change **and** an `AuditLog`
row with the acting user in one transaction, (4) `revalidatePath`, (5) redirects back with
a result code (`?notice=` / `?error=`) that maps to a fixed message — no input is reflected.
Deal status changes use optimistic concurrency, so two simultaneous approvals can't both
succeed. Pages are server-rendered; the price chart is a plain SVG with no client JavaScript.

Conventions: Zod on all input; typed `Result<T, E>` from services; errors mapped to
HTTP status in one helper; no Prisma types leak to the UI (services return DTOs).

---

### Public website (implemented in Stage 10)

| Route                | Rendering                            | Content                                                                                                                             |
| -------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `/`                  | Static, revalidated every minute     | Featured, latest, at/near historical low (within 3% of the low at detection), popular categories and retailers                      |
| `/deals`             | Dynamic (`?sort=`, `?page=`)         | All live deals; sort newest / biggest discount / biggest saving / top picks                                                         |
| `/deals/[slug]`      | ISR (rendered on first visit, 1 min) | Price, named comparison, price-checked time, 180-day chart, 7/30/90-day averages, low/high, product info, related deals, disclosure |
| `/categories/[slug]` | Dynamic                              | Deals in the category and its subcategories, subcategory links                                                                      |
| `/retailers/[slug]`  | Dynamic                              | The retailer's deals (disabled retailers 404)                                                                                       |
| `/search`            | Dynamic (GET form, no JavaScript)    | Keyword search and filters over live deals — Stage 12, see below                                                                    |

- **What is public:** only `PUBLISHED` deals whose product is active and whose retailer is
  `ACTIVE`; anything else 404s. `src/server/services/public/` maps rows to plain types in
  `src/lib/public-types.ts`, so scores, reviewers and audit data never reach pages.
- **Honest pricing (CMA guidance):** no bare "was" prices — every saving names its basis
  ("21.8% below its 30-day average price of £219.99") and every deal shows when its price
  was last checked, with a reminder to confirm the final price at the retailer.
- **Affiliate disclosure** in the site footer and beside the price on each deal page.
- **Caching:** admin Server Actions call `revalidatePath("/", "layout")`, so publishing,
  editing or expiring a deal refreshes cached public pages immediately. A page render that
  started just before the change can still store the old version (a race in Next's cache),
  so cached pages also expire after a minute (Stage 18e; it was 5 minutes): nothing is ever
  more than a minute stale. Note: the homepage is prerendered at build time, so **builds
  need database access**.
- **Outbound link (Stage 11):** a "Go to {retailer}" button to `/go/[code]` — never the
  retailer URL itself (§10). Without an active link the page says the link isn't available.
- Server-rendered with no client JavaScript on public pages; two-column cards on phones.

## 6. Retailer adapter architecture

**Implemented in Stage 6** (`src/server/retailers/`, `src/server/services/ingestion/`).

### Interface

```ts
interface RetailerAdapter {
  readonly key: string; // "mock", later e.g. "awin-feed"
  readonly allowedHosts: readonly string[]; // product/affiliate URLs must be https on one of these
  readonly capabilities: { catalogue: boolean; priceLookup: boolean };
  fetchCatalogue(req: {
    cursor: string | null;
    limit: number;
  }): Promise<{ items: NormalisedProduct[]; nextCursor: string | null }>;
  fetchPrices(productExternalIds: readonly string[]): Promise<NormalisedPriceUpdate[]>; // unknown IDs omitted
  buildAffiliateUrl(productUrl: string): string;
  healthCheck(): Promise<{ ok: boolean; detail?: string }>;
}
type AdapterFactory = (config: unknown, context: { now: () => Date; env }) => RetailerAdapter;
```

Adapters only fetch and normalise — they never touch the database. The clock is injected so
imports can be replayed (used for backfilling the mock catalogue). `NormalisedProduct`
(`schemas.ts`) is the only shape the rest of the system understands: pence, ISO currency,
availability enum, https URLs, 1–100 variants with exactly one default, optional free-text
`categoryHint`.

### Ingestion flow

```
Retailer row (adapterKey="mock", adapterConfig={productCount: 24})
      │
      ▼
registry.createAdapter(retailer, { now, env }) ──► RetailerAdapter
      │  fetchCatalogue (paged, cursor) / fetchPrices
      ▼
ingestion.service — per item, isolated (one bad item never stops a run):
   1. Zod-validate against normalisedProductSchema           → else counted as failed
   2. productUrl must be https on adapter.allowedHosts       → else counted as failed
   3. categoryHint → slugify → Category by slug (null if no match)
   4. in one transaction: upsert Product + variants by (retailerId, externalId);
      append PriceHistory when price/stock/currency changed or ≥ 24h since the last
      observation (heartbeat); recompute the Product price snapshot with computePriceStats
   5. ImportRun row: counters, cursor, up to 20 error samples,
      status SUCCEEDED / PARTIAL (some failed) / FAILED (all failed or adapter threw)
```

`importCatalogue` stops after `maxPages` and returns `nextCursor` so a later run can resume
(the jobs stage will use this to stay within function time limits). `importPrices` refreshes
known listings; updates for unknown products or variants are counted as failures.

### MockRetailerAdapter

A fictional, deterministic catalogue (`adapters/mock/`): "Mockline" brand, `.invalid` URLs
(RFC 2606), no images, category hints matching the seeded category slugs. Each product's
price follows a fixed schedule from a hash of its ID and the date (a 2–5 day sale of 10–25%
every 20–34 days; out of stock one day in 45), so development data has realistic history
without randomness. `npm run import -- --backfill-days 90` replays the last 90 days into the
dev database.

### Adding a second or third retailer

1. Create `src/server/retailers/adapters/<name>/index.ts` exporting an `AdapterFactory`: parse
   its `adapterConfig` with Zod, read secrets from `context.env`, map the source format to
   `NormalisedProduct`, and declare `allowedHosts`.
2. Register it: one line in `registry.ts` (`"<name>": create<Name>Adapter`).
3. Add its secret names to `env.ts` and `.env.example`.
4. In its test file, call `describeAdapterContract("<name>", …)` with an adapter backed by
   recorded fixtures (no live network in CI). The kit checks pagination terminates without
   duplicates, every item passes the schema, all product and affiliate URLs stay on allowed
   hosts, price lookups match the catalogue and omit unknown IDs, output is deterministic for
   a fixed clock, and the health check passes.
5. Insert a `Retailer` row with `adapterKey="<name>"` (admin UI in a later stage).

Nothing else changes: ingestion, pricing, deals, admin, public pages, affiliate redirects and
alerts all operate on normalised data keyed by `retailerId`. A further merchant on an
already-supported affiliate network needs **no new code** — only another `Retailer` row with a
different `adapterConfig`.

### Amazon UK (implemented in Stage 14)

`src/server/retailers/adapters/amazon/` — `client.ts` (HTTP + auth), `normalise.ts`,
`index.ts` (the adapter); admin page `src/app/admin/retailers/[id]/page.tsx`.

- **Data source: the Amazon Associates Creators API**, the replacement Amazon announced for
  Product Advertising API 5.0 (retired in 2026). No scraping: Amazon's Conditions of Use
  forbid it, and Associates may only show Amazon prices that come from Amazon's API.
- **Auth:** OAuth 2.0 client credentials. The credential version Amazon issues picks the token
  endpoint: 2.x (Cognito; form-encoded; scope `creatorsapi/default`; `Authorization: Bearer
<token>, Version <v>`) or 3.x (Login with Amazon; JSON; scope `creatorsapi::default`;
  `Authorization: Bearer <token>`). Tokens are cached until a minute before expiry; a 401 gets
  one fresh token. Secrets come only from the environment (`AMAZON_CREATORS_*`,
  `AMAZON_ASSOCIATE_TAG`); with any missing, the adapter refuses to call Amazon and the admin
  page lists what is missing.
- **Calls:** `POST https://creatorsapi.amazon/catalog/v1/getItems` (≤ 10 ASINs) and
  `/catalog/v1/searchItems` (≤ 10 items a page), header `x-marketplace: www.amazon.co.uk`,
  camelCase bodies with `partnerTag`, `resources` (`itemInfo.*`, `images.primary.large`,
  `offersV2.listings.*`…). One request at a time with 1.1 s between requests (Amazon's
  starting allowance is about 1 per second); 429 and 5xx are retried with back-off
  (honouring `Retry-After`); 404 means "no results".
- **Catalogue:** Amazon offers no full catalogue to Associates, so an admin chooses what to
  track on the retailer's page: ASINs (or pasted amazon.co.uk product links) and keyword
  searches (department, Amazon's own minimum-saving filter, up to 10 pages). The cursor walks
  the ASIN list in batches, then each search page by page.
- **Prices:** the new-condition Buy Box offer from `offersV2` (pounds → pence); no offer means
  out of stock. Amazon's own "was"/list prices are ignored: discounts are always measured
  against our own price history, so a new product needs 14 days of history before it can be
  a deal.
- **Links:** product URLs are stored as `https://www.amazon.co.uk/dp/<ASIN>`; the outbound
  link adds `?tag=<AMAZON_ASSOCIATE_TAG>` and nothing else. Without a valid tag no link is
  built, so an untagged (unpaid) link can't go out.
- **Compliance notes:** the site-wide disclosure includes "As an Amazon Associate, Deal Broker
  earns from qualifying purchases."; every price shows when it was checked; `refresh-prices`
  re-checks tracked items every 3 hours. Amazon's terms restrict Associates links in emails —
  alerts link to our own deal pages, never straight to Amazon.
- **Verification status:** request and response shapes follow Amazon's published API models
  (as used by the open-source Creators API SDKs) and are tested against an in-memory fake
  API (`fake-api.test-kit.ts`). **They have not yet been run against Amazon itself** — that
  needs real credentials. Expect to adjust field mappings on first contact.
- **Seeded** as `amazon-uk`, status PAUSED, trust 80, tracking nothing; re-seeding never
  changes its status, trust or tracking list.

### Deal levels, auto-publish and push (implemented in Stage 14)

- **Levels** (deal engine `deal-engine@2`, deterministic): `BIG_DROP` from 35% below the
  reference price, `PRICE_ERROR` ("possible price error") from 70%. Stored on `Deal.level`;
  when a deeper drop raises the level of an existing deal, `levelRaisedAt` is set and alerts
  fire again (dedupe key `<alert>:<deal>:<level>`). Badges on cards and deal pages, a warning
  that price errors are often cancelled, and a `/price-drops` page.
- **Auto-publish** (per retailer, admin setting): new deals go `PENDING_REVIEW → PUBLISHED`
  through the system-only `auto-publish` transition, audited. Every detection pass
  (`import-catalogue`, `refresh-prices`, `detect-deals`) now runs alert matching straight
  after, so a price error found by the 3-hourly refresh notifies people in the same run.
- **Alerts** can ask for big drops or possible price errors only (`Alert.minLevel`), with or
  without a keyword/category — "every price error" is one click on `/alerts`.
- **Browser push** (Web Push, VAPID): users turn it on per device (see Stage 17a)
  (`public/sw.js` shows the notification and opens our deal page). Keys are generated by
  `npm run push:keys`; no third-party account. Subscriptions are only accepted for the
  browsers' own push services (Google, Mozilla, Apple, Microsoft hosts), so the server can't
  be pointed at arbitrary URLs. Gone subscriptions (404/410) are dropped, as are ones failing
  5 times in a row. Push is best effort: the in-app notification is stored first. Pushes are
  short and price-first (`alertPushContent`): "🚨 Possible price error!" / "£3.06 for Oust
  Descaler 18 Sachets · 85% off at Amazon UK", with the site icon, a status-bar badge and the
  product photo where the platform shows one. A web app manifest (`src/app/manifest.ts`) lets
  iPhone users add the site to their Home Screen, which iOS requires before it delivers push.
  Icons are drawn in `assets/icons/*.svg` and rendered with `node assets/icons/render.mjs`.
- **Brand:** the site is called **Deal Broker** (`src/lib/site.ts`), matching the owner's
  social branding: near-black with lime `#C7FE2E` and the "DB" tag monogram. The frame
  (header, homepage hero, icon) uses `--color-frame-*` and `--color-lime-*` in `globals.css`;
  lime always carries black text. Content keeps the neutral palette; price-error badges stay red. Encryption
  and VAPID signing are tested by decrypting a real payload; subscribing in a real browser
  needs the browser's push service and has not been exercised here.

### Posting deals to X (implemented in Stage 15)

`src/lib/social.ts` (post text), `src/server/social/` (`x-client.ts`, `config.ts`,
`social-posting.service.ts`), `SocialPost` table, admin deal page "X posts".

- **What is posted:** public deals at `X_POST_MIN_LEVEL` or above (default: big drops and
  possible price errors), once per deal and level — a big drop that later becomes a price
  error is posted again. Price errors go first. Editors can "Post to X now" any live deal.
- **When:** straight after every detection pass (after alerts), and by the hourly
  `post-social` job. A rolling 24-hour cap (`X_DAILY_POST_LIMIT`, default 10) controls cost;
  the rest wait for the next window. A deal that is no longer live by its turn is skipped.
- **Text** is built from the engine's numbers: headline, price first, the comparison named
  honestly ("Was" only for a real previous price, otherwise "30-day average"), a
  cancellation warning on price errors, the link, and `#ad` (affiliate posts must be labelled
  as ads). Fits X's 280-character count (URLs 23, emoji 2).
- **Links** (`X_POST_LINKS`): `deal-page` (default; our page with the Amazon button,
  price-checked time and disclosure), `retailer` (alias `amazon`; straight to the product's
  affiliate link — for Amazon the tagged amazon.co.uk page, so X shows Amazon's preview; falls
  back to the deal page if a product has none), or `none` — X charges much more for API posts
  with a link.
- **Tap to tweet (no X API, free):** without the X keys but with push set up, each post-worthy
  deal is pushed to editors' and admins' devices ("🚨 Price error — tap to tweet"), at most 50 a
  day, recorded as network `x-share`. The push opens `/admin/deals/<id>/tweet` (editors only),
  which redirects to X's compose screen (`x.com/intent/post`) with the post filled in; a
  person presses Post. Every live deal's admin page also has "Tweet this (opens X)". If no
  editor has notifications on, the push is retried, then marked failed after 3 runs.
- **API:** `POST https://api.x.com/2/tweets`, OAuth 1.0a user context (the brand account's
  access token); the signer reproduces X's documented signature example. 429/401/5xx stop the
  run and retry later; 403 (duplicate or refused) gives up; other errors give up after 3 tries.
- **Not yet tested against X itself** — it needs the account's keys. Images are not attached.

### Vouchers and "report a problem" (implemented in Stage 16)

`src/lib/validation/vouchers.ts`, `coupon.repository.ts`, `report.repository.ts`,
`services/vouchers/`, `services/reports/`, public `/vouchers`, admin `/admin/vouchers` and
`/admin/reports`.

- **Vouchers** use the existing `Coupon` table. Editors add them: retailer, optional code
  (stored upper-case, `^[A-Z0-9][A-Z0-9_-]{1,39}$`, checked in the database too), headline,
  details, terms, optional end time and optional deal (same retailer only) for product codes
  such as Amazon vouchers. Live = switched on, started, not ended, retailer active; ended
  vouchers drop off by themselves. `/vouchers` lists them ending-soonest first with one-tap
  copy; a deal's page shows its codes ("Save more with this code"). Retailer-wide codes link
  to the retailer's page on our site — there are no retailer-level affiliate links yet.
- **Reports**: every deal and voucher has "Report a problem" (no sign-in). Reasons: deal —
  ended, price different, out of stock, other; voucher — code doesn't work, ended, other; an
  optional 300-character note. One report per reporter per item (`user:<id>` or a daily HMAC
  of the IP; raw IPs are never stored), 10 per reporter per 10 minutes, and only live items
  can be reported. **Three distinct "ended / doesn't work" reports within 7 days switch a
  voucher off** (audited as `coupon.auto-deactivate`). Deals are never taken down by reports:
  they go to `/admin/reports`, grouped per item with reasons and notes, where editors expire
  the deal, switch the voucher off, mark the reports handled, or dismiss them. The admin
  overview shows the open count.
- Known limit: the IP hash rotates daily, so one person could report the same voucher on
  three different days; editors can switch a voucher back on.

### Alerts without an account and quiet hours (implemented in Stage 17a)

- **No account needed:** the homepage, `/price-drops` and `/alerts` show "🚨 Get price error
  alerts — no account needed". The browser subscribes to push and the device is stored as a
  `PushSubscription` with no user and a `broadcastLevel` (price errors only, or big drops and
  price errors). A device is identified only by its push endpoint, which only that browser
  knows: settings and turning it off are keyed by it (`src/app/(public)/device-actions.ts`).
  The database requires every device to have an account or follow a level
  (`PushSubscription_has_purpose`). Signed in, the same control on `/alerts` also attaches the
  device to the account (its own alerts), and "only my own alerts" is offered.
- **Broadcasts** (`broadcast.service.ts`) reuse the posting queue with network
  `push-broadcast`: each new big drop or price error is pushed once per deal and level to every
  device following that level, price errors first, at most 60 a day. They run right after
  detection (with alert matching) and in `process-alerts`. Pushes share the `deal-<slug>` tag
  with alert pushes, so a device that gets both shows one notification.
- **Quiet hours:** per device, a UK-time window (`quietStartHour`–`quietEndHour`, may cross
  midnight; `src/lib/quiet-hours.ts`). Alert, broadcast and "tap to tweet" pushes skip a device
  during its window; the in-app notification is still stored. A broadcast missed during quiet
  hours is not re-sent later.

### Voting and the Hot tab (implemented in Stage 17b)

- **Votes:** signed-in users vote a public deal 🔥 hot (+1) or 🧊 cold (−1), one vote per
  person per deal (`DealVote`, primary key deal + user, `CHECK value IN (-1, 1)`); pressing
  the same button again takes the vote back. `Deal.voteScore` is the sum, recomputed in the
  same transaction after locking the deal row, so concurrent votes can't drift it. Voting is
  rate-limited (60 per person per 10 minutes, per instance). Visitors who aren't signed in
  get "Sign in to vote". The deal page loads the live score and the user's own vote through a
  server action, so the cached page itself stays the same for everyone; deal cards show the
  score as of their last render (within a minute).
- **Hot ranking:** `Deal.hotRank` is a Postgres generated column (never written by the app):
  `sign(p)·log10(max(|p|, 1)) + (publishedAt − 2026-01-01) / 12.5 h`, where the points `p`
  are the vote score plus 10 for a possible price error or 3 for a big drop. A deal 12.5
  hours newer ties with one that has ten times the points, so the Hot tab favours what's new
  and popular. Because the rank doesn't depend on the current time it is stored and indexed
  (`status, hotRank`). `hotRank()` in `src/lib/hot.ts` mirrors the SQL and the integration
  test checks they agree.
- **Where:** a "🔥 Hot" sort on deal lists (`/deals?sort=hot`, categories, retailers) and a
  "🔥 Hot right now" homepage section showing voted-up deals (hidden until someone votes).

### Price with a code, checked stamps and freebies (implemented in Stage 17c)

- **Voucher discounts:** an editor can enter what a voucher takes off ("£5" or "10%",
  stored as `Coupon.discountPence` or `discountBps`, never both) and a minimum spend
  (`minSpendPence`); a CHECK constraint enforces this. Voucher cards show it ("10% off",
  "£5.00 off £30.00+").
- **"£12.99 with code SAVE10":** for each deal, the lowest price any of its own switched-on,
  current vouchers with a code gives (`bestPriceWithCode` in `src/lib/voucher-price.ts`) is
  shown on deal cards and the deal page. Only vouchers tied to that deal count, since
  retailer-wide codes often exclude products. Vouchers below their minimum spend are ignored.
- **"✓ Checked 2 hours ago":** `Coupon.lastCheckedAt` is set when a voucher is added and
  whenever an editor presses "Still works" in the admin. Cards show the time since; pages are
  cached, so it is as of the last render (within minutes).
- **Freebies:** a deal that is free, outright or with a code, gets a "Freebie" badge in place
  of its level badge.
- Not copied: "resale" deals (profit on resale) would need resale price data we don't have,
  and labelling deals with made-up resale profits would mislead.

### Comments (implemented in Stage 17d)

- Signed-in users comment on public deals (`Comment`, plain text, 1–1,000 characters, CHECK
  in the database; whitespace tidied). React escapes the text and links aren't made
  clickable, so a comment can't inject markup or pass on a link that looks endorsed.
- Only the author's **first name** is shown ("Member" if they gave none), never their email.
  Authors can delete their own comments. Posting is rate-limited (5 per person per 10
  minutes, per instance).
- Comments load in the browser through server actions, so the cached deal page is the same
  for everyone and a new comment shows straight away.
- **Moderation:** `/admin/comments` lists the latest 200; editors hide or show a comment
  (audited, `hiddenAt` / `hiddenById` kept). Hidden comments disappear from the deal page at
  once.

### Points and daily check-in (implemented in Stage 17e)

- Signed-in users collect points on `/points` (linked as "⭐ Points" in the header): 10 for
  checking in each UK day, plus 30 on every 7th day in a row; 1 the first time they vote on
  each deal; 2 per comment, for up to 5 comments a day. Rules live in `src/lib/points.ts`.
- `PointsEntry` is a ledger with a unique (user, reason, refKey) key — the UK day for a
  check-in, the deal for a vote, the comment for a comment — so each award happens once even
  when requests race; the balance is the sum. Votes and comments award points through an
  optional dependency, so those services don't depend on points.
- **Points have no cash value and can't be redeemed.** Deals Finder runs a monthly prize
  draw for its points; that isn't built here, because a UK prize draw has legal requirements
  (free entry route, terms, prize fulfilment) the owner has to decide on first.

### App first, live stamps and For you (implemented in Stage 17f–h)

- **App first:** a post-worthy deal waits `X_POST_DELAY_MINUTES` (default 30, 0–1440) after
  it becomes news (published, or its level went up) before it goes to X or out as "tap to
  tweet". The queue entry is stamped with the time it was queued and only sent once that is
  older than the delay; detection runs every 10 minutes, so it goes out within about 10
  minutes of the delay ending. An editor's "Post to X now" ignores the delay. Notifications
  (alerts and "no account" broadcasts) are never delayed. While a deal is held it shows
  "⚡ Early access" (`src/lib/early-access.ts`), so visitors see the benefit of being here.
- **Live stamps:** the homepage hero and `/deals` show "N live · prices checked 39 seconds
  ago" (the latest price check on any live deal); cards show "✓ Checked 3 minutes ago" for
  their own price. Pages are cached, so the times tick on in the browser (`TimeAgo`).
- **Cards** now carry a "Get deal" button (through `/go/[code]`, placement `deal-card`,
  `rel="sponsored nofollow noopener"`), the comment count, and votes as a temperature
  ("14°"). Link codes for a page of deals are fetched in one query.
- **For you** (`/for-you`, linked from the deal list tabs): hot deals in the categories and
  from the retailers a signed-in user has shown interest in — their alerts, and deals they
  voted hot, commented on or clicked through to in the last 90 days. With nothing to go on it
  shows Hot and suggests voting or setting an alert.

### Alert categories, ranks and dependency updates (implemented in Stage 18a)

- **Categories per device:** a device following price errors or big drops can tick the
  top-level categories it wants (`PushSubscription.broadcastCategoryIds`, at most 30 — a
  CHECK constraint; none ticked = everything). A deal matches when its product's category
  or any ancestor is ticked (`categoryLineage`, a recursive query, and
  `followsDealCategory` in `src/lib/device-categories.ts`); a deal without a category only
  reaches devices following everything. Only existing top-level categories are saved.
- **Ranks:** points totals map to 🌱 Rookie (0), 🔎 Spotter (100), 🎯 Hunter (500), 💎 Pro
  (1,500) and 👑 Legend (5,000) (`tierFor` in `src/lib/points.ts`). `/points` shows the rank
  and progress to the next; comments show each author's rank. Ranks are badges only and
  unlock nothing.
- **Dependencies:** Next.js 16.5.1, better-auth 1.7.30, Prisma 7.10.1, Zod 4.6.7 and Vitest
  5.1.2 fix the published advisories (three critical); an `overrides` entry lifts Prisma's
  `effect` dependency to 3.22.6. `npm audit` reports none.

### Spotted on Amazon and faster page refreshes (implemented in Stage 18b)

- **Why:** Amazon only grants Creators API access after qualifying sales, and its Associates
  rules only allow prices (and product images) that come from the API. Picks let the site
  earn before then: an editor links to a product with the Associates tag and **no price or
  picture**. Only `AMAZON_ASSOCIATE_TAG` is needed.
- **Model:** `Pick` (ASIN, title, optional note and category, LIVE/HIDDEN) with one
  `AffiliateLink` (`pickId`; a partial unique index and a CHECK keep it to one link that
  belongs to nothing else). The link is built by the Amazon adapter's `buildAffiliateUrl`
  (`https://www.amazon.co.uk/dp/ASIN?tag=…`) and checked against its allowed hosts.
- **No prices:** titles and notes that state a price or discount (£, p, pounds, GBP, %,
  "half price") are refused (`mentionsPrice` in `src/lib/picks.ts`).
- **Links:** `/go/[code]` serves a pick's link while the pick is LIVE and the retailer isn't
  DISABLED — so it works while Amazon UK is PAUSED (no API yet). Placements `pick` (cards)
  and `social` (posts).
- **Pages:** `/spotted` (in the main menu) and a homepage section; `/admin/picks` to add,
  hide, show or delete, with click counts and "Tweet this" (an X compose link with the
  `#ad` label).
- **Faster refreshes:** the cron route refreshes the cached public pages
  (`revalidatePath("/", "layout")`) after jobs that can change deals (`import-catalogue`,
  `refresh-prices`, `detect-deals`, `expire-deals`), so a new price error shows on the
  homepage straight away rather than when the cache runs out.

### Discord (implemented in Stage 18d)

- `DISCORD_WEBHOOK_URL` (a channel webhook; only discord.com webhook URLs are accepted, so
  the server never posts anywhere else) turns on posting through the same queue as X
  (network `discord`): once per deal and level, price errors first, after the "app first"
  delay, with X's link setting. Own level (`DISCORD_POST_MIN_LEVEL`) and daily limit
  (`DISCORD_DAILY_POST_LIMIT`, default 100 — Discord posts are free).
- Posts run alongside X / "tap to tweet" in every detection pass and `post-social`.
  `allowed_mentions: { parse: [] }` so retailer text can never ping the server. A deleted
  webhook or refused message fails the post at once; rate limits and outages stop the run
  and retry next time. Tested against a fake Discord; not yet against a real server.

### Continue with Google (implemented in Stage 18c)

- Better Auth's Google provider, switched on only when `GOOGLE_CLIENT_ID` and
  `GOOGLE_CLIENT_SECRET` are both set (`env.GOOGLE`; one without the other fails start-up).
  The button (`src/app/(auth)/google-button.tsx`) shows on sign-in and sign-up only then.
- Requests only openid, email and profile. The OAuth state is tied to the browser by a
  cookie; failures return to `/sign-in?error=google`. Tested up to the redirect to Google
  (the authorisation URL); the round trip with Google itself needs real credentials.

### Search (implemented in Stage 12)

`src/lib/validation/search.ts` (parsing), `src/server/db/repositories/search.repository.ts`
(SQL), `src/server/services/public/search.service.ts`, `src/app/(public)/search/page.tsx`.

- **What is searched:** live deals only (the same visibility rule as the rest of the public
  site). Products without a deal have no public page, so they are not search results.
- **Matching:** each word of a plain query must match the product's text (title A, brand and
  model B, description C; English stemming) **or** be a close typo of a word in the title
  (`pg_trgm` word similarity ≥ 0.5). Stop words are skipped, but a query of only stop words
  or punctuation matches nothing. Queries using operators — `"exact phrase"`, `-exclude`,
  `OR` — use `websearch_to_tsquery` with no typo matching, so the operators mean what they say.
  All values are bound parameters; there is no string-built SQL.
- **Filters:** category (including subcategories), retailer, price range (pounds → pence),
  minimum discount (10/20/30/50%), in stock (IN_STOCK or LOW_STOCK). Unknown or invalid values
  are dropped rather than rejected, so shared links always render.
- **Sorting:** best match (full-text rank + title similarity, then score), newest, biggest
  discount, biggest saving, price low→high and high→low. Paged 24 at a time.
- **SEO:** result pages (any keyword or filter) are `noindex, follow`; the bare page is indexable.
- **Scale note:** the query starts from published deals, which stay few relative to the
  catalogue. The indexes are ready for product-level search later; a JSON `/api/search` for a
  client-side filter UI is not needed yet and was not built.

### Alerts (implemented in Stage 13)

`src/lib/validation/alerts.ts` (form), `src/lib/alerts.ts` (wording),
`src/server/db/repositories/{alert,notification}.repository.ts`,
`src/server/services/alerts/{alerts,alert-matching}.service.ts`, `src/app/(public)/alerts/`.

- **Creating:** signed-in users (any role) create alerts on `/alerts` with Server Actions —
  no JSON API. An alert needs a keyword, a category or a product; retailer, maximum price
  and minimum discount (10/20/30/50%) narrow it. A product alert starts from a deal page
  ("Get a price alert for this product" → `/alerts?deal=<slug>`), prefilled with the current
  price; a search page links to `/alerts` prefilled with its keyword and filters. Keywords
  with no searchable words ("the") are refused, as are unknown categories, inactive
  retailers and deals that are no longer live. 25 alerts per account.
- **Ownership:** every read and write is scoped to the session's user id (`updateMany` /
  `deleteMany` with `userId`), so another user's id simply finds nothing. Signed-out
  visitors see a sign-in prompt that returns them to the same `/alerts` URL.
- **Matching (`findMatches`):** one SQL query pairs active alerts with **public** deals
  published in the window, only if the alert existed when the deal was published (a new
  alert never fires for deals already on the site). Keyword = all words in the product's
  full-text document (no typo matching — notifications should be precise); category
  includes all descendants (recursive CTE); price and discount use the engine's snapshot.
  Pairs already notified are skipped.
- **Delivery:** each match becomes an `IN_APP` `Notification` (status `SENT`, dedupe key
  `<alertId>:<dealId>`, inserted with `ON CONFLICT DO NOTHING`) and the alert's
  `lastTriggeredAt` is set. The text is built from the deal engine's numbers. The alerts
  page lists the latest 50 with unread counts, mark-as-read and mark-all-read; a
  notification links to its deal only while the deal is still public.
- **Triggers:** publishing a deal in the admin runs matching for that deal straight after the
  response (`after()`); the `process-alerts` job (hourly) re-checks the last 26 hours, so a
  failed or missed run is caught up. Batches of 2 000 matches; the rest follow next run.
- **Not built yet — email.** Sending email needs a provider account and key (open decision 7).
  When one is chosen: add `EMAIL` notifications as `PENDING`, a `Notifier` for the provider,
  a `send-notifications` job with retries (`attempts`, `lastError`), opt-in per alert and a
  one-click unsubscribe (PECR). No email is sent or simulated today.

---

## 7. Pricing & deal engine (deterministic)

No AI anywhere in numerical calculations. All functions are pure, integer-based,
and versioned (`engineVersion`) so published results remain reproducible.

### Pricing engine — `computePriceStats(observations, now, config?)`

**Implemented in Stage 4** (`src/server/pricing/`, version `pricing@1`). Pure function; any
change to a calculation must bump the version.

Input: price observations for one variant (any order, one currency), and `now`.
Observations after `now` are ignored. Each observation holds until the next one, capped
at **72 hours** (`maxObservationGapMs`) so a listing that stops updating isn't assumed to
keep its price forever. "Purchasable" means `IN_STOCK`, `LOW_STOCK`, `PREORDER` or
`UNKNOWN` (feeds often omit stock); out-of-stock and discontinued prices are excluded
from everything except `current`.

| Metric                   | Definition                                                                                                                                                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `current`, `isAvailable` | Latest observed price, and whether that observation is purchasable. `currentSince` = start of the current price run                                                                                                             |
| `previous`               | Walking back from the current run: the first purchasable price **different** from `current` that was held ≥ 24h. Short spikes are skipped. `previousUntil` says when it ended, so the deal engine can reject stale "was" prices |
| `lowest` / `highest`     | Min/max purchasable price in the supplied history (the caller chooses the window when querying)                                                                                                                                 |
| `avg7/30/90`             | **Time-weighted** average over the trailing window (each price weighted by how long it applied). `null` unless ≥ 50% of the window is covered by purchasable prices. Exact integer maths, rounded half-up to whole pence        |
| `changeBps`              | `(current − previous) / previous` in basis points, rounded half away from zero                                                                                                                                                  |
| `vsPrevious`             | `compareToReference(current, previous)` → `{ saving, discountBps }`; negative means a price rise                                                                                                                                |

`compareToReference(price, reference)` is also exported for the deal engine, which chooses
the reference (see below). Money helpers (`src/lib/money.ts`) provide `ratioToBps`,
`parsePounds` (string → pence without floats), `formatPrice` and `formatBps`.

Enforcement: ESLint blocks `Date.now()`, argument-less `new Date()`, `Math.random()` and
`performance.now()` in engine code, and CI requires 100% test coverage of the engines and
money helpers.

### Deal engine — `evaluateDeal(input, config?)`

**Implemented in Stage 5** (`src/server/deals/engine/`, version `deal-engine@1`). Pure; input
is the pricing engine's `PriceStats`, `now`, the retailer (`isActive`, `trustScore`) and the
product (`rating`, `reviewCount`, `categorySlug`).

1. **Price present**, else `NO_CURRENT_PRICE`.
2. **Eligibility** (all failures reported together): available to buy; price checked within
   **24h**; first observation ≥ **14 days** old; currency GBP; retailer active.
3. **Reference price** = the **lowest** of: the previous price (only if it ended within
   **60 days**), the 30-day average and the 90-day average. Ties prefer the previous price.
   None available → `NO_REFERENCE_PRICE`; current price not below it → `NO_DISCOUNT`.
   This is what defeats "raise then reduce" pricing: a £100 item raised to £150 for three
   days and "reduced" to £120 is rejected because £120 is above its 30-day average.
4. **Score 0–100**, from integer arithmetic only:

   | Component        | Max | Full points when                                                  |
   | ---------------- | --: | ----------------------------------------------------------------- |
   | `discountDepth`  |  40 | ≥ 50% below the reference (linear)                                |
   | `historicalLow`  |  20 | at or below the lowest recorded price; scales to 0 at 5% above it |
   | `belowAverage90` |  15 | ≥ 30% below the 90-day average (linear)                           |
   | `savingAmount`   |  10 | saving ≥ £100 (tiers: £5 → 2, £10 → 4, £25 → 6, £50 → 8)          |
   | `retailerTrust`  |  10 | trust score 100 (linear)                                          |
   | `socialProof`    |   5 | rating ≥ 4 with ≥ 50 reviews (≥ 10 reviews → 3; 3.5+ → 1)         |
   | **Penalty**      | −15 | previous price > 10% above the 90-day average ("inflated was")    |

5. **Thresholds** (defaults, overridable per category slug): discount ≥ **10%**, saving ≥
   **£5**, score ≥ **35**. A candidate that misses a threshold is still returned with the
   rejection codes, so thresholds can be tuned against real data.

Output: `{ isDeal, candidate, rejections }`. `candidate` maps 1:1 onto the `Deal` snapshot
columns (prices, reference type, saving, discount, score, `scoreBreakdown`, `engineVersion`)
plus human-readable `reasons` for reviewers, e.g. _"19.7% below the 30-day average (£99.67)"_,
_"Lowest price recorded"_. New deals are created as `PENDING_REVIEW` by the jobs stage.

### Deal workflow (state machine)

**Implemented in Stage 5** (`src/server/deals/workflow.ts`). One table defines every
transition, who may make it (`system` = jobs/engine, `editor` = EDITOR/ADMIN) and which
timestamp it sets; anything else is refused with `INVALID_TRANSITION` or `NOT_PERMITTED`.

| Action    | From                                          | To             | Actors         | Sets          |
| --------- | --------------------------------------------- | -------------- | -------------- | ------------- |
| `submit`  | DETECTED                                      | PENDING_REVIEW | system, editor | —             |
| `approve` | PENDING_REVIEW                                | APPROVED       | editor         | `reviewedAt`  |
| `reject`  | DETECTED, PENDING_REVIEW, APPROVED            | REJECTED       | editor         | `reviewedAt`  |
| `publish` | APPROVED                                      | PUBLISHED      | editor         | `publishedAt` |
| `expire`  | DETECTED, PENDING_REVIEW, APPROVED, PUBLISHED | EXPIRED        | system, editor | `expiredAt`   |
| `remove`  | APPROVED, PUBLISHED, EXPIRED                  | REMOVED        | editor         | —             |

Active statuses (DETECTED, PENDING_REVIEW, APPROVED, PUBLISHED) are editable and are the
ones covered by the one-active-deal-per-variant index — an integration test checks the two
lists match. Only PUBLISHED deals appear on the public site.

---

## 8. Background-job architecture

**Implemented in Stage 7** (`src/server/jobs/`, `src/server/services/deals/`,
`src/app/api/cron/[job]/route.ts`, `.github/workflows/scheduled-jobs.yml`). `process-alerts`
was added in Stage 13, `post-social` in Stage 15. The schedules moved from `vercel.json` to
GitHub Actions because Vercel's free plan only allows daily cron jobs.

### Mechanism

- **Trigger:** a scheduled GitHub Actions workflow calls `GET /api/cron/<job>` on the live site
  with `Authorization: Bearer $CRON_SECRET` (repository secrets `SITE_URL`, `CRON_SECRET`).
  The token is compared in constant time (both sides SHA-256 hashed). No secret configured →
  `503`; wrong or missing token → `401` (before revealing whether the job exists); unknown
  job → `404`. Responses are `no-store`; `maxDuration` is 60s.
- **Thin handlers:** the route calls `runScheduledJob(name)`; the same function backs
  `npm run job -- <name>` locally and the integration tests.
- **Mutual exclusion:** a `JobLock` table row per job with a lease (`INSERT … ON CONFLICT …
WHERE lockedUntil <= now`), atomic across instances and safe behind connection poolers
  (session advisory locks are not). A crashed run's lease expires (10–15 min); an overlapping
  run returns `{ status: "skipped" }`.
- **Bounded batches:** catalogue imports process at most 20 pages × 100 items per retailer per
  run and resume from the last `ImportRun.cursor`; price refresh re-prices at most 200
  listings per retailer per run.
- **Isolation:** one retailer's failure (bad adapter key, feed down) is reported and the others
  continue; one product's detection failure is counted and logged.
- **Idempotency:** upserts by `(retailerId, externalId)`; write-on-change price history; the
  one-active-deal-per-variant index (a concurrent duplicate insert counts as "unchanged").

### Jobs

| Job                | Schedule (GitHub Actions, UTC) | What it does                                                                                                                                                                                                                                                               |
| ------------------ | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import-catalogue` | daily 04:17                    | Per active retailer: import (or resume) the catalogue. After a **complete** pass, mark listings not seen for 3 days inactive. Then run deal detection on everything just priced.                                                                                           |
| `refresh-prices`   | every 10 minutes               | Per active retailer with price lookup: re-price up to 250 listings, active deals first (longest unchecked first), then the least recently priced. Then deal detection, alerts and X posts for what changed. A full round over N listings takes about ⌈N/250⌉ × 10 minutes. |
| `detect-deals`     | hourly at :37                  | Deal detection for listings priced in the last 26 h (safety net if a chained run was missed).                                                                                                                                                                              |
| `expire-deals`     | hourly at :47                  | Re-check every active deal: expire it if the product was delisted, its `expiresAt` passed, its price hasn't been re-checked for 48 h, it no longer passes the deal engine, or its variant stopped being the default.                                                       |
| `post-social`      | hourly at :27                  | Catch-up for posting to X (detection passes already post right after notifying alerts): automatic posts with the X keys, otherwise "tap to tweet" pushes to editors when push is set up.                                                                                   |
| `process-alerts`   | hourly at :52                  | Notify alerts matching deals published in the last 26 h (each alert/deal pair once). Publishing in the admin also matches that deal immediately; this is the catch-up.                                                                                                     |

Because detection is chained after imports and refreshes, the pipeline still works on a
hosting plan that only allows daily cron jobs — deals would just be detected and expired
less promptly. **Check your Vercel plan's cron limits before deploying**; some plans reject
schedules that run more than once a day.

### Deal detection (`deal-detection.service.ts`)

For each listing's default variant: load a year of price history → `computePriceStats` →
`evaluateDeal`, then reconcile with the variant's active deal (if any):

| Engine says | No active deal                                           | Active deal exists                                                                                    |
| ----------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| deal        | create as `PENDING_REVIEW` (via the workflow's `submit`) | if the **deal price** changed, refresh its snapshot; otherwise leave the detection-time numbers alone |
| not a deal  | nothing                                                  | expire it (system actor, via the workflow)                                                            |

`expire-deals` uses the same reconciliation but never creates deals and tolerates 48 h (not
24 h) since the last price check. Every create, update and expiry writes an `AuditLog` row
with a null actor and the reason. New deals get the product title and the engine's first
reason as summary; the slug is the title plus a short hash.

---

## 9. Authentication & authorisation

**Implemented in Stage 8** (`src/server/auth/`, `src/app/(auth)/`, `src/app/admin/layout.tsx`,
`src/proxy.ts`, `next.config.ts`, `src/server/rate-limit/`).

**Library: Better Auth 1.7** (decided in Stage 8, replacing the originally proposed Auth.js:
Auth.js v5 never left beta and the project joined Better Auth). Data stays in our Postgres
through Better Auth's Prisma adapter; the `User`/`Session`/`Account`/`Verification`/`RateLimit`
tables follow its core schema (migration `…_better_auth`).

- **Sign-in:** email + password (12–128 characters, hashed by Better Auth). Sessions last 30
  days and are stored in the database. Other methods (Google, magic links) can be added as
  Better Auth plugins/providers once their credentials or an email provider exist; email
  verification waits for the email provider.
- **Roles:** `USER` < `EDITOR` (review/publish deals) < `ADMIN` (also retailers and users),
  stored on `User.role`. Declared to Better Auth with `input: false`, so a sign-up request can
  never set it. **The first admin is created with `npm run user:role -- <email> ADMIN`**, which
  needs direct database access and writes an audit-log entry. (An email allow-list was
  rejected: without email verification anyone could register an allow-listed address.)
- **Enforcement in depth:**
  1. `src/proxy.ts` (Next 16's renamed middleware) redirects requests to `/admin` without a
     session cookie to `/sign-in?next=…`. Fast path only — it never grants access.
  2. `admin/layout.tsx` calls `requireRole("EDITOR")`: signed-out → sign in; signed in without
     the role → **404**, so the admin area's existence isn't revealed.
  3. Every future Server Action and Route Handler calls `requireRole()` itself.
- **CSRF / origin:** Better Auth's origin check is forced on (`disableOriginCheck: false`); by
  default it would switch itself off whenever `NODE_ENV=test` or `TEST` is set. Cookies are
  `HttpOnly`, `SameSite=Lax`, and `Secure` in production. Server Actions have Next.js's own
  origin check.
- **Redirects:** `?next=` targets pass through `safeRedirectPath`, which only allows same-site
  paths (and resolves the URL, because the parser strips tabs/newlines: `"/\t/evil.example"`).
- **Account enumeration:** a wrong password and an unknown email return the same message.
- **Rate limiting:** Better Auth's limiter uses the shared `RateLimit` table (works across
  serverless instances): sign-in 5/minute and sign-up 5/hour per IP, 100/minute otherwise.
  On in production, and exercised by an integration test. For our own endpoints,
  `RateLimiter` (`src/server/rate-limit/`) is the interface; the in-memory implementation
  suits development and single instances, and a shared-store implementation will back
  `/go` and alerts in their stages.
- **Security headers** (`src/lib/security-headers.ts`, applied in `next.config.ts`): CSP
  (`default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri`/`form-action
'self'`; inline scripts allowed because Next.js inlines its bootstrap — a nonce-based CSP
  can replace this later), `X-Content-Type-Options`, `X-Frame-Options: DENY`,
  `Referrer-Policy`, `Permissions-Policy`, and HSTS in production. `X-Powered-By` is off.
- **Secrets:** `BETTER_AUTH_SECRET` (≥ 32 characters) is required in production; development
  and tests fall back to a fixed development-only value.

---

## 10. Affiliate tracking architecture

**Implemented in Stage 11** (`src/server/affiliate/` pure helpers, `src/server/services/affiliate/`,
`src/app/go/[code]/route.ts`, `src/app/robots.ts`, `src/app/admin/clicks/`).

```
DealCard / Deal page ──► <OutboundLink code="k3f9a2">  (renders href="/go/k3f9a2", rel="sponsored nofollow")
                                  │
                                  ▼
                      GET /go/[code]  (Route Handler, dynamic, no cache)
                        1. rate-limit by IP hash
                        2. look up AffiliateLink (active) by code
                        3. verify destination host ∈ retailer allow-list
                        4. record Click (async, non-blocking: waitUntil)
                           – linkId, dealId, productId, userId?, ipHash, UA,
                             referrer, placement, isBot (UA heuristics)
                        5. 302 → destinationUrl
```

- **Single source of truth:** `AffiliateLink` rows are created by the ingestion
  service using `adapter.buildAffiliateUrl()`. UI components never see retailer or
  affiliate URLs — only link codes.
- **One link per product.** Each catalogue import calls `syncProductLink` in the same
  transaction as the product upsert: it builds the URL with the retailer's adapter, rejects
  anything not https on the adapter's `allowedHosts`, then creates the link or updates its
  destination. The **code never changes**, so links already on pages keep working. Codes
  are 10 random base-62 characters. The database enforces https, the code format and at
  most one product-level link per product (partial unique index). Products imported before
  Stage 11 get their link on the retailer's next catalogue import.
- **Deal attribution:** the deal page links to `/go/<code>?p=deal-page&deal=<slug>`. The click
  records that deal only if the slug belongs to the link's product, and `p` only if it is a
  known placement (`src/lib/outbound.ts`). Otherwise both are stored as null.
- **Redirect checks, in order:** per-IP rate limit (60/minute; over the limit returns 429
  without touching the database), code format, link active, product active, retailer
  `ACTIVE`, destination still on the adapter's allowed hosts. Any failure is a 404 with no
  `Location`. Responses are `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow`.
  `HEAD` gets the same answer but records nothing (link checkers and unfurlers).
- **Recording** happens in `after()`, i.e. once the redirect has been sent, and errors are
  logged and swallowed. The button is a plain `<a>`, not `next/link`, so prefetching can
  never count as a click.
- **Rate limiter is per instance** (in memory). On serverless each instance counts on its
  own, so the effective limit is looser. A shared store is Stage 15 hardening work. If a
  request carries no client IP header, all such requests share one bucket.
- **What a click stores:** `ipHash` is an HMAC-SHA256 of the IP keyed with the UTC day and
  `BETTER_AUTH_SECRET` (domain-separated), so it rotates daily and can't be reversed or
  linked across days. The user agent is capped at 512 characters, and the referrer is cut
  to origin + path (query strings can carry personal data). `isBot` comes from user-agent
  heuristics, including no user agent. `userId` is not recorded yet.
- Unknown/inactive code → 404 (no redirect), so the endpoint can't be abused as an
  open redirect.
- Click recording must never block or break the redirect: failures are logged and
  swallowed.
- `/go/*` is disallowed in `robots.txt`; links are `rel="sponsored nofollow noopener"`.
- Every page with outbound links shows a clear affiliate disclosure (ASA/CAP, CMA).
- Privacy: no raw IPs; salted hash with rotating salt; bot clicks flagged and
  excluded from reporting; `/go` sets no cookies. Cookie consent is needed before any
  non-essential tracking is added.

---

## 11. Testing strategy

| Level         | Tool                                                              | What                                                                                                                                                                                                                                                  | When                         |
| ------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| Unit          | Vitest                                                            | Pricing engine, deal engine, money utils, workflow state machine, Zod schemas, affiliate URL validation. Table-driven tests with hand-computed expected values; edge cases (empty history, single point, gaps, out-of-stock periods, spike-then-drop) | every commit                 |
| Contract      | Vitest                                                            | Shared adapter contract kit run against every adapter with recorded fixtures (no live network in CI)                                                                                                                                                  | every commit                 |
| Integration   | Vitest + real Postgres (Docker locally / service container in CI) | Repositories, ingestion service (idempotent re-imports), deal detection end-to-end on DB, alert matching, notification dedupe, auth guards on actions                                                                                                 | every PR                     |
| E2E           | Playwright                                                        | Critical journeys: browse → deal page → outbound click recorded; search with filters; sign in → create alert; admin approve → deal visible publicly; admin guard blocks non-admins                                                                    | every PR (against seeded DB) |
| Accessibility | Playwright + axe-core                                             | Key public pages have no serious violations                                                                                                                                                                                                           | every PR                     |
| Performance   | Lighthouse CI (later)                                             | Budgets on home + deal page                                                                                                                                                                                                                           | pre-release                  |

Rules: engines aim for ~100% branch coverage; no test hits real retailer APIs; a
real integration is only called "working" after a documented manual/sandbox test.

---

## 12. Deployment strategy

### Environments

| Env        | App                   | Database                                                                                                            | Notes                                                                  |
| ---------- | --------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Local      | `next dev`            | Postgres 16 in Docker (`docker compose`)                                                                            | `.env.local`; Mock adapter only                                        |
| CI         | GitHub Actions        | Postgres service container                                                                                          | lint · typecheck · `prisma validate` · unit · integration · Playwright |
| Preview    | Vercel preview per PR | Neon **branch** per preview (or a shared staging DB)                                                                | Mock adapter; cron disabled                                            |
| Production | Vercel                | Hosted Postgres (recommended: **Neon**, via Vercel Marketplace; Supabase Postgres also fine) — **London/EU region** | Vercel region `lhr1` co-located with DB                                |

### Practices

- **Connections:** pooled URL (`DATABASE_URL`) for serverless runtime; direct URL
  (`DATABASE_URL_UNPOOLED`) for migrations.
- **Migrations:** `prisma migrate deploy` run as an explicit step in the production
  deploy workflow (not on every preview build); migrations are additive/
  backwards-compatible (expand → migrate → contract).
- **Caching:** ISR + `revalidateTag` on deal/product/category/retailer pages; admin
  and `/go` fully dynamic.
- **Secrets:** Vercel environment variables per environment; `.env.example`
  documents names only; `env.ts` fails fast on missing/invalid values.
- **Cron:** GitHub Actions schedule (`scheduled-jobs.yml`) calling the production site.
- **Database changes:** `npm run vercel-build` (`scripts/vercel-build.mjs`) applies migrations
  and the reference-data seed on production deploys only, then builds.
- **Monitoring (later):** Vercel logs + error tracking (e.g. Sentry), uptime check on
  `/api/health`, alert on failed `ImportRun`s.
- **Backups:** provider PITR enabled on production DB.

---

## 13. Implementation roadmap

Each stage ends with passing tests and a summary; no stage starts without instruction.

| #   | Stage                  | Key output                                                                                                                                         |
| --- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Architecture           | PRODUCT.md, this document ✅                                                                                                                       |
| 2   | Project scaffold       | Next.js + TS strict + Tailwind + ESLint/Prettier + Vitest + Playwright + CI + `env.ts`; empty route shells; module-boundary lint rules             |
| 3   | Database               | Prisma schema, first migration, Docker Postgres, minimal seed (categories, one mock retailer row), repository layer + integration tests            |
| 4   | Pricing engine         | Pure `computePriceStats` + money utils, exhaustive unit tests                                                                                      |
| 5   | Deal engine            | Pure rules/scoring/config + workflow state machine, unit tests                                                                                     |
| 6   | Retailer adapters      | Interface, Zod schemas, registry, contract test kit, `MockRetailerAdapter`, ingestion service                                                      |
| 7   | Background jobs        | Cron route handlers, job runner, locks, `ImportRun`, deal detection + expiry jobs                                                                  |
| 8   | Auth & roles           | Better Auth, roles, guards, proxy, security headers, rate-limiter interface                                                                        |
| 9   | Admin dashboard        | Overview, deal review workflow, products + price-history inspector, retailers, categories, users, audit log                                        |
| 10  | Public website         | Home, deals list, deal page (with chart), category & retailer pages, design system, affiliate disclosure                                           |
| 11  | Affiliate & clicks     | `AffiliateLink`, `/go/[code]`, click recording, admin clicks view                                                                                  |
| 12  | Search                 | Postgres FTS + trigram, filters, sorting, pagination                                                                                               |
| 13  | Alerts & notifications | Alert CRUD, matching job, in-app notifications (email + unsubscribe wait for a provider — see §14.7)                                               |
| 14  | Amazon & price drops   | Amazon UK (Creators API) adapter + tracking admin, deal levels, auto-publish, level alerts, browser push (live Amazon test needs your credentials) |
| 15a | Post deals to X        | Auto-post big drops and price errors to the brand's X account, daily cap, admin "Post to X now"                                                    |
| 16  | Vouchers & reports     | Voucher codes (admin, `/vouchers`, on deal pages) and "report a problem" with auto-hide for vouchers                                               |
| 17a | Alerts without account | Price error / big drop push alerts with no account, per-device quiet hours                                                                         |
| 17b | Voting & Hot           | Hot / cold votes on deals, a Hot tab and homepage section                                                                                          |
| 17c | Codes & freebies       | Voucher discounts, "price with code" on deals, "checked X ago" stamps, Freebie badge                                                               |
| 17d | Comments               | Comments on deals by signed-in users, first names only, editor moderation                                                                          |
| 17e | Points                 | Daily check-in with streaks, points for votes and comments (no cash value, no prize draw)                                                          |
| 17f | App first & polish     | X posts held 30 min with "Early access" badge, live "checked X ago" stamps, buy button on cards, For you                                           |
| 15  | SEO                    | Metadata, canonical, sitemap, robots, OpenGraph, breadcrumbs, JSON-LD                                                                              |
| 16  | Hardening              | Analytics rollups, rate limiting live, a11y/perf budgets, security review, dependency upgrades                                                     |
| 17  | Go live with Amazon    | First run against the real Creators API with your credentials; fix any field mapping differences                                                   |
| 18  | Automation & AI assist | Further auto-approve rules; AI for categorisation, matching, titles/descriptions/tags (never prices)                                               |

---

## 14. Risks & open decisions

1. **Repository — resolved.** The platform lives in its own dedicated repository
   (`deal-finder`), separate from the unrelated `gascert-tracker` project.
2. **Data access is the real bottleneck.** Most UK retailers expose data only via
   affiliate networks (e.g. Awin, CJ, Rakuten, Impact, Partnerize) or programmes like
   Amazon Associates, each requiring approval and with terms on caching, price
   freshness (some require prices be refreshed within ~24h or shown with a
   timestamp) and display. Apply early; design allows it.
3. **Legal/compliance (UK).** Price comparisons and "was" prices must not mislead
   (CMA guidance; Digital Markets, Competition and Consumers Act 2024 unfair
   commercial practices rules). Affiliate relationships must be disclosed (ASA/CAP
   code). Alerts/emails and click tracking fall under UK GDPR and PECR (consent,
   unsubscribe, cookie banner). Show "price checked at <time>" on every price.
4. **Product modelling decision.** Proposed: `Product` = one retailer's listing.
   Cross-retailer comparison ("same TV at 3 shops") needs a later canonical
   `ProductGroup` matched by GTIN/brand+model — deferred, schema leaves room (`gtin`).
5. **Serverless limits.** Large feed imports can exceed Vercel function duration;
   mitigated by chunking/cursors, with Inngest/QStash as the upgrade path.
6. **Auth provider — resolved in Stage 8:** Better Auth (see §9). Originally: proposed Auth.js (no vendor lock-in, data in our DB). Clerk
   would be faster to ship but adds cost/vendor dependency. Needs your preference.
7. **Email provider** for alerts (Resend, Postmark, SES…) — not chosen. Alerts notify
   in-app until one is; see §5, Alerts, for what email adds.
8. **Hosting DB provider & region** — Neon (recommended) vs Supabase vs Vercel
   Postgres; pick a London/EU region for latency and data residency.
9. **Price-history volume** — mitigated by write-on-change; partition later.
10. **Deal-quality tuning** — thresholds need real data to calibrate; keep them in
    config and keep human review until the engine is trusted.
