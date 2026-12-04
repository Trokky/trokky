---
'@trokky/studio': patch
'@trokky/trokky': patch
---

Collapsed items of an array of objects are no longer blank rows. Each row shows a thumbnail (the first image the item holds, fields declared as images first), a title and a subtitle. The title comes from the item's title, name, label or heading; then the item definition's own `title` or `titleTemplate`, as before; then a title one level down in its nested objects; and as a last resort "Item 2". The subtitle is the option title of the item's first filled choice field. A schema can pick the fields itself with `preview: { title, subtitle, media }` on the item, where each entry is a field path (`content.title`) or a list of paths tried in order.
