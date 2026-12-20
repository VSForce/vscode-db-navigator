import * as vscode from 'vscode';
import { ConnectionManager } from '../db/connectionManager';
import { formatCellValue, toCsv } from '../db/sqlUtils';
import { QueryResult } from '../types';
import {
  buildCspMeta,
  createNonce,
  escapeHtml,
  getBaseStyles,
  safeJsonForScript
} from './webviewStyles';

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
    this.lastError = undefined;
    try {
      const driver = await this.connectionManager.getDriver(this.connectionId);
      this.lastResult = await driver.executeQuery(sql, this.database);

      const cleaned = sql.trim();
      if (cleaned && this.history[0] !== cleaned) {
        this.history = [cleaned, ...this.history.filter((q) => q !== cleaned)].slice(0, 15);
      }
    } catch (err) {
      this.lastResult = undefined;
      this.lastError = err instanceof Error ? err.message : String(err);
    }
    this.render();
  }

  private render(): void {
    const nonce = createNonce();
    const target = this.database ? `${this.connectionName} / ${this.database}` : this.connectionName;
    let resultHtml = '<div class="empty-state">Write a SQL query and press Ctrl+Enter to run.</div>';

    if (this.lastError) {
      resultHtml = `<div class="error-box">${escapeHtml(this.lastError)}</div>`;
    } else if (this.lastResult) {
      const res = this.lastResult;
      if (!res.isSelect) {
        resultHtml = `<div class="meta" style="margin-top: 10px;">
          Query OK &middot; ${res.affectedRows ?? 0} row(s) affected${res.insertId ? ` &middot; insertId: ${res.insertId}` : ''} &middot; ${res.executionMs} ms
        </div>`;
      } else {
        const head = res.columns.map((c) => `<th>${escapeHtml(c)}</th>`).join('');
        const body = res.rows.length === 0
          ? `<tr><td colspan="${Math.max(1, res.columns.length)}" class="empty-state">Query returned 0 rows.</td></tr>`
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

        resultHtml = `
          <div class="toolbar" style="justify-content: space-between; margin: 12px 0 8px;">
            <span class="meta">${res.rows.length} row(s) &middot; ${res.executionMs} ms</span>
            <div class="toolbar">
              <button class="secondary" id="csvBtn">Export CSV</button>
              <button class="secondary" id="jsonBtn">Export JSON</button>
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr>${head}</tr></thead>
              <tbody>${body}</tbody>
            </table>
          </div>
        `;
      }
    }

    const historyOptions = this.history
      .map((q, idx) => {
        const preview = q.replace(/\s+/g, ' ').slice(0, 70);
        return `<option value="${idx}">${escapeHtml(preview)}</option>`;
      })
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
      <button id="runBtn">Run Query (Ctrl+Enter)</button>
    </div>
  </header>

  <div class="editor-box">
    <textarea id="sqlInput" spellcheck="false" placeholder="SELECT * FROM users LIMIT 25;">${escapeHtml(this.sqlText)}</textarea>
  </div>

  ${resultHtml}

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const sqlInput = document.getElementById('sqlInput');
    const historyData = ${safeJsonForScript(this.history)};

    const triggerRun = () => {
      vscode.postMessage({ type: 'run', sql: sqlInput.value });
    };

    document.getElementById('runBtn')?.addEventListener('click', triggerRun);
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
