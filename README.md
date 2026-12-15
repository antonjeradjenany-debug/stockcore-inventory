# StockCore — Full-Stack Inventory Management System

StockCore is a full-stack inventory management and stock-control application built with **Node.js**, **Express**, **TypeScript**, and **PostgreSQL** on the backend, paired with **React**, **TypeScript**, **Vite**, and **Tailwind CSS** on the frontend. It supports **Role-Based Access Control (RBAC)** (`SUPER_ADMIN`, `ADMIN`, `STAFF`), **JWT + Google Sign-In** authentication, **Zod** request validation, **LKR** inventory valuation, **Server-Sent Events (SSE)** real-time notifications, **Supplier & Purchase Order Management**, and **EmailJS** password recovery.

---

## Key Features

- **Authentication & Account Recovery:**
  - Local email/password sign-in and staff registration with client + server validation.
  - Google Sign-In (`VITE_GOOGLE_CLIENT_ID`) token verification with the backend.
  - Forgot / Reset Password flow using a 6-digit verification code sent via **EmailJS** with countdown timer and password complexity checks.
  - Self-service profile update and password change (`UserProfileView`).
- **Role-Based Access Control (RBAC):**
  - `SUPER_ADMIN`: Full access across overview, catalog CRUD (including delete), inventory operations, supplier and purchase order management, user management, role changes, account activation/deactivation, and audit logs.
  - `ADMIN`: Access to overview, product catalog search/filter/create/edit, inventory stock operations (`IN`, `OUT`, `ADJUSTMENT`), and supplier/purchase order creation, status updates, and goods receiving.
  - `STAFF`: Read/filter access to dashboard summary, product catalog (with low-stock visibility), stock adjustment history, and supplier/purchase order records (read-only; stock adjustment, supplier, and purchase order mutations are restricted to `SUPER_ADMIN` and `ADMIN`).
- **Product Catalog & Stock Operations:**
  - Search by product name or SKU, filter by category, and toggle **Low stock only**.
  - Transactional stock adjustments (`IN`, `OUT`, `ADJUSTMENT`) with previous/new stock transition tracking and reason logging.
- **Supplier & Purchase Order Management (LKR):**
  - Manage supplier profiles (create, edit, search, and activate/deactivate) with contact number, email, and address details.
  - Create multi-item purchase orders (`PO-YYYYMMDD-XXXX`) in **LKR** with live total calculation and status lifecycle tracking (`DRAFT` → `SUBMITTED` → `PARTIALLY_RECEIVED` → `RECEIVED` / `CANCELLED`).
  - Transactional partial and full goods receiving that validates remaining quantities, blocks receiving on `DRAFT`/`CANCELLED` orders, increments product stock automatically, and logs `Stock IN` inventory movements.
  - Dedicated **Suppliers & POs** workspace (`ProcurementWorkspaceView`) featuring live purchase KPIs, recent purchase activities, search/status filtering, and role-based access controls.
- **Dashboard & Real-Time Notifications:**
  - KPI cards for total inventory value (`LKR`), total stock units, low-stock alerts, and out-of-stock count.
  - Low-stock alerts table, category valuation breakdown, and recent stock movements.
  - `NotificationBell` combining REST API hydration, 30-second polling fallback, and real-time **SSE** (`/api/notifications/stream`) updates with mark-as-read / mark-all-read support.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Backend** | Node.js, Express, TypeScript, PostgreSQL, Zod, JWT, Helmet, CORS, Cookie Parser |
| **Frontend** | React, TypeScript, Vite, Tailwind CSS, `@emailjs/browser` |

---

## Project Structure

```text
.
├── backend/
│   └── src/
│       ├── config/
│       │   ├── db.ts
│       │   └── env.ts
│       ├── routes/
│       │   ├── authRoutes.ts
│       │   ├── categoryRoutes.ts
│       │   ├── productRoutes.ts
│       │   ├── stockAdjustmentRoutes.ts
│       │   ├── supplierRoutes.ts
│       │   ├── purchaseOrderRoutes.ts
│       │   ├── auditLogRoutes.ts
│       │   ├── reportRoutes.ts
│       │   ├── inventoryRoutes.ts
│       │   ├── governanceRoutes.ts
│       │   ├── notificationRoutes.ts
│       │   └── profileRoutes.ts
│       └── app.ts
├── frontend/
│   └── src/
│       ├── components/
│       │   ├── AuthPage.tsx
│       │   ├── DashboardSummaryView.tsx
│       │   ├── ForgotResetPasswordView.tsx
│       │   ├── InventoryOperationsView.tsx
│       │   ├── NotificationBell.tsx
│       │   ├── ProcurementWorkspaceView.tsx
│       │   ├── ProductsStockView.tsx
│       │   ├── UserProfileView.tsx
│       │   └── UsersGovernanceView.tsx
│       ├── services/
│       │   ├── authApi.ts
│       │   ├── procurementApi.ts
│       │   └── reportsApi.ts
│       ├── vite-env.d.ts
│       └── App.tsx
├── docs/
│   ├── ARCHITECTURE.md
│   ├── API_AND_RBAC.md
│   └── TEST_PLAN.md
└── README.md