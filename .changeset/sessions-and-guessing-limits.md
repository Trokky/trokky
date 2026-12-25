---
'@trokky/trokky': patch
'@trokky/studio': patch
'@trokky/client': patch
'@trokky/mcp': patch
---

Sessions can be ended, and guessing passwords and codes is limited. **Everyone signs in again once after this upgrade**: a session from an earlier version cannot be ended, so it is refused. API tokens and the applications people approved keep working.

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
