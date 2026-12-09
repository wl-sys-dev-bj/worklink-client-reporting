import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import multer from 'multer';
import {
  inspectMagicBytesFromFile,
  isAllowedCategory,
  isValidFirestoreId,
  resolvePrivateStoragePath,
} from './server/fileSecurity.ts';
import { fetchAuthorizedFirestoreDoc, verifyBearerToken } from './server/firestoreRest.ts';
import { MAX_DOCUMENT_UPLOAD_MB, sanitizeDisplayFilename } from './src/lib/domain.ts';

const PORT = Number(process.env.PORT) || 3000;
const MAX_UPLOAD_MB = Math.min(
  MAX_DOCUMENT_UPLOAD_MB,
  Math.max(1, Number(process.env.MAX_UPLOAD_MB) || MAX_DOCUMENT_UPLOAD_MB),
);
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
const CHUNK_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB chunks (safe across mobile, Cloud Run, & proxies)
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

const authAndApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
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

  // Clean stale temporary upload files on startup and periodically
  void cleanupStaleTempFiles();
  setInterval(() => {
    void cleanupStaleTempFiles();
  }, 30 * 60 * 1000).unref();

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
      chunkSizeBytes: CHUNK_SIZE_BYTES,
      storageMode: 'private-server',
    });
  });

  app.get('/api/config/upload-policy', async (req, res) => {
    try {
      await verifyBearerToken(req.headers.authorization);
      res.json({
        maxUploadMb: MAX_UPLOAD_MB,
        maxUploadBytes: MAX_UPLOAD_BYTES,
        chunkSizeBytes: CHUNK_SIZE_BYTES,
        allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'],
      });
    } catch {
      res.status(401).json({ error: 'Authentication required.' });
    }
  });

  /**
   * Initialize a resumable chunked upload (used for files > 2 MB up to 200 MB, including mobile uploads).
   */
  app.post('/api/documents/upload/init', uploadLimiter, async (req, res) => {
    try {
      const { decoded, rawToken } = await verifyBearerToken(req.headers.authorization);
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

      const clientDoc = await fetchAuthorizedFirestoreDoc(`clients/${clientId}`, rawToken);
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
        createdByUid: decoded.uid,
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
      const status = (err as { statusCode?: number })?.statusCode === 403 ? 403 : 401;
      return res.status(status).json({
        error:
          status === 403
            ? 'You do not have permission to upload documents for this client.'
            : 'Authentication failed or expired. Please sign in again.',
      });
    }
  });

  /**
   * Append a sequential chunk to an initialized upload session.
   */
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

        const { decoded } = await verifyBearerToken(req.headers.authorization);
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
        if (meta.createdByUid !== decoded.uid) {
          return res.status(403).json({ error: 'Forbidden upload session access.' });
        }

        // Idempotent retry handling if the mobile network dropped after server already wrote this chunk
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
      } catch (err) {
        const message = err instanceof Error ? err.message : '';
        if (message.includes('Authorization') || message.includes('Bearer') || message.includes('token')) {
          return res.status(401).json({ error: 'Authentication failed or expired. Please sign in again.' });
        }
        return res.status(500).json({ error: 'Failed to process upload chunk.' });
      } finally {
        await removeFileQuietly(tempChunkPath);
      }
    });
  });

  /**
   * Finalize a chunked upload: verify total bytes, validate header magic bytes, move to private storage.
   */
  app.post('/api/documents/upload/complete', uploadLimiter, async (req, res) => {
    let metaPath: string | undefined;
    let partPath: string | undefined;
    try {
      const { decoded } = await verifyBearerToken(req.headers.authorization);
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
      if (meta.createdByUid !== decoded.uid) {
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
    } catch (err) {
      await removeFileQuietly(partPath);
      await removeFileQuietly(metaPath);
      const message = err instanceof Error ? err.message : '';
      if (message.includes('Authorization') || message.includes('Bearer') || message.includes('token')) {
        return res.status(401).json({ error: 'Authentication failed or expired. Please sign in again.' });
      }
      return res.status(500).json({ error: 'Unable to finalize uploaded document.' });
    }
  });

  /**
   * Private server-side single-request document upload endpoint.
   * Streams directly to temp storage (constant memory) and supports up to MAX_UPLOAD_MB (200 MB).
   */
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

        // Validate real binary content (first 64 header bytes) without loading file into RAM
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
        const status = (err as { statusCode?: number })?.statusCode === 403 ? 403 : 401;
        if (status === 403) {
          return res.status(403).json({ error: 'You do not have permission to upload documents for this client.' });
        }
        return res.status(401).json({ error: 'Authentication failed or expired. Please sign in again.' });
      } finally {
        await removeFileQuietly(tempFilePath);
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
