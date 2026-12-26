---
'@trokky/trokky': patch
---

Public forms can be protected in the config, and a failing custom route no longer stops the server.

- **Public forms.** A route in `routes` takes `form`. `form: {}` asks for a valid CAPTCHA token, used once, and limits each visitor to 300 requests and 30 accepted forms an hour. List the `fields` and the handler gets those only in `req.body`, checked and cleaned, and one email address receives at most 5 accepted forms an hour. Past a limit the answer is `429` with `Retry-After`; a use is given back when the answer is a 5xx, as many times as the limit allows. Limits are kept in each process. A JSON or URL-encoded body can be 1 MB. `limits`, `maxBodySize`, `captcha: false` and `message` adjust all this.
- **A warning at start** names the custom routes that anyone can call and nothing limits. Give them `form`, or `auth`, or `form: false` when the route protects itself, as a signed webhook does.
- **Errors in custom routes.** A handler or a middleware that rejects now gives a 500. Before, the request never got an answer, and without `server.lifecycle.onError` Node stopped the process. `onError` still hears of these errors.
- **Emails with what visitors typed.** `escapeHtml`, `cleanLine` (for a subject), `cleanText` and `plainName` (a name that can't carry a link) are exported from `@trokky/trokky/mail`.
- **CAPTCHA.** Turnstile and reCAPTCHA checks give up after 10 seconds, and the token is refused. This also applies to sign-in.
