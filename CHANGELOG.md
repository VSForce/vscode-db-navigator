# Changelog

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
