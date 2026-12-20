import * as vscode from 'vscode';
import { formatCellValue, PreviewSort, toCsv } from '../db/sqlUtils';
import { TableSchema } from '../types';
import { escapeHtml, getBaseStyles } from './webviewStyles';

export function schemaToMarkdown(schema: TableSchema): string {
  const esc = (s: string): string => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const lines: string[] = [
    `### ${schema.database}.${schema.table}`,
    '',
    '| Column | Type | Nullable | Key | Default |',
    '| --- | --- | --- | --- | --- |'
  ];

  for (const col of schema.columns) {
    lines.push(
      `| \`${esc(col.name)}\` | \`${esc(col.columnType)}\` | ${col.nullable ? 'YES' : 'NO'} | ${col.key || '-'} | ${col.defaultValue === null ? 'NULL' : esc(col.defaultValue)} |`
    );
  }

  if (schema.foreignKeys.length > 0) {
    lines.push('', '**Foreign Keys:**');
    for (const fk of schema.foreignKeys) {
      lines.push(`- \`${fk.columnName}\` -> \`${fk.referencedTable}.${fk.referencedColumn}\` (\`${fk.constraintName}\`)`);
    }
  }

  return lines.join('\n');
}

export function renderDataTable(
  columns: string[],
  rows: Record<string, unknown>[],
  emptyMessage: string,
  sort?: PreviewSort,
  sortable = false
): string {
  const headHtml = columns
    .map((c) => {
      if (!sortable) {
        return `<th>${escapeHtml(c)}</th>`;
      }
      const isActive = sort?.column === c;
      const indicator = isActive ? (sort.direction === 'ASC' ? ' ▲' : ' ▼') : '';
      return `<th class="sortable" data-col="${escapeHtml(c)}" title="Sort by ${escapeHtml(c)}">${escapeHtml(c)}${indicator}</th>`;
    })
    .join('');
  const bodyHtml = rows.length === 0
    ? `<tr><td colspan="${Math.max(1, columns.length)}" class="empty-state">${escapeHtml(emptyMessage)}</td></tr>`
    : rows
        .map((row) => {
          const cells = columns
            .map((col) => {
              const raw = row[col];
              if (raw === null || raw === undefined) {
                return `<td class="null-val">NULL</td>`;
              }
              const text = formatCellValue(raw);
              return `<td title="${escapeHtml(text)}">${escapeHtml(text)}</td>`;
            })
            .join('');
          return `<tr>${cells}</tr>`;
        })
        .join('');

  return `<div class="table-wrap">
    <table>
      <thead><tr>${headHtml}</tr></thead>
      <tbody>${bodyHtml}</tbody>
    </table>
  </div>`;
}

export function renderLoadingHtml(message: string): string {
  return `<!DOCTYPE html>
<html><head><meta charset="UTF-8" /><style>${getBaseStyles()}</style></head>
<body><div class="empty-state">${escapeHtml(message)}</div></body></html>`;
}

export function renderErrorHtml(heading: string, message: string): string {
  return `<!DOCTYPE html>
<html><head><meta charset="UTF-8" /><style>${getBaseStyles()}</style></head>
<body>
  <header><h1>${escapeHtml(heading)}</h1></header>
  <div class="error-box">${escapeHtml(message)}</div>
</body></html>`;
}

export async function exportRows(
  format: 'csv' | 'json',
  columns: string[],
  rows: Record<string, unknown>[]
): Promise<void> {
  const content = format === 'csv' ? toCsv(columns, rows) : JSON.stringify(rows, null, 2);
  const doc = await vscode.workspace.openTextDocument({ content, language: format });
  await vscode.window.showTextDocument(doc, vscode.ViewColumn.Beside);
}
