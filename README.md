# Wishes Bank LTD — Backend API Gateway Documentation

This directory contains the central financial backend API gateway for **Wishes Bank LTD**, implemented using Node.js, Express.js, TypeScript, and the official MongoDB Native Driver.

---

## 1. Technology & Design Principles

- **Runtime & Framework**: Node.js, Express.js, TypeScript
- **Database Engine**: MongoDB Atlas via official Native Driver (`mongodb` v6.x — no Mongoose/Prisma)
- **Database Name**: `wishes_bank_ltd` (configurable via `MONGODB_DB` or `DB_NAME`)
- **Authentication**: Stateless JSON Web Tokens (`jsonwebtoken`) with role-based claim verification
- **Double-Entry Ledger Integrity**: Real-time balance debit/credit consistency, atomic conditional updates (`availableBalance: { $gte: amount }`), and idempotency guards

---

## 2. Environment Variables

Create `.env` based on `.env.example`:

| Variable | Description | Required | Default |
|---|---|:---:|---|
| `PORT` | API server listen port | No | `5000` |
| `NODE_ENV` | Application environment (`development` / `production`) | No | `development` |
| `MONGODB_URI` | MongoDB Atlas or replica set connection string | Yes | — |
| `MONGODB_DB` | MongoDB database name | No | `wishes_bank_ltd` |
| `AUTH_SECRET` | Secret key for signing and verifying JWT tokens | Yes | — |
| `FRONTEND_URL` | Client origin allowed by CORS middleware | Yes | `http://localhost:3000` |
| `CORS_ORIGIN` | Alias for allowed CORS origin | No | `http://localhost:3000` |
| `ADMIN_EMAIL` | Default email used when seeding administrator | No | `admin@wishesbank.com` |
| `ADMIN_PASSWORD` | Default password used when seeding administrator | No | `Admin1234!` |

---

## 3. Database Collections & Indexes

1. **`users`**
   - Indexes: `{ email: 1 }` (unique), `{ role: 1 }`
2. **`accounts`**
   - Indexes: `{ accountNumber: 1 }` (unique), `{ userId: 1 }`
3. **`transactions`**
   - Indexes: `{ transactionId: 1 }` (unique), `{ userId: 1, createdAt: -1 }`, `{ isFlagged: 1 }`
4. **`deposit_requests`**
   - Indexes: `{ requestId: 1 }` (unique), `{ userId: 1 }`, `{ status: 1 }`
5. **`withdrawal_requests`**
   - Indexes: `{ requestId: 1 }` (unique), `{ userId: 1 }`, `{ status: 1 }`
6. **`loans`**
   - Indexes: `{ loanId: 1 }` (unique), `{ userId: 1 }`, `{ status: 1 }`
7. **`notifications`**
   - Indexes: `{ userId: 1, createdAt: -1 }`, `{ userId: 1, isRead: 1 }`
8. **`suspicious_flags`**
   - Indexes: `{ transactionId: 1 }` (unique), `{ status: 1 }`, `{ flaggedAt: -1 }`

---

## 4. API Endpoint Reference

### 🔐 Authentication (`/api/v1/auth`)
- `POST /auth/register` — Register a new Customer (immediate `ACTIVE`) or Staff (requires `PENDING` approval).
- `POST /auth/login` — Authenticate credentials; returns user profile and JWT.
- `GET /auth/me` — Retrieve currently authenticated user profile.
- `PATCH /auth/profile` — Update user profile details.

### 💳 Customer Banking (`/api/v1/customer`)
- `GET /customer/overview` — Aggregated account balances, spending trends, and active loan balances.
- `GET /customer/accounts` — Retrieve customer's active bank accounts.
- `POST /customer/transfers` — Execute fund transfer with PIN, duplicate check, and atomic debit/credit.
- `GET /customer/deposits` — List customer's deposit request history.
- `POST /customer/deposits` — Submit a new deposit request for staff review.
- `GET /customer/withdrawals` — List customer's withdrawal request history.
- `POST /customer/withdrawals` — Submit a new withdrawal request.
- `GET /customer/transactions` — Query transaction ledger with filters (search, type, status, dates, limit).
- `GET /customer/transactions/:id` — Retrieve receipt and verified transaction details.
- `GET /customer/loans` — List active financing facilities, schedules, and balances.
- `POST /customer/loans` — Apply for a loan facility (generates full amortization schedule).
- `POST /customer/loans/:id/repay` — Repay next loan installment; auto-transitions to `COMPLETED` when paid.
- `GET /customer/statements` — Query and export date-filtered transactions (JSON or CSV).

### 🛡️ Staff Operations (`/api/v1/staff`)
- `GET /staff/overview` — Operational queues and pending request counters.
- `GET /staff/customers` — Search customer directory and verified profiles.
- `GET /staff/customers/:id` — Detailed customer portfolio view.
- `GET /staff/accounts` — List bank accounts across customers.
- `GET /staff/transactions` — View bank-wide transaction stream.
- `GET /staff/transactions/pending` — Queue of pending deposit & withdrawal requests.
- `PATCH /staff/transactions/requests/:type/:id` — Review and approve or reject deposit/withdrawal.
- `POST /staff/transactions/:id/flag` — Flag suspicious transaction for Admin compliance investigation.
- `GET /staff/loans` — Queue of customer loan applications.
- `GET /staff/loans/:id` — Detailed loan application inspection.
- `POST /staff/loans/:id/notes` — Add internal staff underwriting notes.
- `PATCH /staff/loans/:id/forward` — Forward screened loan application to Admin for final decision.

### 🏛️ Executive Admin (`/api/v1/admin`)
- `GET /admin/overview` — Institution-wide financial metrics and volume statistics.
- `GET /admin/analytics` — Detailed transaction distribution, deposit vs withdrawal, and trends.
- `GET /admin/customers` — Comprehensive customer governance directory.
- `PATCH /admin/customers/:id/status` — Modify customer account status (`ACTIVE`, `BLOCKED`, `FROZEN`).
- `GET /admin/accounts` — View all bank accounts.
- `PATCH /admin/accounts/:id/status` — Update bank account status (`ACTIVE`, `FROZEN`, `BLOCKED`, `CLOSED`).
- `PATCH /admin/accounts/:id/limit` — Adjust daily transfer limit for designated account.
- `GET /admin/staff` — List staff officers.
- `GET /admin/staff-approvals` — Review pending staff registration applications.
- `PATCH /admin/staff-approvals` — Approve or reject staff registration.
- `GET /admin/transactions` — Master bank ledger with transaction inspection.
- `GET /admin/transactions/flagged` — Queue of suspicious transactions flagged by staff.
- `PATCH /admin/transactions/flagged/:id/resolve` — Adjudicate flagged transaction (`RESOLVED_VALID`, `RESOLVED_FRAUDULENT`, `DISMISSED`).
- `GET /admin/loans` — Master loan governance queue.
- `PATCH /admin/loans/:id/decision` — Approve or reject loan application.
- `POST /admin/loans/:id/disburse` — Atomically disburse loan funds into customer account.

### 🔔 Notifications (`/api/v1/notifications`)
- `GET /notifications` — Fetch user's notifications with pagination and read/unread filters.
- `GET /notifications/unread-count` — Retrieve unread notification count.
- `PATCH /notifications/:id/read` — Mark a single notification as read.
- `PATCH /notifications/read-all` — Mark all notifications as read.
- `DELETE /notifications/:id` — Delete a notification record.

---

## 5. Development & Verification Commands

```bash
# Install dependencies
npm install

# Run database seed (Creates Admin user)
npm run seed

# Run development server with ts-node-dev
npm run dev

# Compile TypeScript to JavaScript (dist/)
npm run build

# Start production server from dist/
npm start
```
