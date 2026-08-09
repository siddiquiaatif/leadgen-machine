/**
 * Account creation. Registration intentionally does NOT sign the user in — the
 * address has to be confirmed first — so the success state is a "check your
 * inbox" panel rather than a redirect into the app.
 */
import { useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthDivider, AuthNotice, AuthShell, GoogleButton } from "./AuthShell";

export default function RegisterPage() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [useGoogleHint, setUseGoogleHint] = useState(false);
  const [done, setDone] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setUseGoogleHint(false);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim() || undefined,
          email,
          phone: phone.trim() || undefined,
          password,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        setDone(true);
        return;
      }
      if (body.code === "USE_GOOGLE") {
        setUseGoogleHint(true);
        setError("That address already signs in with Google.");
      } else if (body.code === "EMAIL_TAKEN") {
        setError("An account with that email already exists.");
      } else {
        setError(body.error ?? "Could not create the account. Please try again.");
      }
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (done) {
    return (
      <AuthShell
        eyebrow="one more step"
        title="Check your inbox"
        subtitle={
          <>
            A confirmation link is on its way to{" "}
            <span style={{ color: "var(--text)" }}>{email}</span>. Open it to activate
            your account and sign in.
          </>
        }
      >
        <AuthNotice tone="info">
          The link is single-use and expires in 24 hours. If it does not arrive,
          check your spam folder, then request a new one from the sign-in page.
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
      eyebrow="create account"
      title="Start your pipeline"
      subtitle="Set up an account to define your product, discover leads and run outreach."
      footer={
        <p className="text-[11px] uppercase tracking-[0.16em]" style={{ color: "var(--text-3)" }}>
          Already registered?{" "}
          <Link href="/signin" className="underline" style={{ color: "var(--text)" }}>
            Sign in
          </Link>
        </p>
      }
    >
      <GoogleButton label="Sign up with Google" />
      <AuthDivider />

      {error ? (
        <AuthNotice tone="error">
          {error}
          {useGoogleHint ? " Use the Google button above instead." : null}
        </AuthNotice>
      ) : null}

      <form onSubmit={onSubmit} className="space-y-5">
        <div className="space-y-2">
          <Label htmlFor="name" className="text-[10px] uppercase tracking-[0.2em]">
            Name <span style={{ color: "var(--text-3)" }}>(optional)</span>
          </Label>
          <Input
            id="name"
            autoComplete="name"
            value={name}
            onChange={e => setName(e.target.value)}
            className="h-11 rounded-none"
            placeholder="Your name"
          />
        </div>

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
          <Label htmlFor="phone" className="text-[10px] uppercase tracking-[0.2em]">
            Phone <span style={{ color: "var(--text-3)" }}>(optional)</span>
          </Label>
          <Input
            id="phone"
            type="tel"
            autoComplete="tel"
            value={phone}
            onChange={e => setPhone(e.target.value)}
            className="h-11 rounded-none"
            placeholder="+91 98765 43210"
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="password" className="text-[10px] uppercase tracking-[0.2em]">
            Password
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
          <p className="text-[10px]" style={{ color: "var(--text-3)" }}>
            Minimum 8 characters.
          </p>
        </div>

        <Button
          type="submit"
          disabled={submitting}
          className="h-11 w-full text-[11px] font-bold uppercase tracking-[0.2em]"
        >
          {submitting ? "Creating account…" : "Create account"}
        </Button>
      </form>
    </AuthShell>
  );
}
