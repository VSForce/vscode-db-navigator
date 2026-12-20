import * as vscode from 'vscode';
import * as fs from 'fs';
import * as mysql from 'mysql2/promise';
import { Pool as PgPool, PoolConfig as PgPoolConfig } from 'pg';
import { ConnectionConfig } from '../types';
import { DatabaseDriver } from './driver';
import { MySqlDriver } from './drivers/mysqlDriver';
import { PostgresDriver } from './drivers/postgresDriver';
import { SqliteDriver } from './drivers/sqliteDriver';
import { normalizeDialect } from './sqlUtils';

const STORAGE_KEY = 'dbNavigator.connections';
const SECRET_PREFIX = 'dbNavigator.pw.';
const CONNECT_TIMEOUT_MS = 8000;

function buildPgConfig(config: ConnectionConfig, password: string): PgPoolConfig {
  return {
    host: config.host ?? '127.0.0.1',
    port: config.port ?? 5432,
    user: config.user ?? 'postgres',
    password,
    database: config.database || 'postgres',
    ssl: config.ssl ? { rejectUnauthorized: false } : undefined,
    max: 5,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS
  };
}

function buildMySqlConfig(config: ConnectionConfig, password: string): mysql.ConnectionOptions {
  return {
    host: config.host ?? '127.0.0.1',
    port: config.port ?? 3306,
    user: config.user ?? 'root',
    password,
    database: config.database || undefined,
    ssl: config.ssl ? { rejectUnauthorized: false } : undefined,
    connectTimeout: CONNECT_TIMEOUT_MS
  };
}

export class ConnectionManager implements vscode.Disposable {
  private readonly drivers = new Map<string, DatabaseDriver>();

  constructor(private readonly context: vscode.ExtensionContext) {}

  getConnections(): ConnectionConfig[] {
    const raw = this.context.globalState.get<ConnectionConfig[]>(STORAGE_KEY, []);
    return raw.map((cfg) => ({
      ...cfg,
      dialect: normalizeDialect(cfg.dialect)
    }));
  }

  getConnectionById(id: string): ConnectionConfig | undefined {
    return this.getConnections().find((c) => c.id === id);
  }

  isConnected(id: string): boolean {
    return this.drivers.has(id);
  }

  async saveConnection(config: ConnectionConfig, password?: string): Promise<void> {
    const normalized: ConnectionConfig = {
      ...config,
      dialect: normalizeDialect(config.dialect)
    };

    const list = this.getConnections();
    const idx = list.findIndex((c) => c.id === normalized.id);
    if (idx >= 0) {
      list[idx] = normalized;
      // Close any open driver so updated credentials/settings take effect immediately
      await this.disconnect(normalized.id);
    } else {
      list.push(normalized);
    }
    await this.context.globalState.update(STORAGE_KEY, list);

    if (password !== undefined) {
      await this.context.secrets.store(SECRET_PREFIX + normalized.id, password);
    }
  }

  async removeConnection(id: string): Promise<void> {
    await this.disconnect(id);
    const list = this.getConnections().filter((c) => c.id !== id);
    await this.context.globalState.update(STORAGE_KEY, list);
    await this.context.secrets.delete(SECRET_PREFIX + id);
  }

  async getDriver(id: string): Promise<DatabaseDriver> {
    const existing = this.drivers.get(id);
    if (existing) {
      return existing;
    }

    const config = this.getConnectionById(id);
    if (!config) {
      throw new Error(`Connection "${id}" not found.`);
    }

    const driver = await this.createDriver(config);
    this.drivers.set(id, driver);
    return driver;
  }

  private async createDriver(config: ConnectionConfig): Promise<DatabaseDriver> {
    if (config.dialect === 'sqlite') {
      if (!config.filePath) {
        throw new Error('SQLite connection is missing a file path.');
      }
      return SqliteDriver.open(config.filePath);
    }

    const password = (await this.context.secrets.get(SECRET_PREFIX + config.id)) ?? '';

    if (config.dialect === 'postgres') {
      const pool = new PgPool(buildPgConfig(config, password));
      const client = await pool.connect();
      client.release();
      return new PostgresDriver(pool);
    }

    const pool = mysql.createPool({
      ...buildMySqlConfig(config, password),
      waitForConnections: true,
      connectionLimit: 5
    });
    const conn = await pool.getConnection();
    conn.release();
    return new MySqlDriver(pool);
  }

  async testConnection(config: ConnectionConfig, password: string): Promise<void> {
    const dialect = normalizeDialect(config.dialect);

    if (dialect === 'sqlite') {
      if (!config.filePath) {
        throw new Error('Select a SQLite database file.');
      }
      if (!fs.existsSync(config.filePath)) {
        throw new Error(`File not found: ${config.filePath}`);
      }
      const driver = await SqliteDriver.open(config.filePath);
      try {
        await driver.listTables();
      } finally {
        await driver.close();
      }
      return;
    }

    if (dialect === 'postgres') {
      const pool = new PgPool(buildPgConfig(config, password));
      try {
        await pool.query('SELECT 1');
      } finally {
        await pool.end();
      }
      return;
    }

    const conn = await mysql.createConnection(buildMySqlConfig(config, password));
    try {
      await conn.ping();
    } finally {
      await conn.end();
    }
  }

  async testSavedConnection(id: string): Promise<void> {
    const config = this.getConnectionById(id);
    if (!config) {
      throw new Error(`Connection "${id}" not found.`);
    }
    const password = config.dialect === 'sqlite'
      ? ''
      : (await this.context.secrets.get(SECRET_PREFIX + id)) ?? '';
    await this.testConnection(config, password);
  }

  async disconnect(id: string): Promise<void> {
    const driver = this.drivers.get(id);
    if (!driver) {
      return;
    }
    this.drivers.delete(id);
    await driver.close();
  }

  async dispose(): Promise<void> {
    const closing = Array.from(this.drivers.values()).map((driver) => driver.close());
    this.drivers.clear();
    await Promise.allSettled(closing);
  }
}
