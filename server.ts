try {
  process.loadEnvFile?.();
} catch {
  // Optional .env file
}
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import multer from 'multer';
import {
  inspectMagicBytesFromFile,
  isAllowedCategory,
  isValidFirestoreId,
  resolvePrivateStoragePath,
} from './server/fileSecurity.ts';
import { PortalSqliteStore, type DbSessionUser } from './server/sqliteDb.ts';
import { MAX_DOCUMENT_UPLOAD_MB, sanitizeDisplayFilename, type DocumentCategory } from './src/lib/domain.ts';

const PORT = Number(process.env.PORT) || 3000;
const MAX_UPLOAD_MB = Math.min(
  MAX_DOCUMENT_UPLOAD_MB,
  Math.max(1, Number(process.env.MAX_UPLOAD_MB) || MAX_DOCUMENT_UPLOAD_MB),
);
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
const CHUNK_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB chunks (safe across mobile, Node, & proxies)
const MAX_CHUNK_UPLOAD_BYTES = 8 * 1024 * 1024;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PRIVATE_STORAGE_DIR = process.env.DOCUMENT_STORAGE_DIR
  ? path.resolve(process.env.DOCUMENT_STORAGE_DIR)
  : path.resolve(process.cwd(), 'data', 'private_documents');

const TMP_UPLOAD_DIR = path.join(PRIVATE_STORAGE_DIR, '.tmp');

fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true, mode: 0o700 });
fs.mkdirSync(TMP_UPLOAD_DIR, { recursive: true, mode: 0o700 });

const dbStore = new PortalSqliteStore();

interface ChunkSessionMeta {
  uploadId: string;
  clientId: string;
  clientEmployeeUid: string;
  category: string;
  displayName: string;
  claimedMime: string;
  totalSizeBytes: number;
  receivedBytes: number;
  nextChunkIndex: number;
  createdByUid: string;
  createdAtMs: number;
}

const directUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdirSync(TMP_UPLOAD_DIR, { recursive: true, mode: 0o700 });
      cb(null, TMP_UPLOAD_DIR);
    },
    filename: (_req, _file, cb) => {
      cb(null, `direct-${crypto.randomUUID()}.tmp`);
    },
  }),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
  },
});

const chunkUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdirSync(TMP_UPLOAD_DIR, { recursive: true, mode: 0o700 });
      cb(null, TMP_UPLOAD_DIR);
    },
    filename: (_req, _file, cb) => {
      cb(null, `chunk-${crypto.randomUUID()}.tmp`);
    },
  }),
  limits: {
    fileSize: MAX_CHUNK_UPLOAD_BYTES,
    files: 1,
  },
});

async function removeFileQuietly(filePath: string | undefined): Promise<void> {
  if (!filePath) return;
  try {
    await fs.promises.unlink(filePath);
  } catch {
    // Ignore already-deleted temp files
  }
}

async function moveFileSafe(srcPath: string, destPath: string): Promise<void> {
  await fs.promises.mkdir(path.dirname(destPath), { recursive: true, mode: 0o700 });
  try {
    await fs.promises.rename(srcPath, destPath);
    await fs.promises.chmod(destPath, 0o600);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'EXDEV') {
      await fs.promises.copyFile(srcPath, destPath);
      await fs.promises.chmod(destPath, 0o600);
      await removeFileQuietly(srcPath);
    } else {
      throw err;
    }
  }
}

async function appendFileStream(srcPath: string, destPath: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const readStream = fs.createReadStream(srcPath);
    const writeStream = fs.createWriteStream(destPath, { flags: 'a', mode: 0o600 });
    readStream.on('error', reject);
    writeStream.on('error', reject);
    writeStream.on('finish', () => resolve());
    readStream.pipe(writeStream);
  });
}

async function cleanupStaleTempFiles(): Promise<void> {
  try {
    const entries = await fs.promises.readdir(TMP_UPLOAD_DIR);
    const cutoff = Date.now() - 2 * 60 * 60 * 1000;
    await Promise.all(
      entries.map(async (name) => {
        const full = path.join(TMP_UPLOAD_DIR, name);
        const stat = await fs.promises.stat(full).catch(() => null);
        if (stat && stat.mtimeMs < cutoff) {
          await removeFileQuietly(full);
        }
      }),
    );
  } catch {
    // Ignore periodic cleanup errors
  }
}

function requireSession(req: Request, res: Response): DbSessionUser | null {
  try {
    return dbStore.verifyBearerSession(req.headers.authorization);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.startsWith('DEACTIVATED:')) {
      res.status(403).json({
        error: msg.replace(/^DEACTIVATED:\s*/, ''),
        deactivated: true,
      });
      return null;
    }
    res.status(401).json({ error: 'Authentication required. Please sign in again.' });
    return null;
  }
}

function handleDomainError(res: Response, err: unknown, fallbackMessage: string): Response {
  const errObj = err as { statusCode?: number; message?: string };
  if (errObj?.statusCode === 403) {
    return res.status(403).json({ error: errObj.message || 'Access denied.' });
  }
  const msg = errObj?.message || fallbackMessage;
  if (msg.toLowerCase().includes('not found')) {
    return res.status(404).json({ error: msg });
  }
  if (msg.toLowerCase().includes('authorization required')) {
    return res.status(403).json({ error: msg });
  }
  if (
    msg.includes('SQLITE_') ||
    msg.toLowerCase().includes('syntax error') ||
    msg.toLowerCase().includes('no such table')
  ) {
    return res.status(500).json({ error: fallbackMessage });
  }
  return res.status(400).json({ error: msg });
}

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.path === '/documents/upload/chunk',
  message: { error: 'Too many requests. Please wait a few minutes and try again.' },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please wait a few minutes and try again.' },
});

const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 80,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Upload rate limit reached. Please wait a few minutes before uploading more files.' },
});

const chunkLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 2000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many upload chunks. Please wait a moment and try again.' },
});

async function startServer() {
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  void cleanupStaleTempFiles();
  setInterval(() => {
    void cleanupStaleTempFiles();
  }, 30 * 60 * 1000).unref();

  app.use(
    helmet({
      frameguard: false,
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );

  app.use(express.json({ limit: '256kb' }));
  app.use('/api', apiLimiter);

  // Health & policy endpoints
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      database: 'node:sqlite',
      maxUploadMb: MAX_UPLOAD_MB,
      maxUploadBytes: MAX_UPLOAD_BYTES,
      chunkSizeBytes: CHUNK_SIZE_BYTES,
      storageMode: 'private-server',
    });
  });

  app.get('/api/config/upload-policy', (req, res) => {
    const user = requireSession(req, res);
    if (!user) return;
    res.json({
      maxUploadMb: MAX_UPLOAD_MB,
      maxUploadBytes: MAX_UPLOAD_BYTES,
      chunkSizeBytes: CHUNK_SIZE_BYTES,
      allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
    });
  });

  // ---------------------------------------------------------------------------
  // Authentication Endpoints (Node.js Internal SQLite + scrypt + Bearer Sessions)
  // ---------------------------------------------------------------------------

  app.get('/api/auth/bootstrap-status', (_req, res) => {
    res.json(dbStore.getAuthBootstrapStatus());
  });

  app.post('/api/auth/setup-admin', authLimiter, (req, res) => {
    try {
      const email = String(req.body?.email ?? '');
      const password = String(req.body?.password ?? '');
      const result = dbStore.setupInitialAdmin(email, password);
      return res.status(201).json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to configure initial administrator.';
      return res.status(400).json({ error: msg });
    }
  });

  app.post('/api/auth/activate-employee', authLimiter, (req, res) => {
    try {
      const email = String(req.body?.email ?? '');
      const password = String(req.body?.password ?? '');
      const result = dbStore.activateProvisionedEmployee(email, password);
      return res.status(201).json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to activate employee account.';
      if (msg.toLowerCase().includes('deactivated')) {
        return res.status(403).json({ error: msg, deactivated: true });
      }
      return res.status(400).json({ error: msg });
    }
  });

  app.post('/api/auth/login', authLimiter, (req, res) => {
    try {
      const email = String(req.body?.email ?? '');
      const password = String(req.body?.password ?? '');
      const result = dbStore.loginWithEmailPassword(email, password);
      return res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.startsWith('DEACTIVATED:')) {
        return res.status(403).json({
          error: msg.replace(/^DEACTIVATED:\s*/, ''),
          deactivated: true,
        });
      }
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
  });

  app.get('/api/auth/me', (req, res) => {
    const user = requireSession(req, res);
    if (!user) return;
    return res.json({ user });
  });

  app.post('/api/auth/logout', (req, res) => {
    let user: DbSessionUser | null = null;
    try {
      user = dbStore.verifyBearerSession(req.headers.authorization);
    } catch {
      user = null;
    }
    dbStore.revokeSession(req.headers.authorization, user);
    return res.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // Employee Directory Endpoints (Admin Only)
  // ---------------------------------------------------------------------------

  app.get('/api/employees/invites', (req, res) => {
    const user = requireSession(req, res);
    if (!user) return;
    if (user.role !== 'admin') {
      return res.status(403).json({ error: 'Administrator authorization required.' });
    }
    return res.json({ invites: dbStore.listEmployeeInvites() });
  });

  app.post('/api/employees/invites', (req, res) => {
    const user = requireSession(req, res);
    if (!user) return;
    if (user.role !== 'admin') {
      return res.status(403).json({ error: 'Administrator authorization required.' });
    }
    try {
      const id = dbStore.createEmployeeInvite(user, {
        employeeId: String(req.body?.employeeId ?? ''),
        employeeName: String(req.body?.employeeName ?? ''),
        email: String(req.body?.email ?? ''),
        initialPassword:
          typeof req.body?.initialPassword === 'string' ? req.body.initialPassword : undefined,
      });
      return res.status(201).json({ id });
    } catch (err) {
      return handleDomainError(res, err, 'Unable to provision employee.');
    }
  });

  app.patch('/api/employees/invites/:id', (req, res) => {
    const user = requireSession(req, res);
    if (!user) return;
    if (user.role !== 'admin') {
      return res.status(403).json({ error: 'Administrator authorization required.' });
    }
    const inviteId = String(req.params.id ?? '').trim();
    if (!isValidFirestoreId(inviteId)) {
      return res.status(400).json({ error: 'Invalid employee invite ID.' });
    }
    try {
      dbStore.updateEmployeeProfileAndStatus(user, {
        inviteId,
        employeeId: String(req.body?.employeeId ?? ''),
        employeeName: String(req.body?.employeeName ?? ''),
        email: String(req.body?.email ?? ''),
        active: Boolean(req.body?.active),
        newPassword: typeof req.body?.newPassword === 'string' ? req.body.newPassword : undefined,
        reasonSummary: String(req.body?.reasonSummary ?? 'Employee profile updated'),
      });
      return res.json({ ok: true });
    } catch (err) {
      return handleDomainError(res, err, 'Unable to update employee profile.');
    }
  });

  // ---------------------------------------------------------------------------
  // Client Collection Endpoints
  // ---------------------------------------------------------------------------

  app.get('/api/clients', (req, res) => {
    const user = requireSession(req, res);
    if (!user) return;
    return res.json({ clients: dbStore.listClients(user) });
  });

  app.post('/api/clients', (req, res) => {
    const user = requireSession(req, res);
    if (!user) return;
    try {
      const id = dbStore.createClient(user, {
        ownerUid: String(req.body?.ownerUid ?? ''),
        ownerEmployeeId: String(req.body?.ownerEmployeeId ?? ''),
        ownerEmployeeName: String(req.body?.ownerEmployeeName ?? ''),
        fileDate: String(req.body?.fileDate ?? ''),
        clientName: String(req.body?.clientName ?? ''),
        passportNumber: String(req.body?.passportNumber ?? ''),
        email: String(req.body?.email ?? ''),
        phoneNumber: String(req.body?.phoneNumber ?? ''),
        totalCollectionPaisa: Number(req.body?.totalCollectionPaisa ?? -1),
      });
      return res.status(201).json({ id });
    } catch (err) {
      return handleDomainError(res, err, 'Unable to create client record.');
    }
  });

  app.get('/api/clients/:id', (req, res) => {
    const user = requireSession(req, res);
    if (!user) return;
    const clientId = String(req.params.id ?? '').trim();
    if (!isValidFirestoreId(clientId)) {
      return res.status(400).json({ error: 'Invalid client ID.' });
    }
    try {
      const client = dbStore.getAuthorizedClient(user, clientId);
      if (!client) {
        return res.status(404).json({ error: 'Client record not found.' });
      }
      return res.json({ client });
    } catch (err) {
      return handleDomainError(res, err, 'Unable to load client record.');
    }
  });

  app.patch('/api/clients/:id', (req, res) => {
    const user = requireSession(req, res);
    if (!user) return;
    const clientId = String(req.params.id ?? '').trim();
    if (!isValidFirestoreId(clientId)) {
      return res.status(400).json({ error: 'Invalid client ID.' });
    }
    try {
      const reassignRaw = req.body?.reassignOwner;
      const reassignOwner =
        reassignRaw &&
        typeof reassignRaw === 'object' &&
        typeof reassignRaw.employeeUid === 'string' &&
        typeof reassignRaw.employeeId === 'string' &&
        typeof reassignRaw.employeeName === 'string'
          ? {
              employeeUid: reassignRaw.employeeUid,
              employeeId: reassignRaw.employeeId,
              employeeName: reassignRaw.employeeName,
            }
          : undefined;

      dbStore.updateClient(user, clientId, {
        fileDate: String(req.body?.fileDate ?? ''),
        clientName: String(req.body?.clientName ?? ''),
        passportNumber: String(req.body?.passportNumber ?? ''),
        email: String(req.body?.email ?? ''),
        phoneNumber: String(req.body?.phoneNumber ?? ''),
        totalCollectionPaisa: Number(req.body?.totalCollectionPaisa ?? -1),
        reassignOwner,
      });
      return res.json({ ok: true });
    } catch (err) {
      return handleDomainError(res, err, 'Unable to update client record.');
    }
  });

  // ---------------------------------------------------------------------------
  // Client Payments & Adjustments Endpoints
  // ---------------------------------------------------------------------------

  app.get('/api/clients/:id/payments', (req, res) => {
    const user = requireSession(req, res);
    if (!user) return;
    const clientId = String(req.params.id ?? '').trim();
    if (!isValidFirestoreId(clientId)) {
      return res.status(400).json({ error: 'Invalid client ID.' });
    }
    try {
      return res.json({ payments: dbStore.listClientPayments(user, clientId) });
    } catch (err) {
      return handleDomainError(res, err, 'Unable to load client payments.');
    }
  });

  app.post('/api/clients/:id/payments', (req, res) => {
    const user = requireSession(req, res);
    if (!user) return;
    const clientId = String(req.params.id ?? '').trim();
    if (!isValidFirestoreId(clientId)) {
      return res.status(400).json({ error: 'Invalid client ID.' });
    }
    try {
      const id = dbStore.addClientPayment(user, clientId, {
        amountPaisa: Number(req.body?.amountPaisa ?? 0),
        paymentDate: String(req.body?.paymentDate ?? ''),
        referenceCode: String(req.body?.referenceCode ?? ''),
        paymentMethod: req.body?.paymentMethod,
        accountHolderName:
          typeof req.body?.accountHolderName === 'string' ? req.body.accountHolderName : '',
        remarks: String(req.body?.remarks ?? ''),
      });
      return res.status(201).json({ id });
    } catch (err) {
      return handleDomainError(res, err, 'Unable to record payment.');
    }
  });

  app.get('/api/clients/:id/adjustments', (req, res) => {
    const user = requireSession(req, res);
    if (!user) return;
    const clientId = String(req.params.id ?? '').trim();
    if (!isValidFirestoreId(clientId)) {
      return res.status(400).json({ error: 'Invalid client ID.' });
    }
    try {
      return res.json({ adjustments: dbStore.listClientAdjustments(user, clientId) });
    } catch (err) {
      return handleDomainError(res, err, 'Unable to load adjustments.');
    }
  });

  app.post('/api/clients/:id/adjustments', (req, res) => {
    const user = requireSession(req, res);
    if (!user) return;
    if (user.role !== 'admin') {
      return res.status(403).json({ error: 'Administrator authorization required.' });
    }
    const clientId = String(req.params.id ?? '').trim();
    if (!isValidFirestoreId(clientId)) {
      return res.status(400).json({ error: 'Invalid client ID.' });
    }
    try {
      const id = dbStore.addAdminAdjustment(user, clientId, {
        type: req.body?.type,
        direction: req.body?.direction,
        amountPaisa: Number(req.body?.amountPaisa ?? 0),
        referenceCode: String(req.body?.referenceCode ?? ''),
        reason: String(req.body?.reason ?? ''),
      });
      return res.status(201).json({ id });
    } catch (err) {
      return handleDomainError(res, err, 'Unable to save adjustment.');
    }
  });

  // ---------------------------------------------------------------------------
  // Client Documents Metadata & Review Endpoints
  // ---------------------------------------------------------------------------

  app.get('/api/clients/:id/documents', (req, res) => {
    const user = requireSession(req, res);
    if (!user) return;
    const clientId = String(req.params.id ?? '').trim();
    if (!isValidFirestoreId(clientId)) {
      return res.status(400).json({ error: 'Invalid client ID.' });
    }
    try {
      return res.json({ documents: dbStore.listClientDocuments(user, clientId) });
    } catch (err) {
      return handleDomainError(res, err, 'Unable to load client documents.');
    }
  });

  app.post('/api/clients/:id/documents', (req, res) => {
    const user = requireSession(req, res);
    if (!user) return;
    const clientId = String(req.params.id ?? '').trim();
    const category = String(req.body?.category ?? '').trim();
    const storagePath = String(req.body?.storagePath ?? '').trim();
    const displayName = sanitizeDisplayFilename(String(req.body?.displayName ?? 'document'));
    const contentType = String(req.body?.contentType ?? '').trim();
    const sizeBytes = Number(req.body?.sizeBytes ?? 0);

    if (!isValidFirestoreId(clientId) || !isAllowedCategory(category)) {
      return res.status(400).json({ error: 'Invalid client ID or document category.' });
    }
    if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(contentType)) {
      return res.status(400).json({ error: 'Unsupported document content type.' });
    }
    if (!Number.isInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_UPLOAD_BYTES) {
      return res.status(400).json({ error: 'Invalid document size.' });
    }

    try {
      const client = dbStore.getAuthorizedClient(user, clientId);
      if (!client) {
        return res.status(404).json({ error: 'Client record not found.' });
      }
      if (!storagePath.startsWith(`employees/${client.employeeUid}/clients/${client.id}/${category}/`)) {
        return res.status(403).json({ error: 'Storage path does not match authorized client slot.' });
      }
      resolvePrivateStoragePath(PRIVATE_STORAGE_DIR, storagePath);

      const saved = dbStore.saveUploadedClientDocument(user, clientId, {
        category: category as DocumentCategory,
        storagePath,
        displayName,
        contentType,
        sizeBytes,
      });
      return res.status(201).json(saved);
    } catch (err) {
      return handleDomainError(res, err, 'Unable to save document metadata.');
    }
  });

  app.patch('/api/clients/:id/documents/:docId/review', (req, res) => {
    const user = requireSession(req, res);
    if (!user) return;
    if (user.role !== 'admin') {
      return res.status(403).json({ error: 'Administrator authorization required.' });
    }
    const clientId = String(req.params.id ?? '').trim();
    const docId = String(req.params.docId ?? '').trim();
    const category = String(req.body?.category ?? '').trim();
    const reviewStatus = String(req.body?.reviewStatus ?? '').trim();
    const reviewNote = String(req.body?.reviewNote ?? '');

    if (!isValidFirestoreId(clientId) || !isValidFirestoreId(docId) || !isAllowedCategory(category)) {
      return res.status(400).json({ error: 'Invalid document review reference.' });
    }
    if (!['pending', 'verified', 'needs_reupload'].includes(reviewStatus)) {
      return res.status(400).json({ error: 'Invalid review status.' });
    }

    try {
      dbStore.reviewClientDocument(user, clientId, docId, {
        category: category as DocumentCategory,
        reviewStatus: reviewStatus as 'pending' | 'verified' | 'needs_reupload',
        reviewNote,
      });
      return res.json({ ok: true });
    } catch (err) {
      return handleDomainError(res, err, 'Unable to save document review.');
    }
  });

  // ---------------------------------------------------------------------------
  // Audit Log Endpoints
  // ---------------------------------------------------------------------------

  app.get('/api/audit-logs', (req, res) => {
    const user = requireSession(req, res);
    if (!user) return;
    if (user.role !== 'admin') {
      return res.status(403).json({ error: 'Administrator authorization required.' });
    }
    const limit = Number(req.query.limit) || 200;
    return res.json({ logs: dbStore.listAuditLogs(user, limit) });
  });

  app.post('/api/audit-logs', (req, res) => {
    const user = requireSession(req, res);
    if (!user) return;
    const action = String(req.body?.action ?? '').trim();
    const targetType = String(req.body?.targetType ?? '').trim();
    const targetId = String(req.body?.targetId ?? '').trim();
    const summary = String(req.body?.summary ?? '').trim();

    if (
      !action ||
      !targetId ||
      !summary ||
      !['auth', 'employee', 'client', 'payment', 'adjustment', 'document', 'report'].includes(
        targetType,
      )
    ) {
      return res.status(400).json({ error: 'Invalid audit log payload.' });
    }

    dbStore.writeCustomAuditLog(user, {
      action,
      targetType: targetType as 'auth' | 'employee' | 'client' | 'payment' | 'adjustment' | 'document' | 'report',
      targetId,
      summary,
    });
    return res.status(201).json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // Private Binary Document Upload / Download Endpoints (200 MB Chunked & Direct)
  // ---------------------------------------------------------------------------

  app.post('/api/documents/upload/init', uploadLimiter, async (req, res) => {
    const user = requireSession(req, res);
    if (!user) return;
    try {
      const clientId = String(req.body?.clientId ?? '').trim();
      const category = String(req.body?.category ?? '').trim();
      const fileName = sanitizeDisplayFilename(String(req.body?.fileName ?? 'document'));
      const claimedMime = String(req.body?.contentType ?? '').trim();
      const totalSizeBytes = Number(req.body?.totalSizeBytes ?? 0);

      if (!isValidFirestoreId(clientId) || !isAllowedCategory(category)) {
        return res.status(400).json({ error: 'Invalid client ID or document category.' });
      }
      if (!Number.isInteger(totalSizeBytes) || totalSizeBytes <= 0) {
        return res.status(400).json({ error: 'File size must be greater than 0 bytes.' });
      }
      if (totalSizeBytes > MAX_UPLOAD_BYTES) {
        return res.status(413).json({
          error: `File exceeds the maximum allowed size of ${MAX_UPLOAD_MB} MB.`,
        });
      }

      const clientDoc = dbStore.getAuthorizedClient(user, clientId);
      if (!clientDoc || typeof clientDoc.employeeUid !== 'string') {
        return res.status(404).json({ error: 'Client record not found.' });
      }
      if (!isValidFirestoreId(clientDoc.employeeUid)) {
        return res.status(400).json({ error: 'Client record owner is invalid.' });
      }

      const uploadId = crypto.randomUUID();
      const metaPath = path.join(TMP_UPLOAD_DIR, `${uploadId}.meta.json`);
      const partPath = path.join(TMP_UPLOAD_DIR, `${uploadId}.part`);

      const session: ChunkSessionMeta = {
        uploadId,
        clientId,
        clientEmployeeUid: clientDoc.employeeUid,
        category,
        displayName: fileName,
        claimedMime,
        totalSizeBytes,
        receivedBytes: 0,
        nextChunkIndex: 0,
        createdByUid: user.uid,
        createdAtMs: Date.now(),
      };

      await fs.promises.writeFile(partPath, Buffer.alloc(0), { mode: 0o600 });
      await fs.promises.writeFile(metaPath, JSON.stringify(session), { mode: 0o600 });

      return res.status(201).json({
        uploadId,
        chunkSizeBytes: CHUNK_SIZE_BYTES,
        maxUploadBytes: MAX_UPLOAD_BYTES,
      });
    } catch (err) {
      return handleDomainError(res, err, 'Unable to initialize file upload.');
    }
  });

  app.post('/api/documents/upload/chunk', chunkLimiter, (req, res) => {
    chunkUpload.single('chunk')(req, res, async (uploadErr) => {
      const tempChunkPath = req.file?.path;
      try {
        if (uploadErr) {
          if (uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE') {
            return res.status(413).json({ error: 'Upload chunk exceeds maximum chunk size.' });
          }
          return res.status(400).json({ error: 'Invalid upload chunk payload.' });
        }

        const user = requireSession(req, res);
        if (!user) return;

        const uploadId = String(req.body?.uploadId ?? req.query.uploadId ?? '').trim();
        const chunkIndexRaw = req.body?.chunkIndex ?? req.query.chunkIndex;
        const chunkIndex = Number(chunkIndexRaw);

        if (!UUID_REGEX.test(uploadId) || !Number.isInteger(chunkIndex) || chunkIndex < 0) {
          return res.status(400).json({ error: 'Invalid upload session or chunk index.' });
        }

        const file = req.file;
        if (!file || file.size <= 0) {
          return res.status(400).json({ error: 'Empty chunk payload.' });
        }

        const metaPath = path.join(TMP_UPLOAD_DIR, `${uploadId}.meta.json`);
        const partPath = path.join(TMP_UPLOAD_DIR, `${uploadId}.part`);
        if (!fs.existsSync(metaPath) || !fs.existsSync(partPath)) {
          return res.status(404).json({ error: 'Upload session not found or expired.' });
        }

        const meta = JSON.parse(await fs.promises.readFile(metaPath, 'utf8')) as ChunkSessionMeta;
        if (meta.createdByUid !== user.uid) {
          return res.status(403).json({ error: 'Forbidden upload session access.' });
        }

        if (chunkIndex < meta.nextChunkIndex) {
          return res.json({
            receivedBytes: meta.receivedBytes,
            nextChunkIndex: meta.nextChunkIndex,
          });
        }
        if (chunkIndex > meta.nextChunkIndex) {
          return res.status(409).json({
            error: `Expected chunk ${meta.nextChunkIndex}, received ${chunkIndex}.`,
          });
        }

        const nextTotal = meta.receivedBytes + file.size;
        if (nextTotal > meta.totalSizeBytes || nextTotal > MAX_UPLOAD_BYTES) {
          return res.status(413).json({
            error: `Uploaded bytes exceed declared file size or ${MAX_UPLOAD_MB} MB limit.`,
          });
        }

        await appendFileStream(file.path, partPath);
        meta.receivedBytes = nextTotal;
        meta.nextChunkIndex += 1;
        await fs.promises.writeFile(metaPath, JSON.stringify(meta), { mode: 0o600 });

        return res.json({
          receivedBytes: meta.receivedBytes,
          nextChunkIndex: meta.nextChunkIndex,
        });
      } catch {
        return res.status(500).json({ error: 'Failed to process upload chunk.' });
      } finally {
        await removeFileQuietly(tempChunkPath);
      }
    });
  });

  app.post('/api/documents/upload/complete', uploadLimiter, async (req, res) => {
    let metaPath: string | undefined;
    let partPath: string | undefined;
    try {
      const user = requireSession(req, res);
      if (!user) return;

      const uploadId = String(req.body?.uploadId ?? '').trim();
      if (!UUID_REGEX.test(uploadId)) {
        return res.status(400).json({ error: 'Invalid upload session ID.' });
      }

      metaPath = path.join(TMP_UPLOAD_DIR, `${uploadId}.meta.json`);
      partPath = path.join(TMP_UPLOAD_DIR, `${uploadId}.part`);
      if (!fs.existsSync(metaPath) || !fs.existsSync(partPath)) {
        return res.status(404).json({ error: 'Upload session not found or expired.' });
      }

      const meta = JSON.parse(await fs.promises.readFile(metaPath, 'utf8')) as ChunkSessionMeta;
      if (meta.createdByUid !== user.uid) {
        return res.status(403).json({ error: 'Forbidden upload session access.' });
      }

      const stat = await fs.promises.stat(partPath);
      if (stat.size !== meta.totalSizeBytes || stat.size <= 0 || stat.size > MAX_UPLOAD_BYTES) {
        await removeFileQuietly(partPath);
        await removeFileQuietly(metaPath);
        return res.status(400).json({
          error: 'Uploaded file size is incomplete or does not match declared size.',
        });
      }

      const magicResult = await inspectMagicBytesFromFile(partPath, meta.claimedMime);
      if (!magicResult.valid || !magicResult.detectedMime || !magicResult.extension) {
        await removeFileQuietly(partPath);
        await removeFileQuietly(metaPath);
        return res.status(400).json({ error: magicResult.error || 'Invalid file type.' });
      }

      const generatedObjectName = `${crypto.randomUUID()}.${magicResult.extension}`;
      const storagePath = `employees/${meta.clientEmployeeUid}/clients/${meta.clientId}/${meta.category}/${generatedObjectName}`;
      const destination = resolvePrivateStoragePath(PRIVATE_STORAGE_DIR, storagePath);

      await moveFileSafe(partPath, destination);
      await removeFileQuietly(metaPath);

      return res.status(201).json({
        storagePath,
        displayName: meta.displayName,
        contentType: magicResult.detectedMime,
        sizeBytes: stat.size,
      });
    } catch {
      await removeFileQuietly(partPath);
      await removeFileQuietly(metaPath);
      return res.status(500).json({ error: 'Unable to finalize uploaded document.' });
    }
  });

  app.post('/api/documents/upload', uploadLimiter, (req, res) => {
    directUpload.single('file')(req, res, async (uploadErr) => {
      const tempFilePath = req.file?.path;
      try {
        if (uploadErr) {
          if (uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE') {
            return res.status(413).json({
              error: `File exceeds the maximum allowed size of ${MAX_UPLOAD_MB} MB.`,
            });
          }
          return res.status(400).json({ error: 'Invalid upload payload.' });
        }

        const user = requireSession(req, res);
        if (!user) return;

        const clientId = String(req.body?.clientId ?? '').trim();
        const category = String(req.body?.category ?? '').trim();

        if (!isValidFirestoreId(clientId) || !isAllowedCategory(category)) {
          return res.status(400).json({ error: 'Invalid client ID or document category.' });
        }

        const file = req.file;
        if (!file) {
          return res.status(400).json({ error: 'No file uploaded.' });
        }

        const clientDoc = dbStore.getAuthorizedClient(user, clientId);
        if (!clientDoc || typeof clientDoc.employeeUid !== 'string') {
          return res.status(404).json({ error: 'Client record not found.' });
        }

        const clientEmployeeUid = clientDoc.employeeUid;
        if (!isValidFirestoreId(clientEmployeeUid)) {
          return res.status(400).json({ error: 'Client record owner is invalid.' });
        }

        const magicResult = await inspectMagicBytesFromFile(file.path, file.mimetype);
        if (!magicResult.valid || !magicResult.detectedMime || !magicResult.extension) {
          return res.status(400).json({ error: magicResult.error || 'Invalid file type.' });
        }

        const generatedObjectName = `${crypto.randomUUID()}.${magicResult.extension}`;
        const storagePath = `employees/${clientEmployeeUid}/clients/${clientId}/${category}/${generatedObjectName}`;
        const destination = resolvePrivateStoragePath(PRIVATE_STORAGE_DIR, storagePath);

        await moveFileSafe(file.path, destination);

        return res.status(201).json({
          storagePath,
          displayName: sanitizeDisplayFilename(file.originalname),
          contentType: magicResult.detectedMime,
          sizeBytes: file.size,
        });
      } catch (err) {
        return handleDomainError(res, err, 'Unable to upload document.');
      } finally {
        await removeFileQuietly(tempFilePath);
      }
    });
  });

  app.get('/api/documents/download', (req, res) => {
    const user = requireSession(req, res);
    if (!user) return;
    try {
      const clientId = String(req.query.clientId ?? '').trim();
      const documentId = String(req.query.documentId ?? '').trim();
      const disposition = req.query.disposition === 'attachment' ? 'attachment' : 'inline';

      if (!isValidFirestoreId(clientId) || !isValidFirestoreId(documentId)) {
        return res.status(400).json({ error: 'Invalid document reference.' });
      }

      const docRecord = dbStore.getAuthorizedDocumentRecord(user, clientId, documentId);
      if (!docRecord || typeof docRecord.storagePath !== 'string') {
        return res.status(404).json({ error: 'Document not found.' });
      }

      const resolvedPath = resolvePrivateStoragePath(PRIVATE_STORAGE_DIR, docRecord.storagePath);
      if (!fs.existsSync(resolvedPath)) {
        return res.status(404).json({
          error: 'Document file is unavailable on this server storage volume.',
        });
      }

      const contentType = docRecord.contentType || 'application/octet-stream';
      const displayName = sanitizeDisplayFilename(docRecord.displayName || 'document');

      res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', `${disposition}; filename="${displayName}"`);

      const stream = fs.createReadStream(resolvedPath);
      stream.on('error', () => {
        if (!res.headersSent) {
          res.status(500).json({ error: 'Unable to read document file.' });
        }
      });
      stream.pipe(res);
    } catch (err) {
      return handleDomainError(res, err, 'Access denied for this document.');
    }
  });

  app.post('/api/documents/cleanup-replaced', async (req, res) => {
    const user = requireSession(req, res);
    if (!user) return;
    try {
      const clientId = String(req.body?.clientId ?? '').trim();
      const oldStoragePath = String(req.body?.oldStoragePath ?? '').trim();

      if (!isValidFirestoreId(clientId) || !oldStoragePath) {
        return res.status(400).json({ error: 'Invalid cleanup request.' });
      }

      const clientDoc = dbStore.getAuthorizedClient(user, clientId);
      if (!clientDoc || typeof clientDoc.employeeUid !== 'string') {
        return res.status(403).json({ error: 'Access denied.' });
      }

      if (!oldStoragePath.startsWith(`employees/${clientDoc.employeeUid}/clients/${clientId}/`)) {
        return res.status(403).json({ error: 'Storage path does not belong to this client.' });
      }

      const resolved = resolvePrivateStoragePath(PRIVATE_STORAGE_DIR, oldStoragePath);
      if (fs.existsSync(resolved)) {
        await fs.promises.unlink(resolved);
      }
      return res.json({ cleaned: true });
    } catch {
      return res.status(403).json({ error: 'Unauthorized cleanup request.' });
    }
  });

  // Mount Vite in dev or serve built assets in production / npm start
  const distDir = path.resolve(process.cwd(), 'dist');
  const serveBuiltDist =
    (process.env.NODE_ENV === 'production' || process.env.npm_lifecycle_event === 'start') &&
    fs.existsSync(path.join(distDir, 'index.html'));

  if (!serveBuiltDist) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Work Link International Portal (Node.js Internal SQLite) listening on port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
