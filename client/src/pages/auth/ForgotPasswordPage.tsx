/**
 * Request a password-reset link.
 *
 * The backend answers identically whether or not the address exists, so this
 * screen must show the same confirmation either way — anything else would turn
 * the form into an account-enumeration oracle.
 */
import { useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthNotice, AuthShell } from "./AuthShell";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error ?? "Could not send the email. Please try again.");
        return;
      }
      setSent(true);
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (sent) {
    return (
      <AuthShell
        eyebrow="reset password"
        title="Check your inbox"
        subtitle={
          <>
            If an account exists for{" "}
            <span style={{ color: "var(--text)" }}>{email}</span>, a reset link is on
            its way.
          </>
        }
      >
        <AuthNotice tone="info">
          The link is single-use and expires in one hour. Accounts that sign in with
          Google do not have a password to reset — use the Google button on the
          sign-in page instead.
        </AuthNotice>
        <Link
          href="/signin"
          className="flex h-11 w-full items-center justify-center text-[11px] font-bold uppercase tracking-[0.2em]"
          style={{
            border: "1px solid var(--border-strong)",
            color: "var(--text)",
            background: "var(--surface-2)",
          }}
        >
          Back to sign in
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      eyebrow="reset password"
      title="Forgot your password?"
      subtitle="Enter the email you signed up with and we will send a reset link."
      footer={
        <p className="text-[11px] uppercase tracking-[0.16em]" style={{ color: "var(--text-3)" }}>
          <Link href="/signin" className="underline" style={{ color: "var(--text)" }}>
            Back to sign in
          </Link>
        </p>
      }
    >
      {error ? <AuthNotice tone="error">{error}</AuthNotice> : null}

      <form onSubmit={onSubmit} className="space-y-5">
        <div className="space-y-2">
          <Label htmlFor="email" className="text-[10px] uppercase tracking-[0.2em]">
            Email
          </Label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={e => setEmail(e.target.value)}
            className="h-11 rounded-none"
            placeholder="you@company.com"
          />
        </div>
        <Button
          type="submit"
          disabled={submitting}
          className="h-11 w-full text-[11px] font-bold uppercase tracking-[0.2em]"
        >
          {submitting ? "Sending…" : "Send reset link"}
        </Button>
      </form>
    </AuthShell>
  );
}
