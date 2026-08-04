import { describe, expect, it, vi, beforeEach } from "vitest";

/**
 * Follow-up send pacing.
 *
 * The real burst risk in this app is the cron, not any user action: bulk "start
 * sequence" only writes Day 1 as sent and schedules Day 3/7, so a flood can
 * only originate from one tick finding hundreds of due steps at once. These
 * tests drive the real handler with the DB, email, and settings layers mocked,
 * and assert the two brakes actually hold.
 */

let dailyCap = 3;
const sendEmail = vi.fn(async () => ({ ok: true as const, id: "msg" }));
const countFollowupEmailsSentToday = vi.fn(async () => 0);
const updateSequenceStep = vi.fn(async () => {});
const notifyOwner = vi.fn(async () => {});

vi.mock("./_core/sdk", () => ({
  sdk: { authenticateRequest: vi.fn(async () => ({ isCron: true })) },
}));
vi.mock("./_core/notification", () => ({ notifyOwner: (...a: unknown[]) => notifyOwner(...(a as [])) }));
vi.mock("./emailSender", () => ({
  isEmailConfigured: () => true,
  sendEmail: (...a: unknown[]) => sendEmail(...(a as [])),
}));
vi.mock("./outreachSettings", async importOriginal => ({
  ...(await importOriginal<typeof import("./outreachSettings")>()),
  getFollowupDailyCap: vi.fn(async () => dailyCap),
}));
vi.mock("./templateEngine", async importOriginal => ({
  ...(await importOriginal<typeof import("./templateEngine")>()),
  // Force the AI-copy path so template lookups need no DB.
  getTemplateForUser: vi.fn(async () => ({ isCustomized: false, subject: "", body: "" })),
}));

/** Due steps for the tick under test; overwritten per case. */
let dueSteps: Array<Record<string, unknown>> = [];

vi.mock("./db", async importOriginal => ({
  ...(await importOriginal<typeof import("./db")>()),
  listDueSequenceSteps: vi.fn(async () => dueSteps),
  countFollowupEmailsSentToday: (...a: unknown[]) => countFollowupEmailsSentToday(...(a as [])),
  updateSequenceStep: (...a: unknown[]) => updateSequenceStep(...(a as [])),
  getLead: vi.fn(async (leadId: number) => ({
    id: leadId,
    companyName: `Company ${leadId}`,
    email: `lead${leadId}@example.com`,
    productId: 1,
  })),
  getProduct: vi.fn(async () => null),
  logActivity: vi.fn(async () => {}),
}));

import { handleScheduledFollowups } from "./scheduledFollowups";

function makeStep(id: number, userId = 1) {
  return { id, userId, leadId: id, dayLabel: "Day 3", subject: "Sub", body: "Body copy", channel: "email" };
}

function makeRes() {
  const captured: { status: number; body: any } = { status: 200, body: undefined };
  const res = {
    status(code: number) { captured.status = code; return res; },
    json(body: unknown) { captured.body = body; return res; },
  };
  return { res: res as never, captured };
}

const req = { headers: {} } as never;

describe("follow-up cron daily send cap", () => {
  beforeEach(() => {
    sendEmail.mockClear();
    updateSequenceStep.mockClear();
    notifyOwner.mockClear();
    countFollowupEmailsSentToday.mockReset();
    countFollowupEmailsSentToday.mockResolvedValue(0);
    dailyCap = 3;
  });

  it("sends only up to the cap and leaves the rest pending", async () => {
    dueSteps = [1, 2, 3, 4, 5].map(i => makeStep(i));
    const { res, captured } = makeRes();
    await handleScheduledFollowups(req, res);

    expect(sendEmail).toHaveBeenCalledTimes(3);
    // The deferred steps must NOT be marked sent, or they would be lost.
    expect(updateSequenceStep).toHaveBeenCalledTimes(3);
    expect(captured.body).toMatchObject({ ok: true, emailsSent: 3, deferredByCap: 2, dailyCap: 3 });
  });

  it("counts sends already made earlier the same day", async () => {
    // Two already sent, cap 3 → only one more may go out this tick.
    countFollowupEmailsSentToday.mockResolvedValue(2);
    dueSteps = [1, 2, 3].map(i => makeStep(i));
    const { res, captured } = makeRes();
    await handleScheduledFollowups(req, res);

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(captured.body).toMatchObject({ emailsSent: 1, deferredByCap: 2 });
  });

  it("applies the cap per user, not globally", async () => {
    // One busy account must not consume another account's allowance.
    dueSteps = [
      makeStep(1, 1), makeStep(2, 1), makeStep(3, 1), makeStep(4, 1),
      makeStep(5, 2), makeStep(6, 2),
    ];
    const { res, captured } = makeRes();
    await handleScheduledFollowups(req, res);

    // user 1 capped at 3, user 2 sends both → 5 total, 1 deferred.
    expect(sendEmail).toHaveBeenCalledTimes(5);
    expect(captured.body).toMatchObject({ emailsSent: 5, deferredByCap: 1 });
  });

  it("queries the day count once per user rather than per step", async () => {
    dueSteps = [makeStep(1, 1), makeStep(2, 1), makeStep(3, 1)];
    const { res } = makeRes();
    await handleScheduledFollowups(req, res);
    expect(countFollowupEmailsSentToday).toHaveBeenCalledTimes(1);
  });

  it("treats a cap of 0 as unlimited", async () => {
    dailyCap = 0;
    dueSteps = [1, 2, 3, 4, 5, 6].map(i => makeStep(i));
    const { res, captured } = makeRes();
    await handleScheduledFollowups(req, res);
    expect(sendEmail).toHaveBeenCalledTimes(6);
    expect(captured.body).toMatchObject({ deferredByCap: 0 });
  });

  it("notifies the owner when follow-ups were held back", async () => {
    dueSteps = [1, 2, 3, 4].map(i => makeStep(i));
    const { res } = makeRes();
    await handleScheduledFollowups(req, res);
    // Silent throttling would look like a broken product; the owner is told.
    const titles = notifyOwner.mock.calls.map(c => (c[0] as { title: string }).title).join(" | ");
    expect(titles).toContain("daily send cap");
  });

  it("marks every outreach send as outreach so it carries an opt-out", async () => {
    dueSteps = [makeStep(1)];
    const { res } = makeRes();
    await handleScheduledFollowups(req, res);
    expect(sendEmail.mock.calls[0][0]).toMatchObject({ outreach: true });
  });

  it("does not consume quota for leads with no email address", async () => {
    const dbMod = await import("./db");
    vi.mocked(dbMod.getLead).mockResolvedValueOnce({ id: 1, companyName: "NoMail", email: null, productId: 1 } as never);
    dueSteps = [1, 2, 3, 4].map(i => makeStep(i));
    const { res, captured } = makeRes();
    await handleScheduledFollowups(req, res);

    // Step 1 sends nothing but is still processed; the remaining 3 fit the cap.
    expect(sendEmail).toHaveBeenCalledTimes(3);
    expect(captured.body).toMatchObject({ processed: 4, emailsSent: 3, deferredByCap: 0 });
  });

  it("rejects callers that are not the cron", async () => {
    const sdkMod = await import("./_core/sdk");
    vi.mocked(sdkMod.sdk.authenticateRequest).mockResolvedValueOnce({ isCron: false } as never);
    dueSteps = [makeStep(1)];
    const { res, captured } = makeRes();
    await handleScheduledFollowups(req, res);
    expect(captured.status).toBe(403);
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("pacing configuration", () => {
  it("does not sleep between sends under vitest", async () => {
    // Jitter is real in production but disabled in tests; without this guard the
    // suite would take minutes and nobody would run it.
    dailyCap = 0;
    dueSteps = [1, 2, 3, 4, 5, 6, 7, 8].map(i => makeStep(i));
    const startedAt = Date.now();
    const { res } = makeRes();
    await handleScheduledFollowups(req, res);
    expect(Date.now() - startedAt).toBeLessThan(2_000);
  });
});
