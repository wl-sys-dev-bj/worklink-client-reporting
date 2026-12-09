# WORK LINK INTERNATIONAL PVT. LTD. — Employee Collection & Document Management Portal

Secure, role-isolated internal web portal for managing employee-wise client collection files, integer-paisa payment ledgers with mandatory Reference Codes, private identity document uploads, admin document reviews, reports, and immutable audit logs.

## Architecture Overview

- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS v4.
- **Backend Server (`server.ts`)**: Node.js + Express providing Helmet security headers, rate limiting, Firebase ID token cryptographic verification (`verifyIdToken`), Firestore REST ownership checks, magic-byte file content validation, and private file streaming (zero public download URLs).
- **Database & Auth**: Firebase Authentication + Cloud Firestore (`firestoreDatabaseId` configured in `firebase-applet-config.json`), protected by hardened `firestore.rules`.
- **Private Document Storage**: Server-side confined storage (`DOCUMENT_STORAGE_DIR` / `data/private_documents`) accessed exclusively through authenticated `/api/documents/*` endpoints after verifying Firebase ID tokens and Firestore record ownership. A starter `storage.rules` is also included for Google Cloud / Firebase Storage deployments.

## Authentication & Role Model

1. **No Public Self-Registration**: Unprovisioned accounts cannot access portal data.
2. **Administrator (`admin`)**:
   - Bootstrapped company administrator (`worklinkinternational41@gmail.com` with verified email) or UIDs explicitly added to `/admins/{uid}` by an existing admin.
   - Provisions employees using strictly **Employee ID** and **Employee Name** (plus assigned sign-in email), edits/deactivates employee access, reviews all records/documents, approves refunds/adjustments, views audit logs, and exports reports.
3. **Employee (`employee`)**:
   - Signs in via an administrator-provisioned account (`employeeInvites` -> `employees/{uid}` atomic binding on first verified sign-in).
   - Can only read, create, and manage their own client records, append payments with Reference Codes, and upload/view documents for their own files.

### Enabling Optional Email/Password Sign-In
By default, AI Studio Firebase provisioning enables **Google Sign-In**. If your organization also wants staff to sign in with Email & Password:
1. Open the [Firebase Console](https://console.firebase.google.com/) for your project (`gen-lang-client-0524367006`).
2. Navigate to **Authentication → Sign-in method**.
3. Enable **Email/Password** and save.
4. Ensure employee emails are verified before sign-in (`email_verified == true` is enforced by `firestore.rules`).

### Note on Starter Tier vs User-Owned Firebase Projects
On Google-hosted Starter Tier projects, Firebase Admin SDK IAM operations (`createUser`, `setCustomUserClaims`, server-side Admin Firestore writes) are restricted. This portal therefore verifies ID tokens with `verifyIdToken()` (which requires no IAM) and enforces ownership on the server by forwarding the caller's verified token to the Firestore REST API under `firestore.rules`. If you upgrade to a user-owned Firebase project with Cloud Billing, you can additionally deploy `storage.rules` and run server-side Admin SDK scripts.

## Setup & Commands

```bash
# Install dependencies
npm install

# Run development server (Express + Vite on port 3000)
npm run dev

# Build production bundle
npm run build

# Start production server
NODE_ENV=production npm start

# Run TypeScript check, Firestore rules lint, and automated tests
npm run lint
npm run lint:rules
npm test
```

## Environment Variables (`.env.example`)

- `PORT`: Server listening port (defaults to `3000`).
- `MAX_UPLOAD_MB`: Maximum per-file upload size in MB (default `10`).
- `DOCUMENT_STORAGE_DIR`: Optional absolute path to a persistent private volume outside `public/` and `dist/`.

## Backups, Retention & Account Recovery

1. **Automated Backups**: Schedule daily Firestore managed exports (`gcloud firestore export`) and snapshot backups of `DOCUMENT_STORAGE_DIR` to encrypted cloud storage.
2. **Retention**: Employee and client records are preserved rather than deleted; departed staff are deactivated (`active: false`) to immediately revoke access while preserving financial history.
3. **Account Recovery**: Employees using Email/Password can trigger password reset via the **Forgot password?** link on the login screen; Google Workspace users recover access via Google Admin Console.
4. **Rule Deployment**: Deploy `firestore.rules`, `firestore.indexes.json`, and `storage.rules` via Firebase CLI before production launch.
