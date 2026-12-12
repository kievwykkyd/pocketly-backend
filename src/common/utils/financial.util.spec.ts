import {
  formatDateOnly,
  generateCashReferenceCode,
  generateReferenceBase,
  parseDateOnly,
  toDecimal,
  toMoneyNumber,
} from './financial.util';

describe('financial.util', () => {
  it('performs exact fixed-point decimal arithmetic without JS float drift', () => {
    const a = toDecimal('0.10');
    const b = toDecimal('0.20');
    const sum = a.plus(b);

    expect(sum.toFixed(2)).toBe('0.30');
    expect(toMoneyNumber(sum)).toBe(0.3);
  });

  it('parses and formats UTC YYYY-MM-DD dates deterministically', () => {
    const parsed = parseDateOnly('2026-10-16');
    expect(parsed.toISOString()).toBe('2026-10-16T00:00:00.000Z');
    expect(formatDateOnly(parsed)).toBe('2026-10-16');
  });

  it('generates 12-character uppercase alphanumeric cash reference codes', () => {
    const code = generateCashReferenceCode();
    expect(code).toMatch(/^PKT[A-Z0-9]{9}$/);
    expect(code.length).toBe(12);
  });

  it('generates formatted transaction reference numbers', () => {
    const ref = generateReferenceBase('TXN');
    expect(ref).toMatch(/^TXN-\d{8}-\d{7}$/);
  });
});
