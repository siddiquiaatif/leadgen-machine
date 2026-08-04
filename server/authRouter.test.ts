/**
 * Route-level tests for the local auth stack.
 *
 * The database layer (`./authDb`) is mocked so these run without touching the
 * live database — this project's DB holds the owner's real accounts and lead
 * data, and a test suite must never be able to mutate it. Google's token and
 * userinfo endpoints are stubbed for the same reason: no network, and the
 * failure paths (denied consent, forged state, unverified address) can be
 * exercised deliberately rather than hoped for.
 *
 * What this does NOT prove: that Google actually accepts our redirect_uri. That
 * depends on the Console allowlist and is only verifiable against a registered
 * production domain.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";

// ------------------------------------------------------------- db test double

type FakeUser = {
  id: number;
  openId: string;
  email: string | null;
  name: string | null;
  phone: string | null;
  role: string;
  loginMethod: string | null;
  passwordHash: string | null;
  emailVerified: number;
};

const state = {
  users: [] as FakeUser[],
  sessions: [] as { token: string; userId: number; expiresAt: Date }[],
  tokens: [] as {
    id: number;
    userId: number;
    purpose: string;
    token: string;
    expiresAt: Date;
    consumedAt: Date | null;
  }[],
  accounts: [] as { id: number; userId: number; provider: string; providerAccountId: string }[],
  nextId: 1,
};

function resetState() {
  state.users = [];
  state.sessions = [];
  state.tokens = [];
  state.accounts = [];
  state.nextId = 1;
}

vi.mock("./authDb", () => {
  const norm = (e: string) => e.trim().toLowerCase();
  return {
    findUserByEmail: async (email: string) =>
      state.users.find(u => u.email === norm(email)) ?? null,
    findUserById: async (id: number) => state.users.find(u => u.id === id) ?? null,
    createLocalUser: async (input: {
      email: string;
      name: string | null;
      passwordHash: string;
      phone?: string | null;
    }) => {
      const user: FakeUser = {
        id: state.nextId++,
        openId: `local:${state.nextId}`,
        email: norm(input.email),
        name: input.name,
        phone: input.phone ?? null,
        role: "user",
        loginMethod: "password",
        passwordHash: input.passwordHash,
        emailVerified: 0,
      };
      state.users.push(user);
      return user;
    },
    createOAuthUser: async (input: { email: string; name: string | null }) => {
      const user: FakeUser = {
        id: state.nextId++,
        openId: `local:${state.nextId}`,
        email: norm(input.email),
        name: input.name,
        phone: null,
        role: "user",
        loginMethod: "google",
        passwordHash: null,
        emailVerified: 1,
      };
      state.users.push(user);
      return user;
    },
    setPasswordHash: async (userId: number, passwordHash: string) => {
      const u = state.users.find(x => x.id === userId);
      if (u) u.passwordHash = passwordHash;
    },
    markEmailVerified: async (userId: number) => {
      const u = state.users.find(x => x.id === userId);
      if (u) u.emailVerified = 1;
    },
    touchLastSignedIn: async () => {},
    updateProfile: async () => {},
    createSession: async (input: { userId: number }) => {
      const token = `sess-${state.nextId++}`;
      state.sessions.push({
        token,
        userId: input.userId,
        expiresAt: new Date(Date.now() + 86_400_000),
      });
      return token;
    },
    findUserBySessionToken: async (token: string) => {
      const s = state.sessions.find(x => x.token === token && x.expiresAt > new Date());
      if (!s) return null;
      return state.users.find(u => u.id === s.userId) ?? null;
    },
    deleteSession: async (token: string) => {
      state.sessions = state.sessions.filter(s => s.token !== token);
    },
    deleteAllSessionsForUser: async (userId: number) => {
      state.sessions = state.sessions.filter(s => s.userId !== userId);
    },
    createAuthToken: async (input: { userId: number; purpose: string; ttlMs: number }) => {
      const token = `tok-${state.nextId++}`;
      state.tokens.push({
        id: state.nextId++,
        userId: input.userId,
        purpose: input.purpose,
        token,
        expiresAt: new Date(Date.now() + input.ttlMs),
        consumedAt: null,
      });
      return token;
    },
    findValidAuthToken: async (token: string, purpose: string) =>
      state.tokens.find(
        t =>
          t.token === token &&
          t.purpose === purpose &&
          t.consumedAt === null &&
          t.expiresAt > new Date()
      ) ?? null,
    consumeAuthToken: async (id: number) => {
      const t = state.tokens.find(x => x.id === id);
      if (t) t.consumedAt = new Date();
    },
    consumeOutstandingTokens: async (userId: number, purpose: string) => {
      state.tokens
        .filter(t => t.userId === userId && t.purpose === purpose && !t.consumedAt)
        .forEach(t => (t.consumedAt = new Date()));
    },
    pruneExpired: async () => {},
    findAccountByProvider: async (provider: string, providerAccountId: string) =>
      state.accounts.find(
        a => a.provider === provider && a.providerAccountId === providerAccountId
      ) ?? null,
    findAccountsForUser: async (userId: number) =>
      state.accounts.filter(a => a.userId === userId),
    linkProviderAccount: async (input: {
      userId: number;
      provider: string;
      providerAccountId: string;
    }) => {
      const existing = state.accounts.find(
        a => a.provider === input.provider && a.providerAccountId === input.providerAccountId
      );
      if (existing) return existing;
      const row = { id: state.nextId++, ...input };
      state.accounts.push(row);
      return row;
    },
    isOAuthBacked: async (user: { id: number; loginMethod: string | null }) => {
      if (user.loginMethod && user.loginMethod !== "password") return true;
      return state.accounts.some(a => a.userId === user.id);
    },
  };
});

/** Capture outbound mail instead of sending it. */
const sentMail: { to: string; subject: string; text: string }[] = [];
vi.mock("./emailSender", () => ({
  isEmailConfigured: () => true,
  sendEmail: async (opts: { to: string; subject: string; text: string }) => {
    sentMail.push(opts);
    return { ok: true as const, id: `mail-${sentMail.length}` };
  },
}));

const { registerAuthRoutes } = await import("./authRouter");

// ------------------------------------------------------------------ harness

let server: Server;
let baseUrl: string;

async function startTestServer() {
  const app = express();
  app.use(express.json());
  registerAuthRoutes(app);
  await new Promise<void>(resolve => {
    server = app.listen(0, () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  baseUrl = `http://127.0.0.1:${port}`;
}

/** `redirect: manual` so a 302 is observable rather than followed. */
function call(
  path: string,
  init?: { method?: string; body?: unknown; cookie?: string }
) {
  return fetch(`${baseUrl}${path}`, {
    method: init?.method ?? "GET",
    redirect: "manual",
    headers: {
      "Content-Type": "application/json",
      ...(init?.cookie ? { Cookie: init.cookie } : {}),
    },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

/** Pull one cookie's value out of the Set-Cookie header(s). */
function cookieFrom(res: Response, name: string): string | null {
  const raw = res.headers.getSetCookie?.() ?? [];
  for (const line of raw) {
    const m = line.match(new RegExp(`(?:^|,\\s*)${name}=([^;]*)`));
    if (m && m[1] !== "") return m[1];
  }
  return null;
}

beforeEach(async () => {
  resetState();
  sentMail.length = 0;
  vi.unstubAllGlobals();
  if (server) await new Promise<void>(r => server.close(() => r()));
  await startTestServer();
});

// -------------------------------------------------------------------- tests

describe("registration", () => {
  it("creates an account and emails a verification link", async () => {
    const res = await call("/api/auth/register", {
      method: "POST",
      body: { email: "Sam@Example.com", password: "hunter2hunter2", name: "Sam" },
    });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.user.email).toBe("sam@example.com");
    expect(body.user.emailVerified).toBe(false);
    expect(sentMail).toHaveLength(1);
    expect(sentMail[0].to).toBe("sam@example.com");
    expect(sentMail[0].text).toContain("/api/auth/verify?token=");
  });

  /**
   * Registration must not hand out a session. Signing someone in before they
   * prove the address would make verification decorative.
   */
  it("does not sign the user in before the address is proven", async () => {
    const res = await call("/api/auth/register", {
      method: "POST",
      body: { email: "sam@example.com", password: "hunter2hunter2" },
    });
    expect(cookieFrom(res, "leadline_session")).toBeNull();
  });

  it("never returns the password hash", async () => {
    const res = await call("/api/auth/register", {
      method: "POST",
      body: { email: "sam@example.com", password: "hunter2hunter2" },
    });
    const text = await res.text();
    expect(text).not.toContain("scrypt$");
    expect(text.toLowerCase()).not.toContain("passwordhash");
  });

  it("rejects a malformed email and a short password", async () => {
    const bad = await call("/api/auth/register", {
      method: "POST",
      body: { email: "not-an-email", password: "hunter2hunter2" },
    });
    expect(bad.status).toBe(400);

    const short = await call("/api/auth/register", {
      method: "POST",
      body: { email: "sam@example.com", password: "abc" },
    });
    expect(short.status).toBe(400);
    expect((await short.json()).error).toMatch(/8 characters/);
  });

  it("refuses a duplicate address", async () => {
    await call("/api/auth/register", {
      method: "POST",
      body: { email: "sam@example.com", password: "hunter2hunter2" },
    });
    const again = await call("/api/auth/register", {
      method: "POST",
      body: { email: "SAM@example.com", password: "different-password" },
    });
    expect(again.status).toBe(409);
    expect((await again.json()).code).toBe("EMAIL_TAKEN");
  });

  /**
   * A Google-backed address gets a distinct code, because "email already in use"
   * would send that user off to reset a password that does not exist.
   */
  it("points a Google-registered address at Google instead", async () => {
    state.users.push({
      id: 99,
      openId: "local:99",
      email: "g@example.com",
      name: "G",
      phone: null,
      role: "user",
      loginMethod: "google",
      passwordHash: null,
      emailVerified: 1,
    });
    const res = await call("/api/auth/register", {
      method: "POST",
      body: { email: "g@example.com", password: "hunter2hunter2" },
    });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("USE_GOOGLE");
  });
});

describe("email verification", () => {
  async function registerAndGetToken(email = "sam@example.com") {
    await call("/api/auth/register", {
      method: "POST",
      body: { email, password: "hunter2hunter2" },
    });
    const link = sentMail.at(-1)!.text.match(/token=([a-z0-9-]+)/i)![1];
    return link;
  }

  it("verifies, signs the user in, and redirects into the app", async () => {
    const token = await registerAndGetToken();
    const res = await call(`/api/auth/verify?token=${token}`);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/dashboard?verified=1");
    expect(cookieFrom(res, "leadline_session")).toBeTruthy();
    expect(state.users[0].emailVerified).toBe(1);
  });

  /**
   * Single use matters: a link that still worked after being used would be a
   * permanent backdoor in any archived copy of the email.
   */
  it("refuses to reuse a link that was already consumed", async () => {
    const token = await registerAndGetToken();
    await call(`/api/auth/verify?token=${token}`);
    const second = await call(`/api/auth/verify?token=${token}`);
    expect(second.status).toBe(302);
    expect(second.headers.get("location")).toBe("/signin?verify=invalid");
  });

  it("rejects an unknown or expired token", async () => {
    const res = await call("/api/auth/verify?token=made-up");
    expect(res.headers.get("location")).toBe("/signin?verify=invalid");
  });
});

describe("login", () => {
  async function verifiedUser(email = "sam@example.com", password = "hunter2hunter2") {
    await call("/api/auth/register", { method: "POST", body: { email, password } });
    const token = sentMail.at(-1)!.text.match(/token=([a-z0-9-]+)/i)![1];
    await call(`/api/auth/verify?token=${token}`);
    return { email, password };
  }

  it("signs in a verified user and sets a session cookie", async () => {
    const { email, password } = await verifiedUser();
    const res = await call("/api/auth/login", { method: "POST", body: { email, password } });
    expect(res.status).toBe(200);
    expect(cookieFrom(res, "leadline_session")).toBeTruthy();
    expect((await res.json()).user.email).toBe(email);
  });

  it("holds back an unverified account with a distinguishable code", async () => {
    await call("/api/auth/register", {
      method: "POST",
      body: { email: "sam@example.com", password: "hunter2hunter2" },
    });
    const res = await call("/api/auth/login", {
      method: "POST",
      body: { email: "sam@example.com", password: "hunter2hunter2" },
    });
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("EMAIL_UNVERIFIED");
  });

  /**
   * Unknown address and wrong password must be indistinguishable, or the endpoint
   * becomes a way to discover which emails have accounts here.
   */
  it("gives the same answer for a wrong password and an unknown address", async () => {
    const { email } = await verifiedUser();
    const wrongPw = await call("/api/auth/login", {
      method: "POST",
      body: { email, password: "not-the-password" },
    });
    const unknown = await call("/api/auth/login", {
      method: "POST",
      body: { email: "nobody@example.com", password: "not-the-password" },
    });
    expect(wrongPw.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(await wrongPw.json()).toEqual(await unknown.json());
  });

  it("tells a Google-only account to use Google rather than failing silently", async () => {
    state.users.push({
      id: 99,
      openId: "local:99",
      email: "g@example.com",
      name: "G",
      phone: null,
      role: "user",
      loginMethod: "google",
      passwordHash: null,
      emailVerified: 1,
    });
    const res = await call("/api/auth/login", {
      method: "POST",
      body: { email: "g@example.com", password: "anything-at-all" },
    });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("USE_GOOGLE");
  });

  it("requires both fields", async () => {
    const res = await call("/api/auth/login", { method: "POST", body: { email: "a@b.com" } });
    expect(res.status).toBe(400);
  });
});

describe("session and logout", () => {
  it("reports the signed-in user, then nobody after logout", async () => {
    await call("/api/auth/register", {
      method: "POST",
      body: { email: "sam@example.com", password: "hunter2hunter2" },
    });
    const token = sentMail.at(-1)!.text.match(/token=([a-z0-9-]+)/i)![1];
    const verify = await call(`/api/auth/verify?token=${token}`);
    const session = cookieFrom(verify, "leadline_session")!;

    const me = await call("/api/auth/session", { cookie: `leadline_session=${session}` });
    expect((await me.json()).user.email).toBe("sam@example.com");

    await call("/api/auth/logout", {
      method: "POST",
      cookie: `leadline_session=${session}`,
    });

    const after = await call("/api/auth/session", { cookie: `leadline_session=${session}` });
    expect((await after.json()).user).toBeNull();
  });

  /** Signed out is the normal state for a visitor, not an error. */
  it("answers 200 with a null user when there is no cookie", async () => {
    const res = await call("/api/auth/session");
    expect(res.status).toBe(200);
    expect((await res.json()).user).toBeNull();
  });
});

describe("password reset", () => {
  async function verifiedUser(email = "sam@example.com", password = "hunter2hunter2") {
    await call("/api/auth/register", { method: "POST", body: { email, password } });
    const token = sentMail.at(-1)!.text.match(/token=([a-z0-9-]+)/i)![1];
    await call(`/api/auth/verify?token=${token}`);
    sentMail.length = 0;
  }

  it("emails a reset link and accepts the new password", async () => {
    await verifiedUser();
    await call("/api/auth/forgot-password", {
      method: "POST",
      body: { email: "sam@example.com" },
    });
    expect(sentMail).toHaveLength(1);
    const token = sentMail[0].text.match(/token=([a-z0-9-]+)/i)![1];

    const check = await call(`/api/auth/reset-password/check?token=${token}`);
    expect((await check.json()).valid).toBe(true);

    const reset = await call("/api/auth/reset-password", {
      method: "POST",
      body: { token, password: "brand-new-password" },
    });
    expect(reset.status).toBe(200);

    const login = await call("/api/auth/login", {
      method: "POST",
      body: { email: "sam@example.com", password: "brand-new-password" },
    });
    expect(login.status).toBe(200);
  });

  /**
   * A reset must revoke existing sessions — otherwise an attacker who triggered
   * the reset keeps the session they already had.
   */
  it("revokes all existing sessions", async () => {
    await verifiedUser();
    const login = await call("/api/auth/login", {
      method: "POST",
      body: { email: "sam@example.com", password: "hunter2hunter2" },
    });
    const oldSession = cookieFrom(login, "leadline_session")!;

    await call("/api/auth/forgot-password", {
      method: "POST",
      body: { email: "sam@example.com" },
    });
    const token = sentMail.at(-1)!.text.match(/token=([a-z0-9-]+)/i)![1];
    await call("/api/auth/reset-password", {
      method: "POST",
      body: { token, password: "brand-new-password" },
    });

    const me = await call("/api/auth/session", { cookie: `leadline_session=${oldSession}` });
    expect((await me.json()).user).toBeNull();
  });

  it("burns the reset token after one use", async () => {
    await verifiedUser();
    await call("/api/auth/forgot-password", {
      method: "POST",
      body: { email: "sam@example.com" },
    });
    const token = sentMail.at(-1)!.text.match(/token=([a-z0-9-]+)/i)![1];
    await call("/api/auth/reset-password", { method: "POST", body: { token, password: "first-new-password" } });
    const second = await call("/api/auth/reset-password", {
      method: "POST",
      body: { token, password: "second-new-password" },
    });
    expect(second.status).toBe(400);
    expect((await second.json()).code).toBe("TOKEN_INVALID");
  });

  /** Unconditional 200, so this cannot be used to enumerate accounts. */
  it("answers identically for an unknown address", async () => {
    const res = await call("/api/auth/forgot-password", {
      method: "POST",
      body: { email: "nobody@example.com" },
    });
    expect(res.status).toBe(200);
    expect(sentMail).toHaveLength(0);
  });

  it("does not email a reset link for a Google-only account", async () => {
    state.users.push({
      id: 99,
      openId: "local:99",
      email: "g@example.com",
      name: "G",
      phone: null,
      role: "user",
      loginMethod: "google",
      passwordHash: null,
      emailVerified: 1,
    });
    const res = await call("/api/auth/forgot-password", {
      method: "POST",
      body: { email: "g@example.com" },
    });
    expect(res.status).toBe(200);
    expect(sentMail).toHaveLength(0);
  });

  it("enforces the password policy on reset", async () => {
    await verifiedUser();
    await call("/api/auth/forgot-password", {
      method: "POST",
      body: { email: "sam@example.com" },
    });
    const token = sentMail.at(-1)!.text.match(/token=([a-z0-9-]+)/i)![1];
    const res = await call("/api/auth/reset-password", {
      method: "POST",
      body: { token, password: "abc" },
    });
    expect(res.status).toBe(400);
  });
});

describe("google sign-in", () => {
  /** Stub Google's two endpoints. Nothing leaves the process. */
  function stubGoogle(profile: {
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
  }, opts?: { tokenStatus?: number; profileStatus?: number }) {
    vi.stubGlobal("fetch", async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("oauth2.googleapis.com/token")) {
        if (opts?.tokenStatus && opts.tokenStatus >= 400) {
          return new Response("bad request", { status: opts.tokenStatus });
        }
        return new Response(JSON.stringify({ access_token: "at-123" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("openidconnect.googleapis.com/v1/userinfo")) {
        if (opts?.profileStatus && opts.profileStatus >= 400) {
          return new Response("nope", { status: opts.profileStatus });
        }
        return new Response(JSON.stringify(profile), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`unexpected fetch to ${url}`);
    });
  }

  /**
   * The stub above replaces the global `fetch` that the test harness itself uses
   * to call the server, so requests to Google's URLs are intercepted while the
   * loopback request must still go through. `undici.request` is used for the
   * latter to keep the two concerns separate.
   */
  async function rawGet(path: string, cookie?: string) {
    const http = await import("http");
    const url = new URL(`${baseUrl}${path}`);
    return new Promise<{ status: number; location: string | null; setCookie: string[] }>(
      (resolve, reject) => {
        const req = http.request(
          {
            hostname: url.hostname,
            port: url.port,
            path: `${url.pathname}${url.search}`,
            method: "GET",
            headers: cookie ? { cookie } : {},
          },
          res => {
            res.resume(); // drain, we only assert on headers
            res.on("end", () =>
              resolve({
                status: res.statusCode ?? 0,
                location: (res.headers["location"] as string) ?? null,
                setCookie: ([] as string[]).concat(res.headers["set-cookie"] ?? []),
              })
            );
          }
        );
        req.on("error", reject);
        req.end();
      }
    );
  }

  it("redirects to Google with a state nonce it also sets as a cookie", async () => {
    const res = await rawGet("/api/auth/google");
    expect(res.status).toBe(302);
    expect(res.location).toContain("accounts.google.com/o/oauth2/v2/auth");

    const stateInUrl = new URL(res.location!).searchParams.get("state");
    expect(stateInUrl).toBeTruthy();

    const stateCookie = res.setCookie
      .join(";")
      .match(/leadline_oauth_state=([^;]+)/)?.[1];
    // The nonce in the URL and the nonce in the cookie must be the same value —
    // that pairing is the entire CSRF guard.
    expect(stateCookie).toBe(stateInUrl);
  });

  it("sends the redirect_uri that must be registered in the Google console", async () => {
    const res = await rawGet("/api/auth/google");
    const redirectUri = new URL(res.location!).searchParams.get("redirect_uri");
    expect(redirectUri).toMatch(/\/api\/auth\/callback\/google$/);
  });

  it("creates and links an account on first Google sign-in", async () => {
    stubGoogle({ sub: "google-uid-1", email: "New@Gmail.com", email_verified: true, name: "New User" });
    const res = await rawGet(
      "/api/auth/callback/google?code=abc&state=nonce1",
      "leadline_oauth_state=nonce1"
    );
    expect(res.status).toBe(302);
    expect(res.location).toBe("/dashboard");
    expect(res.setCookie.join(";")).toContain("leadline_session=");

    expect(state.users).toHaveLength(1);
    expect(state.users[0].email).toBe("new@gmail.com");
    expect(state.users[0].emailVerified).toBe(1);
    expect(state.accounts).toHaveLength(1);
    expect(state.accounts[0].providerAccountId).toBe("google-uid-1");
  });

  it("reuses the same account on a second sign-in rather than duplicating it", async () => {
    stubGoogle({ sub: "google-uid-1", email: "new@gmail.com", email_verified: true });
    await rawGet("/api/auth/callback/google?code=abc&state=n1", "leadline_oauth_state=n1");
    await rawGet("/api/auth/callback/google?code=def&state=n2", "leadline_oauth_state=n2");
    expect(state.users).toHaveLength(1);
    expect(state.accounts).toHaveLength(1);
  });

  /**
   * Linking by address is what lets the owner's pre-existing account keep
   * working. It is only safe because the address was verified by Google.
   */
  it("links to an existing account with the same verified address", async () => {
    state.users.push({
      id: 42,
      openId: "local:42",
      email: "sam@example.com",
      name: "Sam",
      phone: null,
      role: "admin",
      loginMethod: "password",
      passwordHash: "scrypt$16384$aa$bb",
      emailVerified: 1,
    });
    stubGoogle({ sub: "google-uid-9", email: "sam@example.com", email_verified: true });
    const res = await rawGet(
      "/api/auth/callback/google?code=abc&state=n1",
      "leadline_oauth_state=n1"
    );
    expect(res.location).toBe("/dashboard");
    expect(state.users).toHaveLength(1); // no second account created
    expect(state.accounts[0].userId).toBe(42);
    // The existing password still works; linking Google does not remove it.
    expect(state.users[0].passwordHash).toBe("scrypt$16384$aa$bb");
  });

  /**
   * Refusing an unverified Google address closes an account-takeover path:
   * otherwise someone could claim an address they do not control and inherit the
   * password account that owns it.
   */
  it("refuses an unverified Google email", async () => {
    stubGoogle({ sub: "google-uid-2", email: "spoof@gmail.com", email_verified: false });
    const res = await rawGet(
      "/api/auth/callback/google?code=abc&state=n1",
      "leadline_oauth_state=n1"
    );
    expect(res.location).toBe("/signin?google=unverified");
    expect(state.users).toHaveLength(0);
  });

  it("rejects a mismatched state nonce", async () => {
    stubGoogle({ sub: "x", email: "a@b.com", email_verified: true });
    const res = await rawGet(
      "/api/auth/callback/google?code=abc&state=attacker",
      "leadline_oauth_state=real-nonce"
    );
    expect(res.location).toBe("/signin?google=state");
    expect(state.users).toHaveLength(0);
  });

  it("fails closed when the state cookie is missing entirely", async () => {
    stubGoogle({ sub: "x", email: "a@b.com", email_verified: true });
    const res = await rawGet("/api/auth/callback/google?code=abc&state=whatever");
    expect(res.location).toBe("/signin?google=state");
    expect(state.users).toHaveLength(0);
  });

  it("handles the user declining consent at Google", async () => {
    const res = await rawGet(
      "/api/auth/callback/google?error=access_denied&state=n1",
      "leadline_oauth_state=n1"
    );
    expect(res.location).toBe("/signin?google=denied");
  });

  it("surfaces a failed token exchange as a redirect, not a crash", async () => {
    stubGoogle({ sub: "x", email: "a@b.com", email_verified: true }, { tokenStatus: 400 });
    const res = await rawGet(
      "/api/auth/callback/google?code=abc&state=n1",
      "leadline_oauth_state=n1"
    );
    expect(res.location).toBe("/signin?google=token");
  });

  it("surfaces a failed profile fetch as a redirect", async () => {
    stubGoogle({ sub: "x", email: "a@b.com", email_verified: true }, { profileStatus: 401 });
    const res = await rawGet(
      "/api/auth/callback/google?code=abc&state=n1",
      "leadline_oauth_state=n1"
    );
    expect(res.location).toBe("/signin?google=profile");
  });

  it("rejects a profile with no email address", async () => {
    stubGoogle({ sub: "x", email_verified: true });
    const res = await rawGet(
      "/api/auth/callback/google?code=abc&state=n1",
      "leadline_oauth_state=n1"
    );
    expect(res.location).toBe("/signin?google=profile");
    expect(state.users).toHaveLength(0);
  });
});
