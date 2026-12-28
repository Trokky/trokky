# @trokky/trokky

## 3.6.9

### Patch Changes

- 0a50baa: Sign in with your email address as well as your username: the Studio's field said both, but only the username worked. Capitals in an email address no longer matter, for signing in, resetting a password or creating an account. Refusing an unknown account now takes about as long as refusing a wrong password.

## 3.6.8

## 3.6.7

### Patch Changes

- 10a79be: Public forms can be protected in the config, and a failing custom route no longer stops the server.

  - **Public forms.** A route in `routes` takes `form`. `form: {}` asks for a valid CAPTCHA token, used once, and limits each visitor to 300 requests and 30 accepted forms an hour. List the `fields` and the handler gets those only in `req.body`, checked and cleaned, and one email address receives at most 5 accepted forms an hour. Past a limit the answer is `429` with `Retry-After`; a use is given back when the answer is a 5xx, as many times as the limit allows. Limits are kept in each process. A JSON or URL-encoded body can be 1 MB. `limits`, `maxBodySize`, `captcha: false` and `message` adjust all this.
  - **A warning at start** names the custom routes that anyone can call and nothing limits. Give them `form`, or `auth`, or `form: false` when the route protects itself, as a signed webhook does.
  - **Errors in custom routes.** A handler or a middleware that rejects now gives a 500. Before, the request never got an answer, and without `server.lifecycle.onError` Node stopped the process. `onError` still hears of these errors.
  - **Emails with what visitors typed.** `escapeHtml`, `cleanLine` (for a subject), `cleanText` and `plainName` (a name that can't carry a link) are exported from `@trokky/trokky/mail`.
  - **CAPTCHA.** Turnstile and reCAPTCHA checks give up after 10 seconds, and the token is refused. This also applies to sign-in.

- fcec27e: Updates packages with known vulnerabilities. **Update soon: before this, one anonymous request could stop a server** (`body-parser` before 1.20.9, GHSA-27r3-jxmh-p828).

  - `@trokky/trokky` now depends on `body-parser` 1.20.9 itself, so updating Trokky is enough for its own routes. If your own code calls `express.json()` or `express.urlencoded()`, it uses the copy that Express brings: run `npm update express body-parser`, then check that `npm ls body-parser` shows no version before 1.20.9 (or before 2.4.0 with Express 5).
  - `sharp` 0.35.5 or later and `nodemailer` 10.1.4 or later, both optional. With SMTP, `timeout` (10 seconds by default) now also covers the wait for the server's greeting: raise it if your mail server is slow to answer.
  - `react-router` 7.18.5 in Studio, and the MCP SDK 1.32 in `@trokky/mcp`.

## 3.6.6

### Patch Changes

- 4c436b0: A server that starts before its Postgres database now waits for it, instead of staying broken until someone restarts it. It tries again until the database answers, and accepts requests only once the tables are there and the stored webhooks are read. A refused password or a failed migration now stops the start with the error, where the server used to run and fail every request. `/api/health`, and the Postgres adapter's own `healthCheck()`, no longer say healthy before the tables are ready. Storage adapters can offer the same with an optional `waitUntilReady()`.

## 3.6.5

### Patch Changes

- 60732e1: Sessions can be ended, and guessing passwords and codes is limited. **Everyone signs in again once after this upgrade**: a session from an earlier version cannot be ended, so it is refused. API tokens and the applications people approved keep working.

  - **Sessions.** Changing a password, by any route, ends every session of that account; whoever changes it through `POST /auth/change-password`, as Studio does, stays signed in: it now returns new tokens in `data`. It answers 409 when the password was changed by someone else in the meantime. Signing out ends the session on the server too, with its refresh token. When storage cannot be read, `verifyAuthToken`, `refreshAuthToken` and `authenticateUser` throw: the token alone is no longer trusted, and a failure is no longer answered as a wrong password.
  - **If your own code checks Trokky's JWTs with the secret, call `core.verifyAuthToken(token)` instead.** Checking the signature alone does not see that a session was ended.
  - **Sign-in.** 10 wrong passwords per account from one address, and 50 per address, in 15 minutes, then `429`. An account is never locked for other addresses. The address follows Express's `trust proxy`, which `mount()` now takes from `server.trustProxy` (default 1, as before): set `false` for a server visitors reach directly, 2 behind a CDN and a proxy. A custom HTTP adapter must set `request.ip`.
  - **Two-factor codes.** 10 wrong codes in 15 minutes and 30 a day per account, whatever the method. A code and a sign-in challenge each work once. Asking a signed-in person for their password again allows 10 wrong ones in 15 minutes. These limits stay on when `security.rateLimit.enabled` is `false`, and cover enrolling a second factor.
  - **Several server processes.** Attempts are counted in each process, and forgotten at a restart, unless you build `TrokkyCore` yourself and pass it a `rateLimiter` with a shared store, as on Workers. Ended sessions are kept in your data storage; a custom adapter needs `saveAuthFlowState`, `getAuthFlowState` and `consumeAuthFlowState` for that, and `saveUserIf` so that two password changes at the same moment cannot overwrite each other. Without them signing out lasts until the process restarts, and the server says so when it starts. `consumeAuthFlowState` must leave a record of another kind in place, and saving a `session_revoked` or `oauth2_grant_revoked` record again must never bring its expiry forward.
  - **`@trokky/client`.** `refreshAuth()` lost the new access token, so the client was signed out after its first renewal. `logout()` now ends the session on the server also after a renewal, or with a refresh token alone.
  - **Studio.** A request that was waiting for a renewal is no longer sent again as somebody else who signed in on the same browser meanwhile.
  - **Rate limits.** `security.rateLimit.windowMs` and `maxRequests` were ignored and now apply: check them before upgrading. They are the budget of each operation for all visitors together, not per visitor. The default stays what it was in practice, 1000 a minute. `limits` sets a different budget for one operation. Password reset is now really limited to 3 emails an hour per address.
  - **CAPTCHA.** `core.verifyCaptcha()` answers `success: false` in production when no CAPTCHA is configured, instead of `true`. Pass `{ required: true }` to refuse everywhere. A `captcha` section with an empty key is reported at start.
  - **Media.** Uploaded files are served with `nosniff`. An SVG opened directly runs no script, and types that are not known to be safe to show are downloaded. The media proxies of `@trokky/client/server` pass these headers on. Purge your CDN if it cached media. Fixes #58.

## 3.6.4

### Patch Changes

- eccc43b: Collapsed items of an array of objects are no longer blank rows. Each row shows a thumbnail (the first image the item holds, fields declared as images first), a title and a subtitle. The title comes from the item's title, name, label or heading; then the item definition's own `title` or `titleTemplate`, as before; then a title one level down in its nested objects; and as a last resort "Item 2". The subtitle is the option title of the item's first filled choice field. A schema can pick the fields itself with `preview: { title, subtitle, media }` on the item, where each entry is a field path (`content.title`) or a list of paths tried in order.
- cf58dd1: A field with a `conditional` rule is now validated only while the rule shows it, as in the Studio. Since 3.6.0 made `required` apply to every field type, the server rejected saves where such a field was hidden (for example the video of an image slide), and the editor had no way to fill it in. The server evaluates the rule against the field's raw sibling values exactly as the Studio does (operators, defaults, a boolean `hidden` taking precedence), at the top level, in nested objects and in array items. A value left in a hidden field is ignored, as the Studio ignores it. Nested fields declared in array form also keep their `conditional` and `hidden` keys when the schema loads; they used to be dropped.

## 3.6.3

### Patch Changes

- 0018532: The missing or placeholder JWT secret error no longer tells Cloudflare Workers users to edit `trokky.config.ts`, which their projects do not have: it says how to set `TROKKY_JWT_SECRET` on a server, and on Workers with `wrangler secret put` or `.dev.vars`. `defineConfig()`'s own refusal says the same instead of "JWT secret is required in production".

## 3.6.2

### Patch Changes

- 7d5f496: `CloudflareR2Adapter` accepts any R2 bucket binding. Its `bucket` option is now typed structurally (`R2BucketLike`) instead of from `@cloudflare/workers-types`' module exports, which a Worker typing `env.MEDIA` from the package's globals or from `wrangler types` could not pass without a cast.

## 3.6.1

### Patch Changes

- 8cfb010: The consent screens label the diagnostics scope "Read site diagnostics (needs permission to view settings)" instead of naming the internal permission, and a checkbox whose label wraps now lines up with the label's first line.

## 3.6.0

### Minor Changes

- fc86f2b: The JWT signing key can no longer be missing or a placeholder in production without anyone noticing.

  - In production Trokky refuses to start when no secret is set (`security.jwtSecret` or `TROKKY_JWT_SECRET`). It used to generate a random key without a word, so every restart signed everyone out and replicas rejected each other's tokens.
  - It also refuses a placeholder: values such as `change-me-in-production`, `your-secret-key-here`, `replace-me`, `dev-secret-do-not-use-in-production` or a bare `secret`. Those come from examples, and anyone who has read the example can sign tokens for the site. A secret shorter than 32 characters is accepted with a warning; a blank one counts as missing.
  - A real `TROKKY_JWT_SECRET` now wins over a placeholder fallback in config (`process.env.JWT_SECRET || 'change-me'`), so setting the variable the error names is enough.
  - Production means: `env` in the config or `NODE_ENV` says production, or names anything other than development or test (`staging`, `prod`). A config left on `env: 'development'` no longer switches the check off on a server with `NODE_ENV=production`.
  - Edge runtimes have no `NODE_ENV`: a Worker in production should pass `env: 'production'` to `TrokkyCore` to get the same check.
  - The Express integration no longer supplies the fixed key `dev-secret-change-in-production` in development. It applied to any deployment without `NODE_ENV=production`, which made it a public signing key on such sites. Development now uses a random key per process and logs one warning: set `TROKKY_JWT_SECRET` in `.env` to keep Studio sessions across restarts.
  - `defineConfig()` accepts `TROKKY_JWT_SECRET` as the production secret, like the engine does.
  - The unused `DEFAULT_AUTH_CONFIG` export, which carried a hard-coded key, is removed.

  Before upgrading a production site, make sure it sets a real secret. A config that falls back to a placeholder when its variable is unset will refuse to start until the variable is set.

- da2b198: Schema mistakes that used to pass silently are now reported, and `required` means required for every field type.

  - **Unknown top-level schema keys** are still dropped, but now with a warning at startup naming the key and, when one is close, what was probably meant: `Schema "homepage": unknown key "isSingleton" is ignored (did you mean "singleton"?)`.
  - **Field types nothing knows** (neither one of the 23 built-in types nor declared) get a warning naming the field path and the closest built-in type: `field "body" has type "richText" ... (did you mean "richtext"?)`. Such a field has no server validation and no Studio editor. A custom Studio field type is declared with `features.customFieldTypes: ['stars']`, which stops the warning.
  - **`features.strictSchemas: true`** turns both warnings into a startup error listing every problem in the schema.
  - **`required: true` is enforced for every field type.** The validator used to check presence only for some types: a required `media` or `date` field accepted `null`, and the fourteen types without a server-side case (`richtext`, `text`, `image`, `email`, ...) accepted anything, including nothing. Required fields of any type, including required properties inside `object` fields, now reject a missing or `null` value.
  - Required items in an array (`of: { type: 'media', required: true }`) reject a `null` item, as required string items already did.
  - Object fields written in array form inside a schema (`fields: [{ name: 'href', type: 'url', required: true }]`) are validated by field name. They were keyed by array index, so a required property in that form could never be satisfied.
  - An auto-created singleton is still created when its schema has required fields, nested ones included: it is an empty document for an editor to fill in, and the required fields are checked when it is saved. Before, a singleton with a required `reference` or `media` field silently failed to auto-create.
  - Unpublishing always works: a request that only sets `_status` to `draft` does not re-check required fields, so a document that predates a field becoming required can still be taken offline.

  Upgrade note: a write that leaves a required field empty is now refused with a validation error for these types too. That covers editing or publishing a document saved before the upgrade with a required field empty (for example after a field was made required), and `trokky restore` of such a document. Fill the field, or make it optional, first.

### Patch Changes

- 36c06b1: When the configured storage adapter is not registered, the startup error now gives the fix. Adapters register themselves when their module is imported, so the usual cause is a missing import, not a missing package:

  ```
  Data adapter "postgres-data" is not registered (registered data adapters: filesystem-data). Adapters register themselves when imported: add

    import '@trokky/trokky/adapters/postgres-data'

  to the file that creates the server, before it runs. If the import is there, check that your bundler keeps side-effect imports.
  ```

  A media adapter configured under `storage.data` (or the reverse) is called out as such, and a near miss such as `postgres` suggests `postgres-data`.

  The Express integration no longer appends its own list of adapters to this error. That list named packages that do not exist (`@trokky/adapter-filesystem-data`, `@trokky/adapter-dynamodb`), left out `postgres-data`, and told the reader to install a package.

- 64db613: A create that names an existing document id (`POST /collections/:collection` with `id`) replaces that document, and no longer treats the document's own slug as taken. It used to come back with a suffix (`first` became `first-2`), which broke the document's URL; `trokky restore --preserve-ids` writes this way. Another document asking for the same slug still gets a unique one.
- f03a51f: `GET /system/doctor` reports the problems that otherwise fail silently, for `trokky doctor` in the CLI:

  - **Signing key:** whether a real JWT secret is set, or the process signs with a random key.
  - **Schemas:** unknown top-level keys and field types, as found at startup.
  - **Storage persistence:** filesystem storage directories outside a volume, as found at startup in production, or why it was not checked.
  - **Stored content:** every stored document is validated under the current schema rules. A document that fails cannot be saved until it is fixed, so it is reported as a failure, with the fields involved and its id. Document files that cannot be read at all (a corrupt JSON file, which listings skip) are failures too. Documents with no draft/published status are a warning. The scan pages by id and stops after 50,000 documents, saying so.

  The report carries names, counts and ids only, never the key or field values. One scan runs at a time and its report is reused for a minute, so the endpoint cannot be used to load the database. It needs `settings:read`, which admins hold by default. CLI and agent sessions reach it through a new OAuth scope, `system:read`, which carries `settings:read` only for a user who holds it; the Studio's consent screens label it.

  Data adapters may implement an optional `listUnreadableDocuments(collection)`; the filesystem adapter does.

- 913171c: A production site on the filesystem adapters now hears at startup when its content will not survive the next deploy. In a container, anything written outside a mounted volume lives in the container's own layer and is discarded when the container is replaced; nothing fails, the site simply starts empty.

  At startup in production, the Express integration looks up every directory the filesystem adapters write to (content, users, API tokens, settings, webhooks, sign-in flow state, audit logs, media) in the Linux mount table (`/proc/self/mountinfo`) and logs a warning for each one that is on the container's own filesystem (overlay) or in memory (tmpfs), naming the directory and where to mount a volume:

  ```
  Media files are stored in /app/media, which is on the container's own filesystem, not a mounted volume: they will be lost when the container is replaced (the next deploy). Mount a persistent volume at /app/media or a parent directory.
  ```

  Directories on a volume produce nothing, and neither do systems without a mount table (macOS, Windows). The check only reports what it can see: it recognises a container root on overlay (including rootless Podman's fuse-overlayfs) or aufs, and memory filesystems anywhere. A container root on btrfs or zfs, a VM whose root is ext4, or a Kubernetes `emptyDir` on disk look like persistent storage to it and are not reported.

- 7d89675: Image transform parameters that the server does not apply are no longer silent. `GET /media/:id/file` serves the stored file as it is; the `?w=`, `h`, `fm`, `q`, `fit`, `blur`, `sharp` and `grayscale` parameters that `imageUrl()` emits only take effect where an image pipeline in front of the server (a CDN, a transforming object store) reads them. Without one, a request such as `?w=800&fm=webp` used to return the original file with a plain `200`, which looks like a resized image and is not.

  Now such a response carries `X-Trokky-Origin-Ignored-Transforms: w,fm` naming the parameters the origin did not apply (exposed to cross-origin frontends through `Access-Control-Expose-Headers`), and the server logs one warning per process the first time it happens, pointing at `media.variants` for sizes generated at upload time.

- 4180451: Claiming a new site works on Postgres. The Studio's claim form asks for a username, email and password only, and the Postgres adapter wrote the missing first and last names as NULL into columns that do not allow it, so every claim failed with a 500 and a Postgres site created without `adminUser` had no way to get an administrator. Users without names are now stored with empty names, and clearing a name stores an empty one. A successful claim is also no longer written to the audit log as FAILED.

## 3.5.6

### Patch Changes

- f6a08f5: Fix: unticking Active when editing a user in Studio now deactivates them. `PUT /users/:id` did not map Studio's `active` field to `isActive`, so the account kept signing in; `active` must now be a boolean.

  Security fixes in user management and webhooks:

  - Webhooks no longer receive secrets carried by user events: the plain password-reset token (`user.password_reset_requested`), the email OTP code (`user.mfa_otp_requested`), invite tokens, and the user's password hash, MFA data, passkeys, linked OAuth accounts and preferences. A webhook subscribed to `user.*` could previously reset any account's password. In-process listeners, such as the mail notifications, still get the full event.
  - A non-admin holding `users:write` can manage users but can no longer create, change or delete an admin account, or give anyone the admin role (403). Previously they could set an admin's password and sign in as them.
  - Nobody can change their own role, permissions or active state through `PUT /users/:id` (403), so an admin cannot lock themselves out. Studio's edit form, which sends these fields unchanged, still works.
  - `PUT /users/:id` accepts only the fields the edit form changes (`username`, `email`, `firstName`, `lastName`, `fullName`, `role`, `permissions`, `isActive`/`active`, `profileImage`, `preferences`, `password`), ignores `id` and timestamps, and refuses anything else with a 400. MFA, passkeys and linked OAuth accounts can no longer be written through it; they have their own endpoints.
  - The users API shows whether MFA is on and with which methods, but no longer returns TOTP secrets, backup code hashes or trusted devices.
  - Setting a password through `PUT /users/:id` emits `user.password_changed`, like change-password and password reset.

## 3.5.5

### Patch Changes

- b2b9c3e: Fix: a password set while editing a user in Studio now works at sign-in. `PUT /users/:id` copied the new password into the user record without hashing it, so the old password hash stayed in place and the new password was refused. `updateUser` now validates the new password and stores only its hash, and the users API refuses a client-supplied `passwordHash`. With the filesystem data adapter, the clear-text password was also written to the user's JSON file (it was never returned by the API); the adapter now drops that key on the next write to the user, such as a sign-in. Postgres and D1 never stored it.

## 3.5.4

## 3.5.3

## 3.5.2

### Patch Changes

- ae1f176: `@trokky/mcp` works on several sites, signed in through the browser instead of with a
  hand-made token.

  Ask the agent to add a site (`add_site` with its URL) or run
  `npx @trokky/mcp login <url>`: open the link, check the code, untick any access you don't
  want to give, and approve. Every content tool takes an optional `site`; `list_sites`,
  `set_default_site` and `remove_site` manage them. Sessions renew themselves.

  Sites live in `~/.trokky/config.yaml`, the Trokky CLI's file, so a site signed in with either
  tool works in both. The two follow one lock-and-rename protocol, so neither loses the other's
  writes or token renewals. `TROKKY_URL` with `TROKKY_TOKEN` still pins one site with an API
  token.

  Trokky gains a built-in OAuth2 client, `trokky-mcp`, so the consent screen names the
  requester "Trokky MCP (AI agent)". Like the CLI's, it cannot be made trusted.

  A sign-in tells the site who is asking: `trokky-mcp/3.5.2 (claude-code; macOS; laptop-name)`
  (or `trokky-cli/...` from the CLI) appears under Connected applications, so two machines or
  two agents can be told apart before revoking one. The machine name is sent only with the
  sign-in, not with every request.

- ae1f176: Security: OAuth2 tokens are scoped, and device login works across processes.

  **OAuth2 scopes now limit what a token can do.** A device-flow or authorization-code token used
  to carry its user's full rights whatever scopes it was granted, so approving "read content"
  gave an admin's token full admin power. Now its rights are the scopes intersected with the
  user's own permissions. It is never treated as admin, and a user limited to some collections
  stays limited to them. Such a token cannot reach any account or security route (passkeys, MFA,
  linked logins, approving other devices or applications, `/auth/refresh`). The one exception is
  `GET /auth/me` with the `profile` scope.

  **No second-factor secrets over the API.** `GET /auth/me` returned the user's TOTP secret and
  backup-code hashes: anyone holding a session could clone the second factor. It now returns
  neither (a `backupCodesRemaining` count instead), and an OAuth2 token gets only a minimal
  profile (id, username, email, name, role).

  **Audit history follows read access.** `/audit-logs/documents/:id` and `/audit-logs/actors/:id`
  returned every entry, including full document content before and after each change, to any
  signed-in caller. They now return only entries from collections the caller can read.

  **Linking a Google account needs a link flow.** The callback took the account to link from the
  request's own credential when the flow had been started as a sign-in. It now links only to
  the user who started a link flow.

  **Every token is accepted only where it belongs.** OAuth2 refresh tokens and MFA pending/setup
  tokens are no longer accepted as bearer credentials. An OAuth2 access token can no longer be
  exchanged at `/auth/refresh` for a Studio session.

  **The person approving chooses the scopes.** The device and authorize consent screens list
  each scope with a checkbox. What is left ticked is what the application gets, and it can only
  narrow the request. A new approval replaces the stored consent instead of adding to it, so a
  narrowing sticks. Two decisions on one device code (two clicks, an approve and a deny) no
  longer both succeed: exactly one wins. `POST /auth/authorize` now re-checks the client, the redirect URI (for a
  denial too, which was an open redirect), the PKCE challenge and the scopes.

  **New scopes `content:publish` and `media:delete`**, which the CLI's `restore` and `clean`
  need once scopes are enforced.

  **Device and authorization codes live in the data adapter**, like Google sign-in state and
  passkey challenges, instead of process memory. So device login works on Workers and behind
  more than one replica. The Postgres adapter gains the `saveAuthFlowState` it was missing: until
  now every flow on Postgres silently fell back to process memory. Adapters can implement the new
  optional `getAuthFlowState`.

  **`GET /.well-known/oauth-authorization-server`** is routed (under the API path), with every
  scope listed.

  **Route errors answer with the right status.** A handler that authenticated outside its own
  error handling (23 account routes) threw, which reached clients as a 500 on Workers. Every
  handler's errors are now mapped to 401/403/400.

  **Trusted clients.** A client in `oauth2.clients` can be marked `trusted: true`: an
  organisation's own application built on Trokky sign-in. Its tokens act as the signed-in user
  with the user's own role and permissions, whatever scopes they carry, so they pass
  `auth: 'admin'` custom routes. Like every OAuth2 token they are refused on account and
  security routes and on administration (users, API tokens, webhooks, settings changes), and
  `/auth/me` gives them a minimal profile. Trust is checked when a token is used: marking a
  client trusted upgrades its outstanding tokens too. The built-in `trokky-cli` client cannot
  be made trusted. Default false.

  **Connected applications.** Each OAuth2 approval is now a grant the person can see and take
  back. Account settings lists the applications signed in as you (the CLI, an AI agent through
  the Trokky MCP server, a site's own tools) with their access and when they were last used,
  and **Revoke** ends every token the application holds at once. Admins see every user's under
  Users > Applications. `POST /auth/revoke` (RFC 7009, advertised in the server metadata) lets
  an application give its access back: `trokky logout` and the MCP server's `remove_site` do.
  New routes: `GET /auth/grants`, `DELETE /auth/grants/:id`, `GET /admin/oauth-grants`,
  `DELETE /admin/users/:userId/oauth-grants/:id`.

  **Changes made through an application say so.** A document's history reads "Updated by amen
  via Trokky MCP (AI agent)" instead of passing the agent's edits off as the person's own
  (`metadata.via` on the audit entry). Document Info shows contributors' names, not user ids.

  **Upgrading:**
  - OAuth2 tokens issued before this release belong to no grant and are refused. Everyone
    signed in through an application signs in again once: `trokky login`, the agent's
    `add_site`, and a site's own OAuth2 clients such as an organisation's own admin tool. API tokens and
    Studio sessions are unaffected.
  - A site whose own application relies on OAuth2 tokens acting as the full user (for example
    calling `auth: 'admin'` custom routes) must mark that client `trusted: true`, or its calls
    will be refused.
  - A site that restricts the built-in `trokky-cli` client's `allowedScopes` must allow
    `content:publish` and `media:delete` for the CLI's `restore` and `clean`.
  - CLI logins made before this release requested neither publish nor media delete. Update
    the CLI, then run `trokky login` again, for `restore` and `clean`.

## 3.5.1

### Patch Changes

- e943953: Security: authorization on media and API tokens, and an authenticated default for the fetch handler.

  **`createFetchHandler` now requires authentication by default**, as Express always has. Before,
  a Worker built with `createFetchHandler({ core })` — the template, generated sites and the
  deployment docs all did this — served every protected route to anonymous callers: listing
  users, minting API tokens, writing documents. Nothing changes for Studio, which already sends
  its token. A headless frontend that read the API anonymously now needs an API token
  (`@trokky/client`'s `apiToken`). To keep an API deliberately open, pass
  `authentication: { enabled: false }`.

  **Media routes check permissions**, not just that the caller is signed in: `media:read` to list
  and get, `media:upload`, `media:edit` to update and regenerate variants, `media:delete` to
  delete. A read-only API token can no longer delete media. File and variant serving stay public.
  Users are judged on their stored permissions plus their role's defaults, so accounts created
  before a role gained a permission are not locked out. Following the role table, authors and
  writers can no longer edit or delete media; editors and admins can.

  **Token routes require `tokens:read` / `tokens:write` / `tokens:delete`** (admins have all
  three). Before, any signed-in user could mint an API token with any permissions. A token can
  no longer be granted a permission its creator does not hold, and permissions must be
  well-formed `resource:action` strings. An API token that mints tokens cannot grant token
  permissions, and its children cannot outlive it. `createdBy` now records the real creator
  instead of `'system'` — for attribution only: an API token's session is its own
  (`api-token:<id>`), never its creator's account.

  **Publishing on create needs publish permission.** Creating a document with
  `_status: 'published'` checked only write permission, so a token that could draft could also
  put content live; it now needs `publish`, as changing the status on update always has. The same
  applies to a create that names an existing `id` (which overwrites that document) and would
  unpublish it. `_status` must be `'draft'` or `'published'`; anything else is a 400 instead of
  being stored and read as neither.

  **Search only returns what the caller may read.** `GET /search` checked only that the caller
  was signed in, and returned matches from every collection and the media library. Results now
  come only from collections the session can read, and media only with `media:read`.

  **Concurrent requests with one API token no longer fail on filesystem storage.** Every request
  made with an API token rewrites its usage record, and the filesystem adapters wrote through a
  temp file with a fixed name, so two concurrent requests could collide and one came back 401.
  Temp files are now unique per write, and failing to record usage no longer fails the request.

  **API token expiry is enforced.** `expiresAt` was stored but never checked; an expired token now
  fails authentication, and creating a token with a past or malformed `expiresAt` is a 400.

  **Before upgrading a site**, check its API tokens: a token that reads media metadata
  (`GET /media`, `GET /media/:id`) now needs `media:read`, and a token whose `expiresAt` has
  passed stops working. Media file URLs (`/media/:id/file`, variants) are unaffected.

## 3.5.0

### Minor Changes

- 7a03e92: New `s3-media` adapter: media on any S3-compatible object store — R2 from a Node process, plus
  MinIO, Backblaze B2, Spaces, Ceph and AWS. Until now the only way to keep media off local disk
  was the R2 _binding_, which exists only inside a Worker, so a Node install had to have a volume.

  Import `@trokky/trokky/adapters/s3-media` and configure `endpoint`, `bucket`, `accessKeyId`,
  `secretAccessKey`. `aws4fetch` (11KB, WebCrypto) is a dependency, so there is nothing to install
  separately.

  It shares a key layout with `cloudflare-r2`, so one bucket can be handed from a Worker to a Node
  server and back — pinned by a test that writes with one adapter and reads with the other. Inside
  a Worker the binding is still the better choice: faster, and no credentials to hold.

  Unlike the binding, SigV4 can sign a URL, so `getFileUrl` and `getVariantUrl` return presigned
  URLs when no `publicBaseUrl` is set instead of returning null. **That URL is itself the
  authorisation** — a time-limited read grant, not a public link — so treat it accordingly; the
  `MediaStorageAdapter` interface now says so.

  Also fixes the Express config types, which named a `'s3'` adapter that never existed and omitted
  every S3 option, so there was no type-checking way to configure this through `TrokkyExpress.create()`.

## 3.4.1

### Patch Changes

- 7d7058b: The first-boot claim is now reachable on Workers.

  `GET`/`POST /auth/claim` shipped in 3.3.0 reachable from an Express deployment and absent from the `fetch` handler: `TrokkyRoutes` keeps an explicit route list that `findRoute` consults, and the claim was only ever in the handler group's own list. A Worker answered "No route for POST /auth/claim" while the same package served it fine under Express.

  Fixed, and pinned: a test now asserts that every route any handler group defines is findable through the router, so a route can no longer exist for one runtime and not the other.

## 3.4.0

### Minor Changes

- 8526c51: Image variants on Workers: the `cloudflare-images` processor, backed by the Images binding.

  ```ts
  media: {
    imageProcessor: 'cloudflare-images',
    imageProcessorOptions: { images: env.IMAGES },
  }
  ```

  Variants are made once, at upload, through `env.IMAGES` on the raw bytes, and stored in R2 through the existing `saveVariantFile` pipeline. That shape is deliberate: the binding never needs the bucket to be public, and because a binding call bills every time while URL transformations bill once per unique transformation per month, doing it once at upload is a one-time cost rather than a recurring one. Every variant is retried — the real service fails roughly one call in fifteen transiently — and a failure that survives the retries is reported on the media record, not swallowed.

  Requires an `images` binding in `wrangler.jsonc`. `fit: 'fill'` and `'outside'` map to Cloudflare's nearest crop behaviour, since it has no stretch.

## 3.3.0

### Minor Changes

- 62f862b: First-boot claim: create the first administrator from the browser, not from the deployment.

  A one-click deploy has nowhere safe to put an admin password. Baking one into a template means every Trokky deployed from it shares a credential; prompting for one at deploy time makes the first thing a newcomer does be inventing a password in a form they cannot see the product behind. So an instance with no users is now _claimable_: the first person to open Studio creates the administrator.

  ```
  GET  /api/auth/claim   ->  { claimable, secretRequired }
  POST /api/auth/claim   ->  { username, email, password, secret? }
  ```

  Both are unauthenticated by necessity — there is nobody to authenticate as yet — so the guards matter more than usual:

  - **It works exactly once.** Claiming requires _zero_ users, not merely no admin, so it closes the moment any account exists and cannot reopen.
  - **A concurrent claim cannot produce two owners.** If two requests both get past the check, the lowest user id wins and the other withdraws its account — decided by id rather than by timing, so every instance resolves it identically.
  - **A rejected attempt leaves the instance claimable**, so a wrong guess cannot lock the real owner out.
  - **A successful claim signs you straight in**, rather than bouncing you to a login form to retype what you just typed.

  **Set a claim secret for anything that will sit on a public URL before it is claimed.** `security.claimSecret`, or `TROKKY_CLAIM_SECRET`, makes the claim require it. Without one the claim is open to whoever reaches the instance first — the same model as every comparable self-hosted CMS, and only safe because the window is meant to be the minute between deploying and opening the link. The secret is a deploy-time token rather than a password: shown on screen, used once, never typed again.

  `security.adminUser` and `TROKKY_ADMIN_EMAIL`/`TROKKY_ADMIN_PASSWORD` still work and are unchanged. An instance created either way is already claimed, so the new endpoints simply report that.

## 3.2.0

### Minor Changes

- b976e31: A Cloudflare D1 data adapter, written against the conformance suite.

  ```ts
  import '@trokky/trokky/adapters/cloudflare-d1'

  storage: { data: { adapter: 'cloudflare-d1', options: { database: env.DB } } }
  ```

  It passes all 113 conformance tests (134 cases with the divergent-field matrix expanded) — the same suite the filesystem and Postgres adapters answer to, which exists because those two silently disagreed in eight ways. The suite runs against a **real D1**: Miniflare boots workerd and hands back a `D1Database`, so actual D1 semantics are exercised from an ordinary Node test run, with no separate runner. It has no external dependency, so unlike the Postgres runner it never skips.

  SQLite differs from Postgres in ways that stay invisible until a test fails, so the notable choices are deliberate:

  - **Timestamps come from JS, never from SQL.** SQLite's `CURRENT_TIMESTAMP` has one-second resolution, and the ordering fixtures are 20ms apart.
  - **Document payloads are one JSON text blob**, so `0`, `false`, `''`, `null` and absent stay distinguishable.
  - **Filters compare `json_type` as well as value**, because `json_extract` collapses JSON booleans to 0/1 and `false` would otherwise match a stored `0`.
  - **Sorts use `json_extract`**, which yields real SQL numbers; the text accessors sort 13 before 2.
  - **No `beginTransaction`.** D1 has no interactive transactions. The three places needing atomicity each do it in one statement: the document upsert via `ON CONFLICT`, `saveUserIf` via a conditional `UPDATE … RETURNING`, and `consumeAuthFlowState` via `DELETE … RETURNING`, which is what makes single-use auth state safe across isolates.

  Also exports `@trokky/trokky/adapters/cloudflare-d1`, registering itself as `cloudflare-d1` for the `edge` and `cloudflare` environments.

- 6b0b978: A Cloudflare R2 media adapter, and the media conformance suite it is written against.

  ```ts
  import '@trokky/trokky/adapters/cloudflare-r2'

  storage: { media: { adapter: 'cloudflare-r2', options: { bucket: env.MEDIA } } }
  ```

  **The suite came first.** There was no media conformance suite at all: the filesystem media adapter was the contract by accident, and a second implementation would have shipped unvalidated. `media-conformance.ts` now pins what `MediaService` and the media routes actually depend on — 63 cases covering upload validation, byte-exact round-tripping of non-UTF-8 content, metadata merge semantics, listing filters, sorting, pre-pagination totals, and the variant lifecycle. It is specified against the real call order the service produces, not against whatever one adapter happens to do. Optional interface methods are declared by each runner rather than probed at runtime, so a method going missing fails a runner instead of silently skipping a test.

  `FilesystemMediaAdapter` passes it, and so does the new R2 adapter — against a **real R2 bucket**, via Miniflare, the same way the D1 runner gets a real D1.

  R2 is a flat object store with no metadata queries and no transactions, so:

  - **Bytes and description are separate objects.** `files/<id>` and `meta/<id>.json`: renaming a photo must not rewrite 12MB, and serving it must not parse JSON.
  - **The listing carries its own index.** Sortable and filterable fields are mirrored into each record's `customMetadata`, so `listMedia` filters, sorts and counts from one `list()` sweep and reads full records only for the page it returns. Listing 900 files is one sweep, not 900 GETs.
  - **The record object is the authority on existence.** Written last on upload, deleted first on delete, so an interrupted operation can orphan bytes — which `cleanup()` reclaims — but never leave a listing entry pointing at nothing.
  - **Variant keys carry no format.** `variants/<id>/<name>` with the format in `customMetadata`, so re-encoding a variant overwrites it instead of leaving both formats behind.
  - **Caller metadata is namespaced.** `updateFile({ size: 0 })` cannot shadow the real size in the listing index.

  A `prefix` option lets one bucket host several installs, isolated from each other. `getFileUrl`/`getVariantUrl` return direct URLs when `publicBaseUrl` is set and null otherwise — a bucket binding cannot presign, so the alternative is serving bytes through Trokky's own media routes.

- 638f265: Serve Trokky from a web-standard `fetch` handler, so it can run on Cloudflare Workers, Deno and Bun.

  ```ts
  import { createFetchHandler } from '@trokky/trokky/workers'

  const handler = createFetchHandler({ core, basePath: '/api' })
  export default { fetch: (request: Request) => handler(request) }
  ```

  The route layer already spoke `HttpRequest` → `HttpResponse` and knew nothing about any framework. On an edge runtime the incoming object is already a web `Request`, so the integration is a router lookup between two conversions: no Node streams, no `Buffer`, no `busboy`. Multipart uses the platform's own `request.formData()`, which yields the web `File` objects `HttpRequest.files` was already typed as.

  Also exports `@trokky/trokky/routes`. `TrokkyRoutes` was not exported from the package at all, so the framework-agnostic registry could not be reached from outside it.

  This is the runtime entry point only. Running Trokky on Workers end to end also needs edge-native storage adapters, which are not part of this release.

- 13b6dce: Retry transient media processing failures, and stop swallowing the ones that remain.

  Remote image processing is not reliable enough to call once. Measured against Cloudflare's real Images service, roughly **one call in fifteen** of a 6MB JPEG fails transiently — `Network connection lost`, `internal error; reference = ...`. `MediaService` used to catch those, log a warning and carry on, so the upload returned looking complete with no thumbnail attached. That is the same shape as the `autoThumbnail` write drop that cost 97 of 124 articles their images.

  Three steps now retry with exponential backoff and jitter — processing the image, writing each variant, and persisting the variant metadata. Jitter matters because variants are generated in a loop: a batch that fails together would otherwise retry together, in step, against the same overloaded backend. Input nothing can fix (`unsupported format`, `too large`) is not retried, so a permanent failure still fails fast.

  What survives the retries is **reported, not swallowed**. The media record gains an `imageProcessing` field:

  ```jsonc
  {
    "status": "partial", // or "failed"
    "failures": [
      {
        "stage": "save-variant",
        "variant": "thumbnail",
        "error": "Network connection lost.",
      },
    ],
    "failedAt": "2026-09-14T22:41:07.000Z",
  }
  ```

  Its absence means every variant was generated and stored, so a clean upload is unmarked and nothing downstream changes. Failures now log at `error` rather than `warn`.

  Uploads still do not throw when variants fail: the original file is stored and is what the user actually sent, so failing would send them to re-upload something already safe. The difference is that the record now says it is incomplete instead of looking finished.

  Upload and `regenerateMediaVariants` share one generation path, so their retry and reporting behaviour cannot drift apart.

  `withRetry` is exported from `@trokky/trokky` for adapters and custom processors that face the same problem.

- b976e31: Stop assuming a long-lived process: rate limit counters can be shared, and expired auth state is swept by requests rather than by a timer.

  **Rate limiting.** `RateLimiter` kept its counters in a plain `Map` with no seam to replace it. In one process that is exact and free. Across isolates it is a security bug wearing a performance costume: each isolate counts on its own, so the real limit is multiplied by however many are warm, and the limiter still looks like it works.

  Counters now live behind a `RateLimitStore`. The default is `MemoryRateLimitStore`, which is the previous behaviour exactly, so nothing changes for a Node deployment. `D1RateLimitStore` (from `@trokky/trokky/adapters/cloudflare-d1`) shares them across isolates using the D1 binding an install already has — no new binding to provision, which matters for one-click deploys. KV would be the wrong tool: its writes take up to a minute to propagate, so a limiter built on it would admit bursts it believes it has already refused.

  The unit of exchange is a **lease**, not a request, because `checkRateLimit` guards media reads as well as sign-ins and a shared write per request would be unaffordable. A limiter reserves a slice of the window's quota, spends it locally for free, and returns to the store only when the slice runs out: one statement per `leaseSize` requests. The error this introduces leans safe — an isolate evicted with credit unspent has still spent it, so churn makes the limit stricter than configured, never looser.

  **Auth flow state.** The OAuth and passkey routes swept expired state from a module-scope `setInterval`, which assumes a process outliving any request. On an edge runtime that fails twice: work at import time is restricted, and nothing runs between requests, so the timer is either rejected or never fires while still reading as correct. The sweep is now driven by a request, at most once a minute, and is never awaited. That is safe because expiry is already enforced on read, making the sweep pure garbage collection. The module-level "last known adapter" globals both routes kept for the timer are gone with it.

### Patch Changes

- cd9a33b: Remove four image processors that were never reachable.

  `cloudflare-images`, `cloudflare-transformations`, `cloudflare-transform-store` and `workers-images` were 1,234 lines that nothing could run: the factory case was commented out, `processors/index.ts` deliberately did not export them, and no test ever touched them.

  They also predate the Cloudflare Images binding, and three of them are built on mechanisms it supersedes — `fetch()` with `cf.image` and the URL transformation API, both of which need the source image publicly reachable, which an R2 bucket behind Trokky need not be.

  `cloudflare-images` stays in the public `media.imageProcessor` union as the reserved name for a real implementation, and now throws the same explicit "not yet implemented" error as `imagekit` and `imgix` rather than falling through to "unknown processor". The internal union drops the three names that only ever described the deleted files.

  No behaviour changes: every one of these already threw when selected.

- 93e3617: Bundle for Cloudflare Workers without the caller aliasing optional Node dependencies.

  `sharp`, `pg` and `bcrypt` never execute on Workers, and the code loading them already sat behind a dynamic `import()` for that reason. That is not enough: a bundler resolves a literal dynamic import whether or not the branch runs, and the surviving reference broke the Worker at startup with `Unable to resolve ... dependency "sharp": no matching module rules`. sharp pulls in `detect-libc`, which wants `fs` and `child_process`.

  Hiding the specifier behind a variable is not a fix either — workerd rejects a non-literal dynamic specifier at parse time, executed or not. So `sharp` is now loaded through `require`, which no bundler follows and workerd never parses, matching how `bcrypt` was already loaded. Node behaviour is unchanged; sharp is CommonJS anyway.

  A Worker build needs no `alias` entries now. `nodejs_compat` is still required, for `crypto`, `events` and `module`.

  Guarded by a test that bundles the edge entry points for a workerd target and asserts nothing external survives but Node built-ins, and that no Trokky source reaching the bundle uses a non-literal dynamic specifier. Both halves were confirmed to fail before the fix.

## 3.1.0

### Minor Changes

- 4f94b04: One place to say where the Studio lives: `studio.url`.

  The server needs the Studio's public URL for two things, the device-flow approval page and the base of links in system emails. It learned it from two places: `oauth2.verificationUri`, with a hard-coded `/studio` default, and a raw `STUDIO_URL` environment variable read inside the mail setup. Now `studio.url` (defaulting to `STUDIO_URL`) feeds both: the approval page is `<studio.url>/auth/device` and email links are based on it. `oauth2.verificationUri` remains as an explicit override. When neither is set and mail is configured, the server warns at boot that email links will point at localhost.

  Two `studio` keys turned out to be dead and are now ignored with a boot warning rather than kept: `studio.settings` (page size, drafts, versioning, autosave) was never read by the Studio, and `studio.fields` had no reader anywhere. The `customFields` option of `studioRouter()` goes with it.

  `studio.session` was dead by a bug: the server served it, but the Studio only read it from the bootstrap and the API merge copied branding alone. The merge now copies the session tuning too, so `refreshBuffer`, `warningBuffer`, `checkInterval` and `inactivityTimeout` take effect.

## 3.0.0

### Major Changes

- 36828ab: Studio mounts itself. The server no longer serves the admin UI, and the dependency cycle between `@trokky/trokky` and `@trokky/studio` is gone.

  **Before**, the server auto-mounted Studio from `config.studio` by dynamically importing `@trokky/studio/dist/server/assets.js`, a build artifact, behind a type-check suppression, and served a 404 in silence when that import failed. **Now** a site mounts Studio like any other router:

  ```ts
  import { studioRouter } from '@trokky/studio/express'

  const server = await startServer(config)
  server.app.use('/studio', studioRouter({ apiPath: '/api' }))
  ```

  Mount it before any catch-all (your Astro handler, `express.static`). The router serves the built SPA and injects only the bootstrap the UI needs: the API path, the mount path (read from `req.baseUrl`, so any prefix works), an optional explicit `backendUrl` for proxies that rewrite the Host header, and optional branding and i18n defaults for the login screen. Everything else Studio already fetches from the API. It mounts on Express 4 and 5.

  **Config changes, all refused with a message naming the fix:**

  - `studio.structure` moves to the top-level `structure`. The server reads it for singleton enforcement and the boot-time consistency check, so it was never only Studio's.
  - `studio.enabled`, `studio.path`, `studio.apiUrl` and `studio.requireAuth` are gone. The last two never did anything.
  - `studio.branding`, `studio.fields`, `studio.settings` and `studio.session` stay: they are served to the UI over `GET /config/studio`.
  - `mount()` no longer takes `studioPath`; `getMountedPaths()` returns only `apiPath`; `getInfo()` no longer reports `studioPath` or `studioEnabled`.
  - The device-flow approval URL is configurable as `oauth2.verificationUri`, defaulting to `${issuer}/studio/auth/device` as before.

  `@trokky/trokky` drops its optional peer dependency on `@trokky/studio`. `@trokky/studio` still depends on `@trokky/trokky` for types and translations, which is the normal direction. `@trokky/studio` gains the `./express` entry and loses the `./dist/server/assets.js` export.

## 2.0.7

### Patch Changes

- Updated dependencies [4712195]
  - @trokky/studio@2.0.7

## 2.0.6

### Patch Changes

- 1cf7c49: Stop discarding `_thumbnail` and other schema-declared underscore fields on write.

  `stripSystemFields` in the document handlers and in `DocumentService` removed every top-level key beginning with `_` except `_status` and `_type`, to keep clients from shadowing storage-managed metadata. But the schema registry injects `_thumbnail` for the autoThumbnail feature, and a project may declare its own underscore-prefixed fields. Those are editor content. Every thumbnail set through the API — from Studio, from `trokky restore`, from any client — was silently dropped: the response said success and the stored document had no thumbnail. Values written under v0.1.x remained readable, which hid the regression.

  Underscore keys that the collection's resolved schema declares as fields are now kept; undeclared ones are still stripped.
  - @trokky/studio@2.0.6

## 2.0.5

### Patch Changes

- 22dcdc1: Take the MFA TOTP issuer from configuration instead of a fixed name.

  Every instance enrolled TOTP under the same generic label, so an operator running more than one Trokky site saw identical entries in their authenticator app with nothing to distinguish them. The account name does not help either, since the same address is usually reused across instances.

  A new `security.mfa.issuer` setting controls the name. When it is not set the issuer falls back to the passkey `rpName`, which most deployments already set to the site's own name, then to the organisation name, then to the Studio title, and only then to the previous generic fallback. Existing installs therefore get a useful label without anyone editing configuration.

  Enrolment previously read the Studio title first, which commonly still holds its generic default, which is why every instance produced the same label. Configuration now takes precedence over it.

  Colons are stripped from the resolved issuer. The authenticator URI format separates the issuer from the account name with a colon, so one inside the issuer gave the label two separators and apps split on the first, mis-reading both halves. The two halves of the label are also encoded separately now, rather than encoding the joined string.

  Changing the issuer does not invalidate existing enrolments. The shared secret is what generates the codes and it is unchanged, so users keep working and keep their old label until they re-enrol. Only new enrolments pick up the new name.

- 15e998d: Fix the Studio OAuth callback page appearing to process the sign-in forever with no error. When the sign-in state was missing and no session existed — for example when the OAuth callback landed on a different hostname than the one that started sign-in — the page now shows a clear error instead of spinning indefinitely. The token exchange request is also given a 30-second timeout, so a request that never responds ends in the same error state instead of loading forever. In both cases the error screen offers a way back to the login screen. No behavioural change for successful sign-in, MFA, or account-linking flows.
- 621ff0e: Persist pending sign-in state so a restart does not fail a login in progress.

  OAuth login state with its PKCE verifier, and the WebAuthn challenge behind a passkey, were held in a map inside the server process. Both are written when a flow begins and read when it completes, so a restart between those two requests failed the sign-in with an invalid state error, and a deployment running more than one replica could not complete them at all: the second request may reach a different process than the first.

  Both now persist through the data storage adapter. Two optional methods were added to the adapter interface, `saveAuthFlowState` and `consumeAuthFlowState`, alongside `deleteExpiredAuthFlowStates` for the expiry sweep. The Postgres and filesystem adapters implement them; the Postgres adapter creates its table on start like the others, so no manual migration is needed.

  Consumption is a single atomic operation that returns the state and removes it, scoped to the flow it belongs to. These states are single use - an OAuth state is CSRF protection and a WebAuthn challenge must not be answerable twice - so reading and then separately deleting would let two concurrent callbacks both succeed. Postgres uses `DELETE ... RETURNING`; the filesystem adapter claims the file with a rename. Scoping to the flow also means a request carrying another flow's id neither receives nor destroys that state.

  An adapter that does not implement the methods keeps the previous in-process behaviour, so a custom adapter written against the older interface continues to work. An adapter that does implement them and then fails to write raises rather than silently falling back to memory, which would report a durability the caller does not have.

  On the filesystem these records hold PKCE verifiers and WebAuthn challenges, so they are written with private permissions rather than the adapter's defaults.

- ca26993: Stop writing secrets to application logs.

  Updating a webhook logged the full set of changed fields, so a change that included the webhook's signing secret wrote that secret to the application log in cleartext. The update now logs only the names of the fields that changed, matching what webhook registration and the webhook HTTP route already did.

  The server logger now redacts known-sensitive keys from log payloads automatically, at log time, for every level. Values held under names such as `secret`, `password`, `token`, `tokenHash`, `authorization`, `privateKey`, `connectionString` and the OAuth2 device-flow `userCode` and `deviceCode` are replaced with `[REDACTED]`. Key names are normalised before matching, so `setCookie`, `set_cookie` and the wire-format `set-cookie` are all caught, as are `x-api-key` and the other hyphenated names real HTTP headers use. Matching is still an exact match on that normalised form rather than a substring match, so ordinary fields like `tokenCount` or `passwordPolicy` still appear in full. Nested objects and arrays are covered, and the original object is never modified.

  The redacted output is inert. Functions are not carried over, so an object's own `toJSON` cannot run during serialization and hand back the value that was just removed. Errors are rebuilt rather than passed through: context attached to an error, such as the request headers hung off a failed HTTP call, is redacted like any other payload, and the error's `name`, `message` and `stack` are carried explicitly so a JSON log no longer renders a thrown error as an empty object. Getters under a sensitive key are never invoked, one that throws is reported as `[Unreadable]` instead of taking the log call down with it, and very deep or very large structures are truncated rather than overflowing the stack.

  Several other log lines that dumped whole payloads now log field names or counts instead: creating a document, saving an app token, saving studio settings, updating settings through the config route, a failed event emission, a password reset attempt, the start of a device authorization and the Postgres adapter's query logging. The document create handler was the widest of these, because a failed create logged the entire request body of a collection whose schema is defined by the application author, so the payload could hold credentials under field names no redaction list can anticipate. These were fixed individually; the redaction pass is a backstop, not the fix.

  Operators should rotate any affected webhook secrets after upgrading, not before. Rotating first sends the new secret through the very log line being fixed, writing it to the log in cleartext as well.

- Updated dependencies [22dcdc1]
- Updated dependencies [15e998d]
- Updated dependencies [621ff0e]
- Updated dependencies [ca26993]
  - @trokky/studio@2.0.5

## 2.0.4

### Patch Changes

- Updated dependencies [1aa1229]
  - @trokky/studio@2.0.4

## 2.0.3

### Patch Changes

- c9081b9: Make the two data adapters actually interchangeable, and add a conformance suite that keeps them that way.

  `filesystem-data` and `postgres-data` are meant to be swappable — backup and restore move content between them, development runs on one and production on the other — but they disagreed in eight ways that had each been found by hand, after causing a bug. Document identity was the worst: filesystem returned `id`, Postgres returned `_id`, and neither returned both, so `routes/handlers/documents.ts` got `undefined` for search and slug-uniqueness on filesystem, and a singleton check added the same day was silently inert on Postgres.

  One 133-test contract now runs against both adapters. It covers CRUD, identity, every system field including null-versus-undefined, value fidelity for falsy and nested values, partial-update semantics, both sort grammars in both directions, filtering, pagination, counting, and the user methods where `lastLoginAt`, `mfa` and `passkeys` had all diverged. The Postgres run skips cleanly when no database is reachable, so CI stays green without one.

  Identity is now available as both `id` and `_id` everywhere. Postgres also gained `revision`, `created_by_type` and `updated_by_type` columns with idempotent migrations for existing databases, a `draft` status default that holds under the upsert, SQL NULL mapping to `undefined` rather than `null`, numeric sorting on data fields, and the removal of an implicit 50-row limit that was silently truncating unbounded lists.
  - @trokky/studio@2.0.3

## 2.0.2

### Patch Changes

- 33147be: Warn when a singleton's stored document id differs from the id its structure names, give the storage and mail adapters a teardown path so a process can exit cleanly, and move nodemailer from 6 to 10.

  The stored-id check reads the identity from both `id` and `_id`: filesystem-data returns one and postgres-data the other, so reading a single field made the check silently inert on Postgres — which is what the deployed instances run.

- Updated dependencies [67f0cac]
  - @trokky/studio@2.0.2

## 2.0.1

### Patch Changes

- 6427d4a: Return 401 and 403 for authentication and permission failures.

  `BaseRoutes.errorResponse` mapped an `InvalidInputError` to 401 only when `error.field === 'authorization'`, but the class stores the field in `details.field`, so the branch never matched: every missing, invalid or expired token and every permission denial came back as `400 INVALID_INPUT`. Authentication failures are now 401, permission denials 403, and genuine validation errors stay 400.

  `validateAdminAccess` also named its permission denial `authorization`, which would have made it 401 and, in the Studio, triggered a token refresh and could sign an editor out for lacking a permission. It now names `permissions` and returns 403.

  Handlers in `documents.ts` and `media.ts` that built this response inline now delegate to `errorResponse`, so they map the same way and keep their `details` field.

- 0c3a3e1: Persist `lastLoginAt` on the Postgres adapter.

  `updateUserRow`, shared by `saveUser` and `saveUserIf`, enumerated the columns it COALESCEs and omitted `last_login_at`, so every login wrote the value and Postgres discarded it. The filesystem adapter persisted it, so the two backends disagreed. The column already exists in the table definition, so no migration is needed for existing databases.

- b397497: Make the schema the single source of truth for singletons.

  Whether a collection holds exactly one document was answered three different ways: the PUT upsert read `schema.singleton`, while the create guard and read-time auto-creation walked the project's structure and, with no structure function configured, fell back to a hardcoded list of collection names. The CLI reads the schema flag. A project that declared a singleton in only one place therefore got a system where half the feature worked, and the divergence stayed invisible until a backup was restored — restore preserves ids for singletons and regenerates them otherwise, so the structure ended up pointing at documents that no longer existed.

  All call sites now read the schema. A `type: 'singleton'` structure entry only decides which document id the navigation opens and whether to auto-create it.

  - The hardcoded `homePage` / `settings` / `config` / `siteSettings` fallbacks are removed. In the create guard they matched on collection name alone, so a project without a custom structure could silently acquire singleton enforcement under an invented document id.
  - A structure supplied as a plain object instead of a function is now handled; it previously fell through to those hardcoded names.
  - `options.autoCreate: false` is now honoured, having been validated and documented but only logged.
  - Auto-creation is limited to the singleton's own document id, so a read can no longer mint a document under an arbitrary id.
  - `TrokkyExpress.create()` now fails at startup, naming each offending collection, when the structure presents a collection as a singleton that its schema does not declare.

- Updated dependencies [db04830]
  - @trokky/studio@2.0.1

## 2.0.0

### Major Changes

- 21474db: Trokky 2.0.0 consolidation.

  The project is now three packages published together under a single version:
  `@trokky/trokky` (CMS server: engine, routes, adapters, mail, i18n, Express
  integration), `@trokky/studio` (React admin UI and field system) and
  `@trokky/client` (frontend SDK: HTTP client, query builder, type generation).

  The server package is published as `@trokky/trokky` because GitHub Packages
  only supports scoped npm packages. All packages are ESM-only and expose their
  public API through subpath exports (`@trokky/trokky/express`,
  `@trokky/trokky/types`, `@trokky/trokky/adapters/filesystem-data`, ...).

### Patch Changes

- Updated dependencies [21474db]
  - @trokky/studio@2.0.0
