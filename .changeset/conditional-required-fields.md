---
'@trokky/trokky': patch
---

A field with a `conditional` rule is now validated only while the rule shows it, as in the Studio. Since 3.6.0 made `required` apply to every field type, the server rejected saves where such a field was hidden (for example the video of an image slide), and the editor had no way to fill it in. The server evaluates the rule against the field's raw sibling values exactly as the Studio does (operators, defaults, a boolean `hidden` taking precedence), at the top level, in nested objects and in array items. A value left in a hidden field is ignored, as the Studio ignores it. Nested fields declared in array form also keep their `conditional` and `hidden` keys when the schema loads; they used to be dropped.
