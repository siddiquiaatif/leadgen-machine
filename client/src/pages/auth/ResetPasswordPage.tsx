/**
 * Set a new password from an emailed token.
 *
 * The token is validated before the form is shown, so an expired or already-used
 * link says so immediately rather than after the user has typed a new password
 * twice.
 */
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthNotice, AuthShell } from "./AuthShell";

export default function ResetPasswordPage() {
  const [token, setToken] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);
  const [tokenValid, setTokenValid] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("token");
    setToken(t);
    if (!t) {
      setChecking(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/auth/reset-password/check?token=${encodeURIComponent(t)}`
        );
        const body = await res.json().catch(() => ({}));
        if (!cancelled) setTokenValid(Boolean(body.valid));
      } catch {
        if (!cancelled) setTokenValid(false);
      } finally {
        if (!cancelled) setChecking(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (password !== confirm) {
      setError("The two passwords do not match.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        window.location.href = "/signin?reset=1";
        return;
      }
      setError(body.error ?? "Could not update the password. Please try again.");
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (checking) {
    return (
      <AuthShell eyebrow="reset password" title="Checking your link…">
        <div
          className="h-11 w-full animate-pulse"
          style={{ background: "var(--surface-3)" }}
        />
      </AuthShell>
    );
  }

  if (!token || !tokenValid) {
    return (
      <AuthShell
        eyebrow="reset password"
        title="This link no longer works"
        subtitle="Reset links are single-use and expire after an hour."
      >
        <AuthNotice tone="error">
          Request a fresh link and use the most recent email you receive.
        </AuthNotice>
        <Link
          href="/forgot-password"
          className="flex h-11 w-full items-center justify-center text-[11px] font-bold uppercase tracking-[0.2em]"
          style={{
            border: "1px solid var(--border-strong)",
            color: "var(--text)",
            background: "var(--surface-2)",
          }}
        >
          Request a new link
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      eyebrow="reset password"
      title="Choose a new password"
      subtitle="Signing in again everywhere will be required — this also signs out any other session."
    >
      {error ? <AuthNotice tone="error">{error}</AuthNotice> : null}

      <form onSubmit={onSubmit} className="space-y-5">
        <div className="space-y-2">
          <Label htmlFor="password" className="text-[10px] uppercase tracking-[0.2em]">
            New password
          </Label>
          <Input
            id="password"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={e => setPassword(e.target.value)}
            className="h-11 rounded-none"
            placeholder="At least 8 characters"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="confirm" className="text-[10px] uppercase tracking-[0.2em]">
            Confirm password
          </Label>
          <Input
            id="confirm"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={confirm}
            onChange={e => setConfirm(e.target.value)}
            className="h-11 rounded-none"
            placeholder="Repeat it"
          />
        </div>
        <Button
          type="submit"
          disabled={submitting}
          className="h-11 w-full text-[11px] font-bold uppercase tracking-[0.2em]"
        >
          {submitting ? "Updating…" : "Update password"}
        </Button>
      </form>
    </AuthShell>
  );
}

