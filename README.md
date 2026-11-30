# StockCore — Full-Stack Inventory Management System

StockCore is a full-stack inventory management and stock-control application built with **Node.js**, **Express**, **TypeScript**, and **PostgreSQL** on the backend, paired with **React**, **TypeScript**, **Vite**, and **Tailwind CSS** on the frontend. It supports **Role-Based Access Control (RBAC)** (`SUPER_ADMIN`, `ADMIN`, `STAFF`), **JWT + Google Sign-In** authentication, **Zod** request validation, **LKR** inventory valuation, **Server-Sent Events (SSE)** real-time notifications, **EmailJS** password recovery, **X-Request-ID** request tracking with structured logging, and automated **Vitest + Supertest** integration testing via **GitHub Actions**.

---

## Key Features

- **Authentication & Account Recovery:**
  - Local email/password sign-in and staff registration with client + server validation.
  - Google Sign-In (`VITE_GOOGLE_CLIENT_ID`) token verification with the backend.
  - Forgot / Reset Password flow using a 6-digit verification code sent via **EmailJS** with countdown timer and password complexity checks.
  - Self-service profile update and password change (`UserProfileView`).
- **Role-Based Access Control (RBAC):**
  - `SUPER_ADMIN`: Full access across overview, catalog CRUD (including delete), inventory operations, user management, role changes, account activation/deactivation, and audit logs.
  - `ADMIN`: Access to overview, product catalog search/filter/create/edit, and inventory stock operations (`IN`, `OUT`, `ADJUSTMENT`).
  - `STAFF`: Read/filter access to dashboard summary and product catalog with low-stock visibility.
- **Product Catalog & Stock Operations:**
  - Search by product name or SKU, filter by category, and toggle **Low stock only**.
  - Transactional stock adjustments (`IN`, `OUT`, `ADJUSTMENT`) with previous/new stock transition tracking and reason logging.
- **Dashboard & Real-Time Notifications:**
  - KPI cards for total inventory value (`LKR`), total stock units, low-stock alerts, and out-of-stock count.
  - Low-stock alerts table, category valuation breakdown, and recent stock movements.
  - `NotificationBell` combining REST API hydration, 30-second polling fallback, and real-time **SSE** (`/api/notifications/stream`) updates with mark-as-read / mark-all-read support.
- **Observability, Testing & CI:**
  - Unique `X-Request-ID` generation/echoing on responses and structured request/error logging (`requestContext` and `requestLogger` middleware).
  - Isolated PostgreSQL test database cleanup/seeding (`cleanAndSeedTestDb()`) with Vitest + Supertest integration test suites (`9` test files, `38` tests).
  - GitHub Actions CI pipeline running schema setup, TypeScript build, and integration tests on pushes and pull requests.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Backend** | Node.js, Express, TypeScript, PostgreSQL, Zod, JWT, Helmet, CORS, Cookie Parser, Vitest, Supertest |
| **Frontend** | React, TypeScript, Vite, Tailwind CSS, `@emailjs/browser` |
| **CI/CD** | GitHub Actions, PostgreSQL 16 Service Container |

---

## Testing & CI

### Running Backend Integration Tests Locally

```bash
cd backend
npm run build
npm test

## Project Structure

```text
.
├── .github/
│   └── workflows/
│       └── backend-ci.yml
├── backend/
│   └── src/
│       ├── config/
│       │   ├── db.ts
│       │   └── env.ts
│       ├── middleware/
│       │   ├── requestContext.ts
│       │   └── requestLogger.ts
│       ├── routes/
│       │   ├── authRoutes.ts
│       │   ├── categoryRoutes.ts
│       │   ├── productRoutes.ts
│       │   ├── stockAdjustmentRoutes.ts
│       │   ├── auditLogRoutes.ts
│       │   ├── reportRoutes.ts
│       │   ├── inventoryRoutes.ts
│       │   ├── governanceRoutes.ts
│       │   ├── notificationRoutes.ts
│       │   └── profileRoutes.ts
│       ├── tests/
│       └── app.ts
├── frontend/
│   └── src/
│       ├── components/
│       │   ├── AuthPage.tsx
│       │   ├── DashboardSummaryView.tsx
│       │   ├── ForgotResetPasswordView.tsx
│       │   ├── InventoryOperationsView.tsx
│       │   ├── NotificationBell.tsx
│       │   ├── ProductsStockView.tsx
│       │   ├── UserProfileView.tsx
│       │   └── UsersGovernanceView.tsx
│       ├── services/
│       │   ├── authApi.ts
│       │   └── reportsApi.ts
│       ├── vite-env.d.ts
│       └── App.tsx
├── docs/
│   ├── ARCHITECTURE.md
│   ├── API_AND_RBAC.md
│   └── TEST_PLAN.md
└── README.md