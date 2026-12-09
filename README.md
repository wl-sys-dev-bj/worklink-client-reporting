# WORK LINK INTERNATIONAL PVT. LTD. — Employee Collection & Document Management Portal

Secure, role-isolated internal web portal for managing employee-wise client collection files, integer-paisa payment ledgers with mandatory Reference Codes, private identity document uploads (up to 200 MB per file), admin document reviews, reports, and immutable audit logs.

## Architecture Overview

- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS v4.
- **Database & Auth**: Firebase Authentication (Google Sign-In & optional Email/Password) + Cloud Firestore (`firestoreDatabaseId` configured in `firebase-applet-config.json`), protected by hardened `firestore.rules`.
- **Private Document Storage**: Server-side confined storage (`DOCUMENT_STORAGE_DIR` / `data/private_documents`) verified with Firebase ID tokens (`verifyIdToken`) and Firestore REST ownership checks, with automatic Firebase Storage (`storage.rules`) fallback when deployed on static hosts.

## Authentication & Role Model

1. **No Public Self-Registration**: Unprovisioned accounts cannot access portal data.
2. **Administrator (`admin`)**:
   - Primary company administrator (`worklinkinternational41@gmail.com`) or UIDs explicitly added to `/admins/{uid}`.
   - Provisions employees using strictly **Employee ID**, **Employee Name**, and assigned sign-in email (`employeeInvites` -> `employees/{uid}` atomic claim on first verified sign-in).
3. **Employee (`employee`)**:
   - Signs in via Firebase Authentication using their administrator-provisioned company email.
   - Can only read, create, and manage their own client records, append payments, and upload/view documents for their own files.

## Setup & Commands

```bash
# 1. Install dependencies
npm install

# 2. Run development server (Express + Vite on port 3000)
npm run dev

# 3. Build production bundle & start server
npm run build
npm start

# 4. Run TypeScript check, Firestore rules lint, and tests
npm run lint
npm run lint:rules
npm test
```

## Environment Variables (`.env.example`)

- `PORT`: Server listening port (defaults to `3000`).
- `MAX_UPLOAD_MB`: Maximum per-file upload size in MB on Node server (default `200`).
- `DOCUMENT_STORAGE_DIR`: Optional path to a persistent private volume outside `public/` and `dist/`.
