import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  inspectMagicBytesFromFile,
  isAllowedCategory,
  isValidFirestoreId,
  normalizeClaimedMime,
  resolvePrivateStoragePath,
  validateFileMagicBytes,
} from '../server/fileSecurity';

describe('Server-Side File Magic-Byte & Path Security', () => {
  it('accepts genuine JPEG, PNG, WebP, and PDF buffers', () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    expect(validateFileMagicBytes(jpeg, 'image/jpeg')).toEqual({
      valid: true,
      detectedMime: 'image/jpeg',
      extension: 'jpg',
    });

    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    expect(validateFileMagicBytes(png, 'image/png')).toEqual({
      valid: true,
      detectedMime: 'image/png',
      extension: 'png',
    });

    const webp = Buffer.from('RIFF\x00\x00\x00\x00WEBP', 'binary');
    expect(validateFileMagicBytes(webp, 'image/webp')).toEqual({
      valid: true,
      detectedMime: 'image/webp',
      extension: 'webp',
    });

    const pdf = Buffer.from('%PDF-1.7\n...', 'utf8');
    expect(validateFileMagicBytes(pdf, 'application/pdf')).toEqual({
      valid: true,
      detectedMime: 'application/pdf',
      extension: 'pdf',
    });
  });

  it('accepts mobile MIME aliases and empty claimed MIME when magic bytes match', () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x10]);
    expect(validateFileMagicBytes(jpeg, '').valid).toBe(true);
    expect(validateFileMagicBytes(jpeg, 'image/jpg').valid).toBe(true);
    expect(validateFileMagicBytes(jpeg, 'image/pjpeg').valid).toBe(true);
    expect(validateFileMagicBytes(jpeg, 'application/octet-stream').valid).toBe(true);
    expect(normalizeClaimedMime('IMAGE/JPG; charset=utf-8')).toBe('image/jpeg');

    const pdf = Buffer.from('%PDF-1.5\n...', 'utf8');
    expect(validateFileMagicBytes(pdf, 'application/x-pdf').valid).toBe(true);
    expect(validateFileMagicBytes(pdf, '').valid).toBe(true);
  });

  it('inspects magic bytes directly from a file on disk without loading full file into RAM', async () => {
    const tmpFile = path.join(os.tmpdir(), `worklink-magic-test-${Date.now()}.bin`);
    await fs.promises.writeFile(tmpFile, Buffer.from('%PDF-1.7\n%test-content'));
    try {
      const result = await inspectMagicBytesFromFile(tmpFile, '');
      expect(result).toEqual({
        valid: true,
        detectedMime: 'application/pdf',
        extension: 'pdf',
      });
    } finally {
      await fs.promises.unlink(tmpFile).catch(() => undefined);
    }
  });

  it('rejects executable/HTML payloads masquerading as images or PDFs', () => {
    const scriptPayload = Buffer.from('<script>alert(1)</script>', 'utf8');
    expect(validateFileMagicBytes(scriptPayload, 'image/jpeg').valid).toBe(false);

    const exePayload = Buffer.from([0x4d, 0x5a, 0x90, 0x00]); // MZ header
    expect(validateFileMagicBytes(exePayload, 'application/pdf').valid).toBe(false);
  });

  it('rejects MIME spoofing mismatches', () => {
    const pdf = Buffer.from('%PDF-1.7\n...', 'utf8');
    expect(validateFileMagicBytes(pdf, 'image/png').valid).toBe(false);
  });

  it('prevents path traversal and confines files inside private storage root', () => {
    const baseDir = '/tmp/worklink_private_storage';
    const safe = resolvePrivateStoragePath(
      baseDir,
      'employees/emp123/clients/cli456/passport/abc-123.pdf',
    );
    expect(safe.startsWith(path.resolve(baseDir) + path.sep)).toBe(true);

    expect(() =>
      resolvePrivateStoragePath(baseDir, 'employees/emp123/clients/cli456/passport/../../etc/passwd'),
    ).toThrow();
    expect(() => resolvePrivateStoragePath(baseDir, '../secret.pdf')).toThrow();
    expect(isAllowedCategory('passport')).toBe(true);
    expect(isAllowedCategory('admin_secret')).toBe(false);
    expect(isValidFirestoreId('cli_12345')).toBe(true);
    expect(isValidFirestoreId('cli/../../bad')).toBe(false);
  });
});
