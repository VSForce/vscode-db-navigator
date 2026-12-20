import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { SqliteDriver } from '../src/db/drivers/sqliteDriver';

const tempFiles: string[] = [];

afterEach(() => {
  while (tempFiles.length > 0) {
    const file = tempFiles.pop()!;
    if (fs.existsSync(file)) {
      fs.unlinkSync(file);
    }
  }
});

describe('SqliteDriver (real sql.js integration)', () => {
  it('creates tables, inspects schema/indexes/foreign keys, previews pages, and runs SQL', async () => {
    const driver = await SqliteDriver.open();
    try {
      await driver.executeQuery(`
        CREATE TABLE users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          email TEXT NOT NULL UNIQUE,
          bio TEXT
        );
      `);
      await driver.executeQuery(`
        CREATE TABLE orders (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL,
          amount INTEGER NOT NULL DEFAULT 0,
          FOREIGN KEY (user_id) REFERENCES users(id)
        );
      `);
      await driver.executeQuery(`CREATE INDEX idx_orders_user ON orders(user_id);`);
      await driver.executeQuery(`INSERT INTO users (email, bio) VALUES ('ada@dev.io', 'engineer'), ('grace@dev.io', NULL);`);
      await driver.executeQuery(`INSERT INTO orders (user_id, amount) VALUES (1, 1500), (1, 2400), (2, 900);`);

      expect(await driver.listDatabases()).toEqual(['main']);

      const tables = await driver.listTables();
      expect(tables.map((t) => t.name)).toEqual(['orders', 'users']);
      expect(tables.find((t) => t.name === 'orders')?.rowCount).toBe(3);

      const schema = await driver.getTableSchema('main', 'orders');
      expect(schema.columns.map((c) => c.name)).toEqual(['id', 'user_id', 'amount']);
      expect(schema.columns[0].key).toBe('PRI');
      expect(schema.indexes.some((i) => i.name === 'idx_orders_user' && i.columns[0] === 'user_id')).toBe(true);
      expect(schema.foreignKeys).toEqual([
        {
          constraintName: 'fk_orders_user_id',
          columnName: 'user_id',
          referencedTable: 'users',
          referencedColumn: 'id'
        }
      ]);
      expect(schema.createSql).toContain('CREATE TABLE orders');

      const page1 = await driver.previewTable('main', 'orders', 1, 2);
      expect(page1.totalRows).toBe(3);
      expect(page1.rows).toHaveLength(2);

      const page2 = await driver.previewTable('main', 'orders', 2, 2);
      expect(page2.rows).toHaveLength(1);
      expect(page2.rows[0].amount).toBe(900);

      const sortedDesc = await driver.previewTable('main', 'orders', 1, 10, {
        column: 'amount',
        direction: 'DESC'
      });
      expect(sortedDesc.rows.map((r) => r.amount)).toEqual([2400, 1500, 900]);

      const queryRes = await driver.executeQuery(
        'SELECT u.email, SUM(o.amount) AS total FROM orders o JOIN users u ON u.id = o.user_id GROUP BY u.email ORDER BY total DESC'
      );
      expect(queryRes.isSelect).toBe(true);
      expect(queryRes.rows).toEqual([
        { email: 'ada@dev.io', total: 3900 },
        { email: 'grace@dev.io', total: 900 }
      ]);

      const updRes = await driver.executeQuery('-- adjust amount\nUPDATE orders SET amount = 1000 WHERE user_id = 2');
      expect(updRes.isSelect).toBe(false);
      expect(updRes.affectedRows).toBe(1);

      const retRes = await driver.executeQuery(
        "INSERT INTO users (email, bio) VALUES ('linus@dev.io', 'kernel') RETURNING id, email"
      );
      expect(retRes.isSelect).toBe(true);
      expect(retRes.rows).toEqual([{ id: 3, email: 'linus@dev.io' }]);
    } finally {
      await driver.close();
    }
  });

  it('persists write queries to disk and reloads from the SQLite file', async () => {
    const dbFile = path.join(os.tmpdir(), `db-nav-test-${Date.now()}.sqlite`);
    tempFiles.push(dbFile);

    const writer = await SqliteDriver.open(dbFile);
    await writer.executeQuery('CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL)');
    await writer.executeQuery("INSERT INTO notes (body) VALUES ('persisted row')");
    await writer.close();

    expect(fs.existsSync(dbFile)).toBe(true);

    const reader = await SqliteDriver.open(dbFile);
    try {
      const res = await reader.executeQuery('SELECT body FROM notes');
      expect(res.rows).toEqual([{ body: 'persisted row' }]);

      // Simulate an external process modifying the SQLite file on disk
      const external = await SqliteDriver.open(dbFile);
      await external.executeQuery("INSERT INTO notes (body) VALUES ('added externally')");
      await external.close();

      // Bump mtime slightly to avoid same-millisecond filesystem granularity
      const future = new Date(Date.now() + 2000);
      fs.utimesSync(dbFile, future, future);

      const refreshed = await reader.executeQuery('SELECT body FROM notes ORDER BY id ASC');
      expect(refreshed.rows).toEqual([
        { body: 'persisted row' },
        { body: 'added externally' }
      ]);
    } finally {
      await reader.close();
    }
  });
});
