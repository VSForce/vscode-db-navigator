# Security Policy

## Supported Versions

Only the latest minor release receives security fixes.

| Version | Supported |
| --- | --- |
| 0.2.x | Yes |
| < 0.2.0 | No |

## Reporting a Vulnerability

Please do not open a public GitHub issue for security vulnerabilities.

Instead, report it privately using one of these channels:

1. **GitHub Private Vulnerability Reporting**: Open the **Security** tab in this repository and click **Report a vulnerability**.
2. **Email**: Send details to `k1yr5businnes@gmail.com` with `[SECURITY] vscode-db-navigator` in the subject line.

Include steps to reproduce, the affected version, and the database engine involved (MySQL, PostgreSQL, or SQLite) if relevant.

## Scope

Reports are especially helpful for:

- Credential exposure around VS Code `SecretStorage` or connection settings
- Webview XSS, Content-Security-Policy bypasses, or message-passing issues
- SQL identifier escaping or dialect quoting bugs
- Unsafe file handling in the SQLite driver

## Response Process

- Initial acknowledgment within 3 to 5 days.
- If confirmed, a fix is prepared in a private advisory branch and released as a patch version.
- Reporters are credited in the published GitHub Security Advisory unless they prefer to stay anonymous.
