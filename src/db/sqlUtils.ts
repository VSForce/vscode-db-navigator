import { DbDialect } from '../types';

/**
 * Quotes an identifier according to the SQL dialect.
 * MySQL uses backticks; PostgreSQL and SQLite use double quotes.
 */
export function escapeId(identifier: string, dialect: DbDialect = 'mysql'): string {
  if (dialect === 'mysql') {
    return `\`${identifier.replace(/`/g, '``')}\``;
  }
  return `"${identifier.replace(/"/g, '""')}"`;
}

/**
 * Builds a qualified table reference for the given dialect.
 * SQLite uses the bare table name (or main.table when needed);
 * PostgreSQL qualifies schema.table; MySQL qualifies database.table.
 */
export function qualifyTable(
  database: string,
  table: string,
  dialect: DbDialect = 'mysql'
): string {
  if (dialect === 'sqlite') {
    return escapeId(table, 'sqlite');
  }
  return `${escapeId(database, dialect)}.${escapeId(table, dialect)}`;
}

export function buildPreviewQuery(
  database: string,
  table: string,
  page: number,
  pageSize: number,
  dialect: DbDialect = 'mysql'
): { sql: string; offset: number; limit: number } {
  const safeLimit = Math.max(1, Math.min(Math.floor(pageSize), 500));
  const safePage = Math.max(1, Math.floor(page));
  const offset = (safePage - 1) * safeLimit;
  const target = qualifyTable(database, table, dialect);
  const sql = `SELECT * FROM ${target} LIMIT ${safeLimit} OFFSET ${offset}`;
  return { sql, offset, limit: safeLimit };
}

export function buildCountQuery(
  database: string,
  table: string,
  dialect: DbDialect = 'mysql'
): string {
  return `SELECT COUNT(*) AS total FROM ${qualifyTable(database, table, dialect)}`;
}

export function buildDefaultSelectQuery(
  database: string,
  table: string,
  dialect: DbDialect = 'mysql',
  limit = 50
): string {
  return `SELECT * FROM ${qualifyTable(database, table, dialect)} LIMIT ${limit};`;
}

export function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) {
    return 'NULL';
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return `<Buffer ${value.byteLength} bytes>`;
  }
  if (typeof value === 'object') {
    return JSON.stringify(value);
  }
  return String(value);
}

export function toCsv(columns: string[], rows: Record<string, unknown>[]): string {
  const escapeCsv = (val: string): string => {
    if (val.includes(',') || val.includes('"') || val.includes('\n') || val.includes('\r')) {
      return `"${val.replace(/"/g, '""')}"`;
    }
    return val;
  };

  const lines: string[] = [columns.map(escapeCsv).join(',')];
  for (const row of rows) {
    const line = columns
      .map((col) => {
        const raw = row[col];
        if (raw === null || raw === undefined) {
          return '';
        }
        return escapeCsv(formatCellValue(raw));
      })
      .join(',');
    lines.push(line);
  }
  return lines.join('\n');
}

/**
 * Normalizes legacy connection configs that did not store a dialect field.
 */
export function normalizeDialect(dialect?: string): DbDialect {
  if (dialect === 'postgres' || dialect === 'sqlite' || dialect === 'mysql') {
    return dialect;
  }
  return 'mysql';
}
