import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import * as vscode from 'vscode';
import { ConnectionManager } from '../src/db/connectionManager';
import { SqliteDriver } from '../src/db/drivers/sqliteDriver';

const tempFiles: string[] = [];

function createMockContext(initialState: Record<string, unknown> = {}) {
  const state = new Map<string, unknown>(Object.entries(initialState));
  const secrets = new Map<string, string>();

  const context = {
    globalState: {
      get: <T>(key: string, defaultValue?: T): T =>
        (state.has(key) ? state.get(key) : defaultValue) as T,
      update: async (key: string, value: unknown): Promise<void> => {
        state.set(key, value);
      }
    },
    secrets: {
      get: async (key: string) => secrets.get(key),
      store: async (key: string, value: string) => {
        secrets.set(key, value);
      },
      delete: async (key: string) => {
        secrets.delete(key);
      }
    }
  } as unknown as vscode.ExtensionContext;

  return { context, secrets };
}

afterEach(() => {
  while (tempFiles.length > 0) {
    const file = tempFiles.pop()!;
    if (fs.existsSync(file)) {
      fs.unlinkSync(file);
    }
  }
});

describe('ConnectionManager', () => {
  it('normalizes legacy saved connections without dialect to mysql', () => {
    const { context } = createMockContext({
      'dbNavigator.connections': [
        { id: 'legacy-1', name: 'old-mysql', host: '127.0.0.1', port: 3306, user: 'root' }
      ]
    });

    const manager = new ConnectionManager(context);
    const conns = manager.getConnections();
    expect(conns).toHaveLength(1);
    expect(conns[0].dialect).toBe('mysql');
  });

  it('stores and removes passwords via SecretStorage and evicts stale drivers on update', async () => {
    const dbFile = path.join(os.tmpdir(), `db-nav-cm-${Date.now()}.sqlite`);
    tempFiles.push(dbFile);

    const seed = await SqliteDriver.open(dbFile);
    await seed.executeQuery('CREATE TABLE items (id INTEGER PRIMARY KEY, title TEXT)');
    await seed.close();

    const { context, secrets } = createMockContext();
    const manager = new ConnectionManager(context);

    await manager.saveConnection(
      { id: 's1', name: 'local-sqlite', dialect: 'sqlite', filePath: dbFile },
      'unused-pw'
    );
    expect(secrets.get('dbNavigator.pw.s1')).toBe('unused-pw');

    // Test saved connection + open driver
    await expect(manager.testSavedConnection('s1')).resolves.toBeUndefined();
    const driver = await manager.getDriver('s1');
    expect(driver.dialect).toBe('sqlite');
    expect(manager.isConnected('s1')).toBe(true);

    // Updating the saved config should close/evict the cached driver
    await manager.saveConnection({
      id: 's1',
      name: 'renamed-sqlite',
      dialect: 'sqlite',
      filePath: dbFile
    });
    expect(manager.isConnected('s1')).toBe(false);
    expect(manager.getConnectionById('s1')?.name).toBe('renamed-sqlite');

    await manager.removeConnection('s1');
    expect(manager.getConnections()).toEqual([]);
    expect(secrets.has('dbNavigator.pw.s1')).toBe(false);
  });
});
