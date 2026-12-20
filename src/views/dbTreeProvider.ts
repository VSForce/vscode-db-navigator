import * as vscode from 'vscode';
import * as path from 'path';
import { ConnectionManager } from '../db/connectionManager';
import { getErrorMessage } from '../db/drivers/driverUtils';
import { ColumnInfo, ConnectionConfig, DbDialect, TableSummary } from '../types';

export type DbNodeKind = 'connection' | 'database' | 'table' | 'column' | 'info';

const DIALECT_LABELS: Record<DbDialect, string> = {
  mysql: 'MySQL',
  postgres: 'PostgreSQL',
  sqlite: 'SQLite'
};

export class DbTreeItem extends vscode.TreeItem {
  constructor(
    public readonly kind: DbNodeKind,
    label: string,
    collapsibleState: vscode.TreeItemCollapsibleState,
    public readonly connectionId?: string,
    public readonly database?: string,
    public readonly table?: string,
    public readonly columnInfo?: ColumnInfo
  ) {
    super(label, collapsibleState);
    this.contextValue = kind;
  }
}

export class DbTreeProvider implements vscode.TreeDataProvider<DbTreeItem> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<DbTreeItem | undefined | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(private readonly connections: ConnectionManager) {}

  refresh(element?: DbTreeItem): void {
    this._onDidChangeTreeData.fire(element);
  }

  getTreeItem(element: DbTreeItem): vscode.TreeItem {
    return element;
  }

  async getChildren(element?: DbTreeItem): Promise<DbTreeItem[]> {
    if (!element) {
      return this.getConnectionItems();
    }

    try {
      if (element.kind === 'connection' && element.connectionId) {
        return await this.getDatabaseItems(element.connectionId);
      }
      if (element.kind === 'database' && element.connectionId && element.database) {
        return await this.getTableItems(element.connectionId, element.database);
      }
      if (element.kind === 'table' && element.connectionId && element.database && element.table) {
        return await this.getColumnItems(element.connectionId, element.database, element.table);
      }
    } catch (err) {
      const errItem = new DbTreeItem('info', `Error: ${getErrorMessage(err)}`, vscode.TreeItemCollapsibleState.None);
      errItem.iconPath = new vscode.ThemeIcon('error');
      return [errItem];
    }

    return [];
  }

  private getConnectionItems(): DbTreeItem[] {
    const saved = this.connections.getConnections();
    if (saved.length === 0) {
      const empty = new DbTreeItem(
        'info',
        'No database connections yet. Click + to add one.',
        vscode.TreeItemCollapsibleState.None
      );
      empty.iconPath = new vscode.ThemeIcon('info');
      return [empty];
    }

    return saved.map((cfg: ConnectionConfig) => {
      const connected = this.connections.isConnected(cfg.id);
      const dialectLabel = DIALECT_LABELS[cfg.dialect] ?? 'MySQL';
      const item = new DbTreeItem(
        'connection',
        cfg.name,
        vscode.TreeItemCollapsibleState.Collapsed,
        cfg.id,
        cfg.dialect === 'sqlite' ? 'main' : cfg.database
      );

      if (cfg.dialect === 'sqlite') {
        item.description = `${dialectLabel} · ${cfg.filePath ? path.basename(cfg.filePath) : 'in-memory'}`;
        item.tooltip = `${dialectLabel}: ${cfg.filePath ?? 'in-memory'}`;
      } else {
        item.description = `${dialectLabel} · ${cfg.host}:${cfg.port}`;
        item.tooltip = `${dialectLabel}: ${cfg.user}@${cfg.host}:${cfg.port}${cfg.database ? '/' + cfg.database : ''}`;
      }

      item.iconPath = new vscode.ThemeIcon(
        connected ? 'database' : 'plug',
        connected ? new vscode.ThemeColor('charts.green') : undefined
      );
      item.contextValue = connected ? 'connection-connected' : 'connection';
      return item;
    });
  }

  private async getDatabaseItems(connectionId: string): Promise<DbTreeItem[]> {
    const driver = await this.connections.getDriver(connectionId);
    const config = this.connections.getConnectionById(connectionId);

    // For MySQL with a pinned default database, show that database directly.
    // For PostgreSQL, list schemas (public, etc.) inside the connected database.
    // For SQLite, list 'main'.
    const dbs = config?.dialect === 'mysql' && config.database
      ? [config.database]
      : await driver.listDatabases(false);

    if (dbs.length === 0) {
      return [new DbTreeItem('info', 'No databases or schemas found', vscode.TreeItemCollapsibleState.None)];
    }

    return dbs.map((dbName) => {
      const item = new DbTreeItem(
        'database',
        dbName,
        vscode.TreeItemCollapsibleState.Collapsed,
        connectionId,
        dbName
      );
      item.iconPath = new vscode.ThemeIcon('symbol-namespace');
      return item;
    });
  }

  private async getTableItems(connectionId: string, database: string): Promise<DbTreeItem[]> {
    const driver = await this.connections.getDriver(connectionId);
    const tables = await driver.listTables(database);

    if (tables.length === 0) {
      return [new DbTreeItem('info', 'No tables', vscode.TreeItemCollapsibleState.None)];
    }

    return tables.map((tbl: TableSummary) => {
      const item = new DbTreeItem(
        'table',
        tbl.name,
        vscode.TreeItemCollapsibleState.Collapsed,
        connectionId,
        database,
        tbl.name
      );
      item.description = tbl.rowCount > 0 ? `~${tbl.rowCount} rows` : '';
      item.tooltip = `${database}.${tbl.name}${tbl.engine ? ` (${tbl.engine})` : ''}`;
      item.iconPath = new vscode.ThemeIcon('table');
      item.command = {
        command: 'dbNavigator.previewTable',
        title: 'Preview Table Data',
        arguments: [item]
      };
      return item;
    });
  }

  private async getColumnItems(
    connectionId: string,
    database: string,
    table: string
  ): Promise<DbTreeItem[]> {
    const driver = await this.connections.getDriver(connectionId);
    const columns = await driver.getColumns(database, table);

    return columns.map((col) => {
      const item = new DbTreeItem(
        'column',
        col.name,
        vscode.TreeItemCollapsibleState.None,
        connectionId,
        database,
        table,
        col
      );
      const flags = [col.columnType, col.nullable ? 'NULL' : 'NOT NULL'];
      if (col.key === 'PRI') {
        flags.unshift('PK');
      } else if (col.key === 'UNI') {
        flags.unshift('UQ');
      }
      item.description = flags.join(' · ');
      item.iconPath = new vscode.ThemeIcon(col.key === 'PRI' ? 'key' : 'symbol-field');
      return item;
    });
  }
}
