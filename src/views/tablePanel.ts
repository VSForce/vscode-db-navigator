import * as vscode from 'vscode';
import { ConnectionManager } from '../db/connectionManager';
import { getErrorMessage } from '../db/drivers/driverUtils';
import { PreviewSort } from '../db/sqlUtils';
import { TablePreviewResult } from '../types';
import { exportRows, renderDataTable, renderErrorHtml, renderLoadingHtml } from './webviewHelpers';
import { buildCspMeta, createNonce, escapeHtml, getBaseStyles } from './webviewStyles';

export class TablePanel {
  private static readonly panels = new Map<string, TablePanel>();

  private page = 1;
  private pageSize = 50;
  private sort?: PreviewSort;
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

    this.panel.webview.onDidReceiveMessage(async (msg: { type: string; page?: number; pageSize?: number; column?: string; text?: string }) => {
      if (msg.type === 'refresh') {
        await this.load();
      } else if (msg.type === 'copyCell' && typeof msg.text === 'string') {
        await vscode.env.clipboard.writeText(msg.text);
        vscode.window.setStatusBarMessage('DB Navigator: Copied cell value', 2000);
      } else if (msg.type === 'paginate' && typeof msg.page === 'number') {
        this.page = Math.max(1, msg.page);
        if (typeof msg.pageSize === 'number') {
          this.pageSize = msg.pageSize;
        }
        await this.load();
      } else if (msg.type === 'sort' && typeof msg.column === 'string') {
        // Validate against known columns from the current result
        if (!this.lastResult?.columns.includes(msg.column)) {
          return;
        }
        if (this.sort?.column === msg.column) {
          this.sort = this.sort.direction === 'ASC'
            ? { column: msg.column, direction: 'DESC' }
            : undefined;
        } else {
          this.sort = { column: msg.column, direction: 'ASC' };
        }
        this.page = 1;
        await this.load();
      } else if (msg.type === 'exportCsv' && this.lastResult) {
        await exportRows('csv', this.lastResult.columns, this.lastResult.rows);
      } else if (msg.type === 'exportJson' && this.lastResult) {
        await exportRows('json', this.lastResult.columns, this.lastResult.rows);
      }
    });
  }

  private static panelKey(connectionId: string, database: string, table: string): string {
    return `${connectionId}:${database}.${table}`;
  }

  static closeForConnection(connectionId: string): void {
    const prefix = `${connectionId}:`;
    for (const [key, instance] of TablePanel.panels.entries()) {
      if (key.startsWith(prefix)) {
        instance.panel.dispose();
      }
    }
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
    const fullName = `${this.database}.${this.table}`;
    this.panel.webview.html = renderLoadingHtml(`Loading ${fullName}...`);

    try {
      const driver = await this.connectionManager.getDriver(this.connectionId);
      let res = await driver.previewTable(this.database, this.table, this.page, this.pageSize, this.sort);

      // Clamp page if rows were deleted and current page is past the end
      const totalPages = Math.max(1, Math.ceil(res.totalRows / res.pageSize));
      if (this.page > totalPages) {
        this.page = totalPages;
        res = await driver.previewTable(this.database, this.table, this.page, this.pageSize, this.sort);
      }

      this.lastResult = res;
      this.panel.webview.html = this.renderResult(res);
    } catch (err) {
      this.panel.webview.html = renderErrorHtml(fullName, getErrorMessage(err));
    }
  }

  private renderResult(res: TablePreviewResult): string {
    const nonce = createNonce();
    const totalPages = Math.max(1, Math.ceil(res.totalRows / res.pageSize));
    const tableHtml = renderDataTable(res.columns, res.rows, 'No rows on this page.', this.sort, true);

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
      <input type="search" id="filterInput" placeholder="Filter visible rows..." />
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

  ${tableHtml}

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
    document.querySelectorAll('th.sortable').forEach((th) => {
      th.addEventListener('click', () => {
        const column = th.getAttribute('data-col');
        if (column) {
          vscode.postMessage({ type: 'sort', column });
        }
      });
    });
    document.getElementById('filterInput')?.addEventListener('input', (e) => {
      const q = e.target.value.toLowerCase();
      document.querySelectorAll('tbody tr').forEach((tr) => {
        const text = (tr.textContent || '').toLowerCase();
        tr.style.display = !q || text.includes(q) ? '' : 'none';
      });
    });
    document.querySelectorAll('tbody td').forEach((td) => {
      td.addEventListener('dblclick', () => {
        const text = td.getAttribute('title') ?? td.textContent ?? '';
        vscode.postMessage({ type: 'copyCell', text });
      });
    });
  </script>
</body>
</html>`;
  }
}
