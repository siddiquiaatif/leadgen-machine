/**
 * Shared frame for the four auth screens.
 *
 * These pages render OUTSIDE DashboardLayout — a signed-out visitor has no
 * sidebar to show, and nesting them inside the layout would trigger its own
 * signed-out gate and loop. The visual language (grid wash, eyebrow, heavy
 * uppercase headline, zero radius) is lifted from the existing pages so the
 * jump from marketing shell to form does not feel like a different product.
 */
import { Link } from "wouter";
import type { ReactNode } from "react";

export function AuthShell({
  eyebrow,
  title,
  subtitle,
  children,
  footer,
}: {
  eyebrow: string;
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div
      className="min-h-screen grid-bg flex flex-col"
      style={{ background: "var(--bg)" }}
    >
      <header style={{ borderBottom: "1px solid var(--border-t)" }}>
        <div className="container flex items-center gap-3 h-14">
          <span
            aria-hidden
            className="inline-block size-2"
            style={{ background: "var(--accent-t)" }}
          />
          <Link
            href="/signin"
            className="text-sm font-extrabold uppercase tracking-[0.06em]"
            style={{ color: "var(--text)" }}
          >
            Leadline
          </Link>
          <span
            className="text-[10px] uppercase tracking-[0.2em] ml-auto hidden sm:block"
            style={{ color: "var(--text-3)" }}
          >
            lead generation machine
          </span>
        </div>
      </header>

      <div className="flex-1 flex items-center py-10 sm:py-16">
        <div className="container">
          {/* Asymmetric split: the pitch carries the left, the form sits right. */}
          <div className="grid lg:grid-cols-[1.1fr_auto_minmax(0,420px)] gap-10 lg:gap-0 items-start">
            <div className="hidden lg:block pr-14">
              <p className="page-eyebrow mb-4">the machine</p>
              <h2
                className="text-4xl xl:text-6xl font-extrabold uppercase tracking-[-0.03em] leading-[0.92] mb-8"
                style={{ color: "var(--text)" }}
              >
                Find. Score.
                <br />
                Reach. Close.
              </h2>
              <p
                className="max-w-sm text-sm leading-relaxed"
                style={{ color: "var(--text-2)" }}
              >
                Define your product and ideal customer profile once. Leadline
                discovers verified leads, researches and scores them, writes
                personalised outreach, and runs the follow-up.
              </p>
              <ul className="mt-10 space-y-2">
                {[
                  "registry-verified companies",
                  "director & contact extraction",
                  "AI research and scoring",
                  "sequenced follow-up",
                ].map(item => (
                  <li
                    key={item}
                    className="flex items-center gap-3 text-[10px] uppercase tracking-[0.18em]"
                    style={{ color: "var(--text-3)" }}
                  >
                    <span
                      aria-hidden
                      className="inline-block h-px w-5"
                      style={{ background: "var(--border-strong)" }}
                    />
                    {item}
                  </li>
                ))}
              </ul>
            </div>

            <div
              aria-hidden
              className="hidden lg:block self-stretch w-px"
              style={{ background: "var(--border-t)" }}
            />

            <div className="w-full lg:pl-14">
              <p className="page-eyebrow mb-4">{eyebrow}</p>
              <h1
                className="text-2xl sm:text-3xl font-extrabold uppercase tracking-[-0.02em] leading-[1.05] mb-3"
                style={{ color: "var(--text)" }}
              >
                {title}
              </h1>
              {subtitle ? (
                <p
                  className="text-sm leading-relaxed mb-8"
                  style={{ color: "var(--text-2)" }}
                >
                  {subtitle}
                </p>
              ) : (
                <div className="mb-8" />
              )}
              {children}
              {footer ? <div className="mt-8">{footer}</div> : null}
            </div>
          </div>
        </div>
      </div>

      <footer style={{ borderTop: "1px solid var(--border-t)" }}>
        <div className="container h-11 flex items-center gap-2 overflow-x-auto">
          {[
            "leads",
            "research",
            "score",
            "outreach",
            "follow-up",
            "meeting",
            "pipeline",
            "analytics",
          ].map((step, i) => (
            <span key={step} className="flex items-center gap-2 shrink-0">
              {i > 0 ? (
                <span aria-hidden style={{ color: "var(--border-strong)" }}>
                  /
                </span>
              ) : null}
              <span
                className="text-[9px] uppercase tracking-[0.18em]"
                style={{ color: "var(--text-3)" }}
              >
                {step}
              </span>
            </span>
          ))}
        </div>
      </footer>
    </div>
  );
}

/** Consistent inline error/notice block. */
export function AuthNotice({
  tone = "error",
  children,
}: {
  tone?: "error" | "info" | "success";
  children: ReactNode;
}) {
  const color =
    tone === "error"
      ? "var(--destructive)"
      : tone === "success"
        ? "var(--accent-t)"
        : "var(--text-2)";
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className="mb-6 px-3 py-2.5 text-[12px] leading-relaxed"
      style={{
        border: `1px solid ${tone === "error" ? "var(--destructive)" : "var(--border-strong)"}`,
        color,
        background: "var(--surface-2)",
      }}
    >
      {children}
    </div>
  );
}

/** The Google button, styled to sit beside the form without competing with it. */
export function GoogleButton({ label }: { label: string }) {
  return (
    <a
      href="/api/auth/google"
      className="flex h-11 w-full items-center justify-center gap-3 text-[11px] font-bold uppercase tracking-[0.18em] transition-colors"
      style={{
        border: "1px solid var(--border-strong)",
        color: "var(--text)",
        background: "var(--surface-2)",
      }}
    >
      <svg aria-hidden viewBox="0 0 18 18" className="size-4 shrink-0">
        <path
          fill="#4285F4"
          d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92a8.78 8.78 0 0 0 2.68-6.62Z"
        />
        <path
          fill="#34A853"
          d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.81.54-1.84.86-3.04.86a5.34 5.34 0 0 1-5.02-3.7H1.06v2.34A9 9 0 0 0 9 18Z"
        />
        <path
          fill="#FBBC05"
          d="M3.98 10.72a5.4 5.4 0 0 1 0-3.44V4.94H1.06a9 9 0 0 0 0 8.12l2.92-2.34Z"
        />
        <path
          fill="#EA4335"
          d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.59A8.98 8.98 0 0 0 1.06 4.94l2.92 2.34A5.34 5.34 0 0 1 9 3.58Z"
        />
      </svg>
      {label}
    </a>
  );
}

/** "or" rule between the Google button and the email form. */
export function AuthDivider() {
  return (
    <div className="my-6 flex items-center gap-4">
      <span
        aria-hidden
        className="h-px flex-1"
        style={{ background: "var(--border-t)" }}
      />
      <span
        className="text-[9px] uppercase tracking-[0.22em]"
        style={{ color: "var(--text-3)" }}
      >
        or with email
      </span>
      <span
        aria-hidden
        className="h-px flex-1"
        style={{ background: "var(--border-t)" }}
      />
    </div>
  );
}
