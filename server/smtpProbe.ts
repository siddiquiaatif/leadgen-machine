import net from "node:net";
import { promises as dns } from "node:dns";

/* ------------------------------------------------------------------ *
 * SMTP RCPT probe — the only free way to move from "the domain accepts
 * mail" to "this specific mailbox exists".
 *
 * We open a plain SMTP conversation with the domain's MX host and stop at
 * RCPT TO. We never send DATA, so no mail is ever delivered.
 *
 * Honest limits, which the caller MUST surface rather than hide:
 *  - Many providers (notably Microsoft 365, Yahoo and most greylisting
 *    setups) accept every recipient at RCPT time, so "accepted" there is
 *    not proof. We report `inconclusive` for those.
 *  - Catch-all domains accept everything. We detect them by probing a
 *    random address first; if that is accepted too, the real result is
 *    meaningless and we say so.
 *  - Outbound port 25 is blocked on many hosts (including most serverless
 *    runtimes). We report `unsupported` instead of pretending to verify.
 * ------------------------------------------------------------------ */

export type SmtpProbeResult =
  /** MX host explicitly accepted this recipient and is not a catch-all. */
  | "mailbox_exists"
  /** MX host explicitly rejected this recipient (5xx on RCPT). */
  | "mailbox_rejected"
  /** Domain accepts every address, so acceptance proves nothing. */
  | "catch_all"
  /** Greylisted, temp-failed, or the provider accepts all at RCPT time. */
  | "inconclusive"
  /** Port 25 blocked / no MX / connection refused — probe could not run. */
  | "unsupported";

export interface SmtpProbe {
  result: SmtpProbeResult;
  /** Verbatim final SMTP response, for audit. */
  detail: string;
  mxHost?: string;
}

/** Providers known to accept any recipient at RCPT time. */
const ACCEPT_ALL_MX = [
  /\.outlook\.com$/i,
  /\.protection\.outlook\.com$/i,
  /\.olc\.protection\.outlook\.com$/i,
  /yahoodns\.net$/i,
  /\.mail\.yahoo\.com$/i,
  /\.pphosted\.com$/i,
  /\.mimecast\.com$/i,
  /\.barracudanetworks\.com$/i,
];

const PROBE_TIMEOUT_MS = 8_000;
const HELO_DOMAIN = "example.com";
const PROBE_FROM = "verify@example.com";

interface SmtpSession {
  send(line: string): Promise<string>;
  close(): void;
}

function openSession(host: string, timeoutMs: number): Promise<SmtpSession> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port: 25 });
    socket.setTimeout(timeoutMs);

    let buffer = "";
    let pending: ((line: string) => void) | undefined;
    let failed: ((e: Error) => void) | undefined = reject;

    const flush = () => {
      // A complete SMTP reply ends with "<code><space>...\r\n"; earlier lines use "-".
      const lines = buffer.split(/\r?\n/);
      for (let i = 0; i < lines.length - 1; i++) {
        const line = lines[i];
        if (/^\d{3} /.test(line)) {
          const complete = lines.slice(0, i + 1).join("\n");
          buffer = lines.slice(i + 1).join("\n");
          const cb = pending;
          pending = undefined;
          cb?.(complete);
          return;
        }
      }
    };

    socket.on("data", chunk => {
      buffer += chunk.toString("utf8");
      flush();
    });
    socket.on("error", e => {
      const cb = failed;
      failed = undefined;
      cb?.(e as Error);
    });
    socket.on("timeout", () => {
      const cb = failed;
      failed = undefined;
      socket.destroy();
      cb?.(new Error("SMTP timeout"));
    });

    const session: SmtpSession = {
      send(line: string) {
        return new Promise<string>((res, rej) => {
          pending = res;
          failed = rej;
          socket.write(line + "\r\n");
        });
      },
      close() {
        try {
          socket.write("QUIT\r\n");
        } catch {
          /* already gone */
        }
        socket.destroy();
      },
    };

    // Wait for the server greeting before handing the session over.
    pending = () => {
      failed = undefined;
      resolve(session);
    };
  });
}

function code(reply: string): number {
  const m = reply.match(/^(\d{3})/);
  return m ? Number(m[1]) : 0;
}

/** Lowest-preference (primary) MX host for a domain. */
export async function primaryMxHost(domain: string): Promise<string | undefined> {
  try {
    const mx = await dns.resolveMx(domain);
    if (!mx.length) return undefined;
    return [...mx].sort((a, b) => a.priority - b.priority)[0]?.exchange;
  } catch {
    return undefined;
  }
}

export function isAcceptAllProvider(mxHost: string): boolean {
  return ACCEPT_ALL_MX.some(p => p.test(mxHost));
}

/**
 * Probe one mailbox. Also probes a random local-part on the same domain so a
 * catch-all cannot be reported as a confirmed mailbox.
 */
export async function probeMailbox(email: string, timeoutMs = PROBE_TIMEOUT_MS): Promise<SmtpProbe> {
  const domain = email.split("@")[1]?.toLowerCase() ?? "";
  if (!domain) return { result: "unsupported", detail: "No domain in address" };

  const mxHost = await primaryMxHost(domain);
  if (!mxHost) return { result: "unsupported", detail: "Domain publishes no MX host" };

  if (isAcceptAllProvider(mxHost)) {
    return {
      result: "inconclusive",
      mxHost,
      detail: `${mxHost} accepts all recipients at RCPT time, so a mailbox cannot be confirmed this way`,
    };
  }

  let session: SmtpSession | undefined;
  try {
    session = await openSession(mxHost, timeoutMs);
    const helo = await session.send(`EHLO ${HELO_DOMAIN}`);
    if (code(helo) >= 400) {
      return { result: "inconclusive", mxHost, detail: `EHLO refused: ${helo.trim()}` };
    }
    const from = await session.send(`MAIL FROM:<${PROBE_FROM}>`);
    if (code(from) >= 400) {
      return { result: "inconclusive", mxHost, detail: `MAIL FROM refused: ${from.trim()}` };
    }

    const target = await session.send(`RCPT TO:<${email}>`);
    const targetCode = code(target);

    if (targetCode >= 500) {
      return { result: "mailbox_rejected", mxHost, detail: target.trim() };
    }
    if (targetCode >= 400) {
      // 4xx = greylisting or rate limiting; tells us nothing about the mailbox.
      return { result: "inconclusive", mxHost, detail: `Temporary refusal: ${target.trim()}` };
    }

    // Accepted — but is everything accepted? Test a random address.
    const random = `zz-no-such-user-${Math.random().toString(36).slice(2, 10)}@${domain}`;
    const control = await session.send(`RCPT TO:<${random}>`);
    if (code(control) < 400) {
      return {
        result: "catch_all",
        mxHost,
        detail: "Domain accepts mail for any address, so acceptance does not prove this mailbox exists",
      };
    }

    return { result: "mailbox_exists", mxHost, detail: target.trim() };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // Port 25 egress blocks look like ETIMEDOUT/ECONNREFUSED and are the norm
    // on managed runtimes — that is a capability gap, not a bad address.
    return { result: "unsupported", mxHost, detail: `Probe could not run: ${msg}` };
  } finally {
    session?.close();
  }
}
