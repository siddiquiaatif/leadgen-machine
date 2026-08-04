import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { trpc } from "@/lib/trpc";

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
    <div className="max-w-3xl space-y-4">
      <div>
        <h1 className="swiss-heading text-2xl sm:text-3xl">Settings</h1>
        <p className="text-muted-foreground text-sm mt-2 leading-relaxed">
          Leadline's AI features can run on the Manus built-in models or on your own
          machine (SearXNG for web search, Ollama for the language model, both reached
          through one tunnel). Web search always runs on your machine; only the language
          model changes with the setting below.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="swiss-heading text-lg">AI provider</CardTitle>
          <CardDescription>
            Which language model runs discovery, research, enrichment, extraction and
            outreach copy.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {isLoading ? (
            <Skeleton className="h-24 w-full" />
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
                      className={`text-left border p-3 space-y-1 transition-colors duration-150 ${
                        active
                          ? "border-primary bg-accent text-accent-foreground"
                          : "border-border hover:bg-muted"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-label text-[11px]">{option.title}</span>
                        {active ? (
                          <span className="font-mono-label text-[10px] text-primary">ACTIVE</span>
                        ) : null}
                      </div>
                      <p className="text-[11px] text-muted-foreground leading-relaxed">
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
                  className="font-mono-label text-xs"
                >
                  {testBuiltin.isPending ? "Checking…" : "Check built-in credits"}
                </Button>
                <span className="font-mono-label text-[10px] text-muted-foreground">
                  Default model: {defaults?.builtinModel}
                </span>
              </div>

              {builtinReport ? (
                <div
                  className={`border p-3 text-[11px] leading-relaxed ${
                    builtinReport.status === "ready"
                      ? "border-border text-muted-foreground"
                      : "border-primary text-foreground"
                  }`}
                >
                  <span className="font-mono-label text-[10px] block mb-1">
                    {builtinReport.status === "ready"
                      ? "READY"
                      : builtinReport.status === "quota_exhausted"
                        ? "NO CREDITS"
                        : "ERROR"}
                  </span>
                  {builtinReport.message}
                </div>
              ) : null}

              <p className="text-[11px] text-muted-foreground leading-relaxed">
                If the built-in provider runs out of credits mid-run, Leadline falls back
                to your self-hosted model for that call rather than failing the action.
                The reverse never happens — a local model being offline will not silently
                start spending credits.
              </p>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="swiss-heading text-lg">Self-hosted AI stack</CardTitle>
          <CardDescription>
            Update these if your tunnel URL changes or you pull a different model. Search
            uses this tunnel regardless of which provider is selected.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {isLoading ? (
            <div className="space-y-4">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <Label htmlFor="ai-base-url" className="font-mono-label text-xs">
                  Tunnel base URL
                </Label>
                <Input
                  id="ai-base-url"
                  value={baseUrl}
                  onChange={e => setBaseUrl(e.target.value)}
                  placeholder={defaults?.baseUrl}
                  spellCheck={false}
                  autoComplete="off"
                />
                <p className="text-xs text-muted-foreground">
                  Search is called at{" "}
                  <code className="font-mono-label">/search/search</code> and the model at{" "}
                  <code className="font-mono-label">/ollama/v1/chat/completions</code> under this
                  URL. Leave empty to use the default ({defaults?.baseUrl}).
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="ai-model" className="font-mono-label text-xs">
                  Model
                </Label>
                <Input
                  id="ai-model"
                  value={model}
                  onChange={e => setModel(e.target.value)}
                  placeholder={defaults?.model}
                  spellCheck={false}
                  autoComplete="off"
                />
                <p className="text-xs text-muted-foreground">
                  Must match a model already pulled in Ollama. Leave empty to use the default (
                  {defaults?.model}).
                </p>
              </div>

              <div className="flex items-center gap-3 pt-1">
                <Button
                  onClick={() => save.mutate({ baseUrl: baseUrl.trim(), model: model.trim() })}
                  disabled={save.isPending || !dirty}
                  className="font-mono-label text-xs"
                >
                  {save.isPending ? "Saving…" : "Save settings"}
                </Button>
                {dirty && !save.isPending ? (
                  <span className="font-mono-label text-[10px] text-muted-foreground">
                    Unsaved changes
                  </span>
                ) : null}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="swiss-heading text-lg">Test connection</CardTitle>
          <CardDescription>
            Probes search and the model separately, so you can tell which half of the
            stack is not answering without creating a product.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-3">
            <Button
              variant="outline"
              onClick={() => test.mutate()}
              disabled={test.isPending}
              className="font-mono-label text-xs"
            >
              {test.isPending ? "Testing…" : "Run test"}
            </Button>
            {dirty ? (
              <span className="font-mono-label text-[10px] text-muted-foreground">
                Save first — the test uses the stored values
              </span>
            ) : null}
          </div>

          {test.isPending ? (
            <p className="text-xs text-muted-foreground">
              Waiting for your machine. The model leg can take up to two minutes on a
              cold start.
            </p>
          ) : null}

          {report ? (
            <div className="space-y-2">
              {report.legs.map(leg => (
                <div key={leg.leg} className="border border-border p-3 space-y-1">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-mono-label text-[11px]">{leg.label}</span>
                    <span
                      className={`font-mono-label text-[10px] ${leg.ok ? "text-muted-foreground" : "text-primary"}`}
                    >
                      {leg.ok ? `OK · ${leg.latencyMs}ms` : "FAILED"}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground break-all">{leg.endpoint}</p>
                  <p className="text-[11px] text-muted-foreground">{leg.detail}</p>
                </div>
              ))}
              <p className="text-[11px] text-muted-foreground">
                Tested <code className="font-mono-label">{report.baseUrl}</code> with model{" "}
                <code className="font-mono-label">{report.model}</code>.
              </p>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="swiss-heading text-lg">Outreach compliance &amp; pacing</CardTitle>
          <CardDescription>
            Where opt-out links point, and how many follow-ups may leave per day.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="public-base-url" className="font-mono-label text-xs">
              Public base URL
            </Label>
            <Input
              id="public-base-url"
              value={publicBaseUrl}
              onChange={e => setPublicBaseUrl(e.target.value)}
              placeholder={outreach?.defaults.publicBaseUrl}
              spellCheck={false}
              autoComplete="off"
            />
            <p className="text-xs text-muted-foreground">
              Every outreach email carries an unsubscribe link on this domain. It must be a
              URL recipients can reach from outside — if it is wrong, opt-out links break
              silently and only the recipient finds out. Leave empty to use{" "}
              <code className="font-mono-label">{outreach?.defaults.publicBaseUrl}</code>.
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="followup-cap" className="font-mono-label text-xs">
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
              className="max-w-[10rem]"
            />
            <p className="text-xs text-muted-foreground">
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
              className="font-mono-label text-xs"
            >
              {saveOutreach.isPending ? "Saving…" : "Save outreach settings"}
            </Button>
            {!capValid && dailyCap.trim() !== "" ? (
              <span className="font-mono-label text-[10px] text-primary">
                Cap must be a whole number between 0 and 5000
              </span>
            ) : outreachDirty && !saveOutreach.isPending ? (
              <span className="font-mono-label text-[10px] text-muted-foreground">
                Unsaved changes
              </span>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="swiss-heading text-lg">If generation fails</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground space-y-2 leading-relaxed">
          <p>
            "Local AI stack unreachable" means the app could not reach your machine. Start
            the stack with <code className="font-mono-label">start.sh</code>, confirm SearXNG
            and Ollama respond locally, and check the tunnel URL above still matches the one
            ngrok printed.
          </p>
          <p>
            If <code className="font-mono-label">start.sh</code> shows the local checks
            passing but the <em>public</em> ones failing, the stack is fine and only the
            tunnel is down. The usual cause is a missing ngrok authtoken — run{" "}
            <code className="font-mono-label">ngrok config add-authtoken &lt;token&gt;</code>,
            then <code className="font-mono-label">./stop.sh &amp;&amp; ./start.sh</code>. A
            response mentioning <code className="font-mono-label">ERR_NGROK_3200</code> means
            the domain exists but no agent is connected to it.
          </p>
          <p>
            When the self-hosted provider is selected, generation is never silently handed
            to the metered built-in model — if your machine is offline, the action fails and
            tells you so.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
