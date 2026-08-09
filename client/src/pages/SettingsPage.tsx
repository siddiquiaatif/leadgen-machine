import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  PageHeader,
  Panel,
  Badge,
  Dot,
  Skeleton,
} from "@/components/leadline/Terminal";
import { trpc } from "@/lib/trpc";

/**
 * One settings block: hairline panel, `// LABEL` header, optional description.
 */
function SettingsPanel({
  label,
  description,
  children,
  rule,
}: {
  label: string;
  description?: string;
  children: React.ReactNode;
  rule?: string;
}) {
  return (
    <Panel style={rule ? { borderLeft: `3px solid ${rule}` } : undefined}>
      <div className="px-4 py-3" style={{ borderBottom: "1px solid var(--border-t)" }}>
        <p className="text-[11px] font-bold uppercase tracking-[0.18em]" style={{ color: "var(--text)" }}>
          {label}
        </p>
        {description ? (
          <p className="text-xs mt-1.5 leading-relaxed" style={{ color: "var(--text-3)" }}>
            {description}
          </p>
        ) : null}
      </div>
      <div className="p-4">{children}</div>
    </Panel>
  );
}

/** Provider keys the ladder can report, in ladder order, with display names. */
const PROVIDER_LABELS: Record<string, string> = {
  builtin: "Manus built-in",
  gemini: "Gemini (free)",
  groq: "Groq (free)",
  openrouter: "OpenRouter (free)",
};

/**
 * Reads the ladder's audit trail so a fallback is visible after the fact.
 */
function AiDiagnosticsPanel() {
  const { data, isLoading, refetch, isRefetching } =
    trpc.leadgen.settings.getAiDiagnostics.useQuery();

  if (isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
      </div>
    );
  }

  if (data && !data.available) {
    return (
      <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>
        The usage audit could not be read, so provider activity is unavailable.
      </p>
    );
  }

  const totals = data?.totals ?? [];
  const recent = data?.recent ?? [];

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[10px] uppercase tracking-[0.14em]" style={{ color: "var(--text-3)" }}>
          Today · {data?.day}
        </span>
        <Button
          variant="outline"
          onClick={() => refetch()}
          disabled={isRefetching}
          className="h-7 text-[10px] uppercase tracking-[0.18em]"
        >
          {isRefetching ? "Refreshing…" : "Refresh"}
        </Button>
      </div>

      {totals.length === 0 ? (
        <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>
          No AI calls recorded today. Counters appear here as soon as a feature runs.
        </p>
      ) : (
        <div className="space-y-2">
          {totals.map((row: any) => {
            const attempts = Number(row.attempts ?? 0);
            const successes = Number(row.successes ?? 0);
            const quota = Number(row.quotaRefusals ?? 0);
            const unreachable = Number(row.unreachable ?? 0);
            const avgMs = Number(row.avgMs ?? 0);
            const healthy = successes > 0;
            return (
              <div
                key={row.provider}
                className="p-3 space-y-1.5"
                style={{
                  border: "1px solid var(--border-t)",
                  borderLeft: `3px solid ${healthy ? "var(--ok)" : "var(--err)"}`,
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="text-[11px] font-bold uppercase tracking-[0.16em] flex items-center gap-2"
                    style={{ color: "var(--text)" }}
                  >
                    <Dot state={healthy ? "ok" : "err"} />
                    {PROVIDER_LABELS[row.provider] ?? row.provider}
                  </span>
                  <Badge role={healthy ? "ok" : "err"} ghost>
                    {successes}/{attempts} ok
                  </Badge>
                </div>
                <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                  {avgMs > 0 ? `${avgMs} ms average` : "no timing recorded"}
                  {quota > 0 ? ` · ${quota} refused for quota` : ""}
                  {unreachable > 0 ? ` · ${unreachable} unreachable` : ""}
                </p>
              </div>
            );
          })}
        </div>
      )}

      {recent.length > 0 ? (
        <div className="space-y-2">
          <p className="text-[10px] uppercase tracking-[0.14em]" style={{ color: "var(--text-3)" }}>
            Recent attempts
          </p>
          <div className="space-y-1">
            {recent.map((row: any) => (
              <div
                key={row.id}
                className="flex items-center justify-between gap-3 py-1.5 text-[11px]"
                style={{ borderBottom: "1px solid var(--border-t)", color: "var(--text-2)" }}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Dot state={row.ok ? "ok" : "err"} />
                  <span className="truncate" style={{ color: "var(--text)" }}>
                    {PROVIDER_LABELS[row.provider] ?? row.provider}
                    {row.model ? ` · ${row.model}` : ""}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums" style={{ color: "var(--text-3)" }}>
                  {row.label ? `${row.label} · ` : ""}
                  {row.ms ? `${row.ms} ms` : "—"}
                  {row.createdAt ? ` · ${new Date(row.createdAt).toLocaleTimeString()}` : ""}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function SettingsPage() {
  const utils = trpc.useUtils();
  const { data, isLoading } = trpc.leadgen.settings.getAiConfig.useQuery();

  const { data: outreach } = trpc.leadgen.settings.getOutreachConfig.useQuery();
  const [publicBaseUrl, setPublicBaseUrl] = useState("");
  const [dailyCap, setDailyCap] = useState("");
  const [outreachHydrated, setOutreachHydrated] = useState(false);

  useEffect(() => {
    if (outreach && !outreachHydrated) {
      setPublicBaseUrl(outreach.publicBaseUrl);
      setDailyCap(String(outreach.followupDailyCap));
      setOutreachHydrated(true);
    }
  }, [outreach, outreachHydrated]);

  const saveOutreach = trpc.leadgen.settings.setOutreachConfig.useMutation({
    onSuccess: () => {
      utils.leadgen.settings.getOutreachConfig.invalidate();
      toast.success("Outreach settings saved");
    },
    onError: err => toast.error(err.message),
  });

  const setProvider = trpc.leadgen.settings.setAiProvider.useMutation({
    onSuccess: ({ provider }) => {
      utils.leadgen.settings.getAiConfig.invalidate();
      toast.success(
        provider === "builtin"
          ? "AI provider set to the Manus built-in model"
          : provider === "gemini"
            ? "AI provider set to Google AI Studio / Gemini (free)"
            : provider === "groq"
              ? "AI provider set to Groq (free)"
              : "AI provider set to OpenRouter (free)",
      );
    },
    onError: err => toast.error(err.message),
  });

  const testBuiltin = trpc.leadgen.settings.testBuiltin.useMutation({
    onSuccess: result => {
      if (result.status === "ready") toast.success("Built-in model responded");
      else toast.error(result.message);
    },
    onError: err => toast.error(err.message),
  });
  const builtinReport = testBuiltin.data;

  // Groq API key
  const { data: groqKeyData, refetch: refetchGroqKey } = trpc.leadgen.settings.getGroqKey.useQuery();
  const [groqKeyInput, setGroqKeyInput] = useState("");
  const [groqKeyInputDirty, setGroqKeyInputDirty] = useState(false);
  const saveGroqKey = trpc.leadgen.settings.setGroqKey.useMutation({
    onSuccess: result => {
      setGroqKeyInput("");
      setGroqKeyInputDirty(false);
      refetchGroqKey();
      toast.success(result.configured ? "Groq API key saved" : "Groq API key cleared");
    },
    onError: err => toast.error(err.message),
  });
  const clearGroqKey = trpc.leadgen.settings.setGroqKey.useMutation({
    onSuccess: () => {
      refetchGroqKey();
      toast.success("Groq API key cleared");
    },
    onError: err => toast.error(err.message),
  });
  const testGroq = trpc.leadgen.settings.testGroq.useMutation({
    onSuccess: result => {
      if (result.status === "ready") toast.success("Groq responded normally");
      else toast.error(result.message);
    },
    onError: err => toast.error(err.message),
  });
  const groqReport = testGroq.data;

  // OpenRouter API key — same shape as the Groq panel above, because both are
  // the same user question ("whose quota does this run on?") asked per provider.
  const { data: openRouterKeyData, refetch: refetchOpenRouterKey } =
    trpc.leadgen.settings.getOpenRouterKey.useQuery();
  const [openRouterKeyInput, setOpenRouterKeyInput] = useState("");
  const [openRouterKeyInputDirty, setOpenRouterKeyInputDirty] = useState(false);
  const saveOpenRouterKey = trpc.leadgen.settings.setOpenRouterKey.useMutation({
    onSuccess: result => {
      setOpenRouterKeyInput("");
      setOpenRouterKeyInputDirty(false);
      refetchOpenRouterKey();
      toast.success(result.configured ? "OpenRouter API key saved" : "OpenRouter API key cleared");
    },
    onError: err => toast.error(err.message),
  });
  const clearOpenRouterKey = trpc.leadgen.settings.setOpenRouterKey.useMutation({
    onSuccess: () => {
      refetchOpenRouterKey();
      toast.success("OpenRouter API key cleared");
    },
    onError: err => toast.error(err.message),
  });
  const testOpenRouter = trpc.leadgen.settings.testOpenRouter.useMutation({
    onSuccess: result => {
      if (result.status === "ready") toast.success("OpenRouter responded normally");
      else toast.error(result.message);
    },
    onError: err => toast.error(err.message),
  });
  const openRouterReport = testOpenRouter.data;

  // Gemini API key — same shape as the two panels above. Gemini sits at the top of
  // the free rungs because its free tier meters REQUESTS/day with tokens free,
  // whereas Groq meters TOKENS/day, and this app's calls are few but token-heavy.
  const { data: geminiKeyData, refetch: refetchGeminiKey } =
    trpc.leadgen.settings.getGeminiKey.useQuery();
  const [geminiKeyInput, setGeminiKeyInput] = useState("");
  const [geminiKeyInputDirty, setGeminiKeyInputDirty] = useState(false);
  const saveGeminiKey = trpc.leadgen.settings.setGeminiKey.useMutation({
    onSuccess: result => {
      setGeminiKeyInput("");
      setGeminiKeyInputDirty(false);
      refetchGeminiKey();
      utils.leadgen.settings.getAiConfig.invalidate();
      toast.success(result.configured ? "Gemini API key saved" : "Gemini API key cleared");
    },
    onError: err => toast.error(err.message),
  });
  const clearGeminiKey = trpc.leadgen.settings.setGeminiKey.useMutation({
    onSuccess: () => {
      refetchGeminiKey();
      utils.leadgen.settings.getAiConfig.invalidate();
      toast.success("Gemini API key cleared");
    },
    onError: err => toast.error(err.message),
  });
  const testGemini = trpc.leadgen.settings.testGemini.useMutation({
    onSuccess: result => {
      if (result.status === "ready") toast.success("Gemini responded normally");
      else toast.error(result.message);
    },
    onError: err => toast.error(err.message),
  });
  const geminiReport = testGemini.data;

  // Per-tenant usage meter. Polls slowly: this answers "how much have I used
  // today?", a question whose answer changes on the scale of minutes, so a tight
  // interval would spend quota-adjacent DB reads to show the user nothing new.
  const { data: myUsage } = trpc.leadgen.settings.getMyUsage.useQuery(undefined, {
    refetchInterval: 60_000,
  });

  // Validate-before-save. The stored-key probes (`testGroq`/`testOpenRouter`)
  // cannot answer "is the key I just pasted good?", so saving routes through
  // this first and only persists when the provider accepts the candidate.
  const validateKey = trpc.leadgen.settings.validateProviderKey.useMutation();
  const [validating, setValidating] = useState<null | "gemini" | "groq" | "openrouter">(null);

  /**
   * Validates a typed key, then saves it only if the provider accepted it.
   *
   * A quota-exhausted response still counts as valid — the key is genuine, the
   * provider is merely rate-limiting it right now — so it saves with a warning
   * rather than refusing, otherwise a user at their daily cap could never store
   * the key that will work tomorrow.
   */
  const validateThenSave = async (target: "gemini" | "groq" | "openrouter", key: string) => {
    setValidating(target);
    try {
      const verdict = await validateKey.mutateAsync({ provider: target, key });
      if (!verdict.valid) {
        toast.error(verdict.message);
        return;
      }
      if ((verdict as any).status === "quota_exhausted") toast.warning(verdict.message);
      if (target === "gemini") saveGeminiKey.mutate({ key });
      else if (target === "groq") saveGroqKey.mutate({ key });
      else saveOpenRouterKey.mutate({ key });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not validate the key.");
    } finally {
      setValidating(null);
    }
  };

  const provider = data?.provider;

  const capNumber = Number(dailyCap);
  const capValid = dailyCap.trim() !== "" && Number.isInteger(capNumber) && capNumber >= 0 && capNumber <= 5000;
  const outreachDirty =
    outreachHydrated &&
    (publicBaseUrl !== (outreach?.publicBaseUrl ?? "") ||
      dailyCap !== String(outreach?.followupDailyCap ?? ""));

  return (
    <div className="container py-6 sm:py-8 max-w-3xl">
      <PageHeader
        eyebrow="Configuration"
        title="Settings"
        subtitle="AI provider · outreach pacing"
      />
      <p className="text-sm leading-relaxed mb-6" style={{ color: "var(--text-2)" }}>
        Leadline's AI features run on whichever provider is available, in a fixed order:
        the setting below chooses the starting point, and a call that cannot be served
        steps down the ladder rather than failing. No local model or tunnel required —
        Gemini, Groq and OpenRouter are all free hosted providers.
      </p>

      <div className="space-y-4">
        <SettingsPanel
          label="AI provider"
          description="Which language model runs discovery, research, enrichment, extraction and outreach copy."
        >
          <div className="space-y-4">
          {isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-24 w-full" />
              <p className="text-[10px] uppercase tracking-[0.18em]" style={{ color: "var(--text-3)" }}>
                Reading stored configuration…
              </p>
            </div>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                {(
                  [
                    {
                      key: "builtin" as const,
                      title: "Manus built-in",
                      body: "Fast and accurate, and the only path that can enforce a JSON schema. Charged per token against your Manus credits — on the dev preview as well as the live site.",
                    },
                    {
                      key: "groq" as const,
                      title: "Groq (free)",
                      body: "Free hosted AI — fast, no setup required. Falls back to OpenRouter automatically when unavailable. Recommended default for most users.",
                    },
                    {
                      key: "gemini" as const,
                      title: "Gemini (free)",
                      body: "Google AI Studio's free tier. Meters requests per day with tokens free of charge, so it handles this app's large evidence payloads far better than a token-capped tier. Needs a key from a project with no billing account attached.",
                    },
                  ]
                ).map(option => {
                  const active = provider === option.key;
                  return (
                    <button
                      key={option.key}
                      type="button"
                      onClick={() => setProvider.mutate({ provider: option.key })}
                      disabled={setProvider.isPending || active}
                      aria-pressed={active}
                      className="text-left p-3 space-y-1.5 transition-colors duration-150 press-t disabled:cursor-default"
                      style={{
                        border: "1px solid var(--border-t)",
                        borderLeft: active ? "3px solid var(--ok)" : "1px solid var(--border-t)",
                        background: active ? "var(--surface-2)" : "transparent",
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="text-[11px] font-bold uppercase tracking-[0.16em] flex items-center gap-2"
                          style={{ color: "var(--text)" }}
                        >
                          <Dot state={active ? "ok" : "off"} /> {option.title}
                        </span>
                        {active ? (
                          <Badge role="ok" glyph="●">Active</Badge>
                        ) : (
                          <Badge role="muted" ghost>Standby</Badge>
                        )}
                      </div>
                      <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                        {option.body}
                      </p>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-3">
                <Button
                  variant="outline"
                  onClick={() => testBuiltin.mutate()}
                  disabled={testBuiltin.isPending}
                  className="h-8 text-[10px] uppercase tracking-[0.18em]"
                >
                  {testBuiltin.isPending ? "Testing…" : "Test built-in"}
                </Button>
              </div>

              {builtinReport ? (
                <div
                  className="p-3 space-y-1"
                  style={{
                    border: "1px solid var(--border-t)",
                    borderLeft: `3px solid ${builtinReport.status === "ready" ? "var(--ok)" : "var(--err)"}`,
                  }}
                >
                  <span
                    className="text-[11px] font-bold uppercase tracking-[0.16em] flex items-center gap-2"
                    style={{ color: "var(--text)" }}
                  >
                    <Dot state={builtinReport.status === "ready" ? "ok" : "err"} />
                    Built-in ·{" "}
                    <Badge role={builtinReport.status === "ready" ? "ok" : builtinReport.status === "quota_exhausted" ? "warn" : "err"}>
                      {builtinReport.status === "ready"
                        ? "Ready"
                        : builtinReport.status === "quota_exhausted"
                          ? "No credits"
                          : "Error"}
                    </Badge>
                  </span>
                  {builtinReport.message}
                </div>
              ) : null}
              <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>
                If a provider cannot serve a call, Leadline steps down to the next free
                provider for that call rather than failing the action: Gemini, then Groq,
                then OpenRouter. No local model or tunnel required. The ladder only ever
                moves in that direction — a free provider being unavailable will not
                silently start spending credits.
              </p>
            </>
          )}
          </div>
        </SettingsPanel>

        <SettingsPanel
          label="Gemini API key"
          description="Enter a Google AI Studio key to run the top free rung on your own quota. Its free tier meters requests per day rather than tokens, which suits this app's large evidence payloads."
        >
          <div className="space-y-4">
            {geminiKeyData?.configured ? (
              <div
                className="flex items-center justify-between gap-3 px-3 py-2"
                style={{ border: "1px solid var(--border-t)", borderLeft: "3px solid var(--ok)" }}
              >
                <span className="flex flex-col gap-0.5">
                  <span className="text-[11px] font-mono" style={{ color: "var(--text-2)" }}>
                    {geminiKeyData.masked}
                  </span>
                  <span className="text-[10px]" style={{ color: "var(--text-3)" }}>
                    {geminiKeyData.ownKey
                      ? "Your own key — calls run on your quota."
                      : "Platform-supplied key. Add your own above to run on your own quota."}
                  </span>
                </span>
                {geminiKeyData.ownKey ? (
                  <button
                    type="button"
                    onClick={() => clearGeminiKey.mutate({ key: "" })}
                    disabled={clearGeminiKey.isPending}
                    className="text-[10px] uppercase tracking-[0.16em] press-t"
                    style={{ color: "var(--err)" }}
                  >
                    {clearGeminiKey.isPending ? "Clearing…" : "Clear"}
                  </button>
                ) : null}
              </div>
            ) : (
              <p className="text-[11px]" style={{ color: "var(--text-3)" }}>
                No Gemini key available — neither yours nor a platform key. The ladder will skip Gemini and start at Groq.
              </p>
            )}
            <div className="flex gap-2">
              <input
                type="password"
                placeholder="AIza…"
                value={geminiKeyInput}
                onChange={e => { setGeminiKeyInput(e.target.value); setGeminiKeyInputDirty(true); }}
                autoComplete="new-password"
                spellCheck={false}
                className="flex-1 h-9 px-3 text-sm font-mono bg-transparent"
                style={{ border: "1px solid var(--border-t)", color: "var(--text)" }}
              />
              <Button
                onClick={() => validateThenSave("gemini", geminiKeyInput.trim())}
                disabled={saveGeminiKey.isPending || validating === "gemini" || !geminiKeyInputDirty || !geminiKeyInput.trim()}
                className="h-9 text-[10px] uppercase tracking-[0.18em]"
              >
                {validating === "gemini" ? "Verifying…" : saveGeminiKey.isPending ? "Saving…" : "Verify & save"}
              </Button>
            </div>
            <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>
              The key is probed with a real completion before it is stored, not just a
              model list — a key can list models successfully and still be unable to
              answer a single request, so only a completion proves it works.
            </p>
            <div className="flex items-center gap-3">
              <Button
                variant="outline"
                onClick={() => testGemini.mutate()}
                disabled={testGemini.isPending}
                className="h-8 text-[10px] uppercase tracking-[0.18em]"
              >
                {testGemini.isPending ? "Testing…" : "Test Gemini"}
              </Button>
            </div>
            {geminiReport ? (
              <div
                className="p-3 space-y-1"
                style={{
                  border: "1px solid var(--border-t)",
                  borderLeft: `3px solid ${geminiReport.status === "ready" ? "var(--ok)" : geminiReport.status === "quota_exhausted" ? "var(--warn)" : "var(--err)"}`,
                }}
              >
                <span
                  className="text-[11px] font-bold uppercase tracking-[0.16em] flex items-center gap-2"
                  style={{ color: "var(--text)" }}
                >
                  <Dot state={geminiReport.status === "ready" ? "ok" : geminiReport.status === "quota_exhausted" ? "warn" : "err"} />
                  Gemini ·{" "}
                  <Badge
                    role={geminiReport.status === "ready" ? "ok" : geminiReport.status === "quota_exhausted" ? "warn" : "err"}
                  >
                    {geminiReport.status === "ready"
                      ? "Ready"
                      : geminiReport.status === "quota_exhausted"
                        ? "Quota exhausted"
                        : geminiReport.status === "no_key"
                          ? "No key"
                          : "Error"}
                  </Badge>
                </span>
                <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-2)" }}>{geminiReport.message}</p>
              </div>
            ) : null}
            <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>
              Get a free key at{" "}
              <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer" className="underline" style={{ color: "var(--text-2)" }}>
                aistudio.google.com/apikey
              </a>
              . Create it on a project with no billing account attached — a project on
              prepaid billing with no credits refuses every request, and that refusal
              does not reset with the daily clock. Web-search grounding is deliberately
              not enabled, since it is metered and Leadline already retrieves pages free.
            </p>
          </div>
        </SettingsPanel>

        <SettingsPanel
          label="Groq API key"
          description="Enter your own Groq API key to use the Groq free tier as the primary fallback provider. Get a free key at console.groq.com."
        >
          <div className="space-y-4">
            {groqKeyData?.configured ? (
              <div
                className="flex items-center justify-between gap-3 px-3 py-2"
                style={{ border: "1px solid var(--border-t)", borderLeft: "3px solid var(--ok)" }}
              >
                <span className="flex flex-col gap-0.5">
                  <span className="text-[11px] font-mono" style={{ color: "var(--text-2)" }}>
                    {groqKeyData.masked}
                  </span>
                  <span className="text-[10px]" style={{ color: "var(--text-3)" }}>
                    {groqKeyData.ownKey
                      ? "Your own key — calls run on your quota."
                      : "Platform-supplied key. Add your own above to run on your own quota."}
                  </span>
                </span>
                {groqKeyData.ownKey ? (
                  <button
                    type="button"
                    onClick={() => clearGroqKey.mutate({ key: "" })}
                    disabled={clearGroqKey.isPending}
                    className="text-[10px] uppercase tracking-[0.16em] press-t"
                    style={{ color: "var(--err)" }}
                  >
                    {clearGroqKey.isPending ? "Clearing…" : "Clear"}
                  </button>
                ) : null}
              </div>
            ) : (
              <p className="text-[11px]" style={{ color: "var(--text-3)" }}>
                No Groq API key saved. The ladder will use the environment key if one is set, or skip Groq entirely.
              </p>
            )}
            <div className="flex gap-2">
              <input
                type="password"
                placeholder="gsk_…"
                value={groqKeyInput}
                onChange={e => { setGroqKeyInput(e.target.value); setGroqKeyInputDirty(true); }}
                autoComplete="new-password"
                spellCheck={false}
                className="flex-1 h-9 px-3 text-sm font-mono bg-transparent"
                style={{ border: "1px solid var(--border-t)", color: "var(--text)" }}
              />
              <Button
                onClick={() => validateThenSave("groq", groqKeyInput.trim())}
                disabled={saveGroqKey.isPending || validating === "groq" || !groqKeyInputDirty || !groqKeyInput.trim()}
                className="h-9 text-[10px] uppercase tracking-[0.18em]"
              >
                {validating === "groq" ? "Verifying…" : saveGroqKey.isPending ? "Saving…" : "Verify & save"}
              </Button>
            </div>
            <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>
              The key is probed against the provider before it is stored, so an invalid key is never saved.
            </p>
            <div className="flex items-center gap-3">
              <Button
                variant="outline"
                onClick={() => testGroq.mutate()}
                disabled={testGroq.isPending}
                className="h-8 text-[10px] uppercase tracking-[0.18em]"
              >
                {testGroq.isPending ? "Testing…" : "Test Groq"}
              </Button>
            </div>
            {groqReport ? (
              <div
                className="p-3 space-y-1"
                style={{
                  border: "1px solid var(--border-t)",
                  borderLeft: `3px solid ${groqReport.status === "ready" ? "var(--ok)" : groqReport.status === "quota_exhausted" ? "var(--warn)" : "var(--err)"}`,
                }}
              >
                <span
                  className="text-[11px] font-bold uppercase tracking-[0.16em] flex items-center gap-2"
                  style={{ color: "var(--text)" }}
                >
                  <Dot state={groqReport.status === "ready" ? "ok" : groqReport.status === "quota_exhausted" ? "warn" : "err"} />
                  Groq ·{" "}
                  <Badge
                    role={groqReport.status === "ready" ? "ok" : groqReport.status === "quota_exhausted" ? "warn" : "err"}
                  >
                    {groqReport.status === "ready"
                      ? "Ready"
                      : groqReport.status === "quota_exhausted"
                        ? "Quota exhausted"
                        : groqReport.status === "no_key"
                          ? "No key"
                          : "Error"}
                  </Badge>
                </span>
                <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-2)" }}>{groqReport.message}</p>
              </div>
            ) : null}
            <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>
              Get a free Groq API key at{" "}
              <a href="https://console.groq.com" target="_blank" rel="noopener noreferrer" className="underline" style={{ color: "var(--text-2)" }}>
                console.groq.com
              </a>
              . The key is stored in your account settings and never shared.
            </p>
          </div>
        </SettingsPanel>

        <SettingsPanel
          label="OpenRouter API key"
          description="Enter your own OpenRouter key so the fallback rung runs on your quota instead of the shared platform key. Get a free key at openrouter.ai."
        >
          <div className="space-y-4">
            {openRouterKeyData?.configured ? (
              <div
                className="flex items-center justify-between gap-3 px-3 py-2"
                style={{ border: "1px solid var(--border-t)", borderLeft: "3px solid var(--ok)" }}
              >
                <span className="flex flex-col gap-0.5">
                  <span className="text-[11px] font-mono" style={{ color: "var(--text-2)" }}>
                    {openRouterKeyData.masked}
                  </span>
                  <span className="text-[10px]" style={{ color: "var(--text-3)" }}>
                    {openRouterKeyData.ownKey
                      ? "Your own key — calls run on your quota."
                      : "Platform-supplied key. Add your own above to run on your own quota."}
                  </span>
                </span>
                {openRouterKeyData.ownKey ? (
                  <button
                    type="button"
                    onClick={() => clearOpenRouterKey.mutate({ key: "" })}
                    disabled={clearOpenRouterKey.isPending}
                    className="text-[10px] uppercase tracking-[0.16em] press-t"
                    style={{ color: "var(--err)" }}
                  >
                    {clearOpenRouterKey.isPending ? "Clearing…" : "Clear"}
                  </button>
                ) : null}
              </div>
            ) : (
              <p className="text-[11px]" style={{ color: "var(--text-3)" }}>
                No OpenRouter API key saved. The ladder will use the shared platform key if one is set, or skip OpenRouter entirely.
              </p>
            )}
            <div className="flex gap-2">
              <input
                type="password"
                placeholder="sk-or-v1-…"
                value={openRouterKeyInput}
                onChange={e => { setOpenRouterKeyInput(e.target.value); setOpenRouterKeyInputDirty(true); }}
                autoComplete="new-password"
                spellCheck={false}
                className="flex-1 h-9 px-3 text-sm font-mono bg-transparent"
                style={{ border: "1px solid var(--border-t)", color: "var(--text)" }}
              />
              <Button
                onClick={() => validateThenSave("openrouter", openRouterKeyInput.trim())}
                disabled={saveOpenRouterKey.isPending || validating === "openrouter" || !openRouterKeyInputDirty || !openRouterKeyInput.trim()}
                className="h-9 text-[10px] uppercase tracking-[0.18em]"
              >
                {validating === "openrouter" ? "Verifying…" : saveOpenRouterKey.isPending ? "Saving…" : "Verify & save"}
              </Button>
            </div>
            <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>
              The key is probed against the provider before it is stored, so an invalid key is never saved.
            </p>
            <div className="flex items-center gap-3">
              <Button
                variant="outline"
                onClick={() => testOpenRouter.mutate()}
                disabled={testOpenRouter.isPending}
                className="h-8 text-[10px] uppercase tracking-[0.18em]"
              >
                {testOpenRouter.isPending ? "Testing…" : "Test OpenRouter"}
              </Button>
            </div>
            {openRouterReport ? (
              <div
                className="p-3 space-y-1"
                style={{
                  border: "1px solid var(--border-t)",
                  borderLeft: `3px solid ${openRouterReport.status === "ready" ? "var(--ok)" : openRouterReport.status === "quota_exhausted" ? "var(--warn)" : "var(--err)"}`,
                }}
              >
                <span
                  className="text-[11px] font-bold uppercase tracking-[0.16em] flex items-center gap-2"
                  style={{ color: "var(--text)" }}
                >
                  <Dot state={openRouterReport.status === "ready" ? "ok" : openRouterReport.status === "quota_exhausted" ? "warn" : "err"} />
                  OpenRouter ·{" "}
                  <Badge
                    role={openRouterReport.status === "ready" ? "ok" : openRouterReport.status === "quota_exhausted" ? "warn" : "err"}
                  >
                    {openRouterReport.status === "ready"
                      ? "Ready"
                      : openRouterReport.status === "quota_exhausted"
                        ? "Rate limited"
                        : openRouterReport.status === "no_key"
                          ? "No key"
                          : "Error"}
                  </Badge>
                </span>
                <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-2)" }}>{openRouterReport.message}</p>
              </div>
            ) : null}
            <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>
              Get a free OpenRouter API key at{" "}
              <a href="https://openrouter.ai/keys" target="_blank" rel="noopener noreferrer" className="underline" style={{ color: "var(--text-2)" }}>
                openrouter.ai/keys
              </a>
              . The key is encrypted, scoped to your account, and never shared with other users.
            </p>
          </div>
        </SettingsPanel>

        <SettingsPanel
          label="Your AI usage"
          description="AI calls made on your account today, and the last seven days. This counts only your own activity — not other users, and not platform background jobs."
        >
          {!myUsage ? (
            <p className="text-[11px]" style={{ color: "var(--text-3)" }}>Loading usage…</p>
          ) : myUsage.weekTotals.attempts === 0 ? (
            <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>
              No AI calls recorded on your account in the last seven days. Usage appears here once you research a
              lead or extract verified info.
            </p>
          ) : (
            <div className="space-y-5">
              <div className="grid grid-cols-3 gap-3">
                {[
                  { label: "Calls today", value: myUsage.todayTotals.attempts },
                  { label: "Succeeded", value: myUsage.todayTotals.successes },
                  { label: "Quota refused", value: myUsage.todayTotals.quotaRefusals },
                ].map(stat => (
                  <div key={stat.label} className="p-3" style={{ border: "1px solid var(--border-t)" }}>
                    <span className="block text-[10px] uppercase tracking-[0.16em]" style={{ color: "var(--text-3)" }}>
                      {stat.label}
                    </span>
                    <span className="block text-xl font-bold tabular-nums" style={{ color: "var(--text)" }}>
                      {stat.value}
                    </span>
                  </div>
                ))}
              </div>

              {myUsage.providers.length > 0 ? (
                <div className="space-y-2">
                  <span className="block text-[10px] uppercase tracking-[0.16em]" style={{ color: "var(--text-3)" }}>
                    Today by provider
                  </span>
                  {myUsage.providers.map((p: any) => (
                    <div
                      key={p.provider}
                      className="flex items-center justify-between gap-3 p-2 text-[11px]"
                      style={{ border: "1px solid var(--border-t)", color: "var(--text-2)" }}
                    >
                      <span className="font-bold uppercase tracking-[0.14em]" style={{ color: "var(--text)" }}>
                        {p.provider}
                      </span>
                      <span className="tabular-nums">
                        {p.successes}/{p.attempts} ok
                        {p.quotaRefusals > 0 ? ` · ${p.quotaRefusals} quota-refused` : ""}
                        {p.avgMs > 0 ? ` · ${p.avgMs}ms avg` : ""}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}

              <div className="space-y-2">
                <span className="block text-[10px] uppercase tracking-[0.16em]" style={{ color: "var(--text-3)" }}>
                  Last 7 days · {myUsage.weekTotals.attempts} calls
                </span>
                <div className="flex items-end gap-1" style={{ height: 48 }}>
                  {myUsage.trend.map((d: any) => {
                    const peak = Math.max(...myUsage.trend.map((t: any) => t.attempts), 1);
                    // Floor at 2px so a day with a single call is still visibly
                    // distinct from a day with none.
                    const h = d.attempts === 0 ? 2 : Math.max(4, Math.round((d.attempts / peak) * 44));
                    return (
                      <div key={d.day} className="flex-1 flex flex-col items-center gap-1" title={`${d.day}: ${d.attempts} calls`}>
                        <div
                          className="w-full"
                          style={{
                            height: h,
                            background: d.quotaRefusals > 0 ? "var(--warn)" : "var(--accent-t)",
                            opacity: d.attempts === 0 ? 0.3 : 1,
                          }}
                        />
                        <span className="text-[9px] tabular-nums" style={{ color: "var(--text-3)" }}>
                          {d.day.slice(8)}
                        </span>
                      </div>
                    );
                  })}
                </div>
                {myUsage.weekTotals.quotaRefusals > 0 ? (
                  <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>
                    Amber bars mark days where a provider refused calls for quota. Adding your own key above moves
                    that day's work onto your quota instead of the shared platform key.
                  </p>
                ) : null}
              </div>
            </div>
          )}
        </SettingsPanel>

        <SettingsPanel
          label="Provider activity"
          description="Which provider actually served your AI calls. The fallback ladder is silent by design, so this is the only place a degraded run is visible."
        >
          <AiDiagnosticsPanel />
        </SettingsPanel>

        <SettingsPanel
          label="Outreach compliance &amp; pacing"
          description="Where opt-out links point, and how many follow-ups may leave per day."
          rule="var(--warn)"
        >
          <div className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="public-base-url" className="kv-key">
              Public base URL
            </Label>
            <Input
              id="public-base-url"
              value={publicBaseUrl}
              onChange={e => setPublicBaseUrl(e.target.value)}
              placeholder={outreach?.defaults.publicBaseUrl}
              spellCheck={false}
              autoComplete="off"
              className="h-9 text-sm"
            />
            <p className="text-xs leading-relaxed" style={{ color: "var(--text-3)" }}>
              Every outreach email carries an unsubscribe link on this domain. It must be a
              URL recipients can reach from outside — if it is wrong, opt-out links break
              silently and only the recipient finds out. Leave empty to use{" "}
              <code className="code-t">{outreach?.defaults.publicBaseUrl}</code>.
            </p>
            {outreach && !outreach.hostCheck.matches ? (
              <div
                className="px-3 py-2 text-xs leading-relaxed"
                style={{
                  borderLeft: "3px solid var(--warn)",
                  background: "var(--surface-2)",
                  color: "var(--text-2)",
                }}
              >
                <Badge role="warn" glyph="!">Host mismatch</Badge>
                <span className="ml-2">
                  Opt-out links are being built for{" "}
                  <code className="code-t">{outreach.hostCheck.configuredHost}</code> but you are
                  reaching this app on{" "}
                  <code className="code-t">{outreach.hostCheck.requestHost}</code>. That is normal
                  in a preview or behind a proxy. It is a real problem if the published domain was
                  rebound — every unsubscribe link would 404 without any error on this side.
                </span>
              </div>
            ) : null}
          </div>
          <div className="space-y-2">
            <Label htmlFor="followup-cap" className="kv-key">
              Follow-up emails per day
            </Label>
            <Input
              id="followup-cap"
              type="number"
              min={0}
              max={5000}
              value={dailyCap}
              onChange={e => setDailyCap(e.target.value)}
              spellCheck={false}
              autoComplete="off"
              className="max-w-[10rem] h-9 text-sm tabular-nums"
            />
            <p className="text-xs leading-relaxed" style={{ color: "var(--text-3)" }}>
              The scheduled sender stops once this many follow-ups have gone out in a UTC
              day; the rest stay pending and go out on the next run. Sends are also spaced a
              few seconds apart rather than fired back-to-back. Set to 0 to remove the
              ceiling — not recommended on a new domain. Default is{" "}
              {outreach?.defaults.followupDailyCap}.
            </p>
          </div>
          <div className="flex items-center gap-3 pt-1">
            <Button
              onClick={() =>
                saveOutreach.mutate({
                  publicBaseUrl: publicBaseUrl.trim(),
                  followupDailyCap: capNumber,
                })
              }
              disabled={saveOutreach.isPending || !outreachDirty || !capValid}
              className="h-9 text-[10px] uppercase tracking-[0.18em]"
            >
              {saveOutreach.isPending ? "Saving…" : "Save outreach settings"}
            </Button>
            {!capValid && dailyCap.trim() !== "" ? (
              <Badge role="err" glyph="✕">Cap must be 0–5000</Badge>
            ) : outreachDirty && !saveOutreach.isPending ? (
              <Badge role="warn" glyph="●">Unsaved changes</Badge>
            ) : null}
          </div>
          </div>
        </SettingsPanel>
      </div>
    </div>
  );
}
