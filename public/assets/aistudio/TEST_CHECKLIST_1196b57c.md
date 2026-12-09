# Pre-Launch Test Checklist

Do not upload real passport or citizenship documents until all critical tests pass.

## Accounts and roles
- [ ] Public visitor cannot create an account.
- [ ] Admin can provision an employee account.
- [ ] Employee cannot assign themselves admin role.
- [ ] Employee A cannot access Employee B's profile.
- [ ] Deactivated employee cannot sign in or access data.
- [ ] Admin account uses strong authentication; MFA enabled if available.

## Client record ownership
- [ ] Employee A can create a client record.
- [ ] Server assigns Employee A's UID; browser cannot spoof another employee UID.
- [ ] Employee A cannot list, read, edit or download Employee B's records.
- [ ] Changing a client ID in the URL does not bypass ownership checks.
- [ ] Admin can view and filter all employee records.

## Payments
- [ ] Payment cannot be saved without a Reference Code.
- [ ] Payment amount must be positive and valid.
- [ ] Paid amount is derived from confirmed payment records.
- [ ] Pending amount is calculated correctly.
- [ ] Employee cannot edit or delete a confirmed payment.
- [ ] Refund/correction requires admin authorization, reason and audit record.
- [ ] Money calculations use integer paisa or decimal-safe arithmetic.

## Documents
- [ ] Required upload slots are clearly labelled.
- [ ] Other Documents is optional and supports multiple files.
- [ ] Unsupported file types are rejected.
- [ ] Oversized files are rejected.
- [ ] File content is validated server-side.
- [ ] Storage objects are private; no public download URL is generated.
- [ ] Employee A cannot read/download Employee B's document, even with a guessed path.
- [ ] Admin can securely preview/download authorized documents.
- [ ] File replacement and review status are audited.

## Application security and operations
- [ ] Firestore Rules are deployed and tested in Firebase Emulator or equivalent.
- [ ] Storage Rules are deployed and tested.
- [ ] Default-deny behavior is verified.
- [ ] Server endpoints verify Firebase ID tokens and role/ownership.
- [ ] No secret or service-account key appears in browser bundle or source repository.
- [ ] HTTPS is enabled in production.
- [ ] Rate limiting and security headers are configured.
- [ ] Sensitive values are excluded from logs.
- [ ] Backups are configured and a restore test is completed.
- [ ] Admin and employee accounts are tested on desktop and mobile.
- [ ] CSV/PDF exports enforce the same role restrictions as the application.

## Release decision
Do not mark the app production-ready until all critical security tests pass and a qualified
developer has reviewed the generated code, Firebase Rules, storage access and deployment settings.
