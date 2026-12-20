import * as vscode from 'vscode';
import * as crypto from 'crypto';
import { ConnectionManager } from './db/connectionManager';
import { DbTreeItem, DbTreeProvider } from './views/dbTreeProvider';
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
    })
  );
}

export function deactivate(): void {
  // connectionManager is disposed via context.subscriptions
}
