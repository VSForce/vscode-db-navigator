import { describe, expect, it } from 'vitest';
import {
  buildCountQuery,
  buildDefaultSelectQuery,
  buildPreviewQuery,
  detectDangerousSql,
  escapeId,
  formatCellValue,
  normalizeDialect,
  qualifyTable,
  splitSqlStatements,
  stripLeadingSqlComments,
  toCsv
} from '../src/db/sqlUtils';
import { safeJsonForScript } from '../src/views/webviewStyles';

describe('sqlUtils', () => {
  it('escapes identifiers per dialect', () => {
    expect(escapeId('users', 'mysql')).toBe('`users`');
    expect(escapeId('order`items', 'mysql')).toBe('`order``items`');
    expect(escapeId('users', 'postgres')).toBe('"users"');
    expect(escapeId('weird"name', 'postgres')).toBe('"weird""name"');
    expect(escapeId('users', 'sqlite')).toBe('"users"');
  });

  it('qualifies table names according to dialect', () => {
    expect(qualifyTable('shop', 'orders', 'mysql')).toBe('`shop`.`orders`');
    expect(qualifyTable('public', 'orders', 'postgres')).toBe('"public"."orders"');
    expect(qualifyTable('main', 'orders', 'sqlite')).toBe('"orders"');
  });

  it('builds 1-based paginated preview queries with clamped limits', () => {
    const firstPage = buildPreviewQuery('shop', 'orders', 1, 50, 'mysql');
    expect(firstPage.offset).toBe(0);
    expect(firstPage.limit).toBe(50);
    expect(firstPage.sql).toBe('SELECT * FROM `shop`.`orders` LIMIT 50 OFFSET 0');

    const pgThirdPage = buildPreviewQuery('public', 'orders', 3, 25, 'postgres');
    expect(pgThirdPage.offset).toBe(50);
    expect(pgThirdPage.sql).toBe('SELECT * FROM "public"."orders" LIMIT 25 OFFSET 50');

    const sqliteClamped = buildPreviewQuery('main', 'orders', 0, 2000, 'sqlite');
    expect(sqliteClamped.offset).toBe(0);
    expect(sqliteClamped.limit).toBe(500);
    expect(sqliteClamped.sql).toBe('SELECT * FROM "orders" LIMIT 500 OFFSET 0');
  });

  it('builds count and default select queries per dialect', () => {
    expect(buildCountQuery('app_db', 'audit_logs', 'mysql')).toBe(
      'SELECT COUNT(*) AS total FROM `app_db`.`audit_logs`'
    );
    expect(buildCountQuery('main', 'audit_logs', 'sqlite')).toBe(
      'SELECT COUNT(*) AS total FROM "audit_logs"'
    );
    expect(buildDefaultSelectQuery('public', 'users', 'postgres', 25)).toBe(
      'SELECT * FROM "public"."users" LIMIT 25;'
    );
  });

  it('normalizes legacy or unknown dialects safely to mysql', () => {
    expect(normalizeDialect(undefined)).toBe('mysql');
    expect(normalizeDialect('sqlite')).toBe('sqlite');
    expect(normalizeDialect('postgres')).toBe('postgres');
    expect(normalizeDialect('unknown')).toBe('mysql');
  });

  it('formats null, date, buffer, uint8array, and json values cleanly', () => {
    expect(formatCellValue(null)).toBe('NULL');
    expect(formatCellValue(undefined)).toBe('NULL');
    expect(formatCellValue(new Date('2026-01-15T10:30:00.000Z'))).toBe('2026-01-15T10:30:00.000Z');
    expect(formatCellValue(Buffer.from('abcd'))).toBe('<Buffer 4 bytes>');
    expect(formatCellValue(new Uint8Array([1, 2, 3]))).toBe('<Buffer 3 bytes>');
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

  it('prevents </script> breakout when serializing JSON for webview scripts', () => {
    const out = safeJsonForScript(["SELECT '</script><script>alert(1)</script>'"]);
    expect(out).not.toContain('</script>');
    expect(out).toContain('\\u003c/script>');
  });

  it('adds dialect-safe ORDER BY clause when sorting preview queries', () => {
    const mysqlSorted = buildPreviewQuery('shop', 'orders', 1, 50, 'mysql', {
      column: 'created_at',
      direction: 'DESC'
    });
    expect(mysqlSorted.sql).toBe(
      'SELECT * FROM `shop`.`orders` ORDER BY `created_at` DESC LIMIT 50 OFFSET 0'
    );

    const pgSorted = buildPreviewQuery('public', 'orders', 2, 25, 'postgres', {
      column: 'total"usd',
      direction: 'ASC'
    });
    expect(pgSorted.sql).toBe(
      'SELECT * FROM "public"."orders" ORDER BY "total""usd" ASC LIMIT 25 OFFSET 25'
    );
  });

  it('strips leading line and block SQL comments', () => {
    const sql = `
      -- leading comment
      /* block
         comment */
      -- another one
      UPDATE users SET active = 1;
    `;
    expect(stripLeadingSqlComments(sql)).toBe('UPDATE users SET active = 1;');
  });

  it('splits multi-statement SQL while preserving semicolons inside quotes and comments', () => {
    const script = `
      -- keep ; inside comment
      INSERT INTO notes (body) VALUES ('hello; world');
      /* block ; comment */
      SELECT * FROM notes WHERE body != "a;b";
    `;
    const parts = splitSqlStatements(script);
    expect(parts).toHaveLength(2);
    expect(parts[0]).toContain("'hello; world'");
    expect(parts[1]).toContain('"a;b"');
  });

  it('detects destructive SQL statements and ignores safe queries', () => {
    expect(detectDangerousSql('SELECT * FROM users')).toBeUndefined();
    expect(detectDangerousSql('DELETE FROM users WHERE id = 1')).toBeUndefined();
    expect(detectDangerousSql('UPDATE users SET active = 0 WHERE id = 5')).toBeUndefined();

    expect(detectDangerousSql('DROP TABLE orders;')).toContain('DROP');
    expect(detectDangerousSql('TRUNCATE TABLE logs')).toContain('TRUNCATE');
    expect(detectDangerousSql('-- oops\nDELETE FROM users;')).toContain('WHERE');
    expect(detectDangerousSql('UPDATE users SET active = 0')).toContain('WHERE');
  });
});
