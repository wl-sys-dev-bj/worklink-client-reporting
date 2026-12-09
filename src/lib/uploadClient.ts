import { DOCUMENT_STORAGE_BUCKET, supabase } from './supabase';
import {
  MAX_DOCUMENT_UPLOAD_BYTES,
  MAX_DOCUMENT_UPLOAD_MB,
  sanitizeDisplayFilename,
  type AllowedDocumentMimeType,
  type DocumentCategory,
} from './domain';

const CHUNK_THRESHOLD_BYTES = 2 * 1024 * 1024; // 2 MB
const DEFAULT_CHUNK_SIZE_BYTES = 2 * 1024 * 1024;

export type DocumentBackendMode = 'server' | 'supabase-storage';

let cachedBackendMode: DocumentBackendMode | null = null;

/**
 * Detects whether the Express private document backend (/api/health) is running.
 * Static deployments (such as Vercel dist/ builds without server.ts) automatically
 * use private Supabase Storage instead of returning a 404.
 */
export async function detectDocumentBackendMode(): Promise<DocumentBackendMode> {
  if (cachedBackendMode) return cachedBackendMode;
  try {
    const resp = await fetch('/api/health', { cache: 'no-store' });
    const ct = resp.headers.get('content-type') || '';
    if (resp.ok && ct.includes('application/json')) {
      const data = (await resp.json().catch(() => null)) as {
        ok?: boolean;
        storageMode?: string;
      } | null;
      if (data?.ok && data?.storageMode === 'private-server') {
        cachedBackendMode = 'server';
        return 'server';
      }
    }
  } catch {
    // Fall back to Supabase Storage when /api/health is unreachable
  }
  cachedBackendMode = 'supabase-storage';
  return 'supabase-storage';
}

export interface UploadedDocumentMeta {
  storagePath: string;
  displayName: string;
  contentType: AllowedDocumentMimeType;
  sizeBytes: number;
}

export interface PreparedUploadFile {
  file: File;
  detectedMime: AllowedDocumentMimeType;
  extension: 'jpg' | 'png' | 'webp' | 'pdf';
}

function mimeToExtension(mime: AllowedDocumentMimeType): 'jpg' | 'png' | 'webp' | 'pdf' {
  switch (mime) {
    case 'image/jpeg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    case 'application/pdf':
      return 'pdf';
  }
}

async function detectBrowserMagicMime(file: File): Promise<AllowedDocumentMimeType | null> {
  const headerSlice = file.slice(0, 16);
  const buf = new Uint8Array(await headerSlice.arrayBuffer());
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 && // R
    buf[1] === 0x49 && // I
    buf[2] === 0x46 && // F
    buf[3] === 0x46 && // F
    buf[8] === 0x57 && // W
    buf[9] === 0x45 && // E
    buf[10] === 0x42 && // B
    buf[11] === 0x50 // P
  ) {
    return 'image/webp';
  }
  if (
    buf.length >= 5 &&
    buf[0] === 0x25 && // %
    buf[1] === 0x50 && // P
    buf[2] === 0x44 && // D
    buf[3] === 0x46 && // F
    buf[4] === 0x2d // -
  ) {
    return 'application/pdf';
  }
  return null;
}

async function convertBrowserImageToJpeg(file: File): Promise<File> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Browser cannot decode this image format.'));
      el.src = objectUrl;
    });

    const natW = img.naturalWidth || 1;
    const natH = img.naturalHeight || 1;
    const maxDim = 2600;
    const scale = Math.min(1, maxDim / Math.max(natW, natH));
    const width = Math.max(1, Math.round(natW * scale));
    const height = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas context unavailable.');
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.92),
    );
    if (!blob) {
      throw new Error('Unable to encode image as JPEG.');
    }

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'photo';
    return new File([blob], `${baseName}.jpg`, {
      type: 'image/jpeg',
      lastModified: file.lastModified || Date.now(),
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Validates and prepares mobile/desktop files for upload.
 * Inspects actual header bytes so Android/iOS files with empty or alias MIME types work reliably,
 * and converts supported phone image formats (e.g. HEIC on iOS Safari, BMP, GIF) to JPEG automatically.
 */
export async function prepareFileForUpload(file: File): Promise<PreparedUploadFile> {
  if (!file || file.size <= 0) {
    throw new Error(`${file?.name || 'Selected file'} is empty (0 bytes).`);
  }
  if (file.size > MAX_DOCUMENT_UPLOAD_BYTES) {
    throw new Error(
      `${file.name} exceeds the ${MAX_DOCUMENT_UPLOAD_MB} MB maximum file size limit.`,
    );
  }

  const magicMime = await detectBrowserMagicMime(file);
  if (magicMime) {
    const normalizedFile =
      file.type === magicMime
        ? file
        : new File([file], file.name || 'document', {
            type: magicMime,
            lastModified: file.lastModified || Date.now(),
          });
    return {
      file: normalizedFile,
      detectedMime: magicMime,
      extension: mimeToExtension(magicMime),
    };
  }

  const lowerType = (file.type || '').toLowerCase();
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const isConvertibleImage =
    lowerType.startsWith('image/') ||
    ['heic', 'heif', 'bmp', 'gif', 'tif', 'tiff', 'avif'].includes(ext);

  if (isConvertibleImage) {
    try {
      const converted = await convertBrowserImageToJpeg(file);
      if (converted.size > MAX_DOCUMENT_UPLOAD_BYTES) {
        throw new Error(
          `${file.name} exceeds the ${MAX_DOCUMENT_UPLOAD_MB} MB maximum file size limit.`,
        );
      }
      return { file: converted, detectedMime: 'image/jpeg', extension: 'jpg' };
    } catch {
      throw new Error(
        `${file.name}: this phone image format (${ext.toUpperCase() || lowerType || 'image'}) could not be converted here. Please save/select it as JPEG, PNG, WebP, or PDF.`,
      );
    }
  }

  throw new Error(
    `${file.name}: unsupported format. Only JPEG, PNG, WebP images or PDF files are accepted.`,
  );
}

function uploadDirectXhr(params: {
  clientId: string;
  category: DocumentCategory;
  file: File;
  token: string;
  onProgress?: (percent: number) => void;
}): Promise<UploadedDocumentMeta> {
  const formData = new FormData();
  formData.append('clientId', params.clientId);
  formData.append('category', params.category);
  formData.append('file', params.file);

  return new Promise<UploadedDocumentMeta>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/documents/upload');
    xhr.setRequestHeader('Authorization', `Bearer ${params.token}`);

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable) {
        const pct = Math.min(95, Math.max(5, Math.round((evt.loaded / evt.total) * 100)));
        params.onProgress?.(pct);
      }
    };

    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText || '{}') as Partial<UploadedDocumentMeta> & {
          error?: string;
        };
        if (xhr.status >= 200 && xhr.status < 300 && parsed.storagePath) {
          params.onProgress?.(98);
          resolve({
            storagePath: parsed.storagePath,
            displayName: parsed.displayName || params.file.name,
            contentType: (parsed.contentType as AllowedDocumentMimeType) || 'application/pdf',
            sizeBytes: parsed.sizeBytes || params.file.size,
          });
        } else {
          reject(new Error(parsed.error || `Upload failed (${xhr.status}).`));
        }
      } catch {
        if (xhr.status === 404) {
          const err = new Error('API_UPLOAD_404') as Error & { statusCode?: number };
          err.statusCode = 404;
          reject(err);
          return;
        }
        reject(new Error(`Server returned an unexpected response (${xhr.status}).`));
      }
    };

    xhr.onerror = () => reject(new Error('Network error while uploading file. Please try again.'));
    xhr.ontimeout = () => reject(new Error('Upload timed out. Check your connection and try again.'));
    xhr.send(formData);
  });
}

async function uploadChunkWithRetry(params: {
  uploadId: string;
  chunkIndex: number;
  chunkBlob: Blob;
  fileName: string;
  token: string;
}): Promise<void> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const formData = new FormData();
      formData.append('uploadId', params.uploadId);
      formData.append('chunkIndex', String(params.chunkIndex));
      formData.append('chunk', params.chunkBlob, `${params.fileName}.part${params.chunkIndex}`);

      const resp = await fetch('/api/documents/upload/chunk', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.token}`,
        },
        body: formData,
      });

      const body = (await resp.json().catch(() => ({}))) as { error?: string };
      if (resp.ok) {
        return;
      }
      if (resp.status >= 500 && attempt < 2) {
        lastError = new Error(body.error || `Chunk upload error (${resp.status}).`);
        await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
        continue;
      }
      throw new Error(body.error || `Chunk upload failed (${resp.status}).`);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('Network error during chunk upload.');
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
        continue;
      }
    }
  }
  throw lastError || new Error('Chunk upload failed after retries.');
}

async function uploadChunked(params: {
  clientId: string;
  category: DocumentCategory;
  prepared: PreparedUploadFile;
  token: string;
  onProgress?: (percent: number) => void;
}): Promise<UploadedDocumentMeta> {
  const { file, detectedMime } = params.prepared;
  params.onProgress?.(2);

  const initResp = await fetch('/api/documents/upload/init', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.token}`,
    },
    body: JSON.stringify({
      clientId: params.clientId,
      category: params.category,
      fileName: file.name,
      contentType: detectedMime,
      totalSizeBytes: file.size,
    }),
  });

  const initBody = (await initResp.json().catch(() => ({}))) as {
    error?: string;
    uploadId?: string;
    chunkSizeBytes?: number;
  };
  if (initResp.status === 404) {
    const err = new Error('API_UPLOAD_404') as Error & { statusCode?: number };
    err.statusCode = 404;
    throw err;
  }
  if (!initResp.ok || !initBody.uploadId) {
    throw new Error(initBody.error || `Unable to start file upload (${initResp.status}).`);
  }

  const chunkSize = initBody.chunkSizeBytes || DEFAULT_CHUNK_SIZE_BYTES;
  const totalChunks = Math.ceil(file.size / chunkSize);

  for (let i = 0; i < totalChunks; i++) {
    const start = i * chunkSize;
    const end = Math.min(file.size, start + chunkSize);
    const chunkBlob = file.slice(start, end);

    await uploadChunkWithRetry({
      uploadId: initBody.uploadId,
      chunkIndex: i,
      chunkBlob,
      fileName: file.name,
      token: params.token,
    });

    const pct = Math.min(94, Math.max(5, Math.round(((i + 1) / totalChunks) * 90) + 4));
    params.onProgress?.(pct);
  }

  params.onProgress?.(96);

  const completeResp = await fetch('/api/documents/upload/complete', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.token}`,
    },
    body: JSON.stringify({ uploadId: initBody.uploadId }),
  });

  const completeBody = (await completeResp.json().catch(() => ({}))) as Partial<UploadedDocumentMeta> & {
    error?: string;
  };
  if (!completeResp.ok || !completeBody.storagePath) {
    throw new Error(completeBody.error || `Unable to finalize upload (${completeResp.status}).`);
  }

  params.onProgress?.(99);
  return {
    storagePath: completeBody.storagePath,
    displayName: completeBody.displayName || file.name,
    contentType: (completeBody.contentType as AllowedDocumentMimeType) || detectedMime,
    sizeBytes: completeBody.sizeBytes || file.size,
  };
}

async function uploadToSupabaseStorage(params: {
  clientId: string;
  clientEmployeeUid: string;
  category: DocumentCategory;
  prepared: PreparedUploadFile;
  onProgress?: (percent: number) => void;
}): Promise<UploadedDocumentMeta> {
  const { file, detectedMime, extension } = params.prepared;
  const objectName = `${crypto.randomUUID()}.${extension}`;
  const storagePath = `employees/${params.clientEmployeeUid}/clients/${params.clientId}/${params.category}/${objectName}`;

  params.onProgress?.(10);

  const { error } = await supabase.storage
    .from(DOCUMENT_STORAGE_BUCKET)
    .upload(storagePath, file, {
      contentType: detectedMime,
      upsert: false,
      cacheControl: '3600',
    });

  if (error) {
    const msg = (error.message || '').toLowerCase();
    if (msg.includes('bucket') && msg.includes('not found')) {
      throw new Error(
        `Supabase Storage bucket "${DOCUMENT_STORAGE_BUCKET}" has not been created yet. Run supabase/schema.sql in Supabase Dashboard → SQL Editor.`,
      );
    }
    if (msg.includes('row-level security') || msg.includes('policy') || msg.includes('unauthorized')) {
      throw new Error(
        'Supabase Storage policy rejected this upload. Ensure supabase/schema.sql has been executed and you are signed in.',
      );
    }
    throw new Error(error.message || 'Unable to upload document to Supabase Storage.');
  }

  params.onProgress?.(98);
  return {
    storagePath,
    displayName: sanitizeDisplayFilename(file.name),
    contentType: detectedMime,
    sizeBytes: file.size,
  };
}

/**
 * Uploads a document privately. Uses Express chunked/direct storage when the Node server is running,
 * and automatically falls back to private Supabase Storage on static deployments (e.g. Vercel).
 */
export async function uploadPrivateDocumentFile(params: {
  clientId: string;
  clientEmployeeUid: string;
  category: DocumentCategory;
  rawFile: File;
  token: string;
  onProgress?: (percent: number) => void;
}): Promise<UploadedDocumentMeta> {
  const prepared = await prepareFileForUpload(params.rawFile);
  const mode = await detectDocumentBackendMode();

  if (mode === 'supabase-storage') {
    return uploadToSupabaseStorage({
      clientId: params.clientId,
      clientEmployeeUid: params.clientEmployeeUid,
      category: params.category,
      prepared,
      onProgress: params.onProgress,
    });
  }

  try {
    if (prepared.file.size <= CHUNK_THRESHOLD_BYTES) {
      return await uploadDirectXhr({
        clientId: params.clientId,
        category: params.category,
        file: prepared.file,
        token: params.token,
        onProgress: params.onProgress,
      });
    }

    return await uploadChunked({
      clientId: params.clientId,
      category: params.category,
      prepared,
      token: params.token,
      onProgress: params.onProgress,
    });
  } catch (err) {
    if ((err as { statusCode?: number })?.statusCode === 404) {
      cachedBackendMode = 'supabase-storage';
      return uploadToSupabaseStorage({
        clientId: params.clientId,
        clientEmployeeUid: params.clientEmployeeUid,
        category: params.category,
        prepared,
        onProgress: params.onProgress,
      });
    }
    throw err;
  }
}

/**
 * Downloads a private document blob from either the Express server or private Supabase Storage.
 */
export async function downloadPrivateDocumentBlob(params: {
  clientId: string;
  documentId: string;
  storagePath: string;
  displayName: string;
  disposition: 'inline' | 'attachment';
  token: string;
}): Promise<Blob> {
  const mode = await detectDocumentBackendMode();

  if (mode === 'server') {
    const resp = await fetch(
      `/api/documents/download?clientId=${encodeURIComponent(
        params.clientId,
      )}&documentId=${encodeURIComponent(params.documentId)}&disposition=${params.disposition}`,
      {
        headers: { Authorization: `Bearer ${params.token}` },
      },
    );

    if (resp.ok) {
      return resp.blob();
    }

    // If file is missing on server disk (e.g. uploaded from a static deployment), try Supabase Storage
    if (resp.status === 404 && params.storagePath) {
      const { data, error } = await supabase.storage
        .from(DOCUMENT_STORAGE_BUCKET)
        .download(params.storagePath);
      if (!error && data) {
        return data;
      }
    }

    const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `Unable to access "${params.displayName}".`);
  }

  const { data, error } = await supabase.storage
    .from(DOCUMENT_STORAGE_BUCKET)
    .download(params.storagePath);

  if (error || !data) {
    const msg = (error?.message || '').toLowerCase();
    if (msg.includes('not found')) {
      throw new Error('Document file was not found in Supabase Storage.');
    }
    if (msg.includes('row-level security') || msg.includes('unauthorized')) {
      throw new Error('Access denied by Supabase Storage security policy.');
    }
    throw new Error(error?.message || `Unable to download "${params.displayName}".`);
  }

  return data;
}

/**
 * Cleans up an old file after slot replacement on whichever backend stores it.
 */
export async function cleanupReplacedDocumentFile(params: {
  clientId: string;
  oldStoragePath: string;
  token: string;
}): Promise<void> {
  if (!params.oldStoragePath) return;
  const mode = await detectDocumentBackendMode();

  if (mode === 'server') {
    await fetch('/api/documents/cleanup-replaced', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.token}`,
      },
      body: JSON.stringify({
        clientId: params.clientId,
        oldStoragePath: params.oldStoragePath,
      }),
    }).catch(() => undefined);
    return;
  }

  await supabase.storage
    .from(DOCUMENT_STORAGE_BUCKET)
    .remove([params.oldStoragePath])
    .catch(() => undefined);
}
