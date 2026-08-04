import { getSetting, setSetting } from "./db";
import { makeUnsubscribeToken } from "./unsubscribeToken";

/**
 * Configuration for compliant sending: where opt-out links point, and how much
 * automated mail may leave per user per day.
 *
 * Both live in `app_settings` rather than env vars, following the same pattern
 * as the self-hosted AI settings. The base URL in particular cannot be an env
 * var: there is no PUBLIC_BASE_URL in this project, the deployed domain changes
 * when the user rebinds it, and hardcoding one would silently produce dead
 * unsubscribe links on every other domain.
 */

export const PUBLIC_BASE_URL_SETTING = "public_base_url";
export const FOLLOWUP_DAILY_CAP_SETTING = "followup_daily_cap";

/**
 * Fallback when the owner has not set a base URL.
 *
 * This is the project's current published domain. It is a fallback, not a
 * hardcoded value: `setPublicBaseUrl` overrides it, and the Settings UI shows
 * which one is in effect so a wrong default is visible rather than silent.
 */
export const DEFAULT_PUBLIC_BASE_URL = "https://leadg.manus.space";

/**
 * Default ceiling on automated follow-ups per user per day.
 *
 * 200/day is a widely used conservative figure for a warmed single sending
 * domain. It is not derived from this account's own reputation data, which does
 * not exist yet, so treat it as a safety brake rather than a tuned optimum.
 */
export const DEFAULT_FOLLOWUP_DAILY_CAP = 200;

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/** Base URL used to build opt-out links. */
export async function getPublicBaseUrl(): Promise<string> {
  try {
    const row = await getSetting(PUBLIC_BASE_URL_SETTING);
    const value = (row?.settingValue ?? "").trim();
    if (value) return trimTrailingSlash(value);
  } catch {
    /* fall through to the default — a settings read must never block a send */
  }
  return trimTrailingSlash(DEFAULT_PUBLIC_BASE_URL);
}

export async function setPublicBaseUrl(url: string | null): Promise<void> {
  const value = (url ?? "").trim();
  await setSetting(PUBLIC_BASE_URL_SETTING, value ? trimTrailingSlash(value) : null);
}

/** Hostname of a URL, lowercased and without a port, or "" if unparseable. */
export function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/**
 * Compare the configured opt-out host against the host the app is actually being
 * served from.
 *
 * This exists because the base URL is the one setting whose wrongness is invisible
 * from inside the app: links render fine, mail sends fine, and only the recipient
 * discovers the 404 when they try to opt out. If the published domain is rebound
 * and this setting is not updated, nothing else complains.
 *
 * Deliberately advisory, not enforcing. It must never block a send, because the
 * request host is not always the public host — a preview/sandbox host, a proxy, or
 * a custom domain fronting the app are all legitimate mismatches. So this returns
 * a flag for the UI to surface rather than throwing.
 */
export function describeBaseUrlDrift(
  configuredBaseUrl: string,
  requestHost: string | null | undefined
): { matches: boolean; configuredHost: string; requestHost: string } {
  const configuredHost = hostnameOf(configuredBaseUrl);
  // The Host header may carry a port; the configured value never should after parsing.
  const seen = (requestHost ?? "").trim().toLowerCase().split(":")[0] ?? "";
  return {
    // An unknown request host is not evidence of drift, so treat it as a match.
    matches: seen === "" || configuredHost === "" || seen === configuredHost,
    configuredHost,
    requestHost: seen,
  };
}

/** Automated sends allowed per user per UTC day. 0 means no ceiling. */
export async function getFollowupDailyCap(): Promise<number> {
  try {
    const row = await getSetting(FOLLOWUP_DAILY_CAP_SETTING);
    const raw = (row?.settingValue ?? "").trim();
    if (raw !== "") {
      const parsed = Number.parseInt(raw, 10);
      // Reject nonsense rather than letting NaN disable the brake silently.
      if (Number.isFinite(parsed) && parsed >= 0) return parsed;
    }
  } catch {
    /* fall through to the default */
  }
  return DEFAULT_FOLLOWUP_DAILY_CAP;
}

export async function setFollowupDailyCap(cap: number | null): Promise<void> {
  if (cap === null) {
    await setSetting(FOLLOWUP_DAILY_CAP_SETTING, null);
    return;
  }
  const safe = Number.isFinite(cap) && cap >= 0 ? Math.floor(cap) : DEFAULT_FOLLOWUP_DAILY_CAP;
  await setSetting(FOLLOWUP_DAILY_CAP_SETTING, String(safe));
}

/** Full opt-out URL for one recipient. */
export function unsubscribeUrl(baseUrl: string, email: string): string {
  return `${trimTrailingSlash(baseUrl)}/unsubscribe?t=${encodeURIComponent(makeUnsubscribeToken(email))}`;
}

export interface OptOutBlock {
  /** Appended to the plain-text body. */
  text: string;
  /** Appended inside the HTML body. */
  html: string;
  /** RFC 2369 / RFC 8058 headers for the provider. */
  headers: Record<string, string>;
}

/**
 * Build the footer and headers that make one outreach message opt-out-able.
 *
 * The visible footer and the headers are deliberately both present. Mail clients
 * that understand `List-Unsubscribe` render their own native unsubscribe button,
 * which is what Gmail and Yahoo look for from bulk senders — but a recipient
 * reading in a client that does not support it still needs a link they can see
 * and click.
 */
export function buildOptOutBlock(baseUrl: string, email: string): OptOutBlock {
  const url = unsubscribeUrl(baseUrl, email);
  const text = `\n\n---\nYou received this email because we believe it may be relevant to your business. If you would rather not hear from us, unsubscribe here and we will not contact you again:\n${url}`;
  const html =
    `<hr style="border:none;border-top:1px solid #ddd;margin:24px 0 12px;">` +
    `<p style="font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:#666;margin:0;">` +
    `You received this email because we believe it may be relevant to your business. ` +
    `If you would rather not hear from us, <a href="${url}" style="color:#666;">unsubscribe here</a> ` +
    `and we will not contact you again.</p>`;
  return {
    text,
    html,
    headers: {
      "List-Unsubscribe": `<${url}>`,
      // Declares that a bare POST to that URL is enough — no confirmation page,
      // no login. Required for the one-click unsubscribe Gmail/Yahoo expect.
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}
