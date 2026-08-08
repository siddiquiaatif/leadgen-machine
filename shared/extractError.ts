/**
 * Reads the stored error message off a failed `verifiedExtract` payload.
 *
 * Lives in `shared/` rather than beside one page because both the lead detail
 * view and the leads table need it: the table previously had no per-lead error
 * to inspect, so it fell back to a day-wide refusal counter and showed an
 * "add your API key" prompt on every failed row once any refusal occurred.
 */
export function parseVerifiedExtractError(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as unknown;
    if (p && typeof p === "object" && typeof (p as { error?: unknown }).error === "string") {
      return (p as { error: string }).error;
    }
    return null;
  } catch {
    return null;
  }
}
