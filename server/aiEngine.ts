import type { Lead, Product } from "../drizzle/schema";
import { providerJsonCall } from "./aiProvider";
import {
  asArray,
  asInt,
  asString,
  citeSources,
  groundWithSearch,
} from "./localAiJson";
import {
  LocalAiEmptyAnswerError,
} from "./selfHostedAi";
import { groqTextCall, GroqUnavailableError, GroqQuotaExhaustedError } from "./groqAi";
import { openRouterTextCall, isOpenRouterConfigured } from "./openRouterAi";

/** Maximum time allowed for a full extraction run (search + AI passes). */
const EXTRACTION_TIMEOUT_MS = 300_000;

function icpSummary(product: Product): string {
  return [
    `Product: ${product.name}`,
    product.description ? `Description: ${product.description}` : "",
    product.valueProposition ? `Value proposition: ${product.valueProposition}` : "",
    `Ideal Customer Profile:`,
    product.icpIndustry ? `- Industry: ${product.icpIndustry}` : "",
    product.icpCompanySize ? `- Company size: ${product.icpCompanySize}` : "",
    product.icpJobTitles ? `- Job titles: ${product.icpJobTitles}` : "",
    product.icpGeography ? `- Geography: ${product.icpGeography}` : "",
  ].filter(Boolean).join("\n");
}

function leadSummary(lead: Lead): string {
  return [
    `Company: ${lead.companyName}`,
    lead.contactName ? `Contact: ${lead.contactName}` : "",
    lead.jobTitle ? `Job title: ${lead.jobTitle}` : "",
    lead.industry ? `Industry: ${lead.industry}` : "",
    lead.companySize ? `Company size: ${lead.companySize}` : "",
    lead.location ? `Location: ${lead.location}` : "",
    lead.website ? `Website: ${lead.website}` : "",
    lead.email ? `Email: ${lead.email}` : "",
  ].filter(Boolean).join("\n");
}

/* ---------- Lead Discovery ---------- */
export interface DiscoveredLead {
  companyName: string;
  contactName: string;
  jobTitle: string;
  email: string;
  phone: string;
  linkedinUrl: string;
  website: string;
  industry: string;
  companySize: string;
  location: string;
  sourceDetail: string;
}

/* ---------- Product Detail Generation (web-grounded) ---------- */
export interface GeneratedProductDetails {
  description: string;
  valueProposition: string;
  icpIndustry: string;
  icpCompanySize: string;
  icpJobTitles: string;
  icpGeography: string;
  researchSummary: string;
  foundOnWeb: boolean;
}

/**
 * The three queries used to ground product-detail generation.
 *
 * The middle query used to be "<name> pricing features", which is why the first
 * verified run filled `description` well and `icpIndustry`/`icpGeography` poorly: 4 of
 * 6 snippets were pricing tables. A pricing page states what a product costs, almost
 * never who it is for, so that query was spending a third of the evidence budget on the
 * one page type that cannot answer four of the six fields.
 *
 * "overview" replaces it because about/product pages carry the positioning language the
 * ICP fields need, while `description` still gets what it needs from the bare-name query.
 */
export function productResearchQueries(productName: string): string[] {
  const name = productName.trim();
  return [name, `${name} company overview what it does`, `${name} target customers industries use cases`];
}

const PRODUCT_FIELDS = [
  "description",
  "valueProposition",
  "icpIndustry",
  "icpCompanySize",
  "icpJobTitles",
  "icpGeography",
] as const;

type ProductFields = Record<(typeof PRODUCT_FIELDS)[number], string>;

/**
 * Shape guarantee for the built-in path. The local path ignores this and relies
 * on the prompt plus `validate` instead, exactly like every other feature.
 */
const PRODUCT_FIELDS_SCHEMA = {
  name: "product_fields",
  schema: {
    type: "object",
    properties: Object.fromEntries(PRODUCT_FIELDS.map(k => [k, { type: "string" }])),
    required: [...PRODUCT_FIELDS],
    additionalProperties: false,
  } as Record<string, unknown>,
};

/**
 * Generates product description + ICP fields, grounded in Jina Reader results.
 *
 * Grounding uses Jina Reader; only the extraction call honours the
 * provider preference, via `providerJsonCall`. That keeps one rule for every
 * feature: whichever provider Settings selects is the one that runs, and a local
 * failure NEVER escalates to metered inference — only built-in quota exhaustion
 * moves the other way.
 *
 * `userId` is optional because this runs BEFORE a product row exists, so there is
 * no product row to read a tenant from — the router passes `ctx.user.id` instead.
 */
export async function generateProductDetails(
  productName: string,
  hints?: string,
  userId?: number | null,
): Promise<GeneratedProductDetails> {
  // Step 1: grounding. Jina Reader returns link + snippet only; there is no scraper,
  // so the snippets plus the user's own hints are the whole evidence base.
  // Only the best 6 go to the model (own-domain hits first). Three queries could
  // yield 15 snippets, and on a ~7 tok/s box every extra snippet is paid for
  // twice: once in prompt-eval time and again in a longer answer.
  const { snippets, chosen, all, foundOnWeb } = await groundWithSearch(
    productResearchQueries(productName),
    productName,
  );

  // Step 2: extraction. On the local route reasoning is disabled at the engine
  // level (`think: false`), so no `/no_think` prompt prefix is needed — that hint
  // was measurably ignored anyway.
  const fields = await providerJsonCall<ProductFields>({
    label: "generateProductDetails",
    userId,
    maxTokens: 2000,
    schema: PRODUCT_FIELDS_SCHEMA,
    system: `You are a B2B go-to-market strategist. Using ONLY the web search results provided, produce concise fields for a lead-generation tool.

Return ONLY a JSON object — no prose, no markdown fences, no explanation — with exactly these six string keys:
- "description": 2-3 sentences describing what the product does, taken from the search results.
- "valueProposition": 1-2 sentence benefit statement usable in a cold outreach email.
- "icpIndustry": comma-separated target industries, under 200 characters.
- "icpCompanySize": target company size range, e.g. "1-50 employees (small businesses, local operators)", under 150 characters.
- "icpJobTitles": comma-separated decision-maker titles to target, under 200 characters.
- "icpGeography": target geography or region, under 150 characters.

GROUNDING RULES — these override everything else:
1. Use ONLY facts present in the search results above. Do not use outside knowledge.
2. If the search results do not support a field, return that field as an empty string "". An empty field is correct; a guess is not.
3. Never invent company names, customer names, product names, numbers, prices, statistics, dates or URLs. If a number is not in the results, omit it.
4. Do not describe a different product that merely has a similar name.`,
    user: `PRODUCT NAME: ${productName}
${hints ? `USER CONTEXT: ${hints}\n` : ""}
WEB SEARCH RESULTS:
${snippets || "(no search results were found for this product)"}`,
    validate: parsed => {
      if (!parsed || typeof parsed !== "object") return null;
      const rec = parsed as Record<string, unknown>;
      const out = {} as ProductFields;
      for (const key of PRODUCT_FIELDS) out[key] = asString(rec[key], 4000);
      // All six empty is a failed answer, not a product with nothing to say. Returning
      // null here spends the one repair retry rather than saving blank fields.
      return PRODUCT_FIELDS.some(key => out[key].length > 0) ? out : null;
    },
  });

  // Cite what the model actually saw, not everything search returned — otherwise
  // the summary implies grounding in sources that never reached the prompt.
  return { ...fields, researchSummary: citeSources(chosen, all), foundOnWeb };
}

/**
 * Builds the search queries that ground lead discovery.
 *
 * The built-in version asked the model to recall real companies from its own
 * world knowledge. That was defensible for a large frontier model; it is not for
 * a local 8B one, which will produce fluent, plausible, non-existent companies.
 * So discovery is now grounded: Jina Reader finds candidate businesses and the model
 * is restricted to naming ones that appear in the results.
 */
export function discoveryQueries(product: Product, query: string): string[] {
  const geo = (product.icpGeography || "").trim();
  const industry = (product.icpIndustry || "").trim();
  const base = query.trim();
  return [
    base,
    `${base} ${geo}`.trim(),
    `${base} companies list ${geo}`.trim(),
    industry ? `${industry} companies ${geo}`.trim() : "",
    `${base} directory contact`,
  ].filter(q => q.length > 2);
}

export async function discoverLeads(product: Product, query: string, count: number): Promise<DiscoveredLead[]> {
  // A wider snippet budget than usual: each snippet may only reveal one company,
  // so a cap of 6 would structurally limit how many leads can be returned.
  const grounding = await groundWithSearch(discoveryQueries(product, query), query, 16);
  if (!grounding.foundOnWeb) {
    // Returning an empty list is honest here. Letting the model proceed with no
    // evidence is exactly how fabricated companies get written to the database.
    return [];
  }

  const parsed = await providerJsonCall<{ leads: DiscoveredLead[] }>({
    label: "discoverLeads",
    userId: product.userId,
    maxTokens: 3000,
    // Same 3000-token budget as verified extraction, so the same measured overrun
    // applies: the default 120s ceiling would abort a working call mid-generation.
    timeoutMs: EXTRACTION_TIMEOUT_MS,
    system: `You are a B2B lead discovery engine. From the web search results provided, extract companies that match the ideal customer profile. Return {"leads": [...]} where each lead has exactly these string keys: "companyName", "contactName", "jobTitle", "email", "phone", "linkedinUrl", "website", "industry", "companySize", "location", "sourceDetail".

STRICT RULES:
1. Only name a company that actually APPEARS in the search results. Never add a company from your own knowledge, however confident you are, and never invent one.
2. NEVER fabricate contact details. Copy an email, phone, LinkedIn URL or website only if it literally appears in the results; otherwise return "".
3. Masked values (e.g. "+91-XXXXXXXXXX") and pattern-guessed emails are forbidden. Skip, do not complete them.
4. Only fill "contactName" when the results name a real person at that company. Otherwise return "" and put the most likely decision-maker title to target in "jobTitle".
5. "industry", "companySize" and "location" may be brief estimates based on the results.
6. Set "sourceDetail" to the URL the company was found on.
7. Skip directory homepages, listicles, marketplaces and aggregators — they are sources, not leads. Return actual operating businesses only.
8. Return at most ${count} leads. Fewer is fine; padding the list with weak or invented entries is not.`,
    user: `IDEAL CUSTOMER PROFILE:
${icpSummary(product)}

SEARCH QUERY: ${query}
LEADS REQUESTED: ${count}

WEB SEARCH RESULTS:
${grounding.snippets}`,
    validate: parsedValue => {
      if (!parsedValue || typeof parsedValue !== "object") return null;
      const rec = parsedValue as Record<string, unknown>;
      // Tolerate a bare array as well as {leads:[...]} — the local model returns
      // both, and rejecting the array form would waste a whole retry cycle.
      const rawLeads = Array.isArray(rec) ? rec : asArray(rec.leads ?? rec.companies);
      const leads = rawLeads
        .map(item => {
          if (!item || typeof item !== "object") return null;
          const l = item as Record<string, unknown>;
          const companyName = asString(l.companyName ?? l.company ?? l.name, 300);
          if (!companyName) return null;
          return {
            companyName,
            contactName: asString(l.contactName, 200),
            jobTitle: asString(l.jobTitle ?? l.title, 200),
            email: asString(l.email, 320),
            phone: asString(l.phone, 60),
            linkedinUrl: asString(l.linkedinUrl ?? l.linkedin, 300),
            website: asString(l.website ?? l.url, 300),
            industry: asString(l.industry, 200),
            companySize: asString(l.companySize, 150),
            location: asString(l.location, 200),
            sourceDetail: asString(l.sourceDetail ?? l.source, 300) || "Jina web search",
          };
        })
        .filter((x): x is DiscoveredLead => !!x);
      return { leads };
    },
  });
  return (parsed.leads || []).slice(0, count);
}

/* ---------- Research + Scoring (single pass) ---------- */
export interface ResearchResult {
  companyBackground: string;
  painPoints: string;
  icpRelevance: string;
  scoreLabel: "hot" | "warm" | "cold";
  scoreValue: number;
  scoreReasoning: string;
  inferredJobTitle: string;
}

export async function researchAndScoreLead(product: Product, lead: Lead): Promise<ResearchResult> {
  // The built-in version reasoned purely from the lead row. A local model has
  // thinner world knowledge, so companyBackground in particular came out vague or
  // invented; a light grounding pass gives it something real to summarise. Search
  // failure is tolerated — scoring is still useful from the row alone, so this is
  // an enhancement rather than a dependency.
  let evidence = "";
  let sources = "";
  try {
    const grounding = await groundWithSearch(
      [
        `${lead.companyName} ${lead.location ?? ""}`.trim(),
        `${lead.companyName} company profile business`,
      ],
      lead.companyName,
      6,
    );
    evidence = grounding.snippets;
    sources = citeSources(grounding.chosen, grounding.all);
  } catch {
    evidence = "";
  }

  const result = await providerJsonCall<ResearchResult>({
    label: "researchAndScoreLead",
    userId: lead.userId,
    maxTokens: 2000,
    system: `You are an AI lead research and scoring engine. Analyze the lead against the product's ideal customer profile. Return these keys:
1. companyBackground — a concise 2-3 sentence company background based on available info and reasonable inference.
2. painPoints — 2-4 likely business pain points this company faces that the product could solve, as a short paragraph.
3. icpRelevance — how well this lead matches the ICP (industry, size, titles, geography), 1-2 sentences.
4. scoreLabel — exactly one of "hot", "warm", "cold" based on ICP fit, buying intent likelihood, budget plausibility, and decision-maker access.
5. scoreValue — integer 0-100 (hot: 70-100, warm: 40-69, cold: 0-39). Keep consistent with the label.
6. scoreReasoning — 1-2 sentence reasoning summary for the score.
7. inferredJobTitle — if the lead has no known contact person or job title, infer the single most likely decision-maker title to target at this specific type and size of business (e.g. "Owner", "Operations Manager", "Head of Logistics", "Procurement Head"). If a job title is already known, return it unchanged.

When web search results are supplied, base companyBackground on them and do not contradict them. Never invent statistics, funding rounds, customer names or headcounts.`,
    user: `${icpSummary(product)}

LEAD TO ANALYZE:
${leadSummary(lead)}
${evidence ? `\nWEB SEARCH RESULTS ABOUT THIS COMPANY:\n${evidence}` : "\n(no web search results available — reason from the lead details above)"}`,
    validate: parsed => {
      if (!parsed || typeof parsed !== "object") return null;
      const rec = parsed as Record<string, unknown>;
      const rawLabel = asString(rec.scoreLabel, 20).toLowerCase();
      const scoreLabel: ResearchResult["scoreLabel"] =
        rawLabel === "hot" || rawLabel === "warm" || rawLabel === "cold" ? rawLabel : "warm";
      let scoreValue = asInt(rec.scoreValue, 0, 100, scoreLabel === "hot" ? 75 : scoreLabel === "cold" ? 25 : 50);
      // Enum + range were schema-enforced before. They now need reconciling by
      // hand, because a label and a score that disagree ("cold", 90) would drive
      // the pipeline's own filtering incorrectly.
      const band: Record<ResearchResult["scoreLabel"], [number, number]> = {
        hot: [70, 100],
        warm: [40, 69],
        cold: [0, 39],
      };
      const [lo, hi] = band[scoreLabel];
      if (scoreValue < lo || scoreValue > hi) scoreValue = Math.max(lo, Math.min(hi, scoreValue));
      const background = asString(rec.companyBackground, 2000);
      if (!background && !asString(rec.painPoints, 2000)) return null;
      return {
        companyBackground: sources && background ? `${background}\n\n${sources}` : background,
        painPoints: asString(rec.painPoints, 2000),
        icpRelevance: asString(rec.icpRelevance, 1000),
        scoreLabel,
        scoreValue,
        scoreReasoning: asString(rec.scoreReasoning, 1000),
        inferredJobTitle: asString(rec.inferredJobTitle, 200),
      };
    },
  });
  return result;
}

/* ---------- Outreach generation ---------- */
export interface OutreachResult {
  email: { subject: string; body: string };
  linkedin: { body: string };
  sms: { body: string };
}

export async function generateOutreach(product: Product, lead: Lead): Promise<OutreachResult> {
  const research = [
    lead.companyBackground ? `Company background: ${lead.companyBackground}` : "",
    lead.painPoints ? `Pain points: ${lead.painPoints}` : "",
    lead.icpRelevance ? `ICP relevance: ${lead.icpRelevance}` : "",
  ].filter(Boolean).join("\n");

  // Pure generation — no grounding needed, since the research fields already on
  // the lead are the evidence. Only the transport changes here.
  return await providerJsonCall<OutreachResult>({
    label: "generateOutreach",
    userId: lead.userId,
    maxTokens: 2000,
    system: `You are an AI outreach copywriter. Write personalized cold outreach for the lead below, grounded in their research data and the product's value proposition. Return keys "email" (object with "subject" and "body"), "linkedin" (object with "body"), and "sms" (object with "body"). Rules:
- email: subject line under 60 chars; body 90-140 words, personalized opener referencing the company's situation, one clear pain point, one value statement, single soft CTA. Plain text, no placeholders like [Name] — use the actual contact name or a natural greeting.
- linkedin: connection message under 280 characters, casual but professional.
- sms: under 300 characters, direct and friendly with a soft CTA.
Never invent statistics. Sign off as the team behind the product.`,
    user: `${icpSummary(product)}\n\nLEAD:\n${leadSummary(lead)}\n\nRESEARCH:\n${research || "(not yet researched)"}`,
    validate: parsed => {
      if (!parsed || typeof parsed !== "object") return null;
      const rec = parsed as Record<string, unknown>;
      // The model sometimes returns a bare string where an object was requested.
      const asBody = (v: unknown): string => {
        if (typeof v === "string") return v.trim();
        if (v && typeof v === "object") {
          const o = v as Record<string, unknown>;
          return asString(o.body ?? o.message ?? o.text, 4000);
        }
        return "";
      };
      const emailRec = (rec.email && typeof rec.email === "object" ? rec.email : {}) as Record<string, unknown>;
      const emailBody = asBody(rec.email);
      // The email body is the one channel the UI cannot usefully render empty, so
      // a missing one is worth spending the repair retry on.
      if (!emailBody) return null;
      return {
        email: { subject: asString(emailRec.subject, 300), body: emailBody },
        linkedin: { body: asBody(rec.linkedin) },
        sms: { body: asBody(rec.sms) },
      };
    },
  });
}

/* ---------- Follow-up generation ---------- */
export interface FollowUpResult {
  steps: { dayLabel: string; subject: string; body: string }[];
}

export async function generateFollowUps(product: Product, lead: Lead, firstTouch: string): Promise<FollowUpResult> {
  return await providerJsonCall<FollowUpResult>({
    label: "generateFollowUps",
    userId: lead.userId,
    maxTokens: 1800,
    system: `You are an AI follow-up sequence writer. Given the first outreach message, write two follow-up emails. Return {"steps": [{"dayLabel","subject","body"}, {"dayLabel","subject","body"}]}:
- "Day 3": a short, polite bump (40-70 words) referencing the first message, adding one new angle.
- "Day 7": a value-add follow-up (60-100 words) sharing a helpful insight or resource idea relevant to their pain points, with a final soft CTA.
Return exactly two steps with dayLabel "Day 3" and "Day 7". Subjects under 60 chars.`,
    user: `${icpSummary(product)}\n\nLEAD:\n${leadSummary(lead)}\n\nFIRST TOUCH MESSAGE (Day 1):\n${firstTouch}`,
    validate: parsed => {
      if (!parsed || typeof parsed !== "object") return null;
      const rec = parsed as Record<string, unknown>;
      const steps = asArray(Array.isArray(parsed) ? parsed : rec.steps ?? rec.followUps)
        .map((item, i) => {
          if (!item || typeof item !== "object") return null;
          const s = item as Record<string, unknown>;
          const body = asString(s.body ?? s.message, 4000);
          if (!body) return null;
          // The enum was schema-enforced before. Normalising here keeps the UI's
          // day grouping working however the model chooses to phrase the label.
          const rawLabel = asString(s.dayLabel ?? s.day, 30);
          const dayLabel = /7/.test(rawLabel)
            ? "Day 7"
            : /3/.test(rawLabel)
              ? "Day 3"
              : i === 0
                ? "Day 3"
                : "Day 7";
          return { dayLabel, subject: asString(s.subject, 300), body };
        })
        .filter((x): x is { dayLabel: string; subject: string; body: string } => !!x);
      if (steps.length === 0) return null;
      return { steps };
    },
  });
}

/* ---------- Meeting request generation ---------- */
export async function generateMeetingRequest(product: Product, lead: Lead): Promise<string> {
  const systemPrompt = `Write a short, warm meeting request message (60-100 words) for a qualified B2B lead. Propose a brief 20-minute call, offer flexibility on timing, and reference their specific situation. Plain text only — no JSON, no markdown, and no preamble such as "Here is the message". Output only the message itself.`;
  const userPrompt = `${icpSummary(product)}\n\nLEAD:\n${leadSummary(lead)}\n\nRESEARCH:\n${lead.painPoints ?? ""}`;
  const label = "generateMeetingRequest";

  // Try Groq first (fast, free), fall back to OpenRouter
  try {
    const text = await groqTextCall(systemPrompt, userPrompt, label, 1200, 60_000, lead.userId);
    if (text.trim()) return text.trim();
  } catch (err) {
    if (!(err instanceof GroqUnavailableError) && !(err instanceof GroqQuotaExhaustedError)) throw err;
    console.warn(`[${label}] Groq unavailable for text call — falling back to OpenRouter`);
  }

  if (await isOpenRouterConfigured(lead.userId)) {
    const text = await openRouterTextCall(systemPrompt, userPrompt, label, 1200, 60_000, lead.userId);
    if (text.trim()) return text.trim();
  }

  throw new LocalAiEmptyAnswerError("AI providers could not generate a meeting request. Please try again.");
}

/* ---------- Reply inbox: suggested response ---------- */
export interface ReplySuggestion {
  sentiment: "positive" | "neutral" | "negative" | "objection";
  suggestedResponse: string;
}

export async function generateReplySuggestion(product: Product, lead: Lead, replyBody: string, channel: string): Promise<ReplySuggestion> {
  const research = [
    lead.companyBackground ? `Company background: ${lead.companyBackground}` : "",
    lead.painPoints ? `Pain points: ${lead.painPoints}` : "",
  ].filter(Boolean).join("\n");

  return await providerJsonCall<ReplySuggestion>({
    label: "generateReplySuggestion",
    userId: lead.userId,
    maxTokens: 1500,
    system: `You are an AI sales assistant. A B2B lead has replied to our outreach. Analyze their reply and draft the ideal next response. Return exactly two keys, "sentiment" and "suggestedResponse".
Rules:
1. sentiment — classify the reply as exactly one of: "positive" (interested, wants to talk), "neutral" (questions, needs info), "negative" (not interested, unsubscribe), "objection" (interested but has concerns: price, timing, competitor, authority).
2. suggestedResponse — the exact message to send back on the same channel (${channel}). Match the channel's norms: email 60-120 words with a natural greeting/sign-off; linkedin/sms shorter and casual. Address their specific points directly. If positive, move toward booking a specific meeting time. If objection, acknowledge and reframe with value, then a low-pressure CTA. If negative, thank them graciously and leave the door open. Never be pushy. No placeholders — use real names from context.`,
    user: `${icpSummary(product)}\n\nLEAD:\n${leadSummary(lead)}\n\nRESEARCH:\n${research || "(none)"}\n\nTHEIR REPLY (${channel}):\n${replyBody}`,
    validate: parsed => {
      if (!parsed || typeof parsed !== "object") return null;
      const rec = parsed as Record<string, unknown>;
      const suggestedResponse = asString(rec.suggestedResponse ?? rec.response ?? rec.reply, 4000);
      if (!suggestedResponse) return null;
      const rawSentiment = asString(rec.sentiment, 30).toLowerCase();
      // Defaulting to "neutral" rather than rejecting: a good draft with an
      // unrecognised sentiment label is still worth showing the user.
      const sentiment: ReplySuggestion["sentiment"] =
        rawSentiment === "positive" || rawSentiment === "neutral" || rawSentiment === "negative" || rawSentiment === "objection"
          ? rawSentiment
          : "neutral";
      return { sentiment, suggestedResponse };
    },
  });
}
