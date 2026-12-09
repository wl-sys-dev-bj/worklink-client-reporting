# Security Specification & Payload-First TDD — WORK LINK INTERNATIONAL PVT. LTD.

## 1. Data Invariants
1. **No Public Self-Registration**: Only the bootstrapped admin (`worklinkinternational41@gmail.com`, verified email), explicitly recorded `/admins/{uid}` accounts, or users with an active admin-provisioned `/employeeInvites/{inviteId}` matching their verified email can access the portal.
2. **Role Integrity**: Employee records in `/employees/{uid}` can only carry `role: "employee"`. Self-escalation to `admin` is strictly rejected.
3. **Strict Ownership**: Every `/clients/{clientId}` record and its subcollections (`payments`, `documents`, `adjustments`) are bound to a single `employeeUid`. Active employees may only read/write their own records; deactivated employees lose all access immediately.
4. **Financial Integrity (Integer Paisa)**: `totalCollectionPaisa`, `confirmedPaidPaisa`, `approvedAdjustmentPaisa`, and `amountPaisa` are strict integers (`int`). Creating a payment must atomically reference a parent client update (`getAfter`/`existsAfter`), must include a non-empty `referenceCode`, and cannot cause employee-submitted payments to exceed `totalCollectionPaisa`. Employees cannot edit or delete confirmed payments.
5. **Document Privacy & Review Isolation**: Employees cannot mark their own documents `verified` or `needs_reupload`. Only admins can set review fields. Storage paths must conform strictly to `employees/{uid}/clients/{clientId}/{category}/{objectName}` with zero public download URLs.
6. **Immutable Audit Trail**: `/auditLogs/{logId}` is append-only (`update` and `delete` denied for all users including admins) and readable only by admins.

## 2. The "Dirty Dozen" Attack Payloads (All Must Fail with PERMISSION_DENIED)
1. **Unauthenticated read on `/clients/{id}`**: Anonymous request without `request.auth`.
2. **Unverified email admin spoof**: `request.auth.token.email == "worklinkinternational41@gmail.com"` with `email_verified: false`.
3. **Self-promotion on `/employees/{uid}` create**: Employee attempts `role: "admin"` when claiming invite.
4. **Public self-registration on `/employees/{uid}`**: Signed-in user without an admin-created `/employeeInvites/{inviteId}` attempts to create their profile.
5. **Shadow ghost field on `/clients/{id}` create**: Employee injects `isAdminOverride: true` alongside valid fields.
6. **Cross-employee IDOR read/list on `/clients/{otherId}`**: Employee A tries `get` or unfiltered `list` on Employee B's client record.
7. **Ownership hijacking on `/clients/{id}` update**: Employee A tries to change `employeeUid` or `employeeId` to Employee B.
8. **Fake balance inflation on `/clients/{id}` update**: Employee tries to set `confirmedPaidPaisa: 5000000` without an atomic new `payments/{paymentId}` document.
9. **Payment without Reference Code or negative amount**: Employee attempts to create payment with `referenceCode: ""` or `amountPaisa: -100`.
10. **Employee modifying/deleting confirmed payment**: Employee attempts `update` or `delete` on `/clients/{id}/payments/{paymentId}`.
11. **Employee self-verifying document**: Employee creates or updates `/clients/{id}/documents/{docId}` with `reviewStatus: "verified"`.
12. **Employee tampering with audit logs or reading audit logs**: Employee attempts `list`/`get` or `delete` on `/auditLogs/{logId}`.
