import { DbDialect } from '../types';

export type SortDirection = 'ASC' | 'DESC';

export interface PreviewSort {
  column: string;
  direction: SortDirection;
}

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
 * SQLite uses the bare table name; PostgreSQL qualifies schema.table; MySQL qualifies database.table.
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

/**
 * Strips leading SQL line (`--`) and block (`/* ... *\/`) comments to inspect the first keyword.
 */
export function stripLeadingSqlComments(sql: string): string {
  let rest = sql.trimStart();
  while (true) {
    if (rest.startsWith('--')) {
      const nl = rest.indexOf('\n');
      rest = nl === -1 ? '' : rest.slice(nl + 1).trimStart();
    } else if (rest.startsWith('/*')) {
      const end = rest.indexOf('*/');
      rest = end === -1 ? '' : rest.slice(end + 2).trimStart();
    } else {
      break;
    }
  }
  return rest.trim();
}

export function buildPreviewQuery(
  database: string,
  table: string,
  page: number,
  pageSize: number,
  dialect: DbDialect = 'mysql',
  sort?: PreviewSort
): { sql: string; offset: number; limit: number } {
  const safeLimit = Math.max(1, Math.min(Math.floor(pageSize), 500));
  const safePage = Math.max(1, Math.floor(page));
  const offset = (safePage - 1) * safeLimit;
  const target = qualifyTable(database, table, dialect);

  let orderClause = '';
  if (sort?.column) {
    const dir: SortDirection = sort.direction === 'DESC' ? 'DESC' : 'ASC';
    orderClause = ` ORDER BY ${escapeId(sort.column, dialect)} ${dir}`;
  }

  const sql = `SELECT * FROM ${target}${orderClause} LIMIT ${safeLimit} OFFSET ${offset}`;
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

/**
 * Splits a SQL script into individual statements while respecting single/double quotes,
 * backticks, line comments (--), and block comments (/* ... *\/).
 */
export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let quote: "'" | '"' | '`' | null = null;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      current += ch;
      if (ch === '\n') {
        inLineComment = false;
      }
      continue;
    }

    if (inBlockComment) {
      current += ch;
      if (ch === '*' && next === '/') {
        current += '/';
        i++;
        inBlockComment = false;
      }
      continue;
    }

    if (quote) {
      current += ch;
      if (ch === quote) {
        if (next === quote) {
          current += next;
          i++;
        } else {
          quote = null;
        }
      } else if (ch === '\\' && quote !== '`' && next !== undefined) {
        current += next;
        i++;
      }
      continue;
    }

    if (ch === '-' && next === '-') {
      inLineComment = true;
      current += '--';
      i++;
      continue;
    }

    if (ch === '/' && next === '*') {
      inBlockComment = true;
      current += '/*';
      i++;
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      current += ch;
      continue;
    }

    if (ch === ';') {
      const trimmed = current.trim();
      if (trimmed) {
        statements.push(trimmed);
      }
      current = '';
      continue;
    }

    current += ch;
  }

  const tail = current.trim();
  if (tail) {
    statements.push(tail);
  }
  return statements;
}

/**
 * Returns a human-readable warning reason if the SQL contains a destructive statement
 * (DROP, TRUNCATE, or DELETE/UPDATE without a WHERE clause), or undefined if safe.
 */
export function detectDangerousSql(sql: string): string | undefined {
  const statements = splitSqlStatements(sql);
  for (const stmt of statements) {
    const cleaned = stripLeadingSqlComments(stmt);
    if (!cleaned) {
      continue;
    }
    if (/^DROP\s+(TABLE|DATABASE|SCHEMA)\b/i.test(cleaned)) {
      return 'Contains a DROP statement that permanently removes schema objects.';
    }
    if (/^TRUNCATE\b/i.test(cleaned)) {
      return 'Contains a TRUNCATE statement that deletes all rows in a table.';
    }
    if (/^DELETE\s+FROM\b/i.test(cleaned) && !/\bWHERE\b/i.test(cleaned)) {
      return 'Contains a DELETE statement without a WHERE clause (affects all rows).';
    }
    if (/^UPDATE\b/i.test(cleaned) && !/\bWHERE\b/i.test(cleaned)) {
      return 'Contains an UPDATE statement without a WHERE clause (affects all rows).';
    }
  }
  return undefined;
}
