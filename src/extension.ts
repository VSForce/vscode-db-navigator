import * as vscode from 'vscode';
import * as crypto from 'crypto';
import * as path from 'path';
import { ConnectionManager } from './db/connectionManager';
import { buildDefaultSelectQuery } from './db/sqlUtils';
import { DbTreeItem, DbTreeProvider } from './views/dbTreeProvider';
import { TablePanel } from './views/tablePanel';
import { SchemaPanel } from './views/schemaPanel';
import { QueryPanel } from './views/queryPanel';
import { ConnectionConfig, DbDialect } from './types';

async function promptForSqliteConnection(manager: ConnectionManager): Promise<boolean> {
  const picked = await vscode.window.showOpenDialog({
    title: 'Select SQLite Database File',
    canSelectMany: false,
    filters: {
      'SQLite Databases': ['db', 'sqlite', 'sqlite3', 's3db'],
      'All Files': ['*']
    }
  });
  if (!picked || picked.length === 0) {
    return false;
  }

  const filePath = picked[0].fsPath;
  const defaultName = path.basename(filePath, path.extname(filePath)) || 'sqlite-db';
  const name = await vscode.window.showInputBox({
    title: 'DB Navigator: Add SQLite Connection',
    prompt: 'Connection label',
    value: defaultName,
    ignoreFocusOut: true
  });
  if (!name) {
    return false;
  }

  const config: ConnectionConfig = {
    id: crypto.randomUUID(),
    name: name.trim(),
    dialect: 'sqlite',
    filePath
  };

  try {
    await manager.testConnection(config, '');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const choice = await vscode.window.showWarningMessage(
      `Could not open SQLite file (${msg}). Save anyway?`,
      'Save Anyway',
      'Cancel'
    );
    if (choice !== 'Save Anyway') {
      return false;
    }
  }

  await manager.saveConnection(config);
  vscode.window.showInformationMessage(`Saved SQLite connection "${config.name}".`);
  return true;
}

async function promptForNetworkConnection(
  manager: ConnectionManager,
  dialect: 'mysql' | 'postgres'
): Promise<boolean> {
  const label = dialect === 'postgres' ? 'PostgreSQL' : 'MySQL';
  const defaultPort = dialect === 'postgres' ? '5432' : '3306';
  const defaultUser = dialect === 'postgres' ? 'postgres' : 'root';

  const name = await vscode.window.showInputBox({
    title: `DB Navigator: Add ${label} Connection (1/6)`,
    prompt: 'Connection label',
    placeHolder: `local-${dialect}`,
    ignoreFocusOut: true
  });
  if (!name) {
    return false;
  }

  const host = await vscode.window.showInputBox({
    title: `DB Navigator: Add ${label} Connection (2/6)`,
    prompt: 'Host',
    value: '127.0.0.1',
    ignoreFocusOut: true
  });
  if (!host) {
    return false;
  }

  const portStr = await vscode.window.showInputBox({
    title: `DB Navigator: Add ${label} Connection (3/6)`,
    prompt: 'Port',
    value: defaultPort,
    validateInput: (v) => (/^\d+$/.test(v) ? undefined : 'Enter a valid port number'),
    ignoreFocusOut: true
  });
  if (!portStr) {
    return false;
  }

  const user = await vscode.window.showInputBox({
    title: `DB Navigator: Add ${label} Connection (4/6)`,
    prompt: 'Username',
    value: defaultUser,
    ignoreFocusOut: true
  });
  if (!user) {
    return false;
  }

  const password = await vscode.window.showInputBox({
    title: `DB Navigator: Add ${label} Connection (5/6)`,
    prompt: 'Password (stored in VS Code SecretStorage)',
    password: true,
    ignoreFocusOut: true
  });
  if (password === undefined) {
    return false;
  }

  const database = await vscode.window.showInputBox({
    title: `DB Navigator: Add ${label} Connection (6/6)`,
    prompt: dialect === 'postgres'
      ? 'Database name (defaults to "postgres")'
      : 'Default database (leave blank to browse all)',
    value: dialect === 'postgres' ? 'postgres' : '',
    placeHolder: dialect === 'postgres' ? 'postgres' : 'optional',
    ignoreFocusOut: true
  });
  if (database === undefined) {
    return false;
  }

  const config: ConnectionConfig = {
    id: crypto.randomUUID(),
    name: name.trim(),
    dialect,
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
  vscode.window.showInformationMessage(`Saved ${label} connection "${config.name}".`);
  return true;
}

async function promptForConnection(manager: ConnectionManager): Promise<boolean> {
  const engine = await vscode.window.showQuickPick<vscode.QuickPickItem & { dialect: DbDialect }>(
    [
      { label: 'MySQL / MariaDB', description: 'Connect over TCP (default port 3306)', dialect: 'mysql' },
      { label: 'PostgreSQL', description: 'Connect over TCP (default port 5432)', dialect: 'postgres' },
      { label: 'SQLite', description: 'Open a local .db / .sqlite file', dialect: 'sqlite' }
    ],
    { title: 'DB Navigator: Select Database Engine', placeHolder: 'Choose database type' }
  );

  if (!engine) {
    return false;
  }

  if (engine.dialect === 'sqlite') {
    return promptForSqliteConnection(manager);
  }
  return promptForNetworkConnection(manager, engine.dialect);
}

async function pickConnection(manager: ConnectionManager): Promise<ConnectionConfig | undefined> {
  const list = manager.getConnections();
  if (list.length === 0) {
    vscode.window.showInformationMessage('No saved database connections. Add one from the DB Navigator sidebar.');
    return undefined;
  }
  if (list.length === 1) {
    return list[0];
  }

  const picked = await vscode.window.showQuickPick(
    list.map((c) => ({
      label: c.name,
      description: c.dialect === 'sqlite'
        ? `SQLite · ${c.filePath ?? 'in-memory'}`
        : `${c.dialect.toUpperCase()} · ${c.user}@${c.host}:${c.port}${c.database ? '/' + c.database : ''}`,
      config: c
    })),
    { placeHolder: 'Select a database connection' }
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
        database = picked.dialect === 'sqlite' ? 'main' : picked.database;
      }

      const cfg = connectionManager.getConnectionById(connectionId);
      const dialect = cfg?.dialect ?? 'mysql';
      const initialSql = item?.table && database
        ? buildDefaultSelectQuery(database, item.table, dialect, 50)
        : '';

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

      const db = picked.dialect === 'sqlite' ? 'main' : picked.database;
      await QueryPanel.open(connectionManager, picked.id, db, selection, true);
    })
  );
}

export function deactivate(): void {
  // connectionManager is disposed via context.subscriptions
}
