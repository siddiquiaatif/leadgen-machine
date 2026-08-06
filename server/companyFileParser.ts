import * as XLSX from "xlsx";

/* ------------------------------------------------------------------ *
 * Parses an uploaded company list (.csv / .xlsx / .xls) into clean
 * company names. Handles: header row or no header row, single column or
 * many columns (auto-detects the company column), messy rows, quoted
 * CSV fields, and duplicates inside the file itself.
 * ------------------------------------------------------------------ */

export interface ParsedCompanyRow {
  companyName: string;
  /** Extra columns we recognise and can pre-fill, all optional. */
  website?: string;
  location?: string;
  industry?: string;
  contactName?: string;
  email?: string;
  phone?: string;
  companySize?: string;
  notes?: string;
}

export interface ParseResult {
  rows: ParsedCompanyRow[];
  /** Column header (or detected label) used as the company column. */
  companyColumn: string;
  totalRowsSeen: number;
  skipped: number;
  duplicatesInFile: number;
  /**
   * Map of detected secondary columns: field key → original CSV header name.
   * Returned so the UI can show a "column mapping" preview.
   */
  columnMapping: Partial<Record<string, string>>;
}

const COMPANY_HEADER_PATTERNS = [
  /^company\s*name$/i, /^company$/i, /^companies$/i, /^business\s*name$/i,
  /^organisation$/i, /^organization$/i, /^org\s*name$/i, /^firm$/i,
  /^account\s*name$/i, /^account$/i, /^name\s*of\s*company$/i,
  /^supplier(\s*name)?$/i, /^vendor(\s*name)?$/i, /^client(\s*name)?$/i,
  /^customer(\s*name)?$/i, /^lead$/i, /^prospect$/i, /^name$/i,
];

const FIELD_HEADER_PATTERNS: { key: keyof ParsedCompanyRow; patterns: RegExp[] }[] = [
  { key: "website", patterns: [/^website$/i, /^web\s*site$/i, /^url$/i, /^domain$/i, /^site$/i, /^web$/i] },
  { key: "location", patterns: [/^location$/i, /^address$/i, /^region$/i, /^state$/i] },
  { key: "industry", patterns: [/^industry$/i, /^sector$/i, /^category$/i, /^vertical$/i] },
  { key: "contactName", patterns: [/^contact(\s*name)?$/i, /^person$/i, /^owner$/i, /^director$/i] },
  { key: "email", patterns: [/^e-?mail(\s*(id|address))?$/i] },
  { key: "phone", patterns: [/^(phone|mobile|contact\s*no\.?|contact\s*number|telephone|tel)$/i] },
  { key: "companySize", patterns: [
    /^employee[s_\s]*count$/i, /^employees?$/i, /^headcount$/i, /^staff\s*count$/i,
    /^team\s*size$/i, /^company\s*size$/i, /^size$/i, /^no\.?\s*of\s*employees?$/i,
  ] },
  { key: "notes", patterns: [
    /^notes?$/i, /^comments?$/i, /^remarks?$/i, /^description$/i,
    /^lead[_\s]*status$/i, /^status$/i, /^stage$/i, /^priority$/i,
  ] },
];

/** Values that are clearly not a company name. */
const JUNK_VALUES = new Set([
  "", "-", "--", "n/a", "na", "nil", "none", "null", "undefined", "unknown",
  "tbd", "to be decided", "test", "xxx", "xxxx", "company name", "company",
  "sr no", "sr. no", "s.no", "serial", "total", "grand total",
]);

function cleanCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/\s+/g, " ")
    .replace(/^["'\s]+|["'\s]+$/g, "")
    .trim();
}

/** Is this a usable company name? */
export function isPlausibleCompanyName(raw: string): boolean {
  const v = cleanCell(raw);
  if (v.length < 2 || v.length > 200) return false;
  if (JUNK_VALUES.has(v.toLowerCase())) return false;
  // Needs at least two letters — rejects "12", "3.", "#1", bare punctuation.
  const letters = (v.match(/[A-Za-z\u00C0-\u024F]/g) ?? []).length;
  if (letters < 2) return false;
  // Pure serial numbers / dates
  if (/^\d+([.)-]\d*)*$/.test(v)) return false;
  return true;
}

/** Normalised key used for dedupe: case/punctuation/suffix insensitive. */
export function companyKey(raw: string): string {
  return cleanCell(raw)
    .toLowerCase()
    .replace(/[.,]/g, "")
    .replace(/\b(pvt|private|ltd|limited|llp|inc|incorporated|corp|corporation|co|company|and|the|&)\b/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

/** Minimal RFC4180-ish CSV line splitter (handles quotes and embedded commas). */
export function splitCsvLine(line: string, delimiter = ","): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = false;
      } else cur += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out.map(cleanCell);
}

function detectDelimiter(sample: string): string {
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0, "|": 0 };
  for (const line of sample.split(/\r?\n/).slice(0, 5)) {
    for (const d of Object.keys(counts)) counts[d] += (line.split(d).length - 1);
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][1] > 0
    ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0]
    : ",";
}

/** Convert a CSV / TSV text body into a matrix of cells. */
export function csvToMatrix(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const delimiter = detectDelimiter(clean);
  return clean
    .split(/\r?\n/)
    .filter(l => l.trim().length > 0)
    .map(l => splitCsvLine(l, delimiter));
}

/** Convert an XLSX/XLS buffer (first sheet) into a matrix of cells. */
export function workbookToMatrix(buffer: Buffer): string[][] {
  const wb = XLSX.read(buffer, { type: "buffer" });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) return [];
  const sheet = wb.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, blankrows: false, defval: "" });
  return rows.map(r => (Array.isArray(r) ? r.map(cleanCell) : []));
}

interface HeaderPlan {
  hasHeader: boolean;
  companyIndex: number;
  companyColumn: string;
  fieldIndexes: Partial<Record<string, number>>;
  /** city column index if detected separately from location */
  cityIndex?: number;
  cityHeader?: string;
  /** country column index if detected separately from location */
  countryIndex?: number;
  countryHeader?: string;
  /** Original header names for each detected field key */
  headerNames: Partial<Record<string, string>>;
}

function planColumns(matrix: string[][]): HeaderPlan {
  const first = matrix[0] ?? [];
  const headerCompanyIdx = first.findIndex(cell => COMPANY_HEADER_PATTERNS.some(p => p.test(cell)));
  const looksLikeHeader =
    headerCompanyIdx >= 0 ||
    first.some(cell => FIELD_HEADER_PATTERNS.some(f => f.patterns.some(p => p.test(cell))));

  if (looksLikeHeader) {
    const fieldIndexes: Partial<Record<string, number>> = {};
    const headerNames: Partial<Record<string, string>> = {};
    for (const f of FIELD_HEADER_PATTERNS) {
      const idx = first.findIndex(cell => f.patterns.some(p => p.test(cell)));
      if (idx >= 0) {
        fieldIndexes[f.key] = idx;
        headerNames[f.key] = first[idx];
      }
    }
    // Detect separate city and country columns
    const CITY_PATTERNS = [/^city$/i, /^town$/i, /^municipality$/i];
    const COUNTRY_PATTERNS = [/^country$/i, /^country\s*code$/i, /^nation$/i];
    const cityIdx = first.findIndex(cell => CITY_PATTERNS.some(p => p.test(cell)));
    const countryIdx = first.findIndex(cell => COUNTRY_PATTERNS.some(p => p.test(cell)));

    // No explicit company header but other headers exist → use the first
    // column that is not one of the recognised secondary fields.
    let companyIndex = headerCompanyIdx;
    if (companyIndex < 0) {
      const taken = new Set(Object.values(fieldIndexes));
      if (cityIdx >= 0) taken.add(cityIdx);
      if (countryIdx >= 0) taken.add(countryIdx);
      companyIndex = first.findIndex((_, i) => !taken.has(i));
      if (companyIndex < 0) companyIndex = 0;
    }
    return {
      hasHeader: true,
      companyIndex,
      companyColumn: first[companyIndex] || `Column ${companyIndex + 1}`,
      fieldIndexes,
      cityIndex: cityIdx >= 0 ? cityIdx : undefined,
      cityHeader: cityIdx >= 0 ? first[cityIdx] : undefined,
      countryIndex: countryIdx >= 0 ? countryIdx : undefined,
      countryHeader: countryIdx >= 0 ? first[countryIdx] : undefined,
      headerNames,
    };
  }

  // No header row: pick the column with the most plausible company names.
  const width = Math.max(...matrix.map(r => r.length), 1);
  let best = 0;
  let bestScore = -1;
  for (let c = 0; c < width; c++) {
    const score = matrix.reduce((n, r) => n + (isPlausibleCompanyName(r[c] ?? "") ? 1 : 0), 0);
    if (score > bestScore) { bestScore = score; best = c; }
  }
  return { hasHeader: false, companyIndex: best, companyColumn: `Column ${best + 1}`, fieldIndexes: {}, headerNames: {} };
}

/**
 * Parse a company list from raw bytes. `filename` decides CSV vs spreadsheet;
 * anything that is not .xlsx/.xls is treated as delimited text.
 */
export function parseCompanyFile(
  data: Buffer | string,
  filename: string,
  options: { maxRows?: number } = {},
): ParseResult {
  const maxRows = options.maxRows ?? 1000;
  const isSpreadsheet = /\.(xlsx|xlsm|xls)$/i.test(filename);
  const matrix = isSpreadsheet
    ? workbookToMatrix(Buffer.isBuffer(data) ? data : Buffer.from(data, "base64"))
    : csvToMatrix(typeof data === "string" ? data : data.toString("utf8"));

  if (matrix.length === 0) {
    return { rows: [], companyColumn: "", totalRowsSeen: 0, skipped: 0, duplicatesInFile: 0, columnMapping: {} };
  }

  const plan = planColumns(matrix);
  const body = plan.hasHeader ? matrix.slice(1) : matrix;

  const seen = new Set<string>();
  const rows: ParsedCompanyRow[] = [];
  let skipped = 0;
  let duplicatesInFile = 0;

  for (const cells of body) {
    const name = cleanCell(cells[plan.companyIndex] ?? "");
    if (!isPlausibleCompanyName(name)) { skipped++; continue; }
    const key = companyKey(name);
    if (seen.has(key)) { duplicatesInFile++; continue; }
    seen.add(key);

    const row: ParsedCompanyRow = { companyName: name };
    for (const [key2, idx] of Object.entries(plan.fieldIndexes) as [string, number][]) {
      if (key2 === "companyName") continue;
      const v = cleanCell(cells[idx] ?? "");
      if (v) row[key2 as keyof ParsedCompanyRow] = v;
    }
    // Merge city + country into location when both are present (or either alone)
    if (!row.location) {
      const city = plan.cityIndex !== undefined ? cleanCell(cells[plan.cityIndex] ?? "") : "";
      const country = plan.countryIndex !== undefined ? cleanCell(cells[plan.countryIndex] ?? "") : "";
      if (city && country) row.location = `${city}, ${country}`;
      else if (city) row.location = city;
      else if (country) row.location = country;
    }
    rows.push(row);
    if (rows.length >= maxRows) break;
  }

  // Build column mapping for the UI
  const columnMapping: Partial<Record<string, string>> = {};
  for (const [key2, headerName] of Object.entries(plan.headerNames)) {
    columnMapping[key2] = headerName as string;
  }
  // If city+country were detected, show them merged as "location"
  if (!columnMapping["location"] && (plan.cityHeader || plan.countryHeader)) {
    const parts = [plan.cityHeader, plan.countryHeader].filter(Boolean);
    columnMapping["location"] = parts.join(" + ");
  }

  return {
    rows,
    companyColumn: plan.companyColumn,
    totalRowsSeen: body.length,
    skipped,
    duplicatesInFile,
    columnMapping,
  };
}
