import { describe, expect, it, vi } from 'vitest';
import { MySqlClient, QueryExecutor } from '../src/db/mysqlClient';

function createMockExecutor(
  handler: (sql: string, values?: unknown[]) => [unknown, unknown]
): QueryExecutor {
  return {
    query: vi.fn(async (sql: string, values?: unknown[]) => handler(sql, values))
  };
}

describe('MySqlClient', () => {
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

    const client = new MySqlClient(executor);
    expect(await client.listDatabases()).toEqual(['analytics', 'shop_prod']);
    expect(await client.listDatabases(true)).toEqual([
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

    const client = new MySqlClient(executor);
    const schema = await client.getTableSchema('shop', 'orders');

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

  it('handles SELECT queries and returns column names', async () => {
    const executor = createMockExecutor(() => [
      [{ id: 1, email: 'dev@example.com' }],
      [{ name: 'id' }, { name: 'email' }]
    ]);

    const client = new MySqlClient(executor);
    const res = await client.executeQuery('SELECT id, email FROM users LIMIT 1', 'shop');

    expect(res.isSelect).toBe(true);
    expect(res.columns).toEqual(['id', 'email']);
    expect(res.rows).toHaveLength(1);
  });

  it('handles INSERT/UPDATE ResultSetHeader without crashing', async () => {
    const executor = createMockExecutor(() => [
      { affectedRows: 3, insertId: 42 },
      undefined
    ]);

    const client = new MySqlClient(executor);
    const res = await client.executeQuery("UPDATE users SET active = 1 WHERE role = 'beta'");

    expect(res.isSelect).toBe(false);
    expect(res.affectedRows).toBe(3);
    expect(res.insertId).toBe(42);
    expect(res.rows).toEqual([]);
  });

  it('rejects empty SQL queries', async () => {
    const executor = createMockExecutor(() => [[], []]);
    const client = new MySqlClient(executor);
    await expect(client.executeQuery('   ')).rejects.toThrow('Query cannot be empty.');
  });
});
