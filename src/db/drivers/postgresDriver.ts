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

const SYSTEM_SCHEMAS = new Set(['pg_catalog', 'information_schema', 'pg_toast']);

export interface PgQueryResultLike {
  rows: Record<string, unknown>[];
  fields?: Array<{ name: string }>;
  rowCount?: number | null;
  command?: string;
}

export interface PgClientLike {
  query(sql: string, values?: unknown[]): Promise<PgQueryResultLike>;
  release(): void;
}

export interface PgExecutor {
  query(sql: string, values?: unknown[]): Promise<PgQueryResultLike>;
  connect?: () => Promise<PgClientLike>;
  end?: () => Promise<void>;
}

export class PostgresDriver implements DatabaseDriver {
  readonly dialect = 'postgres' as const;

  constructor(private readonly executor: PgExecutor) {}

  /**
   * Lists schemas inside the connected PostgreSQL database (e.g. "public").
   */
  async listDatabases(includeSystem = false): Promise<string[]> {
    const res = await this.executor.query(
      `SELECT schema_name
       FROM information_schema.schemata
       ORDER BY schema_name ASC`
    );
    return res.rows
      .map((r) => String(r.schema_name))
      .filter((name) => includeSystem || (!SYSTEM_SCHEMAS.has(name) && !name.startsWith('pg_temp_')));
  }

  async listTables(schema: string): Promise<TableSummary[]> {
    const res = await this.executor.query(
      `SELECT
         t.table_name,
         COALESCE(c.reltuples::bigint, 0) AS row_estimate,
         COALESCE(obj_description(c.oid, 'pg_class'), '') AS table_comment
       FROM information_schema.tables t
       LEFT JOIN pg_namespace n ON n.nspname = t.table_schema
       LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = t.table_name
       WHERE t.table_schema = $1 AND t.table_type = 'BASE TABLE'
       ORDER BY t.table_name ASC`,
      [schema]
    );
    return res.rows.map((r) => ({
      name: String(r.table_name),
      engine: 'PostgreSQL',
      rowCount: Math.max(0, Number(r.row_estimate ?? 0)),
      comment: r.table_comment ? String(r.table_comment) : ''
    }));
  }

  async getColumns(schema: string, table: string): Promise<ColumnInfo[]> {
    const [colRes, keyRes] = await Promise.all([
      this.executor.query(
        `SELECT
           c.column_name,
           c.data_type,
           c.udt_name,
           c.character_maximum_length,
           c.is_nullable,
           c.column_default,
           c.is_identity
         FROM information_schema.columns c
         WHERE c.table_schema = $1 AND c.table_name = $2
         ORDER BY c.ordinal_position ASC`,
        [schema, table]
      ),
      this.executor.query(
        `SELECT kcu.column_name, tc.constraint_type
         FROM information_schema.table_constraints tc
         JOIN information_schema.key_column_usage kcu
           ON tc.constraint_name = kcu.constraint_name
          AND tc.table_schema = kcu.table_schema
         WHERE tc.table_schema = $1 AND tc.table_name = $2
           AND tc.constraint_type IN ('PRIMARY KEY', 'UNIQUE')`,
        [schema, table]
      )
    ]);

    const keyMap = new Map<string, ColumnInfo['key']>();
    for (const r of keyRes.rows) {
      const col = String(r.column_name);
      const type = String(r.constraint_type);
      if (type === 'PRIMARY KEY') {
        keyMap.set(col, 'PRI');
      } else if (type === 'UNIQUE' && !keyMap.has(col)) {
        keyMap.set(col, 'UNI');
      }
    }

    return colRes.rows.map((r) => {
      const name = String(r.column_name);
      const dataType = String(r.data_type);
      const maxLen = r.character_maximum_length ? `(${r.character_maximum_length})` : '';
      const columnType = dataType === 'USER-DEFINED' ? String(r.udt_name) : `${dataType}${maxLen}`;
      return {
        name,
        dataType,
        columnType,
        nullable: String(r.is_nullable).toUpperCase() === 'YES',
        defaultValue: r.column_default !== null && r.column_default !== undefined
          ? String(r.column_default)
          : null,
        key: keyMap.get(name) ?? '',
        extra: String(r.is_identity).toUpperCase() === 'YES' ? 'IDENTITY' : '',
        comment: ''
      };
    });
  }

  async getIndexes(schema: string, table: string): Promise<IndexInfo[]> {
    const res = await this.executor.query(
      `SELECT
         i.relname AS index_name,
         ix.indisunique AS is_unique,
         am.amname AS index_type,
         array_agg(a.attname ORDER BY k.ord) AS columns
       FROM pg_namespace n
       JOIN pg_class t ON t.relnamespace = n.oid AND t.relname = $2
       JOIN pg_index ix ON ix.indrelid = t.oid
       JOIN pg_class i ON i.oid = ix.indexrelid
       JOIN pg_am am ON am.oid = i.relam
       JOIN LATERAL unnest(ix.indkey) WITH ORDINALITY AS k(attnum, ord) ON true
       JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
       WHERE n.nspname = $1
       GROUP BY i.relname, ix.indisunique, am.amname
       ORDER BY i.relname ASC`,
      [schema, table]
    );

    return res.rows.map((r) => {
      const rawCols = r.columns;
      const columns = Array.isArray(rawCols)
        ? rawCols.map(String)
        : String(rawCols ?? '')
            .replace(/^\{|\}$/g, '')
            .split(',')
            .filter(Boolean);
      return {
        name: String(r.index_name),
        columns,
        unique: Boolean(r.is_unique),
        type: String(r.index_type || 'btree').toUpperCase()
      };
    });
  }

  async getForeignKeys(schema: string, table: string): Promise<ForeignKeyInfo[]> {
    const res = await this.executor.query(
      `SELECT
         tc.constraint_name,
         kcu.column_name,
         ccu.table_name AS referenced_table,
         ccu.column_name AS referenced_column
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu
         ON tc.constraint_name = kcu.constraint_name
        AND tc.table_schema = kcu.table_schema
       JOIN information_schema.constraint_column_usage ccu
         ON ccu.constraint_name = tc.constraint_name
        AND ccu.table_schema = tc.table_schema
       WHERE tc.constraint_type = 'FOREIGN KEY'
         AND tc.table_schema = $1
         AND tc.table_name = $2
       ORDER BY tc.constraint_name ASC`,
      [schema, table]
    );

    return res.rows.map((r) => ({
      constraintName: String(r.constraint_name),
      columnName: String(r.column_name),
      referencedTable: String(r.referenced_table),
      referencedColumn: String(r.referenced_column)
    }));
  }

  async getCreateTableSql(schema: string, table: string): Promise<string> {
    const [columns, fks] = await Promise.all([
      this.getColumns(schema, table),
      this.getForeignKeys(schema, table)
    ]);

    if (columns.length === 0) {
      return '';
    }

    const lines = columns.map((c) => {
      const parts = [escapeId(c.name, 'postgres'), c.columnType];
      if (!c.nullable) {
        parts.push('NOT NULL');
      }
      if (c.defaultValue !== null) {
        parts.push(`DEFAULT ${c.defaultValue}`);
      }
      return `  ${parts.join(' ')}`;
    });

    const pkCols = columns.filter((c) => c.key === 'PRI').map((c) => escapeId(c.name, 'postgres'));
    if (pkCols.length > 0) {
      lines.push(`  PRIMARY KEY (${pkCols.join(', ')})`);
    }

    for (const fk of fks) {
      lines.push(
        `  CONSTRAINT ${escapeId(fk.constraintName, 'postgres')} FOREIGN KEY (${escapeId(fk.columnName, 'postgres')}) REFERENCES ${escapeId(fk.referencedTable, 'postgres')} (${escapeId(fk.referencedColumn, 'postgres')})`
      );
    }

    return `CREATE TABLE ${escapeId(schema, 'postgres')}.${escapeId(table, 'postgres')} (\n${lines.join(',\n')}\n);`;
  }

  getTableSchema(schema: string, table: string): Promise<TableSchema> {
    return loadTableSchema(this, schema, table);
  }

  async previewTable(
    schema: string,
    table: string,
    page = 1,
    pageSize = 50,
    sort?: PreviewSort
  ): Promise<TablePreviewResult> {
    const start = Date.now();
    const { sql, limit } = buildPreviewQuery(schema, table, page, pageSize, 'postgres', sort);
    const countSql = buildCountQuery(schema, table, 'postgres');

    const [dataRes, countRes] = await Promise.all([
      this.executor.query(sql),
      this.executor.query(countSql)
    ]);

    const columns = extractColumnNames(dataRes.fields, dataRes.rows);

    const totalRows = countRes.rows.length > 0
      ? Number(countRes.rows[0].total ?? 0)
      : dataRes.rows.length;

    return {
      database: schema,
      table,
      columns,
      rows: dataRes.rows,
      totalRows,
      page: Math.max(1, Math.floor(page)),
      pageSize: limit,
      executionMs: Date.now() - start
    };
  }

  async executeQuery(sql: string, schema?: string): Promise<QueryResult> {
    const trimmed = sql.trim();
    if (!trimmed) {
      throw new Error('Query cannot be empty.');
    }

    const runOn = async (
      runner: Pick<PgExecutor, 'query'>
    ): Promise<[PgQueryResultLike, number]> => {
      if (schema) {
        await runner.query(`SET search_path TO ${escapeId(schema, 'postgres')}, public`);
      }
      const start = Date.now();
      const res = await runner.query(trimmed);
      return [res, Date.now() - start];
    };

    let res: PgQueryResultLike;
    let executionMs: number;

    // Acquire a single pooled client when setting search_path so it stays scoped to this query
    if (schema && this.executor.connect) {
      const client = await this.executor.connect();
      try {
        [res, executionMs] = await runOn(client);
      } finally {
        client.release();
      }
    } else {
      [res, executionMs] = await runOn(this.executor);
    }

    const fields = res.fields ?? [];
    const isSelect = fields.length > 0 || res.command === 'SELECT' || res.command === 'SHOW';

    if (!isSelect) {
      return {
        columns: [],
        rows: [],
        affectedRows: res.rowCount ?? 0,
        executionMs,
        isSelect: false
      };
    }

    const columns = extractColumnNames(fields, res.rows);

    return {
      columns,
      rows: res.rows,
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
