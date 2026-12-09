import { describe, expect, it } from 'vitest';
import { getDocumentSlotLabel, sortDocumentsForBundle } from '../src/lib/pdfBundleExport';
import type { ClientDocumentRecord } from '../src/lib/firestoreApi';

function makeDoc(id: string, category: ClientDocumentRecord['category'], displayName: string): ClientDocumentRecord {
  return {
    id,
    clientId: 'cli_1',
    employeeUid: 'emp_1',
    category,
    storagePath: `employees/emp_1/clients/cli_1/${category}/file.jpg`,
    displayName,
    contentType: 'image/jpeg',
    sizeBytes: 12000,
    uploadedByUid: 'emp_1',
    uploadedAt: null,
    reviewStatus: 'pending',
    reviewedByUid: null,
    reviewedAt: null,
    reviewNote: null,
  };
}

describe('PDF Bundle Export helpers', () => {
  it('orders client documents in canonical dossier sequence', () => {
    const unordered: ClientDocumentRecord[] = [
      makeDoc('d5', 'other', 'police.pdf'),
      makeDoc('d3', 'citizenship_back', 'citz_back.jpg'),
      makeDoc('d4', 'passport_size', 'photo.jpg'),
      makeDoc('d1', 'passport', 'passport.jpg'),
      makeDoc('d2', 'citizenship_front', 'citz_front.jpg'),
    ];

    const sorted = sortDocumentsForBundle(unordered);
    expect(sorted.map((d) => d.category)).toEqual([
      'passport',
      'citizenship_front',
      'citizenship_back',
      'passport_size',
      'other',
    ]);
  });

  it('resolves human-readable slot labels', () => {
    expect(getDocumentSlotLabel('passport')).toBe('Passport Photo / Information Page');
    expect(getDocumentSlotLabel('citizenship_front')).toBe('Citizenship Front');
    expect(getDocumentSlotLabel('citizenship_back')).toBe('Citizenship Back');
    expect(getDocumentSlotLabel('passport_size')).toBe('Passport-Size Photograph');
  });
});
