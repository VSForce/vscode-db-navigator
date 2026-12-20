import * as vscode from 'vscode';
import * as mysql from 'mysql2/promise';
import { ConnectionConfig } from '../types';

const STORAGE_KEY = 'dbNavigator.connections';
const SECRET_PREFIX = 'dbNavigator.pw.';

export class ConnectionManager implements vscode.Disposable {
  private readonly pools = new Map<string, mysql.Pool>();

  constructor(private readonly context: vscode.ExtensionContext) {}

  getConnections(): ConnectionConfig[] {
    return this.context.globalState.get<ConnectionConfig[]>(STORAGE_KEY, []);
  }

  getConnectionById(id: string): ConnectionConfig | undefined {
    return this.getConnections().find((c) => c.id === id);
  }

  isConnected(id: string): boolean {
    return this.pools.has(id);
  }

  async saveConnection(config: ConnectionConfig, password?: string): Promise<void> {
    const list = this.getConnections();
    const idx = list.findIndex((c) => c.id === config.id);
    if (idx >= 0) {
      list[idx] = config;
    } else {
      list.push(config);
    }
    await this.context.globalState.update(STORAGE_KEY, list);

    if (password !== undefined) {
      await this.context.secrets.store(SECRET_PREFIX + config.id, password);
    }
  }

  async removeConnection(id: string): Promise<void> {
    await this.disconnect(id);
    const list = this.getConnections().filter((c) => c.id !== id);
    await this.context.globalState.update(STORAGE_KEY, list);
    await this.context.secrets.delete(SECRET_PREFIX + id);
  }

  async getPool(id: string): Promise<mysql.Pool> {
    const existing = this.pools.get(id);
    if (existing) {
      return existing;
    }

    const config = this.getConnectionById(id);
    if (!config) {
      throw new Error(`Connection "${id}" not found.`);
    }

    const password = (await this.context.secrets.get(SECRET_PREFIX + id)) ?? '';
    const pool = mysql.createPool({
      host: config.host,
      port: config.port,
      user: config.user,
      password,
      database: config.database || undefined,
      ssl: config.ssl ? { rejectUnauthorized: false } : undefined,
      waitForConnections: true,
      connectionLimit: 5,
      connectTimeout: 8000
    });

    // verify credentials right away so bad configs fail early
    const conn = await pool.getConnection();
    conn.release();

    this.pools.set(id, pool);
    return pool;
  }

  async testConnection(config: ConnectionConfig, password: string): Promise<void> {
    const conn = await mysql.createConnection({
      host: config.host,
      port: config.port,
      user: config.user,
      password,
      database: config.database || undefined,
      ssl: config.ssl ? { rejectUnauthorized: false } : undefined,
      connectTimeout: 8000
    });
    try {
      await conn.ping();
    } finally {
      await conn.end();
    }
  }

  async disconnect(id: string): Promise<void> {
    const pool = this.pools.get(id);
    if (!pool) {
      return;
    }
    this.pools.delete(id);
    await pool.end();
  }

  async dispose(): Promise<void> {
    const closing = Array.from(this.pools.values()).map((pool) => pool.end());
    this.pools.clear();
    await Promise.allSettled(closing);
  }
}
