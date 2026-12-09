# StockCore Test Plan

## 1. Objective & Scope
Verify API behavior, authentication/RBAC enforcement, product & category management, inventory & stock adjustment workflows, governance & notifications, query features (search, filtering, sorting, pagination), request tracing (`X-Request-ID`), and error handling across the StockCore backend (`Express` + `PostgreSQL`) using an isolated test database (`task_inventory_test_db`).

### In Scope
- Health check (`/api/health`), request ID propagation (`X-Request-ID`), and unknown route handling (`404`)
- Authentication & session endpoints (`/api/auth/*`)
- Role-Based Access Control (`SUPER_ADMIN`, `ADMIN`, `STAFF`)
- Product catalog CRUD (`/api/products/*`), categories (`/api/categories/*`), and profile (`/api/profile/*`)
- Inventory transactions (`/api/inventory/transactions`) & stock adjustments (`/api/stock-adjustments`)
- Governance (`/api/governance/*`), notifications (`/api/notifications/*`), and dashboard/reports endpoints
- Search, filtering, sorting, pagination, and malformed/DB error responses

### Out of Scope
- Frontend React UI rendering/E2E browser tests
- Production database (`task_inventory_db`) mutation/truncation

## 2. Test Environment & Database Isolation
- **Test Runner:** Vitest + Supertest (`9` test files, `38` tests)
- **Environment:** `NODE_ENV=test`
- **Database:** `task_inventory_test_db` (separate from `task_inventory_db`; provisioned via PostgreSQL 16 service container in CI)
- **Reset Strategy:** Truncate transactional/domain tables (`inventory_transactions`, `notifications`, `audit_logs`, `password_reset_tokens`, `user_sessions`, `products`, `categories`, `users`) with `RESTART IDENTITY CASCADE` between test runs while preserving `roles` (`SUPER_ADMIN`, `ADMIN`, `STAFF`), guarded by a safety check that refuses reset if `NODE_ENV !== 'test'` or database name does not indicate a test DB.

## 3. Test Case Matrix (35 Cases)

### A. Health & Middleware (TC-01 to TC-03)
| Test Case ID | Test Scenario | Request Method | Endpoint | Test Input | Expected Result | Actual Result | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| TC-01 | Healthy API & DB probe | `GET` | `/api/health` | None | `200`, DB status ok, `X-Request-ID` header present | Passed in Vitest & CI | PASS |
| TC-02 | Unknown route fallback | `GET` | `/api/non-existent` | None | `404` error response with `X-Request-ID` header | Passed in Vitest & CI | PASS |
| TC-03 | Caller-supplied `X-Request-ID` echoed | `GET` | `/api/health` | Header `X-Request-ID: req-test-123` | `200` with `X-Request-ID: req-test-123` | Passed in Vitest & CI | PASS |

### B. Authentication & Session Lifecycle (TC-04 to TC-10)
| Test Case ID | Test Scenario | Request Method | Endpoint | Test Input | Expected Result | Actual Result | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| TC-04 | Register new user with valid payload | `POST` | `/api/auth/register` | Valid email, password, name | `201`, user created with default `STAFF` role | Passed in Vitest & CI | PASS |
| TC-05 | Reject duplicate email registration | `POST` | `/api/auth/register` | Existing user email | `400` or `409`; no duplicate user row | Passed in Vitest & CI | PASS |
| TC-06 | Reject invalid email / weak password | `POST` | `/api/auth/register` | Invalid email / short password | `400` validation error | Passed in Vitest & CI | PASS |
| TC-07 | Login with valid credentials | `POST` | `/api/auth/login` | Valid email & password | `200`, access token / session issued | Passed in Vitest & CI | PASS |
| TC-08 | Reject login with wrong password or unknown user | `POST` | `/api/auth/login` | Wrong password / non-existent email | `401` unauthorized response | Passed in Vitest & CI | PASS |
| TC-09 | Refresh session token | `POST` | `/api/auth/refresh` | Valid vs missing/invalid token | `200` with valid token; `401` when missing/invalid | Passed in Vitest & CI | PASS |
| TC-10 | Logout & forgot/reset password flow | `POST` | `/api/auth/logout`, `/api/auth/forgot-password`, `/api/auth/reset-password` | Auth token / email / invalid reset token | `200` on valid flows; `400`/`401` on invalid reset token | Passed in Vitest & CI | PASS |

### C. Role-Based Access Control (RBAC) (TC-11 to TC-16)
| Test Case ID | Test Scenario | Request Method | Endpoint | Test Input | Expected Result | Actual Result | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| TC-11 | Unauthenticated request to protected route | `GET` | `/api/products` | No auth header/cookie | `401` unauthorized | Passed in Vitest & CI | PASS |
| TC-12 | `STAFF` allowed to read products & stock adjustments | `GET` | `/api/products`, `/api/stock-adjustments` | `STAFF` JWT | `200` | Passed in Vitest & CI | PASS |
| TC-13 | `STAFF` denied creating/updating products | `POST`, `PATCH` | `/api/products`, `/api/products/:id` | `STAFF` JWT + product payload | `403` forbidden | Passed in Vitest & CI | PASS |
| TC-14 | `STAFF` denied deleting products | `DELETE` | `/api/products/:id` | `STAFF` JWT + product ID | `403` forbidden | Passed in Vitest & CI | PASS |
| TC-15 | `ADMIN` allowed to create/update products, denied deleting | `POST`, `DELETE` | `/api/products`, `/api/products/:id` | `ADMIN` JWT + product payload/ID | `201` on create, `403` on delete | Passed in Vitest & CI | PASS |
| TC-16 | `STAFF` denied stock adjustment creation & admin-only transactions | `POST` | `/api/stock-adjustments`, `/api/inventory/transactions` | `STAFF` JWT vs `ADMIN`/`SUPER_ADMIN` JWT | `403` for `STAFF`; `200`/`201` for `ADMIN`/`SUPER_ADMIN` | Passed in Vitest & CI | PASS |

### D. Product CRUD & Validation (TC-17 to TC-22)
| Test Case ID | Test Scenario | Request Method | Endpoint | Test Input | Expected Result | Actual Result | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| TC-17 | Create product as `ADMIN` / `SUPER_ADMIN` | `POST` | `/api/products` | Valid SKU, name, price, stock | `201`, persisted in `task_inventory_test_db` | Passed in Vitest & CI | PASS |
| TC-18 | Reject duplicate product `sku` | `POST` | `/api/products` | Duplicate `sku` | `400` or `409` error | Passed in Vitest & CI | PASS |
| TC-19 | Reject negative `unit_price` or negative `stock_quantity` | `POST` | `/api/products` | Negative price or stock | `400` validation error | Passed in Vitest & CI | PASS |
| TC-20 | Fetch product by valid ID | `GET` | `/api/products/:id` | Valid product ID | `200` with matching product | Passed in Vitest & CI | PASS |
| TC-21 | Update product fields (`PATCH`) | `PATCH` | `/api/products/:id` | Updated name/price/threshold | `200` with updated fields | Passed in Vitest & CI | PASS |
| TC-22 | Delete product as `SUPER_ADMIN` & fetch missing ID | `DELETE`, `GET` | `/api/products/:id` | Valid ID then deleted/missing ID | `200`/`204` on delete; `404` on missing lookup | Passed in Vitest & CI | PASS |

### E. Stock Adjustments, Querying, Modules & Error Handling (TC-23 to TC-35)
| Test Case ID | Test Scenario | Request Method | Endpoint | Test Input | Expected Result | Actual Result | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| TC-23 | Record valid stock adjustment (`ADMIN` / `SUPER_ADMIN`) | `POST` | `/api/stock-adjustments` | Valid product ID, type, quantity | `200`/`201` and product stock updates accurately | Passed in Vitest & CI | PASS |
| TC-24 | Reject stock adjustment causing negative stock | `POST` | `/api/stock-adjustments` | Excess deduction quantity | `400` error; stock remains unchanged | Passed in Vitest & CI | PASS |
| TC-25 | List stock adjustments & inventory transactions | `GET` | `/api/stock-adjustments`, `/api/inventory/transactions` | Authenticated request | `200` with recorded entries | Passed in Vitest & CI | PASS |
| TC-26 | Search products by name or SKU | `GET` | `/api/products` | `?search=<query>` | `200` returning matching items only | Passed in Vitest & CI | PASS |
| TC-27 | Filter products by category or stock state | `GET` | `/api/products` | `?categoryId=...` / low-stock filter | `200` returning filtered items | Passed in Vitest & CI | PASS |
| TC-28 | Sort products | `GET` | `/api/products` | `?sortBy=...&order=...` | `200` in requested sort order | Passed in Vitest & CI | PASS |
| TC-29 | Paginate products | `GET` | `/api/products` | `?page=1&limit=2` | `200` with bounded page size & pagination metadata | Passed in Vitest & CI | PASS |
| TC-30 | Malformed ID / invalid payload / DB error handling | `GET`, `POST` | `/api/products/invalid-id`, `/api/products` | Invalid ID / `{}` | `400` or `404` cleanly without leaking stack traces | Passed in Vitest & CI | PASS |
| TC-31 | Categories listing & management | `GET`, `POST` | `/api/categories` | Auth token + category payload | `200` on list; `201`/`400`/`403` per role & payload | Passed in Vitest & CI | PASS |
| TC-32 | User profile retrieval & update | `GET`, `PATCH` | `/api/profile` | Auth token + profile fields | `200` with updated profile details | Passed in Vitest & CI | PASS |
| TC-33 | Governance user/role/status & audit logs | `GET`, `POST`, `PATCH` | `/api/governance/users`, `/api/governance/audit-logs` | `SUPER_ADMIN` JWT vs non-super-admin | `200`/`201` for `SUPER_ADMIN`; `403` for `ADMIN`/`STAFF` | Passed in Vitest & CI | PASS |
| TC-34 | Notifications list, mark read & stream | `GET`, `PATCH` | `/api/notifications`, `/api/notifications/:id/read`, `/api/notifications/read-all` | Auth token | `200`/`204` for authenticated user; `401` unauthenticated | Passed in Vitest & CI | PASS |
| TC-35 | Dashboard / reports statistics | `GET` | `/api/reports/summary` (or active reports route) | Auth token | `200` with expected summary/metrics structure | Passed in Vitest & CI | PASS |

## 4. Defect & Pass/Fail Criteria
- **Pass:** All integration tests execute against `task_inventory_test_db` with expected status codes, `X-Request-ID` tracking, and zero leakage into `task_inventory_db`.
- **Fail / Defect:** Any unexpected `500` on invalid input, RBAC bypass (`2xx` on unauthorized role), stock race/negative stock corruption, or missing `X-Request-ID`.