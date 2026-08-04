# Local auth stack — verified ground truth

Written 2026-08-04 after a sandbox reset destroyed the uncommitted Phase 6 code.
Every fact below was read from the LIVE database with `webdev_execute_sql`, not
recalled. The DB survived the reset because it is remote; only sandbox files were
lost. Re-read this before touching the auth code rather than trusting memory.

## Why this file exists

The previous attempt wrote `localAuth.ts`, `authDb.ts`, `authRouter.ts` and two
test files, then went ~40 tool calls without a checkpoint. The sandbox reset
reloaded the project from `c7b8fd9e` and all of it was gone. The schema work
survived only because it had been applied to the remote DB. Checkpoint after the
router lands, before the frontend.

## Tables that already exist (do NOT re-create)

`auth_sessions`, `auth_tokens`, `auth_accounts` are present in the live DB. The
drizzle schema file does not describe them, so `drizzle/schema.ts` must be
written to MATCH what follows — generating a migration from an empty starting
point would try to create tables that already exist.

### auth_sessions
| column | type | null |
|---|---|---|
| id | int AUTO_INCREMENT PK | NO |
| userId | int | NO |
| token | varchar(128), UNIQUE (`auth_sessions_token_unique`) | NO |
| expiresAt | timestamp | NO |
| createdAt | timestamp DEFAULT CURRENT_TIMESTAMP | NO |
| userAgent | text | YES |
| ipAddress | varchar(64) | YES |

### auth_tokens
| column | type | null |
|---|---|---|
| id | int AUTO_INCREMENT PK | NO |
| userId | int | NO |
| purpose | enum('email_verify','password_reset') | NO |
| token | varchar(128) | NO |
| expiresAt | timestamp | NO |
| consumedAt | timestamp | YES |
| createdAt | timestamp | NO |

### auth_accounts
| column | type | null |
|---|---|---|
| id | int AUTO_INCREMENT PK | NO |
| userId | int | NO |
| provider | varchar(32) | NO |
| providerAccountId | varchar(255) | NO |
| createdAt | timestamp | NO |

## users table — columns added for local auth

| column | type | null | default |
|---|---|---|---|
| openId | varchar(64) | NO | none, UNIQUE |
| email | varchar(320) | YES | none |
| passwordHash | varchar(255) | YES | none |
| phone | varchar(32) | YES | none |
| emailVerified | int | NO | 0 |

Two consequences that shape the code:

1. **`openId` is NOT NULL and UNIQUE.** It exists for Manus OAuth, but a local
   email/password registrant has no Manus identity. The insert must therefore
   synthesise a unique `openId` (e.g. `local:<random>`) rather than leaving it
   NULL, or every local registration fails on a constraint violation.
2. **`phone` is NULLABLE.** An earlier note claimed it was NOT NULL and that a
   new Google user therefore had to be parked at `/complete-profile` to avoid
   inventing a placeholder number. The DB says otherwise. Parking new Google
   users to collect a phone is still a reasonable *product* choice, but it must
   be justified as such, not as a schema constraint.

## The two live accounts

```
1        | siddiquiaatif115@gmail.com | admin | google | pwd=NULL | verified=0 | phone=NULL
18630001 | aameerkhandev@gmail.com    | user  | google | pwd=NULL | verified=0 | phone=NULL
```

Both are Google/Manus-OAuth accounts with **no password** and `emailVerified=0`.
This drives three hard requirements:

- Password login must refuse a NULL `passwordHash` with "use Google" rather than
  "incorrect password", which would be a lie.
- The `emailVerified=0` gate must NOT apply to OAuth-linked accounts, or the
  admin is locked out of their own deployment the moment the gate ships.
- Google callback must LINK to the existing row by email, never insert a second
  user. A duplicate row would orphan every lead, product and template the
  account owns.

## Environment / integration facts

- `cookie-parser` is NOT a dependency. `req.cookies` is always undefined.
  `cookie@^1.0.2` IS present and is what `_core/oauth.ts` uses — parse
  `req.headers.cookie` with it. Using `req.cookies` fails open as "signed out".
- Manus OAuth cookie name is `COOKIE_NAME = "app_session_id"` (`shared/const.ts`).
  The local stack must use a DIFFERENT name (`leadline_session`) so the two
  stacks cannot evict each other.
- `server/db.ts` exposes `getDb()` (async). There is no `requireDb` export in the
  restored tree — an earlier note claimed there was.
- `sendEmail({ to, subject, text, bypassSuppression?, outreach? })` from
  `server/emailSender.ts`. Auth mail MUST pass `bypassSuppression: true`, or a
  user who once unsubscribed from outreach can never receive a password reset.
  Auth mail must NOT pass `outreach: true` (no unsubscribe footer on a reset).
- Google redirect URIs, CONFIRMED registered by the user (screenshot, 2026-08-04):
  1. `https://leadg.manus.space/api/auth/callback/google`
  2. `https://leadgenai-mwv8hwrs.manus.space/api/auth/callback/google`
  3. `http://localhost:3000/api/auth/callback/google`
  Both production domains are covered, so Google sign-in should work once
  published. Entry 3 does NOT make the sandbox preview work: the browser reaches
  the app on the rotating preview host, so that is the origin the server derives
  `redirect_uri` from, and Google rejects it as a mismatch. The live Google
  round-trip is therefore verified on production, and the callback's own logic
  (state/CSRF check, link-by-email, unverified-email refusal) is covered by tests
  that stub Google's token + userinfo endpoints.

  The redirect URI MUST be derived from the incoming request's own origin, not
  from a hardcoded constant, so the same build works on both production domains.
  It must also be the byte-identical string at both the authorize step and the
  token-exchange step, since Google compares them.
