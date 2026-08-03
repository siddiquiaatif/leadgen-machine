/**
 * Guards for the local development sign-in bypass.
 *
 * This code path hands out an authenticated session with no credential check, so
 * the security property that matters is not "does it work locally" but "is it
 * impossible to activate anywhere else". These tests pin each gate independently,
 * because a bypass that silently survives into a deployed environment would be a
 * total authentication failure rather than a bug.
 *
 * No database and no network: getUserByOpenId is mocked.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

const getUserByOpenIdMock = vi.fn();
vi.mock("./db", () => ({
  getUserByOpenId: (...args: unknown[]) => getUserByOpenIdMock(...args),
}));

import { isLocalDevAuthEnabled, resolveLocalDevUser } from "./_core/localDevAuth";

const DEV_USER = {
  id: 1,
  openId: "local-dev-user",
  name: "Local Developer",
  email: "dev@localhost",
  loginMethod: "local-dev",
  role: "admin" as const,
  createdAt: new Date(),
  updatedAt: new Date(),
  lastSignedIn: new Date(),
};

const ORIGINAL = {
  NODE_ENV: process.env.NODE_ENV,
  LOCAL_DEV_OPEN_ID: process.env.LOCAL_DEV_OPEN_ID,
  OAUTH_SERVER_URL: process.env.OAUTH_SERVER_URL,
};

/** Put the environment into the one state where the bypass is meant to work. */
function enableBypass() {
  process.env.NODE_ENV = "development";
  process.env.LOCAL_DEV_OPEN_ID = "local-dev-user";
  delete process.env.OAUTH_SERVER_URL;
}

beforeEach(() => {
  getUserByOpenIdMock.mockReset();
  getUserByOpenIdMock.mockResolvedValue(DEV_USER);
  enableBypass();
});

afterEach(() => {
  for (const [key, value] of Object.entries(ORIGINAL)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("local dev auth: the enabling condition", () => {
  it("is enabled only when development, an openId, and no OAuth URL all coincide", () => {
    expect(isLocalDevAuthEnabled()).toBe(true);
  });

  it("resolves the configured user when enabled", async () => {
    await expect(resolveLocalDevUser()).resolves.toEqual(DEV_USER);
    expect(getUserByOpenIdMock).toHaveBeenCalledWith("local-dev-user");
  });
});

describe("local dev auth: each gate independently disables it", () => {
  it("is inert in production even with the openId set", async () => {
    process.env.NODE_ENV = "production";
    expect(isLocalDevAuthEnabled()).toBe(false);
    await expect(resolveLocalDevUser()).resolves.toBeNull();
    expect(getUserByOpenIdMock).not.toHaveBeenCalled();
  });

  it("is inert in test/staging NODE_ENV values", async () => {
    for (const env of ["test", "staging", "preview", ""]) {
      process.env.NODE_ENV = env;
      expect(isLocalDevAuthEnabled(), `NODE_ENV=${env}`).toBe(false);
      await expect(resolveLocalDevUser()).resolves.toBeNull();
    }
    expect(getUserByOpenIdMock).not.toHaveBeenCalled();
  });

  it("is inert when LOCAL_DEV_OPEN_ID is absent or blank", async () => {
    for (const value of [undefined, "", "   "]) {
      if (value === undefined) delete process.env.LOCAL_DEV_OPEN_ID;
      else process.env.LOCAL_DEV_OPEN_ID = value;
      expect(isLocalDevAuthEnabled(), `openId=${JSON.stringify(value)}`).toBe(false);
      await expect(resolveLocalDevUser()).resolves.toBeNull();
    }
    expect(getUserByOpenIdMock).not.toHaveBeenCalled();
  });

  it("steps aside when real OAuth is configured, rather than shadowing it", async () => {
    // This is the gate that keeps the bypass inert in the Manus sandbox preview,
    // where NODE_ENV is development but OAuth genuinely works.
    process.env.OAUTH_SERVER_URL = "https://api.manus.im";
    expect(isLocalDevAuthEnabled()).toBe(false);
    await expect(resolveLocalDevUser()).resolves.toBeNull();
    expect(getUserByOpenIdMock).not.toHaveBeenCalled();
  });
});

describe("local dev auth: failure modes stay safe", () => {
  it("returns null when the configured user row does not exist", async () => {
    getUserByOpenIdMock.mockResolvedValue(undefined);
    await expect(resolveLocalDevUser()).resolves.toBeNull();
  });

  it("never invents a user — it only returns rows the database supplied", async () => {
    getUserByOpenIdMock.mockResolvedValue(undefined);
    const result = await resolveLocalDevUser();
    expect(result).toBeNull();
    // The openId alone must not be enough to synthesise a session.
    expect(result).not.toMatchObject({ openId: "local-dev-user" });
  });

  it("trims whitespace before looking the user up", async () => {
    process.env.LOCAL_DEV_OPEN_ID = "  local-dev-user  ";
    await resolveLocalDevUser();
    expect(getUserByOpenIdMock).toHaveBeenCalledWith("local-dev-user");
  });
});
