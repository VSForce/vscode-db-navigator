<p align="left">
  <img src="resources/icon.png" alt="DB Navigator icon" width="72" height="72" />
</p>

# DB Navigator

[![VS Code Marketplace](https://vsmarketplacebadges.dev/version-short/k1yr5.db-navigator.svg)](https://marketplace.visualstudio.com/items?itemName=k1yr5.db-navigator)
[![Open VSX Version](https://img.shields.io/open-vsx/v/k1yr5/db-navigator?label=Open%20VSX)](https://open-vsx.org/extension/k1yr5/db-navigator)
[![Open VSX Downloads](https://img.shields.io/open-vsx/dt/k1yr5/db-navigator?label=Open%20VSX%20downloads)](https://open-vsx.org/extension/k1yr5/db-navigator)
[![CI](https://github.com/VSForce/vscode-db-navigator/actions/workflows/ci.yml/badge.svg)](https://github.com/VSForce/vscode-db-navigator/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/VSForce/vscode-db-navigator)](https://github.com/VSForce/vscode-db-navigator/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

A lightweight VS Code extension for browsing MySQL, PostgreSQL, and SQLite databases, inspecting table schemas, previewing rows, and running SQL queries without switching to a separate client.

## Install

Install directly from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=k1yr5.db-navigator) or [Open VSX Registry](https://open-vsx.org/extension/k1yr5/db-navigator) (Cursor, Windsurf, VSCodium, Antigravity), or run from Quick Open (`Ctrl+P`):

```text
ext install k1yr5.db-navigator
```

## Supported engines

- **MySQL / MariaDB** (via `mysql2`)
- **PostgreSQL** (via `pg`)
- **SQLite** (via WebAssembly `sql.js`, no native binary build required)

## What it does

- **Database connections**: Add and manage MySQL, PostgreSQL, and local SQLite `.db` / `.sqlite` connections from the sidebar. Passwords are stored in VS Code `SecretStorage` instead of plain settings files.
- **Database and table explorer**: Browse databases/schemas, tables, and columns (with primary key, unique key, type, and nullability markers) in the Activity Bar.
- **Table data preview**: Click any table to open a paginated grid with configurable page sizes (25 to 250 rows), NULL formatting, and one-click CSV or JSON export.
- **Schema inspector**: View columns, composite indexes, foreign key references, and `CREATE TABLE` DDL with a copy button.
- **SQL query runner**: Run SQL queries with `Ctrl+Enter` (`Cmd+Enter` on macOS), view execution time and affected row counts, reuse recent queries from history, or run highlighted text directly from any `.sql` file.

## Screenshots

### Table data preview

![Table data preview in VS Code](docs/images/table-preview.png)

### Schema inspector

![Table schema, indexes, foreign keys, and DDL](docs/images/schema-inspector.png)

### SQL query runner and test suite

![SQL query runner with results and Vitest output](docs/images/query-runner-and-tests.png)

## Commands

| Command | Where to find it |
| --- | --- |
| `DB Navigator: Add Database Connection` | Sidebar title bar (`+`) or Command Palette |
| `DB Navigator: Edit Connection` | Context menu on a connection node |
| `DB Navigator: Test Connection` | Inline action on a connection node |
| `DB Navigator: Refresh` | Sidebar title bar |
| `DB Navigator: New SQL Query` | Sidebar title bar or right-click a connection / database / table |
| `DB Navigator: Preview Table Data` | Click a table in the tree |
| `DB Navigator: Inspect Table Schema` | Inline action on a table node |
| `DB Navigator: Copy Qualified Table Name` | Context menu on a table node |
| `DB Navigator: Run Selected SQL` | Editor context menu inside `.sql` files |
| `DB Navigator: Disconnect` / `Remove Connection` | Inline actions on a connection node |

## Local development

Requires Node.js 20+ and VS Code 1.85+.

```bash
git clone https://github.com/VSForce/vscode-db-navigator.git
cd vscode-db-navigator
npm install
npm run build
```

Press `F5` in VS Code to launch an Extension Development Host window with DB Navigator loaded.

### Running tests and checks

```bash
npm run typecheck
npm test
```

The test suite covers dialect-aware identifier quoting and pagination (`mysql`, `postgres`, `sqlite`), CSV serialization, webview script escaping, `INFORMATION_SCHEMA` and `PRAGMA` parsing, `SELECT` and DML query execution, disk persistence for SQLite, and the tree data provider.

## Current limits

- Table preview is read-only; inline cell editing is not implemented yet.
- Running multiple semicolon-separated statements in a single call is disabled on MySQL pools by default.

## License

MIT. See [LICENSE](LICENSE).

Maintained by [VSForce](https://github.com/VSForce) ([@k1yr5](https://github.com/k1yr5), [@Burak-ML](https://github.com/Burak-ML)).
