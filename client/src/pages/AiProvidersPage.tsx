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
    </div>
  );
}
