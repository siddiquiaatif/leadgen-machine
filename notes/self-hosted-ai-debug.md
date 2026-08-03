# Self-hosted AI: field report (2026-08-03 screen recording)

Source: user screen recording `ScreenRecording2026-08-03at11.54.26PM.mov`, on the
published site `leadg.manus.space/products`.

## What the user saw

1. Typed `Baoji Mates` into PRODUCT NAME in the NEW PRODUCT modal, clicked GENERATE WITH AI.
2. Button went to `GENERATING...`, helper text: "Generating based on 'Baoji Mates' and
   drafting details... This may take 10-30 seconds."
3. After a few seconds the **modal closed by itself** and the user was dropped back on the
   empty Products page ("NO PRODUCTS YET"). No product was created.
4. Red toast: `AI generation failed: Local AI stack unreachable - make sure start.sh is
   running on your laptop`

## What their terminal showed

Their own `start.sh` health check reported:

`FAILED: Ollama (public) (https://leadline.ngrok-free.app/ollama/api/tags) - see logs/`

So the public Ollama route through the tunnel was genuinely not reachable at that moment —
the error message we surfaced was accurate. SearXNG apparently was not flagged, i.e. the
failure is specific to the `/ollama/...` path through ngrok.

## Two separate problems

- **A (ours, definite bug):** the NEW PRODUCT modal must not close when AI generation
  fails. The user loses the name they typed and the failure looks like a crash. The modal
  should stay open, keep the entered name, and just show the error inline/toast so they can
  retry after starting the tunnel.
- **B (their stack):** the `/ollama/` prefix through the tunnel is not serving. Worth
  confirming which path actually works — `api/tags` vs the OpenAI-compatible
  `/ollama/v1/chat/completions` we call — and whether the ngrok config routes `/ollama` to
  `localhost:11434` with the prefix stripped. Our client should also report *which* leg
  failed (search vs model) so this is diagnosable from the app instead of the terminal.

## Root cause confirmed (2026-08-04)

The user then sent their `setup.sh` / `start.sh` transcript. Two facts settle it:

1. In `setup.sh`, at the `Paste your ngrok authtoken:` prompt the user pressed
   **Ctrl-C** (`^C`) — on both runs. So `ngrok config add-authtoken` never ran
   and the ngrok agent has no credentials.
2. `start.sh` prints `==> Starting ngrok tunnel -> leadline.ngrok-free.app`, then
   all three *local* checks pass (Ollama local OK, SearXNG local OK, Caddy proxy
   OK) while **both** public checks fail. The stack is healthy; only the public
   hop is dead. This run failed on SearXNG too, not just Ollama — so hypothesis
   B above (a bad `/ollama` prefix rule) is wrong.

Probed from the sandbox to see what the outside world gets:

```
GET https://leadline.ngrok-free.app/ollama/api/tags           -> HTTP 404
GET https://leadline.ngrok-free.app/search/search?q=test&...  -> HTTP 404
body: "The endpoint leadline.ngrok-free.app is offline. (ERR_NGROK_3200)"
```

`ERR_NGROK_3200` means the reserved domain exists on the account but **no agent
is connected to it** — exactly what an unauthenticated agent produces, since it
exits immediately and never binds the domain.

So there is no bug in our request path. The fix is on the user's machine: re-run
`setup.sh` and actually paste the authtoken (or run
`ngrok config add-authtoken <token>` directly), then `start.sh`. Our job is to
make the failure legible, which is what the per-leg error message and the
Settings connection test do.

Worth remembering: an ngrok HTML 404 is indistinguishable from a genuine app 404
under the old single generic message. The connection test now surfaces the
endpoint plus the HTTP status, so this exact case is diagnosable from inside the
app without a terminal.
