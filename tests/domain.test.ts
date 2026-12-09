import { describe, expect, it } from 'vitest';
import {
  calculateClientBalances,
  formatPaisaToNpr,
  isValidEmployeeId,
  isValidOptionalEmail,
  isValidPassportNumber,
  isValidPhoneNumber,
  maskPassportNumber,
  parseNprToPaisa,
} from '../src/lib/domain';

describe('Financial Integer Paisa Arithmetic', () => {
  it('parses decimal NPR strings without floating-point drift', () => {
    expect(parseNprToPaisa('0.1')).toBe(10);
    expect(parseNprToPaisa('0.2')).toBe(20);
    expect(parseNprToPaisa('150,000.75')).toBe(15000075);
    expect(parseNprToPaisa('1000')).toBe(100000);
    expect(parseNprToPaisa('-50')).toBeNull();
    expect(parseNprToPaisa('10.123')).toBeNull();
    expect(parseNprToPaisa('abc')).toBeNull();
  });

  it('formats integer paisa accurately in NPR', () => {
    expect(formatPaisaToNpr(15000075)).toBe('NPR 1,50,000.75');
    expect(formatPaisaToNpr(50000)).toBe('NPR 500.00');
    expect(formatPaisaToNpr(0)).toBe('NPR 0.00');
  });

  it('derives unpaid, partially_paid, and fully_paid statuses with refunds/adjustments', () => {
    const unpaid = calculateClientBalances(1000000, 0, 0);
    expect(unpaid.pendingPaisa).toBe(1000000);
    expect(unpaid.paymentStatus).toBe('unpaid');

    const partial = calculateClientBalances(1000000, 450000, 0);
    expect(partial.netPaidPaisa).toBe(450000);
    expect(partial.pendingPaisa).toBe(550000);
    expect(partial.paymentStatus).toBe('partially_paid');

    const full = calculateClientBalances(1000000, 1000000, 0);
    expect(full.pendingPaisa).toBe(0);
    expect(full.paymentStatus).toBe('fully_paid');

    // Refund of NPR 2,000 (200,000 paisa) reverts fully_paid back to partially_paid
    const afterRefund = calculateClientBalances(1000000, 1000000, 200000);
    expect(afterRefund.netPaidPaisa).toBe(800000);
    expect(afterRefund.pendingPaisa).toBe(200000);
    expect(afterRefund.paymentStatus).toBe('partially_paid');
  });
});

describe('Identity Masking and Input Validation', () => {
  it('masks passport numbers cleanly in list views', () => {
    expect(maskPassportNumber('PA1234567')).toBe('PA•••••67');
    expect(maskPassportNumber('1234')).toBe('••••');
  });

  it('validates passport numbers, phone numbers, emails, and employee IDs', () => {
    expect(isValidPassportNumber('pa 1234567')).toBe(true);
    expect(isValidPassportNumber('ab')).toBe(false);
    expect(isValidPhoneNumber('+977 9801234567')).toBe(true);
    expect(isValidPhoneNumber('123')).toBe(false);
    expect(isValidOptionalEmail('')).toBe(true);
    expect(isValidOptionalEmail('client@example.com')).toBe(true);
    expect(isValidOptionalEmail('bad-email')).toBe(false);
    expect(isValidEmployeeId('emp001')).toBe(true);
    expect(isValidEmployeeId('X')).toBe(false);
  });
});
