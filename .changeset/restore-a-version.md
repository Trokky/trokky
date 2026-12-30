---
'@trokky/trokky': patch
'@trokky/studio': patch
---

Restore an earlier version of a document. Each entry of the History panel has a "Restore this version" button, which shows what will change before anything is saved. The restore is a new save, so nothing leaves the history and it can itself be undone. It needs the right to edit, and never publishes or unpublishes. The API has it as `POST /collections/:collection/:id/restore`. It needs a storage adapter that keeps a history: filesystem or Postgres.

On Postgres, each save is now listed once in the history instead of twice. The history also shows who made each change to people who cannot read the accounts, for changes made from this version on, and its details are readable in dark mode.
