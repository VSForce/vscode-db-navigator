import { describe, expect, it, vi } from 'vitest';
import { DbTreeItem, DbTreeProvider } from '../src/views/dbTreeProvider';
import { ConnectionManager } from '../src/db/connectionManager';
import { TreeItemCollapsibleState } from './mocks/vscode';

describe('DbTreeProvider', () => {
  it('shows a helpful placeholder when no connections are saved', async () => {
    const fakeManager = {
      getConnections: () => [],
      isConnected: () => false
    } as unknown as ConnectionManager;

    const provider = new DbTreeProvider(fakeManager);
    const roots = await provider.getChildren();

    expect(roots).toHaveLength(1);
    expect(roots[0].kind).toBe('info');
    expect(roots[0].label).toContain('No database connections yet');
  });

  it('displays dialect labels for MySQL, PostgreSQL, and SQLite connections and loads tables', async () => {
    const fakeDriver = {
      dialect: 'sqlite',
      listDatabases: vi.fn(async () => ['main']),
      listTables: vi.fn(async () => [
        { name: 'orders', engine: 'SQLite', rowCount: 120, comment: '' },
        { name: 'users', engine: 'SQLite', rowCount: 45, comment: '' }
      ])
    };

    const fakeManager = {
      getConnections: () => [
        { id: 'c1', name: 'local-mysql', dialect: 'mysql', host: '127.0.0.1', port: 3306, user: 'root' },
        { id: 'c2', name: 'analytics-pg', dialect: 'postgres', host: '127.0.0.1', port: 5432, user: 'postgres' },
        { id: 'c3', name: 'app-sqlite', dialect: 'sqlite', filePath: '/data/app.sqlite' }
      ],
      isConnected: (id: string) => id === 'c3',
      getDriver: vi.fn(async () => fakeDriver)
    } as unknown as ConnectionManager;

    const provider = new DbTreeProvider(fakeManager);
    const roots = await provider.getChildren();
    expect(roots).toHaveLength(3);
    expect(roots[0].description).toBe('MySQL · 127.0.0.1:3306');
    expect(roots[1].description).toBe('PostgreSQL · 127.0.0.1:5432');
    expect(roots[2].description).toBe('SQLite · app.sqlite');
    expect(roots[2].contextValue).toBe('connection-connected');

    const dbNode = new DbTreeItem('database', 'main', TreeItemCollapsibleState.Collapsed, 'c3', 'main');
    const tables = await provider.getChildren(dbNode);
    expect(tables.map((t) => t.label)).toEqual(['orders', 'users']);
    expect(tables[0].command?.command).toBe('dbNavigator.previewTable');
  });
});
