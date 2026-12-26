---
'@trokky/trokky': patch
'@trokky/studio': patch
'@trokky/mcp': patch
---

Updates packages with known vulnerabilities. **Update soon: before this, one anonymous request could stop a server** (`body-parser` before 1.20.9, GHSA-27r3-jxmh-p828).

- `@trokky/trokky` now depends on `body-parser` 1.20.9 itself, so updating Trokky is enough for its own routes. If your own code calls `express.json()` or `express.urlencoded()`, it uses the copy that Express brings: run `npm update express body-parser`, then check that `npm ls body-parser` shows no version before 1.20.9 (or before 2.4.0 with Express 5).
- `sharp` 0.35.5 or later and `nodemailer` 10.1.4 or later, both optional. With SMTP, `timeout` (10 seconds by default) now also covers the wait for the server's greeting: raise it if your mail server is slow to answer.
- `react-router` 7.18.5 in Studio, and the MCP SDK 1.32 in `@trokky/mcp`.
