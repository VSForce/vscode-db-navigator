import { describe, expect, it, vi } from 'vitest';
import { PgExecutor, PgQueryResultLike, PostgresDriver } from '../src/db/drivers/postgresDriver';

function createPgMock(handler: (sql: string, values?: unknown[]) => PgQueryResultLike): PgExecutor {
  return {
    query: vi.fn(async (sql: string, values?: unknown[]) => handler(sql, values))
  };
}

describe('PostgresDriver', () => {
  it('filters out pg system schemas by default', async () => {
    const exec = createPgMock(() => ({
      rows: [
        { schema_name: 'information_schema' },
        { schema_name: 'pg_catalog' },
        { schema_name: 'pg_temp_1' },
        { schema_name: 'public' },
        { schema_name: 'billing' }
      ]
    }));

    const driver = new PostgresDriver(exec);
    expect(await driver.listDatabases()).toEqual(['public', 'billing']);
  });

  it('inspects schema, indexes, foreign keys, and builds CREATE TABLE DDL', async () => {
    const exec = createPgMock((sql) => {
      if (sql.includes('FROM information_schema.columns')) {
        return {
          rows: [
            {
              column_name: 'id',
              data_type: 'bigint',
              udt_name: 'int8',
              character_maximum_length: null,
              is_nullable: 'NO',
              column_default: null,
              is_identity: 'YES'
            },
            {
              column_name: 'email',
              data_type: 'character varying',
              udt_name: 'varchar',
              character_maximum_length: 120,
              is_nullable: 'NO',
              column_default: null,
              is_identity: 'NO'
            }
          ]
        };
      }
      if (sql.includes("constraint_type IN ('PRIMARY KEY', 'UNIQUE')")) {
        return {
          rows: [
            { column_name: 'id', constraint_type: 'PRIMARY KEY' },
            { column_name: 'email', constraint_type: 'UNIQUE' }
          ]
        };
      }
      if (sql.includes('FROM pg_namespace n')) {
        return {
          rows: [
            { index_name: 'users_pkey', is_unique: true, index_type: 'btree', columns: ['id'] },
            { index_name: 'users_email_key', is_unique: true, index_type: 'btree', columns: '{email}' }
          ]
        };
      }
      if (sql.includes("constraint_type = 'FOREIGN KEY'")) {
        return { rows: [] };
      }
      return { rows: [] };
    });

    const driver = new PostgresDriver(exec);
    const schema = await driver.getTableSchema('public', 'users');

    expect(schema.columns[0].key).toBe('PRI');
    expect(schema.columns[0].extra).toBe('IDENTITY');
    expect(schema.columns[1].key).toBe('UNI');
    expect(schema.columns[1].columnType).toBe('character varying(120)');
    expect(schema.indexes).toEqual([
      { name: 'users_pkey', columns: ['id'], unique: true, type: 'BTREE' },
      { name: 'users_email_key', columns: ['email'], unique: true, type: 'BTREE' }
    ]);
    expect(schema.createSql).toContain('CREATE TABLE "public"."users"');
    expect(schema.createSql).toContain('PRIMARY KEY ("id")');
  });

  it('handles SELECT and UPDATE queries cleanly', async () => {
    const exec = createPgMock((sql) => {
      if (sql.startsWith('SELECT')) {
        return {
          command: 'SELECT',
          fields: [{ name: 'id' }, { name: 'name' }],
          rows: [{ id: 1, name: 'Ada' }]
        };
      }
      return { command: 'UPDATE', fields: [], rows: [], rowCount: 4 };
    });

    const driver = new PostgresDriver(exec);
    const sel = await driver.executeQuery('SELECT id, name FROM users', 'public');
    expect(sel.isSelect).toBe(true);
    expect(sel.rows).toHaveLength(1);

    const upd = await driver.executeQuery("UPDATE users SET active = true");
    expect(upd.isSelect).toBe(false);
    expect(upd.affectedRows).toBe(4);
  });

  it('acquires a dedicated pooled client for SET search_path + query and always releases it', async () => {
    const calls: string[] = [];
    const release = vi.fn();
    const client = {
      query: vi.fn(async (sql: string) => {
        calls.push(sql);
        if (sql.includes('BOOM')) {
          throw new Error('relation does not exist');
        }
        return { command: 'SELECT', fields: [{ name: 'x' }], rows: [{ x: 1 }] };
      }),
      release
    };
    const pool: PgExecutor = {
      query: vi.fn(),
      connect: vi.fn(async () => client)
    };

    const driver = new PostgresDriver(pool);
    const res = await driver.executeQuery('SELECT 1 AS x', 'analytics');
    expect(res.rows).toEqual([{ x: 1 }]);
    expect(calls).toEqual(['SET search_path TO "analytics", public', 'SELECT 1 AS x']);
    expect(release).toHaveBeenCalledTimes(1);

    await expect(driver.executeQuery('SELECT BOOM', 'analytics')).rejects.toThrow('relation does not exist');
    expect(release).toHaveBeenCalledTimes(2);
  });
});
