---
'@trokky/trokky': patch
---

An account created without a list of permissions now gets the documented permissions of its role. Writers and authors got a viewer's, and editors could not delete or publish. Changing someone's role without naming permissions now gives them the new role's, in place of any custom list. Accounts made in the Studio were not affected: it always sends the list. An account created earlier through the API keeps the permissions it was stored with, until they are changed.
