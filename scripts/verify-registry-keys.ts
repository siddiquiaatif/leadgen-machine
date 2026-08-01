/**
 * Live credential check for the two government registry keys.
 * Run: pnpm tsx scripts/verify-registry-keys.ts
 *
 * This hits the cheapest real endpoint on each service so we learn immediately
 * whether the supplied key is accepted, rather than discovering it later inside
 * a user-facing lookup.
 */
import "dotenv/config";

async function checkDataGovIn() {
  const key = (process.env.DATA_GOV_IN_API_KEY || "").trim();
  if (!key) return { ok: false, detail: "DATA_GOV_IN_API_KEY not set" };
  // Delhi Company Master Data, exact-name filter, 1 row.
  const url =
    `https://api.data.gov.in/resource/bffbc5a2-0c7b-4c7a-be82-6da25438dd07` +
    `?api-key=${encodeURIComponent(key)}&format=json&limit=1` +
    `&filters[company_name]=${encodeURIComponent("AKG EXIM LIMITED")}`;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(45_000) });
    const text = await r.text();
    if (!r.ok) return { ok: false, detail: `HTTP ${r.status}: ${text.slice(0, 200)}` };
    const body = JSON.parse(text) as {
      status?: string;
      message?: string;
      records?: Array<Record<string, unknown>>;
      total?: number;
    };
    if (body.status && body.status !== "ok") {
      return { ok: false, detail: `status=${body.status} ${body.message || ""}` };
    }
    const rec = body.records?.[0];
    if (!rec) return { ok: false, detail: "key accepted but no records returned" };
    return {
      ok: true,
      detail: `${rec.company_name} | CIN ${rec.corporate_identification_number} | ${rec.company_status} | email ${rec.email_addr || "(none)"}`,
    };
  } catch (e) {
    return { ok: false, detail: `request failed: ${(e as Error).message}` };
  }
}

async function checkCompaniesHouse() {
  const key = (process.env.COMPANIES_HOUSE_API_KEY || "").trim();
  if (!key) return { ok: false, detail: "COMPANIES_HOUSE_API_KEY not set" };
  // Company 00000006 is a long-standing real record; cheap single GET.
  const auth = Buffer.from(`${key}:`).toString("base64");
  try {
    const r = await fetch("https://api.company-information.service.gov.uk/company/00000006", {
      headers: { Authorization: `Basic ${auth}`, accept: "application/json" },
      signal: AbortSignal.timeout(30_000),
    });
    const text = await r.text();
    if (r.status === 401) return { ok: false, detail: "401 Unauthorized — key rejected" };
    if (r.status === 403) return { ok: false, detail: "403 Forbidden — key not authorised for the REST API (is it a Streaming key?)" };
    if (!r.ok) return { ok: false, detail: `HTTP ${r.status}: ${text.slice(0, 200)}` };
    const body = JSON.parse(text) as { company_name?: string; company_number?: string; company_status?: string };
    if (!body.company_number) return { ok: false, detail: "key accepted but payload unexpected" };
    return {
      ok: true,
      detail: `${body.company_name} | ${body.company_number} | ${body.company_status}`,
    };
  } catch (e) {
    return { ok: false, detail: `request failed: ${(e as Error).message}` };
  }
}

async function main() {
  const [india, uk] = await Promise.all([checkDataGovIn(), checkCompaniesHouse()]);
  console.log(`data.gov.in (India MCA): ${india.ok ? "OK" : "FAILED"} — ${india.detail}`);
  console.log(`Companies House (UK):    ${uk.ok ? "OK" : "FAILED"} — ${uk.detail}`);
  if (!india.ok || !uk.ok) process.exitCode = 1;
}

main();
