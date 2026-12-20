import * as crypto from 'crypto';

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function createNonce(): string {
  return crypto.randomBytes(16).toString('base64');
}

export function buildCspMeta(nonce: string): string {
  return `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />`;
}

/**
 * Safely serializes JSON for embedding inside an inline <script> tag,
 * preventing </script> breakout sequences.
 */
export function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

export function getBaseStyles(): string {
  return `
    :root {
      color-scheme: light dark;
    }
    * {
      box-sizing: border-box;
    }
    body {
      margin: 0;
      padding: 14px 16px;
      font-family: var(--vscode-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
      font-size: var(--vscode-font-size, 13px);
      color: var(--vscode-foreground, #cccccc);
      background: var(--vscode-editor-background, #1e1e1e);
    }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 12px;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--vscode-panel-border, #333);
    }
    h1 {
      margin: 0;
      font-size: 15px;
      font-weight: 600;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    h2 {
      margin: 18px 0 8px;
      font-size: 13px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--vscode-descriptionForeground, #999);
    }
    .meta {
      font-size: 12px;
      color: var(--vscode-descriptionForeground, #999);
    }
    .toolbar {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    button {
      background: var(--vscode-button-background, #0e639c);
      color: var(--vscode-button-foreground, #fff);
      border: none;
      padding: 5px 10px;
      border-radius: 3px;
      cursor: pointer;
      font-size: 12px;
    }
    button:hover:not(:disabled) {
      background: var(--vscode-button-hoverBackground, #1177bb);
    }
    button.secondary {
      background: var(--vscode-button-secondaryBackground, #3a3d41);
      color: var(--vscode-button-secondaryForeground, #fff);
    }
    button.secondary:hover:not(:disabled) {
      background: var(--vscode-button-secondaryHoverBackground, #45494e);
    }
    button:disabled {
      opacity: 0.45;
      cursor: default;
    }
    select, textarea, input[type="search"] {
      background: var(--vscode-input-background, #252526);
      color: var(--vscode-input-foreground, #cccccc);
      border: 1px solid var(--vscode-input-border, #3c3c3c);
      border-radius: 3px;
      font-family: inherit;
      font-size: 12px;
      padding: 4px 8px;
    }
    input[type="search"] {
      width: 190px;
    }
    .table-wrap {
      overflow: auto;
      border: 1px solid var(--vscode-panel-border, #333);
      border-radius: 3px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12px;
    }
    th, td {
      text-align: left;
      padding: 6px 10px;
      border-bottom: 1px solid var(--vscode-panel-border, #2d2d2d);
      border-right: 1px solid var(--vscode-panel-border, #2a2a2a);
      white-space: nowrap;
      max-width: 340px;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    th {
      position: sticky;
      top: 0;
      background: var(--vscode-editorWidget-background, #252526);
      font-weight: 600;
      z-index: 1;
    }
    th.sortable {
      cursor: pointer;
      user-select: none;
    }
    th.sortable:hover {
      background: var(--vscode-list-hoverBackground, #2a2d2e);
    }
    tr:hover td {
      background: var(--vscode-list-hoverBackground, #2a2d2e);
    }
    .null-val {
      color: var(--vscode-descriptionForeground, #888);
      font-style: italic;
    }
    .badge {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 3px;
      font-size: 11px;
      font-weight: 600;
      background: var(--vscode-badge-background, #4d4d4d);
      color: var(--vscode-badge-foreground, #fff);
    }
    .badge.pk {
      background: #2b5b84;
      color: #e6f3ff;
    }
    .badge.uni {
      background: #5b4b2b;
      color: #fff3d6;
    }
    .error-box {
      padding: 10px 12px;
      border-radius: 3px;
      border: 1px solid var(--vscode-inputValidation-errorBorder, #be1100);
      background: var(--vscode-inputValidation-errorBackground, #5a1d1d);
      color: var(--vscode-errorForeground, #f48771);
      font-family: var(--vscode-editor-font-family, monospace);
      white-space: pre-wrap;
      margin-top: 10px;
    }
    .empty-state {
      padding: 24px;
      text-align: center;
      color: var(--vscode-descriptionForeground, #888);
    }
    pre.ddl {
      margin: 0;
      padding: 12px;
      overflow: auto;
      border: 1px solid var(--vscode-panel-border, #333);
      border-radius: 3px;
      background: var(--vscode-textCodeBlock-background, #181818);
      font-family: var(--vscode-editor-font-family, Consolas, monospace);
      font-size: 12px;
      line-height: 1.5;
    }
  `;
}
