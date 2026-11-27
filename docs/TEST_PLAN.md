# StockCore Test Plan

## 1. Objective & Scope
Verify API behavior, authentication/RBAC enforcement, inventory & stock adjustment workflows, query features (search, filtering, sorting, pagination), and error handling across the StockCore backend (`Express` + `PostgreSQL`) using an isolated test database (`task_inventory_test_db`).

### In Scope
- Health check (`/api/health`) and unknown route handling (`404`)
- Authentication & session endpoints (`/api/auth/*`)
- Role-Based Access Control (`SUPER_ADMIN`, `ADMIN`, `STAFF`)
- Product catalog CRUD (`/api/products/*`)
- Inventory transactions (`/api/inventory/transactions`) & stock adjustments (`/api/stock-adjustments`)
- Search, filtering, sorting, pagination, and malformed/DB error responses

### Out of Scope
- Frontend React UI rendering/E2E browser tests
- Production database (`task_inventory_db`) mutation/truncation

## 2. Test Environment & Database Isolation
- **Test Runner:** Vitest + Supertest
- **Environment:** `NODE_ENV=test`
- **Database:** `task_inventory_test_db` (separate from `task_inventory_db`)
- **Reset Strategy:** Truncate transactional/domain tables (`inventory_transactions`, `notifications`, `audit_logs`, `password_reset_tokens`, `user_sessions`, `products`, `categories`, `users`) with `RESTART IDENTITY CASCADE` between test runs while preserving `roles` (`SUPER_ADMIN`, `ADMIN`, `STAFF`), guarded by a safety check that refuses reset if `NODE_ENV !== 'test'` or database name does not indicate a test DB.

## 3. Test Case Matrix (30 Cases)

### A. Health & Middleware (TC-01 to TC-03)
| ID | Scenario | Endpoint / Method | Expected Result |
| :--- | :--- | :--- | :--- |
| TC-01 | Healthy API & DB probe | `GET /api/health` | `200`, `{ status: "ok", database: "connected" }`, `X-Request-ID` header present |
| TC-02 | Unknown route fallback | `GET /api/non-existent` | `404`, `{ message: "Route not found" }`, `X-Request-ID` header present |
| TC-03 | Caller-supplied `X-Request-ID` echoed | `GET /api/health` (`X-Request-ID: req-test-123`) | `200` with `X-Request-ID: req-test-123` |

### B. Authentication & Session Lifecycle (TC-04 to TC-10)
| ID | Scenario | Endpoint / Method | Expected Result |
| :--- | :--- | :--- | :--- |
| TC-04 | Register new user with valid payload | `POST /api/auth/register` | `201`, user created with default `STAFF` role |
| TC-05 | Reject duplicate email registration | `POST /api/auth/register` | `400` or `409` error response; no duplicate user row |
| TC-06 | Reject invalid email / weak password | `POST /api/auth/register` | `400` validation error |
| TC-07 | Login with valid credentials | `POST /api/auth/login` | `200`, access token / session issued |
| TC-08 | Reject login with wrong password or unknown user | `POST /api/auth/login` | `401` unauthorized response |
| TC-09 | Refresh session token | `POST /api/auth/refresh` | `200` with valid refresh token/cookie; `401` when missing/invalid |
| TC-10 | Logout revokes session & forgot/reset password flow | `POST /api/auth/logout`, `POST /api/auth/forgot-password`, `POST /api/auth/reset-password` | `200` on logout/forgot-password; `400`/`401` on invalid reset token |

### C. Role-Based Access Control (RBAC) (TC-11 to TC-16)
| ID | Scenario | Endpoint / Method | Expected Result |
| :--- | :--- | :--- | :--- |
| TC-11 | Unauthenticated request to protected route | `GET /api/products` | `401` unauthorized |
| TC-12 | `STAFF` allowed to read products & stock adjustments | `GET /api/products`, `GET /api/stock-adjustments` | `200` |
| TC-13 | `STAFF` denied creating/updating products | `POST /api/products`, `PATCH /api/products/:id` | `403` forbidden |
| TC-14 | `STAFF` denied deleting products | `DELETE /api/products/:id` | `403` forbidden |
| TC-15 | `ADMIN` allowed to create/update products, denied deleting | `POST /api/products`, `DELETE /api/products/:id` | `201` on create, `403` on delete |
| TC-16 | `STAFF` denied admin-only inventory transactions | `GET /api/inventory/transactions`, `POST /api/inventory/transactions` | `403` forbidden (`200`/`201` for `ADMIN` / `SUPER_ADMIN`) |

### D. Product CRUD & Validation (TC-17 to TC-22)
| ID | Scenario | Endpoint / Method | Expected Result |
| :--- | :--- | :--- | :--- |
| TC-17 | Create product as `ADMIN` / `SUPER_ADMIN` | `POST /api/products` | `201`, persisted in `task_inventory_test_db` |
| TC-18 | Reject duplicate product `sku` | `POST /api/products` | `400` or `409` error |
| TC-19 | Reject negative `unit_price` or negative `stock_quantity` | `POST /api/products` | `400` validation error |
| TC-20 | Fetch product by valid UUID | `GET /api/products/:id` | `200` with matching product |
| TC-21 | Update product fields (`PATCH`) | `PATCH /api/products/:id` | `200` with updated fields |
| TC-22 | Soft/hard delete product as `SUPER_ADMIN` & fetch missing ID | `DELETE /api/products/:id`, `GET /api/products/:id` | `200`/`204` on delete; `404` on subsequent lookup |

### E. Stock Adjustments, Querying & Error Handling (TC-23 to TC-30)
| ID | Scenario | Endpoint / Method | Expected Result |
| :--- | :--- | :--- | :--- |
| TC-23 | Record stock adjustment (`RESTOCK` / `SALE_DEDUCTION`) | `POST /api/stock-adjustments` | `201` and product stock updates accurately |
| TC-24 | Reject stock adjustment causing negative stock | `POST /api/stock-adjustments` | `400` error; product stock remains unchanged |
| TC-25 | List stock adjustments & inventory transactions | `GET /api/stock-adjustments`, `GET /api/inventory/transactions` | `200` with recorded entries |
| TC-26 | Search products by name or SKU | `GET /api/products?search=...` | `200` returning matching items only |
| TC-27 | Filter products by category or stock state | `GET /api/products?categoryId=...` | `200` returning filtered items |
| TC-28 | Sort products (`sortBy` / `order`) | `GET /api/products?sortBy=...` | `200` in requested order |
| TC-29 | Paginate products (`page` / `limit`) | `GET /api/products?page=1&limit=2` | `200` with bounded page size & pagination metadata |
| TC-30 | Malformed UUID / invalid payload / DB failure handling | `GET /api/products/not-a-uuid`, `POST /api/products` (`{}`) | `400` or `404` cleanly without leaking stack traces |

## 4. Defect & Pass/Fail Criteria
- **Pass:** All 30 test cases execute against `task_inventory_test_db` with expected status codes and zero leakage into `task_inventory_db`.
- **Fail / Defect:** Any unexpected `500` on invalid input, RBAC bypass (`2xx` on unauthorized role), stock race/negative stock corruption, or missing `X-Request-ID`.