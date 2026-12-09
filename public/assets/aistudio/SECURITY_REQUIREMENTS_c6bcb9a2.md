# Security Requirements — Mandatory Before Real Use

This system handles passport images, citizenship documents, photographs, contact details and
financial records. Treat it as a sensitive-data application.

## Identity and access
- No public sign-up.
- Provision employee accounts through admin-only trusted server operations.
- Use Firebase Authentication and verify ID tokens on server endpoints.
- Use custom claims or a trusted server-side role record for `admin` / `employee`.
- Never trust role, employee UID, employee ID or ownership sent by the browser.
- Default deny for unspecified database and storage paths.
- Enforce record-level ownership on every read, write, list, preview and download.
- Deactivate accounts promptly when employment ends.
- Require strong passwords and a secure password reset process.
- Consider multi-factor authentication for administrators.

## Document protection
- Firebase Storage bucket must not allow public reads.
- Do not create permanent public download URLs for passports or citizenship files.
- Use authenticated SDK access or short-lived server-authorized downloads.
- Validate actual file content, size and allowed MIME type on the server.
- Allow only JPEG, PNG, WebP and PDF unless the administrator deliberately changes policy.
- Default maximum: 10 MB per file.
- Generate object names; sanitize display filenames.
- Consider malware scanning before files are made available for preview/download.
- Do not send identity documents to Gemini, OCR services or external APIs by default.
- Avoid caching sensitive document previews; use appropriate private cache controls.
- Prevent document IDs and storage paths from becoming authorization shortcuts.

## Financial integrity
- Store NPR values as integer paisa or another decimal-safe format.
- Calculate paid/pending values from confirmed transaction records.
- Require Reference Code for every payment.
- Do not permit employees to edit/delete confirmed payments.
- Refunds/corrections must be separately recorded and admin-authorized.
- Use database transactions for payment creation and aggregate updates.
- Maintain an audit trail.

## Application security
- HTTPS only in production.
- Keep secrets and service-account credentials server-side only.
- Never commit `.env`, service-account JSON, private keys or tokens.
- Use server-side validation and parameterized database access.
- Protect cookie-based sessions with Secure, HttpOnly and SameSite settings.
- Apply CSRF protection where applicable.
- Apply rate limits to login, password reset and upload endpoints.
- Protect against XSS, injection, IDOR, CSRF, path traversal and unsafe file uploads.
- Use security headers and a restrictive Content Security Policy where practical.
- Avoid exposing stack traces or internal errors to end users.
- Do not log passwords, tokens, document contents or full passport numbers.

## Backups and operations
- Configure automated Firestore and Storage backups/export procedures.
- Test restore procedures before production.
- Restrict Firebase/Google Cloud console access to trusted administrators.
- Monitor failed logins, unusual downloads and permission denials.
- Document retention and secure deletion rules.
- Use separate development/test and production projects.
- Review Firebase Rules after every AI Studio-generated change.
- Review Google Cloud/Firebase billing and storage costs.

## Important legal and operational note
Before collecting real personal documents, have the company confirm its lawful basis, notices,
consent/authorization where required, retention period, access policy and cross-border hosting
arrangements under applicable Nepalese law and any relevant destination-country requirements.
This technical pack is not legal advice.

## First-admin provisioning
Do not create an `isAdmin` field that users can edit. Use a trusted server-side Admin SDK script
or controlled administrative procedure to assign a custom claim such as `{ role: "admin" }`.
Never expose that script or privileged credentials in the browser.
