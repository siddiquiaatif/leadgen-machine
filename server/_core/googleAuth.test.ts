import { describe, expect, it, vi } from "vitest";
import type { Request } from "express";

vi.mock("../db", () => ({
  getUserByAuthSession: vi.fn(),
  getOrCreateGoogleUser: vi.fn(),
  createAuthSession: vi.fn(),
}));

import * as db from "../db";
import { authenticateGoogleRequest, getSessionToken, registerGoogleAuthRoutes } from "./googleAuth";

describe("Google authentication", () => {
  it("extracts only the application session cookie", () => {
    const req = { headers: { cookie: "theme=dark; app_session_id=google-session; other=value" } } as Request;
    expect(getSessionToken(req)).toBe("google-session");
  });

  it("uses the opaque session token to resolve the authenticated user", async () => {
    const user = { id: 7, email: "owner@example.com" };
    vi.mocked(db.getUserByAuthSession).mockResolvedValueOnce(user as never);
    const req = { headers: { cookie: "app_session_id=google-session" } } as Request;
    await expect(authenticateGoogleRequest(req)).resolves.toEqual(user);
    expect(db.getUserByAuthSession).toHaveBeenCalledWith("google-session");
  });

  it("starts Google OAuth with a server-owned state cookie", () => {
    const routes: Array<{ path: string; handler: Function }> = [];
    registerGoogleAuthRoutes({ get: (path: string, handler: Function) => routes.push({ path, handler }) } as never);
    const handler = routes.find(route => route.path === "/api/auth/google/start")!.handler;
    const cookie = vi.fn();
    const redirect = vi.fn();
    handler({ query: { origin: "https://leadg.manus.space" } }, { cookie, redirect });
    expect(cookie).toHaveBeenCalledWith("__Host-oauth_state", expect.any(String), expect.objectContaining({ httpOnly: true, secure: true }));
    expect(redirect).toHaveBeenCalledWith(302, expect.stringContaining("accounts.google.com"));
    expect(redirect.mock.calls[0][1]).toContain("scope=openid+email+profile");
  });
});
