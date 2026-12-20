import * as mysql from 'mysql2/promise';
import {
  ColumnInfo,
  ForeignKeyInfo,
  IndexInfo,
  QueryResult,
  TablePreviewResult,
  TableSchema,
  TableSummary
} from '../../types';
import { DatabaseDriver } from '../driver';
import { buildCountQuery, buildPreviewQuery, escapeId, PreviewSort } from '../sqlUtils';
import { extractColumnNames, loadTableSchema } from './driverUtils';

const SYSTEM_DATABASES = new Set([
  'information_schema',
  'performance_schema',
  'mysql',
  'sys'
]);

export interface MySqlConnectionLike {
  query(sql: string, values?: unknown[]): Promise<[unknown, unknown]>;
  release(): void;
}

export interface MySqlExecutor {
  query(sql: string, values?: unknown[]): Promise<[unknown, unknown]>;
  getConnection?: () => Promise<MySqlConnectionLike>;
  end?: () => Promise<void>;
}

export class MySqlDriver implements DatabaseDriver {
  readonly dialect = 'mysql' as const;

  constructor(private readonly executor: MySqlExecutor) {}

  async listDatabases(includeSystem = false): Promise<string[]> {
    const [rows] = await this.executor.query('SHOW DATABASES');
    const list = rows as Array<Record<string, string>>;
    return list
      .map((r) => r.Database ?? Object.values(r)[0])
      .filter((name): name is string => Boolean(name))
      .filter((name) => includeSystem || !SYSTEM_DATABASES.has(name.toLowerCase()))
      .sort((a, b) => a.localeCompare(b));
  }

  async listTables(database: string): Promise<TableSummary[]> {
    const [rows] = await this.executor.query(
      `SELECT TABLE_NAME, ENGINE, TABLE_ROWS, TABLE_COMMENT
       FROM INFORMATION_SCHEMA.TABLES
       WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'
       ORDER BY TABLE_NAME ASC`,
      [database]
    );
    const list = rows as Array<Record<string, unknown>>;
    return list.map((r) => ({
      name: String(r.TABLE_NAME),
      engine: r.ENGINE ? String(r.ENGINE) : null,
      rowCount: Number(r.TABLE_ROWS ?? 0),
      comment: r.TABLE_COMMENT ? String(r.TABLE_COMMENT) : ''
    }));
  }

  async getColumns(database: string, table: string): Promise<ColumnInfo[]> {
    const [rows] = await this.executor.query(
      `SELECT COLUMN_NAME, DATA_TYPE, COLUMN_TYPE, IS_NULLABLE,
              COLUMN_DEFAULT, COLUMN_KEY, EXTRA, COLUMN_COMMENT
       FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
       ORDER BY ORDINAL_POSITION ASC`,
      [database, table]
    );
    const list = rows as Array<Record<string, unknown>>;
    return list.map((r) => ({
      name: String(r.COLUMN_NAME),
      dataType: String(r.DATA_TYPE),
      columnType: String(r.COLUMN_TYPE),
      nullable: String(r.IS_NULLABLE).toUpperCase() === 'YES',
      defaultValue: r.COLUMN_DEFAULT !== null && r.COLUMN_DEFAULT !== undefined
        ? String(r.COLUMN_DEFAULT)
        : null,
      key: (String(r.COLUMN_KEY || '') as ColumnInfo['key']),
      extra: r.EXTRA ? String(r.EXTRA) : '',
      comment: r.COLUMN_COMMENT ? String(r.COLUMN_COMMENT) : ''
    }));
  }

  async getIndexes(database: string, table: string): Promise<IndexInfo[]> {
    const [rows] = await this.executor.query(
      `SELECT INDEX_NAME, COLUMN_NAME, NON_UNIQUE, INDEX_TYPE, SEQ_IN_INDEX
       FROM INFORMATION_SCHEMA.STATISTICS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
       ORDER BY INDEX_NAME, SEQ_IN_INDEX ASC`,
      [database, table]
    );
    const list = rows as Array<Record<string, unknown>>;
    const grouped = new Map<string, IndexInfo>();

    for (const r of list) {
      const name = String(r.INDEX_NAME);
      const existing = grouped.get(name);
      if (existing) {
        existing.columns.push(String(r.COLUMN_NAME));
      } else {
        grouped.set(name, {
          name,
          columns: [String(r.COLUMN_NAME)],
          unique: Number(r.NON_UNIQUE) === 0,
          type: String(r.INDEX_TYPE || 'BTREE')
        });
      }
    }

    return Array.from(grouped.values());
  }

  async getForeignKeys(database: string, table: string): Promise<ForeignKeyInfo[]> {
    const [rows] = await this.executor.query(
      `SELECT CONSTRAINT_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
       FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND REFERENCED_TABLE_NAME IS NOT NULL
       ORDER BY CONSTRAINT_NAME, ORDINAL_POSITION ASC`,
      [database, table]
    );
    const list = rows as Array<Record<string, unknown>>;
    return list.map((r) => ({
      constraintName: String(r.CONSTRAINT_NAME),
      columnName: String(r.COLUMN_NAME),
      referencedTable: String(r.REFERENCED_TABLE_NAME),
      referencedColumn: String(r.REFERENCED_COLUMN_NAME)
    }));
  }

  async getCreateTableSql(database: string, table: string): Promise<string> {
    const [rows] = await this.executor.query(
      `SHOW CREATE TABLE ${escapeId(database, 'mysql')}.${escapeId(table, 'mysql')}`
    );
    const list = rows as Array<Record<string, unknown>>;
    if (!list.length) {
      return '';
    }
    return String(list[0]['Create Table'] ?? list[0]['Create View'] ?? '');
  }

  getTableSchema(database: string, table: string): Promise<TableSchema> {
    return loadTableSchema(this, database, table);
  }

  async previewTable(
    database: string,
    table: string,
    page = 1,
    pageSize = 50,
    sort?: PreviewSort
  ): Promise<TablePreviewResult> {
    const start = Date.now();
    const { sql, limit } = buildPreviewQuery(database, table, page, pageSize, 'mysql', sort);
    const countSql = buildCountQuery(database, table, 'mysql');

    const [[rows, fields], [countRows]] = await Promise.all([
      this.executor.query(sql),
      this.executor.query(countSql)
    ]);

    const rowList = rows as Record<string, unknown>[];
    const columns = extractColumnNames(fields as mysql.FieldPacket[] | undefined, rowList);

    const countArr = countRows as Array<Record<string, unknown>>;
    const totalRows = countArr.length > 0 ? Number(countArr[0].total ?? 0) : rowList.length;

    return {
      database,
      table,
      columns,
      rows: rowList,
      totalRows,
      page: Math.max(1, Math.floor(page)),
      pageSize: limit,
      executionMs: Date.now() - start
    };
  }

  async executeQuery(sql: string, database?: string): Promise<QueryResult> {
    const trimmed = sql.trim();
    if (!trimmed) {
      throw new Error('Query cannot be empty.');
    }

    const runOn = async (
      runner: Pick<MySqlExecutor, 'query'>
    ): Promise<[unknown, unknown, number]> => {
      if (database) {
        await runner.query(`USE ${escapeId(database, 'mysql')}`);
      }
      const start = Date.now();
      const [rows, fields] = await runner.query(trimmed);
      return [rows, fields, Date.now() - start];
    };

    let rows: unknown;
    let fields: unknown;
    let executionMs: number;

    // Acquire a single pooled connection when switching database so USE stays bound to this query
    if (database && this.executor.getConnection) {
      const conn = await this.executor.getConnection();
      try {
        [rows, fields, executionMs] = await runOn(conn);
      } finally {
        conn.release();
      }
    } else {
      [rows, fields, executionMs] = await runOn(this.executor);
    }

    if (!Array.isArray(rows)) {
      const header = rows as mysql.ResultSetHeader;
      return {
        columns: [],
        rows: [],
        affectedRows: header.affectedRows ?? 0,
        insertId: header.insertId ?? 0,
        executionMs,
        isSelect: false
      };
    }

    const rowList = rows as Record<string, unknown>[];
    const columns = extractColumnNames(fields as mysql.FieldPacket[] | undefined, rowList);

    return {
      columns,
      rows: rowList,
      executionMs,
      isSelect: true
    };
  }

  async close(): Promise<void> {
    if (this.executor.end) {
      await this.executor.end();
    }
  }
}
