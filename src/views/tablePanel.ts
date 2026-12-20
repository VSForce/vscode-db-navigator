import * as vscode from 'vscode';
import { ConnectionManager } from '../db/connectionManager';
import { formatCellValue, toCsv } from '../db/sqlUtils';
import { TablePreviewResult } from '../types';
import { buildCspMeta, createNonce, escapeHtml, getBaseStyles } from './webviewStyles';

export class TablePanel {
  private static readonly panels = new Map<string, TablePanel>();

  private page = 1;
  private pageSize = 50;
  private lastResult?: TablePreviewResult;

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    private readonly connectionManager: ConnectionManager,
    private readonly connectionId: string,
    private readonly database: string,
    private readonly table: string
  ) {
    const key = TablePanel.panelKey(connectionId, database, table);

    this.panel.onDidDispose(() => {
      TablePanel.panels.delete(key);
    });

    this.panel.webview.onDidReceiveMessage(async (msg: { type: string; page?: number; pageSize?: number }) => {
      if (msg.type === 'refresh') {
        await this.load();
      } else if (msg.type === 'paginate' && typeof msg.page === 'number') {
        this.page = Math.max(1, msg.page);
        if (typeof msg.pageSize === 'number') {
          this.pageSize = msg.pageSize;
        }
        await this.load();
      } else if (msg.type === 'exportCsv' && this.lastResult) {
        const csv = toCsv(this.lastResult.columns, this.lastResult.rows);
        const doc = await vscode.workspace.openTextDocument({ content: csv, language: 'csv' });
        await vscode.window.showTextDocument(doc, vscode.ViewColumn.Beside);
      } else if (msg.type === 'exportJson' && this.lastResult) {
        const json = JSON.stringify(this.lastResult.rows, null, 2);
        const doc = await vscode.workspace.openTextDocument({ content: json, language: 'json' });
        await vscode.window.showTextDocument(doc, vscode.ViewColumn.Beside);
      }
    });
  }

  private static panelKey(connectionId: string, database: string, table: string): string {
    return `${connectionId}:${database}.${table}`;
  }

  static async show(
    connectionManager: ConnectionManager,
    connectionId: string,
    database: string,
    table: string
  ): Promise<void> {
    const key = TablePanel.panelKey(connectionId, database, table);
    const existing = TablePanel.panels.get(key);
    if (existing) {
      existing.panel.reveal(vscode.ViewColumn.Active);
      await existing.load();
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      'dbNavigator.tablePreview',
      `${database}.${table}`,
      vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: true }
    );

    const instance = new TablePanel(panel, connectionManager, connectionId, database, table);
    TablePanel.panels.set(key, instance);
    await instance.load();
  }

  private async load(): Promise<void> {
    this.panel.webview.html = this.renderLoading();
    try {
      const driver = await this.connectionManager.getDriver(this.connectionId);
      let res = await driver.previewTable(this.database, this.table, this.page, this.pageSize);

      // If rows were deleted and current page is now past the last page, clamp and reload once
      const totalPages = Math.max(1, Math.ceil(res.totalRows / res.pageSize));
      if (this.page > totalPages) {
        this.page = totalPages;
        res = await driver.previewTable(this.database, this.table, this.page, this.pageSize);
      }

      this.lastResult = res;
      this.panel.webview.html = this.renderResult(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.panel.webview.html = this.renderError(msg);
    }
  }

  private renderLoading(): string {
    return `<!DOCTYPE html>
<html><head><meta charset="UTF-8" /><style>${getBaseStyles()}</style></head>
<body><div class="empty-state">Loading ${escapeHtml(this.database)}.${escapeHtml(this.table)}...</div></body></html>`;
  }

  private renderError(message: string): string {
    return `<!DOCTYPE html>
<html><head><meta charset="UTF-8" /><style>${getBaseStyles()}</style></head>
<body>
  <header><h1>${escapeHtml(this.database)}.${escapeHtml(this.table)}</h1></header>
  <div class="error-box">${escapeHtml(message)}</div>
</body></html>`;
  }

  private renderResult(res: TablePreviewResult): string {
    const nonce = createNonce();
    const totalPages = Math.max(1, Math.ceil(res.totalRows / res.pageSize));
    const headHtml = res.columns.map((c) => `<th>${escapeHtml(c)}</th>`).join('');
    const bodyHtml = res.rows.length === 0
      ? `<tr><td colspan="${Math.max(1, res.columns.length)}" class="empty-state">No rows on this page.</td></tr>`
      : res.rows
          .map((row) => {
            const cells = res.columns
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
      <h1>${escapeHtml(res.database)}.${escapeHtml(res.table)}</h1>
      <div class="meta">${res.totalRows.toLocaleString()} total rows &middot; page ${res.page} of ${totalPages} &middot; ${res.executionMs} ms</div>
    </div>
    <div class="toolbar">
      <button class="secondary" id="prevBtn" ${res.page <= 1 ? 'disabled' : ''}>Prev</button>
      <button class="secondary" id="nextBtn" ${res.page >= totalPages ? 'disabled' : ''}>Next</button>
      <select id="pageSize">
        ${[25, 50, 100, 250].map((n) => `<option value="${n}" ${n === res.pageSize ? 'selected' : ''}>${n} / page</option>`).join('')}
      </select>
      <button class="secondary" id="refreshBtn">Refresh</button>
      <button class="secondary" id="csvBtn">Export CSV</button>
      <button class="secondary" id="jsonBtn">Export JSON</button>
    </div>
  </header>

  <div class="table-wrap">
    <table>
      <thead><tr>${headHtml}</tr></thead>
      <tbody>${bodyHtml}</tbody>
    </table>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const currentPage = ${res.page};
    const pageSizeEl = document.getElementById('pageSize');

    document.getElementById('prevBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'paginate', page: currentPage - 1, pageSize: Number(pageSizeEl.value) });
    });
    document.getElementById('nextBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'paginate', page: currentPage + 1, pageSize: Number(pageSizeEl.value) });
    });
    pageSizeEl?.addEventListener('change', () => {
      vscode.postMessage({ type: 'paginate', page: 1, pageSize: Number(pageSizeEl.value) });
    });
    document.getElementById('refreshBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'refresh' });
    });
    document.getElementById('csvBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'exportCsv' });
    });
    document.getElementById('jsonBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'exportJson' });
    });
  </script>
</body>
</html>`;
  }
}
