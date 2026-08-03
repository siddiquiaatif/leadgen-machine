import { useEffect, useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Timer,
  XCircle,
} from "lucide-react";

type Route = { provider: string; model: string };

const TASK_COPY: Record<string, { title: string; blurb: string }> = {
  research: {
    title: "Research",
    blurb:
      "Web-search passes that gather evidence about a company. Requires a model that can search; models without it are skipped automatically.",
  },
  extraction: {
    title: "Extraction",
    blurb:
      "Turning gathered notes into strict JSON. Faithfulness matters most here, so the lowest-hallucination model leads by default.",
  },
  scoring: {
    title: "Scoring",
    blurb: "Fit judgement against your ideal customer profile.",
  },
  outreach: {
    title: "Outreach",
    blurb: "Writing and revising personalised messages.",
  },
};

const routeKey = (r: Route) => `${r.provider}:${r.model}`;

const RUNG_COPY: Record<string, { label: string; blurb: string }> = {
  cache: {
    label: "Cache",
    blurb: "Served from an earlier research run on the same company. Costs nothing.",
  },
  "retrieve-then-prompt": {
    label: "Retrieve → prompt",
    blurb: "We fetch ranked sources, then one model pass reads them.",
  },
  "retrieve-then-prompt-8b": {
    label: "Retrieve → prompt (8B pre-filter)",
    blurb:
      "The same sources, read first by a small model with its own larger daily quota. Answers that do not cite the sources are escalated.",
  },
  "provider-side": {
    label: "Provider-side search",
    blurb:
      "The model runs and refines its own searches. Measured at 353k tokens per call on average against a 200k daily pool, so it is opt-in rather than an automatic fallback.",
  },
};

// Chain order, cheapest first, so the table reads as the path a query takes.
const RUNG_ORDER = [
  "cache",
  "retrieve-then-prompt-8b",
  "retrieve-then-prompt",
  "provider-side",
];

const compact = (n: number) =>
  n >= 1_000_000
    ? `${(n / 1_000_000).toFixed(1)}M`
    : n >= 1_000
      ? `${(n / 1_000).toFixed(1)}k`
      : String(n);

/**
 * Measured grounding spend, per rung.
 *
 * Tokens lead and searches follow, deliberately: the two budgets deplete at
 * very different rates, and a call-count-only view would show ample headroom
 * on the exact day the token quota ran dry.
 */
function GroundingUsagePanel() {
  const { data, isLoading } = trpc.aiProviders.groundingUsage.useQuery();

  const rows = (data?.rungs ?? [])
    .slice()
    .sort((a, b) => RUNG_ORDER.indexOf(a.rung) - RUNG_ORDER.indexOf(b.rung));
  const totalCalls = rows.reduce((n, r) => n + r.calls, 0);

  return (
    <section className="space-y-4">
      <div>
        <h2 className="font-mono-label text-xs text-muted-foreground">
          Measured grounding cost{data ? ` — last ${data.days} days` : ""}
        </h2>
        <p className="text-xs text-muted-foreground mt-2 max-w-2xl leading-relaxed">
          Every grounding attempt records what it spent, so routing and infrastructure decisions
          rest on observed cost rather than projections. Tokens are shown first because they are
          the budget that runs out first: provider-side search averaged 353,097 tokens per call over
          measured traffic against a 200k daily allowance — enough for one call to exhaust the day —
          while the same question costs a single search credit. That reading is why provider-side is
          now opt-in rather than an automatic fallback.
        </p>
      </div>

      {isLoading ? (
        <div className="border border-border p-4 flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading measurements…
        </div>
      ) : totalCalls === 0 ? (
        <div className="border border-border border-dashed p-6 text-center">
          <p className="text-xs text-muted-foreground leading-relaxed max-w-md mx-auto">
            No grounded research recorded yet. Figures appear here as soon as leads are researched;
            until then there is nothing measured to report, and anything shown would be a guess.
          </p>
        </div>
      ) : (
        <>
          <div className="border border-border overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border text-left">
                  <th className="font-mono-label text-[9px] text-muted-foreground p-3">Rung</th>
                  <th className="font-mono-label text-[9px] text-muted-foreground p-3 text-right">Tokens</th>
                  <th className="font-mono-label text-[9px] text-muted-foreground p-3 text-right">Calls</th>
                  <th className="font-mono-label text-[9px] text-muted-foreground p-3 text-right">Credits</th>
                  <th className="font-mono-label text-[9px] text-muted-foreground p-3 text-right">Avg tokens</th>
                  <th className="font-mono-label text-[9px] text-muted-foreground p-3 text-right">Avg time</th>
                  <th className="font-mono-label text-[9px] text-muted-foreground p-3 text-right">Failed</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => {
                  const copy = RUNG_COPY[r.rung] ?? { label: r.rung, blurb: "" };
                  const failed = r.calls - r.successes;
                  return (
                    <tr key={r.rung} className="border-b border-border last:border-0 align-top">
                      <td className="p-3">
                        <div className="font-medium">{copy.label}</div>
                        <div className="text-[10px] text-muted-foreground mt-0.5 leading-relaxed max-w-xs">
                          {copy.blurb}
                        </div>
                      </td>
                      <td className="p-3 text-right font-mono-label tabular-nums">{compact(r.tokens)}</td>
                      <td className="p-3 text-right font-mono-label tabular-nums">{r.calls}</td>
                      <td className="p-3 text-right font-mono-label tabular-nums">{r.credits}</td>
                      <td className="p-3 text-right font-mono-label tabular-nums">
                        {r.successes > 0 ? compact(Math.round(r.tokens / r.successes)) : "—"}
                      </td>
                      <td className="p-3 text-right font-mono-label tabular-nums">
                        {r.avgMs > 0 ? `${(r.avgMs / 1000).toFixed(1)}s` : "—"}
                      </td>
                      <td className="p-3 text-right font-mono-label tabular-nums">
                        {failed > 0 ? (
                          <span className="text-destructive">{failed}</span>
                        ) : (
                          "0"
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {data ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="border border-border p-4">
                <div className="font-mono-label text-[9px] text-muted-foreground">Cache hit rate</div>
                <div className="text-xl mt-1 tabular-nums">
                  {(data.cache.hitRate * 100).toFixed(0)}%
                </div>
                <div className="text-[10px] text-muted-foreground mt-1 leading-relaxed">
                  {data.cache.hits} hit(s) against {data.cache.misses} real research pass(es).
                </div>
              </div>
              <div className="border border-border p-4">
                <div className="font-mono-label text-[9px] text-muted-foreground">Tokens saved by cache</div>
                <div className="text-xl mt-1 tabular-nums">{compact(data.cache.tokensSaved)}</div>
                <div className="text-[10px] text-muted-foreground mt-1 leading-relaxed">
                  Estimated as hits × {compact(data.cache.avgTokensPerMiss)} average tokens per real
                  pass in this window.
                </div>
              </div>
              <div className="border border-border p-4">
                <div className="font-mono-label text-[9px] text-muted-foreground">Cached companies</div>
                <div className="text-xl mt-1 tabular-nums">{data.cacheTable.entries}</div>
                <div className="text-[10px] text-muted-foreground mt-1 leading-relaxed">
                  Reused {data.cacheTable.hits} time(s) since first researched.
                </div>
              </div>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

export default function AiProvidersPage() {
  const utils = trpc.useUtils();
  const { data, isLoading, error } = trpc.aiProviders.status.useQuery();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [testing, setTesting] = useState<string | null>(null);
  const [results, setResults] = useState<
    Record<string, { ok: boolean; detail: string; latencyMs: number }>
  >({});

  // Seed the pickers from whatever is currently in effect, so the page opens
  // showing the live configuration rather than an empty form.
  useEffect(() => {
    if (!data) return;
    const seeded: Record<string, string> = {};
    for (const task of data.tasks) {
      const chosen = data.preferences[task]?.[0] ?? data.effectiveRoutes[task]?.[0];
      if (chosen) seeded[task] = routeKey(chosen);
    }
    setDraft(seeded);
  }, [data]);

  const savePrefs = trpc.aiProviders.setPreferences.useMutation({
    onSuccess: () => {
      toast.success("Routing updated");
      void utils.aiProviders.status.invalidate();
    },
    onError: e => toast.error(e.message),
  });

  const testRoute = trpc.aiProviders.testRoute.useMutation();

  const dirty = useMemo(() => {
    if (!data) return false;
    return data.tasks.some(task => {
      const current = data.preferences[task]?.[0];
      const currentKey = current ? routeKey(current) : undefined;
      const effectiveKey = data.effectiveRoutes[task]?.[0]
        ? routeKey(data.effectiveRoutes[task][0])
        : undefined;
      return draft[task] !== (currentKey ?? effectiveKey);
    });
  }, [data, draft]);

  const handleSave = () => {
    if (!data) return;
    const preferences: Record<string, Route[]> = {};
    for (const task of data.tasks) {
      const key = draft[task];
      if (!key) continue;
      const match = data.options.find(o => routeKey(o.route) === key);
      if (match) preferences[task] = [match.route];
    }
    savePrefs.mutate({ preferences } as never);
  };

  const handleTest = async (route: Route) => {
    const key = routeKey(route);
    setTesting(key);
    try {
      const res = await testRoute.mutateAsync({ route } as never);
      setResults(prev => ({
        ...prev,
        [key]: {
          ok: res.ok,
          detail: res.ok ? (res.reply || "responded") : res.error,
          latencyMs: res.latencyMs,
        },
      }));
      if (res.ok) toast.success(`${route.model} responded in ${res.latencyMs}ms`);
      else toast.error(`${route.model} failed`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Test failed");
    } finally {
      setTesting(null);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="border border-border p-6">
        <h1 className="swiss-heading text-2xl mb-2">AI Providers</h1>
        <p className="text-sm text-muted-foreground">
          {error.data?.code === "FORBIDDEN" || error.data?.code === "UNAUTHORIZED"
            ? "This page is restricted to the workspace owner."
            : error.message}
        </p>
      </div>
    );
  }

  if (!data) return null;

  const keyedProviders = data.providers.filter(p => p.hasKey).length;

  return (
    <div className="space-y-8 max-w-5xl">
      <header className="border-b border-border pb-5">
        <div className="flex items-start gap-3">
          <span className="swiss-square mt-2" />
          <div className="min-w-0">
            <h1 className="swiss-heading text-3xl">AI Providers</h1>
            <p className="text-sm text-muted-foreground mt-2 max-w-2xl leading-relaxed">
              Every AI pass in the pipeline runs through a routing layer. It picks the first
              provider that has a key, is not rate-limited, and can actually do what the pass
              needs, then falls through to the next one on failure. Free providers lead the
              chains so the paid Manus balance is only spent when nothing free is available.
            </p>
            <p className="font-mono-label text-[10px] text-muted-foreground mt-3">
              {keyedProviders} of {data.providers.length} providers configured
            </p>
          </div>
        </div>
      </header>

      <section className="space-y-4">
        <h2 className="font-mono-label text-xs text-muted-foreground">Provider status</h2>
        <div className="grid gap-4 md:grid-cols-2">
          {data.providers.map(provider => (
            <div key={provider.id} className="border border-border p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="swiss-heading text-base truncate">{provider.label}</h3>
                  <code className="font-mono-label text-[10px] text-muted-foreground">
                    {provider.apiKeyEnv}
                  </code>
                </div>
                {provider.hasKey ? (
                  <Badge variant="outline" className="font-mono-label text-[9px] shrink-0">
                    <CheckCircle2 className="h-3 w-3 mr-1 text-primary" /> key set
                  </Badge>
                ) : (
                  <Badge variant="outline" className="font-mono-label text-[9px] shrink-0">
                    <KeyRound className="h-3 w-3 mr-1" /> no key
                  </Badge>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {provider.freeWithoutCard ? (
                  <Badge variant="secondary" className="font-mono-label text-[9px]">
                    free, no card
                  </Badge>
                ) : (
                  <Badge variant="secondary" className="font-mono-label text-[9px]">
                    paid / card required
                  </Badge>
                )}
                {!provider.trainsOnData ? (
                  <Badge variant="secondary" className="font-mono-label text-[9px]">
                    no training on data
                  </Badge>
                ) : null}
                {provider.search?.billed ? (
                  <Badge
                    variant="destructive"
                    className="font-mono-label text-[9px]"
                    title="Web search on this provider is billed separately from tokens, even on free models. Research routes skip it unless spending is explicitly permitted."
                  >
                    <AlertTriangle className="h-3 w-3 mr-1" />
                    search billed
                    {typeof provider.search.approxCostUsd === "number"
                      ? ` ~$${provider.search.approxCostUsd.toFixed(3)}/call`
                      : ""}
                  </Badge>
                ) : provider.search ? (
                  <Badge variant="secondary" className="font-mono-label text-[9px]">
                    search included
                  </Badge>
                ) : null}
              </div>

              {provider.notes ? (
                <p className="text-xs text-muted-foreground leading-relaxed">{provider.notes}</p>
              ) : null}

              <div className="space-y-2 pt-1">
                {provider.models.map(model => {
                  const route = { provider: provider.id, model: model.id };
                  const key = routeKey(route);
                  const result = results[key];
                  return (
                    <div key={model.id} className="border-t border-border pt-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-medium truncate">{model.label}</p>
                          <p className="font-mono-label text-[9px] text-muted-foreground mt-1">
                            {[
                              model.capabilities.webSearch ? "web search" : null,
                              model.capabilities.strictSchema ? "strict schema" : null,
                              model.rpm ? `${model.rpm} rpm` : null,
                              model.rpd ? `${model.rpd}/day` : null,
                              typeof model.hallucinationRate === "number"
                                ? `${(model.hallucinationRate * 100).toFixed(1)}% halluc.`
                                : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                          {model.usage.cooling ? (
                            <p className="font-mono-label text-[9px] text-destructive mt-1 flex items-center gap-1">
                              <Timer className="h-3 w-3" />
                              cooling down: {model.usage.cooldownReason} (
                              {Math.ceil(model.usage.cooldownMsRemaining / 1000)}s)
                            </p>
                          ) : (
                            <p className="font-mono-label text-[9px] text-muted-foreground mt-1">
                              used {model.usage.requestsThisMinute} this minute ·{" "}
                              {model.usage.requestsToday} today
                            </p>
                          )}
                          {result ? (
                            <p
                              className={`font-mono-label text-[9px] mt-1 flex items-start gap-1 ${result.ok ? "text-primary" : "text-destructive"}`}
                            >
                              {result.ok ? (
                                <CheckCircle2 className="h-3 w-3 shrink-0 mt-px" />
                              ) : (
                                <XCircle className="h-3 w-3 shrink-0 mt-px" />
                              )}
                              <span className="break-all">
                                {result.detail} ({result.latencyMs}ms)
                              </span>
                            </p>
                          ) : null}
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          className="font-mono-label text-[10px] h-8 shrink-0"
                          disabled={!provider.hasKey || testing === key}
                          onClick={() => void handleTest(route)}
                        >
                          {testing === key ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            "test"
                          )}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex items-end justify-between gap-4 flex-wrap">
          <div>
            <h2 className="font-mono-label text-xs text-muted-foreground">Routing preference</h2>
            <p className="text-xs text-muted-foreground mt-2 max-w-2xl leading-relaxed">
              Pick the model each pass should try first. The remaining defaults stay behind your
              choice as failover, so selecting a free model never removes the safety net that keeps
              the pipeline running once its quota is spent.
            </p>
          </div>
          <Button
            onClick={handleSave}
            disabled={!dirty || savePrefs.isPending}
            className="font-mono-label text-xs"
          >
            {savePrefs.isPending ? <Loader2 className="h-3.5 w-3.5 mr-2 animate-spin" /> : null}
            Save routing
          </Button>
        </div>

        <div className="space-y-3">
          {data.tasks.map(task => {
            const copy = TASK_COPY[task] ?? { title: task, blurb: "" };
            const chain = data.effectiveRoutes[task] ?? [];
            return (
              <div
                key={task}
                className="border border-border p-4 grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,20rem)] md:items-start"
              >
                <div className="min-w-0">
                  <h3 className="swiss-heading text-base">{copy.title}</h3>
                  <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed">
                    {copy.blurb}
                  </p>
                  <p className="font-mono-label text-[9px] text-muted-foreground mt-2 break-all">
                    chain: {chain.map(r => `${r.provider}/${r.model}`).join(" → ")}
                  </p>
                </div>
                <Select
                  value={draft[task] ?? ""}
                  onValueChange={value => setDraft(prev => ({ ...prev, [task]: value }))}
                >
                  <SelectTrigger className="font-mono-label text-[10px] w-full max-w-full">
                    <SelectValue placeholder="Use default" />
                  </SelectTrigger>
                  <SelectContent className="max-w-[min(24rem,90vw)]">
                    {data.options.map(option => (
                      <SelectItem
                        key={routeKey(option.route)}
                        value={routeKey(option.route)}
                        className="text-xs"
                      >
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            );
          })}
        </div>
      </section>

      <section className="border border-border p-4 flex items-start gap-3">
        <AlertTriangle className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
        <p className="text-xs text-muted-foreground leading-relaxed">
          Capability filtering overrides your choice when a pass needs something the model cannot
          do. A research pass needs server-side web search, and strict-JSON extraction needs
          constrained decoding; a model lacking either is skipped rather than sent a request it
          would answer with unvalidated text.
        </p>
      </section>

      <GroundingUsagePanel />
    </div>
  );
}
