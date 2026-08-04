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
 * Kept local because the shape is specific to this screen's stacked-form rhythm.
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
  groq: "Groq",
  cerebras: "Cerebras",
  selfhosted: "Self-hosted",
};

/**
 * Reads the ladder's audit trail so a fallback is visible after the fact.
 *
 * Shows counters rather than a live "current provider" indicator because there is no
 * such thing: the ladder decides per call, so the honest answer is a distribution over
 * recent calls, not a single state. A single-state badge would be wrong exactly when it
 * mattered — during the partial degradation this panel exists to reveal.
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

  // The procedure degrades to empty lists rather than throwing, so distinguish
  // "audit unavailable" from "nothing has run yet" — they need different actions.
  if (data && !data.available) {
    return (
      <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>
        The usage audit could not be read, so provider activity is unavailable. AI calls
        themselves are unaffected — the ladder never depends on this table.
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
          {totals.map(row => {
            const attempts = Number(row.attempts ?? 0);
            const successes = Number(row.successes ?? 0);
            const quota = Number(row.quotaRefusals ?? 0);
            const unreachable = Number(row.unreachable ?? 0);
            const avgMs = Number(row.avgMs ?? 0);
            // Any success at all is the useful signal: a provider that answered some
            // calls is working, whereas 0/N means it is effectively out of the ladder.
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
            {recent.map(row => (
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

/**
 * Settings for whichever model backend serves the app's AI features.
 *
 * Two providers are supported and the choice is the user's, because the tradeoff
 * is a real one rather than a technical detail: the Manus built-in models are fast
 * and accurate but metered per token, while the self-hosted stack is free but runs
 * at laptop speed and only works while the tunnel is up.
 *
 * The tunnel URL and model live in the database rather than in env vars because a
 * free ngrok URL changes every time the tunnel restarts; the user needs to repoint
 * the app without a redeploy.
 */
export default function SettingsPage() {
  const utils = trpc.useUtils();
  const { data, isLoading } = trpc.leadgen.settings.getAiConfig.useQuery();
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [hydrated, setHydrated] = useState(false);

  // Hydrate the inputs once from the server, then leave them under user control
  // so a background refetch cannot clobber half-typed edits.
  useEffect(() => {
    if (data && !hydrated) {
      setBaseUrl(data.baseUrl);
      setModel(data.model);
      setHydrated(true);
    }
  }, [data, hydrated]);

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
    onSuccess: saved => {
      setPublicBaseUrl(saved.publicBaseUrl);
      setDailyCap(String(saved.followupDailyCap));
      utils.leadgen.settings.getOutreachConfig.invalidate();
      toast.success("Outreach settings saved");
    },
    onError: err => toast.error(err.message),
  });

  const save = trpc.leadgen.settings.setAiConfig.useMutation({
    onSuccess: saved => {
      setBaseUrl(saved.baseUrl);
      setModel(saved.model);
      utils.leadgen.settings.getAiConfig.invalidate();
      toast.success("AI settings saved");
    },
    onError: err => toast.error(err.message),
  });

  const test = trpc.leadgen.settings.testConnection.useMutation({
    onSuccess: report => {
      if (report.ok) toast.success("Both legs reachable");
      else toast.error("Connection test found problems — see details below");
    },
    onError: err => toast.error(err.message),
  });
  const report = test.data;

  const setProvider = trpc.leadgen.settings.setAiProvider.useMutation({
    onSuccess: ({ provider }) => {
      utils.leadgen.settings.getAiConfig.invalidate();
      toast.success(
        provider === "builtin"
          ? "AI provider set to the Manus built-in model"
          : "AI provider set to your self-hosted model",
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

  const provider = data?.provider;

  const defaults = data?.defaults;
  const dirty = hydrated && (baseUrl !== (data?.baseUrl ?? "") || model !== (data?.model ?? ""));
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
        subtitle="AI provider · self-hosted stack · outreach pacing"
      />
      <p className="text-sm leading-relaxed mb-6" style={{ color: "var(--text-2)" }}>
        Leadline's AI features run on whichever provider is available, in a fixed order:
        the setting below chooses the starting point, and a call that cannot be served
        steps down the ladder rather than failing. Web search prefers your own SearXNG
        instance and falls back to hosted search only when every query to your box fails.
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
                      key: "selfhosted" as const,
                      title: "Self-hosted",
                      body: "Free to run and unlimited, but roughly 7 tokens/second on a laptop GPU, so extraction takes minutes rather than seconds. Needs your tunnel running.",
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
                  {testBuiltin.isPending ? "Checking…" : "Check built-in credits"}
                </Button>
                <span className="text-[10px] uppercase tracking-[0.14em]" style={{ color: "var(--text-3)" }}>
                  Default model: {defaults?.builtinModel}
                </span>
              </div>

              {builtinReport ? (
                <div
                  className="p-3 text-[11px] leading-relaxed"
                  style={{
                    border: "1px solid var(--border-t)",
                    borderLeft: `3px solid ${builtinReport.status === "ready" ? "var(--ok)" : "var(--err)"}`,
                    color: "var(--text-2)",
                  }}
                >
                  <span className="block mb-1.5">
                    <Badge role={builtinReport.status === "ready" ? "ok" : "err"}>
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
                If the built-in provider runs out of credits mid-run, Leadline steps down
                to the next free provider for that call rather than failing the action:
                Groq, then Cerebras, then your self-hosted model. The ladder only ever
                moves in that direction — a local model being offline will not silently
                start spending credits.
              </p>
            </>
          )}
          </div>
        </SettingsPanel>

        <SettingsPanel
          label="Provider activity"
          description="Which provider actually served your AI calls. The fallback ladder is silent by design, so this is the only place a degraded run is visible."
        >
          <AiDiagnosticsPanel />
        </SettingsPanel>

        <SettingsPanel
          label="Self-hosted AI stack"
          description="Update these if your tunnel URL changes or you pull a different model. Search tries this tunnel first no matter which provider is selected, so keeping it up keeps search free and unmetered."
        >
          <div className="space-y-5">
          {isLoading ? (
            <div className="space-y-4">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <Label htmlFor="ai-base-url" className="kv-key">
                  Tunnel base URL
                </Label>
                <Input
                  id="ai-base-url"
                  value={baseUrl}
                  onChange={e => setBaseUrl(e.target.value)}
                  placeholder={defaults?.baseUrl}
                  spellCheck={false}
                  autoComplete="off"
                  className="h-9 text-sm"
                />
                <p className="text-xs leading-relaxed" style={{ color: "var(--text-3)" }}>
                  Search is called at{" "}
                  <code className="code-t">/search/search</code> and the model at{" "}
                  <code className="code-t">/ollama/api/chat</code> under this
                  URL. Leave empty to use the default ({defaults?.baseUrl}).
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="ai-model" className="kv-key">
                  Model
                </Label>
                <Input
                  id="ai-model"
                  value={model}
                  onChange={e => setModel(e.target.value)}
                  placeholder={defaults?.model}
                  spellCheck={false}
                  autoComplete="off"
                  className="h-9 text-sm"
                />
                <p className="text-xs leading-relaxed" style={{ color: "var(--text-3)" }}>
                  Must match a model already pulled in Ollama. Leave empty to use the default (
                  {defaults?.model}).
                </p>
              </div>

              <div className="flex items-center gap-3 pt-1">
                <Button
                  onClick={() => save.mutate({ baseUrl: baseUrl.trim(), model: model.trim() })}
                  disabled={save.isPending || !dirty}
                  className="h-9 text-[10px] uppercase tracking-[0.18em]"
                >
                  {save.isPending ? "Saving…" : "Save settings"}
                </Button>
                {dirty && !save.isPending ? (
                  <Badge role="warn" glyph="●">Unsaved changes</Badge>
                ) : null}
              </div>
            </>
          )}
          </div>
        </SettingsPanel>

        <SettingsPanel
          label="Test connection"
          description="Probes search and the model separately, so you can tell which half of the stack is not answering without creating a product."
        >
          <div className="space-y-4">
          <div className="flex items-center gap-3">
            <Button
              variant="outline"
              onClick={() => test.mutate()}
              disabled={test.isPending}
              className="h-8 text-[10px] uppercase tracking-[0.18em]"
            >
              {test.isPending ? "Testing…" : "Run test"}
            </Button>
            {dirty ? (
              <Badge role="warn">Save first — the test uses stored values</Badge>
            ) : null}
          </div>

          {test.isPending ? (
            <p className="text-xs flex items-start gap-2" style={{ color: "var(--text-3)" }}>
              <Dot state="warn" pulse className="mt-1.5" />
              Waiting for your machine. The model leg can take up to two minutes on a
              cold start.
            </p>
          ) : null}

          {report ? (
            <div className="space-y-2">
              {report.legs.map(leg => (
                <div
                  key={leg.leg}
                  className="p-3 space-y-1"
                  style={{
                    border: "1px solid var(--border-t)",
                    borderLeft: `3px solid ${leg.ok ? "var(--ok)" : "var(--err)"}`,
                  }}
                >
                  <div className="flex items-center justify-between gap-3">
                    <span
                      className="text-[11px] font-bold uppercase tracking-[0.14em] flex items-center gap-2"
                      style={{ color: "var(--text)" }}
                    >
                      <Dot state={leg.ok ? "ok" : "err"} /> {leg.label}
                    </span>
                    <Badge role={leg.ok ? "ok" : "err"} glyph={leg.ok ? "✓" : "✕"}>
                      {leg.ok ? `OK · ${leg.latencyMs}ms` : "Failed"}
                    </Badge>
                  </div>
                  <p className="text-[11px] break-all" style={{ color: "var(--text-3)" }}>{leg.endpoint}</p>
                  <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-2)" }}>{leg.detail}</p>
                </div>
              ))}
              <p className="text-[11px]" style={{ color: "var(--text-3)" }}>
                Tested <code className="code-t">{report.baseUrl}</code> with model{" "}
                <code className="code-t">{report.model}</code>.
              </p>
            </div>
          ) : !test.isPending ? (
            <p className="text-[11px]" style={{ color: "var(--text-3)" }}>
              Not run in this session — no result to show rather than a passing result.
            </p>
          ) : null}
          </div>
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

        <SettingsPanel label="If generation fails">
          <div className="text-sm space-y-3 leading-relaxed" style={{ color: "var(--text-2)" }}>
          <p>
            "Local AI stack unreachable" means the app could not reach your machine. Start
            the stack with <code className="code-t">start.sh</code>, confirm SearXNG
            and Ollama respond locally, and check the tunnel URL above still matches the one
            ngrok printed.
          </p>
          <p>
            If <code className="code-t">start.sh</code> shows the local checks
            passing but the <em>public</em> ones failing, the stack is fine and only the
            tunnel is down. The usual cause is a missing ngrok authtoken — run{" "}
            <code className="code-t">ngrok config add-authtoken &lt;token&gt;</code>,
            then <code className="code-t">./stop.sh &amp;&amp; ./start.sh</code>. A
            response mentioning <code className="code-t">ERR_NGROK_3200</code> means
            the domain exists but no agent is connected to it.
          </p>
          <p style={{ borderLeft: "3px solid var(--ok)", paddingLeft: "0.75rem" }}>
            When the self-hosted provider is selected, generation is never silently handed
            to the metered built-in model — if your machine is offline, the action fails and
            tells you so.
          </p>
          </div>
        </SettingsPanel>
      </div>
    </div>
  );
}
