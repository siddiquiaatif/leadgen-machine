/**
 * Excel export for the Leads table.
 *
 * Produces a real .xlsx workbook (not a CSV with an xls extension) with two
 * sheets:
 *   "Leads"      — one row per lead, flat columns including the two management
 *                  members, two verified phones and two emails shown in the
 *                  expandable table row.
 *   "Verified"   — one row per verified contact point, for filtering/pivoting.
 *
 * Email columns always carry the confidence wording, so a "domain only" result
 * is never presented as a confirmed mailbox.
 */
import * as XLSX from "xlsx";
import {
  CONFIDENCE_WORDING,
  ROLE_LABELS,
  emailCell,
  personCell,
  phoneCell,
  verifiedSummary,
} from "@shared/verifiedSummary";

/** Only the lead fields the export touches, so this works with any row shape. */
export interface ExportableLead {
  companyName: string;
  contactName?: string | null;
  jobTitle?: string | null;
  email?: string | null;
  phone?: string | null;
  website?: string | null;
  linkedinUrl?: string | null;
  industry?: string | null;
  companySize?: string | null;
  location?: string | null;
  sourceDetail?: string | null;
  source: string;
  scoreLabel?: string | null;
  scoreValue?: number | null;
  scoreReasoning?: string | null;
  stage: string;
  companyBackground?: string | null;
  painPoints?: string | null;
  icpRelevance?: string | null;
  verifiedExtract?: string | null;
  verifiedExtractStatus?: string | null;
}

const LEAD_HEADERS = [
  "Company",
  "Legal name",
  "Contact",
  "Job title",
  "Primary email",
  "Primary phone",
  "Website",
  "LinkedIn",
  "Industry",
  "Company size",
  "Location",
  "Google rating",
  "Source",
  "Source detail",
  "Score",
  "Score value",
  "Score reasoning",
  "Stage",
  "Verified status",
  "Management 1",
  "Management 2",
  "Verified phone 1",
  "Verified phone 2",
  "Email 1",
  "Email 2",
  "Verified totals (people/phones/emails)",
  "Company background",
  "Pain points",
  "ICP relevance",
] as const;

const VERIFIED_HEADERS = [
  "Company",
  "Type",
  "Value",
  "Detail",
  "Proven",
  "Source",
] as const;

/** Pull the Google rating out of a Places sourceDetail string. */
function ratingOf(sourceDetail: string | null | undefined): number | "" {
  if (!sourceDetail) return "";
  const m = sourceDetail.match(/rating\s+(\d+(?:\.\d+)?)/i);
  return m ? parseFloat(m[1]) : "";
}

function text(v: unknown): string {
  return v == null ? "" : String(v);
}

/** Build the two sheets as arrays of arrays. Exported for unit testing. */
export function buildLeadsWorkbookRows(leads: ExportableLead[]): {
  leadRows: (string | number)[][];
  verifiedRows: (string | number)[][];
} {
  const leadRows: (string | number)[][] = [[...LEAD_HEADERS]];
  const verifiedRows: (string | number)[][] = [[...VERIFIED_HEADERS]];

  for (const l of leads) {
    const s = verifiedSummary({ verifiedExtract: l.verifiedExtract, website: l.website });
    leadRows.push([
      text(l.companyName),
      text(s.legalName),
      text(l.contactName),
      text(l.jobTitle),
      text(l.email),
      text(l.phone),
      text(s.website || l.website),
      text(l.linkedinUrl),
      text(l.industry),
      text(l.companySize),
      text(l.location),
      ratingOf(l.sourceDetail),
      text(l.source),
      text(l.sourceDetail),
      text(l.scoreLabel),
      l.scoreValue ?? "",
      text(l.scoreReasoning),
      text(l.stage),
      text(l.verifiedExtractStatus ?? "none"),
      personCell(s.people[0]),
      personCell(s.people[1]),
      phoneCell(s.phones[0]),
      phoneCell(s.phones[1]),
      emailCell(s.emails[0]),
      emailCell(s.emails[1]),
      s.hasExtract ? `${s.totals.people}/${s.totals.phones}/${s.totals.emails}` : "",
      text(l.companyBackground),
      text(l.painPoints),
      text(l.icpRelevance),
    ]);

    for (const p of s.people) {
      verifiedRows.push([
        text(l.companyName),
        "Management",
        p.name,
        [p.title, ROLE_LABELS[p.role], p.since ? `since ${p.since}` : ""].filter(Boolean).join(" — "),
        p.linkedinUrl,
        p.source,
      ]);
    }
    for (const p of s.phones) {
      verifiedRows.push([
        text(l.companyName),
        "Phone",
        p.value,
        p.kind === "unknown" ? "Line type unknown" : p.kind,
        "Verified — line reachable",
        p.source,
      ]);
    }
    for (const e of s.emails) {
      verifiedRows.push([
        text(l.companyName),
        "Email",
        e.value,
        [e.isRoleAddress ? "Role address" : "Personal", e.onCompanyDomain ? "company domain" : "other domain", e.suppressed ? "SUPPRESSED" : ""]
          .filter(Boolean)
          .join(" — "),
        e.proven || CONFIDENCE_WORDING[e.confidence],
        e.source,
      ]);
    }
    if (s.website) {
      verifiedRows.push([text(l.companyName), "Website", s.website, "", "", ""]);
    }
  }

  return { leadRows, verifiedRows };
}

/** Column widths keep the sheet readable without manual resizing. */
const LEAD_WIDTHS = LEAD_HEADERS.map(h => {
  if (h === "Company background" || h === "Pain points" || h === "ICP relevance" || h === "Score reasoning") return { wch: 50 };
  if (h.startsWith("Management") || h.startsWith("Email") || h === "Source detail") return { wch: 38 };
  if (h.startsWith("Verified phone") || h === "Website" || h === "LinkedIn" || h === "Primary email") return { wch: 26 };
  return { wch: 18 };
});

/**
 * Generate and download an .xlsx workbook in the browser.
 * Returns the number of lead rows written.
 */
export function exportLeadsToExcel(leads: ExportableLead[], filenameBase: string): number {
  const { leadRows, verifiedRows } = buildLeadsWorkbookRows(leads);

  const wb = XLSX.utils.book_new();
  const leadSheet = XLSX.utils.aoa_to_sheet(leadRows);
  leadSheet["!cols"] = LEAD_WIDTHS;
  leadSheet["!freeze"] = { xSplit: "1", ySplit: "1" };
  XLSX.utils.book_append_sheet(wb, leadSheet, "Leads");

  const verifiedSheet = XLSX.utils.aoa_to_sheet(verifiedRows);
  verifiedSheet["!cols"] = [{ wch: 30 }, { wch: 14 }, { wch: 34 }, { wch: 40 }, { wch: 40 }, { wch: 30 }];
  XLSX.utils.book_append_sheet(wb, verifiedSheet, "Verified");

  XLSX.writeFile(wb, `${filenameBase}-${new Date().toISOString().slice(0, 10)}.xlsx`);
  return leadRows.length - 1;
}
