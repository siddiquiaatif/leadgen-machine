import { describe, it, expect, vi, beforeEach } from "vitest";
import * as XLSX from "xlsx";
import {
  parseCompanyFile,
  companyKey,
  isPlausibleCompanyName,
  splitCsvLine,
  csvToMatrix,
} from "./companyFileParser";

/* ------------------------------------------------------------------ *
 * Feature 28 — bulk company-name import
 * ------------------------------------------------------------------ */

describe("companyFileParser — CSV parsing", () => {
  it("parses a single-column CSV with a header row", () => {
    const csv = "Company Name\nAcme Industries\nBharat Steel Pvt Ltd\nZenith Logistics";
    const r = parseCompanyFile(csv, "companies.csv");
    expect(r.companyColumn).toBe("Company Name");
    expect(r.rows.map(x => x.companyName)).toEqual([
      "Acme Industries", "Bharat Steel Pvt Ltd", "Zenith Logistics",
    ]);
    expect(r.skipped).toBe(0);
  });

  it("parses a headerless single-column CSV", () => {
    const csv = "Acme Industries\nBharat Steel\nZenith Logistics";
    const r = parseCompanyFile(csv, "list.csv");
    expect(r.rows).toHaveLength(3);
    expect(r.companyColumn).toBe("Column 1");
    expect(r.rows[0].companyName).toBe("Acme Industries");
  });

  it("auto-detects the company column among many columns", () => {
    const csv = [
      "Sr No,Website,Company,City",
      "1,acme.com,Acme Industries,Pune",
      "2,bharat.in,Bharat Steel,Nashik",
    ].join("\n");
    const r = parseCompanyFile(csv, "multi.csv");
    expect(r.companyColumn).toBe("Company");
    expect(r.rows[0]).toMatchObject({
      companyName: "Acme Industries",
      website: "acme.com",
      location: "Pune",
    });
  });

  it("picks the most name-like column when there is no header", () => {
    const csv = ["1,Acme Industries,10", "2,Bharat Steel,20", "3,Zenith Logistics,30"].join("\n");
    const r = parseCompanyFile(csv, "noheader.csv");
    expect(r.rows.map(x => x.companyName)).toEqual(["Acme Industries", "Bharat Steel", "Zenith Logistics"]);
  });

  it("skips messy and junk rows without failing", () => {
    const csv = [
      "Company Name,City",
      "Acme Industries,Pune",
      ",",
      "N/A,Mumbai",
      "-,Delhi",
      "12345,Chennai",
      "  Zenith Logistics  ,Nashik",
    ].join("\n");
    const r = parseCompanyFile(csv, "messy.csv");
    expect(r.rows.map(x => x.companyName)).toEqual(["Acme Industries", "Zenith Logistics"]);
    expect(r.skipped).toBe(4);
  });

  it("handles quoted fields containing commas", () => {
    const csv = 'Company Name,City\n"Acme Industries, Inc.",Pune\n"Bharat Steel & Co, Ltd",Nashik';
    const r = parseCompanyFile(csv, "quoted.csv");
    expect(r.rows[0].companyName).toBe("Acme Industries, Inc.");
    expect(r.rows[1].companyName).toBe("Bharat Steel & Co, Ltd");
  });

  it("supports semicolon and tab delimited files", () => {
    const semi = parseCompanyFile("Company Name;City\nAcme Industries;Pune", "semi.csv");
    expect(semi.rows[0].companyName).toBe("Acme Industries");
    const tab = parseCompanyFile("Company Name\tCity\nBharat Steel\tNashik", "tabs.csv");
    expect(tab.rows[0].companyName).toBe("Bharat Steel");
  });

  it("collapses duplicates inside the same file", () => {
    const csv = [
      "Company Name",
      "Acme Industries",
      "ACME INDUSTRIES",
      "Acme Industries Pvt Ltd",
      "Zenith Logistics",
    ].join("\n");
    const r = parseCompanyFile(csv, "dupes.csv");
    expect(r.rows.map(x => x.companyName)).toEqual(["Acme Industries", "Zenith Logistics"]);
    expect(r.duplicatesInFile).toBe(2);
  });

  it("respects the maxRows cap", () => {
    const csv = ["Company Name", ...Array.from({ length: 50 }, (_, i) => `Company Number ${i}`)].join("\n");
    const r = parseCompanyFile(csv, "big.csv", { maxRows: 10 });
    expect(r.rows).toHaveLength(10);
  });

  it("returns an empty result for an empty file", () => {
    const r = parseCompanyFile("", "empty.csv");
    expect(r.rows).toHaveLength(0);
    expect(r.totalRowsSeen).toBe(0);
  });

  it("strips a UTF-8 BOM from the header", () => {
    const r = parseCompanyFile("\uFEFFCompany Name\nAcme Industries", "bom.csv");
    expect(r.companyColumn).toBe("Company Name");
    expect(r.rows[0].companyName).toBe("Acme Industries");
  });
});

describe("companyFileParser — XLSX parsing", () => {
  const buildXlsx = (rows: (string | number)[][]) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Sheet1");
    return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  };

  it("parses an .xlsx workbook with headers", () => {
    const buf = buildXlsx([
      ["Company Name", "City", "Email"],
      ["Acme Industries", "Pune", "hi@acme.com"],
      ["Bharat Steel", "Nashik", ""],
    ]);
    const r = parseCompanyFile(buf, "companies.xlsx");
    expect(r.companyColumn).toBe("Company Name");
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ companyName: "Acme Industries", location: "Pune", email: "hi@acme.com" });
    expect(r.rows[1].email).toBeUndefined();
  });

  it("parses a headerless .xlsx workbook and skips numeric junk", () => {
    const buf = buildXlsx([
      ["Acme Industries"],
      ["Bharat Steel"],
      [12345],
      ["Zenith Logistics"],
    ]);
    const r = parseCompanyFile(buf, "raw.xlsx");
    expect(r.rows.map(x => x.companyName)).toEqual(["Acme Industries", "Bharat Steel", "Zenith Logistics"]);
    expect(r.skipped).toBe(1);
  });

  it("accepts base64-encoded spreadsheet payloads", () => {
    const buf = buildXlsx([["Company Name"], ["Acme Industries"]]);
    const r = parseCompanyFile(buf.toString("base64"), "b64.xlsx");
    expect(r.rows[0].companyName).toBe("Acme Industries");
  });
});

describe("companyKey — dedupe normalisation", () => {
  it("treats legal-suffix and case variants as the same company", () => {
    expect(companyKey("Acme Industries Pvt Ltd")).toBe(companyKey("ACME INDUSTRIES"));
    expect(companyKey("Bharat Steel & Co.")).toBe(companyKey("bharat steel"));
    expect(companyKey("Zenith  Logistics")).toBe(companyKey("Zenith Logistics"));
  });

  it("keeps genuinely different companies distinct", () => {
    expect(companyKey("Acme Industries")).not.toBe(companyKey("Acme Analytics"));
  });
});

describe("isPlausibleCompanyName", () => {
  it("accepts real names and rejects junk", () => {
    expect(isPlausibleCompanyName("Acme Industries")).toBe(true);
    expect(isPlausibleCompanyName("TCS")).toBe(true);
    for (const junk of ["", " ", "-", "N/A", "none", "12345", "1.2", "#", "x"]) {
      expect(isPlausibleCompanyName(junk)).toBe(false);
    }
  });
});

describe("CSV primitives", () => {
  it("splitCsvLine handles escaped quotes", () => {
    expect(splitCsvLine('a,"b,c","d""e"')).toEqual(["a", "b,c", 'd"e']);
  });

  it("csvToMatrix drops blank lines", () => {
    expect(csvToMatrix("a,b\n\n c,d \n")).toEqual([["a", "b"], ["c", "d"]]);
  });
});

/* ------------------------------------------------------------------ *
 * Background auto-research queue
 * ------------------------------------------------------------------ */

const mockDb = vi.hoisted(() => ({
  getImportJob: vi.fn(),
  updateImportJob: vi.fn(),
  listImportJobPendingLeads: vi.fn(),
  getImportJobProgress: vi.fn(),
  listActiveImportJobs: vi.fn(),
  logActivity: vi.fn(),
}));
const mockResearch = vi.hoisted(() => ({
  runResearchAndScore: vi.fn(),
  runFullEnrichAndExtract: vi.fn(),
}));

vi.mock("./db", () => mockDb);
vi.mock("./leadgenRouter", () => mockResearch);
vi.mock("./_core/notification", () => ({ notifyOwner: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./_core/sdk", () => ({ sdk: { authenticateRequest: vi.fn() } }));

describe("importQueue — batched auto-research", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResearch.runResearchAndScore.mockResolvedValue({ ok: true });
  });

  it("calls runFullEnrichAndExtract after research for each lead (two-step pipeline)", async () => {
    const { drainImportJob } = await import("./importQueue");
    mockResearch.runFullEnrichAndExtract.mockResolvedValue(undefined);
    mockDb.getImportJob.mockResolvedValue(job({ status: "queued" }));
    mockDb.listImportJobPendingLeads.mockResolvedValue([{ id: 50 }, { id: 51 }]);
    mockDb.getImportJobProgress.mockResolvedValue({ total: 2, pending: 0, researching: 0, done: 2, failed: 0 });

    const r = await drainImportJob(7, 1);

    // Research must run for every lead.
    expect(mockResearch.runResearchAndScore).toHaveBeenCalledTimes(2);
    // The full two-step pipeline must run after research for every lead.
    expect(mockResearch.runFullEnrichAndExtract).toHaveBeenCalledTimes(2);
    expect(mockResearch.runFullEnrichAndExtract).toHaveBeenCalledWith(1, 50);
    expect(mockResearch.runFullEnrichAndExtract).toHaveBeenCalledWith(1, 51);
    expect(r.researched).toBe(2);
  });

  it("continues to next lead when runFullEnrichAndExtract fails (research still counts)", async () => {
    const { drainImportJob } = await import("./importQueue");
    mockResearch.runFullEnrichAndExtract.mockRejectedValue(new Error("enrichment failed"));
    mockDb.getImportJob.mockResolvedValue(job({ status: "queued" }));
    mockDb.listImportJobPendingLeads.mockResolvedValue([{ id: 60 }, { id: 61 }]);
    mockDb.getImportJobProgress.mockResolvedValue({ total: 2, pending: 0, researching: 0, done: 2, failed: 0 });

    const r = await drainImportJob(7, 1);

    // Research succeeded for both — enrichment failure must not count as a research failure.
    expect(r.researched).toBe(2);
    expect(r.failed).toBe(0);
  });

  const job = (over: Record<string, unknown> = {}) => ({
    id: 7, userId: 1, productId: 2, filename: "companies.csv",
    status: "queued", autoResearch: 1, totalRows: 10, ...over,
  });

  it("researches at most BATCH_SIZE leads per drain and reports remaining work", async () => {
    const { drainImportJob, BATCH_SIZE } = await import("./importQueue");
    mockDb.getImportJob.mockResolvedValue(job());
    mockDb.listImportJobPendingLeads.mockResolvedValue(
      Array.from({ length: BATCH_SIZE }, (_, i) => ({ id: 100 + i }))
    );
    mockDb.getImportJobProgress.mockResolvedValue({ total: 10, pending: 7, researching: 0, done: 3, failed: 0 });

    const r = await drainImportJob(7, 1);

    // Only one batch of leads was researched, not the whole backlog.
    expect(mockResearch.runResearchAndScore).toHaveBeenCalledTimes(BATCH_SIZE);
    expect(mockDb.listImportJobPendingLeads).toHaveBeenCalledWith(7, BATCH_SIZE);
    expect(r.researched).toBe(BATCH_SIZE);
    expect(r.remaining).toBe(7);
    expect(r.status).toBe("researching");
  });

  it("flips the job to researching on the first batch", async () => {
    const { drainImportJob } = await import("./importQueue");
    mockDb.getImportJob.mockResolvedValue(job({ status: "queued" }));
    mockDb.listImportJobPendingLeads.mockResolvedValue([{ id: 1 }]);
    mockDb.getImportJobProgress.mockResolvedValue({ total: 5, pending: 4, researching: 0, done: 1, failed: 0 });

    await drainImportJob(7, 1);
    expect(mockDb.updateImportJob).toHaveBeenCalledWith(7, { status: "researching" });
  });

  it("marks the job done and logs activity once the backlog is empty", async () => {
    const { drainImportJob } = await import("./importQueue");
    mockDb.getImportJob.mockResolvedValue(job({ status: "researching" }));
    mockDb.listImportJobPendingLeads.mockResolvedValue([{ id: 1 }]);
    mockDb.getImportJobProgress.mockResolvedValue({ total: 4, pending: 0, researching: 0, done: 4, failed: 0 });

    const r = await drainImportJob(7, 1);
    expect(r.status).toBe("done");
    const final = mockDb.updateImportJob.mock.calls.at(-1)?.[1] as Record<string, unknown>;
    expect(final.status).toBe("done");
    expect(final.researchedCount).toBe(4);
    expect(final.finishedAt).toBeInstanceOf(Date);
    expect(mockDb.logActivity).toHaveBeenCalled();
  });

  it("keeps going when one lead's research throws", async () => {
    const { drainImportJob } = await import("./importQueue");
    mockDb.getImportJob.mockResolvedValue(job({ status: "researching" }));
    mockDb.listImportJobPendingLeads.mockResolvedValue([{ id: 1 }, { id: 2 }, { id: 3 }]);
    mockDb.getImportJobProgress.mockResolvedValue({ total: 3, pending: 0, researching: 0, done: 2, failed: 1 });
    mockResearch.runResearchAndScore
      .mockResolvedValueOnce({ ok: true })
      .mockRejectedValueOnce(new Error("LLM timeout"))
      .mockResolvedValueOnce({ ok: true });

    const r = await drainImportJob(7, 1);
    expect(mockResearch.runResearchAndScore).toHaveBeenCalledTimes(3);
    expect(r.researched).toBe(2);
    expect(r.failed).toBe(1);
  });

  it("does nothing for a finished job or one with auto-research disabled", async () => {
    const { drainImportJob } = await import("./importQueue");

    mockDb.getImportJob.mockResolvedValue(job({ status: "done" }));
    mockDb.getImportJobProgress.mockResolvedValue({ total: 3, pending: 0, researching: 0, done: 3, failed: 0 });
    const finishedRun = await drainImportJob(7, 1);
    expect(finishedRun.skipped).toBe("not-queued");

    mockDb.getImportJob.mockResolvedValue(job({ status: "queued", autoResearch: 0 }));
    mockDb.getImportJobProgress.mockResolvedValue({ total: 3, pending: 3, researching: 0, done: 0, failed: 0 });
    const pausedRun = await drainImportJob(7, 1);
    expect(pausedRun.skipped).toBe("not-queued");

    expect(mockResearch.runResearchAndScore).not.toHaveBeenCalled();
  });

  it("serialises concurrent drains of the same job", async () => {
    const { drainImportJob } = await import("./importQueue");
    mockDb.getImportJob.mockResolvedValue(job({ status: "researching" }));
    mockDb.listImportJobPendingLeads.mockResolvedValue([{ id: 1 }]);
    mockDb.getImportJobProgress.mockResolvedValue({ total: 5, pending: 4, researching: 0, done: 1, failed: 0 });

    const [a, b] = await Promise.all([drainImportJob(7, 1), drainImportJob(7, 1)]);
    const skipped = [a, b].filter(r => r.skipped === "busy");
    expect(skipped).toHaveLength(1);
    expect(mockResearch.runResearchAndScore).toHaveBeenCalledTimes(1);
  });

  it("throws for a job the user does not own", async () => {
    const { drainImportJob } = await import("./importQueue");
    mockDb.getImportJob.mockResolvedValue(undefined);
    await expect(drainImportJob(7, 999)).rejects.toThrow(/not found/i);
  });

  it("stops early when the drain time budget is exceeded, leaving the rest pending", async () => {
    const { drainImportJob, DRAIN_BUDGET_MS } = await import("./importQueue");
    mockDb.getImportJob.mockResolvedValue(job({ status: "researching" }));
    mockDb.listImportJobPendingLeads.mockResolvedValue([{ id: 1 }, { id: 2 }, { id: 3 }]);
    mockDb.getImportJobProgress.mockResolvedValue({ total: 3, pending: 2, researching: 0, done: 1, failed: 0 });

    // The clock is frozen for the start marker and the first loop check, then
    // jumps past the budget — so lead 1 is researched and leads 2 and 3 are
    // left pending rather than risking the platform's request timeout.
    const t0 = Date.now();
    const nowSpy = vi.spyOn(Date, "now");
    let calls = 0;
    nowSpy.mockImplementation(() => (calls++ < 2 ? t0 : t0 + DRAIN_BUDGET_MS + 1));

    const r = await drainImportJob(7, 1);
    nowSpy.mockRestore();

    expect(mockResearch.runResearchAndScore).toHaveBeenCalledTimes(1);
    expect(r.researched).toBe(1);
    expect(r.remaining).toBe(2);
    expect(r.status).toBe("researching");
  });
});

describe("importQueue — cron callback auth", () => {
  beforeEach(() => vi.clearAllMocks());

  const mkRes = () => {
    const res = {
      statusCode: 200,
      body: undefined as unknown,
      status(code: number) { this.statusCode = code; return this; },
      json(payload: unknown) { this.body = payload; return this; },
    };
    return res;
  };

  it("rejects non-cron callers", async () => {
    const { handleScheduledImportResearch } = await import("./importQueue");
    const { sdk } = await import("./_core/sdk");
    (sdk.authenticateRequest as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ isCron: false });
    const res = mkRes();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await handleScheduledImportResearch({ originalUrl: "/api/scheduled/importResearch" } as any, res as any);
    expect(res.statusCode).toBe(403);
  });

  it("drains every active job for cron callers", async () => {
    const { handleScheduledImportResearch } = await import("./importQueue");
    const { sdk } = await import("./_core/sdk");
    (sdk.authenticateRequest as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ isCron: true, taskUid: "t1" });
    mockDb.listActiveImportJobs.mockResolvedValue([{ id: 7, userId: 1 }]);
    mockDb.getImportJob.mockResolvedValue({
      id: 7, userId: 1, filename: "a.csv", status: "researching", autoResearch: 1,
    });
    mockDb.listImportJobPendingLeads.mockResolvedValue([{ id: 1 }]);
    mockDb.getImportJobProgress.mockResolvedValue({ total: 2, pending: 1, researching: 0, done: 1, failed: 0 });
    mockResearch.runResearchAndScore.mockResolvedValue({ ok: true });

    const res = mkRes();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await handleScheduledImportResearch({ originalUrl: "/api/scheduled/importResearch" } as any, res as any);
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ ok: true, jobs: 1, researched: 1 });
  });
});
