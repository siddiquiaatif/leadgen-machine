import { Link } from "wouter";

/**
 * Decides whether a failure message describes an exhausted/rate-limited provider
 * rather than a genuine extraction problem.
 *
 * Pattern-matching the message is deliberate: the failure text is persisted on
 * the lead as a plain string by whichever rung gave up last, so there is no
 * structured error code to read at this point. The patterns cover the three
 * shapes the ladder actually produces — Groq's 412 "usage exhausted", OpenRouter's
 * 429 rate-limit, and the generic quota wording — and nothing broader, so an
 * ordinary "no contacts found" result never triggers a billing-flavoured prompt.
 */
export function isQuotaFailure(message: string | null | undefined): boolean {
  if (!message) return false;
  return /quota|usage exhausted|rate.?limit|\b429\b|\b412\b|exhausted/i.test(message);
}

/**
 * Inline nudge shown on a lead when its AI step failed because the shared
 * platform quota was spent.
 *
 * Deliberately inline rather than a toast: the failure belongs to one specific
 * lead and persists after a reload, so the remedy should sit next to the thing
 * that failed and stay there. It links to Settings rather than embedding a key
 * field, keeping secret entry in exactly one audited place.
 */
export function QuotaKeyPrompt({ compact = false }: { compact?: boolean }) {
  if (compact) {
    return (
      <Link
        href="/settings"
        className="text-[10px] underline"
        style={{ color: "var(--warn)" }}
      >
        Add your API key →
      </Link>
    );
  }

  return (
    <div
      className="p-3 space-y-1.5"
      style={{ border: "1px solid var(--border-t)", borderLeft: "3px solid var(--warn)" }}
    >
      <p className="text-[10px] font-bold uppercase tracking-[0.16em]" style={{ color: "var(--warn)" }}>
        Shared AI quota spent
      </p>
      <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-2)" }}>
        This step stopped because the shared platform key hit its daily limit — not because the lead has no data.
        Add your own free Groq or OpenRouter key and this runs on your quota instead, with no daily ceiling shared
        with other users.
      </p>
      <Link
        href="/settings"
        className="inline-block text-[10px] font-bold uppercase tracking-[0.16em] underline"
        style={{ color: "var(--text)" }}
      >
        Add your API key in Settings →
      </Link>
    </div>
  );
}
