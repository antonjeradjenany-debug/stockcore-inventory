# API Endpoints & RBAC Matrix

## Role Permissions Matrix

| Capability / Area | `STAFF` | `ADMIN` | `SUPER_ADMIN` |
| :--- | :---: | :---: | :---: |
| Dashboard Summary (`/api/reports/summary`) | Yes | Yes | Yes |
| View & Filter Products (`/api/products`) | Yes | Yes | Yes |
| Create & Edit Products (`POST` / `PATCH /api/products`) | No | Yes | Yes |
| Delete Products (`DELETE /api/products/:id`) | No | No | Yes |
| Execute Stock Operations (`POST /api/inventory/transactions`) | No | Yes | Yes |
| View Inventory Transactions (`/api/inventory/transactions`) | No | Yes | Yes |
| Users, Role Changes & Status (`/api/governance/users/*`) | No | No | Yes |
| System Audit Logs (`/api/governance/audit-logs`) | No | No | Yes |
| Own Profile & Password (`/api/profile`) | Yes | Yes | Yes |
| Notifications & SSE Stream (`/api/notifications/*`) | Yes | Yes | Yes |

---

## Core Backend Routes Mounted in `app.ts`

- `GET /api/health` — Checks database connectivity (`200` when connected, `503` when unavailable).
- `/api/auth` — Login, register, logout, Google auth, and password reset endpoints.
- `/api/categories` — Category management routes.
- `/api/products` — Product catalog listing (with `search`, `categoryId`, `lowStock` filters) and CRUD routes.
- `/api/stock-adjustments` — Stock adjustment endpoints.
- `/api/inventory` — Inventory transactions (`GET /api/inventory/transactions`, `POST /api/inventory/transactions`).
- `/api/reports` — Aggregated dashboard reporting (`GET /api/reports/summary` returning LKR valuation, low-stock alerts, category breakdown, and recent movements).
- `/api/governance` — User management, role assignment, status toggle, and audit logs.
- `/api/notifications` — Notification list, SSE stream (`/api/notifications/stream`), and read-state endpoints.
- `/api/profile` — Profile retrieval, update (`PATCH /api/profile`), and password change (`POST /api/profile/change-password`).
- `/api/audit-logs` — Audit log routes.