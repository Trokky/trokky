---
'@trokky/trokky': patch
---

A server that starts before its Postgres database now waits for it, instead of staying broken until someone restarts it. It tries again until the database answers, and accepts requests only once the tables are there and the stored webhooks are read. A refused password or a failed migration now stops the start with the error, where the server used to run and fail every request. `/api/health`, and the Postgres adapter's own `healthCheck()`, no longer say healthy before the tables are ready. Storage adapters can offer the same with an optional `waitUntilReady()`.
