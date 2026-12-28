# @trokky/studio

## 3.6.9

### Patch Changes

- Updated dependencies [0a50baa]
  - @trokky/trokky@3.6.9

## 3.6.8

### Patch Changes

- 3b6f921: Security: the Studio's asset route only serves files from the Studio's own assets folder. Update as soon as possible if your server mounts `studioRouter()` or `createStudio()`.
  - @trokky/trokky@3.6.8

## 3.6.7

### Patch Changes

- fcec27e: Updates packages with known vulnerabilities. **Update soon: before this, one anonymous request could stop a server** (`body-parser` before 1.20.9, GHSA-27r3-jxmh-p828).

  - `@trokky/trokky` now depends on `body-parser` 1.20.9 itself, so updating Trokky is enough for its own routes. If your own code calls `express.json()` or `express.urlencoded()`, it uses the copy that Express brings: run `npm update express body-parser`, then check that `npm ls body-parser` shows no version before 1.20.9 (or before 2.4.0 with Express 5).
  - `sharp` 0.35.5 or later and `nodemailer` 10.1.4 or later, both optional. With SMTP, `timeout` (10 seconds by default) now also covers the wait for the server's greeting: raise it if your mail server is slow to answer.
  - `react-router` 7.18.5 in Studio, and the MCP SDK 1.32 in `@trokky/mcp`.

- Updated dependencies [10a79be]
- Updated dependencies [fcec27e]
  - @trokky/trokky@3.6.7

## 3.6.6

### Patch Changes

- Updated dependencies [4c436b0]
  - @trokky/trokky@3.6.6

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

- Updated dependencies [60732e1]
  - @trokky/trokky@3.6.5

## 3.6.4

### Patch Changes

- eccc43b: Collapsed items of an array of objects are no longer blank rows. Each row shows a thumbnail (the first image the item holds, fields declared as images first), a title and a subtitle. The title comes from the item's title, name, label or heading; then the item definition's own `title` or `titleTemplate`, as before; then a title one level down in its nested objects; and as a last resort "Item 2". The subtitle is the option title of the item's first filled choice field. A schema can pick the fields itself with `preview: { title, subtitle, media }` on the item, where each entry is a field path (`content.title`) or a list of paths tried in order.
- Updated dependencies [eccc43b]
- Updated dependencies [cf58dd1]
  - @trokky/trokky@3.6.4

## 3.6.3

### Patch Changes

- Updated dependencies [0018532]
  - @trokky/trokky@3.6.3

## 3.6.2

### Patch Changes

- Updated dependencies [7d5f496]
  - @trokky/trokky@3.6.2

## 3.6.1

### Patch Changes

- 8cfb010: The consent screens label the diagnostics scope "Read site diagnostics (needs permission to view settings)" instead of naming the internal permission, and a checkbox whose label wraps now lines up with the label's first line.
- Updated dependencies [8cfb010]
  - @trokky/trokky@3.6.1

## 3.6.0

### Patch Changes

- f03a51f: `GET /system/doctor` reports the problems that otherwise fail silently, for `trokky doctor` in the CLI:

  - **Signing key:** whether a real JWT secret is set, or the process signs with a random key.
  - **Schemas:** unknown top-level keys and field types, as found at startup.
  - **Storage persistence:** filesystem storage directories outside a volume, as found at startup in production, or why it was not checked.
  - **Stored content:** every stored document is validated under the current schema rules. A document that fails cannot be saved until it is fixed, so it is reported as a failure, with the fields involved and its id. Document files that cannot be read at all (a corrupt JSON file, which listings skip) are failures too. Documents with no draft/published status are a warning. The scan pages by id and stops after 50,000 documents, saying so.

  The report carries names, counts and ids only, never the key or field values. One scan runs at a time and its report is reused for a minute, so the endpoint cannot be used to load the database. It needs `settings:read`, which admins hold by default. CLI and agent sessions reach it through a new OAuth scope, `system:read`, which carries `settings:read` only for a user who holds it; the Studio's consent screens label it.

  Data adapters may implement an optional `listUnreadableDocuments(collection)`; the filesystem adapter does.

- Updated dependencies [36c06b1]
- Updated dependencies [64db613]
- Updated dependencies [f03a51f]
- Updated dependencies [913171c]
- Updated dependencies [fc86f2b]
- Updated dependencies [7d89675]
- Updated dependencies [4180451]
- Updated dependencies [da2b198]
  - @trokky/trokky@3.6.0

## 3.5.6

### Patch Changes

- Updated dependencies [f6a08f5]
  - @trokky/trokky@3.5.6

## 3.5.5

### Patch Changes

- Updated dependencies [b2b9c3e]
  - @trokky/trokky@3.5.5

## 3.5.4

### Patch Changes

- @trokky/trokky@3.5.4

## 3.5.3

### Patch Changes

- @trokky/trokky@3.5.3

## 3.5.2

### Patch Changes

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

- Updated dependencies [ae1f176]
- Updated dependencies [ae1f176]
  - @trokky/trokky@3.5.2

## 3.5.1

### Patch Changes

- Updated dependencies [e943953]
  - @trokky/trokky@3.5.1

## 3.5.0

### Patch Changes

- 67aa925: Studio wears the real Trokky mark. The header placeholder was a primary-tinted square with a
  letter T, and the tab had no icon at all: the built document points `rel="icon"` at
  `/trokky-icon.svg`, which is only correct when Studio is mounted at the origin root, so both
  server paths stripped the link. The mark now ships inline — as an SVG component in the header
  when an instance sets no `branding.logo`, and as a data URI favicon that needs no route and
  survives any mount point.
- Updated dependencies [7a03e92]
  - @trokky/trokky@3.5.0

## 3.4.1

### Patch Changes

- Updated dependencies [7d7058b]
  - @trokky/trokky@3.4.1

## 3.4.0

### Minor Changes

- 8526c51: Serve Studio from a Worker: `createStudioFetchHandler` in `@trokky/studio/workers`.

  `studioRouter` is Express and reads the built files from disk; a Worker has neither. The new handler serves Studio from the static assets binding: copy `@trokky/studio/dist` into your assets directory under the mount path at build time, and the handler hands hashed assets to the binding with immutable caching and serves the document — bootstrap config injected for the mount, asset URLs rewritten — for the root and every client-side route. Its failure mode when Studio was never copied says exactly which path it looked for.

  The document transform is now a pure function, `transformStudioDocument`, with no filesystem in it.

### Patch Changes

- Updated dependencies [8526c51]
  - @trokky/trokky@3.4.0

## 3.3.0

### Minor Changes

- 62f862b: A claim screen for a fresh instance.

  When the API reports the instance claimable — no users exist yet — the Studio shows a claim form instead of a login form: username, email, password, and the claim secret when the deployment was given one. A successful claim signs the new administrator straight in through the same path as a login. The status check happens once per unauthenticated load and any failure means "show the login form", so a broken endpoint can never hide it.

### Patch Changes

- Updated dependencies [62f862b]
  - @trokky/trokky@3.3.0

## 3.2.0

### Patch Changes

- Updated dependencies [b976e31]
- Updated dependencies [6b0b978]
- Updated dependencies [cd9a33b]
- Updated dependencies [93e3617]
- Updated dependencies [638f265]
- Updated dependencies [13b6dce]
- Updated dependencies [b976e31]
  - @trokky/trokky@3.2.0

## 3.1.0

### Minor Changes

- 4f94b04: One place to say where the Studio lives: `studio.url`.

  The server needs the Studio's public URL for two things, the device-flow approval page and the base of links in system emails. It learned it from two places: `oauth2.verificationUri`, with a hard-coded `/studio` default, and a raw `STUDIO_URL` environment variable read inside the mail setup. Now `studio.url` (defaulting to `STUDIO_URL`) feeds both: the approval page is `<studio.url>/auth/device` and email links are based on it. `oauth2.verificationUri` remains as an explicit override. When neither is set and mail is configured, the server warns at boot that email links will point at localhost.

  Two `studio` keys turned out to be dead and are now ignored with a boot warning rather than kept: `studio.settings` (page size, drafts, versioning, autosave) was never read by the Studio, and `studio.fields` had no reader anywhere. The `customFields` option of `studioRouter()` goes with it.

  `studio.session` was dead by a bug: the server served it, but the Studio only read it from the bootstrap and the API merge copied branding alone. The merge now copies the session tuning too, so `refreshBuffer`, `warningBuffer`, `checkInterval` and `inactivityTimeout` take effect.

### Patch Changes

- Updated dependencies [4f94b04]
  - @trokky/trokky@3.1.0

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

### Patch Changes

- Updated dependencies [36828ab]
  - @trokky/trokky@3.0.0

## 2.0.7

### Patch Changes

- 4712195: Bound the whole OAuth callback exchange, not just its request.

  The callback page gave the token-exchange request a 30-second abort signal, but a 401-recovery refresh run inside the HTTP client is issued without that signal, so when the refresh hung the page stayed on "processing" forever. The exchange now races a deadline that covers everything the transport does. A result arriving after the deadline can no longer flip the page out of its error state, a genuine failure landing just after the deadline is reported as itself rather than as a timeout, and a synchronous throw before the request also lands in the error state.
  - @trokky/trokky@2.0.7

## 2.0.6

### Patch Changes

- Updated dependencies [1cf7c49]
  - @trokky/trokky@2.0.6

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
  - @trokky/trokky@2.0.5

## 2.0.4

### Patch Changes

- 1aa1229: Accept legacy string icon values instead of failing validation on them.

  Icon values used to be plain FontAwesome class strings (`"fas fa-user"`), and documents written before the field became structured still hold them. The editor has always rendered those — `component.tsx` carried a parser for exactly this case — but `validate()` called `safeParse` on the raw value, so Zod rejected every one with `Expected object, received string`.

  Because the Studio validates the whole document on save, editing a single unrelated field surfaced an error on every legacy icon at once, and none of them could be fixed from the UI. On a real site, changing one line of hero subtitle text produced validation errors on four other sections. The same edit succeeded on 0.1.x, so upgrading is what broke it.

  The parser the component already had is now exported as `normalizeIconValue` and used by validation, the component and the allowed-libraries check, so all three agree on what a value means. FontAwesome class strings, JSON-encoded objects and the object form are all accepted; anything genuinely unusable becomes `null`, which the nullable schema allows unless the field is required.

  No data migration is needed for documents holding string icons.
  - @trokky/trokky@2.0.4

## 2.0.3

### Patch Changes

- Updated dependencies [c9081b9]
  - @trokky/trokky@2.0.3

## 2.0.2

### Patch Changes

- 67f0cac: Move the rich text editor to Tiptap 3, the router to react-router 7, and the build to Vite 8. Together these clear the bulk of the repository's open advisories, from 43 to 7.

  Also fixes a bug the migration surfaced: in any document containing an image, typing scrambled the text — the first character landed at the caret and every one after it at the end of the document. The value-sync effect string-compared the editor's HTML against the stored value, but the two serialise images differently, so the guard was permanently true and re-set the content on every keystroke, re-anchoring the selection each time. Both sides now go through the same normalisation.

- Updated dependencies [33147be]
  - @trokky/trokky@2.0.2

## 2.0.1

### Patch Changes

- db04830: Fix reversed typing in portable text, and conditional hooks across the field layer.

  `PortableTextField`'s `handleBlockInput` restored the caret by reading `editableDiv.firstChild?.firstChild`, expecting a span wrapper when the text node is itself `firstChild`. The lookup always returned nothing, so every keystroke was placed at offset 0 and text came out reversed.

  Five field components returned before their hooks. `NumberField` and `TextareaField` threw "Rendered fewer hooks than expected" when the readonly flag flipped on a mounted instance. `ObjectField`, `ReferenceField` and `ColorField` sat behind a guard preceding every hook, so React threw nothing and silently discarded hook state instead: a typed colour reverted, an open modal closed, an open reference dropdown collapsed after a round trip through the guarded branch. Early returns now follow the hooks, and each hoisted effect is scoped to the mode it served.

- Updated dependencies [6427d4a]
- Updated dependencies [0c3a3e1]
- Updated dependencies [b397497]
  - @trokky/trokky@2.0.1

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
  - @trokky/trokky@2.0.0

## 0.1.35

### Patch Changes

- 589e174: Fix media listing to show newly uploaded files and accurate pagination

  BREAKING CHANGE: `MediaStorageAdapter.listMedia()` now returns `MediaListResult` (`{ items, total }`) instead of `MediaFile[]`

  Changes:
  - Add default sorting by date descending (newest first) so new uploads appear at the top
  - Change `listMedia` return type to `MediaListResult` for accurate pagination
  - Update API response `meta` to include `total` count (total files in storage) alongside `count` (items in current page)
  - Fix `hasMore` calculation to use actual total count instead of page size comparison
  - Studio: Fetch all media files for proper client-side filtering and pagination
  - Studio: Fix StatsWidget to use `meta.total` for accurate media count
  - Studio: Add sort options (date, name, size) to Media Library
  - Studio: Add items per page selector (28, 56, 84, 112) to Media Library with validation
  - Studio: Increase default items per page from 24 to 56 (multiples of 7 for clean grid rows)
  - i18n: Add translations for sort options, pagination, and common.title

  Migration Guide:
  If you have implemented a custom MediaStorageAdapter, update your listMedia method:

  ```typescript
  // Before
  async listMedia(options?: MediaListOptions): Promise<MediaFile[]> {
    const files = await getFiles()
    return files
  }

  // After
  async listMedia(options?: MediaListOptions): Promise<MediaListResult> {
    const files = await getFiles()
    return { items: files, total: files.length }
  }
  ```

- Updated dependencies [589e174]
  - @trokky/i18n@0.1.7

## 0.1.34

### Patch Changes

- 59eb132: fix: update @trokky/i18n to 0.1.6 for French API Tokens translations

## 0.1.33

### Patch Changes

- 46230db: fix: language preference showing old value and mfa.disable i18n key conflict
  - Fixed language preference page showing old language after save instead of success message
  - Fixed i18n key conflict where `mfa.disable` was used both as string (button) and object (nested keys)
  - Renamed button text key from `mfa.disable` to `mfa.disableMethod` in MFASettings component
  - Added `disableMethod` translation key to EN and FR locale files

- Updated dependencies [46230db]
  - @trokky/i18n@0.1.5

## 0.1.32

### Patch Changes

- 02d4cff: fix(studio): fix MFA i18n translations and trusted devices loading
  - Fixed French i18n structure: added `mfa.disable.all` and `mfa.disable.allDesc` keys that were missing (only existed under `mfa.disableDialog`)
  - Fixed trusted devices not loading when clicking "Manage" button
  - Added loading state while fetching trusted devices
  - Fixed response parsing to handle both API response structures

- Updated dependencies [02d4cff]
  - @trokky/i18n@0.1.4

## 0.1.31

### Patch Changes

- ae80435: feat(captcha): add language option for Turnstile and reCAPTCHA widgets

  Added `language` option to CaptchaConfig to allow setting the CAPTCHA widget language (e.g., 'fr', 'en'). This enables localization of Turnstile and reCAPTCHA widgets to match the application's locale.
  - Added `language?: string` to CaptchaConfig options in @trokky/express
  - Added `language` prop to CaptchaWidgetProps and Turnstile render options in @trokky/studio

## 0.1.30

### Patch Changes

- 7882b85: ## Bug Fixes

  ### Fix permissions being reset on user update (Postgres adapter)

  The PostgresDataAdapter.saveUser method was using `JSON.stringify(updateData.permissions || [])` which always produced a non-null value, even when permissions were not provided in the update. This caused COALESCE to overwrite existing permissions with an empty array whenever any user field was updated.

  The fix now uses `updateData.permissions !== undefined ? JSON.stringify(updateData.permissions) : null` to only pass permissions when explicitly provided, preserving existing permissions when not specified in the update.

  ### Fix adapter registry for npm link scenarios

  Fixed adapter registry to not overwrite globalThis when multiple copies of @trokky/core exist (e.g., when using npm link). This ensures adapters registered from linked packages are not lost when the main project's @trokky/core loads.

  ## New Features

  ### Add 'writer' role for editorial workflows

  Added a new `writer` role for users who can create and edit content but cannot publish or delete. This enables common editorial workflows where writers draft content and editors review and publish.

  Role permissions:
  - `writer`: content:read, content:write, media:read, media:upload, studio:access (NO publish, NO delete)

  UI changes:
  - Writer role now appears in Studio user management dropdown
  - Added English translation: "Writer - Create and edit content, cannot publish"
  - Added French translation: "Redacteur - Creer et modifier du contenu, sans publication"
  - Writer role badge displays in purple color

  ### Enforce content:publish permission

  The `content:publish` permission is now properly enforced throughout the system:
  - Routes: Document updates that change status to/from 'published' require publish permission
  - Studio DocumentEditor: Status dropdown hidden for users without publish permission (shows read-only badge instead)
  - Studio ContentPage: "Change Status" bulk action hidden for users without publish permission
  - usePermissions hook: Added 'publish' action support and `canPublish` helper

  ### Allow users to delete their own documents

  Users can now delete documents they created, even without the general `content:delete` permission:
  - Routes: Delete endpoint checks document ownership (`_createdBy` field) if user lacks delete permission
  - usePermissions hook: Added `canDeleteDocument(schemaName, document)` helper to check delete capability
  - Studio DocumentSidebar: Delete button only shown if user has delete permission OR owns the document
  - Studio ListView/GridView/TableView: Delete action hidden in dropdown for documents user cannot delete
  - Clear error message when attempting to delete someone else's document: "You can only delete documents you created"

  ### Fix status translations (Draft/Published)

  Document status labels now use translations instead of hardcoded English strings:
  - DocumentHeader: Status dropdown/badge now uses `t('documentEditor.draft')` and `t('documentEditor.published')`
  - ContentPage: Status column in list view now uses translated labels
  - French translations: "Brouillon" (Draft), "Publie" (Published)

- Updated dependencies [7882b85]
  - @trokky/types@0.1.3
  - @trokky/i18n@0.1.3

## 0.1.29

### Patch Changes

- c0c937c: Add @trokky/i18n dependency for internationalization support

## 0.1.28

### Patch Changes

- 42013df: feat: add passkey/WebAuthn passwordless authentication support
  - Added PasskeyCredential type and PasskeyConfig configuration in @trokky/types
  - Implemented passkey service methods in TrokkyCore (registration, authentication, credential management)
  - Created passkey API routes for registration, authentication, and credential management
  - Added PasskeyLoginButton component for passwordless login on the login page
  - Added PasskeyRegistration component for registering new passkeys
  - Added PasskeyManager component for managing existing passkeys in user preferences
  - Updated LoginPage to show passkey login option when enabled
  - Updated UserPreferencesPage with passkey management section
  - Added passkey configuration to demo example

- 94d6f8b: fix: passkey authentication support
  - fix(express): pass passkey config from security section to TrokkyCore
  - fix(core): export PasskeyConfig type for external use
  - fix(express): add passkey property to SecurityConfig interface and defaults
  - fix(adapter-postgres-data): add passkeys column support (schema, migrations, CRUD operations)
  - fix(studio): use correct storageService.set() method in passkey login handler
  - fix(routes): change passkey status debug log from info to debug level

- Updated dependencies [42013df]
  - @trokky/types@0.1.2

## 0.1.27

### Patch Changes

- 9e60ba7: Fix ESM import issues by adding explicit .js extensions to relative imports

  Node.js ESM requires explicit .js extensions for relative imports. This fix ensures proper module resolution when using these packages in ESM environments.

## 0.1.26

### Patch Changes

- d0dc137: Test version bump to verify changeset workflow

## 0.4.3

### Patch Changes

- 84a8782: Fix internal dependency version constraints

  Replace wildcard (\*) dependencies with proper semver constraints to prevent version mismatch issues when installing packages. This ensures that packages requiring features from specific versions (like expandDocumentReferences in @trokky/core@2.0.0) will correctly resolve to compatible versions.
  - @trokky/core: ^2.0.0
  - @trokky/types: ^0.1.0
  - @trokky/routes: ^2.0.0
  - @trokky/mail: ^0.1.0
  - @trokky/i18n: ^0.2.0
  - @trokky/fields: ^0.4.0
  - @trokky/studio: ^0.4.0
  - @trokky/adapter-filesystem-data: ^2.0.0
  - @trokky/adapter-filesystem-media: ^2.0.0

- Updated dependencies [84a8782]
  - @trokky/fields@0.4.3
  - @trokky/i18n@0.2.2

## 0.4.0

### Minor Changes

- 7a0441b: Add internationalization (i18n) support to Trokky
  - Create new `@trokky/i18n` package with react-i18next integration
  - Add English and French translations for Studio, fields, auth, and error messages
  - Integrate i18n provider into Studio application
  - Add language preference selector in User Preferences page
  - Support automatic browser language detection with localStorage persistence
  - Add i18n configuration support to `trokky.config.ts`

  Configuration example:

  ```typescript
  // trokky.config.ts
  export default {
    // ... other config
    i18n: {
      defaultLocale: 'en',
      supportedLocales: ['en', 'fr'],
      fallbackLocale: 'en',
      detectBrowserLanguage: true,
      debug: false,
    },
  }
  ```

  Key features:
  - `TrokkyI18nProvider` component for wrapping applications
  - `useT` hook for accessing translations with namespace support
  - `useLocale` hook for managing language preferences
  - `useErrorTranslation` hook for translating error codes
  - `useFieldTranslation` hook for field-related translations
  - Translation files organized by namespace: common, studio, fields, auth, errors
  - Configuration propagates from `trokky.config.ts` through Express to Studio

- 4351835: Complete i18n migration for remaining field components and modals
  - Migrated all remaining field components to i18n:
    - BooleanField, ColorField, DateField, EmailField
    - GeoCoordinateField, IconField, InfoField, PasswordField
    - PortableTextField, RichTextField, SlugField
    - TextareaField, URLField
  - Migrated ArrayModal and ObjectModal with modal-specific translations
  - Added auto-field translation support in FieldWrapper (i18n: prefix)
  - Updated schema registry to use i18n keys for auto-injected fields
  - Added Featured Image and slug translations for auto-injected fields
  - Migrated GoogleLoginButton with OAuth translations

### Patch Changes

- 119d983: Refactor pluralization to use i18next built-in support
  - ArrayField: Use `itemCount` with count parameter for proper pluralization
  - ArrayField preview: Add i18n support and use proper pluralization
  - ReferenceField: Use `references` with count parameter for proper pluralization
  - WebhookManagement: Use `eventsCount` with proper pluralization
  - ContentViewControls: Fix French pluralization for selected items count
  - Add `selectedOfTotal_one` and `selectedOfTotal_other` keys for French singular/plural
  - Header: Widen user dropdown menu to accommodate longer translations
  - French translations: Fix missing accents (é, è, ê, ç, à, etc.) across all locale files

- Updated dependencies [7a0441b]
- Updated dependencies [119d983]
- Updated dependencies [4351835]
  - @trokky/i18n@0.2.0
  - @trokky/fields@0.4.0

## 0.3.3

### Patch Changes

- 72dbcb4: Add support for custom SVG path icons

  Studio navigation:
  - Add `svg:path-data` format for custom SVG icons with stroke style
  - Add `svg-fill:path-data` format for custom SVG icons with fill style
  - Add `svg[viewBox]:path-data` format for custom viewBox (e.g., `svg[0 0 20 20]:M12...`)
  - Default viewBox is `0 0 24 24` to match Heroicons

  IconField:
  - Add `customIcons` option to define a reusable custom icon library
  - Custom icons appear in searchable grid in Custom SVG tab
  - Toggle to "Paste new SVG" for ad-hoc custom icons
  - Live preview with stroke/fill style toggle
  - SVG path data stored in the `svg` field of IconValue
  - Export `CustomIconDefinition` type, `setCustomIcons`, `getCustomIcons`, `clearCustomIcons`, `renderSvgPath`

  Example usage:

  ```ts
  // icons.ts - Define custom icon library
  export const myCustomIcons: Record<string, CustomIconDefinition> = {
    'gavel': {
      path: 'M12 3l1.5 1.5L9 9...',
      style: 'stroke',
      label: 'Gavel',
      category: 'legal',
      tags: ['law', 'judge'],
    },
  };

  // schema.ts - Use in IconField
  {
    type: 'icon',
    options: {
      libraries: ['fontawesome', 'heroicons', 'custom'],
      customIcons: myCustomIcons,
    }
  }
  ```

- Updated dependencies [72dbcb4]
  - @trokky/fields@0.3.3

## 0.3.2

### Patch Changes

- 973dfa8: Fix Studio navigation styling and add scalable icon utility
  - Add scalable icon utility (utils/icons.tsx) that supports multiple formats:
    - "hi:icon-name" for Heroicons
    - "fa:icon-name" for FontAwesome
    - "FaIconName" for legacy FontAwesome format
    - Plain names default to Heroicons
  - Reduce document item size in navigation to be more coherent with category headers
  - Icons from structure.ts now render correctly using the new utility
  - FontAwesome icons are automatically mapped to equivalent Heroicons
  - Collapsed sidebar now renders flat icon list instead of folder icons for groups
  - Use native browser title attribute for tooltips in collapsed mode (fixes clipping issue)

## 0.3.1

### Patch Changes

- 83bc343: Add bulk selection and delete for media files in Studio
  - Add checkboxes to media grid and list views for selecting multiple files
  - Add bulk actions toolbar with "Delete Selected" button when items are selected
  - Add keyboard shortcuts: Cmd/Ctrl+A to select all, Escape to clear, Delete/Backspace to delete selected
  - Add Shift+click for range selection
  - Add bulk delete API endpoint (POST /media/bulk-delete) with up to 100 files at once
  - Add confirmation modal for bulk delete operations

## 0.2.0

### Patch Changes

- 89184fb: Add configurable output format for richtext fields

  Richtext fields now support three output formats via the `outputFormat` option:
  - `html` (default): HTML string - backwards compatible with existing content
  - `prosemirror`: ProseMirror/TipTap JSON document structure - preserves exact editor state
  - `markdown`: Markdown string - git-friendly and portable

  Example usage:

  ```typescript
  fullMessage: {
    type: "richtext",
    title: "Content",
    options: {
      outputFormat: "prosemirror" // or "html" (default) or "markdown"
    }
  }
  ```

  This change is backwards compatible - existing richtext fields continue to use HTML format by default.

- Updated dependencies [89184fb]
  - @trokky/fields@0.2.0

## 0.1.25

### Patch Changes

- d08c54d: Add OAuth2 consent persistence and developer tools

  OAuth2 Consent Persistence:
  - Add `getUserConsent`, `saveUserConsent`, and `revokeUserConsent` methods to engine
  - Store consents in user preferences (works with all storage adapters)
  - Update authorization route to check for existing consent and authenticate optionally
  - Update AuthorizePage to auto-approve seamlessly when consent exists
  - Skip consent screen for returning users (similar to Google OAuth behavior)

  Developer Tools (trokky dev):
  - Add hidden `trokky dev` CLI commands for core developers (requires TROKKY_DEV_MODE=1)
  - `trokky dev link` - Link local Trokky packages to a project
  - `trokky dev unlink` - Restore published package versions
  - `trokky dev rebuild` - Rebuild Trokky packages
  - `trokky dev status` - Check which packages are linked

## 0.1.24

### Patch Changes

- 6eb3867: feat(auth): add OAuth2 Authorization Server for CLI login and SSO
  - Added OAuth2 Authorization Server to @trokky/core:
    - Device Authorization Flow (RFC 8628) for CLI authentication
    - Authorization Code Flow with PKCE for external web app SSO
    - Token generation and refresh support
    - Built-in Trokky CLI client registration
  - Added OAuth2 route handlers to @trokky/routes:
    - POST /auth/device - Start device authorization
    - GET/POST /auth/device/verify - Device code verification
    - POST /auth/token - Token endpoint (device code, auth code, refresh)
    - GET/POST /auth/authorize - Authorization endpoint for SSO
  - Added `trokky login` command to @trokky/trokky:
    - Browser-based authentication using device flow
    - Automatic token storage in config file
    - Supports refresh tokens for long-lived sessions
    - Auto-opens browser for authorization
  - Added DeviceAuthPage to @trokky/studio:
    - Device authorization UI for CLI login flow
    - Shows requested scopes and client info
    - Authorize/Deny buttons with close window option
  - Updated @trokky/express integration:
    - Added oauth2 config support to TrokkyConfig
    - Pass oauth2 config to TrokkyCore initialization
  - Updated `trokky create` command:
    - Include OAuth2 server config in generated projects
    - Add OAUTH2_ISSUER to .env.example
  - Cleaned up scripts directory:
    - Removed obsolete scripts
    - Updated install-git-hooks.js with documentation

## 0.1.23

### Patch Changes

- 6ade09f: Fix navigation links in embedded Studio to respect basePath

  When Studio is embedded at a path like `/studio`, internal links like "Forgot password?" now correctly navigate to `/studio/forgot-password` instead of `/forgot-password`.

  Added shared navigation utilities (`getBasePath`, `getStudioPath`, `navigateTo`) and updated:
  - LoginPage: "Forgot password?" link
  - ForgotPasswordPage: "Back to Sign In" link and button
  - ResetPasswordPage: "Sign In" and "Request New Link" buttons
  - OAuthCallbackPage: Uses shared utility instead of local helper

## 0.1.22

### Patch Changes

- 225bbee: Fix OAuth login not respecting trusted devices for MFA. When logging in with Google OAuth, the system now checks if the device is already trusted and skips MFA verification, matching the behavior of username/password login. The Studio now sends deviceId in the OAuth callback request.

## 0.1.21

### Patch Changes

- Add CAPTCHA support with Cloudflare Turnstile and Google reCAPTCHA v2

  **@trokky/core:**
  - Add CAPTCHA provider abstraction with `CaptchaProvider` interface
  - Add `TurnstileService` for Cloudflare Turnstile server-side verification
  - Add `RecaptchaService` for Google reCAPTCHA v2 server-side verification
  - Add CAPTCHA configuration types and factory function
  - Integrate CAPTCHA verification into TrokkyCore engine

  **@trokky/express:**
  - Add `CaptchaConfig` interface to TrokkyConfig
  - Pass CAPTCHA configuration to core engine

  **@trokky/routes:**
  - Add `/auth/captcha/status` endpoint for frontend CAPTCHA configuration
  - Add CAPTCHA validation helpers for protected endpoints
  - Integrate CAPTCHA verification into login and password reset flows

  **@trokky/studio:**
  - Add `CaptchaWidget` component supporting Turnstile and reCAPTCHA v2
  - Add `useCaptcha` hook for CAPTCHA state management
  - Integrate CAPTCHA into LoginPage, ForgotPasswordPage, and ResetPasswordPage
  - Hide organization title when logo is provided on login page
  - Increase logo size on login page

  Configuration: Set `TURNSTILE_SITE_KEY`/`TURNSTILE_SECRET_KEY` or `RECAPTCHA_SITE_KEY`/`RECAPTCHA_SECRET_KEY` env vars

## 0.1.20

### Patch Changes

- fix: pass deviceId during login to enable MFA trusted device feature

  The trusted device feature was not working because:
  1. LoginPage.tsx wasn't generating/sending deviceId during login
  2. api-client.ts login method didn't accept deviceId parameter
  3. routes.ts login handler wasn't passing deviceId to authenticateUser

  Now when a user logs in, their device ID is sent along with credentials,
  allowing the server to check if the device is trusted and skip MFA verification.

## 0.1.19

### Patch Changes

- ## MFA Enforcement and Setup Improvements

  ### @trokky/core
  - Added `completeMFASetupAndLogin()` method to complete MFA setup during login flow and issue auth tokens
  - Updated `checkMFARequired()` to support role-based MFA enforcement via `mfaEnforcedRoles` setting
  - Updated `authenticateWithOAuth()` to check MFA requirements and return appropriate auth result types
  - Added `expiresAt` field to `AuthenticationSuccessResult`
  - Added `mfaEnforcedRoles` and `mfaAllowedMethods` to `SettingsConfig` interface

  ### @trokky/routes
  - MFA setup routes now accept `X-MFA-Setup-Token` header for authentication during login flow
  - Updated `initTOTPSetup`, `verifyTOTPSetup`, `initEmailOTPSetup`, `verifyEmailOTPSetup` to work with setup tokens
  - OAuth callback now properly handles MFA required and MFA setup required responses
  - Verify routes issue full auth tokens after successful MFA setup when using setup token

  ### @trokky/studio
  - Added inline MFA setup wizard on login page when MFA setup is required
  - Added backup codes display step before completing login after MFA setup
  - Added MFA indicator badge (purple shield icon) on Users page for users with MFA enabled
  - Added Reset MFA button for admins to reset other users' MFA configuration
  - Updated `apiClient.post()` to accept custom headers parameter
  - Added `MFAConfig` interface to User type

  ### @trokky/mail
  - Added MFA OTP email notification support
  - Added `mfaOtp` toggle to notification config
  - Added event listener for `user.mfa_otp_requested` events

  ### @trokky/adapter-postgres-data
  - Added support for saving/loading MFA enforcement settings (`mfaEnforcedRoles`, `mfaAllowedMethods`) in config JSONB

## 0.1.18

### Patch Changes

- ad91672: Add Google OAuth support for Studio authentication (frontend implementation)
  - Add GoogleLoginButton component for initiating OAuth flow
  - Add OAuthCallbackPage to handle OAuth redirects from Google
  - Add OAuthProvidersList component to display and manage connected accounts
  - Update LoginPage with "Sign in with Google" option
  - Update UserPreferencesPage with Connected Accounts section
  - Add /oauth/callback route for handling OAuth redirects
  - Add Preferences link to user dropdown menu
  - Add OAuthConfig interface and oauth support to Express integration

## 0.1.17

### Patch Changes

- Update to use @trokky/fields@0.1.16 with ReferenceField improvements

## 0.1.15

### Patch Changes

- Update @trokky/fields dependency to 0.1.8 (array media add item fix)

## 0.1.14

### Patch Changes

- ## @trokky/studio

  ### New Features
  - Added Audit Logs page with full history view, user filtering, and search
  - Added Audit Logs link in Settings dropdown menu

  ### Improvements
  - ActivityFeed now dynamically fetches collections from structure endpoint
  - ActivityFeed correctly parses nested structure format (groups with items)
  - Document sidebar shows real usernames instead of user IDs
  - Document sidebar displays contributors from audit logs
  - Document sidebar shows relationships with [type] prefix
  - DocumentHistoryPanel shows real usernames
  - AuditLogEntry displays cleaner actor names

  ## @trokky/adapter-postgres-data

  ### Bug Fixes
  - Fixed audit log methods for PostgreSQL adapter

## 0.1.12

### Patch Changes

- Updated dependencies [6d79dd1]
  - @trokky/fields@0.2.0

## 0.1.9

### Patch Changes

- 6f2ef2f: Comprehensive sorting, filtering, and duplicate improvements across the stack

  **Studio improvements:**
  - Add smart field detection for title column sorting (checks if documents use 'name' or 'title' field)
  - Apply same smart detection to both dropdown sort button and column header clicks
  - Fix sort dropdown to close when clicking outside the dropdown area
  - Improve UX consistency across different schema types (e.g., some schemas uses 'name', articles use 'title')
  - Change duplicate behavior to navigate to create form with pre-filled data instead of creating directly
  - Remove duplicate from bulk actions (now only available per-document)
  - Append "(Copy)" to name/title field for duplicated documents
  - Remove system fields (\_id, \_createdAt, etc.) and slug to allow auto-generation
  - Set duplicated documents to draft status by default
  - Users can now review and modify duplicated data before saving

  **Routes improvements:**
  - Handle filter bracket notation from query params (Studio sends filter[field]=value)
  - Convert prefix notation for sorting ("-field" for desc, "field" for asc)
  - Get total count from database before search filtering (correct pagination)
  - Use database count instead of filtered result length for accurate totals

  **Core validation improvements:**
  - Allow "-field" format for descending sort in addition to "field.desc"
  - Update validation error messages to reflect new format support

  **Postgres-data adapter improvements:**
  - Handle system fields (\_status, \_createdAt, \_updatedAt, etc.) in filters
  - Change sort delimiter from ":" to "." for consistency
  - Add better sorting support for system fields (\_status, \_id, etc.)
  - Add SQL injection validation for field names
  - Add debug logging for filter and sort operations
  - Map system fields to proper database columns

## 0.1.8

### Patch Changes

- c6b4eff: Correction complète du système de session "Rester connecté"

  Correction majeure du mécanisme "Stay signed in" qui ne fonctionnait pas correctement :

  **Problèmes résolus :**
  1. Les paramètres de durée de vie des tokens dans trokky.config.ts étaient ignorés - le core utilisait des valeurs codées en dur
  2. Le renouvellement des tokens ne préservait pas l'état "rememberMe" - les sessions longues étaient réduites à 2h après le premier renouvellement
  3. La configuration de session Studio n'était pas exposée correctement via l'API
  4. Les noms de propriétés ne correspondaient pas entre le config backend et les attentes du frontend
  5. La case à cocher "Stay signed in" n'était pas cliquable directement - seulement via le label

  **Améliorations apportées :**
  - Le core respecte maintenant les TTL configurés (accessTokenTtl, refreshTokenTtl, rememberMeTtl)
  - Le flag rememberMe est stocké dans le payload JWT et préservé lors du renouvellement
  - La configuration de session est correctement exposée à Studio via /api/config/studio
  - Ajout du type tokens dans TrokkyConfig pour validation TypeScript
  - La case à cocher est maintenant cliquable directement (pas seulement via le label)

  **Comportement attendu :**
  - Sans "Stay signed in": Session de 4h (configurable via accessTokenTtl)
  - Avec "Stay signed in": Session de 30 jours (configurable via rememberMeTtl)
  - Les renouvellements automatiques préservent la durée de session choisie initialement

- d0be42c: Amélioration de l'UI/UX des champs Media et du MediaBrowser

  **MediaField (@trokky/fields):**
  - Remplacement des emojis par des icônes SVG personnalisées
  - Section métadonnées repliable par défaut
  - Labels de type média corrects (Image, Video, Audio, Document, Archive)
  - Nouveau design de l'état vide aligné avec l'état rempli
  - Titre du dialogue "Add media" au lieu de "Upload media"

  **MediaBrowserContent (@trokky/studio):**
  - Ajout de la pagination (20 éléments par page)
  - Design compact avec grille 3-6 colonnes
  - Thumbnails plus petits (80px de hauteur)
  - Barre de recherche et pagination compactes
  - Meilleure responsivité

  **MediaPage (@trokky/studio):**
  - Ajout de la pagination (24 éléments par page)
  - Contrôles Previous/Next avec compteur de pages

  **MediaBrowser Modal:**
  - Modal plus compact (max-w-4xl, max-h-80vh)
  - En-tête réduit pour plus d'espace de contenu

- 1b8483d: Ajout d'un bouton de basculement pour afficher/masquer le mot de passe sur la page de connexion

  Amélioration de l'expérience utilisateur sur la page de connexion du Studio en ajoutant une icône cliquable permettant de basculer entre l'affichage et le masquage du mot de passe. Cette fonctionnalité utilise les icônes Eye/EyeSlash de Heroicons et inclut les attributs d'accessibilité appropriés.

- c57b3cd: Fix document save to include all schema fields, preventing old incompatible data from persisting when schema types change
- Updated dependencies [fe37bf9]
- Updated dependencies [d0be42c]
  - @trokky/fields@0.1.4

## 0.1.7

### Patch Changes

- 3f59d99: # Studio Branding Enhancements

  Enhanced Studio branding system with configurable organization name, colors, and logo. Added support for storing branding configuration in backend database and displaying it across authentication pages and throughout the entire authenticated Studio interface.

  ## @trokky/core - PATCH bump
  - **Added** `organizationName`, `primaryColor`, `secondaryColor`, `logo` fields to `SettingsConfig` interface
  - **Location**: `packages/core/src/types/storage-adapters.ts`

  ## @trokky/routes - PATCH bump
  - **Changed** `/api/config/studio` endpoint to be public (no authentication required)
  - **Added** branding merge logic from database settings
  - **Added** support for saving branding fields via `/api/config/settings`
  - **Enhanced** `/api/config/structure` endpoint to enrich documentList items with schema titles
  - **Added** `enrichStructureWithSchemaInfo()` method to add `schemaTitle` field to documentList items
  - **Fixed** `/api/auth/change-password` endpoint - now properly authenticates and populates `request.user`
  - **Enhanced** `validateAuthentication()` method to decode JWT token and populate `request.user` from session data
    - Uses `core.verifyAnyToken()` to validate and decode token in single operation
    - Populates `request.user` with `{id, username, role}` from session
    - Makes all protected routes have consistent access to authenticated user data
    - Backward compatible - purely additive enhancement
  - **Location**: `packages/routes/src/routes.ts`

  ## @trokky/adapter-postgres-data - PATCH bump
  - **Implemented** `getSettings()` method to retrieve settings including branding from database
  - **Implemented** `saveSettings()` method to persist branding configuration
  - **Fixed** table name handling using `this.tableName()` helper
  - **Location**: `packages/adapters/postgres-data/src/postgres-data-adapter.ts`

  ## @trokky/fields - PATCH bump
  - **Fixed** TipTap duplicate extension warnings by disabling `gapcursor` and `codeBlock` in StarterKit configuration
  - **Removed** excessive console.log statements from MediaField component for cleaner console output
  - **Location**: `packages/fields/src/definitions/RichTextField/component.tsx`, `packages/fields/src/definitions/MediaField/component.tsx`

  ## @trokky/studio - PATCH bump
  - **Removed** excessive debug console.log statements from PermissionsDebugPanel for cleaner console output
  - **Added** shared branding utilities
  - **Enhanced** LoginPage, ForgotPasswordPage, SettingsPage, App, StudioContext, Header, MainSidebar
  - **Added** useStudioBranding hook
  - **Enhanced** useDocumentTitle
  - Comprehensive branding and navigation improvements

  ## Breaking Changes

  None. All changes are backward compatible.

- Updated dependencies [3f59d99]
  - @trokky/fields@0.1.3

## 0.2.0

### Minor Changes

- Add comprehensive password reset functionality with secure UI flows:
  - Add ForgotPasswordPage for requesting password reset links
  - Add ResetPasswordPage with token verification and password strength validation
  - Add password reset links to LoginPage
  - Implement dark mode support for all password reset pages
  - Add visual password strength indicators and validation feedback
  - Support token expiration warnings and invalid token handling

## 0.1.5

### Patch Changes

- Final clean build of Studio with reference field fixes
  - Removed debug console logging
  - Confirmed working reference field search and selection

## 0.1.4

### Patch Changes

- Rebuild Studio with @trokky/fields v0.1.2 fix
  - Ensures reference field document ID fix is bundled in Studio assets
  - Previous build was missing the \_id field mapping fix

## 0.1.3

### Patch Changes

- Update @trokky/fields dependency to v0.1.2 with reference field fix

## 2.1.0

### Minor Changes

- Initial beta release

  Core functionality:
  - Complete CMS engine with business logic, schemas, validation, and storage coordination
  - Framework-agnostic HTTP handlers and route definitions
  - React-based admin Studio interface
  - Frontend SDK with TypeScript type generation
  - Express.js server integration with auto-mounting
  - File-based storage adapters with Git-friendly workflows
  - Field system with TypeScript-first definitions and Zod validation
  - Professional configuration system with organized sections
  - JWT-based authentication with role-based access control
  - Media processing with Sharp integration
