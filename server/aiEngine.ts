import { invokeAI } from "./aiRouter";
import type { Lead, Product } from "../drizzle/schema";
import { JSON_MAX_TOKENS, messageText, parseLLMJson, textContent } from "./llmJson";
import { groundedAnswer } from "./webGrounding";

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

export async function generateProductDetails(productName: string, hints?: string): Promise<GeneratedProductDetails> {
  // Step 1: web-grounded research of the product/company name.
  // Goes through `groundedAnswer` rather than `invokeAI({ webSearch: true })`
  // so it (a) lands on the cheap retrieve-then-prompt rung first and (b) is
  // counted by the meter. Calling invokeAI directly pinned this pass to
  // provider-side search — which over 33 metered calls averaged 353,097 tokens
  // and peaked at 830,809, against a 200k/day pool, so one product could spend
  // several days' quota — and left it invisible to `grounding_usage`.
  let researchSummary = "";
  let foundOnWeb = false;
  try {
    const research = await groundedAnswer(
      `Research the product or company named "${productName}"${hints ? ` (context: ${hints})` : ""}. Find its official website, app store listings, LinkedIn page, news, or any related public information. Summarize in under 200 words: what the product/company does, its key features, target customers, market/geography, and anything relevant for B2B outreach targeting. Start your reply with "FOUND:" if you located credible public info about this specific product/company, or "NOT_FOUND:" if you could not (then describe what the name most plausibly implies instead).`
    );
    // Keep the rung's citations with the prose. The retrieve-then-prompt rung
    // returns them separately, so dropping them here would make its research
    // summary look unsourced next to provider-side's inline URLs.
    researchSummary = research.citations.length > 0
      ? `${research.text}\n\nSources consulted:\n${research.citations
          .map(c => `- ${c.title ? `${c.title} — ` : ""}${c.url}`)
          .join("\n")}`
      : research.text;
    foundOnWeb = researchSummary.toUpperCase().startsWith("FOUND");
  } catch {
    researchSummary = "";
  }

  // Step 2: structured extraction into product fields.
  const response = await invokeAI({
    task: "extraction",
    max_tokens: JSON_MAX_TOKENS,
    messages: [
      {
        role: "system",
        content: `You are a B2B go-to-market strategist. Based on the research about a product/company, produce concise fields for a lead-generation tool:
- description: 2-3 sentences describing what the product does (factual, grounded in research when available).
- valueProposition: 1-2 sentence compelling benefit statement usable in cold outreach emails.
- icpIndustry: comma-separated target industries (keep under 200 chars).
- icpCompanySize: target company size range, e.g. "1-50 employees (small businesses, local operators)" (keep under 150 chars).
- icpJobTitles: comma-separated decision-maker titles to target (keep under 200 chars).
- icpGeography: target geography/region (keep under 150 chars).
If research was not found, infer sensible values from what the product name implies, staying generic rather than inventing specific false claims.`,
      },
      {
        role: "user",
        content: `PRODUCT NAME: ${productName}\n${hints ? `USER CONTEXT: ${hints}\n` : ""}\nRESEARCH:\n${researchSummary || "(no research available — infer from the name)"}`,
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "product_details",
        strict: true,
        schema: {
          type: "object",
          properties: {
            description: { type: "string" },
            valueProposition: { type: "string" },
            icpIndustry: { type: "string" },
            icpCompanySize: { type: "string" },
            icpJobTitles: { type: "string" },
            icpGeography: { type: "string" },
          },
          required: ["description", "valueProposition", "icpIndustry", "icpCompanySize", "icpJobTitles", "icpGeography"],
          additionalProperties: false,
        },
      },
    },
  });
  const result = parseLLMJson<Omit<GeneratedProductDetails, "researchSummary" | "foundOnWeb">>(
    response.choices[0]?.message?.content,
  );
  if (!result) {
    // The router now fails over on schema violations, so reaching here means
    // every rung produced unusable output. "Try again" would be false advice —
    // report which routes were attempted so the cause (usually a spent daily
    // quota) is visible instead of hidden behind a generic retry prompt.
    const tried = response.attempts?.length
      ? ` Providers tried: ${response.attempts.map(a => `${a.route.provider}/${a.route.model}`).join(", ")}.`
      : "";
    throw new Error(
      `No AI provider returned usable product details.${tried} This usually means the day's free quota is spent — check Settings → AI Providers for reset times, or fill the fields in manually.`,
    );
  }
  return { ...result.data, researchSummary, foundOnWeb };
}

export async function discoverLeads(product: Product, query: string, count: number): Promise<DiscoveredLead[]> {
  const response = await invokeAI({
    task: "extraction",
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
  const response = await invokeAI({
    task: "scoring",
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

  const response = await invokeAI({
    task: "outreach",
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
  const response = await invokeAI({
    task: "outreach",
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
  const response = await invokeAI({
    task: "outreach",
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

  const response = await invokeAI({
    task: "outreach",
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
