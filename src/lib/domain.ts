export type UserRole = 'admin' | 'employee';

export type DocumentCategory =
  | 'passport'
  | 'citizenship_front'
  | 'citizenship_back'
  | 'passport_size'
  | 'other';

export type DocumentReviewStatus = 'pending' | 'verified' | 'needs_reupload';
export type PaymentMethod = 'cash' | 'bank_transfer' | 'other';
export type PaymentStatus = 'unpaid' | 'partially_paid' | 'fully_paid';
export type DocumentCompleteness = 'incomplete' | 'complete';

export const BOOTSTRAP_ADMIN_EMAIL = 'worklinkinternational41@gmail.com';

export const MAX_DOCUMENT_UPLOAD_MB = 200;
export const MAX_DOCUMENT_UPLOAD_BYTES = MAX_DOCUMENT_UPLOAD_MB * 1024 * 1024; // 200 MB

export const ALLOWED_DOCUMENT_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;

export type AllowedDocumentMimeType = (typeof ALLOWED_DOCUMENT_MIME_TYPES)[number];

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 1 : 2)} MB`;
  }
  return `${Math.max(0.1, bytes / 1024).toFixed(1)} KB`;
}

export const REQUIRED_DOCUMENT_CATEGORIES: readonly DocumentCategory[] = [
  'passport',
  'citizenship_front',
  'citizenship_back',
  'passport_size',
] as const;

export interface DocumentSlotMeta {
  category: DocumentCategory;
  label: string;
  description: string;
  required: boolean;
  multiple: boolean;
}

export const DOCUMENT_SLOTS: readonly DocumentSlotMeta[] = [
  {
    category: 'passport',
    label: 'Passport Photo / Information Page',
    description: 'Clear scan or photo of the passport bio-data page.',
    required: true,
    multiple: false,
  },
  {
    category: 'citizenship_front',
    label: 'Citizenship Front',
    description: 'Front side of the national citizenship certificate.',
    required: true,
    multiple: false,
  },
  {
    category: 'citizenship_back',
    label: 'Citizenship Back',
    description: 'Back side of the national citizenship certificate.',
    required: true,
    multiple: false,
  },
  {
    category: 'passport_size',
    label: 'Passport-Size Photograph',
    description: 'Recent studio passport-size candidate photograph.',
    required: true,
    multiple: false,
  },
  {
    category: 'other',
    label: 'Other Documents',
    description: 'Optional PPC, medical, police clearance, or supporting papers (multiple allowed).',
    required: false,
    multiple: true,
  },
] as const;

/**
 * Parses an NPR decimal string (up to 2 decimal places) into exact integer paisa.
 * Uses string splitting rather than floating-point multiplication to avoid precision drift.
 */
export function parseNprToPaisa(raw: string | number): number | null {
  const str = typeof raw === 'number' ? String(raw) : raw;
  const cleaned = str.replace(/,/g, '').trim();
  if (!cleaned || !/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    return null;
  }
  const [wholePart, fracPart = ''] = cleaned.split('.');
  const whole = Number(wholePart);
  const frac = Number(fracPart.padEnd(2, '0'));
  if (!Number.isSafeInteger(whole) || !Number.isSafeInteger(frac)) {
    return null;
  }
  const paisa = whole * 100 + frac;
  if (!Number.isSafeInteger(paisa) || paisa < 0 || paisa > 100_000_000_000) {
    return null;
  }
  return paisa;
}

/**
 * Formats integer paisa as NPR currency without floating-point arithmetic.
 */
export function formatPaisaToNpr(paisa: number, includePrefix = true): string {
  const safe = Number.isFinite(paisa) ? Math.trunc(paisa) : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  const rupees = Math.trunc(abs / 100);
  const remPaisa = abs % 100;
  const formattedRupees = formatIndianNepaliGrouping(rupees);
  const formattedPaisa = String(remPaisa).padStart(2, '0');
  const prefix = includePrefix ? 'NPR ' : '';
  return `${sign}${prefix}${formattedRupees}.${formattedPaisa}`;
}

function formatIndianNepaliGrouping(num: number): string {
  const s = String(num);
  if (s.length <= 3) return s;
  const lastThree = s.slice(-3);
  const rest = s.slice(0, -3);
  const groupedRest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${groupedRest},${lastThree}`;
}

export function paisaToDecimalInput(paisa: number): string {
  const safe = Math.max(0, Math.trunc(paisa));
  const rupees = Math.trunc(safe / 100);
  const rem = safe % 100;
  return rem === 0 ? String(rupees) : `${rupees}.${String(rem).padStart(2, '0')}`;
}

export interface ClientBalanceSummary {
  totalCollectionPaisa: number;
  confirmedPaidPaisa: number;
  approvedAdjustmentPaisa: number;
  netPaidPaisa: number;
  pendingPaisa: number;
  overpaidPaisa: number;
  paymentStatus: PaymentStatus;
}

export function calculateClientBalances(
  totalCollectionPaisa: number,
  confirmedPaidPaisa: number,
  approvedAdjustmentPaisa: number,
): ClientBalanceSummary {
  const total = Math.max(0, Math.trunc(totalCollectionPaisa));
  const confirmed = Math.max(0, Math.trunc(confirmedPaidPaisa));
  const adjustment = Math.trunc(approvedAdjustmentPaisa);
  const netPaid = confirmed - adjustment;
  const pending = Math.max(0, total - netPaid);
  const overpaid = Math.max(0, netPaid - total);

  let paymentStatus: PaymentStatus = 'unpaid';
  if (netPaid <= 0) {
    paymentStatus = 'unpaid';
  } else if (netPaid >= total) {
    paymentStatus = 'fully_paid';
  } else {
    paymentStatus = 'partially_paid';
  }

  return {
    totalCollectionPaisa: total,
    confirmedPaidPaisa: confirmed,
    approvedAdjustmentPaisa: adjustment,
    netPaidPaisa: netPaid,
    pendingPaisa: pending,
    overpaidPaisa: overpaid,
    paymentStatus,
  };
}

export function maskPassportNumber(passportNumber: string): string {
  const normalized = passportNumber.trim();
  if (normalized.length <= 4) {
    return '••••';
  }
  const head = normalized.slice(0, 2);
  const tail = normalized.slice(-2);
  return `${head}${'•'.repeat(Math.max(3, normalized.length - 4))}${tail}`;
}

export function normalizePassportNumber(raw: string): string {
  return raw.replace(/\s+/g, '').toUpperCase();
}

export function isValidPassportNumber(raw: string): boolean {
  const norm = normalizePassportNumber(raw);
  return /^[A-Z0-9\-]{4,24}$/.test(norm);
}

export function isValidPhoneNumber(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^[+0-9\-\s()]{7,24}$/.test(trimmed)) return false;
  const digitCount = trimmed.replace(/\D/g, '').length;
  return digitCount >= 7 && digitCount <= 15;
}

export function isValidOptionalEmail(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  return trimmed.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

export function isValidRequiredEmail(raw: string): boolean {
  const trimmed = raw.trim().toLowerCase();
  return trimmed.length >= 5 && trimmed.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

export function normalizeEmployeeId(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '-');
}

export function isValidEmployeeId(raw: string): boolean {
  return /^[A-Z0-9_\-]{2,32}$/.test(normalizeEmployeeId(raw));
}

export function isValidDateYmd(raw: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const [y, m, d] = raw.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function sanitizeDisplayFilename(raw: string): string {
  const base = raw.split(/[/\\]/).pop() ?? 'document';
  const cleaned = base
    .replace(/[\x00-\x1f\x7f"<>|:*?]/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 180);
  return cleaned || 'document';
}

export function formatIsoDate(value: string | Date | { seconds: number } | null | undefined): string {
  if (!value) return '—';
  if (typeof value === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? value : d.toISOString().slice(0, 10);
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '—' : value.toISOString().slice(0, 10);
  }
  if (typeof value === 'object' && typeof value.seconds === 'number') {
    return new Date(value.seconds * 1000).toISOString().slice(0, 10);
  }
  return '—';
}

export function formatDateTime(value: string | Date | { seconds: number } | null | undefined): string {
  if (!value) return '—';
  let d: Date;
  if (typeof value === 'string') {
    d = new Date(value);
  } else if (value instanceof Date) {
    d = value;
  } else if (typeof value === 'object' && typeof value.seconds === 'number') {
    d = new Date(value.seconds * 1000);
  } else {
    return '—';
  }
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function countUploadedRequiredCategories(categories: Iterable<DocumentCategory>): number {
  const set = new Set(categories);
  return REQUIRED_DOCUMENT_CATEGORIES.filter((req) => set.has(req)).length;
}
