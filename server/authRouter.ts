/**
 * Local auth HTTP routes, mounted at `/api/auth`.
 *
 * These are plain Express routes rather than tRPC procedures on purpose: two of
 * them (`/callback/google`, `/verify`) are landed on by the browser as
 * navigations and must answer with a redirect and a Set-Cookie, which is not
 * what a tRPC procedure is shaped to do.
 *
 * This router is ADDITIVE. The Manus OAuth routes registered by
 * `server/_core/oauth.ts` are untouched, and the live admin account continues to
 * sign in through them.
 */
import type { Express, Request, Response } from "express";
import {
  consumeAuthToken,
  consumeOutstandingTokens,
  createAuthToken,
  createLocalUser,
  createOAuthUser,
  createSession,
  deleteAllSessionsForUser,
  deleteSession,
  findAccountByProvider,
  findUserByEmail,
  findUserById,
  findUserBySessionToken,
  findValidAuthToken,
  isOAuthBacked,
  linkProviderAccount,
  markEmailVerified,
  setPasswordHash,
  touchLastSignedIn,
} from "./authDb";
import {
  EMAIL_VERIFY_TTL_MS,
  GOOGLE_STATE_COOKIE,
  LOCAL_SESSION_COOKIE,
  PASSWORD_RESET_TTL_MS,
  clearSessionCookieHeader,
  clearStateCookieHeader,
  googleRedirectUri,
  hashPassword,
  mintToken,
  normalizeEmail,
  readCookie,
  requestBaseUrl,
  sessionCookieHeader,
  stateCookieHeader,
  validatePassword,
  verifyPassword,
} from "./localAuth";
import { isEmailConfigured, sendEmail } from "./emailSender";

/** Minimal shape returned to the client. Never includes the password hash. */
function publicUser(user: {
  id: number;
  name: string | null;
  email: string | null;
  phone: string | null;
  role: string;
  emailVerified: number;
  loginMethod: string | null;
}) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    emailVerified: user.emailVerified === 1,
    loginMethod: user.loginMethod,
  };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isValidEmail(email: string): boolean {
  return EMAIL_RE.test(email) && email.length <= 320;
}

/**
 * Send the address-proof link.
 *
 * A failure to send is returned rather than thrown: registration itself
 * succeeded, and destroying the account because a mail provider hiccuped would
 * be worse than leaving the user with a "resend" button.
 */
async function sendVerificationEmail(
  req: Request,
  user: { id: number; email: string | null; name: string | null }
) {
  if (!user.email) return { ok: false as const, reason: "No email on account" };
  await consumeOutstandingTokens(user.id, "email_verify");
  const token = await createAuthToken({
    userId: user.id,
    purpose: "email_verify",
    ttlMs: EMAIL_VERIFY_TTL_MS,
  });
  const link = `${requestBaseUrl(req)}/api/auth/verify?token=${token}`;
  if (!isEmailConfigured()) {
    // Surfaced in dev so the flow is still testable without a mail provider.
    console.log(`[auth] email not configured; verify link for ${user.email}: ${link}`);
    return { ok: false as const, reason: "Email sending is not configured" };
  }
  return sendEmail({
    to: user.email,
    subject: "Confirm your email for LeadLine",
    text: `Hi${user.name ? ` ${user.name}` : ""},\n\nConfirm your email address to finish setting up your LeadLine account:\n\n${link}\n\nThis link expires in 24 hours. If you did not create an account, you can ignore this message.`,
    bypassSuppression: true,
  });
}

export function registerAuthRoutes(app: Express) {
  /**
   * Who am I? Answers 200 with `{ user: null }` rather than 401 when signed out —
   * a missing session is the normal state for a visitor, not an error.
   */
  app.get("/api/auth/session", async (req: Request, res: Response) => {
    try {
      const token = readCookie(req, LOCAL_SESSION_COOKIE);
      if (!token) return res.json({ user: null });
      const user = await findUserBySessionToken(token);
      if (!user) {
        res.setHeader("Set-Cookie", clearSessionCookieHeader(req));
        return res.json({ user: null });
      }
      return res.json({ user: publicUser(user) });
    } catch (err) {
      console.error("[auth] session lookup failed", err);
      return res.status(500).json({ error: "Session lookup failed" });
    }
  });

  app.post("/api/auth/register", async (req: Request, res: Response) => {
    try {
      const email = normalizeEmail(String(req.body?.email ?? ""));
      const password = String(req.body?.password ?? "");
      const name = req.body?.name ? String(req.body.name).trim() : null;
      const phone = req.body?.phone ? String(req.body.phone).trim() : null;

      if (!isValidEmail(email)) {
        return res.status(400).json({ error: "Enter a valid email address" });
      }
      const pwError = validatePassword(password);
      if (pwError) return res.status(400).json({ error: pwError });

      const existing = await findUserByEmail(email);
      if (existing) {
        /**
         * An address already tied to a Google account gets a specific answer.
         * Telling that user "email already in use" would leave them trying to
         * reset a password that does not exist.
         */
        if (await isOAuthBacked(existing)) {
          return res.status(409).json({
            error: "This email is already registered with Google. Continue with Google instead.",
            code: "USE_GOOGLE",
          });
        }
        return res.status(409).json({
          error: "An account with this email already exists. Try signing in.",
          code: "EMAIL_TAKEN",
        });
      }

      const passwordHash = await hashPassword(password);
      const user = await createLocalUser({ email, name, passwordHash, phone });
      const mail = await sendVerificationEmail(req, user);

      /**
       * No session cookie is issued here. The account is unverified, and signing
       * someone in before they prove the address would make the verification
       * step decorative.
       */
      return res.status(201).json({
        user: publicUser(user),
        emailSent: mail.ok === true,
        emailError: mail.ok ? undefined : mail.reason,
      });
    } catch (err) {
      console.error("[auth] register failed", err);
      return res.status(500).json({ error: "Could not create your account" });
    }
  });

  app.post("/api/auth/login", async (req: Request, res: Response) => {
    try {
      const email = normalizeEmail(String(req.body?.email ?? ""));
      const password = String(req.body?.password ?? "");
      if (!email || !password) {
        return res.status(400).json({ error: "Enter your email and password" });
      }

      const user = await findUserByEmail(email);

      /**
       * A password-less account means the user signed up through Google. This is
       * one of the few places where being specific is worth more than being
       * uniform: the alternative is an honest user stuck at a password prompt
       * that can never accept anything.
       */
      if (user && !user.passwordHash && (await isOAuthBacked(user))) {
        return res.status(400).json({
          error: "This account uses Google sign-in. Continue with Google.",
          code: "USE_GOOGLE",
        });
      }

      /**
       * Otherwise the same message covers unknown address and wrong password, so
       * the response cannot be used to enumerate which emails have accounts.
       */
      const ok = user ? await verifyPassword(password, user.passwordHash) : false;
      if (!user || !ok) {
        return res.status(401).json({ error: "Incorrect email or password" });
      }

      if (user.emailVerified !== 1 && !(await isOAuthBacked(user))) {
        return res.status(403).json({
          error: "Confirm your email address before signing in.",
          code: "EMAIL_UNVERIFIED",
          email: user.email,
        });
      }

      const token = await createSession({
        userId: user.id,
        userAgent: req.headers["user-agent"] ?? null,
        ipAddress: req.ip ?? null,
      });
      await touchLastSignedIn(user.id);
      res.setHeader("Set-Cookie", sessionCookieHeader(token, req));
      return res.json({ user: publicUser(user) });
    } catch (err) {
      console.error("[auth] login failed", err);
      return res.status(500).json({ error: "Could not sign you in" });
    }
  });

  app.post("/api/auth/logout", async (req: Request, res: Response) => {
    try {
      const token = readCookie(req, LOCAL_SESSION_COOKIE);
      if (token) await deleteSession(token);
      res.setHeader("Set-Cookie", clearSessionCookieHeader(req));
      return res.json({ ok: true });
    } catch (err) {
      console.error("[auth] logout failed", err);
      // Still clear the cookie: the user asked to be signed out.
      res.setHeader("Set-Cookie", clearSessionCookieHeader(req));
      return res.json({ ok: true });
    }
  });

  app.post("/api/auth/resend-verification", async (req: Request, res: Response) => {
    try {
      const email = normalizeEmail(String(req.body?.email ?? ""));
      const user = email ? await findUserByEmail(email) : null;
      // Always 200, so this endpoint cannot be used to test which emails exist.
      if (!user || user.emailVerified === 1) return res.json({ ok: true });
      const mail = await sendVerificationEmail(req, user);
      return res.json({ ok: true, emailSent: mail.ok === true });
    } catch (err) {
      console.error("[auth] resend verification failed", err);
      return res.json({ ok: true });
    }
  });

  /**
   * Landed on from the emailed link, so it answers with a redirect into the SPA
   * rather than JSON. The outcome is carried in the query string for the UI to
   * render.
   */
  app.get("/api/auth/verify", async (req: Request, res: Response) => {
    const token = String(req.query?.token ?? "");
    try {
      const row = await findValidAuthToken(token, "email_verify");
      if (!row) {
        return res.redirect(302, "/signin?verify=invalid");
      }
      await consumeAuthToken(row.id);
      await markEmailVerified(row.userId);

      // Sign them in directly: they just proved control of the address.
      const sessionToken = await createSession({
        userId: row.userId,
        userAgent: req.headers["user-agent"] ?? null,
        ipAddress: req.ip ?? null,
      });
      await touchLastSignedIn(row.userId);
      res.setHeader("Set-Cookie", sessionCookieHeader(sessionToken, req));
      // The authenticated entry point is "/" — there is no "/dashboard" route,
      // and redirecting there would land a freshly verified user on the 404 page.
      return res.redirect(302, "/?verified=1");
    } catch (err) {
      console.error("[auth] verify failed", err);
      return res.redirect(302, "/signin?verify=error");
    }
  });

  app.post("/api/auth/forgot-password", async (req: Request, res: Response) => {
    try {
      const email = normalizeEmail(String(req.body?.email ?? ""));
      const user = email ? await findUserByEmail(email) : null;

      /**
       * Unconditional 200. A different answer for an unknown address would turn
       * this into an account-enumeration endpoint.
       */
      if (!user) return res.json({ ok: true });

      // Nothing to reset on a Google-only account; stay silent rather than
      // sending a link that would set a password they never asked for.
      if (!user.passwordHash && (await isOAuthBacked(user))) {
        return res.json({ ok: true });
      }

      await consumeOutstandingTokens(user.id, "password_reset");
      const token = await createAuthToken({
        userId: user.id,
        purpose: "password_reset",
        ttlMs: PASSWORD_RESET_TTL_MS,
      });
      const link = `${requestBaseUrl(req)}/reset-password?token=${token}`;
      if (!isEmailConfigured()) {
        console.log(`[auth] email not configured; reset link for ${user.email}: ${link}`);
        return res.json({ ok: true });
      }
      await sendEmail({
        to: user.email!,
        subject: "Reset your LeadLine password",
        text: `Hi${user.name ? ` ${user.name}` : ""},\n\nUse this link to choose a new password:\n\n${link}\n\nThis link expires in 1 hour and can be used once. If you did not request it, you can ignore this message — your password will not change.`,
        bypassSuppression: true,
      });
      return res.json({ ok: true });
    } catch (err) {
      console.error("[auth] forgot password failed", err);
      return res.json({ ok: true });
    }
  });

  /** Check a reset token before showing the form, so the user is not asked to type a password into a dead page. */
  app.get("/api/auth/reset-password/check", async (req: Request, res: Response) => {
    try {
      const token = String(req.query?.token ?? "");
      const row = await findValidAuthToken(token, "password_reset");
      return res.json({ valid: Boolean(row) });
    } catch (err) {
      console.error("[auth] reset check failed", err);
      return res.status(500).json({ valid: false });
    }
  });

  app.post("/api/auth/reset-password", async (req: Request, res: Response) => {
    try {
      const token = String(req.body?.token ?? "");
      const password = String(req.body?.password ?? "");
      const pwError = validatePassword(password);
      if (pwError) return res.status(400).json({ error: pwError });

      const row = await findValidAuthToken(token, "password_reset");
      if (!row) {
        return res.status(400).json({
          error: "This reset link has expired or was already used. Request a new one.",
          code: "TOKEN_INVALID",
        });
      }

      const user = await findUserById(row.userId);
      if (!user) return res.status(400).json({ error: "Account no longer exists" });

      await consumeAuthToken(row.id);
      await setPasswordHash(user.id, await hashPassword(password));

      /**
       * Revoke every existing session. Whoever forced the reset — including an
       * attacker holding a stolen session — must not survive it.
       */
      await deleteAllSessionsForUser(user.id);

      // A completed reset also proves the address.
      if (user.emailVerified !== 1) await markEmailVerified(user.id);

      const sessionToken = await createSession({
        userId: user.id,
        userAgent: req.headers["user-agent"] ?? null,
        ipAddress: req.ip ?? null,
      });
      await touchLastSignedIn(user.id);
      res.setHeader("Set-Cookie", sessionCookieHeader(sessionToken, req));
      return res.json({ ok: true });
    } catch (err) {
      console.error("[auth] reset password failed", err);
      return res.status(500).json({ error: "Could not reset your password" });
    }
  });

  // ------------------------------------------------------- Google sign-in

  /**
   * Step 1: send the browser to Google.
   *
   * `state` is a random nonce also planted as a short-lived httpOnly cookie. An
   * attacker can forge a callback URL but cannot write that cookie into the
   * victim's browser, which is what makes the callback's comparison meaningful.
   */
  app.get("/api/auth/google", (req: Request, res: Response) => {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) {
      return res.redirect(302, "/signin?google=unconfigured");
    }
    const nonce = mintToken();
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: googleRedirectUri(req),
      response_type: "code",
      scope: "openid email profile",
      state: nonce,
      // Ask for a fresh account choice rather than silently reusing one.
      prompt: "select_account",
    });
    res.setHeader("Set-Cookie", stateCookieHeader(nonce, req));
    return res.redirect(
      302,
      `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`
    );
  });

  /**
   * Step 2: Google sends the browser back with a code.
   *
   * Every failure path redirects to `/signin?google=<reason>` instead of
   * rendering an error: the user is mid-navigation, and a JSON body would be a
   * dead end in the address bar.
   */
  app.get("/api/auth/callback/google", async (req: Request, res: Response) => {
    const clearState = clearStateCookieHeader(req);
    try {
      const code = String(req.query?.code ?? "");
      const state = String(req.query?.state ?? "");
      const expected = readCookie(req, GOOGLE_STATE_COOKIE);

      if (req.query?.error) {
        res.setHeader("Set-Cookie", clearState);
        return res.redirect(302, "/signin?google=denied");
      }
      if (!code) {
        res.setHeader("Set-Cookie", clearState);
        return res.redirect(302, "/signin?google=nocode");
      }
      // CSRF guard. A missing cookie fails closed.
      if (!state || !expected || state !== expected) {
        res.setHeader("Set-Cookie", clearState);
        return res.redirect(302, "/signin?google=state");
      }

      const clientId = process.env.GOOGLE_CLIENT_ID;
      const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
      if (!clientId || !clientSecret) {
        res.setHeader("Set-Cookie", clearState);
        return res.redirect(302, "/signin?google=unconfigured");
      }

      /**
       * `redirect_uri` must be byte-identical to the one sent in step 1, and both
       * must be registered in the Google Console. Deriving it from the request
       * both times is what keeps the two production domains working.
       */
      const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: googleRedirectUri(req),
          grant_type: "authorization_code",
        }).toString(),
      });

      if (!tokenRes.ok) {
        const detail = await tokenRes.text().catch(() => "");
        console.error("[auth] google token exchange failed", tokenRes.status, detail.slice(0, 400));
        res.setHeader("Set-Cookie", clearState);
        return res.redirect(302, "/signin?google=token");
      }

      const tokenJson = (await tokenRes.json()) as { access_token?: string };
      if (!tokenJson.access_token) {
        res.setHeader("Set-Cookie", clearState);
        return res.redirect(302, "/signin?google=token");
      }

      const profileRes = await fetch(
        "https://openidconnect.googleapis.com/v1/userinfo",
        { headers: { Authorization: `Bearer ${tokenJson.access_token}` } }
      );
      if (!profileRes.ok) {
        console.error("[auth] google userinfo failed", profileRes.status);
        res.setHeader("Set-Cookie", clearState);
        return res.redirect(302, "/signin?google=profile");
      }

      const profile = (await profileRes.json()) as {
        sub?: string;
        email?: string;
        email_verified?: boolean;
        name?: string;
      };

      if (!profile.sub || !profile.email) {
        res.setHeader("Set-Cookie", clearState);
        return res.redirect(302, "/signin?google=profile");
      }

      /**
       * Refuse an unverified Google address. Accepting one would let someone
       * claim an address they do not control and, through the linking step below,
       * take over an existing password account with that address.
       */
      if (profile.email_verified === false) {
        res.setHeader("Set-Cookie", clearState);
        return res.redirect(302, "/signin?google=unverified");
      }

      const email = normalizeEmail(profile.email);
      const name = profile.name?.trim() || null;

      // Already linked → straight in.
      let userId: number | null = null;
      const linked = await findAccountByProvider("google", profile.sub);
      if (linked) {
        userId = linked.userId;
      } else {
        const existing = await findUserByEmail(email);
        if (existing) {
          /**
           * Same address, no link yet → attach the provider to the existing
           * account. Safe only because the address was verified by Google above;
           * this is what lets the two pre-existing accounts keep working.
           */
          await linkProviderAccount({
            userId: existing.id,
            provider: "google",
            providerAccountId: profile.sub,
          });
          if (existing.emailVerified !== 1) await markEmailVerified(existing.id);
          userId = existing.id;
        } else {
          const created = await createOAuthUser({ email, name });
          await linkProviderAccount({
            userId: created.id,
            provider: "google",
            providerAccountId: profile.sub,
          });
          userId = created.id;
        }
      }

      const sessionToken = await createSession({
        userId,
        userAgent: req.headers["user-agent"] ?? null,
        ipAddress: req.ip ?? null,
      });
      await touchLastSignedIn(userId);
      res.setHeader("Set-Cookie", [clearState, sessionCookieHeader(sessionToken, req)]);
      return res.redirect(302, "/");
    } catch (err) {
      console.error("[auth] google callback failed", err);
      res.setHeader("Set-Cookie", clearState);
      return res.redirect(302, "/signin?google=error");
    }
  });
}
