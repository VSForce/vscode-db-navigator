import * as vscode from 'vscode';
import * as crypto from 'crypto';
import { ConnectionManager } from './db/connectionManager';
import { DbTreeItem, DbTreeProvider } from './views/dbTreeProvider';
import { TablePanel } from './views/tablePanel';
import { SchemaPanel } from './views/schemaPanel';
import { QueryPanel } from './views/queryPanel';
import { ConnectionConfig } from './types';

async function promptForConnection(manager: ConnectionManager): Promise<boolean> {
  const name = await vscode.window.showInputBox({
    title: 'DB Navigator: Add MySQL Connection (1/6)',
    prompt: 'Connection label',
    placeHolder: 'local-dev',
    ignoreFocusOut: true
  });
  if (!name) {
    return false;
  }

  const host = await vscode.window.showInputBox({
    title: 'DB Navigator: Add MySQL Connection (2/6)',
    prompt: 'Host',
    value: '127.0.0.1',
    ignoreFocusOut: true
  });
  if (!host) {
    return false;
  }

  const portStr = await vscode.window.showInputBox({
    title: 'DB Navigator: Add MySQL Connection (3/6)',
    prompt: 'Port',
    value: '3306',
    validateInput: (v) => (/^\d+$/.test(v) ? undefined : 'Enter a valid port number'),
    ignoreFocusOut: true
  });
  if (!portStr) {
    return false;
  }

  const user = await vscode.window.showInputBox({
    title: 'DB Navigator: Add MySQL Connection (4/6)',
    prompt: 'Username',
    value: 'root',
    ignoreFocusOut: true
  });
  if (!user) {
    return false;
  }

  const password = await vscode.window.showInputBox({
    title: 'DB Navigator: Add MySQL Connection (5/6)',
    prompt: 'Password (stored in VS Code SecretStorage)',
    password: true,
    ignoreFocusOut: true
  });
  if (password === undefined) {
    return false;
  }

  const database = await vscode.window.showInputBox({
    title: 'DB Navigator: Add MySQL Connection (6/6)',
    prompt: 'Default database (leave blank to browse all)',
    placeHolder: 'optional',
    ignoreFocusOut: true
  });
  if (database === undefined) {
    return false;
  }

  const config: ConnectionConfig = {
    id: crypto.randomUUID(),
    name: name.trim(),
    host: host.trim(),
    port: Number(portStr),
    user: user.trim(),
    database: database.trim() || undefined
  };

  try {
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Testing ${config.name}...` },
      async () => {
        await manager.testConnection(config, password);
      }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const choice = await vscode.window.showWarningMessage(
      `Connection test failed (${msg}). Save anyway?`,
      'Save Anyway',
      'Cancel'
    );
    if (choice !== 'Save Anyway') {
      return false;
    }
  }

  await manager.saveConnection(config, password);
  vscode.window.showInformationMessage(`Saved MySQL connection "${config.name}".`);
  return true;
}

async function pickConnection(manager: ConnectionManager): Promise<ConnectionConfig | undefined> {
  const list = manager.getConnections();
  if (list.length === 0) {
    vscode.window.showInformationMessage('No saved MySQL connections. Add one from the DB Navigator sidebar.');
    return undefined;
  }
  if (list.length === 1) {
    return list[0];
  }

  const picked = await vscode.window.showQuickPick(
    list.map((c) => ({
      label: c.name,
      description: `${c.user}@${c.host}:${c.port}${c.database ? '/' + c.database : ''}`,
      config: c
    })),
    { placeHolder: 'Select a MySQL connection' }
  );
  return picked?.config;
}

export function activate(context: vscode.ExtensionContext): void {
  const connectionManager = new ConnectionManager(context);
  const treeProvider = new DbTreeProvider(connectionManager);

  const treeView = vscode.window.createTreeView('dbNavigator.explorer', {
    treeDataProvider: treeProvider,
    showCollapseAll: true
  });

  context.subscriptions.push(
    connectionManager,
    treeView,
    vscode.commands.registerCommand('dbNavigator.addConnection', async () => {
      const added = await promptForConnection(connectionManager);
      if (added) {
        treeProvider.refresh();
      }
    }),
    vscode.commands.registerCommand('dbNavigator.refresh', () => {
      treeProvider.refresh();
    }),
    vscode.commands.registerCommand('dbNavigator.removeConnection', async (item?: DbTreeItem) => {
      if (!item?.connectionId) {
        return;
      }
      const confirm = await vscode.window.showWarningMessage(
        `Remove connection "${item.label}"?`,
        { modal: true },
        'Remove'
      );
      if (confirm === 'Remove') {
        await connectionManager.removeConnection(item.connectionId);
        treeProvider.refresh();
      }
    }),
    vscode.commands.registerCommand('dbNavigator.disconnect', async (item?: DbTreeItem) => {
      if (!item?.connectionId) {
        return;
      }
      await connectionManager.disconnect(item.connectionId);
      treeProvider.refresh();
    }),
    vscode.commands.registerCommand('dbNavigator.previewTable', async (item?: DbTreeItem) => {
      if (!item?.connectionId || !item.database || !item.table) {
        return;
      }
      await TablePanel.show(connectionManager, item.connectionId, item.database, item.table);
    }),
    vscode.commands.registerCommand('dbNavigator.inspectSchema', async (item?: DbTreeItem) => {
      if (!item?.connectionId || !item.database || !item.table) {
        return;
      }
      await SchemaPanel.show(connectionManager, item.connectionId, item.database, item.table);
    }),
    vscode.commands.registerCommand('dbNavigator.newQuery', async (item?: DbTreeItem) => {
      let connectionId = item?.connectionId;
      let database = item?.database;

      if (!connectionId) {
        const picked = await pickConnection(connectionManager);
        if (!picked) {
          return;
        }
        connectionId = picked.id;
        database = picked.database;
      }

      const initialSql = item?.table ? `SELECT * FROM \`${item.table}\` LIMIT 50;` : '';
      await QueryPanel.open(connectionManager, connectionId, database, initialSql, false);
    }),
    vscode.commands.registerCommand('dbNavigator.runSelection', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        return;
      }
      const selection = editor.selection.isEmpty
        ? editor.document.getText()
        : editor.document.getText(editor.selection);

      if (!selection.trim()) {
        vscode.window.showWarningMessage('No SQL text selected.');
        return;
      }

      const picked = await pickConnection(connectionManager);
      if (!picked) {
        return;
      }

      await QueryPanel.open(connectionManager, picked.id, picked.database, selection, true);
    })
  );
}

export function deactivate(): void {
  // connectionManager is disposed via context.subscriptions
}
