import { describe, expect, it } from 'vitest';
import { PortalSqliteStore } from '../server/sqliteDb.ts';
import { BOOTSTRAP_ADMIN_EMAIL } from '../src/lib/domain.ts';

describe('PortalSqliteStore (Node.js Internal node:sqlite)', () => {
  it('supports one-time initial administrator setup and locks duplicate setup attempts', () => {
    const prevEnv = process.env.ADMIN_BOOTSTRAP_PASSWORD;
    delete process.env.ADMIN_BOOTSTRAP_PASSWORD;
    try {
      const store = new PortalSqliteStore(':memory:');
      expect(store.getAuthBootstrapStatus()).toEqual({
        needsAdminSetup: true,
        adminEmail: BOOTSTRAP_ADMIN_EMAIL,
        envBootstrapConfigured: false,
      });

      const adminSetup = store.setupInitialAdmin(BOOTSTRAP_ADMIN_EMAIL, 'StrongAdminPass123!');
      expect(adminSetup.user.role).toBe('admin');
      expect(adminSetup.token).toBeTruthy();
      expect(store.verifyBearerSession(`Bearer ${adminSetup.token}`).uid).toBe(adminSetup.user.uid);

      expect(store.getAuthBootstrapStatus().needsAdminSetup).toBe(false);
      expect(() => store.setupInitialAdmin(BOOTSTRAP_ADMIN_EMAIL, 'AnotherPass123!')).toThrow(
        /already been claimed/i,
      );

      // Verify password sign-in works and bad password fails
      const loggedIn = store.loginWithEmailPassword(BOOTSTRAP_ADMIN_EMAIL, 'StrongAdminPass123!');
      expect(loggedIn.user.uid).toBe(adminSetup.user.uid);
      expect(() => store.loginWithEmailPassword(BOOTSTRAP_ADMIN_EMAIL, 'WrongPass!')).toThrow();
    } finally {
      if (prevEnv !== undefined) {
        process.env.ADMIN_BOOTSTRAP_PASSWORD = prevEnv;
      }
    }
  });

  it('provisions employees, supports activation, and enforces employee isolation & deactivation', () => {
    const prevEnv = process.env.ADMIN_BOOTSTRAP_PASSWORD;
    delete process.env.ADMIN_BOOTSTRAP_PASSWORD;
    try {
      const store = new PortalSqliteStore(':memory:');
      const { user: admin } = store.setupInitialAdmin(BOOTSTRAP_ADMIN_EMAIL, 'AdminPass123!');

      // Provision employee 1 without initial password (self-activation)
      const inv1 = store.createEmployeeInvite(admin, {
        employeeId: 'EMP001',
        employeeName: 'Sita Sharma',
        email: 'sita@worklink.com.np',
      });

      // Provision employee 2 with initial password
      const inv2 = store.createEmployeeInvite(admin, {
        employeeId: 'EMP002',
        employeeName: 'Ram Thapa',
        email: 'ram@worklink.com.np',
        initialPassword: 'RamPassword123',
      });

      expect(store.listEmployeeInvites()).toHaveLength(2);

      // Activate employee 1
      const emp1Session = store.activateProvisionedEmployee('sita@worklink.com.np', 'SitaPass123');
      expect(emp1Session.user.employeeProfile?.employeeId).toBe('EMP001');

      // Login employee 2
      const emp2Session = store.loginWithEmailPassword('ram@worklink.com.np', 'RamPassword123');
      expect(emp2Session.user.employeeProfile?.employeeId).toBe('EMP002');

      // Employee 1 creates client
      const clientId = store.createClient(emp1Session.user, {
        ownerUid: '',
        ownerEmployeeId: '',
        ownerEmployeeName: '',
        fileDate: '2026-04-10',
        clientName: 'Hari Bahadur',
        passportNumber: 'PA998877',
        email: 'hari@example.com',
        phoneNumber: '+9779800000001',
        totalCollectionPaisa: 15000000, // NPR 150,000.00
      });

      // Employee 1 and Admin can see client; Employee 2 is blocked with 403
      expect(store.listClients(emp1Session.user)).toHaveLength(1);
      expect(store.listClients(emp2Session.user)).toHaveLength(0);
      expect(() => store.getAuthorizedClient(emp2Session.user, clientId)).toThrow(/Forbidden/i);
      expect(store.getAuthorizedClient(admin, clientId)?.clientName).toBe('Hari Bahadur');

      // Deactivate employee 1 -> revokes sessions and blocks subsequent access
      store.updateEmployeeProfileAndStatus(admin, {
        inviteId: inv1,
        employeeId: 'EMP001',
        employeeName: 'Sita Sharma',
        email: 'sita@worklink.com.np',
        active: false,
        reasonSummary: 'Staff resigned',
      });

      expect(() => store.verifyBearerSession(`Bearer ${emp1Session.token}`)).toThrow(
        /Invalid or expired session token/i,
      );
      expect(() =>
        store.loginWithEmailPassword('sita@worklink.com.np', 'SitaPass123'),
      ).toThrow(/DEACTIVATED:/i);
      expect(inv2).toBeTruthy();
    } finally {
      if (prevEnv !== undefined) {
        process.env.ADMIN_BOOTSTRAP_PASSWORD = prevEnv;
      }
    }
  });

  it('enforces exact paisa payments, bank transfer rules, admin adjustments, and 4/4 documents', () => {
    const prevEnv = process.env.ADMIN_BOOTSTRAP_PASSWORD;
    delete process.env.ADMIN_BOOTSTRAP_PASSWORD;
    try {
      const store = new PortalSqliteStore(':memory:');
      const { user: admin } = store.setupInitialAdmin(BOOTSTRAP_ADMIN_EMAIL, 'AdminPass123!');

      store.createEmployeeInvite(admin, {
        employeeId: 'EMP010',
        employeeName: 'Kiran Rai',
        email: 'kiran@worklink.com.np',
        initialPassword: 'KiranPass123',
      });
      const { user: emp } = store.loginWithEmailPassword('kiran@worklink.com.np', 'KiranPass123');

      const clientId = store.createClient(emp, {
        ownerUid: emp.uid,
        ownerEmployeeId: 'EMP010',
        ownerEmployeeName: 'Kiran Rai',
        fileDate: '2026-04-11',
        clientName: 'Bikash Gurung',
        passportNumber: 'PB445566',
        email: '',
        phoneNumber: '9841000000',
        totalCollectionPaisa: 10000000, // NPR 100,000.00
      });

      // Bank transfer requires referenceCode and accountHolderName
      expect(() =>
        store.addClientPayment(emp, clientId, {
          amountPaisa: 4000000,
          paymentDate: '2026-04-11',
          referenceCode: '',
          paymentMethod: 'bank_transfer',
          accountHolderName: '',
          remarks: 'Missing bank info',
        }),
      ).toThrow(/Reference Code is required/i);

      store.addClientPayment(emp, clientId, {
        amountPaisa: 6000000,
        paymentDate: '2026-04-11',
        referenceCode: 'NIBL-88991',
        paymentMethod: 'bank_transfer',
        accountHolderName: 'Bikash Gurung',
        remarks: 'First installment',
      });

      // Reject overpayment
      expect(() =>
        store.addClientPayment(emp, clientId, {
          amountPaisa: 5000000,
          paymentDate: '2026-04-12',
          referenceCode: 'CASH-2',
          paymentMethod: 'cash',
          remarks: 'Too much',
        }),
      ).toThrow(/exceeds remaining/i);

      // Admin deduction adjustment
      store.addAdminAdjustment(admin, clientId, {
        type: 'refund',
        direction: 'deduct',
        amountPaisa: 1000000,
        referenceCode: 'REF-100',
        reason: 'Partial fee waiver approved by management',
      });

      const updatedClient = store.getAuthorizedClient(emp, clientId)!;
      expect(updatedClient.confirmedPaidPaisa).toBe(6000000);
      expect(updatedClient.approvedAdjustmentPaisa).toBe(1000000);
      expect(updatedClient.paymentStatus).toBe('partially_paid');

      // Upload 4 required document slots + replace 1 slot
      const firstPassport = store.saveUploadedClientDocument(emp, clientId, {
        category: 'passport',
        storagePath: `employees/${emp.uid}/clients/${clientId}/passport/old.jpg`,
        displayName: 'passport_v1.jpg',
        contentType: 'image/jpeg',
        sizeBytes: 1024,
      });
      expect(firstPassport.replacedOldPath).toBeUndefined();

      const replacedPassport = store.saveUploadedClientDocument(emp, clientId, {
        category: 'passport',
        storagePath: `employees/${emp.uid}/clients/${clientId}/passport/new.jpg`,
        displayName: 'passport_v2.jpg',
        contentType: 'image/jpeg',
        sizeBytes: 2048,
      });
      expect(replacedPassport.replacedOldPath).toBe(
        `employees/${emp.uid}/clients/${clientId}/passport/old.jpg`,
      );

      store.saveUploadedClientDocument(emp, clientId, {
        category: 'citizenship_front',
        storagePath: `employees/${emp.uid}/clients/${clientId}/citizenship_front/cf.jpg`,
        displayName: 'cf.jpg',
        contentType: 'image/jpeg',
        sizeBytes: 1024,
      });
      store.saveUploadedClientDocument(emp, clientId, {
        category: 'citizenship_back',
        storagePath: `employees/${emp.uid}/clients/${clientId}/citizenship_back/cb.jpg`,
        displayName: 'cb.jpg',
        contentType: 'image/jpeg',
        sizeBytes: 1024,
      });
      store.saveUploadedClientDocument(emp, clientId, {
        category: 'passport_size',
        storagePath: `employees/${emp.uid}/clients/${clientId}/passport_size/ph.jpg`,
        displayName: 'ph.jpg',
        contentType: 'image/jpeg',
        sizeBytes: 1024,
      });

      const completeClient = store.getAuthorizedClient(emp, clientId)!;
      expect(completeClient.requiredDocsCount).toBe(4);
      expect(completeClient.documentStatus).toBe('complete');

      // Admin document review
      store.reviewClientDocument(admin, clientId, replacedPassport.documentId, {
        category: 'passport',
        reviewStatus: 'verified',
        reviewNote: 'Clear passport bio page',
      });
      const docs = store.listClientDocuments(emp, clientId);
      expect(docs.find((d) => d.id === replacedPassport.documentId)?.reviewStatus).toBe('verified');
    } finally {
      if (prevEnv !== undefined) {
        process.env.ADMIN_BOOTSTRAP_PASSWORD = prevEnv;
      }
    }
  });
});
