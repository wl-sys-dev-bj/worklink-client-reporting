# WORK LINK INTERNATIONAL PVT. LTD. — Employee Collection & Document Management Portal

Secure, role-isolated internal web portal for managing employee-wise client collection files, integer-paisa payment ledgers with mandatory Reference Codes, private identity document uploads (up to 200 MB per file), admin document reviews, reports, and immutable audit logs.

## Architecture Overview

- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS v4.
- **Backend Server (`server.ts`)**: Node.js (v22.13+ / v24+) + Express providing Helmet security headers, rate limiting, salted `scrypt` password hashing, SHA-256 hashed bearer sessions, magic-byte file content validation, 200 MB chunked & direct private uploads, and authenticated file streaming (zero public download URLs).
- **Database**: Node.js built-in Internal SQLite (`node:sqlite`, `DatabaseSync`) with WAL journaling and `BEGIN IMMEDIATE` financial/audit transactions stored locally in `data/worklink.sqlite` (or `SQLITE_DB_PATH`).
- **Private Document Storage**: Server-side confined storage (`DOCUMENT_STORAGE_DIR` / `data/private_documents`) accessed exclusively through authenticated `/api/documents/*` endpoints after verifying session ownership.

## Authentication & Role Model

1. **No Public Self-Registration**: Unprovisioned accounts cannot access portal data.
2. **Administrator (`admin`)**:
   - Primary company administrator (`worklinkinternational41@gmail.com`) initialized on first run (or via `ADMIN_BOOTSTRAP_PASSWORD`).
   - Provisions employees using strictly **Employee ID**, **Employee Name**, and assigned sign-in email; manages active/deactivated access; reviews all client files and documents; approves adjustments/refunds; exports PDF/CSV reports and audit logs.
3. **Employee (`employee`)**:
   - Activates a provisioned account on first login or signs in with admin-issued credentials.
   - Can only view and manage their own client records, append payments with Reference Codes, and upload/view documents for their own files.

## Local Setup & Commands (Windows, macOS, Linux)

Requires **Node.js v22.13+ or v24+**.

```bash
# 1. Install dependencies (required before starting the server)
npm install

# 2. Build production frontend bundle
npm run build

# 3. Start portal server (http://localhost:3000)
npm start
```

For local development with Vite middleware:

```bash
npm run dev
```

TypeScript verification and automated tests:

```bash
npm run lint
npm test
```

## Environment Variables (`.env.example`)

- `PORT`: Server listening port (defaults to `3000`).
- `SQLITE_DB_PATH`: Optional path to the internal SQLite database file (defaults to `./data/worklink.sqlite`).
- `ADMIN_BOOTSTRAP_PASSWORD`: Optional server-side password override for the primary admin account.
- `MAX_UPLOAD_MB`: Maximum per-file upload size in MB (default `200`).
- `DOCUMENT_STORAGE_DIR`: Optional path to a persistent private volume outside `public/` and `dist/` (defaults to `./data/private_documents`).

## Backups & Retention

1. **Automated Backups**: Schedule regular backups of `data/worklink.sqlite` (along with `-wal`/`-shm` when live, or via SQLite backup) and `data/private_documents`.
2. **Retention**: Employee and client records are preserved rather than deleted; departed staff are deactivated (`active = 0`) to revoke active sessions immediately while preserving financial history.
