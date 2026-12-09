import path from 'node:path';
import type { AllowedDocumentMimeType, DocumentCategory } from '../src/lib/domain.ts';

export const ALLOWED_CATEGORIES: readonly DocumentCategory[] = [
  'passport',
  'citizenship_front',
  'citizenship_back',
  'passport_size',
  'other',
];

export function isValidFirestoreId(id: string): boolean {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && /^[a-zA-Z0-9_\-]+$/.test(id);
}

export function isAllowedCategory(cat: string): cat is DocumentCategory {
  return (ALLOWED_CATEGORIES as readonly string[]).includes(cat);
}

export interface MagicByteValidationResult {
  valid: boolean;
  detectedMime?: AllowedDocumentMimeType;
  extension?: 'jpg' | 'png' | 'webp' | 'pdf';
  error?: string;
}

/**
 * Inspects raw binary header bytes rather than trusting browser MIME headers or file extensions.
 */
export function validateFileMagicBytes(buffer: Buffer, claimedMime?: string): MagicByteValidationResult {
  if (!buffer || buffer.length === 0) {
    return { valid: false, error: 'Uploaded file is empty.' };
  }

  let detectedMime: AllowedDocumentMimeType | undefined;
  let extension: 'jpg' | 'png' | 'webp' | 'pdf' | undefined;

  // JPEG: FF D8 FF
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    detectedMime = 'image/jpeg';
    extension = 'jpg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  else if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    detectedMime = 'image/png';
    extension = 'png';
  }
  // WebP: RIFF....WEBP
  else if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    detectedMime = 'image/webp';
    extension = 'webp';
  }
  // PDF: %PDF-
  else if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    detectedMime = 'application/pdf';
    extension = 'pdf';
  }

  if (!detectedMime || !extension) {
    return {
      valid: false,
      error: 'Unsupported file content. Only valid JPEG, PNG, WebP images or PDF files are accepted.',
    };
  }

  // Reject deceptive MIME mismatches (e.g. claiming image/jpeg while uploading a PDF)
  if (claimedMime && claimedMime !== 'application/octet-stream' && claimedMime !== detectedMime) {
    return {
      valid: false,
      error: `File content (${detectedMime}) does not match declared file type (${claimedMime}).`,
    };
  }

  return { valid: true, detectedMime, extension };
}

const STORAGE_PATH_REGEX =
  /^employees\/[a-zA-Z0-9_\-]+\/clients\/[a-zA-Z0-9_\-]+\/(passport|citizenship_front|citizenship_back|passport_size|other)\/[a-zA-Z0-9_.\-]+$/;

export function resolvePrivateStoragePath(baseDir: string, storagePath: string): string {
  if (!STORAGE_PATH_REGEX.test(storagePath) || storagePath.includes('..')) {
    throw new Error('Invalid private storage path.');
  }
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, storagePath);
  if (!resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error('Path traversal attempt blocked.');
  }
  return resolved;
}
