import { describe, expect, it, vi } from 'vitest';
import { MySqlDriver, MySqlExecutor } from '../src/db/drivers/mysqlDriver';

function createMockExecutor(
  handler: (sql: string, values?: unknown[]) => [unknown, unknown]
): MySqlExecutor {
  return {
    query: vi.fn(async (sql: string, values?: unknown[]) => handler(sql, values))
  };
}

describe('MySqlDriver', () => {
  it('filters out MySQL system schemas by default', async () => {
    const executor = createMockExecutor(() => [
      [
        { Database: 'information_schema' },
        { Database: 'mysql' },
        { Database: 'shop_prod' },
        { Database: 'analytics' },
        { Database: 'sys' }
      ],
      []
    ]);

    const driver = new MySqlDriver(executor);
    expect(await driver.listDatabases()).toEqual(['analytics', 'shop_prod']);
    expect(await driver.listDatabases(true)).toEqual([
      'analytics',
      'information_schema',
      'mysql',
      'shop_prod',
      'sys'
    ]);
  });

  it('parses table schema including columns, composite indexes, foreign keys, and DDL', async () => {
    const executor = createMockExecutor((sql) => {
      if (sql.includes('INFORMATION_SCHEMA.COLUMNS')) {
        return [
          [
            {
              COLUMN_NAME: 'id',
              DATA_TYPE: 'bigint',
              COLUMN_TYPE: 'bigint unsigned',
              IS_NULLABLE: 'NO',
              COLUMN_DEFAULT: null,
              COLUMN_KEY: 'PRI',
              EXTRA: 'auto_increment',
              COLUMN_COMMENT: ''
            },
            {
              COLUMN_NAME: 'user_id',
              DATA_TYPE: 'bigint',
              COLUMN_TYPE: 'bigint unsigned',
              IS_NULLABLE: 'NO',
              COLUMN_DEFAULT: null,
              COLUMN_KEY: 'MUL',
              EXTRA: '',
              COLUMN_COMMENT: 'owner'
            }
          ],
          []
        ];
      }
      if (sql.includes('INFORMATION_SCHEMA.STATISTICS')) {
        return [
          [
            { INDEX_NAME: 'PRIMARY', COLUMN_NAME: 'id', NON_UNIQUE: 0, INDEX_TYPE: 'BTREE', SEQ_IN_INDEX: 1 },
            { INDEX_NAME: 'idx_user_created', COLUMN_NAME: 'user_id', NON_UNIQUE: 1, INDEX_TYPE: 'BTREE', SEQ_IN_INDEX: 1 },
            { INDEX_NAME: 'idx_user_created', COLUMN_NAME: 'created_at', NON_UNIQUE: 1, INDEX_TYPE: 'BTREE', SEQ_IN_INDEX: 2 }
          ],
          []
        ];
      }
      if (sql.includes('INFORMATION_SCHEMA.KEY_COLUMN_USAGE')) {
        return [
          [
            {
              CONSTRAINT_NAME: 'fk_orders_user',
              COLUMN_NAME: 'user_id',
              REFERENCED_TABLE_NAME: 'users',
              REFERENCED_COLUMN_NAME: 'id'
            }
          ],
          []
        ];
      }
      if (sql.startsWith('SHOW CREATE TABLE')) {
        return [[{ Table: 'orders', 'Create Table': 'CREATE TABLE `orders` (...)' }], []];
      }
      return [[], []];
    });

    const driver = new MySqlDriver(executor);
    const schema = await driver.getTableSchema('shop', 'orders');

    expect(schema.columns).toHaveLength(2);
    expect(schema.columns[0].key).toBe('PRI');
    expect(schema.indexes).toEqual([
      { name: 'PRIMARY', columns: ['id'], unique: true, type: 'BTREE' },
      { name: 'idx_user_created', columns: ['user_id', 'created_at'], unique: false, type: 'BTREE' }
    ]);
    expect(schema.foreignKeys).toEqual([
      {
        constraintName: 'fk_orders_user',
        columnName: 'user_id',
        referencedTable: 'users',
        referencedColumn: 'id'
      }
    ]);
    expect(schema.createSql).toContain('CREATE TABLE `orders`');
  });

  it('handles SELECT and non-SELECT ResultSetHeader queries', async () => {
    const selectExec = createMockExecutor(() => [
      [{ id: 1, email: 'dev@example.com' }],
      [{ name: 'id' }, { name: 'email' }]
    ]);
    const selectRes = await new MySqlDriver(selectExec).executeQuery('SELECT id, email FROM users LIMIT 1', 'shop');
    expect(selectRes.isSelect).toBe(true);
    expect(selectRes.columns).toEqual(['id', 'email']);

    const updateExec = createMockExecutor(() => [{ affectedRows: 3, insertId: 42 }, undefined]);
    const updateRes = await new MySqlDriver(updateExec).executeQuery("UPDATE users SET active = 1");
    expect(updateRes.isSelect).toBe(false);
    expect(updateRes.affectedRows).toBe(3);
    expect(updateRes.insertId).toBe(42);
  });

  it('rejects empty SQL queries', async () => {
    const driver = new MySqlDriver(createMockExecutor(() => [[], []]));
    await expect(driver.executeQuery('   ')).rejects.toThrow('Query cannot be empty.');
  });

  it('acquires a dedicated pooled connection for USE + query and always releases it', async () => {
    const calls: string[] = [];
    const release = vi.fn();
    const conn = {
      query: vi.fn(async (sql: string): Promise<[unknown, unknown]> => {
        calls.push(sql);
        if (sql.includes('FAIL')) {
          throw new Error('syntax error');
        }
        return [[{ ok: 1 }], [{ name: 'ok' }]];
      }),
      release
    };
    const pool: MySqlExecutor = {
      query: vi.fn(),
      getConnection: vi.fn(async () => conn)
    };

    const driver = new MySqlDriver(pool);
    const res = await driver.executeQuery('SELECT 1 AS ok', 'shop');
    expect(res.rows).toEqual([{ ok: 1 }]);
    expect(calls).toEqual(['USE `shop`', 'SELECT 1 AS ok']);
    expect(release).toHaveBeenCalledTimes(1);

    await expect(driver.executeQuery('SELECT FAIL', 'shop')).rejects.toThrow('syntax error');
    expect(release).toHaveBeenCalledTimes(2);
  });
});
