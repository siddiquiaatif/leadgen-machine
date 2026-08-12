import axios from "axios";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { parse as parseCookieHeader } from "cookie";
import type { Express, Request, Response } from "express";
import { COOKIE_NAME, OAUTH_STATE_COOKIE, decodeOAuthState, encodeOAuthState } from "@shared/const";
import * as db from "../db";
import { getSessionCookieOptions } from "./cookies";
import { ENV } from "./env";

const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));

function queryString(req: Request, key: string) {
  const value = req.query[key];
  return typeof value === "string" ? value : undefined;
}

function isAllowedOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    const allowedHost = url.hostname === "localhost" || url.hostname.endsWith(".manus.space") || url.hostname.endsWith(".manus.computer");
    return allowedHost && (url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "localhost"));
  } catch {
    return false;
  }
}

function callbackUrl(origin: string) {
  return `${origin}/api/auth/google/callback`;
}

function requestIp(req: Request) {
  const forwarded = req.headers["x-forwarded-for"];
  return (typeof forwarded === "string" ? forwarded.split(",")[0].trim() : req.ip) ?? null;
}

async function verifiedGoogleIdentity(code: string, redirectUri: string) {
  const token = await axios.post(GOOGLE_TOKEN_URL, new URLSearchParams({
    code,
    client_id: ENV.googleClientId,
    client_secret: ENV.googleClientSecret,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
  }), { timeout: 20_000, headers: { "Content-Type": "application/x-www-form-urlencoded" } });

  const idToken = token.data?.id_token;
  if (typeof idToken !== "string") throw new Error("Google did not return an ID token");
  const { payload } = await jwtVerify(idToken, GOOGLE_JWKS, {
    audience: ENV.googleClientId,
    issuer: ["https://accounts.google.com", "accounts.google.com"],
  });
  if (typeof payload.sub !== "string" || typeof payload.email !== "string" || payload.email_verified !== true) {
    throw new Error("Google did not return a verified email identity");
  }
  return {
    subject: payload.sub,
    email: payload.email.toLowerCase(),
    name: typeof payload.name === "string" ? payload.name : null,
  };
}

export function getSessionToken(req: Request) {
  return parseCookieHeader(req.headers.cookie ?? "")[COOKIE_NAME];
}

export async function authenticateGoogleRequest(req: Request) {
  const token = getSessionToken(req);
  if (!token) return null;
  return db.getUserByAuthSession(token);
}

export function registerGoogleAuthRoutes(app: Express) {
  app.get("/api/auth/google/start", (req: Request, res: Response) => {
    if (!ENV.googleClientId || !ENV.googleClientSecret) {
      res.status(503).json({ error: "Google sign-in is not configured" });
      return;
    }
    const origin = queryString(req, "origin");
    if (!origin || !isAllowedOrigin(origin)) {
      res.status(400).json({ error: "Invalid sign-in origin" });
      return;
    }
    const nonce = crypto.randomUUID();
    const redirectUri = callbackUrl(origin);
    const state = encodeOAuthState({ redirectUri, nonce });
    res.cookie(OAUTH_STATE_COOKIE, nonce, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 10 * 60 * 1000 });
    const authorize = new URL(GOOGLE_AUTHORIZE_URL);
    authorize.searchParams.set("client_id", ENV.googleClientId);
    authorize.searchParams.set("redirect_uri", redirectUri);
    authorize.searchParams.set("response_type", "code");
    authorize.searchParams.set("scope", "openid email profile");
    authorize.searchParams.set("state", state);
    authorize.searchParams.set("prompt", "select_account");
    res.redirect(302, authorize.toString());
  });

  app.get("/api/auth/google/callback", async (req: Request, res: Response) => {
    const code = queryString(req, "code");
    const state = queryString(req, "state");
    const decoded = state ? decodeOAuthState(state) : { redirectUri: "" };
    const expectedNonce = parseCookieHeader(req.headers.cookie ?? "")[OAUTH_STATE_COOKIE];
    res.clearCookie(OAUTH_STATE_COOKIE, { httpOnly: true, secure: true, sameSite: "lax", path: "/" });
    if (!code || !state || !decoded.nonce || decoded.nonce !== expectedNonce || !isAllowedOrigin(decoded.redirectUri)) {
      res.status(403).json({ error: "Invalid Google sign-in state" });
      return;
    }
    try {
      const identity = await verifiedGoogleIdentity(code, decoded.redirectUri);
      const user = await db.getOrCreateGoogleUser(identity);
      const sessionToken = await db.createAuthSession(user.id, { userAgent: req.get("user-agent"), ipAddress: requestIp(req) });
      res.cookie(COOKIE_NAME, sessionToken, { ...getSessionCookieOptions(req), maxAge: 1000 * 60 * 60 * 24 * 30 });
      res.redirect(302, decoded.redirectUri.replace(/\/api\/auth\/google\/callback$/, "/"));
    } catch (error) {
      console.error("[GoogleAuth] Callback failed", error);
      res.status(500).json({ error: "Google sign-in failed" });
    }
  });
}
