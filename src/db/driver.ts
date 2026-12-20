import {
  ColumnInfo,
  DbDialect,
  ForeignKeyInfo,
  IndexInfo,
  QueryResult,
  TablePreviewResult,
  TableSchema,
  TableSummary
} from '../types';
import { PreviewSort } from './sqlUtils';

export interface DatabaseDriver {
  readonly dialect: DbDialect;
  listDatabases(includeSystem?: boolean): Promise<string[]>;
  listTables(database: string): Promise<TableSummary[]>;
  getColumns(database: string, table: string): Promise<ColumnInfo[]>;
  getIndexes(database: string, table: string): Promise<IndexInfo[]>;
  getForeignKeys(database: string, table: string): Promise<ForeignKeyInfo[]>;
  getCreateTableSql(database: string, table: string): Promise<string>;
  getTableSchema(database: string, table: string): Promise<TableSchema>;
  previewTable(
    database: string,
    table: string,
    page?: number,
    pageSize?: number,
    sort?: PreviewSort
  ): Promise<TablePreviewResult>;
  executeQuery(sql: string, database?: string): Promise<QueryResult>;
  close(): Promise<void>;
}
