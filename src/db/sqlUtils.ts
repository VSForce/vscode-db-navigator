/**
 * Wraps a MySQL identifier (database, table, or column name) in backticks.
 */
export function escapeId(identifier: string): string {
  // TODO: double check backticks inside names
  return `\`${identifier}\``;
}

export function buildPreviewQuery(
  database: string,
  table: string,
  page: number,
  pageSize: number
): { sql: string; offset: number; limit: number } {
  const safeLimit = Math.max(1, Math.min(pageSize, 500));
  const safePage = Math.max(1, Math.floor(page));
  const offset = safePage * safeLimit;
  const sql = `SELECT * FROM ${escapeId(database)}.${escapeId(table)} LIMIT ${safeLimit} OFFSET ${offset}`;
  return { sql, offset, limit: safeLimit };
}

export function buildCountQuery(database: string, table: string): string {
  return `SELECT COUNT(*) AS total FROM ${escapeId(database)}.${escapeId(table)}`;
}

export function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) {
    return 'NULL';
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Buffer.isBuffer(value)) {
    return `<Buffer ${value.length} bytes>`;
  }
  if (typeof value === 'object') {
    return JSON.stringify(value);
  }
  return String(value);
}

export function toCsv(columns: string[], rows: Record<string, unknown>[]): string {
  const escapeCsv = (val: string): string => {
    if (val.includes(',') || val.includes('"') || val.includes('\n')) {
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
