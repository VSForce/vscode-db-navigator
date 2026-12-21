# Contributing to DB Navigator

Bug reports, small fixes, and driver improvements are welcome.

## Setup

Requires Node.js 20+ and VS Code 1.85+.

```bash
git clone https://github.com/VSForce/vscode-db-navigator.git
cd vscode-db-navigator
npm install
npm run build
```

Press `F5` in VS Code to launch an Extension Development Host with the extension loaded.

## Before opening a pull request

Run the checks locally:

```bash
npm run typecheck
npm test
npm run build
```

- Keep changes focused on one fix or feature per PR.
- Add or update unit tests in `test/` when changing driver logic, SQL formatting, or webview helpers.
- Do not commit `.vsix` packages or local database files.
