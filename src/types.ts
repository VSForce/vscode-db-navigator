export type DbDialect = 'mysql' | 'postgres' | 'sqlite';

export interface ConnectionConfig {
  id: string;
  name: string;
  dialect: DbDialect;
  // Network databases (mysql, postgres)
  host?: string;
  port?: number;
  user?: string;
  database?: string;
  ssl?: boolean;
  // File-based databases (sqlite)
  filePath?: string;
}

export interface TableSummary {
  name: string;
  engine: string | null;
  rowCount: number;
  comment: string;
}

export interface ColumnInfo {
  name: string;
  dataType: string;
  columnType: string;
  nullable: boolean;
  defaultValue: string | null;
  key: 'PRI' | 'UNI' | 'MUL' | '';
  extra: string;
  comment: string;
}

export interface IndexInfo {
  name: string;
  columns: string[];
  unique: boolean;
  type: string;
}

export interface ForeignKeyInfo {
  constraintName: string;
  columnName: string;
  referencedTable: string;
  referencedColumn: string;
}

export interface TableSchema {
  database: string;
  table: string;
  columns: ColumnInfo[];
  indexes: IndexInfo[];
  foreignKeys: ForeignKeyInfo[];
  createSql: string;
}

export interface QueryResult {
  columns: string[];
  rows: Record<string, unknown>[];
  affectedRows?: number;
  insertId?: number;
  executionMs: number;
  isSelect: boolean;
}

export interface TablePreviewResult {
  database: string;
  table: string;
  columns: string[];
  rows: Record<string, unknown>[];
  totalRows: number;
  page: number;
  pageSize: number;
  executionMs: number;
}
