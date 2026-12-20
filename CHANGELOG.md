# Changelog

## 0.3.0 - 2026-12-21

- Added destructive SQL confirmation dialog for `DROP`, `TRUNCATE`, and `DELETE`/`UPDATE` queries without a `WHERE` clause.
- Added Edit Connection command, SSL/TLS toggle for MySQL and PostgreSQL, and a Create New Database File flow for SQLite.
- Added instant row filter and double-click cell copy in the Table Data Preview panel.
- Added Copy Markdown in the Schema Inspector and Copy Qualified Table Name in the sidebar.
- Added automatic SQLite reload when the database file is modified externally on disk.
- Capped rendered rows in Query Runner to 1,000 to keep VS Code responsive while keeping full CSV/JSON export, and closed open table preview panels when removing a connection.

## 0.2.0 - 2026-12-20

- Added PostgreSQL (`pg`) and SQLite (`sql.js` WebAssembly) support alongside MySQL / MariaDB.
- Introduced a unified `DatabaseDriver` interface and dialect-aware identifier quoting (`\`id\`` for MySQL, `"id"` for PostgreSQL and SQLite).
- Added native file picker flow for local `.db` / `.sqlite` / `.sqlite3` SQLite files.
- Hardened all webviews with per-render Content-Security-Policy nonces and safe script JSON escaping.
- Fixed stale connection pools when updating saved connections and clamped out-of-range pagination pages when row counts shrink.
- Expanded automated tests to 19 tests across 5 suites, including real SQLite in-memory and disk persistence integration tests.

## 0.1.0 - 2026-12-20

- Added MySQL connection manager with VS Code `SecretStorage` password storage.
- Added Activity Bar tree explorer for connections, databases, tables, and columns.
- Added paginated table data preview with CSV and JSON export.
- Added schema inspector covering columns, indexes, foreign keys, and `SHOW CREATE TABLE` DDL.
- Added SQL query runner panel with history and `.sql` editor selection execution.
- Fixed identifier backtick escaping, 1-based pagination offset, and non-SELECT query result handling.
