# Pocketly — Student Digital Micro-Banking & Financial Management API

A production-ready RESTful backend API built with **NestJS**, **PostgreSQL (3NF)**, and **Prisma ORM** for university students and young savers. Pocketly combines core banking workflows (P2P transfers, over-the-counter cashier cash slips, and external partner bank routing) with automated **Daily Spending Caps** and time-locked **Goal Pockets**.

---

## Live Production Links (Railway)

| Resource                                 | URL                                                           |
| :--------------------------------------- | :------------------------------------------------------------ |
| **Production Base URL**                  | https://pocketly-backend-production.up.railway.app            |
| **Health Check (`200 OK`)**              | https://pocketly-backend-production.up.railway.app/api/health |
| **Interactive Swagger UI (OpenAPI 3.0)** | https://pocketly-backend-production.up.railway.app/api/docs   |
| **GitHub Repository**                    | https://github.com/kievwykkyd/pocketly-backend                |

---

## Tech Stack & Architecture

- **Framework:** NestJS (Node.js / TypeScript) — 11 modular feature domains, 30 RESTful endpoints
- **Database:** Managed PostgreSQL on Railway (10 normalized 3NF tables)
- **ORM & Migrations:** Prisma ORM (`prisma.$transaction()` with deterministic `ORDER BY id ASC FOR UPDATE` row locking)
- **Authentication & Security:**
  - Mobile-first login (`phone_number` + 4–6 digit MPIN)
  - Peppered **Argon2id** MPIN hashing (`MPIN_PEPPER`)
  - Stateless **JWT** Access Tokens (15m TTL) + HTTP-only Refresh Tokens (7d TTL)
  - **RBAC** across `customer`, `cashier`, and `admin` roles (`JwtAuthGuard`, `RolesGuard`)
  - Brute-force lockout after 5 consecutive failed attempts (`HTTP 423 Locked` + `AUTH_LOCKOUT` audit log)
  - Strict DTO whitelisting (`ValidationPipe` with `whitelist: true`, `forbidNonWhitelisted: true`)
  - Helmet security headers, strict CORS, `@Exclude()` sensitive field masking, and RFC 7807 `AllExceptionsFilter`
- **API Docs & Testing:** `@nestjs/swagger`, Jest E2E / Supertest, and Postman Collection (`test/postman/`)

---

## Core Modules & Database Tables (3NF)

1. `users` — Student, cashier, and admin identities, Argon2id MPIN hashes, and brute-force lockout counters
2. `accounts` — 10-digit bank accounts, PHP balances (`NUMERIC(12,2)`), `daily_cap`, and `req_pin_to_withdraw`
3. `pockets` — Named **Goal Pockets** with savings targets and optional `locked_until` maturity dates
4. `transactions` — Immutable append-only double-entry financial ledger (`-DR` / `-CR`) with `idempotency_key`
5. `spending_logs` — Daily aggregated outflow logs enforcing `daily_cap` atomically
6. `cash_requests` — Time-bound over-the-counter cashier cash-in / cash-out slips (`reference_code`, 24h expiry)
7. `partner_banks` — External Philippine commercial partner banks and configurable routing fees
8. `external_transfers` — Outbound inter-bank transfers with historical fee snapshots
9. `notifications` — User alerts for spending cap warnings, goal milestones, transfers, and processed slips
10. `audit_logs` — Append-only compliance & security trail aligned with **RA 10173 (Data Privacy Act of 2012)**

---

## Local Development Setup

### 1. Prerequisites

- Node.js 18+ and npm
- PostgreSQL 16+ running locally

### 2. Clone & Install Dependencies

```bash
git clone [https://github.com/kievwykkyd/pocketly-backend.git](https://github.com/kievwykkyd/pocketly-backend.git)
cd pocketly-backend
npm install
```

### 3. Configure Environment Variables

Copy `.env.example` to `.env` and fill in your local PostgreSQL credentials and secrets:

```env
NODE_ENV=development
PORT=3000
DATABASE_URL="postgresql://postgres:your_password@localhost:5432/pocketly?schema=public"
JWT_ACCESS_SECRET="your-32-plus-char-access-secret"
JWT_REFRESH_SECRET="your-32-plus-char-refresh-secret"
JWT_ACCESS_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=7d
MPIN_PEPPER="your-16-plus-char-pepper"
ALLOWED_ORIGINS="http://localhost:3000"
```

### 4. Run Migrations, Seed & Start Server

```bash
npx prisma generate
npx prisma migrate deploy
npx prisma db seed
npm run start:dev
```

- Local API Base: `http://localhost:3000/api`
- Local Swagger Docs: `http://localhost:3000/api/docs`
- Local Health Check: `http://localhost:3000/api/health`

---

## Testing

### Automated Jest E2E Tests

```bash
npm run test:e2e
```

### Postman Collection Runner

1. Reset and seed your local database:
   ```bash
   npx prisma migrate reset --force
   npm run start:dev
   ```
2. Import the collection and environment files from `test/postman/` into Postman.
3. Select the **Pocketly** environment and run the collection via **Collection Runner**.

---

## Cloud Deployment & Database Backups

### Railway Deployment Configuration

- **Branch:** `main`
- **Build Command:** `npm ci && npx prisma generate && npm run build`
- **Start Command:** `npx prisma migrate deploy && npm run start:prod`
- **Healthcheck Path:** `/api/health`

### Database Backups

> **Hosting Tier Note:** This production instance runs on Railway's **Trial Plan** with Managed PostgreSQL. Because Railway restricts automated scheduled volume backups and Point-in-Time Recovery (PITR) to its paid Pro tier, backups for this academic deployment are performed manually as logical exports using `pg_dump`:
>
> ```bash
> pg_dump "$DATABASE_PUBLIC_URL" --format=custom --no-owner --file=pocketly_backup.dump
> ```
>
> Upgrading to Railway Pro enables automated daily/weekly volume backups directly from the Postgres **Backups** tab with no application code changes required.

---

## Project Team

**Course:** ITE 18 – Application Development and Emerging Technologies (CSDELM2)  
**Institution:** Caraga State University — College of Computing and Information Sciences (CSU-CCIS)  
**Instructor:** Glaciel A. Araneta

- **Earl Kirby C. Corvera** — Database & Core Ledger Architect
- **Cholo E. Magbaril** — API, Security & Documentation Lead
