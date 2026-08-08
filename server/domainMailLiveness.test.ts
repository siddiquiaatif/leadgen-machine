import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * `assessDomainMailLiveness` decides whether a DOMAIN can receive mail, before any
 * individual address is graded.
 *
 * The ordering is the point. Grading addresses after discovery cannot tell you
 * whether a domain's mail is alive, and the tempting shortcut — treating a dead-looking
 * website as a dead mail domain — discards real contacts. The parked-page case below
 * is taken from a live measurement, not invented.
 */
const resolveMx = vi.hoisted(() => vi.fn());
const resolve4 = vi.hoisted(() => vi.fn());
const resolve6 = vi.hoisted(() => vi.fn());
const resolveTxt = vi.hoisted(() => vi.fn());

// deliverability.ts imports `{ promises as dns } from "node:dns"`, so the mock must
// expose a `promises` namespace — mocking "node:dns/promises" leaves the real
// resolver in place and the tests silently hit live DNS.
vi.mock("node:dns", () => {
  const promises = { resolveMx, resolve4, resolve6, resolveTxt };
  return { default: { promises }, promises };
});

const { assessDomainMailLiveness } = await import("./deliverability");

afterEach(() => {
  vi.clearAllMocks();
});

/** Default: nothing resolves, unless a test says otherwise. */
function nothingResolves() {
  resolveMx.mockRejectedValue(new Error("ENOTFOUND"));
  resolve4.mockRejectedValue(new Error("ENOTFOUND"));
  resolve6.mockRejectedValue(new Error("ENOTFOUND"));
  resolveTxt.mockRejectedValue(new Error("ENOTFOUND"));
}

describe("assessDomainMailLiveness", () => {
  it("treats a domain with Google Workspace MX as live even though its website is a parked page", async () => {
    // Measured on imaginemarketingindia.com (boAt): GoDaddy parked page, live MX.
    // Judging this on page content loses six genuine corporate mailboxes.
    resolveMx.mockResolvedValue([
      { exchange: "aspmx.l.google.com", priority: 1 },
      { exchange: "alt1.aspmx.l.google.com", priority: 5 },
    ]);
    resolveTxt.mockRejectedValue(new Error("ENOTFOUND"));
    const out = await assessDomainMailLiveness("imaginemarketingindia.com");
    expect(out.acceptsMail).toBe(true);
    expect(out.provider).toBe("google_workspace");
    expect(out.mxHosts[0]).toBe("aspmx.l.google.com");
    expect(out.reason).toContain("accepts mail");
  });

  it("orders MX hosts by priority so the primary is reported first", async () => {
    resolveMx.mockResolvedValue([
      { exchange: "backup.mail.example.com", priority: 50 },
      { exchange: "primary.mail.example.com", priority: 1 },
    ]);
    resolveTxt.mockRejectedValue(new Error("ENOTFOUND"));
    const out = await assessDomainMailLiveness("example.com");
    expect(out.mxHosts).toEqual(["primary.mail.example.com", "backup.mail.example.com"]);
  });

  it("honours an RFC 7505 null MX as an explicit refusal of mail", async () => {
    resolveMx.mockResolvedValue([{ exchange: "", priority: 0 }]);
    resolveTxt.mockRejectedValue(new Error("ENOTFOUND"));
    const out = await assessDomainMailLiveness("no-mail.example.com");
    expect(out.nullMx).toBe(true);
    expect(out.acceptsMail).toBe(false);
    expect(out.reason).toContain("null MX");
  });

  it("accepts a legacy A-record fallback when no MX exists", async () => {
    resolveMx.mockRejectedValue(new Error("ENODATA"));
    resolve4.mockResolvedValue(["203.0.113.10"]);
    resolveTxt.mockRejectedValue(new Error("ENOTFOUND"));
    const out = await assessDomainMailLiveness("legacy.example.com");
    expect(out.acceptsMail).toBe(true);
    expect(out.reason).toContain("A record");
  });

  it("reports a domain with neither MX nor address records as unable to receive mail", async () => {
    nothingResolves();
    const out = await assessDomainMailLiveness("nowhere.example.com");
    expect(out.acceptsMail).toBe(false);
    expect(out.reason).toContain("cannot receive mail");
  });

  it("normalises a full URL down to its bare domain", async () => {
    resolveMx.mockResolvedValue([{ exchange: "mx.example.com", priority: 10 }]);
    resolveTxt.mockRejectedValue(new Error("ENOTFOUND"));
    const out = await assessDomainMailLiveness("https://www.example.com/contact?ref=1");
    expect(out.domain).toBe("example.com");
    expect(resolveMx).toHaveBeenCalledWith("example.com");
  });

  it("returns a safe result for an empty domain without touching DNS", async () => {
    const out = await assessDomainMailLiveness("");
    expect(out.acceptsMail).toBe(false);
    expect(resolveMx).not.toHaveBeenCalled();
  });
});
