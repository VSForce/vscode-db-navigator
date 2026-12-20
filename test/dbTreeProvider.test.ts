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
    expect(roots[0].label).toContain('No MySQL connections yet');
  });

  it('lists saved connections and loads tables under a database node', async () => {
    const fakePool = {
      query: vi.fn(async () => [
        [
          { TABLE_NAME: 'orders', ENGINE: 'InnoDB', TABLE_ROWS: 120, TABLE_COMMENT: '' },
          { TABLE_NAME: 'users', ENGINE: 'InnoDB', TABLE_ROWS: 45, TABLE_COMMENT: '' }
        ],
        []
      ])
    };

    const fakeManager = {
      getConnections: () => [
        { id: 'c1', name: 'local-mysql', host: '127.0.0.1', port: 3306, user: 'root' }
      ],
      isConnected: () => true,
      getPool: vi.fn(async () => fakePool)
    } as unknown as ConnectionManager;

    const provider = new DbTreeProvider(fakeManager);
    const roots = await provider.getChildren();
    expect(roots).toHaveLength(1);
    expect(roots[0].label).toBe('local-mysql');
    expect(roots[0].contextValue).toBe('connection-connected');

    const dbNode = new DbTreeItem('database', 'shop', TreeItemCollapsibleState.Collapsed, 'c1', 'shop');
    const tables = await provider.getChildren(dbNode);
    expect(tables.map((t) => t.label)).toEqual(['orders', 'users']);
    expect(tables[0].command?.command).toBe('dbNavigator.previewTable');
  });
});
