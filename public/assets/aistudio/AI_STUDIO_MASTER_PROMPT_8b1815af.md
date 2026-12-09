# MASTER BUILD PROMPT — WORK LINK INTERNATIONAL PVT. LTD.

Copy the complete prompt below into **Google AI Studio → Build mode**.

---

Build a complete, secure, professional, responsive full-stack web application named:

**WORK LINK INTERNATIONAL PVT. LTD. — Employee Collection & Document Management Portal**

This is a real recruitment-company internal business application, not a landing-page mockup.
Build working authentication, database persistence, secure document uploads, employee access
isolation, payment records, search, reports, and admin management. Do not use fake/demo data as
the permanent database. Do not leave buttons non-functional or use localStorage as the database.

## 1. Technology and project approach

Use the full-stack web app stack supported by Google AI Studio Build mode:
- React + TypeScript frontend.
- Server-side Node.js runtime for privileged operations and secure file handling.
- Firebase Authentication for user sign-in.
- Cloud Firestore for structured application data.
- Firebase Storage for private uploaded client documents.
- Firebase Security Rules for Firestore and Storage.
- A clean responsive UI using Tailwind CSS or the project's supported styling system.

Use Firebase integration when AI Studio offers it. If a specific service is not available in the
current Build environment, explain the limitation and implement a secure compatible alternative.
Do not silently replace persistent storage with browser storage.

## 2. Business purpose

The company needs to manage employees and the clients/collection files submitted by each employee.
The only employee profile details required in the employee directory are:
- Employee ID (unique, required).
- Employee Name (required).

Login credentials and authentication UID are separate security/account fields and must not be
displayed as extra employee profile fields. The administrator creates and assigns employee login
accounts. Employees must not be able to choose or change their employee identity.

Every client record must belong to exactly one employee. Organize the application around an
employee-wise collection list. An employee can access only their own clients, payments and files.
An administrator can access all employees and records.

## 3. Roles and authentication

Implement two roles:
1. ADMIN
   - Can create, edit, deactivate and view employee accounts.
   - Can view all employees, client records, payments and documents.
   - Can search, filter, export and review all records.
   - Can view audit logs and manage record status.
2. EMPLOYEE
   - Signs in using an administrator-provisioned account.
   - Can view only their own employee profile and records.
   - Can create client collection records and upload documents for their own records.
   - Can view their own payments and calculated balances.
   - Cannot view another employee's records, change their employee UID/ID, assign themselves
     another employee, create admins, or change roles.

Use secure email/password sign-in or another supported account method appropriate for individual
employee accounts. Do not allow public self-registration. If Google AI Studio's Firebase setup
defaults to Google Sign-In, configure the appropriate supported sign-in method for employees and
document the setup. Use Firebase custom claims or a trusted server-side role mapping for roles.
Never trust a role value supplied by the browser. Never allow a user to grant themselves ADMIN.

Require secure session handling, sign-out, password reset/recovery, and account deactivation.
Use generic login error messages that do not reveal whether an account exists.

## 4. Main pages

Create a professional sidebar layout with these pages:

### A. Login
- Company name and professional logo text.
- Email/username and password fields as supported by the chosen auth provider.
- Sign-in, show/hide password, forgot password and clear validation.
- No public registration link.

### B. Admin Dashboard
Show live database totals:
- Total active employees.
- Total client files.
- Total collection amount.
- Total paid amount.
- Total pending amount.
- Recent client submissions.
- Recent payment activity.
- Documents missing / incomplete files.

All totals must be computed from database records, not hardcoded sample values.

### C. Employee Management (Admin only)
Employee list columns:
- Employee ID.
- Employee Name.
- Account status.
- Number of client files.
- Total collection.
- Total paid.
- Total pending.

Admin actions:
- Add employee with Employee ID and Employee Name.
- Provision/assign the employee's login account securely.
- Edit employee ID/name with audit history.
- Activate/deactivate employee access.
- Open employee's collection list.
Do not delete an employee if records exist; deactivate the account instead.

### D. Employee Collection List
Create a table/list grouped or filterable by employee. For an employee login, show only that
employee's own collection list. For admin, allow filtering by employee.

Columns:
- File Date.
- Client Name.
- Passport Number (mask in list view where appropriate).
- Total Collection (NPR).
- Paid Amount (NPR).
- Pending Amount (NPR).
- Document Status.
- Employee ID / Employee Name (admin view).
- Actions: View, Edit (permitted fields), Documents.

Filters:
- Date range.
- Employee.
- Client name.
- Passport number.
- Payment status: Unpaid / Partially Paid / Fully Paid.
- Document status: Complete / Incomplete.

Add pagination and useful empty states. Do not expose another employee's record through search,
filters, direct URLs, API calls or guessed document IDs.

### E. Add / Edit Client Collection Record

Required client fields:
- File Date (required).
- Client Name (required).
- Passport Number (required; validate and normalize safely).
- Email (optional unless company decides otherwise; validate format).
- Phone Number (required; allow Nepal/international formats).

Collection/payment summary:
- Total Collection Amount (NPR, required, non-negative).
- Paid Amount must be derived from saved payment transactions, not manually trusted.
- Pending Amount = Total Collection Amount minus total successful payments.
- Prevent total paid from exceeding total collection unless an administrator explicitly records
  and approves an adjustment/refund workflow.
- Store currency as NPR and monetary values as integer paisa or a consistent decimal-safe format.
  Never use floating-point arithmetic for money.

Employee ownership:
- Derive employee UID and Employee ID from the authenticated account on the server.
- Do not accept employee ownership from a user-editable form field.
- Admin may assign a record to an employee using a validated admin-only operation.

### F. Payment Records

Allow multiple payment transactions per client. Each payment must contain:
- Payment Date.
- Amount (NPR).
- Reference Code (required).
- Optional payment method (Cash / Bank Transfer / Other).
- Optional remarks.
- Created by / timestamp.

The **Reference Code** is a required field for every payment transaction. Display it clearly in
the client payment history and admin reports. Do not store bank passwords, card numbers, PINs or
OTP codes.

Payment history should be append-only for employees. Employees must not silently edit or delete
a confirmed payment. Corrections/refunds must use a separately recorded admin-authorized
adjustment/refund entry with reason, amount, reference and audit trail.

Calculate:
- Total Paid = sum of confirmed payment transactions minus approved refunds/adjustments.
- Pending = max(0, Total Collection - Total Paid), unless a separately approved overpayment
  workflow is implemented.
- Payment Status = Unpaid / Partially Paid / Fully Paid.
Perform calculations on the server or from trusted database transactions. Never trust values
submitted by the browser.

### G. Document Uploads

On each client record, provide separate, clearly labelled upload slots:

1. Passport Photo / Passport Information Page — required.
2. Citizenship Front — required.
3. Citizenship Back — required.
4. Passport-size Photo — required.
5. Other Documents — optional, multiple files allowed (examples: PPC and supporting documents).

Requirements:
- Accept only approved file types: JPEG, PNG, WebP and PDF.
- Maximum 10 MB per file by default; make this configurable.
- Validate actual file type/content server-side, not only filename extension or browser MIME.
- Show upload progress, file name, upload date, preview for safe image/PDF types, replace and
  download actions according to permissions.
- Store files in private Firebase Storage paths, never public buckets or public URLs.
- Use authenticated, short-lived or SDK-authorized access; do not expose permanent public links.
- Use generated storage object names; preserve original filename only as sanitized metadata.
- Save file metadata: category, storage path, original display name, MIME type, size, uploader UID,
  upload timestamp and review status.
- Employees can upload and read only files belonging to their own client records.
- Admin can read all documents.
- Do not use AI/OCR to extract passport/citizenship data unless the administrator explicitly
  enables that feature later. Do not send identity documents to Gemini or any third party.
- Do not display full passport numbers unnecessarily. Mask them in list screens.

### H. Document Status / Review
Show missing and uploaded document indicators for each required slot. Admin can mark documents
Verified or Needs Re-upload and add an internal reason. Employees can see the review result for
their own files. Keep reviewer UID and timestamps.

### I. Reports and exports
Admin reports:
- Employee-wise file count.
- Employee-wise total collection, total paid and total pending.
- Date-wise collection summary.
- Client payment history with Reference Code.
- Missing / incomplete document report.

Allow CSV/Excel and PDF export where supported. Exports must respect role permissions and must
not leak records belonging to other employees when generated by an employee account.
Show currency as NPR / Rs. and format dates consistently.

## 5. Design direction

Create a premium, trustworthy corporate interface:
- Company: WORK LINK INTERNATIONAL PVT. LTD.
- Product name: Employee Collection Portal.
- Visual style: clean, modern, minimal corporate dashboard.
- Palette: deep navy / slate, white, restrained blue accents, subtle neutral backgrounds.
- Clear typography, consistent spacing, rounded cards, accessible contrast.
- Responsive for desktop, tablet and mobile.
- Use a professional sidebar, top bar, breadcrumbs, tables, modal confirmations and toast messages.
- Avoid excessive gradients, cartoon graphics, AI-looking decorative effects or clutter.
- Use clear labels and helpful validation messages.
- Use skeleton loading, empty states and error states.

## 6. Required data model

Implement the collections and fields described in `DATA_MODEL.md`. Keep employee identity separate
from client records. Use server timestamps. Store monetary values safely. Add createdAt,
updatedAt, createdByUid and employeeUid ownership fields as appropriate.

## 7. Mandatory security requirements

Read and implement `SECURITY_REQUIREMENTS.md`, `firestore.rules` and `storage.rules`.
Security must be enforced on the backend and in Firebase Rules, not only by hiding UI controls.

- Default deny for all unspecified Firestore and Storage paths.
- Verify Firebase ID tokens on every privileged server endpoint.
- Check role and record ownership on every read/write/download.
- Admin role must come from trusted custom claims or server-side role records.
- Prevent IDOR (insecure direct object reference) using guessed client IDs or storage paths.
- Validate all input server-side.
- Apply rate limiting to authentication-sensitive and upload endpoints.
- Protect against CSRF where cookie-based sessions are used, XSS, injection and unsafe file uploads.
- Never log passport/citizenship contents, passwords, tokens or full sensitive identifiers.
- Add audit events for login/security events, employee changes, client creation/updates, uploads,
  payment entries, refunds and admin document reviews.
- Use HTTPS only in production.
- Keep secrets only in server-side environment variables / AI Studio Secrets.
- Do not expose Firebase Admin SDK credentials or service-account keys in frontend bundles.
- Do not create public download URLs for identity documents.
- Add retention/backup procedures and a documented account recovery process.

## 8. Deliverables

Generate and maintain a complete working multi-file project, not just a visual prototype.
Include:
- Functional React/TypeScript pages and reusable components.
- Server-side API routes / functions for privileged actions.
- Firebase Authentication integration.
- Firestore data access layer.
- Private Storage upload/download flow.
- Firestore and Storage security rules.
- Employee/admin role provisioning instructions.
- Database indexes if required.
- Form validation and error handling.
- Tests for role separation, ownership and payment calculations.
- README with setup, configuration, backup and deployment steps.

Do not claim the app is secure merely because rules were generated. Run the security test checklist,
show the rules and test results, and clearly list any remaining manual setup.

## 9. Build sequence

Work in this order:
1. Create the app shell, routing and responsive design.
2. Configure Firebase Authentication and role model.
3. Create Firestore schema and strict security rules.
4. Implement employee management.
5. Implement employee-wise client collection list and client form.
6. Implement payment transactions and server-side balances.
7. Implement private document uploads and previews.
8. Implement admin review, dashboard and reports.
9. Add audit logs and operational safeguards.
10. Run tests from `TEST_CHECKLIST.md`, fix failures, and provide setup/deployment instructions.

Start building the actual application now. If a Firebase setup confirmation is required, ask me to
enable it and then continue. Do not stop after generating a design or plan.
