/**
 * Email/password sign-in, plus Google.
 *
 * The backend deliberately returns distinct codes for "not verified yet" and
 * "this address is Google-backed", because both are recoverable states that a
 * generic "invalid credentials" message would turn into a dead end. This screen
 * is where that distinction pays off.
 */
import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthDivider, AuthNotice, AuthShell, GoogleButton } from "./AuthShell";

/** Map the callback's ?google= / ?verify= codes onto human sentences. */
function bannerFor(search: string): { tone: "error" | "success" | "info"; text: string } | null {
  const params = new URLSearchParams(search);
  const google = params.get("google");
  const verify = params.get("verify");
  if (google === "denied") return { tone: "info", text: "Google sign-in was cancelled." };
  if (google === "state")
    return {
      tone: "error",
      text: "That sign-in link expired or did not match. Please try again.",
    };
  if (google === "unverified")
    return {
      tone: "error",
      text: "Google has not verified that email address, so it cannot be used to sign in.",
    };
  if (google === "token" || google === "profile" || google === "nocode" || google === "error")
    return { tone: "error", text: "Google sign-in did not complete. Please try again." };
  if (google === "unconfigured")
    return {
      tone: "error",
      text: "Google sign-in is not configured on this deployment yet.",
    };
  if (verify === "invalid" || verify === "error")
    return {
      tone: "error",
      text: "That verification link is invalid or has already been used. Request a new one below.",
    };
  if (params.get("verified") === "1")
    return { tone: "success", text: "Email confirmed. You are signed in." };
  if (params.get("reset") === "1")
    return { tone: "success", text: "Password updated. Sign in with your new password." };
  if (params.get("signedout") === "1")
    return { tone: "info", text: "You have been signed out." };
  return null;
}

export default function SignInPage() {
  const [, navigate] = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsVerify, setNeedsVerify] = useState(false);
  const [resent, setResent] = useState(false);
  const [banner, setBanner] = useState<ReturnType<typeof bannerFor>>(null);

  // Read the query string in an effect, never during render.
  useEffect(() => {
    setBanner(bannerFor(window.location.search));
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setNeedsVerify(false);
    setBanner(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        // Full reload so every tRPC query re-runs with the new session cookie.
        window.location.href = "/";
        return;
      }
      if (body.code === "EMAIL_UNVERIFIED") {
        setNeedsVerify(true);
        setError("Confirm your email address before signing in.");
      } else if (body.code === "USE_GOOGLE") {
        setError("This address was registered with Google. Use the Google button above.");
      } else {
        setError(body.error ?? "Sign-in failed. Please try again.");
      }
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function resendVerification() {
    setResent(false);
    try {
      await fetch("/api/auth/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      setResent(true);
    } catch {
      setError("Could not send the email. Please try again shortly.");
    }
  }

  return (
    <AuthShell
      eyebrow="sign in"
      title="Welcome back"
      subtitle="Sign in to reach your leads, research and sequences."
      footer={
        <p className="text-[11px] uppercase tracking-[0.16em]" style={{ color: "var(--text-3)" }}>
          No account?{" "}
          <Link href="/register" className="underline" style={{ color: "var(--text)" }}>
            Create one
          </Link>
        </p>
      }
    >
      {banner ? <AuthNotice tone={banner.tone}>{banner.text}</AuthNotice> : null}

      <GoogleButton label="Continue with Google" />
      <AuthDivider />

      {error ? (
        <AuthNotice tone="error">
          {error}
          {needsVerify ? (
            <>
              {" "}
              <button
                type="button"
                onClick={resendVerification}
                className="underline font-bold"
                style={{ color: "var(--text)" }}
              >
                Resend the link
              </button>
              {resent ? " — sent, check your inbox." : null}
            </>
          ) : null}
        </AuthNotice>
      ) : null}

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

        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-3">
            <Label htmlFor="password" className="text-[10px] uppercase tracking-[0.2em]">
              Password
            </Label>
            <Link
              href="/forgot-password"
              className="text-[10px] uppercase tracking-[0.16em] underline"
              style={{ color: "var(--text-3)" }}
            >
              Forgot?
            </Link>
          </div>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={e => setPassword(e.target.value)}
            className="h-11 rounded-none"
            placeholder="••••••••"
          />
        </div>

        <Button
          type="submit"
          disabled={submitting}
          className="h-11 w-full text-[11px] font-bold uppercase tracking-[0.2em]"
        >
          {submitting ? "Signing in…" : "Sign in"}
        </Button>
      </form>

      <p className="mt-6 text-[10px] leading-relaxed" style={{ color: "var(--text-3)" }}>
        Existing Manus workspace owner? The{" "}
        <button
          type="button"
          onClick={() => navigate("/")}
          className="underline"
          style={{ color: "var(--text-2)" }}
        >
          workspace sign-in
        </button>{" "}
        still works exactly as before.
      </p>
    </AuthShell>
  );
}
