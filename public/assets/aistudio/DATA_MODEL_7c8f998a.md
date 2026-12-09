# Suggested Firestore Data Model

This is the logical schema. The AI Studio agent may adjust collection names or add fields, but
must preserve the security boundaries and ownership model.

## `employees/{authUid}`

One document per authenticated employee. Document ID is the Firebase Authentication UID.

```json
{
  "employeeId": "EMP001",
  "employeeName": "Employee Name",
  "authUid": "Firebase Auth UID",
  "role": "employee",
  "active": true,
  "createdAt": "server timestamp",
  "updatedAt": "server timestamp"
}
```

Only trusted admin/server operations may create or change employee role, authUid or active state.
An employee may read their own employee profile only.

## `clients/{clientId}`

```json
{
  "employeeUid": "Firebase Auth UID",
  "employeeId": "EMP001",
  "fileDate": "YYYY-MM-DD",
  "clientName": "Client Name",
  "passportNumber": "PASSPORT-NUMBER",
  "email": "client@example.com",
  "phoneNumber": "+977...",
  "totalCollectionPaisa": 10000000,
  "currency": "NPR",
  "documentStatus": "incomplete",
  "createdByUid": "Firebase Auth UID",
  "createdAt": "server timestamp",
  "updatedAt": "server timestamp"
}
```

`totalCollectionPaisa` is an integer amount in paisa (100 paisa = NPR 1). If the implementation
uses another decimal-safe representation, document it and use it consistently.

Do not store editable `paidAmount` or `pendingAmount` as authoritative values in this document.
Calculate them from payment/adjustment records on the server or use a trusted transactionally
maintained aggregate.

## `clients/{clientId}/payments/{paymentId}`

```json
{
  "employeeUid": "Firebase Auth UID",
  "amountPaisa": 5000000,
  "currency": "NPR",
  "paymentDate": "YYYY-MM-DD",
  "referenceCode": "BANK-REFERENCE-123",
  "paymentMethod": "bank_transfer",
  "status": "confirmed",
  "remarks": "",
  "createdByUid": "Firebase Auth UID",
  "createdAt": "server timestamp"
}
```

A payment's `employeeUid` must match the parent client's owner. Reference Code is required.
Confirmed payment records are append-only for employees.

## `clients/{clientId}/documents/{documentId}`

```json
{
  "employeeUid": "Firebase Auth UID",
  "category": "passport | citizenship_front | citizenship_back | passport_size | other",
  "storagePath": "employees/UID/clients/CLIENT_ID/CATEGORY/GENERATED_ID",
  "displayName": "sanitized-original-name.pdf",
  "contentType": "application/pdf",
  "sizeBytes": 123456,
  "uploadedByUid": "Firebase Auth UID",
  "uploadedAt": "server timestamp",
  "reviewStatus": "pending | verified | needs_reupload",
  "reviewedByUid": null,
  "reviewedAt": null,
  "reviewNote": null
}
```

Never store public download URLs. Store only the private Storage object path and retrieve the
file through an authenticated, authorized flow.

## `clients/{clientId}/adjustments/{adjustmentId}`

For admin-authorized refunds/corrections only:

```json
{
  "employeeUid": "Firebase Auth UID",
  "type": "refund | correction",
  "amountPaisa": 100000,
  "referenceCode": "REFUND-REFERENCE",
  "reason": "Required explanation",
  "createdByUid": "Admin UID",
  "createdAt": "server timestamp",
  "approvedByUid": "Admin UID"
}
```

## `auditLogs/{logId}`

Append-only audit events. Record actor UID, actor role, action, target type/id, timestamp and
non-sensitive metadata. Never store document contents, passwords, tokens, full passport numbers
or other unnecessary sensitive data in logs.

## Security invariants

- Employee ownership is always the authenticated UID, not a form value.
- Admin role is assigned only by a trusted server-side process.
- Employees can query only their own records.
- A client ID or Storage path is never proof of authorization.
- All payment and balance changes are validated server-side.
- Files are private and every download is authorized.
