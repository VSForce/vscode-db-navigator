import * as vscode from 'vscode';
import { ConnectionManager } from '../db/connectionManager';
import { getErrorMessage } from '../db/drivers/driverUtils';
import { detectDangerousSql } from '../db/sqlUtils';
import { QueryResult } from '../types';
import { exportRows, renderDataTable } from './webviewHelpers';
import {
  buildCspMeta,
  createNonce,
  escapeHtml,
  getBaseStyles,
  safeJsonForScript
} from './webviewStyles';

const MAX_HISTORY_ITEMS = 15;
const MAX_RENDERED_ROWS = 1000;

export class QueryPanel {
  private lastResult?: QueryResult;
  private lastError?: string;
  private history: string[] = [];

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    private readonly connectionManager: ConnectionManager,
    private readonly connectionId: string,
    private readonly connectionName: string,
    private readonly database: string | undefined,
    private sqlText: string
  ) {
    this.panel.webview.onDidReceiveMessage(async (msg: { type: string; sql?: string }) => {
      if (msg.type === 'run' && typeof msg.sql === 'string') {
        this.sqlText = msg.sql;
        await this.runQuery(msg.sql);
      } else if (msg.type === 'clear') {
        this.sqlText = '';
        this.lastResult = undefined;
        this.lastError = undefined;
        this.render();
      } else if (msg.type === 'exportCsv' && this.lastResult) {
        await exportRows('csv', this.lastResult.columns, this.lastResult.rows);
      } else if (msg.type === 'exportJson' && this.lastResult) {
        await exportRows('json', this.lastResult.columns, this.lastResult.rows);
      }
    });
  }

  static async open(
    connectionManager: ConnectionManager,
    connectionId: string,
    database?: string,
    initialSql = '',
    autoRun = false
  ): Promise<void> {
    const cfg = connectionManager.getConnectionById(connectionId);
    const label = cfg ? cfg.name : connectionId;
    const title = database ? `SQL: ${label} (${database})` : `SQL: ${label}`;

    const panel = vscode.window.createWebviewPanel(
      'dbNavigator.queryRunner',
      title,
      vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: true }
    );

    const instance = new QueryPanel(panel, connectionManager, connectionId, label, database, initialSql);
    instance.render();

    if (autoRun && initialSql.trim()) {
      await instance.runQuery(initialSql);
    }
  }

  private async runQuery(sql: string): Promise<void> {
    const dangerReason = detectDangerousSql(sql);
    if (dangerReason) {
      const confirm = await vscode.window.showWarningMessage(
        `Potentially destructive SQL: ${dangerReason} Run anyway?`,
        { modal: true },
        'Run Query'
      );
      if (confirm !== 'Run Query') {
        return;
      }
    }

    this.lastError = undefined;
    try {
      const driver = await this.connectionManager.getDriver(this.connectionId);
      this.lastResult = await driver.executeQuery(sql, this.database);

      const cleaned = sql.trim();
      if (cleaned && this.history[0] !== cleaned) {
        this.history = [cleaned, ...this.history.filter((q) => q !== cleaned)].slice(0, MAX_HISTORY_ITEMS);
      }
    } catch (err) {
      this.lastResult = undefined;
      this.lastError = getErrorMessage(err);
    }
    this.render();
  }

  private renderResultSection(): string {
    if (this.lastError) {
      return `<div class="error-box">${escapeHtml(this.lastError)}</div>`;
    }
    if (!this.lastResult) {
      return '<div class="empty-state">Write a SQL query and press Ctrl+Enter to run.</div>';
    }

    const res = this.lastResult;
    if (!res.isSelect) {
      const insertSuffix = res.insertId ? ` &middot; insertId: ${res.insertId}` : '';
      return `<div class="meta" style="margin-top: 10px;">
        Query OK &middot; ${res.affectedRows ?? 0} row(s) affected${insertSuffix} &middot; ${res.executionMs} ms
      </div>`;
    }

    const truncated = res.rows.length > MAX_RENDERED_ROWS;
    const visibleRows = truncated ? res.rows.slice(0, MAX_RENDERED_ROWS) : res.rows;
    const countLabel = truncated
      ? `Showing ${MAX_RENDERED_ROWS.toLocaleString()} of ${res.rows.length.toLocaleString()} row(s) (export CSV/JSON for all)`
      : `${res.rows.length.toLocaleString()} row(s)`;

    return `
      <div class="toolbar" style="justify-content: space-between; margin: 12px 0 8px;">
        <span class="meta">${countLabel} &middot; ${res.executionMs} ms</span>
        <div class="toolbar">
          <button class="secondary" id="csvBtn">Export CSV</button>
          <button class="secondary" id="jsonBtn">Export JSON</button>
        </div>
      </div>
      ${renderDataTable(res.columns, visibleRows, 'Query returned 0 rows.')}
    `;
  }

  private render(): void {
    const nonce = createNonce();
    const target = this.database ? `${this.connectionName} / ${this.database}` : this.connectionName;
    const historyOptions = this.history
      .map((q, idx) => `<option value="${idx}">${escapeHtml(q.replace(/\s+/g, ' ').slice(0, 70))}</option>`)
      .join('');

    this.panel.webview.html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  ${buildCspMeta(nonce)}
  <style>
    ${getBaseStyles()}
    .editor-box {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    textarea#sqlInput {
      width: 100%;
      min-height: 120px;
      resize: vertical;
      font-family: var(--vscode-editor-font-family, Consolas, monospace);
      font-size: 13px;
      line-height: 1.45;
      padding: 10px;
    }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>SQL Query Runner</h1>
      <div class="meta">${escapeHtml(target)}</div>
    </div>
    <div class="toolbar">
      ${this.history.length > 0 ? `<select id="historySelect"><option value="">Recent queries...</option>${historyOptions}</select>` : ''}
      <button class="secondary" id="clearBtn">Clear</button>
      <button id="runBtn">Run Query (Ctrl+Enter)</button>
    </div>
  </header>

  <div class="editor-box">
    <textarea id="sqlInput" spellcheck="false" placeholder="SELECT * FROM users LIMIT 25;">${escapeHtml(this.sqlText)}</textarea>
  </div>

  ${this.renderResultSection()}

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const sqlInput = document.getElementById('sqlInput');
    const historyData = ${safeJsonForScript(this.history)};

    const triggerRun = () => {
      vscode.postMessage({ type: 'run', sql: sqlInput.value });
    };

    document.getElementById('runBtn')?.addEventListener('click', triggerRun);
    document.getElementById('clearBtn')?.addEventListener('click', () => {
      vscode.postMessage({ type: 'clear' });
    });
    sqlInput?.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        triggerRun();
      }
    });
    document.getElementById('historySelect')?.addEventListener('change', (e) => {
      const idx = e.target.value;
      if (idx !== '' && historyData[Number(idx)]) {
        sqlInput.value = historyData[Number(idx)];
      }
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
