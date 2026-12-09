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
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import helmet from 'helmet';
import multer from 'multer';
import {
  inspectMagicBytesFromFile,
  isAllowedCategory,
  isValidFirestoreId,
  resolvePrivateStoragePath,
} from './server/fileSecurity.ts';
import { MAX_DOCUMENT_UPLOAD_MB, sanitizeDisplayFilename } from './src/lib/domain.ts';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

const firebaseConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(
  fs.readFileSync(firebaseConfigPath, 'utf8'),
) as FirebaseAppletConfig;

const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAdminAuth(adminApp);

const FIRESTORE_DATABASE_ID = firebaseConfig.firestoreDatabaseId || '(default)';
const PORT = Number(process.env.PORT) || 3000;
const MAX_UPLOAD_MB = Math.min(
  MAX_DOCUMENT_UPLOAD_MB,
  Math.max(1, Number(process.env.MAX_UPLOAD_MB) || MAX_DOCUMENT_UPLOAD_MB),
);
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
const CHUNK_SIZE_BYTES = 2 * 1024 * 1024;
const MAX_CHUNK_UPLOAD_BYTES = 8 * 1024 * 1024;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PRIVATE_STORAGE_DIR = process.env.DOCUMENT_STORAGE_DIR
  ? path.resolve(process.env.DOCUMENT_STORAGE_DIR)
  : path.resolve(process.cwd(), 'data', 'private_documents');

const TMP_UPLOAD_DIR = path.join(PRIVATE_STORAGE_DIR, '.tmp');

fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true, mode: 0o700 });
fs.mkdirSync(TMP_UPLOAD_DIR, { recursive: true, mode: 0o700 });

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

interface VerifiedCaller {
  uid: string;
  idToken: string;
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

async function verifyFirebaseCaller(req: Request, res: Response): Promise<VerifiedCaller | null> {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  const idToken = match?.[1]?.trim();
  if (!idToken) {
    res.status(401).json({ error: 'Authentication required. Please sign in again.' });
    return null;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    if (!decoded.email_verified) {
      res.status(403).json({ error: 'Verified email address required.' });
      return null;
    }
    return { uid: decoded.uid, idToken };
  } catch {
    res.status(401).json({ error: 'Invalid or expired Firebase session. Please sign in again.' });
    return null;
  }
}

interface FirestoreFieldValue {
  stringValue?: string;
  integerValue?: string;
  booleanValue?: boolean;
  nullValue?: null;
}

function decodeFirestoreFields(
  fields: Record<string, FirestoreFieldValue> | undefined,
): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  if (!fields) return out;
  for (const [key, val] of Object.entries(fields)) {
    if (typeof val.stringValue === 'string') out[key] = val.stringValue;
    else if (typeof val.integerValue === 'string') out[key] = Number(val.integerValue);
    else if (typeof val.booleanValue === 'boolean') out[key] = val.booleanValue;
    else if ('nullValue' in val) out[key] = null;
  }
  return out;
}

/**
 * Queries Firestore REST API with the caller's verified Firebase ID token so firestore.rules
 * enforces role and record ownership server-side without needing Admin SDK IAM permissions.
 */
async function fetchAuthorizedFirestoreDoc(
  idToken: string,
  documentPath: string,
): Promise<{ status: number; data: Record<string, string | number | boolean | null> | null }> {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId,
  )}/databases/${encodeURIComponent(FIRESTORE_DATABASE_ID)}/documents/${documentPath}`;

  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });

  if (resp.status === 404) {
    return { status: 404, data: null };
  }
  if (resp.status === 401 || resp.status === 403) {
    return { status: 403, data: null };
  }
  if (!resp.ok) {
    return { status: resp.status, data: null };
  }

  const json = (await resp.json()) as { fields?: Record<string, FirestoreFieldValue> };
  return { status: 200, data: decodeFirestoreFields(json.fields) };
}

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.path === '/documents/upload/chunk',
  message: { error: 'Too many requests. Please wait a few minutes and try again.' },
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

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      database: 'firebase-firestore',
      projectId: firebaseConfig.projectId,
      maxUploadMb: MAX_UPLOAD_MB,
      maxUploadBytes: MAX_UPLOAD_BYTES,
      chunkSizeBytes: CHUNK_SIZE_BYTES,
      storageMode: 'private-server',
    });
  });

  app.get('/api/config/upload-policy', async (req, res) => {
    const caller = await verifyFirebaseCaller(req, res);
    if (!caller) return;
    res.json({
      maxUploadMb: MAX_UPLOAD_MB,
      maxUploadBytes: MAX_UPLOAD_BYTES,
      chunkSizeBytes: CHUNK_SIZE_BYTES,
      allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
    });
  });

  // ---------------------------------------------------------------------------
  // Private Binary Document Upload / Download Endpoints (200 MB Chunked & Direct)
  // ---------------------------------------------------------------------------

  app.post('/api/documents/upload/init', uploadLimiter, async (req, res) => {
    const caller = await verifyFirebaseCaller(req, res);
    if (!caller) return;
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

      const clientRes = await fetchAuthorizedFirestoreDoc(caller.idToken, `clients/${clientId}`);
      if (clientRes.status === 403) {
        return res.status(403).json({ error: 'Access denied for this client record.' });
      }
      if (!clientRes.data || typeof clientRes.data.employeeUid !== 'string') {
        return res.status(404).json({ error: 'Client record not found.' });
      }
      if (!isValidFirestoreId(clientRes.data.employeeUid)) {
        return res.status(400).json({ error: 'Client record owner is invalid.' });
      }

      const uploadId = crypto.randomUUID();
      const metaPath = path.join(TMP_UPLOAD_DIR, `${uploadId}.meta.json`);
      const partPath = path.join(TMP_UPLOAD_DIR, `${uploadId}.part`);

      const session: ChunkSessionMeta = {
        uploadId,
        clientId,
        clientEmployeeUid: clientRes.data.employeeUid,
        category,
        displayName: fileName,
        claimedMime,
        totalSizeBytes,
        receivedBytes: 0,
        nextChunkIndex: 0,
        createdByUid: caller.uid,
        createdAtMs: Date.now(),
      };

      await fs.promises.writeFile(partPath, Buffer.alloc(0), { mode: 0o600 });
      await fs.promises.writeFile(metaPath, JSON.stringify(session), { mode: 0o600 });

      return res.status(201).json({
        uploadId,
        chunkSizeBytes: CHUNK_SIZE_BYTES,
        maxUploadBytes: MAX_UPLOAD_BYTES,
      });
    } catch {
      return res.status(500).json({ error: 'Unable to initialize file upload.' });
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

        const caller = await verifyFirebaseCaller(req, res);
        if (!caller) return;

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
        if (meta.createdByUid !== caller.uid) {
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
      const caller = await verifyFirebaseCaller(req, res);
      if (!caller) return;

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
      if (meta.createdByUid !== caller.uid) {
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

        const caller = await verifyFirebaseCaller(req, res);
        if (!caller) return;

        const clientId = String(req.body?.clientId ?? '').trim();
        const category = String(req.body?.category ?? '').trim();

        if (!isValidFirestoreId(clientId) || !isAllowedCategory(category)) {
          return res.status(400).json({ error: 'Invalid client ID or document category.' });
        }

        const file = req.file;
        if (!file) {
          return res.status(400).json({ error: 'No file uploaded.' });
        }

        const clientRes = await fetchAuthorizedFirestoreDoc(caller.idToken, `clients/${clientId}`);
        if (clientRes.status === 403) {
          return res.status(403).json({ error: 'Access denied for this client record.' });
        }
        if (!clientRes.data || typeof clientRes.data.employeeUid !== 'string') {
          return res.status(404).json({ error: 'Client record not found.' });
        }

        const clientEmployeeUid = clientRes.data.employeeUid;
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
      } catch {
        return res.status(500).json({ error: 'Unable to upload document.' });
      } finally {
        await removeFileQuietly(tempFilePath);
      }
    });
  });

  app.get('/api/documents/download', async (req, res) => {
    const caller = await verifyFirebaseCaller(req, res);
    if (!caller) return;
    try {
      const clientId = String(req.query.clientId ?? '').trim();
      const documentId = String(req.query.documentId ?? '').trim();
      const disposition = req.query.disposition === 'attachment' ? 'attachment' : 'inline';

      if (!isValidFirestoreId(clientId) || !isValidFirestoreId(documentId)) {
        return res.status(400).json({ error: 'Invalid document reference.' });
      }

      const docRes = await fetchAuthorizedFirestoreDoc(
        caller.idToken,
        `clients/${clientId}/documents/${documentId}`,
      );
      if (docRes.status === 403) {
        return res.status(403).json({ error: 'Access denied for this document.' });
      }
      if (!docRes.data || typeof docRes.data.storagePath !== 'string') {
        return res.status(404).json({ error: 'Document not found.' });
      }

      const resolvedPath = resolvePrivateStoragePath(PRIVATE_STORAGE_DIR, docRes.data.storagePath);
      if (!fs.existsSync(resolvedPath)) {
        return res.status(404).json({
          error: 'Document file is unavailable on this server storage volume.',
        });
      }

      const contentType =
        typeof docRes.data.contentType === 'string'
          ? docRes.data.contentType
          : 'application/octet-stream';
      const displayName = sanitizeDisplayFilename(
        typeof docRes.data.displayName === 'string' ? docRes.data.displayName : 'document',
      );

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
    } catch {
      return res.status(403).json({ error: 'Access denied for this document.' });
    }
  });

  app.post('/api/documents/cleanup-replaced', async (req, res) => {
    const caller = await verifyFirebaseCaller(req, res);
    if (!caller) return;
    try {
      const clientId = String(req.body?.clientId ?? '').trim();
      const oldStoragePath = String(req.body?.oldStoragePath ?? '').trim();

      if (!isValidFirestoreId(clientId) || !oldStoragePath) {
        return res.status(400).json({ error: 'Invalid cleanup request.' });
      }

      const clientRes = await fetchAuthorizedFirestoreDoc(caller.idToken, `clients/${clientId}`);
      if (clientRes.status === 403 || !clientRes.data || typeof clientRes.data.employeeUid !== 'string') {
        return res.status(403).json({ error: 'Access denied.' });
      }

      if (!oldStoragePath.startsWith(`employees/${clientRes.data.employeeUid}/clients/${clientId}/`)) {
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

  // Mount Vite in dev or serve built assets in production / npm start / npm preview
  const distDir = path.resolve(process.cwd(), 'dist');
  const serveBuiltDist =
    (process.env.NODE_ENV === 'production' ||
      process.env.npm_lifecycle_event === 'start' ||
      process.env.npm_lifecycle_event === 'preview') &&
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
    console.log(
      `Work Link International Portal (Firebase Auth + Firestore + Private Document Server) listening on port ${PORT}`,
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
