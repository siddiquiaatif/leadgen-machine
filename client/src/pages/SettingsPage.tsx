import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { trpc } from "@/lib/trpc";

/**
 * Settings for the self-hosted AI stack (SearXNG + Ollama behind one tunnel).
 *
 * These live in the database rather than in env vars because a free ngrok URL
 * changes every time the tunnel restarts; the user needs to repoint the app
 * without a redeploy.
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

  const save = trpc.leadgen.settings.setAiConfig.useMutation({
    onSuccess: saved => {
      setBaseUrl(saved.baseUrl);
      setModel(saved.model);
      utils.leadgen.settings.getAiConfig.invalidate();
      toast.success("AI settings saved");
    },
    onError: err => toast.error(err.message),
  });

  const defaults = data?.defaults;
  const dirty = hydrated && (baseUrl !== (data?.baseUrl ?? "") || model !== (data?.model ?? ""));

  return (
    <div className="max-w-3xl space-y-4">
      <div>
        <h1 className="swiss-heading text-2xl sm:text-3xl">Settings</h1>
        <p className="text-muted-foreground text-sm mt-2 leading-relaxed">
          Leadline generates product details using your own machine — SearXNG for web
          search and Ollama for the language model, both reached through a single
          tunnel. Nothing is sent to a paid AI provider, so the tunnel must be running
          for generation to work.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="swiss-heading text-lg">Self-hosted AI stack</CardTitle>
          <CardDescription>
            Update these if your tunnel URL changes or you pull a different model.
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
            Generation is never silently handed to a paid provider — if your machine is
            offline, the action fails and tells you so.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
