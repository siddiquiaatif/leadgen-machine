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

## Second field probe (2026-08-04, new domain)

The user switched to a different reserved domain via `.env`:
`NGROK_DOMAIN=https://unfilled-coastal-donation.ngrok-free.dev`, then ran
`./stop.sh && ./start.sh`. `start.sh` printed the same shape of output as before:
the three local checks OK (Ollama local, SearXNG local, Caddy proxy) and the
transcript ends there — the two public checks did not report OK.

Probed from the sandbox:

```
GET /                          -> HTTP 404, ERR_NGROK_3200
GET /ollama/api/tags           -> HTTP 404 (ngrok HTML) / sometimes a 20s timeout
GET /search/search?q=test...   -> timeout
```

`ERR_NGROK_3200` again: "The endpoint unfilled-coastal-donation.ngrok-free.dev is
offline." So the new domain has the same unbound-agent symptom, which is
consistent with the authtoken still being absent — changing the domain cannot fix
a credentials problem. The intermittent timeouts are just ngrok's edge behaving
differently under repeat requests to an unbound name, not a partial success.

Note the TLD changed too (`.ngrok-free.dev`, not `.app`). Whatever domain is used,
the app's stored base URL in Settings must match it exactly, so the diagnosis has
two independent parts to check: (1) is an agent bound to the domain at all, and
(2) does Settings point at that same domain.

Decisive next data point is `logs/ngrok.log` on the user's machine — it will state
plainly whether the agent failed to authenticate, or authenticated but was refused
the domain (free tier allows one agent/endpoint at a time, so a stale session
could also refuse a bind).

## Tunnel verified working (2026-08-04)

The user restarted and `start.sh` reached `==> All services running`, printing the
public base URL, search URL and LLM URL. Probed from the sandbox — both legs are
genuinely reachable now:

```
GET  /search/search?q=zoho+corporation&format=json  -> HTTP 200, real SearXNG results
GET  /ollama/api/tags                               -> HTTP 200, qwen3:8b present (5.2 GB)
POST /ollama/v1/chat/completions (max_tokens 16)    -> HTTP 200 in 5.5s
POST /ollama/v1/chat/completions (max_tokens 2000)  -> HTTP 200 in 61s, valid JSON
```

So the earlier failure was entirely the unbound tunnel. Settings must be updated
from `https://leadline.ngrok-free.app` to
`https://unfilled-coastal-donation.ngrok-free.dev`.

### Two important measurements

**Throughput is ~7.1 tok/s** (200 eval tokens in 28.1s, from
`eval_count`/`eval_duration` on a streamed `/api/generate`). That sets the budget
for every design decision on this stack: a 405-token reply took 61s wall clock.

**qwen3 spends most of its tokens on reasoning.** In the realistic JSON call,
405 completion tokens split into 1548 chars of `reasoning` and 554 chars of
`content`. Two consequences:

1. The OpenAI-compatible route returns thinking in a separate `reasoning` field,
   *not* wrapped in `<think>` tags inside `content`. Our `stripThinkBlock` is
   still worth keeping (the native route and some builds do inline it), but the
   parse path must not depend on it.
2. A too-small `max_tokens` truncates *inside* the reasoning and yields
   `finish_reason: "length"` with **empty content** — exactly what the
   `max_tokens: 16` probe returned. That is the failure mode that would look like
   "the model returned nothing" rather than a connection error. At 2000 tokens a
   short six-field product reply fits, but this is the reason the deferred
   enrichment pass needs ~8000.

Also note earlier long non-streaming POSTs timed out at 120-300s while the same
work streamed fine, and a subsequent tiny non-streaming call returned in 6s. The
most likely reading is queueing: Ollama serialises requests, so a probe issued
while an abandoned generation still occupied the model waited behind it. This is
direct evidence for the deferred todo item about converting parallel
`Promise.allSettled` LLM passes to sequential calls.

## Performance fix verified (2026-08-04, user-approved option 1+3)

Generation moved from `/ollama/v1/chat/completions` to the native
`/ollama/api/chat` with `think: false`; snippets capped at 6 with own-domain
results promoted; strict grounding rules added; chat timeout returned to 120s.

The decisive evidence that reasoning is now genuinely off — `/no_think` in the
prompt had been ignored on every previous call:

```
POST /ollama/api/chat  {"think":false,"stream":false,...,"num_predict":32}
content: 'OK'    thinking chars: 0    done_reason: stop    HTTP 200
```

`thinking chars: 0`. The same request on `/v1` produced 1548 chars of reasoning
and an empty `content`. That is the entire reason for leaving the
OpenAI-compatible route: `/v1` exposes no equivalent switch.

Real end-to-end run, `scripts/probe-live-generation.mts "Zoho Corporation"`:

- **61.3s total**, no timeout. The previous attempt (`/v1`, 15 snippets, reasoning
  on) blew past 300s and aborted.
- `foundOnWeb=true`; 15 results found, top 6 sent to the model.
- Own-domain preference worked as intended: `zohocorp.com` and `zoho.com` pages
  occupy the first slots ahead of pricing/careers pages.
- All six fields populated, none empty, no invented numbers or customer names.

Caveat to keep in mind before promising a number to the user: 61.3s is *total*,
and three sequential SearXNG queries are a real share of it. The model is no
longer the dominant cost, so further speedups should target the search leg (fewer
queries, or accepting partial results) rather than the model.

Unresolved: whether 61.3s reflects a cold model load. A warm second run would
separate load time from generation, and is worth measuring before quoting an
expected duration in the UI copy (the modal currently promises "10-30 seconds",
which is optimistic).

## Provider probe — 2026-08-04, close of the provider-abstraction pass

Both inference providers were re-probed before deciding whether any "BLOCKED, verify
live" item in todo.md could be closed. Neither is usable right now, which is why those
items stay open rather than being marked done on the strength of unit tests.

| Provider | Probe | Result |
|---|---|---|
| Self-hosted tunnel | `GET /ollama/api/tags` | HTTP 404 |
| Self-hosted tunnel | `GET /search/search?q=test&format=json` | HTTP 404 |
| Manus built-in | `POST $BUILT_IN_FORGE_API_URL/v1/chat/completions`, gpt-5-mini, 16 tokens | HTTP 412 `{"code":9,"message":"your account has hit a usage exhausted"}` |

A 404 on both tunnel legs — rather than a connection refusal — is the ERR_NGROK_3200
signature described above: the reserved domain resolves but no agent is bound to it, so
the laptop stack is not running or `start.sh` did not complete the authtoken step. The
tunnel worked earlier today, so this is a stopped stack rather than a new fault.

Consequence for the open items: every remaining live end-to-end verification needs
either the tunnel up or built-in credit restored. Unit tests against recorded fixtures
cover the code paths; what they cannot substitute is proof that a real company name
yields real populated fields on the real stack.
