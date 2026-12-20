import { TableSchema } from '../../types';
import { DatabaseDriver } from '../driver';

export function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function extractColumnNames(
  fields: ReadonlyArray<{ name: string }> | undefined,
  rows: ReadonlyArray<Record<string, unknown>>
): string[] {
  if (fields && fields.length > 0) {
    return fields.map((f) => f.name);
  }
  return rows.length > 0 ? Object.keys(rows[0]) : [];
}

export async function loadTableSchema(
  driver: Pick<DatabaseDriver, 'getColumns' | 'getIndexes' | 'getForeignKeys' | 'getCreateTableSql'>,
  database: string,
  table: string
): Promise<TableSchema> {
  const [columns, indexes, foreignKeys, createSql] = await Promise.all([
    driver.getColumns(database, table),
    driver.getIndexes(database, table),
    driver.getForeignKeys(database, table),
    driver.getCreateTableSql(database, table)
  ]);

  return {
    database,
    table,
    columns,
    indexes,
    foreignKeys,
    createSql
  };
}
