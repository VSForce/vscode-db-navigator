import * as vscode from 'vscode';
import * as crypto from 'crypto';
import * as path from 'path';
import { ConnectionManager } from '../db/connectionManager';
import { getErrorMessage } from '../db/drivers/driverUtils';
import { ConnectionConfig, DbDialect } from '../types';

async function confirmSaveOnFailure(reason: string, actionLabel: string): Promise<boolean> {
  const choice = await vscode.window.showWarningMessage(
    `${actionLabel} (${reason}). Save anyway?`,
    'Save Anyway',
    'Cancel'
  );
  return choice === 'Save Anyway';
}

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
    if (!(await confirmSaveOnFailure(getErrorMessage(err), 'Could not open SQLite file'))) {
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
      () => manager.testConnection(config, password)
    );
  } catch (err) {
    if (!(await confirmSaveOnFailure(getErrorMessage(err), 'Connection test failed'))) {
      return false;
    }
  }

  await manager.saveConnection(config, password);
  vscode.window.showInformationMessage(`Saved ${label} connection "${config.name}".`);
  return true;
}

export async function promptForConnection(manager: ConnectionManager): Promise<boolean> {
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
  return engine.dialect === 'sqlite'
    ? promptForSqliteConnection(manager)
    : promptForNetworkConnection(manager, engine.dialect);
}

export async function pickConnection(manager: ConnectionManager): Promise<ConnectionConfig | undefined> {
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
