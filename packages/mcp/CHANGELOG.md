# @trokky/mcp

## 3.6.9

## 3.6.8

## 3.6.7

### Patch Changes

- fcec27e: Updates packages with known vulnerabilities. **Update soon: before this, one anonymous request could stop a server** (`body-parser` before 1.20.9, GHSA-27r3-jxmh-p828).

  - `@trokky/trokky` now depends on `body-parser` 1.20.9 itself, so updating Trokky is enough for its own routes. If your own code calls `express.json()` or `express.urlencoded()`, it uses the copy that Express brings: run `npm update express body-parser`, then check that `npm ls body-parser` shows no version before 1.20.9 (or before 2.4.0 with Express 5).
  - `sharp` 0.35.5 or later and `nodemailer` 10.1.4 or later, both optional. With SMTP, `timeout` (10 seconds by default) now also covers the wait for the server's greeting: raise it if your mail server is slow to answer.
  - `react-router` 7.18.5 in Studio, and the MCP SDK 1.32 in `@trokky/mcp`.

## 3.6.6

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

## 3.6.3

## 3.6.2

## 3.6.1

## 3.6.0

## 3.5.6

## 3.5.5

## 3.5.4

### Patch Changes

- 433cef3: Adding a site no longer needs the agent to ask "have you approved?".

  - `add_site` starts polling the site in the background as soon as it has a sign-in code, at the site's interval (backing off on `slow_down`), and saves the site the moment the user approves.
  - Its result carries a line for the agent to copy into its reply: `Open <link> and check the code <code>.`
  - `finish_add_site` now waits up to about 90 seconds for that background sign-in, and never more than 100. It returns `added` (with the site's name, URL and granted access), `waiting` (with the seconds left before the code expires; call it again), `denied` or `expired`. Denied and expired used to be errors; they are now results that say `add_site` starts a fresh sign-in.
  - A sign-in in progress is kept in `mcp-sign-ins.json` next to the site list: the device code, never a token, private to the user. So `finish_add_site` still finishes it after the MCP server restarts.
  - `npx @trokky/mcp login` uses the same polling, and now honours `slow_down`.

- 467b4b9: `remove_site` points to the right place when it cannot revoke a sign-in: Studio's Preferences > Connected applications, not "Account > Connected applications", which does not exist.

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

## 3.5.1

### Patch Changes

- 2ed3023: New package: `@trokky/mcp`, a Model Context Protocol server for Trokky. Point Claude Code, Claude
  Desktop, Cursor or any MCP client at a site with an API token, and an agent can read the content
  model, list, search, create, update, publish and delete documents, and read and upload media.

      claude mcp add trokky --env TROKKY_URL=https://cms.example.com --env TROKKY_TOKEN=<token> -- npx -y @trokky/mcp

  It runs locally over stdio and talks to the site's existing API, so the site needs no change. The
  token's permissions are the boundary. `TROKKY_READ_ONLY=1` offers only the reading tools. Uploads
  are off unless `TROKKY_UPLOAD_DIRS` names the directories they may read from, because uploaded
  media is public.
