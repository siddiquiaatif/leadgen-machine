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
 * Whether a stored quota failure is now HISTORICAL rather than a live condition.
 *
 * This distinction is the whole point. A `verifiedExtract` failure string is a
 * record of one past run, frozen at the moment it was written — it cannot go
 * stale on its own, and re-reading it a day later yields the same "429" forever.
 * The reported bug came from treating that frozen string as a live diagnosis:
 * Zomato's failure was written under OpenRouter before the Gemini rung existed,
 * so it kept demanding a key long after the ladder had gained capacity.
 *
 * A provider success recorded AFTER the failure was written is proof the
 * refusal no longer applies: the same ladder that gave up has since served a
 * call. In that state the useful remedy is to re-run the extraction, not to buy
 * capacity that already exists.
 *
 * Both timestamps are compared as epoch milliseconds. A missing success, or a
 * success older than the failure, leaves the failure standing — silence is the
 * safe default here, because wrongly declaring a live outage "recovered" hides
 * a real remedy, whereas wrongly keeping a stale banner merely annoys.
 */
export function isStaleQuotaFailure(args: {
  failedAt: Date | string | null | undefined;
  lastProviderSuccessAt: Date | string | null | undefined;
}): boolean {
  const failed = toMillis(args.failedAt);
  const served = toMillis(args.lastProviderSuccessAt);
  if (failed === null || served === null) return false;
  return served > failed;
}

function toMillis(v: Date | string | null | undefined): number | null {
  if (!v) return null;
  const ms = v instanceof Date ? v.getTime() : new Date(v).getTime();
  return Number.isFinite(ms) ? ms : null;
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
        Add your own free Gemini, Groq or OpenRouter key and this runs on your quota instead, with no daily ceiling
        shared with other users.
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

/**
 * Shown in place of the key prompt when the failure was a quota refusal that has
 * since been superseded by a working provider.
 *
 * Deliberately a different component rather than reworded copy: the two states
 * call for opposite actions. "Add a key" asks the user to go acquire capacity;
 * this asks them to press the button again on capacity they already have. Naming
 * the retry is the entire value, because the stored error text on screen still
 * reads "rate-limited" and, without this, a user has no way to know it is history.
 */
export function StaleQuotaNotice({ compact = false }: { compact?: boolean }) {
  if (compact) {
    return (
      <span className="text-[10px]" style={{ color: "var(--text-3)" }}>
        Earlier quota limit — re-run to retry
      </span>
    );
  }

  return (
    <div
      className="p-3 space-y-1.5"
      style={{ border: "1px solid var(--border-t)", borderLeft: "3px solid var(--text-3)" }}
    >
      <p className="text-[10px] font-bold uppercase tracking-[0.16em]" style={{ color: "var(--text-2)" }}>
        Quota has since recovered
      </p>
      <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-2)" }}>
        This failure is from an earlier run, when every provider was rate-limited. AI calls have succeeded since,
        so nothing needs to be added — re-run the extraction to try this lead again.
      </p>
    </div>
  );
}

/**
 * Whether a failed lead row should carry the "add your API key" nudge.
 *
 * Four conditions, each a correction of a real defect:
 *
 *  1. The failure text must belong to THIS lead. The previous condition was a
 *     day-wide refusal counter, so one refusal anywhere made every failed row
 *     advertise the prompt for the rest of the day — including rows that failed
 *     for unrelated reasons, and rows whose failure predates the current
 *     provider ladder entirely.
 *  2. The tenant must not already have their own key. Telling someone to add a
 *     key they have added is not a nudge, it is a bug: the remedy has already
 *     been taken and the prompt cannot be dismissed by taking it again.
 *  3. No provider may currently be serving. A platform key that works is
 *     capacity the user already has, so "add your own key" is false advice —
 *     this was the actual cause of the second bug report, since the tenant's
 *     Gemini row is empty while the platform Gemini key answers every call.
 *  4. The failure must not have been superseded by a later success. See
 *     `isStaleQuotaFailure`: a stored string cannot expire by itself, so
 *     without this a one-off outage brands a lead permanently.
 *
 * `ownKeyConfigured` deliberately reflects a tenant-supplied key only, never a
 * platform/env key that happens to be serving them; `providerServing` carries
 * that second fact separately. Keeping them apart matters because they answer
 * different questions ("did I paste a key?" vs "does anything work right now?")
 * and only the pair can distinguish a genuine exhaustion from a stale record.
 */
export function shouldPromptForKey(args: {
  leadFailureText: string | null | undefined;
  ownKeyConfigured: boolean | undefined;
  /** True when any provider (including the platform key) has served recently. */
  providerServing?: boolean;
  failedAt?: Date | string | null;
  lastProviderSuccessAt?: Date | string | null;
}): boolean {
  if (args.ownKeyConfigured) return false;
  if (!isQuotaFailure(args.leadFailureText)) return false;
  if (args.providerServing) return false;
  if (
    isStaleQuotaFailure({
      failedAt: args.failedAt,
      lastProviderSuccessAt: args.lastProviderSuccessAt,
    })
  ) {
    return false;
  }
  return true;
}

/**
 * Whether the row/panel should instead explain that the quota already recovered.
 *
 * Only ever true for a failure that WAS quota-shaped, so an ordinary
 * "no contacts found" never acquires a quota explanation it does not deserve.
 */
export function shouldShowStaleQuotaNotice(args: {
  leadFailureText: string | null | undefined;
  providerServing?: boolean;
  failedAt?: Date | string | null;
  lastProviderSuccessAt?: Date | string | null;
}): boolean {
  if (!isQuotaFailure(args.leadFailureText)) return false;
  if (args.providerServing) return true;
  return isStaleQuotaFailure({
    failedAt: args.failedAt,
    lastProviderSuccessAt: args.lastProviderSuccessAt,
  });
}
