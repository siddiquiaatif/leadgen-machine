import { invokeLLM } from "./_core/llm";
import type { Lead, Product } from "../drizzle/schema";
import { JSON_MAX_TOKENS, parseLLMJson, textContent } from "./llmJson";
import {
  LocalAiEmptyAnswerError,
  formatSearchResults,
  getAiConfig,
  ollamaChat,
  parseLocalAiJson,
  runSearchQueries,
  selectSnippets,
} from "./selfHostedAi";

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

/** The three queries used to ground product-detail generation. */
export function productResearchQueries(productName: string): string[] {
  const name = productName.trim();
  return [name, `${name} pricing features`, `${name} target customers use cases`];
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
 * Generates product description + ICP fields using the user's self-hosted stack
 * (SearXNG for grounding, local Ollama model for extraction).
 *
 * Deliberately has no built-in-LLM fallback. The user's requirement is that a
 * down tunnel is visible immediately rather than being papered over by metered
 * inference, so every failure — search wipeout, chat timeout, non-200, or a reply
 * that is not JSON — surfaces the same actionable message.
 */
export async function generateProductDetails(productName: string, hints?: string): Promise<GeneratedProductDetails> {
  const { baseUrl, model } = await getAiConfig();

  // Step 1: grounding. SearXNG returns link + snippet only; there is no scraper,
  // so the snippets plus the user's own hints are the whole evidence base.
  const results = await runSearchQueries(baseUrl, productResearchQueries(productName));
  const foundOnWeb = results.length > 0;
  // Only the best 6 go to the model (own-domain hits first). Three queries could
  // yield 15 snippets, and on a ~7 tok/s box every extra snippet is paid for
  // twice: once in prompt-eval time and again in a longer answer.
  const chosen = selectSnippets(results, productName);
  const snippets = formatSearchResults(chosen);

  // Step 2: extraction by the local model. Reasoning is disabled at the engine
  // level via the native route (`think: false`), so no `/no_think` prefix is
  // needed here — that hint was measurably ignored anyway.
  const raw = await ollamaChat(baseUrl, model, [
    {
      role: "system",
      content: `You are a B2B go-to-market strategist. Using ONLY the web search results provided, produce concise fields for a lead-generation tool.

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
    },
    {
      role: "user",
      content: `PRODUCT NAME: ${productName}
${hints ? `USER CONTEXT: ${hints}\n` : ""}
WEB SEARCH RESULTS:
${snippets || "(no search results were found for this product)"}`,
    },
  ]);

  const parsed = parseLocalAiJson<Partial<ProductFields>>(raw);
  if (!parsed || typeof parsed !== "object") {
    // The model answered; it just answered badly. Using LocalAiError here would
    // tell the user their tunnel is down and send them to restart a healthy
    // stack, so this is a retry-worthy content failure instead.
    throw new LocalAiEmptyAnswerError(
      `local model reply was not parseable JSON (${raw.length} chars)`,
    );
  }

  const fields = {} as ProductFields;
  for (const key of PRODUCT_FIELDS) {
    const value = parsed[key];
    fields[key] = typeof value === "string" ? value.trim() : "";
  }
  if (PRODUCT_FIELDS.every(key => fields[key].length === 0)) {
    throw new LocalAiEmptyAnswerError("local model returned no usable product fields");
  }

  // Cite what the model actually saw, not everything search returned — otherwise
  // the summary implies grounding in sources that never reached the prompt.
  const researchSummary = chosen.length
    ? `Grounded in ${chosen.length} web result${chosen.length === 1 ? "" : "s"} via self-hosted search${
        results.length > chosen.length ? ` (top ${chosen.length} of ${results.length})` : ""
      }:\n${chosen.map(r => `- ${r.title || r.url} (${r.url})`).join("\n")}`
    : "";

  return { ...fields, researchSummary, foundOnWeb };
}

export async function discoverLeads(product: Product, query: string, count: number): Promise<DiscoveredLead[]> {
  const response = await invokeLLM({
    max_tokens: JSON_MAX_TOKENS,
    messages: [
      {
        role: "system",
        content: `You are a B2B lead discovery engine. Based on the product's ideal customer profile and the user's search query, suggest REAL companies that you know exist in the specified market and match the ICP, drawing only on your knowledge of actual businesses, directories, and industry associations. STRICT RULES: (1) Only name companies you genuinely believe exist — never invent company names. (2) NEVER fabricate contact details. If you do not know a real email, phone number, LinkedIn URL, or website with high confidence, return an empty string "" for that field. Masked values (e.g. "+91-XXXXXXXXXX") or pattern-guessed emails are strictly forbidden. (3) Only include contactName if you know that person really holds a role at the company; otherwise return "" and put the most likely decision-maker title to target in jobTitle. (4) industry, companySize, and location may be best estimates. (5) Set sourceDetail to "AI suggestion".`,
      },
      {
        role: "user",
        content: `${icpSummary(product)}\n\nSearch query: ${query}\nNumber of leads requested: ${count}`,
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "discovered_leads",
        strict: true,
        schema: {
          type: "object",
          properties: {
            leads: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  companyName: { type: "string" },
                  contactName: { type: "string" },
                  jobTitle: { type: "string" },
                  email: { type: "string" },
                  phone: { type: "string" },
                  linkedinUrl: { type: "string" },
                  website: { type: "string" },
                  industry: { type: "string" },
                  companySize: { type: "string" },
                  location: { type: "string" },
                  sourceDetail: { type: "string" },
                },
                required: ["companyName", "contactName", "jobTitle", "email", "phone", "linkedinUrl", "website", "industry", "companySize", "location", "sourceDetail"],
                additionalProperties: false,
              },
            },
          },
          required: ["leads"],
          additionalProperties: false,
        },
      },
    },
  });

  const parsed = parseLLMJson<{ leads: DiscoveredLead[] }>(response.choices[0]?.message?.content);
  if (!parsed) throw new Error("Lead discovery returned an unexpected response — please try again.");
  return (parsed.data.leads || []).slice(0, count);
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
  const response = await invokeLLM({
    max_tokens: JSON_MAX_TOKENS,
    messages: [
      {
        role: "system",
        content: `You are an AI lead research and scoring engine. Analyze the lead against the product's ideal customer profile. Produce:
1. companyBackground — a concise 2-3 sentence company background based on available info and reasonable inference.
2. painPoints — 2-4 likely business pain points this company faces that the product could solve, as a short paragraph.
3. icpRelevance — how well this lead matches the ICP (industry, size, titles, geography), 1-2 sentences.
4. scoreLabel — exactly one of "hot", "warm", "cold" based on ICP fit, buying intent likelihood, budget plausibility, and decision-maker access.
5. scoreValue — integer 0-100 (hot: 70-100, warm: 40-69, cold: 0-39). Keep consistent with the label.
6. scoreReasoning — 1-2 sentence reasoning summary for the score.
7. inferredJobTitle — if the lead has no known contact person or job title, infer the single most likely decision-maker title to target at this specific type and size of business (e.g. "Owner", "Operations Manager", "Head of Logistics", "Procurement Head"). If a job title is already known, return it unchanged.`,
      },
      {
        role: "user",
        content: `${icpSummary(product)}\n\nLEAD TO ANALYZE:\n${leadSummary(lead)}`,
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "research_result",
        strict: true,
        schema: {
          type: "object",
          properties: {
            companyBackground: { type: "string" },
            painPoints: { type: "string" },
            icpRelevance: { type: "string" },
            scoreLabel: { type: "string", enum: ["hot", "warm", "cold"] },
            scoreValue: { type: "integer", minimum: 0, maximum: 100 },
            scoreReasoning: { type: "string" },
            inferredJobTitle: { type: "string" },
          },
          required: ["companyBackground", "painPoints", "icpRelevance", "scoreLabel", "scoreValue", "scoreReasoning", "inferredJobTitle"],
          additionalProperties: false,
        },
      },
    },
  });

  const parsed = parseLLMJson<ResearchResult>(response.choices[0]?.message?.content);
  if (!parsed) throw new Error("Research returned an unexpected response — please try again.");
  return parsed.data;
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

  const response = await invokeLLM({
    max_tokens: JSON_MAX_TOKENS,
    messages: [
      {
        role: "system",
        content: `You are an AI outreach copywriter. Write personalized cold outreach for the lead below, grounded in their research data and the product's value proposition. Rules:
- email: subject line under 60 chars; body 90-140 words, personalized opener referencing the company's situation, one clear pain point, one value statement, single soft CTA. Plain text, no placeholders like [Name] — use the actual contact name or a natural greeting.
- linkedin: connection message under 280 characters, casual but professional.
- sms: under 300 characters, direct and friendly with a soft CTA.
Never invent statistics. Sign off as the team behind the product.`,
      },
      {
        role: "user",
        content: `${icpSummary(product)}\n\nLEAD:\n${leadSummary(lead)}\n\nRESEARCH:\n${research || "(not yet researched)"}`,
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "outreach_result",
        strict: true,
        schema: {
          type: "object",
          properties: {
            email: {
              type: "object",
              properties: { subject: { type: "string" }, body: { type: "string" } },
              required: ["subject", "body"],
              additionalProperties: false,
            },
            linkedin: {
              type: "object",
              properties: { body: { type: "string" } },
              required: ["body"],
              additionalProperties: false,
            },
            sms: {
              type: "object",
              properties: { body: { type: "string" } },
              required: ["body"],
              additionalProperties: false,
            },
          },
          required: ["email", "linkedin", "sms"],
          additionalProperties: false,
        },
      },
    },
  });

  const parsed = parseLLMJson<OutreachResult>(response.choices[0]?.message?.content);
  if (!parsed) throw new Error("Outreach generation returned an unexpected response — please try again.");
  return parsed.data;
}

/* ---------- Follow-up generation ---------- */
export interface FollowUpResult {
  steps: { dayLabel: string; subject: string; body: string }[];
}

export async function generateFollowUps(product: Product, lead: Lead, firstTouch: string): Promise<FollowUpResult> {
  const response = await invokeLLM({
    max_tokens: JSON_MAX_TOKENS,
    messages: [
      {
        role: "system",
        content: `You are an AI follow-up sequence writer. Given the first outreach message, write two follow-up emails:
- "Day 3": a short, polite bump (40-70 words) referencing the first message, adding one new angle.
- "Day 7": a value-add follow-up (60-100 words) sharing a helpful insight or resource idea relevant to their pain points, with a final soft CTA.
Return exactly two steps with dayLabel "Day 3" and "Day 7". Subjects under 60 chars.`,
      },
      {
        role: "user",
        content: `${icpSummary(product)}\n\nLEAD:\n${leadSummary(lead)}\n\nFIRST TOUCH MESSAGE (Day 1):\n${firstTouch}`,
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "followup_result",
        strict: true,
        schema: {
          type: "object",
          properties: {
            steps: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  dayLabel: { type: "string", enum: ["Day 3", "Day 7"] },
                  subject: { type: "string" },
                  body: { type: "string" },
                },
                required: ["dayLabel", "subject", "body"],
                additionalProperties: false,
              },
            },
          },
          required: ["steps"],
          additionalProperties: false,
        },
      },
    },
  });

  const parsed = parseLLMJson<FollowUpResult>(response.choices[0]?.message?.content);
  if (!parsed) throw new Error("Follow-up generation returned an unexpected response — please try again.");
  return parsed.data;
}

/* ---------- Meeting request generation ---------- */
export async function generateMeetingRequest(product: Product, lead: Lead): Promise<string> {
  const response = await invokeLLM({
    max_tokens: JSON_MAX_TOKENS,
    messages: [
      {
        role: "system",
        content: `Write a short, warm meeting request message (60-100 words) for a qualified B2B lead. Propose a brief 20-minute call, offer flexibility on timing, and reference their specific situation. Plain text.`,
      },
      {
        role: "user",
        content: `${icpSummary(product)}\n\nLEAD:\n${leadSummary(lead)}\n\nRESEARCH:\n${lead.painPoints ?? ""}`,
      },
    ],
  });
  return textContent(response.choices[0]?.message?.content);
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

  const response = await invokeLLM({
    max_tokens: JSON_MAX_TOKENS,
    messages: [
      {
        role: "system",
        content: `You are an AI sales assistant. A B2B lead has replied to our outreach. Analyze their reply and draft the ideal next response.
Rules:
1. sentiment — classify the reply as exactly one of: "positive" (interested, wants to talk), "neutral" (questions, needs info), "negative" (not interested, unsubscribe), "objection" (interested but has concerns: price, timing, competitor, authority).
2. suggestedResponse — the exact message to send back on the same channel (${channel}). Match the channel's norms: email 60-120 words with a natural greeting/sign-off; linkedin/sms shorter and casual. Address their specific points directly. If positive, move toward booking a specific meeting time. If objection, acknowledge and reframe with value, then a low-pressure CTA. If negative, thank them graciously and leave the door open. Never be pushy. No placeholders — use real names from context.`,
      },
      {
        role: "user",
        content: `${icpSummary(product)}\n\nLEAD:\n${leadSummary(lead)}\n\nRESEARCH:\n${research || "(none)"}\n\nTHEIR REPLY (${channel}):\n${replyBody}`,
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "reply_suggestion",
        strict: true,
        schema: {
          type: "object",
          properties: {
            sentiment: { type: "string", enum: ["positive", "neutral", "negative", "objection"] },
            suggestedResponse: { type: "string" },
          },
          required: ["sentiment", "suggestedResponse"],
          additionalProperties: false,
        },
      },
    },
  });

  const parsed = parseLLMJson<ReplySuggestion>(response.choices[0]?.message?.content);
  if (!parsed) throw new Error("Reply suggestion returned an unexpected response — please try again.");
  return parsed.data;
}
