import * as vscode from 'vscode';
import { ConnectionManager } from '../db/connectionManager';
import { getErrorMessage } from '../db/drivers/driverUtils';
import { TableSchema } from '../types';
import { renderErrorHtml, renderLoadingHtml, schemaToMarkdown } from './webviewHelpers';
import { buildCspMeta, createNonce, escapeHtml, getBaseStyles } from './webviewStyles';

export class SchemaPanel {
  static async show(
    connectionManager: ConnectionManager,
    connectionId: string,
    database: string,
    table: string
  ): Promise<void> {
    const fullName = `${database}.${table}`;
    const panel = vscode.window.createWebviewPanel(
      'dbNavigator.schemaInspector',
      `Schema: ${fullName}`,
      vscode.ViewColumn.Active,
      { enableScripts: true }
    );

    panel.webview.html = renderLoadingHtml(`Inspecting schema for ${fullName}...`);

    try {
      const driver = await connectionManager.getDriver(connectionId);
      const schema = await driver.getTableSchema(database, table);

      panel.webview.onDidReceiveMessage(async (msg: { type: string }) => {
        if (msg.type === 'copyDdl') {
          await vscode.env.clipboard.writeText(schema.createSql);
          vscode.window.showInformationMessage('Copied CREATE TABLE DDL to clipboard.');
        } else if (msg.type === 'copyMarkdown') {
          await vscode.env.clipboard.writeText(schemaToMarkdown(schema));
          vscode.window.showInformationMessage('Copied table schema as Markdown.');
        }
      });

      panel.webview.html = SchemaPanel.render(schema);
    } catch (err) {
      panel.webview.html = renderErrorHtml(`Schema: ${fullName}`, getErrorMessage(err));
    }
  }

  private static render(schema: TableSchema): string {
    const nonce = createNonce();
    const colRows = schema.columns
      .map((c) => {
        const keyBadge = c.key === 'PRI'
          ? '<span class="badge pk">PK</span>'
          : c.key === 'UNI'
            ? '<span class="badge uni">UQ</span>'
            : c.key === 'MUL'
              ? '<span class="badge">IDX</span>'
              : '';
        return `<tr>
          <td><strong>${escapeHtml(c.name)}</strong> ${keyBadge}</td>
          <td><code>${escapeHtml(c.columnType)}</code></td>
          <td>${c.nullable ? 'YES' : 'NO'}</td>
          <td>${c.defaultValue === null ? '<span class="null-val">NULL</span>' : escapeHtml(c.defaultValue)}</td>
          <td>${escapeHtml(c.extra)}</td>
          <td>${escapeHtml(c.comment)}</td>
        </tr>`;
      })
      .join('');

    const indexRows = schema.indexes.length === 0
      ? '<tr><td colspan="4" class="empty-state">No indexes.</td></tr>'
      : schema.indexes
          .map(
            (idx) => `<tr>
              <td>${escapeHtml(idx.name)}</td>
              <td>${escapeHtml(idx.columns.join(', '))}</td>
              <td>${idx.unique ? 'UNIQUE' : 'NON-UNIQUE'}</td>
              <td>${escapeHtml(idx.type)}</td>
            </tr>`
          )
          .join('');

    const fkRows = schema.foreignKeys.length === 0
      ? '<tr><td colspan="3" class="empty-state">No foreign keys.</td></tr>'
      : schema.foreignKeys
          .map(
            (fk) => `<tr>
              <td>${escapeHtml(fk.constraintName)}</td>
              <td><code>${escapeHtml(fk.columnName)}</code></td>
              <td><code>${escapeHtml(fk.referencedTable)}.${escapeHtml(fk.referencedColumn)}</code></td>
            </tr>`
          )
          .join('');

    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  ${buildCspMeta(nonce)}
  <style>${getBaseStyles()}</style>
</head>
<body>
  <header>
    <div>
      <h1>Schema: ${escapeHtml(schema.database)}.${escapeHtml(schema.table)}</h1>
      <div class="meta">${schema.columns.length} columns &middot; ${schema.indexes.length} indexes &middot; ${schema.foreignKeys.length} foreign keys</div>
    </div>
    <div class="toolbar">
      <button class="secondary" id="copyMdBtn">Copy Markdown</button>
      <button class="secondary" id="copyDdlBtn">Copy DDL</button>
    </div>
  </header>

  <h2>Columns</h2>
  <div class="table-wrap">
    <table>
      <thead>
        <tr>
          <th>Name</th>
          <th>Type</th>
          <th>Nullable</th>
          <th>Default</th>
          <th>Extra</th>
          <th>Comment</th>
        </tr>
      </thead>
      <tbody>${colRows}</tbody>
    </table>
  </div>

  <h2>Indexes</h2>
  <div class="table-wrap">
    <table>
      <thead>
        <tr>
          <th>Name</th>
          <th>Columns</th>
          <th>Uniqueness</th>
          <th>Type</th>
        </tr>
      </thead>
      <tbody>${indexRows}</tbody>
    </table>
  </div>

  <h2>Foreign Keys</h2>
  <div class="table-wrap">
    <table>
      <thead>
        <tr>
          <th>Constraint</th>
          <th>Column</th>
          <th>References</th>
        </tr>
      </thead>
      <tbody>${fkRows}</tbody>
    </table>
  </div>

  <h2>DDL</h2>
  <pre class="ddl">${escapeHtml(schema.createSql || '-- DDL unavailable')}</pre>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    document.getElementById('copyDdlBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'copyDdl' });
    });
    document.getElementById('copyMdBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'copyMarkdown' });
    });
  </script>
</body>
</html>`;
  }
}
