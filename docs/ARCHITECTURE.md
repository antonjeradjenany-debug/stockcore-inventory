---

### `docs/ARCHITECTURE.md`

```markdown
# StockCore Architecture & Workflows

## 1. System Overview

StockCore follows a client-server architecture:

- **Express API (`backend/src/app.ts`)**: Configures `helmet()`, credentialed `cors()`, JSON body parsing (`1mb`), `cookieParser()`, database health checks (`/api/health`), and modular `/api/*` route groups.
- **React Workspace (`frontend/src/App.tsx`)**: Manages token/user session persistence across `localStorage` (`rememberMe = true`) and `sessionStorage` (`rememberMe = false`), filters navigation tabs by role, and renders the active workspace view.

---

## 2. Authentication & Session Lifecycle

1. **Sign In / Register (`AuthPage.tsx` + `authApi.ts`)**:
   - Sends credentials to `/api/auth/login` or `/api/auth/register`.
   - Supports Google Sign-In via Google Identity Services (`google.accounts.id`) exchanging `idToken` at `/api/auth/google`.
2. **Session Persistence & Expiry**:
   - Stores `inventory_access_token`, `inventory_refresh_token`, and `inventory_auth_user`.
   - Any `401` response from protected endpoints triggers `onUnauthorized` (`handleLogout`), revoking the refresh token if present and clearing client storage.
3. **Password Recovery (`ForgotResetPasswordView.tsx`)**:
   - Step 1 calls `POST /api/auth/request-reset-code` and sends the 6-digit code to the user's email through `@emailjs/browser` while starting an expiration countdown timer.
   - Step 2 validates code format (`6` digits), password complexity (`8+` chars, uppercase, lowercase, number), and confirmation match, then calls `POST /api/auth/reset-password`.

---

## 3. Validation & Data Integrity

- **Zod Schemas**:
  - Product creation and partial update schemas enforce string bounds, uppercase SKU normalization, numeric coercion (`z.coerce`), non-negative prices/stock/reorder thresholds, and non-empty update payloads.
  - Stock adjustment schemas validate UUID `productId`, allowed `ADJUSTMENT_TYPES` (`INITIAL_STOCK`, `RESTOCK`, `SALE_DEDUCTION`, `DAMAGE_LOSS`, `MANUAL_CORRECTION`), non-zero integer `quantity`, and `reason`.
- **Transactional Stock Updates**:
  - Stock operations update product quantities and record previous-to-new transitions in the transaction ledger.

---

## 4. Real-Time Notifications (`NotificationBell.tsx`)

- Fetches initial items from `GET /api/notifications?limit=30`.
- Opens an `EventSource` connection to `/api/notifications/stream?token=...` listening for `notification` events and deduplicating by `id`.
- Runs a `30s` polling interval as a fallback alongside automatic `EventSource` reconnection.
- Supports single-item (`PATCH /api/notifications/:id/read`) and bulk (`PATCH /api/notifications/read-all`) read updates.