import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import multer from 'multer';
import {
  isAllowedCategory,
  isValidFirestoreId,
  resolvePrivateStoragePath,
  validateFileMagicBytes,
} from './server/fileSecurity.ts';
import { fetchAuthorizedFirestoreDoc, verifyBearerToken } from './server/firestoreRest.ts';
import { sanitizeDisplayFilename } from './src/lib/domain.ts';

const PORT = Number(process.env.PORT) || 3000;
const MAX_UPLOAD_MB = Math.min(50, Math.max(1, Number(process.env.MAX_UPLOAD_MB) || 10));
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;

const PRIVATE_STORAGE_DIR = process.env.DOCUMENT_STORAGE_DIR
  ? path.resolve(process.env.DOCUMENT_STORAGE_DIR)
  : path.resolve(process.cwd(), 'data', 'private_documents');

fs.mkdirSync(PRIVATE_STORAGE_DIR, { recursive: true, mode: 0o700 });

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
  },
});

const authAndApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 240,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please wait a few minutes and try again.' },
});

const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Upload rate limit reached. Please wait a few minutes before uploading more files.' },
});

async function startServer() {
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Security headers compatible with AI Studio iframe embedding and Firebase Auth Google popups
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
  app.use('/api', authAndApiLimiter);

  // Health & policy endpoint
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      maxUploadMb: MAX_UPLOAD_MB,
      maxUploadBytes: MAX_UPLOAD_BYTES,
      storageMode: 'private-server',
    });
  });

  app.get('/api/config/upload-policy', async (req, res) => {
    try {
      await verifyBearerToken(req.headers.authorization);
      res.json({
        maxUploadMb: MAX_UPLOAD_MB,
        maxUploadBytes: MAX_UPLOAD_BYTES,
        allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
      });
    } catch {
      res.status(401).json({ error: 'Authentication required.' });
    }
  });

  /**
   * Private server-side document upload endpoint.
   * 1. Verifies Firebase ID token cryptographically.
   * 2. Verifies client ownership / active employee / admin access via Firestore Rules (forwarding caller token).
   * 3. Validates actual file magic bytes & max size (never trusting extension or browser MIME alone).
   * 4. Writes file into private storage outside public/dist with generated cryptographic object ID.
   */
  app.post('/api/documents/upload', uploadLimiter, (req, res) => {
    upload.single('file')(req, res, async (uploadErr) => {
      if (uploadErr) {
        if (uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({
            error: `File exceeds the maximum allowed size of ${MAX_UPLOAD_MB} MB.`,
          });
        }
        return res.status(400).json({ error: 'Invalid upload payload.' });
      }

      try {
        const { rawToken } = await verifyBearerToken(req.headers.authorization);
        const clientId = String(req.body?.clientId ?? '').trim();
        const category = String(req.body?.category ?? '').trim();

        if (!isValidFirestoreId(clientId) || !isAllowedCategory(category)) {
          return res.status(400).json({ error: 'Invalid client ID or document category.' });
        }

        const file = req.file;
        if (!file) {
          return res.status(400).json({ error: 'No file uploaded.' });
        }

        // Enforce Firestore record ownership & active account status
        const clientDoc = await fetchAuthorizedFirestoreDoc(`clients/${clientId}`, rawToken);
        if (!clientDoc || typeof clientDoc.employeeUid !== 'string') {
          return res.status(404).json({ error: 'Client record not found.' });
        }

        const clientEmployeeUid = clientDoc.employeeUid;
        if (!isValidFirestoreId(clientEmployeeUid)) {
          return res.status(400).json({ error: 'Client record owner is invalid.' });
        }

        // Validate real binary content (magic bytes)
        const magicResult = validateFileMagicBytes(file.buffer, file.mimetype);
        if (!magicResult.valid || !magicResult.detectedMime || !magicResult.extension) {
          return res.status(400).json({ error: magicResult.error || 'Invalid file type.' });
        }

        const generatedObjectName = `${crypto.randomUUID()}.${magicResult.extension}`;
        const storagePath = `employees/${clientEmployeeUid}/clients/${clientId}/${category}/${generatedObjectName}`;
        const destination = resolvePrivateStoragePath(PRIVATE_STORAGE_DIR, storagePath);

        await fs.promises.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
        await fs.promises.writeFile(destination, file.buffer, { mode: 0o600 });

        return res.status(201).json({
          storagePath,
          displayName: sanitizeDisplayFilename(file.originalname),
          contentType: magicResult.detectedMime,
          sizeBytes: file.size,
        });
      } catch (err) {
        const status = (err as { statusCode?: number })?.statusCode === 403 ? 403 : 401;
        if (status === 403) {
          return res.status(403).json({ error: 'You do not have permission to upload documents for this client.' });
        }
        return res.status(401).json({ error: 'Authentication failed or expired. Please sign in again.' });
      }
    });
  });

  /**
   * Authorized private document preview & download endpoint.
   * Never exposes public URLs; enforces ownership via Firestore Rules + token verification on every download.
   */
  app.get('/api/documents/download', async (req, res) => {
    try {
      const { rawToken } = await verifyBearerToken(req.headers.authorization);
      const clientId = String(req.query.clientId ?? '').trim();
      const documentId = String(req.query.documentId ?? '').trim();
      const disposition = req.query.disposition === 'attachment' ? 'attachment' : 'inline';

      if (!isValidFirestoreId(clientId) || !isValidFirestoreId(documentId)) {
        return res.status(400).json({ error: 'Invalid document reference.' });
      }

      const docRecord = await fetchAuthorizedFirestoreDoc(
        `clients/${clientId}/documents/${documentId}`,
        rawToken,
      );

      if (!docRecord || typeof docRecord.storagePath !== 'string') {
        return res.status(404).json({ error: 'Document not found.' });
      }

      const resolvedPath = resolvePrivateStoragePath(PRIVATE_STORAGE_DIR, docRecord.storagePath);
      if (!fs.existsSync(resolvedPath)) {
        return res.status(404).json({
          error: 'Document file is unavailable on this server storage volume.',
        });
      }

      const contentType =
        typeof docRecord.contentType === 'string' ? docRecord.contentType : 'application/octet-stream';
      const displayName = sanitizeDisplayFilename(
        typeof docRecord.displayName === 'string' ? docRecord.displayName : 'document',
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
    } catch (err) {
      const status = (err as { statusCode?: number })?.statusCode === 403 ? 403 : 401;
      return res.status(status).json({
        error: status === 403 ? 'Access denied for this document.' : 'Authentication required.',
      });
    }
  });

  // Cleanup old private file after replacement (authorized owner or admin)
  app.post('/api/documents/cleanup-replaced', async (req, res) => {
    try {
      const { rawToken } = await verifyBearerToken(req.headers.authorization);
      const clientId = String(req.body?.clientId ?? '').trim();
      const oldStoragePath = String(req.body?.oldStoragePath ?? '').trim();

      if (!isValidFirestoreId(clientId) || !oldStoragePath) {
        return res.status(400).json({ error: 'Invalid cleanup request.' });
      }

      const clientDoc = await fetchAuthorizedFirestoreDoc(`clients/${clientId}`, rawToken);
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

  // Mount Vite in dev or serve built assets in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Work Link International Portal listening on port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
