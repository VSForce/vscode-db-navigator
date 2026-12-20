import * as vscode from 'vscode';
import { ConnectionManager } from './db/connectionManager';
import { getErrorMessage } from './db/drivers/driverUtils';
import { buildDefaultSelectQuery, qualifyTable } from './db/sqlUtils';
import { pickConnection, promptEditConnection, promptForConnection } from './views/connectionPrompts';
import { DbTreeItem, DbTreeProvider } from './views/dbTreeProvider';
import { QueryPanel } from './views/queryPanel';
import { SchemaPanel } from './views/schemaPanel';
import { TablePanel } from './views/tablePanel';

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
    vscode.commands.registerCommand('dbNavigator.editConnection', async (item?: DbTreeItem) => {
      if (!item?.connectionId) {
        return;
      }
      const updated = await promptEditConnection(connectionManager, item.connectionId);
      if (updated) {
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
        TablePanel.closeForConnection(item.connectionId);
        await connectionManager.removeConnection(item.connectionId);
        treeProvider.refresh();
      }
    }),
    vscode.commands.registerCommand('dbNavigator.testConnection', async (item?: DbTreeItem) => {
      if (!item?.connectionId) {
        return;
      }
      try {
        await vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: `Testing "${item.label}"...` },
          () => connectionManager.testSavedConnection(item.connectionId!)
        );
        vscode.window.showInformationMessage(`Connection "${item.label}" succeeded.`);
      } catch (err) {
        vscode.window.showErrorMessage(`Connection "${item.label}" failed: ${getErrorMessage(err)}`);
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
    vscode.commands.registerCommand('dbNavigator.copyTableName', async (item?: DbTreeItem) => {
      if (!item?.connectionId || !item.database || !item.table) {
        return;
      }
      const cfg = connectionManager.getConnectionById(item.connectionId);
      const qualified = qualifyTable(item.database, item.table, cfg?.dialect ?? 'mysql');
      await vscode.env.clipboard.writeText(qualified);
      vscode.window.setStatusBarMessage(`DB Navigator: Copied ${qualified}`, 2000);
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
