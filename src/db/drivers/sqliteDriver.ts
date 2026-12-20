import * as fs from 'fs';
import * as path from 'path';
import initSqlJs, { Database as SqlJsDatabase, SqlJsStatic } from 'sql.js';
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
import {
  buildCountQuery,
  buildPreviewQuery,
  escapeId,
  PreviewSort,
  stripLeadingSqlComments
} from '../sqlUtils';
import { loadTableSchema } from './driverUtils';

let sqlJsPromise: Promise<SqlJsStatic> | undefined;

function getSqlJs(): Promise<SqlJsStatic> {
  if (!sqlJsPromise) {
    const bundledWasm = path.join(__dirname, 'sql-wasm.wasm');
    sqlJsPromise = initSqlJs({
      locateFile: (file: string) => {
        if (fs.existsSync(bundledWasm)) {
          return bundledWasm;
        }
        return require.resolve(`sql.js/dist/${file}`);
      }
    });
  }
  return sqlJsPromise;
}

const WRITE_SQL_PATTERN = /^\s*(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|REPLACE|VACUUM|REINDEX|ATTACH|DETACH)\b/i;

export class SqliteDriver implements DatabaseDriver {
  readonly dialect = 'sqlite' as const;
  private db: SqlJsDatabase;
  private lastMtimeMs?: number;

  private constructor(
    db: SqlJsDatabase,
    private readonly filePath?: string,
    lastMtimeMs?: number
  ) {
    this.db = db;
    this.lastMtimeMs = lastMtimeMs;
  }

  static async open(filePath?: string): Promise<SqliteDriver> {
    const SQL = await getSqlJs();
    if (filePath && fs.existsSync(filePath)) {
      const stat = fs.statSync(filePath);
      const buffer = fs.readFileSync(filePath);
      const db = new SQL.Database(buffer);
      return new SqliteDriver(db, filePath, stat.mtimeMs);
    }
    const db = new SQL.Database();
    return new SqliteDriver(db, filePath);
  }

  /**
   * Reloads the in-memory sql.js database if the underlying file changed externally.
   */
  private async reloadIfChangedOnDisk(): Promise<void> {
    if (!this.filePath || !fs.existsSync(this.filePath)) {
      return;
    }
    const stat = fs.statSync(this.filePath);
    if (this.lastMtimeMs !== undefined && stat.mtimeMs === this.lastMtimeMs) {
      return;
    }
    const SQL = await getSqlJs();
    const buffer = fs.readFileSync(this.filePath);
    this.db.close();
    this.db = new SQL.Database(buffer);
    this.lastMtimeMs = stat.mtimeMs;
  }

  private runAll(sql: string, params?: (string | number | null | Uint8Array)[]): Record<string, unknown>[] {
    const stmt = this.db.prepare(sql);
    try {
      if (params && params.length > 0) {
        stmt.bind(params);
      }
      const rows: Record<string, unknown>[] = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as Record<string, unknown>);
      }
      return rows;
    } finally {
      stmt.free();
    }
  }

  private persistIfNeeded(): void {
    if (!this.filePath) {
      return;
    }
    const data = this.db.export();
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, Buffer.from(data));
    this.lastMtimeMs = fs.statSync(this.filePath).mtimeMs;
  }

  async listDatabases(): Promise<string[]> {
    return ['main'];
  }

  async listTables(): Promise<TableSummary[]> {
    await this.reloadIfChangedOnDisk();
    const rows = this.runAll(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
       ORDER BY name ASC`
    );

    return rows.map((r) => {
      const name = String(r.name);
      let rowCount = 0;
      try {
        const countRows = this.runAll(`SELECT COUNT(*) AS total FROM ${escapeId(name, 'sqlite')}`);
        rowCount = Number(countRows[0]?.total ?? 0);
      } catch {
        rowCount = 0;
      }
      return {
        name,
        engine: 'SQLite',
        rowCount,
        comment: ''
      };
    });
  }

  async getColumns(_database: string, table: string): Promise<ColumnInfo[]> {
    const rows = this.runAll(`PRAGMA table_info(${escapeId(table, 'sqlite')})`);
    return rows.map((r) => {
      const type = String(r.type || 'ANY');
      const isPk = Number(r.pk ?? 0) > 0;
      return {
        name: String(r.name),
        dataType: type.split('(')[0].toLowerCase(),
        columnType: type,
        nullable: Number(r.notnull ?? 0) === 0 && !isPk,
        defaultValue: r.dflt_value !== null && r.dflt_value !== undefined ? String(r.dflt_value) : null,
        key: isPk ? 'PRI' : '',
        extra: '',
        comment: ''
      };
    });
  }

  async getIndexes(_database: string, table: string): Promise<IndexInfo[]> {
    const list = this.runAll(`PRAGMA index_list(${escapeId(table, 'sqlite')})`);
    const indexes: IndexInfo[] = [];

    for (const idx of list) {
      const name = String(idx.name);
      const infoRows = this.runAll(`PRAGMA index_info(${escapeId(name, 'sqlite')})`);
      const columns = infoRows
        .map((c) => (c.name ? String(c.name) : ''))
        .filter(Boolean);

      indexes.push({
        name,
        columns,
        unique: Number(idx.unique ?? 0) === 1,
        type: String(idx.origin || 'BTREE').toUpperCase()
      });
    }

    return indexes;
  }

  async getForeignKeys(_database: string, table: string): Promise<ForeignKeyInfo[]> {
    const rows = this.runAll(`PRAGMA foreign_key_list(${escapeId(table, 'sqlite')})`);
    return rows.map((r) => ({
      constraintName: `fk_${table}_${String(r.from)}`,
      columnName: String(r.from),
      referencedTable: String(r.table),
      referencedColumn: String(r.to)
    }));
  }

  async getCreateTableSql(_database: string, table: string): Promise<string> {
    const rows = this.runAll(
      `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`,
      [table]
    );
    return rows.length > 0 && rows[0].sql ? String(rows[0].sql) : '';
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
    await this.reloadIfChangedOnDisk();
    const start = Date.now();
    const { sql, limit } = buildPreviewQuery(database, table, page, pageSize, 'sqlite', sort);
    const countSql = buildCountQuery(database, table, 'sqlite');

    const countRows = this.runAll(countSql);
    const totalRows = countRows.length > 0 ? Number(countRows[0].total ?? 0) : 0;

    const stmt = this.db.prepare(sql);
    const columns = stmt.getColumnNames();
    const rows: Record<string, unknown>[] = [];
    try {
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as Record<string, unknown>);
      }
    } finally {
      stmt.free();
    }

    return {
      database,
      table,
      columns,
      rows,
      totalRows,
      page: Math.max(1, Math.floor(page)),
      pageSize: limit,
      executionMs: Date.now() - start
    };
  }

  async executeQuery(sql: string): Promise<QueryResult> {
    const trimmed = sql.trim();
    if (!trimmed) {
      throw new Error('Query cannot be empty.');
    }

    await this.reloadIfChangedOnDisk();
    const start = Date.now();
    const stripped = stripLeadingSqlComments(trimmed);
    const isWrite = WRITE_SQL_PATTERN.test(stripped);
    const hasReturning = /\bRETURNING\b/i.test(stripped);

    if (isWrite && !hasReturning) {
      this.db.run(trimmed);
      const affectedRows = this.db.getRowsModified();
      this.persistIfNeeded();
      return {
        columns: [],
        rows: [],
        affectedRows,
        executionMs: Date.now() - start,
        isSelect: false
      };
    }

    const results = this.db.exec(trimmed);
    const executionMs = Date.now() - start;
    if (isWrite) {
      this.persistIfNeeded();
    }

    if (results.length === 0) {
      return {
        columns: [],
        rows: [],
        executionMs,
        isSelect: true
      };
    }

    const last = results[results.length - 1];
    const columns = last.columns;
    const rows: Record<string, unknown>[] = last.values.map((vals) => {
      const obj: Record<string, unknown> = {};
      columns.forEach((col, i) => {
        obj[col] = vals[i];
      });
      return obj;
    });

    return {
      columns,
      rows,
      executionMs,
      isSelect: true
    };
  }

  async close(): Promise<void> {
    this.db.close();
  }
}
