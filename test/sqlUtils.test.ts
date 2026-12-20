import { describe, expect, it } from 'vitest';
import {
  buildCountQuery,
  buildPreviewQuery,
  escapeId,
  formatCellValue,
  toCsv
} from '../src/db/sqlUtils';

describe('sqlUtils', () => {
  it('escapes standard identifiers and embedded backticks', () => {
    expect(escapeId('users')).toBe('`users`');
    expect(escapeId('order`items')).toBe('`order``items`');
  });

  it('builds 1-based paginated preview queries with clamped limits', () => {
    const firstPage = buildPreviewQuery('shop', 'orders', 1, 50);
    expect(firstPage.offset).toBe(0);
    expect(firstPage.limit).toBe(50);
    expect(firstPage.sql).toBe('SELECT * FROM `shop`.`orders` LIMIT 50 OFFSET 0');

    const thirdPage = buildPreviewQuery('shop', 'orders', 3, 25);
    expect(thirdPage.offset).toBe(50);
    expect(thirdPage.sql).toBe('SELECT * FROM `shop`.`orders` LIMIT 25 OFFSET 50');

    const clamped = buildPreviewQuery('shop', 'orders', 0, 2000);
    expect(clamped.offset).toBe(0);
    expect(clamped.limit).toBe(500);
  });

  it('builds count query with escaped identifiers', () => {
    expect(buildCountQuery('app_db', 'audit_logs')).toBe(
      'SELECT COUNT(*) AS total FROM `app_db`.`audit_logs`'
    );
  });

  it('formats null, date, buffer, and json values cleanly', () => {
    expect(formatCellValue(null)).toBe('NULL');
    expect(formatCellValue(undefined)).toBe('NULL');
    expect(formatCellValue(new Date('2026-01-15T10:30:00.000Z'))).toBe('2026-01-15T10:30:00.000Z');
    expect(formatCellValue(Buffer.from('abcd'))).toBe('<Buffer 4 bytes>');
    expect(formatCellValue({ role: 'admin' })).toBe('{"role":"admin"}');
    expect(formatCellValue(42)).toBe('42');
  });

  it('serializes rows to CSV with proper quoting', () => {
    const csv = toCsv(
      ['id', 'name', 'note'],
      [
        { id: 1, name: 'Ada, Lovelace', note: 'uses "quotes"' },
        { id: 2, name: 'Grace', note: null }
      ]
    );
    expect(csv).toBe(
      'id,name,note\n1,"Ada, Lovelace","uses ""quotes"""\n2,Grace,'
    );
  });
});
