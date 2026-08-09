import { Button } from "@/components/ui/button";
import { Panel, Badge } from "@/components/leadline/Terminal";
import { Home, ArrowLeft } from "lucide-react";
import { useLocation } from "wouter";

export default function NotFound() {
  const [location, setLocation] = useLocation();

  return (
    <div className="min-h-screen w-full flex items-center justify-center p-4" style={{ background: "var(--bg)" }}>
      <Panel className="w-full max-w-xl" style={{ borderLeft: "3px solid var(--warn)" }}>
        <div
          className="px-4 py-3 flex items-center gap-2"
          style={{ borderBottom: "1px solid var(--border-t)", background: "var(--surface-2)" }}
        >
          <Badge role="warn" glyph="!">HTTP 404</Badge>
          <span className="text-[10px] uppercase tracking-[0.16em]" style={{ color: "var(--text-3)" }}>
            No route matched
          </span>
        </div>

        <div className="p-6 sm:p-8">
          <p className="text-[10px] uppercase tracking-[0.22em] mb-2" style={{ color: "var(--text-3)" }}>
            // Requested path
          </p>
          <p className="code-t text-sm mb-6 break-all">{location}</p>

          <h1
            className="text-3xl sm:text-4xl font-extrabold uppercase tracking-[-0.02em] mb-3"
            style={{ color: "var(--text)" }}
          >
            Page not found
          </h1>
          <p className="text-sm leading-relaxed mb-8" style={{ color: "var(--text-2)" }}>
            This address does not correspond to any screen in the application. Nothing was deleted
            and no data is missing — the URL itself is simply not one this app serves. If you
            followed a link from inside the app, that link is wrong and worth reporting.
          </p>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <Button
              onClick={() => setLocation("/")}
              className="h-9 text-[10px] uppercase tracking-[0.18em]"
            >
              <Home className="w-3.5 h-3.5 mr-1.5" />
              Command centre
            </Button>
            <Button
              variant="outline"
              onClick={() => window.history.back()}
              className="h-9 text-[10px] uppercase tracking-[0.18em]"
            >
              <ArrowLeft className="w-3.5 h-3.5 mr-1.5" />
              Back
            </Button>
          </div>
        </div>
      </Panel>
    </div>
  );
}
