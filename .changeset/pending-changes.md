---
'@trokky/trokky': patch
'@trokky/studio': patch
---

Changes to a published document can wait until someone applies them. Set `pendingChanges: true` on a content type: from then on, saving a published document keeps the changes apart, and the site goes on showing the published version. Someone with the publish right looks at the differences and applies them, or discards them. The dashboard lists what is waiting. Nothing changes for content types without the option.

In a content type with the option, changing a published document directly through the API or an AI assistant (MCP) needs the publish right, and restoring a version of a published document waits to be applied too.

The preview of a change now shows the words of rich text instead of its HTML.
