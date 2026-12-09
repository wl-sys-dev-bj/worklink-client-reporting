import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  calculateClientBalances,
  countUploadedRequiredCategories,
  isValidDateYmd,
  isValidEmployeeId,
  isValidOptionalEmail,
  isValidPassportNumber,
  isValidPhoneNumber,
  isValidRequiredEmail,
  MAX_DOCUMENT_UPLOAD_BYTES,
  normalizeEmployeeId,
  normalizePassportNumber,
  type DocumentCategory,
  type DocumentReviewStatus,
  type PaymentMethod,
  type PaymentStatus,
  type UserRole,
} from '../src/lib/domain.ts';

export interface DbAuthUser {
  uid: string;
  email: string;
  role: UserRole;
  active: boolean;
}

export interface DbSessionUser {
  uid: string;
  email: string;
  role: UserRole;
  employeeProfile: DbEmployeeRecord | null;
}

export interface DbEmployeeInviteRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  email: string;
  role: 'employee';
  active: boolean;
  claimedUid: string | null;
  createdByUid: string;
  createdAt: string;
  updatedAt: string;
}

export interface DbEmployeeRecord {
  uid: string;
  employeeId: string;
  employeeName: string;
  email: string;
  authUid: string;
  inviteId: string;
  role: 'employee';
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DbClientRecord {
  id: string;
  employeeUid: string;
  employeeId: string;
  employeeName: string;
  fileDate: string;
  clientName: string;
  passportNumber: string;
  email: string;
  phoneNumber: string;
  totalCollectionPaisa: number;
  confirmedPaidPaisa: number;
  approvedAdjustmentPaisa: number;
  currency: 'NPR';
  paymentStatus: PaymentStatus;
  documentStatus: 'incomplete' | 'complete';
  requiredDocsCount: number;
  lastPaymentId: string;
  createdByUid: string;
  createdAt: string;
  updatedAt: string;
}

export interface DbPaymentRecord {
  id: string;
  clientId: string;
  employeeUid: string;
  amountPaisa: number;
  currency: 'NPR';
  paymentDate: string;
  referenceCode: string;
  paymentMethod: PaymentMethod;
  accountHolderName?: string;
  status: 'confirmed' | 'pending' | 'rejected';
  remarks: string;
  createdByUid: string;
  createdAt: string;
}

export interface DbAdjustmentRecord {
  id: string;
  clientId: string;
  employeeUid: string;
  type: 'refund' | 'correction';
  direction: 'deduct' | 'credit';
  amountPaisa: number;
  referenceCode: string;
  reason: string;
  createdByUid: string;
  approvedByUid: string;
  createdAt: string;
}

export interface DbClientDocumentRecord {
  id: string;
  clientId: string;
  employeeUid: string;
  category: DocumentCategory;
  storagePath: string;
  displayName: string;
  contentType: string;
  sizeBytes: number;
  uploadedByUid: string;
  uploadedAt: string;
  reviewStatus: DocumentReviewStatus;
  reviewedByUid: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
}

export interface DbAuditLogRecord {
  id: string;
  actorUid: string;
  actorRole: UserRole;
  action: string;
  targetType: 'auth' | 'employee' | 'client' | 'payment' | 'adjustment' | 'document' | 'report';
  targetId: string;
  summary: string;
  createdAt: string;
}

function nowIso(): string {
  return new Date().toISOString();
}

function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function openPortalSqliteDb(dbPath?: string): DatabaseSync {
  const targetPath =
    dbPath ||
    (process.env.SQLITE_DB_PATH
      ? path.resolve(process.env.SQLITE_DB_PATH)
      : path.resolve(process.cwd(), 'data', 'worklink.sqlite'));

  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true, mode: 0o700 });
  }

  const db = new DatabaseSync(targetPath, {
    enableForeignKeyConstraints: true,
    timeout: 5000,
  });

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS auth_users (
      uid TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'employee')),
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admins (
      uid TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      uid TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'employee')),
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_uid ON sessions (uid);

    CREATE TABLE IF NOT EXISTS employee_invites (
      id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL UNIQUE,
      employee_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL DEFAULT 'employee' CHECK (role = 'employee'),
      active INTEGER NOT NULL DEFAULT 1,
      claimed_uid TEXT UNIQUE,
      created_by_uid TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS employees (
      uid TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL UNIQUE,
      employee_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      auth_uid TEXT NOT NULL UNIQUE,
      invite_id TEXT NOT NULL REFERENCES employee_invites(id),
      role TEXT NOT NULL DEFAULT 'employee' CHECK (role = 'employee'),
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS clients (
      id TEXT PRIMARY KEY,
      employee_uid TEXT NOT NULL,
      employee_id TEXT NOT NULL,
      employee_name TEXT NOT NULL,
      file_date TEXT NOT NULL,
      client_name TEXT NOT NULL,
      passport_number TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      phone_number TEXT NOT NULL,
      total_collection_paisa INTEGER NOT NULL CHECK (total_collection_paisa >= 0 AND total_collection_paisa <= 100000000000),
      confirmed_paid_paisa INTEGER NOT NULL DEFAULT 0 CHECK (confirmed_paid_paisa >= 0 AND confirmed_paid_paisa <= 100000000000),
      approved_adjustment_paisa INTEGER NOT NULL DEFAULT 0 CHECK (approved_adjustment_paisa BETWEEN -100000000000 AND 100000000000),
      currency TEXT NOT NULL DEFAULT 'NPR' CHECK (currency = 'NPR'),
      payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'partially_paid', 'fully_paid')),
      document_status TEXT NOT NULL DEFAULT 'incomplete' CHECK (document_status IN ('incomplete', 'complete')),
      required_docs_count INTEGER NOT NULL DEFAULT 0 CHECK (required_docs_count BETWEEN 0 AND 4),
      last_payment_id TEXT NOT NULL DEFAULT '',
      created_by_uid TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_clients_employee_uid ON clients (employee_uid);
    CREATE INDEX IF NOT EXISTS idx_clients_created_at ON clients (created_at DESC);

    CREATE TABLE IF NOT EXISTS client_payments (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      employee_uid TEXT NOT NULL,
      amount_paisa INTEGER NOT NULL CHECK (amount_paisa > 0 AND amount_paisa <= 100000000000),
      currency TEXT NOT NULL DEFAULT 'NPR' CHECK (currency = 'NPR'),
      payment_date TEXT NOT NULL,
      reference_code TEXT NOT NULL,
      payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'bank_transfer', 'other')),
      account_holder_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'pending', 'rejected')),
      remarks TEXT NOT NULL DEFAULT '',
      created_by_uid TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_client_payments_client_id ON client_payments (client_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS client_documents (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      employee_uid TEXT NOT NULL,
      category TEXT NOT NULL CHECK (category IN ('passport', 'citizenship_front', 'citizenship_back', 'passport_size', 'other')),
      storage_path TEXT NOT NULL,
      display_name TEXT NOT NULL,
      content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
      size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= ${MAX_DOCUMENT_UPLOAD_BYTES}),
      uploaded_by_uid TEXT NOT NULL,
      uploaded_at TEXT NOT NULL,
      review_status TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending', 'verified', 'needs_reupload')),
      reviewed_by_uid TEXT,
      reviewed_at TEXT,
      review_note TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_client_documents_client_id ON client_documents (client_id, uploaded_at DESC);

    CREATE TABLE IF NOT EXISTS client_adjustments (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      employee_uid TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('refund', 'correction')),
      direction TEXT NOT NULL CHECK (direction IN ('deduct', 'credit')),
      amount_paisa INTEGER NOT NULL CHECK (amount_paisa > 0 AND amount_paisa <= 100000000000),
      reference_code TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_by_uid TEXT NOT NULL,
      approved_by_uid TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_client_adjustments_client_id ON client_adjustments (client_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_uid TEXT NOT NULL,
      actor_role TEXT NOT NULL CHECK (actor_role IN ('admin', 'employee')),
      action TEXT NOT NULL,
      target_type TEXT NOT NULL CHECK (target_type IN ('auth', 'employee', 'client', 'payment', 'adjustment', 'document', 'report')),
      target_id TEXT NOT NULL,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs (created_at DESC);
  `);

  return db;
}

export class PortalSqliteStore {
  public readonly db: DatabaseSync;

  constructor(dbPath?: string) {
    this.db = openPortalSqliteDb(dbPath);
  }

  private runInTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Ignore rollback errors
      }
      throw err;
    }
  }

  private insertAuditLog(params: {
    actorUid: string;
    actorRole: UserRole;
    action: string;
    targetType: DbAuditLogRecord['targetType'];
    targetId: string;
    summary: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO audit_logs (id, actor_uid, actor_role, action, target_type, target_id, summary, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        generateId('log'),
        params.actorUid,
        params.actorRole,
        params.action.slice(0, 80),
        params.targetType,
        params.targetId.slice(0, 128),
        params.summary.slice(0, 300),
        nowIso(),
      );
  }

  public getAuthBootstrapStatus(): {
    needsAdminSetup: boolean;
    adminEmail: string;
    envBootstrapConfigured: boolean;
  } {
    const envPass = (process.env.ADMIN_BOOTSTRAP_PASSWORD || '').trim();
    const row = this.db
      .prepare(`SELECT uid FROM admins WHERE lower(email) = ? LIMIT 1`)
      .get(BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) as { uid: string } | undefined;
    return {
      needsAdminSetup: !envPass && !row,
      adminEmail: BOOTSTRAP_ADMIN_EMAIL,
      envBootstrapConfigured: Boolean(envPass),
    };
  }

  public setupInitialAdmin(email: string, password: string): {
    token: string;
    user: DbSessionUser;
  } {
    const cleanEmail = email.trim().toLowerCase();
    if (cleanEmail !== BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) {
      throw new Error(`Initial setup is restricted to ${BOOTSTRAP_ADMIN_EMAIL}.`);
    }
    if (password.length < 8 || password.length > 128) {
      throw new Error('Administrator password must be between 8 and 128 characters.');
    }

    const envPass = (process.env.ADMIN_BOOTSTRAP_PASSWORD || '').trim();
    if (envPass) {
      throw new Error('Administrator password is already managed by server configuration.');
    }

    const adminUser = this.runInTransaction(() => {
      const existingAdmin = this.db
        .prepare(`SELECT uid FROM admins WHERE lower(email) = ? LIMIT 1`)
        .get(cleanEmail) as { uid: string } | undefined;
      if (existingAdmin) {
        throw new Error('Administrator account has already been claimed. Please sign in normally.');
      }

      const uid = generateId('adm');
      const ts = nowIso();
      const pwHash = hashPassword(password);

      this.db
        .prepare(
          `INSERT INTO auth_users (uid, email, password_hash, role, active, created_at, updated_at)
           VALUES (?, ?, ?, 'admin', 1, ?, ?)`,
        )
        .run(uid, cleanEmail, pwHash, ts, ts);

      this.db
        .prepare(
          `INSERT INTO admins (uid, email, display_name, created_at)
           VALUES (?, ?, 'Administrator', ?)`,
        )
        .run(uid, cleanEmail, ts);

      this.insertAuditLog({
        actorUid: uid,
        actorRole: 'admin',
        action: 'ADMIN_BOOTSTRAP_CLAIMED',
        targetType: 'auth',
        targetId: uid,
        summary: `Initial administrator account claimed for ${cleanEmail}`,
      });

      return { uid, email: cleanEmail, role: 'admin' as const, employeeProfile: null };
    });

    const token = this.createSessionToken(adminUser);
    return { token, user: adminUser };
  }

  public activateProvisionedEmployee(email: string, password: string): {
    token: string;
    user: DbSessionUser;
  } {
    const cleanEmail = email.trim().toLowerCase();
    if (cleanEmail === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) {
      throw new Error(
        `${BOOTSTRAP_ADMIN_EMAIL} is the Primary Administrator account. Use Staff / Admin Sign In instead.`,
      );
    }
    if (!isValidRequiredEmail(cleanEmail)) {
      throw new Error('Enter a valid provisioned employee email.');
    }
    if (password.length < 6 || password.length > 128) {
      throw new Error('Password must be between 6 and 128 characters.');
    }

    const sessionUser = this.runInTransaction(() => {
      const invite = this.db
        .prepare(`SELECT * FROM employee_invites WHERE lower(email) = ? LIMIT 1`)
        .get(cleanEmail) as
        | {
            id: string;
            employee_id: string;
            employee_name: string;
            email: string;
            active: number;
            claimed_uid: string | null;
          }
        | undefined;

      if (!invite) {
        throw new Error('Account not provisioned or credentials invalid.');
      }
      if (!invite.active) {
        throw new Error('Your staff portal account has been deactivated by an administrator.');
      }

      const existingAuth = this.db
        .prepare(`SELECT uid FROM auth_users WHERE lower(email) = ? LIMIT 1`)
        .get(cleanEmail) as { uid: string } | undefined;

      if (existingAuth || invite.claimed_uid) {
        throw new Error('This employee account is already activated. Sign in with your password.');
      }

      const uid = generateId('emp');
      const ts = nowIso();
      const pwHash = hashPassword(password);

      this.db
        .prepare(
          `INSERT INTO auth_users (uid, email, password_hash, role, active, created_at, updated_at)
           VALUES (?, ?, ?, 'employee', 1, ?, ?)`,
        )
        .run(uid, cleanEmail, pwHash, ts, ts);

      this.db
        .prepare(
          `INSERT INTO employees (uid, employee_id, employee_name, email, auth_uid, invite_id, role, active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'employee', 1, ?, ?)`,
        )
        .run(uid, invite.employee_id, invite.employee_name, cleanEmail, uid, invite.id, ts, ts);

      this.db
        .prepare(`UPDATE employee_invites SET claimed_uid = ?, updated_at = ? WHERE id = ?`)
        .run(uid, ts, invite.id);

      this.insertAuditLog({
        actorUid: uid,
        actorRole: 'employee',
        action: 'EMPLOYEE_ACCOUNT_LINKED',
        targetType: 'auth',
        targetId: uid,
        summary: `Activated provisioned employee ${invite.employee_id} (${invite.employee_name})`,
      });

      return {
        uid,
        email: cleanEmail,
        role: 'employee' as const,
        employeeProfile: {
          uid,
          employeeId: invite.employee_id,
          employeeName: invite.employee_name,
          email: cleanEmail,
          authUid: uid,
          inviteId: invite.id,
          role: 'employee' as const,
          active: true,
          createdAt: ts,
          updatedAt: ts,
        },
      };
    });

    const token = this.createSessionToken(sessionUser);
    return { token, user: sessionUser };
  }

  public loginWithEmailPassword(email: string, password: string): {
    token: string;
    user: DbSessionUser;
  } {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      throw new Error('Invalid email or password.');
    }

    const envPass = (process.env.ADMIN_BOOTSTRAP_PASSWORD || '').trim();
    if (cleanEmail === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() && envPass) {
      const aBuf = Buffer.from(password);
      const bBuf = Buffer.from(envPass);
      const matches = aBuf.length === bBuf.length && crypto.timingSafeEqual(aBuf, bBuf);
      if (!matches) {
        throw new Error('Invalid credentials.');
      }

      const sessionUser = this.runInTransaction(() => {
        let admin = this.db
          .prepare(`SELECT uid, email FROM admins WHERE lower(email) = ? LIMIT 1`)
          .get(cleanEmail) as { uid: string; email: string } | undefined;

        if (!admin) {
          const uid = generateId('adm');
          const ts = nowIso();
          const pwHash = hashPassword(envPass);
          this.db
            .prepare(
              `INSERT OR IGNORE INTO auth_users (uid, email, password_hash, role, active, created_at, updated_at)
               VALUES (?, ?, ?, 'admin', 1, ?, ?)`,
            )
            .run(uid, cleanEmail, pwHash, ts, ts);
          this.db
            .prepare(
              `INSERT OR IGNORE INTO admins (uid, email, display_name, created_at)
               VALUES (?, ?, 'Administrator', ?)`,
            )
            .run(uid, cleanEmail, ts);
          admin = { uid, email: cleanEmail };
        }

        this.insertAuditLog({
          actorUid: admin.uid,
          actorRole: 'admin',
          action: 'ADMIN_SIGN_IN',
          targetType: 'auth',
          targetId: admin.uid,
          summary: 'Administrator signed in',
        });

        return { uid: admin.uid, email: cleanEmail, role: 'admin' as const, employeeProfile: null };
      });

      const token = this.createSessionToken(sessionUser);
      return { token, user: sessionUser };
    }

    const userRow = this.db
      .prepare(`SELECT uid, email, password_hash, role, active FROM auth_users WHERE lower(email) = ? LIMIT 1`)
      .get(cleanEmail) as
      | {
          uid: string;
          email: string;
          password_hash: string;
          role: UserRole;
          active: number;
        }
      | undefined;

    if (!userRow || !verifyPassword(password, userRow.password_hash)) {
      throw new Error('Invalid email or password.');
    }

    if (userRow.role === 'admin') {
      if (!userRow.active) {
        throw new Error('Administrator account is inactive.');
      }
      const sessionUser: DbSessionUser = {
        uid: userRow.uid,
        email: userRow.email,
        role: 'admin',
        employeeProfile: null,
      };
      this.insertAuditLog({
        actorUid: userRow.uid,
        actorRole: 'admin',
        action: 'ADMIN_SIGN_IN',
        targetType: 'auth',
        targetId: userRow.uid,
        summary: 'Administrator signed in',
      });
      return { token: this.createSessionToken(sessionUser), user: sessionUser };
    }

    const empRow = this.getEmployeeByUid(userRow.uid);
    if (!userRow.active || !empRow || !empRow.active) {
      throw new Error('DEACTIVATED: Employee access has been deactivated by an administrator.');
    }

    const sessionUser: DbSessionUser = {
      uid: userRow.uid,
      email: userRow.email,
      role: 'employee',
      employeeProfile: empRow,
    };

    this.insertAuditLog({
      actorUid: userRow.uid,
      actorRole: 'employee',
      action: 'EMPLOYEE_SIGN_IN',
      targetType: 'auth',
      targetId: userRow.uid,
      summary: `Employee ${empRow.employeeId} signed in`,
    });

    return { token: this.createSessionToken(sessionUser), user: sessionUser };
  }

  private createSessionToken(user: DbSessionUser): string {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashSessionToken(rawToken);
    const createdAt = nowIso();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    this.db
      .prepare(
        `INSERT INTO sessions (token_hash, uid, email, role, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(tokenHash, user.uid, user.email, user.role, expiresAt, createdAt);

    return rawToken;
  }

  public verifyBearerSession(authHeader: string | undefined): DbSessionUser {
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new Error('Missing or malformed Authorization header.');
    }
    const rawToken = authHeader.slice('Bearer '.length).trim();
    if (!rawToken) {
      throw new Error('Empty Bearer token.');
    }
    const tokenHash = hashSessionToken(rawToken);
    const session = this.db
      .prepare(`SELECT uid, email, role, expires_at FROM sessions WHERE token_hash = ? LIMIT 1`)
      .get(tokenHash) as
      | { uid: string; email: string; role: UserRole; expires_at: string }
      | undefined;

    if (!session) {
      throw new Error('Invalid or expired session token.');
    }
    if (new Date(session.expires_at).getTime() <= Date.now()) {
      this.db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
      throw new Error('Session expired. Please sign in again.');
    }

    if (session.role === 'admin') {
      return {
        uid: session.uid,
        email: session.email,
        role: 'admin',
        employeeProfile: null,
      };
    }

    const emp = this.getEmployeeByUid(session.uid);
    if (!emp || !emp.active) {
      throw new Error('DEACTIVATED: Employee account is deactivated.');
    }

    return {
      uid: session.uid,
      email: session.email,
      role: 'employee',
      employeeProfile: emp,
    };
  }

  public revokeSession(authHeader: string | undefined, user: DbSessionUser | null): void {
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const rawToken = authHeader.slice('Bearer '.length).trim();
      if (rawToken) {
        this.db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(hashSessionToken(rawToken));
      }
    }
    if (user) {
      this.insertAuditLog({
        actorUid: user.uid,
        actorRole: user.role,
        action: 'USER_SIGN_OUT',
        targetType: 'auth',
        targetId: user.uid,
        summary: 'User signed out',
      });
    }
  }

  public getEmployeeByUid(uid: string): DbEmployeeRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM employees WHERE uid = ? LIMIT 1`)
      .get(uid) as
      | {
          uid: string;
          employee_id: string;
          employee_name: string;
          email: string;
          auth_uid: string;
          invite_id: string;
          role: 'employee';
          active: number;
          created_at: string;
          updated_at: string;
        }
      | undefined;

    if (!row) return null;
    return {
      uid: row.uid,
      employeeId: row.employee_id,
      employeeName: row.employee_name,
      email: row.email,
      authUid: row.auth_uid,
      inviteId: row.invite_id,
      role: 'employee',
      active: Boolean(row.active),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  public listEmployeeInvites(): DbEmployeeInviteRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM employee_invites ORDER BY created_at DESC LIMIT 200`)
      .all() as Array<{
      id: string;
      employee_id: string;
      employee_name: string;
      email: string;
      role: 'employee';
      active: number;
      claimed_uid: string | null;
      created_by_uid: string;
      created_at: string;
      updated_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      employeeId: r.employee_id,
      employeeName: r.employee_name,
      email: r.email,
      role: 'employee',
      active: Boolean(r.active),
      claimedUid: r.claimed_uid,
      createdByUid: r.created_by_uid,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  public createEmployeeInvite(
    adminUser: DbSessionUser,
    params: { employeeId: string; employeeName: string; email: string; initialPassword?: string },
  ): string {
    if (adminUser.role !== 'admin') throw new Error('Administrator authorization required.');

    const normalizedId = normalizeEmployeeId(params.employeeId);
    const cleanName = params.employeeName.trim();
    const cleanEmail = params.email.trim().toLowerCase();

    if (!isValidEmployeeId(normalizedId)) {
      throw new Error('Employee ID must be 2–32 characters (letters, numbers, hyphens, underscores).');
    }
    if (cleanName.length < 2 || cleanName.length > 120) {
      throw new Error('Employee Name must be between 2 and 120 characters.');
    }
    if (!isValidRequiredEmail(cleanEmail)) {
      throw new Error('Enter a valid login email address.');
    }
    if (cleanEmail === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) {
      throw new Error('Cannot provision the primary administrator email as an employee.');
    }

    const initialPassword = (params.initialPassword || '').trim();
    if (initialPassword && (initialPassword.length < 6 || initialPassword.length > 128)) {
      throw new Error('Initial password must be between 6 and 128 characters if provided.');
    }

    return this.runInTransaction(() => {
      const dupId = this.db
        .prepare(`SELECT id FROM employee_invites WHERE employee_id = ? LIMIT 1`)
        .get(normalizedId);
      if (dupId) throw new Error(`Employee ID "${normalizedId}" already exists.`);

      const dupEmail = this.db
        .prepare(`SELECT id FROM employee_invites WHERE lower(email) = ? LIMIT 1`)
        .get(cleanEmail);
      if (dupEmail) {
        throw new Error(`Login email "${cleanEmail}" is already assigned to another employee.`);
      }

      const inviteId = generateId('inv');
      const ts = nowIso();
      let claimedUid: string | null = null;

      if (initialPassword) {
        claimedUid = generateId('emp');
      }

      this.db
        .prepare(
          `INSERT INTO employee_invites (id, employee_id, employee_name, email, role, active, claimed_uid, created_by_uid, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'employee', 1, ?, ?, ?, ?)`,
        )
        .run(inviteId, normalizedId, cleanName, cleanEmail, claimedUid, adminUser.uid, ts, ts);

      if (claimedUid && initialPassword) {
        const pwHash = hashPassword(initialPassword);
        this.db
          .prepare(
            `INSERT INTO auth_users (uid, email, password_hash, role, active, created_at, updated_at)
             VALUES (?, ?, ?, 'employee', 1, ?, ?)`,
          )
          .run(claimedUid, cleanEmail, pwHash, ts, ts);

        this.db
          .prepare(
            `INSERT INTO employees (uid, employee_id, employee_name, email, auth_uid, invite_id, role, active, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 'employee', 1, ?, ?)`,
          )
          .run(claimedUid, normalizedId, cleanName, cleanEmail, claimedUid, inviteId, ts, ts);
      }

      this.insertAuditLog({
        actorUid: adminUser.uid,
        actorRole: 'admin',
        action: 'EMPLOYEE_PROVISIONED',
        targetType: 'employee',
        targetId: inviteId,
        summary: `Provisioned employee ${normalizedId} (${cleanName})`,
      });

      return inviteId;
    });
  }

  public updateEmployeeProfileAndStatus(
    adminUser: DbSessionUser,
    params: {
      inviteId: string;
      employeeId: string;
      employeeName: string;
      email: string;
      active: boolean;
      newPassword?: string;
      reasonSummary: string;
    },
  ): void {
    if (adminUser.role !== 'admin') throw new Error('Administrator authorization required.');

    const normalizedId = normalizeEmployeeId(params.employeeId);
    const cleanName = params.employeeName.trim();
    const cleanEmail = params.email.trim().toLowerCase();

    if (!isValidEmployeeId(normalizedId)) {
      throw new Error('Employee ID must be 2–32 valid characters.');
    }
    if (cleanName.length < 2 || cleanName.length > 120) {
      throw new Error('Employee Name must be between 2 and 120 characters.');
    }
    if (!isValidRequiredEmail(cleanEmail)) {
      throw new Error('Enter a valid login email address.');
    }

    const newPassword = (params.newPassword || '').trim();
    if (newPassword && (newPassword.length < 6 || newPassword.length > 128)) {
      throw new Error('New password must be between 6 and 128 characters.');
    }

    this.runInTransaction(() => {
      const currentInvite = this.db
        .prepare(`SELECT * FROM employee_invites WHERE id = ? LIMIT 1`)
        .get(params.inviteId) as { id: string; claimed_uid: string | null } | undefined;
      if (!currentInvite) throw new Error('Employee invite record not found.');

      const dupId = this.db
        .prepare(`SELECT id FROM employee_invites WHERE id <> ? AND employee_id = ? LIMIT 1`)
        .get(params.inviteId, normalizedId);
      if (dupId) throw new Error(`Employee ID "${normalizedId}" is already assigned to another employee.`);

      const dupEmail = this.db
        .prepare(`SELECT id FROM employee_invites WHERE id <> ? AND lower(email) = ? LIMIT 1`)
        .get(params.inviteId, cleanEmail);
      if (dupEmail) throw new Error(`Email "${cleanEmail}" is already assigned to another employee.`);

      const ts = nowIso();
      const activeInt = params.active ? 1 : 0;

      this.db
        .prepare(
          `UPDATE employee_invites SET employee_id = ?, employee_name = ?, email = ?, active = ?, updated_at = ? WHERE id = ?`,
        )
        .run(normalizedId, cleanName, cleanEmail, activeInt, ts, params.inviteId);

      if (currentInvite.claimed_uid) {
        this.db
          .prepare(
            `UPDATE employees SET employee_id = ?, employee_name = ?, email = ?, active = ?, updated_at = ? WHERE uid = ?`,
          )
          .run(normalizedId, cleanName, cleanEmail, activeInt, ts, currentInvite.claimed_uid);

        this.db
          .prepare(`UPDATE auth_users SET email = ?, active = ?, updated_at = ? WHERE uid = ?`)
          .run(cleanEmail, activeInt, ts, currentInvite.claimed_uid);

        if (newPassword) {
          this.db
            .prepare(`UPDATE auth_users SET password_hash = ?, updated_at = ? WHERE uid = ?`)
            .run(hashPassword(newPassword), ts, currentInvite.claimed_uid);
        }

        if (!params.active) {
          this.db.prepare(`DELETE FROM sessions WHERE uid = ?`).run(currentInvite.claimed_uid);
        }
      }

      this.insertAuditLog({
        actorUid: adminUser.uid,
        actorRole: 'admin',
        action: params.active ? 'EMPLOYEE_UPDATED' : 'EMPLOYEE_DEACTIVATED',
        targetType: 'employee',
        targetId: currentInvite.claimed_uid || params.inviteId,
        summary: params.reasonSummary.slice(0, 300),
      });
    });
  }

  private mapClientRow(r: Record<string, unknown>): DbClientRecord {
    return {
      id: String(r.id),
      employeeUid: String(r.employee_uid),
      employeeId: String(r.employee_id),
      employeeName: String(r.employee_name),
      fileDate: String(r.file_date),
      clientName: String(r.client_name),
      passportNumber: String(r.passport_number),
      email: String(r.email || ''),
      phoneNumber: String(r.phone_number),
      totalCollectionPaisa: Number(r.total_collection_paisa),
      confirmedPaidPaisa: Number(r.confirmed_paid_paisa),
      approvedAdjustmentPaisa: Number(r.approved_adjustment_paisa),
      currency: 'NPR',
      paymentStatus: r.payment_status as PaymentStatus,
      documentStatus: r.document_status as 'incomplete' | 'complete',
      requiredDocsCount: Number(r.required_docs_count),
      lastPaymentId: String(r.last_payment_id || ''),
      createdByUid: String(r.created_by_uid),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  public listClients(user: DbSessionUser): DbClientRecord[] {
    const rows =
      user.role === 'admin'
        ? (this.db
            .prepare(`SELECT * FROM clients ORDER BY created_at DESC LIMIT 300`)
            .all() as Array<Record<string, unknown>>)
        : (this.db
            .prepare(`SELECT * FROM clients WHERE employee_uid = ? ORDER BY created_at DESC LIMIT 300`)
            .all(user.uid) as Array<Record<string, unknown>>);

    return rows.map((r) => this.mapClientRow(r));
  }

  public getAuthorizedClient(user: DbSessionUser, clientId: string): DbClientRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM clients WHERE id = ? LIMIT 1`)
      .get(clientId) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (user.role !== 'admin' && String(row.employee_uid) !== user.uid) {
      const err = new Error('Forbidden client access.') as Error & { statusCode?: number };
      err.statusCode = 403;
      throw err;
    }
    return this.mapClientRow(row);
  }

  public createClient(
    user: DbSessionUser,
    params: {
      ownerUid: string;
      ownerEmployeeId: string;
      ownerEmployeeName: string;
      fileDate: string;
      clientName: string;
      passportNumber: string;
      email: string;
      phoneNumber: string;
      totalCollectionPaisa: number;
    },
  ): string {
    const ownerUid = user.role === 'admin' ? params.ownerUid : user.uid;
    const ownerEmployeeId =
      user.role === 'admin' ? params.ownerEmployeeId : user.employeeProfile?.employeeId || '';
    const ownerEmployeeName =
      user.role === 'admin' ? params.ownerEmployeeName : user.employeeProfile?.employeeName || '';

    if (!ownerUid || !ownerEmployeeId) {
      throw new Error('Employee ownership could not be verified.');
    }
    if (!isValidDateYmd(params.fileDate)) throw new Error('Invalid File Date (YYYY-MM-DD).');
    if (params.clientName.trim().length < 2 || params.clientName.trim().length > 120) {
      throw new Error('Client Name must be between 2 and 120 characters.');
    }
    if (!isValidPassportNumber(params.passportNumber)) {
      throw new Error('Passport Number must be 4–24 alphanumeric characters.');
    }
    if (!isValidOptionalEmail(params.email)) {
      throw new Error('Invalid email address.');
    }
    if (!isValidPhoneNumber(params.phoneNumber)) {
      throw new Error('Invalid phone number.');
    }
    if (!Number.isInteger(params.totalCollectionPaisa) || params.totalCollectionPaisa < 0) {
      throw new Error('Total Collection must be a non-negative integer paisa amount.');
    }

    const clientId = generateId('cli');
    const normPassport = normalizePassportNumber(params.passportNumber);
    const ts = nowIso();

    this.runInTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO clients (
            id, employee_uid, employee_id, employee_name, file_date, client_name, passport_number,
            email, phone_number, total_collection_paisa, confirmed_paid_paisa, approved_adjustment_paisa,
            currency, payment_status, document_status, required_docs_count, last_payment_id,
            created_by_uid, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'NPR', 'unpaid', 'incomplete', 0, '', ?, ?, ?)`,
        )
        .run(
          clientId,
          ownerUid,
          ownerEmployeeId,
          ownerEmployeeName,
          params.fileDate,
          params.clientName.trim(),
          normPassport,
          params.email.trim().toLowerCase(),
          params.phoneNumber.trim(),
          params.totalCollectionPaisa,
          user.uid,
          ts,
          ts,
        );

      this.insertAuditLog({
        actorUid: user.uid,
        actorRole: user.role,
        action: 'CLIENT_CREATED',
        targetType: 'client',
        targetId: clientId,
        summary: `Created client file for ${params.clientName.trim()} under ${ownerEmployeeId}`,
      });
    });

    return clientId;
  }

  public updateClient(
    user: DbSessionUser,
    clientId: string,
    params: {
      fileDate: string;
      clientName: string;
      passportNumber: string;
      email: string;
      phoneNumber: string;
      totalCollectionPaisa: number;
      reassignOwner?: { employeeUid: string; employeeId: string; employeeName: string };
    },
  ): void {
    const existing = this.getAuthorizedClient(user, clientId);
    if (!existing) throw new Error('Client record not found.');

    if (!isValidDateYmd(params.fileDate)) throw new Error('Invalid File Date.');
    if (params.clientName.trim().length < 2 || params.clientName.trim().length > 120) {
      throw new Error('Client Name must be between 2 and 120 characters.');
    }
    if (!isValidPassportNumber(params.passportNumber)) {
      throw new Error('Passport Number must be 4–24 alphanumeric characters.');
    }
    if (!isValidOptionalEmail(params.email)) {
      throw new Error('Invalid email address.');
    }
    if (!isValidPhoneNumber(params.phoneNumber)) {
      throw new Error('Invalid phone number.');
    }
    if (!Number.isInteger(params.totalCollectionPaisa) || params.totalCollectionPaisa < 0) {
      throw new Error('Invalid total collection amount.');
    }

    const balances = calculateClientBalances(
      params.totalCollectionPaisa,
      existing.confirmedPaidPaisa,
      existing.approvedAdjustmentPaisa,
    );

    if (user.role === 'employee' && params.totalCollectionPaisa < balances.netPaidPaisa) {
      throw new Error('Total collection cannot be reduced below net paid amount.');
    }

    const normPassport = normalizePassportNumber(params.passportNumber);
    const ts = nowIso();
    const ownerUid =
      user.role === 'admin' && params.reassignOwner
        ? params.reassignOwner.employeeUid
        : existing.employeeUid;
    const ownerEmpId =
      user.role === 'admin' && params.reassignOwner
        ? params.reassignOwner.employeeId
        : existing.employeeId;
    const ownerEmpName =
      user.role === 'admin' && params.reassignOwner
        ? params.reassignOwner.employeeName
        : existing.employeeName;

    this.runInTransaction(() => {
      this.db
        .prepare(
          `UPDATE clients
           SET file_date = ?, client_name = ?, passport_number = ?, email = ?, phone_number = ?,
               total_collection_paisa = ?, payment_status = ?,
               employee_uid = ?, employee_id = ?, employee_name = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          params.fileDate,
          params.clientName.trim(),
          normPassport,
          params.email.trim().toLowerCase(),
          params.phoneNumber.trim(),
          params.totalCollectionPaisa,
          balances.paymentStatus,
          ownerUid,
          ownerEmpId,
          ownerEmpName,
          ts,
          clientId,
        );

      this.insertAuditLog({
        actorUid: user.uid,
        actorRole: user.role,
        action: 'CLIENT_UPDATED',
        targetType: 'client',
        targetId: clientId,
        summary: `Updated client file ${params.clientName.trim()}`,
      });
    });
  }

  public listClientPayments(user: DbSessionUser, clientId: string): DbPaymentRecord[] {
    const client = this.getAuthorizedClient(user, clientId);
    if (!client) throw new Error('Client record not found.');

    const rows = this.db
      .prepare(`SELECT * FROM client_payments WHERE client_id = ? ORDER BY created_at DESC LIMIT 200`)
      .all(clientId) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      clientId: String(r.client_id),
      employeeUid: String(r.employee_uid),
      amountPaisa: Number(r.amount_paisa),
      currency: 'NPR',
      paymentDate: String(r.payment_date),
      referenceCode: String(r.reference_code),
      paymentMethod: r.payment_method as PaymentMethod,
      accountHolderName: r.account_holder_name ? String(r.account_holder_name) : undefined,
      status: r.status as 'confirmed' | 'pending' | 'rejected',
      remarks: String(r.remarks || ''),
      createdByUid: String(r.created_by_uid),
      createdAt: String(r.created_at),
    }));
  }

  public addClientPayment(
    user: DbSessionUser,
    clientId: string,
    params: {
      amountPaisa: number;
      paymentDate: string;
      referenceCode: string;
      paymentMethod: PaymentMethod;
      accountHolderName?: string;
      remarks: string;
    },
  ): string {
    return this.runInTransaction(() => {
      const client = this.getAuthorizedClient(user, clientId);
      if (!client) throw new Error('Client record not found.');

      if (!isValidDateYmd(params.paymentDate)) throw new Error('Invalid Payment Date.');
      if (!Number.isInteger(params.amountPaisa) || params.amountPaisa <= 0) {
        throw new Error('Payment amount must be greater than zero.');
      }
      if (!['cash', 'bank_transfer', 'other'].includes(params.paymentMethod)) {
        throw new Error('Invalid payment method.');
      }

      const paymentId = generateId('pay');
      const isBankTransfer = params.paymentMethod === 'bank_transfer';
      const cleanRef = isBankTransfer
        ? params.referenceCode.trim()
        : params.referenceCode.trim() ||
          `${params.paymentMethod.toUpperCase()}-${params.paymentDate.replace(/-/g, '')}-${paymentId.slice(-6).toUpperCase()}`;
      const cleanHolder = isBankTransfer
        ? (params.accountHolderName || '').trim().slice(0, 120)
        : '';

      if (isBankTransfer && cleanRef.length < 2) {
        throw new Error('Reference Code is required for bank transfers (minimum 2 characters).');
      }
      if (isBankTransfer && cleanHolder.length < 2) {
        throw new Error('Account Holder Name is required for bank transfers (minimum 2 characters).');
      }

      const nextPaid = client.confirmedPaidPaisa + params.amountPaisa;
      const nextBalances = calculateClientBalances(
        client.totalCollectionPaisa,
        nextPaid,
        client.approvedAdjustmentPaisa,
      );

      if (nextBalances.netPaidPaisa > client.totalCollectionPaisa) {
        throw new Error(
          'Payment exceeds remaining pending collection balance. Contact an administrator for adjustments.',
        );
      }

      const ts = nowIso();
      this.db
        .prepare(
          `INSERT INTO client_payments (
            id, client_id, employee_uid, amount_paisa, currency, payment_date,
            reference_code, payment_method, account_holder_name, status, remarks, created_by_uid, created_at
          ) VALUES (?, ?, ?, ?, 'NPR', ?, ?, ?, ?, 'confirmed', ?, ?, ?)`,
        )
        .run(
          paymentId,
          client.id,
          client.employeeUid,
          params.amountPaisa,
          params.paymentDate,
          cleanRef,
          params.paymentMethod,
          cleanHolder,
          params.remarks.trim().slice(0, 300),
          user.uid,
          ts,
        );

      this.db
        .prepare(
          `UPDATE clients
           SET confirmed_paid_paisa = ?, payment_status = ?, last_payment_id = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(nextPaid, nextBalances.paymentStatus, paymentId, ts, client.id);

      this.insertAuditLog({
        actorUid: user.uid,
        actorRole: user.role,
        action: 'PAYMENT_RECORDED',
        targetType: 'payment',
        targetId: paymentId,
        summary: `Recorded ${params.paymentMethod} payment of ${params.amountPaisa} paisa (Ref: ${cleanRef}) for client ${client.id}`,
      });

      return paymentId;
    });
  }

  public listClientAdjustments(user: DbSessionUser, clientId: string): DbAdjustmentRecord[] {
    const client = this.getAuthorizedClient(user, clientId);
    if (!client) throw new Error('Client record not found.');

    const rows = this.db
      .prepare(`SELECT * FROM client_adjustments WHERE client_id = ? ORDER BY created_at DESC LIMIT 100`)
      .all(clientId) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      clientId: String(r.client_id),
      employeeUid: String(r.employee_uid),
      type: r.type as 'refund' | 'correction',
      direction: r.direction as 'deduct' | 'credit',
      amountPaisa: Number(r.amount_paisa),
      referenceCode: String(r.reference_code),
      reason: String(r.reason),
      createdByUid: String(r.created_by_uid),
      approvedByUid: String(r.approved_by_uid),
      createdAt: String(r.created_at),
    }));
  }

  public addAdminAdjustment(
    adminUser: DbSessionUser,
    clientId: string,
    params: {
      type: 'refund' | 'correction';
      direction: 'deduct' | 'credit';
      amountPaisa: number;
      referenceCode: string;
      reason: string;
    },
  ): string {
    if (adminUser.role !== 'admin') throw new Error('Administrator authorization required.');

    return this.runInTransaction(() => {
      const client = this.getAuthorizedClient(adminUser, clientId);
      if (!client) throw new Error('Client record not found.');

      const cleanRef = params.referenceCode.trim();
      const cleanReason = params.reason.trim();
      if (cleanRef.length < 2) throw new Error('Reference Code is required.');
      if (cleanReason.length < 5) {
        throw new Error('A detailed reason (at least 5 characters) is required.');
      }
      if (!Number.isInteger(params.amountPaisa) || params.amountPaisa <= 0) {
        throw new Error('Adjustment amount must be greater than zero.');
      }

      const delta = params.direction === 'deduct' ? params.amountPaisa : -params.amountPaisa;
      const nextAdjustment = client.approvedAdjustmentPaisa + delta;
      const nextBalances = calculateClientBalances(
        client.totalCollectionPaisa,
        client.confirmedPaidPaisa,
        nextAdjustment,
      );

      const adjId = generateId('adj');
      const ts = nowIso();

      this.db
        .prepare(
          `INSERT INTO client_adjustments (
            id, client_id, employee_uid, type, direction, amount_paisa,
            reference_code, reason, created_by_uid, approved_by_uid, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          adjId,
          client.id,
          client.employeeUid,
          params.type,
          params.direction,
          params.amountPaisa,
          cleanRef,
          cleanReason,
          adminUser.uid,
          adminUser.uid,
          ts,
        );

      this.db
        .prepare(
          `UPDATE clients SET approved_adjustment_paisa = ?, payment_status = ?, updated_at = ? WHERE id = ?`,
        )
        .run(nextAdjustment, nextBalances.paymentStatus, ts, client.id);

      this.insertAuditLog({
        actorUid: adminUser.uid,
        actorRole: 'admin',
        action: 'ADJUSTMENT_APPROVED',
        targetType: 'adjustment',
        targetId: adjId,
        summary: `Admin ${params.type} (${params.direction}) ${params.amountPaisa} paisa (Ref: ${cleanRef}) for client ${client.id}`,
      });

      return adjId;
    });
  }

  public listClientDocuments(user: DbSessionUser, clientId: string): DbClientDocumentRecord[] {
    const client = this.getAuthorizedClient(user, clientId);
    if (!client) throw new Error('Client record not found.');

    const rows = this.db
      .prepare(`SELECT * FROM client_documents WHERE client_id = ? ORDER BY uploaded_at DESC LIMIT 100`)
      .all(clientId) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      clientId: String(r.client_id),
      employeeUid: String(r.employee_uid),
      category: r.category as DocumentCategory,
      storagePath: String(r.storage_path),
      displayName: String(r.display_name),
      contentType: String(r.content_type),
      sizeBytes: Number(r.size_bytes),
      uploadedByUid: String(r.uploaded_by_uid),
      uploadedAt: String(r.uploaded_at),
      reviewStatus: r.review_status as DocumentReviewStatus,
      reviewedByUid: r.reviewed_by_uid ? String(r.reviewed_by_uid) : null,
      reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
      reviewNote: r.review_note ? String(r.review_note) : null,
    }));
  }

  public getAuthorizedDocumentRecord(
    user: DbSessionUser,
    clientId: string,
    documentId: string,
  ): DbClientDocumentRecord | null {
    const client = this.getAuthorizedClient(user, clientId);
    if (!client) return null;

    const r = this.db
      .prepare(`SELECT * FROM client_documents WHERE id = ? AND client_id = ? LIMIT 1`)
      .get(documentId, clientId) as Record<string, unknown> | undefined;
    if (!r) return null;

    return {
      id: String(r.id),
      clientId: String(r.client_id),
      employeeUid: String(r.employee_uid),
      category: r.category as DocumentCategory,
      storagePath: String(r.storage_path),
      displayName: String(r.display_name),
      contentType: String(r.content_type),
      sizeBytes: Number(r.size_bytes),
      uploadedByUid: String(r.uploaded_by_uid),
      uploadedAt: String(r.uploaded_at),
      reviewStatus: r.review_status as DocumentReviewStatus,
      reviewedByUid: r.reviewed_by_uid ? String(r.reviewed_by_uid) : null,
      reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
      reviewNote: r.review_note ? String(r.review_note) : null,
    };
  }

  public saveUploadedClientDocument(
    user: DbSessionUser,
    clientId: string,
    params: {
      category: DocumentCategory;
      storagePath: string;
      displayName: string;
      contentType: string;
      sizeBytes: number;
    },
  ): { documentId: string; replacedOldPath?: string } {
    return this.runInTransaction(() => {
      const client = this.getAuthorizedClient(user, clientId);
      if (!client) throw new Error('Client record not found.');

      const ts = nowIso();
      let documentId =
        params.category !== 'other'
          ? `${client.id}__slot_${params.category}`
          : generateId('doc');
      let replacedOldPath: string | undefined;

      if (params.category !== 'other') {
        const existingSlot = this.db
          .prepare(`SELECT id, storage_path FROM client_documents WHERE client_id = ? AND category = ? LIMIT 1`)
          .get(client.id, params.category) as { id: string; storage_path: string } | undefined;

        if (existingSlot) {
          documentId = existingSlot.id;
          replacedOldPath = existingSlot.storage_path;
          this.db
            .prepare(
              `UPDATE client_documents
               SET storage_path = ?, display_name = ?, content_type = ?, size_bytes = ?,
                   uploaded_by_uid = ?, uploaded_at = ?, review_status = 'pending',
                   reviewed_by_uid = NULL, reviewed_at = NULL, review_note = NULL
               WHERE id = ?`,
            )
            .run(
              params.storagePath,
              params.displayName,
              params.contentType,
              params.sizeBytes,
              user.uid,
              ts,
              documentId,
            );
        } else {
          this.db
            .prepare(
              `INSERT INTO client_documents (
                id, client_id, employee_uid, category, storage_path, display_name,
                content_type, size_bytes, uploaded_by_uid, uploaded_at, review_status
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
            )
            .run(
              documentId,
              client.id,
              client.employeeUid,
              params.category,
              params.storagePath,
              params.displayName,
              params.contentType,
              params.sizeBytes,
              user.uid,
              ts,
            );
        }
      } else {
        this.db
          .prepare(
            `INSERT INTO client_documents (
              id, client_id, employee_uid, category, storage_path, display_name,
              content_type, size_bytes, uploaded_by_uid, uploaded_at, review_status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
          )
          .run(
            documentId,
            client.id,
            client.employeeUid,
            params.category,
            params.storagePath,
            params.displayName,
            params.contentType,
            params.sizeBytes,
            user.uid,
            ts,
          );
      }

      const catRows = this.db
        .prepare(`SELECT DISTINCT category FROM client_documents WHERE client_id = ?`)
        .all(client.id) as Array<{ category: DocumentCategory }>;
      const reqCount = countUploadedRequiredCategories(catRows.map((c) => c.category));
      const docStatus = reqCount === 4 ? 'complete' : 'incomplete';

      this.db
        .prepare(`UPDATE clients SET required_docs_count = ?, document_status = ?, updated_at = ? WHERE id = ?`)
        .run(reqCount, docStatus, ts, client.id);

      this.insertAuditLog({
        actorUid: user.uid,
        actorRole: user.role,
        action: replacedOldPath ? 'DOCUMENT_REPLACED' : 'DOCUMENT_UPLOADED',
        targetType: 'document',
        targetId: documentId,
        summary: `${replacedOldPath ? 'Replaced' : 'Uploaded'} ${params.category} document (${params.displayName}) for client ${client.id}`,
      });

      return { documentId, replacedOldPath };
    });
  }

  public reviewClientDocument(
    adminUser: DbSessionUser,
    clientId: string,
    documentId: string,
    params: {
      category: DocumentCategory;
      reviewStatus: DocumentReviewStatus;
      reviewNote: string;
    },
  ): void {
    if (adminUser.role !== 'admin') throw new Error('Administrator authorization required.');

    this.runInTransaction(() => {
      const ts = nowIso();
      const res = this.db
        .prepare(
          `UPDATE client_documents
           SET review_status = ?, reviewed_by_uid = ?, reviewed_at = ?, review_note = ?
           WHERE id = ? AND client_id = ?`,
        )
        .run(
          params.reviewStatus,
          adminUser.uid,
          ts,
          params.reviewNote.trim().slice(0, 300) || null,
          documentId,
          clientId,
        );

      if (res.changes === 0) {
        throw new Error('Document not found.');
      }

      this.insertAuditLog({
        actorUid: adminUser.uid,
        actorRole: 'admin',
        action: 'DOCUMENT_REVIEWED',
        targetType: 'document',
        targetId: documentId,
        summary: `Marked ${params.category} as ${params.reviewStatus} for client ${clientId}`,
      });
    });
  }

  public listAuditLogs(adminUser: DbSessionUser, maxCount = 200): DbAuditLogRecord[] {
    if (adminUser.role !== 'admin') throw new Error('Administrator authorization required.');
    const safeLimit = Math.min(500, Math.max(1, Math.trunc(maxCount)));
    const rows = this.db
      .prepare(`SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?`)
      .all(safeLimit) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      actorUid: String(r.actor_uid),
      actorRole: r.actor_role as UserRole,
      action: String(r.action),
      targetType: r.target_type as DbAuditLogRecord['targetType'],
      targetId: String(r.target_id),
      summary: String(r.summary),
      createdAt: String(r.created_at),
    }));
  }

  public writeCustomAuditLog(
    user: DbSessionUser,
    params: {
      action: string;
      targetType: DbAuditLogRecord['targetType'];
      targetId: string;
      summary: string;
    },
  ): void {
    this.insertAuditLog({
      actorUid: user.uid,
      actorRole: user.role,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      summary: params.summary,
    });
  }
}
