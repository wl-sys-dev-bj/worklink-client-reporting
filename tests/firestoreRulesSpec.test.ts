import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const firestoreRules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
const storageRules = fs.readFileSync(path.resolve(process.cwd(), 'storage.rules'), 'utf8');

describe('Security Rules Structural & Invariant Verification', () => {
  it('enforces default-deny catch-all in both Firestore and Storage rules', () => {
    expect(firestoreRules).toContain('match /{document=**}');
    expect(firestoreRules).toContain('allow read, write: if false;');
    expect(storageRules).toContain('match /{allPaths=**}');
    expect(storageRules).toContain('allow read, write: if false;');
  });

  it('requires verified email for admin and user operations', () => {
    expect(firestoreRules).toContain('request.auth.token.email_verified == true');
    expect(storageRules).toContain('request.auth.token.email_verified == true');
  });

  it('prevents employees from promoting themselves or editing confirmed payments', () => {
    expect(firestoreRules).toContain("data.role == 'employee'");
    expect(firestoreRules).toContain('allow update: if isAdmin()');
    expect(firestoreRules).toContain('allow delete: if isAdmin()');
    expect(firestoreRules).toContain('allow update, delete: if false;'); // auditLogs & adjustments
  });

  it('enforces atomic payment creation with parent client balance verification', () => {
    expect(firestoreRules).toContain('existsAfter(/databases/$(database)/documents/clients/$(clientId)/payments/$(incoming().lastPaymentId))');
    expect(firestoreRules).toContain('getAfter(/databases/$(database)/documents/clients/$(clientId)).data.lastPaymentId == paymentId');
    expect(firestoreRules).toContain('data.referenceCode is string && data.referenceCode.size() >= 2');
    expect(firestoreRules).toContain("data.accountHolderName is string && data.accountHolderName.size() <= 120");
    expect(firestoreRules).toContain("(data.paymentMethod != 'bank_transfer' || data.accountHolderName.size() >= 2)");
  });

  it('forbids public storage reads and enforces 200 MB + MIME allowlist', () => {
    expect(firestoreRules).toContain('data.sizeBytes <= 209715200');
    expect(storageRules).toContain('request.resource.size <= 200 * 1024 * 1024');
    expect(storageRules).toContain('image/(jpeg|png|webp)|application/pdf');
  });
});
