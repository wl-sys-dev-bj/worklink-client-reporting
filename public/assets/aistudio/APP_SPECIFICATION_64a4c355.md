# Application Specification

## Product
**WORK LINK INTERNATIONAL PVT. LTD. — Employee Collection & Document Management Portal**

## Purpose
Maintain an employee-wise list of client recruitment files, collection amounts, payment references
and supporting identity documents.

## User roles

| Role | Permissions |
|---|---|
| Admin | Manage employees; view/manage all client files, payments and documents; reports; audit review |
| Employee | Create and manage own client records; upload own client documents; view own payments and balances |

No public self-registration. Employee accounts are provisioned by an administrator.

## Employee profile
Only two business profile fields:
- Employee ID — unique.
- Employee Name — required.

Authentication UID, login email, role and account status are system/security fields, not extra
employee profile fields.

## Client record fields

| Field | Required | Notes |
|---|---:|---|
| File Date | Yes | Date the client file is registered |
| Client Name | Yes | Full client name |
| Passport Number | Yes | Mask in list views |
| Email | No | Validate if supplied |
| Phone Number | Yes | Support international format |
| Total Collection | Yes | NPR; non-negative |
| Employee owner | System | Derived from authenticated account |
| Created / updated timestamps | System | Server timestamps |

Paid amount is the sum of confirmed payment transactions. Pending amount is calculated, not
manually entered.

## Document slots

| Slot | Required |
|---|---:|
| Passport information page image/PDF | Yes |
| Citizenship front image/PDF | Yes |
| Citizenship back image/PDF | Yes |
| Passport-size photograph | Yes |
| Other documents (PPC, supporting papers) | No; multiple allowed |

Recommended file policy: JPEG, PNG, WebP, PDF; maximum 10 MB each. Validate file content on the
server. Keep all documents private.

## Payment transaction fields

- Payment Date — required.
- Amount in NPR — required and greater than zero.
- Reference Code — required.
- Payment Method — optional.
- Remarks — optional.
- Status — Pending / Confirmed / Rejected as appropriate.
- Created by UID and server timestamp — system fields.

Each client can have multiple payments. Employees cannot delete or silently edit confirmed
payments. Corrections and refunds require an admin-authorized adjustment record with reason and
audit history.

## Core calculations

- Total Paid = sum of confirmed payments minus approved refunds.
- Pending = max(0, Total Collection - Total Paid).
- Unpaid: Total Paid = 0.
- Partially Paid: Total Paid > 0 and Total Paid < Total Collection.
- Fully Paid: Total Paid >= Total Collection, subject to approved overpayment handling.

Use integer paisa or a decimal-safe representation; do not use JavaScript floating-point values
for financial arithmetic.

## Main navigation

1. Dashboard
2. Employees (admin only)
3. Collection List
4. Add Client File
5. Payment Records
6. Documents / Review
7. Reports (admin only)
8. Audit Log (admin only)
9. Account / Sign out

## Key workflows

### Admin onboarding
1. Admin creates employee with Employee ID and Employee Name.
2. Trusted server-side process provisions employee authentication account.
3. Server assigns employee role and links auth UID to employee record.
4. Employee receives login instructions through a secure channel.

### Employee client submission
1. Employee signs in.
2. Employee creates a client record.
3. Server derives employee ownership from verified auth identity.
4. Employee uploads each document into its designated slot.
5. System shows document completeness.
6. Employee adds each payment with its required Reference Code.
7. System calculates paid and pending balances.

### Admin review
1. Admin filters client files by employee/date/status.
2. Admin previews documents privately.
3. Admin marks each required document Verified or Needs Re-upload.
4. Admin can review payment references and reports.
5. All important actions are written to an audit log.

## Important UX details
- Show employee ID and employee name in employee-facing account header.
- Show employee columns in admin views.
- Mask passport number except on authorized detail screens.
- Show clear document status chips.
- Confirm sensitive actions.
- Provide search, filters, pagination and empty/loading/error states.
- Never expose records by changing a URL or guessing a document ID.
