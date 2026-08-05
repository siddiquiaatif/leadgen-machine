import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import {
  PageHeader,
  Panel,
  Badge,
  Dot,
  Skeleton,
  SectionLabel,
} from "@/components/leadline/Terminal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Eye, RotateCcw, Save } from "lucide-react";

type TemplateVM = {
  templateKey: "initial_email" | "followup_day3" | "followup_day7";
  name: string;
  subject: string;
  body: string;
  isCustomized: boolean;
  level: "product" | "account" | "builtin";
};

const KEY_LABELS: Record<TemplateVM["templateKey"], string> = {
  initial_email: "Day 1 — initial email",
  followup_day3: "Day 3 — follow-up",
  followup_day7: "Day 7 — final follow-up",
};

/** Step glyphs so the three sequence stages are distinguishable at a glance. */
const KEY_GLYPH: Record<TemplateVM["templateKey"], string> = {
  initial_email: "①",
  followup_day3: "②",
  followup_day7: "③",
};

function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

function TemplateEditor({
  template,
  variables,
  productId,
  productName,
  onSaved,
}: {
  template: TemplateVM;
  variables: string[];
  productId: number | null;
  productName: string | null;
  onSaved: () => void;
}) {
  const [subject, setSubject] = useState(template.subject);
  const [body, setBody] = useState(template.body);
  const [showPreview, setShowPreview] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  // Sync local state when server data changes (e.g. after reset)
  useEffect(() => {
    setSubject(template.subject);
    setBody(template.body);
  }, [template.subject, template.body, productId]);

  const debouncedSubject = useDebounced(subject, 500);
  const debouncedBody = useDebounced(body, 500);
  const { data: preview, isFetching: previewLoading } = trpc.leadgen.templates.preview.useQuery(
    { subject: debouncedSubject, body: debouncedBody, productId },
    { enabled: showPreview && debouncedBody.trim().length > 0 },
  );

  const saveMutation = trpc.leadgen.templates.save.useMutation({
    onSuccess: () => {
      toast.success(`${template.name} saved`);
      onSaved();
    },
    onError: e => toast.error(e.message),
  });
  const resetMutation = trpc.leadgen.templates.reset.useMutation({
    onSuccess: () => {
      toast.success(`${template.name} reset to default`);
      onSaved();
    },
    onError: e => toast.error(e.message),
  });

  const dirty = subject !== template.subject || body !== template.body;

  const insertVariable = (variable: string) => {
    const el = bodyRef.current;
    if (!el) {
      setBody(b => b + variable);
      return;
    }
    const start = el.selectionStart ?? body.length;
    const end = el.selectionEnd ?? body.length;
    const next = body.slice(0, start) + variable + body.slice(end);
    setBody(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + variable.length;
      el.setSelectionRange(pos, pos);
    });
  };

  return (
    <Panel
      style={{
        // A live override gets an accent rule; inherited copy stays neutral so
        // "what is actually mine" is legible without reading the badge.
        borderLeft: `3px solid ${
          dirty
            ? "var(--warn)"
            : (productId != null ? template.level === "product" : template.isCustomized)
              ? "var(--accent-t)"
              : "var(--border-strong)"
        }`,
      }}
    >
      <div
        className="px-4 py-3 flex flex-wrap items-center gap-2"
        style={{ borderBottom: "1px solid var(--border-t)", background: "var(--surface-2)" }}
      >
        <span aria-hidden style={{ color: "var(--text-3)" }} className="text-[13px]">
          {KEY_GLYPH[template.templateKey]}
        </span>
        <span
          className="text-[9px] font-bold uppercase tracking-[0.16em]"
          style={{ color: "var(--text-3)" }}
        >
          {KEY_LABELS[template.templateKey]}
        </span>
        <span className="text-sm font-bold" style={{ color: "var(--text)" }}>
          {template.name}
        </span>
        {productId != null ? (
          template.level === "product" ? (
            <Badge role="accent" glyph="◆" title="A product-specific override exists and is in use">
              Product override
            </Badge>
          ) : (
            <Badge
              role="muted"
              ghost
              glyph="↧"
              title={
                template.level === "account"
                  ? "Inherited from your account default — saving creates a product-specific copy"
                  : "Built-in default — saving creates a product-specific copy"
              }
            >
              Inherited · {template.level === "account" ? "account" : "built-in"}
            </Badge>
          )
        ) : template.isCustomized ? (
          <Badge role="accent" glyph="◆" title="You have edited this away from the built-in default">
            Customised
          </Badge>
        ) : (
          <Badge role="muted" ghost glyph="○" title="Still the built-in default text">
            Built-in default
          </Badge>
        )}
        {dirty ? (
          <Badge role="warn" glyph="●" title="Edited in this browser but not yet saved to the server">
            Unsaved
          </Badge>
        ) : null}
        <div className="ml-auto flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-[10px] uppercase tracking-[0.16em]"
            onClick={() => setShowPreview(p => !p)}
          >
            <Eye className="h-3 w-3 mr-1" /> {showPreview ? "Hide preview" : "Preview"}
          </Button>
          {(productId != null ? template.level === "product" : template.isCustomized) && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-[10px] uppercase tracking-[0.16em]"
              disabled={resetMutation.isPending}
              onClick={() => resetMutation.mutate({ templateKey: template.templateKey, productId })}
            >
              <RotateCcw className="h-3 w-3 mr-1" /> {productId != null ? "Remove override" : "Reset to default"}
            </Button>
          )}
          <Button
            size="sm"
            className="h-7 text-[10px] uppercase tracking-[0.16em]"
            disabled={saveMutation.isPending || !dirty || body.trim().length === 0}
            onClick={() => saveMutation.mutate({ templateKey: template.templateKey, subject, body, productId })}
          >
            <Save className="h-3 w-3 mr-1" />{" "}
            {saveMutation.isPending ? "Saving…" : productId != null && template.level !== "product" ? `Save for ${productName ?? "product"}` : "Save"}
          </Button>
        </div>
      </div>

      <div className={`grid ${showPreview ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1"}`}>
        <div className="p-4 space-y-3.5">
          <div className="space-y-1.5">
            <Label className="kv-key">Subject</Label>
            <Input value={subject} onChange={e => setSubject(e.target.value)} className="h-9 text-sm" />
          </div>
          <div className="space-y-1.5">
            <Label className="kv-key">Body</Label>
            <Textarea
              ref={bodyRef}
              rows={10}
              value={body}
              onChange={e => setBody(e.target.value)}
              className="text-xs leading-relaxed"
              style={{ fontFamily: "var(--font-mono)" }}
            />
          </div>
          <div>
            <p className="kv-key mb-1.5">Insert variable at cursor</p>
            <div className="flex flex-wrap gap-1.5">
              {variables.map(v => (
                <button
                  key={v}
                  type="button"
                  className="text-[10px] px-2 py-1 press-t transition-colors"
                  style={{
                    fontFamily: "var(--font-mono)",
                    border: "1px solid var(--border-strong)",
                    color: "var(--text-2)",
                    background: "var(--surface-2)",
                  }}
                  onClick={() => insertVariable(v)}
                  title={`Insert ${v} at the cursor position`}
                >
                  {v}
                </button>
              ))}
            </div>
            <p className="text-[10px] mt-2 leading-relaxed" style={{ color: "var(--text-3)" }}>
              A variable with no value for a given lead is left out at send time rather than printed
              as an empty placeholder.
            </p>
          </div>
        </div>

        {showPreview && (
          <div
            className="p-4"
            style={{ borderTop: "1px solid var(--border-t)", background: "var(--surface-2)" }}
          >
            <div className="flex items-center gap-2 mb-3">
              <Dot state={previewLoading ? "warn" : "idle"} />
              <p className="kv-key">
                Live preview · sample lead{previewLoading ? " · rendering" : ""}
              </p>
            </div>
            {preview ? (
              <div className="space-y-2.5">
                {preview.subject && (
                  <p
                    className="text-sm font-bold pb-2"
                    style={{ color: "var(--text)", borderBottom: "1px solid var(--border-t)" }}
                  >
                    {preview.subject}
                  </p>
                )}
                <p
                  className="text-sm whitespace-pre-wrap leading-relaxed"
                  style={{ color: "var(--text-2)" }}
                >
                  {preview.body}
                </p>
                <p className="text-[10px] pt-2" style={{ color: "var(--text-3)" }}>
                  Rendered against a synthetic sample lead — not a real recipient.
                </p>
              </div>
            ) : (
              <Skeleton className="h-40 w-full" />
            )}
          </div>
        )}
      </div>
    </Panel>
  );
}

export default function TemplatesPage() {
  const utils = trpc.useUtils();
  const [productId, setProductId] = useState<number | null>(null);
  const { data: products } = trpc.leadgen.products.list.useQuery();
  const { data, isLoading } = trpc.leadgen.templates.list.useQuery({ productId });
  const productName = productId != null ? products?.find(p => p.id === productId)?.name ?? null : null;

  return (
    <div className="container py-6 sm:py-8">
      <PageHeader
        eyebrow="Outreach copy"
        title="Templates"
        subtitle="Three-step sequence · variables filled per lead at send time"
      />

      <Panel className="p-4 mb-6">
        <div className="flex items-start gap-2.5 mb-4">
          <Dot state="idle" className="mt-1.5" />
          <p className="text-xs leading-relaxed max-w-2xl" style={{ color: "var(--text-2)" }}>
            These templates power the initial email and the Day 3 / Day 7 follow-ups. Where a
            template is customised, sent mail uses your text instead of AI-generated copy. Variables
            such as <code className="code-t">{"{{company_name}}"}</code> are substituted with each
            lead's stored data at send time — a variable the lead has no value for is dropped, never
            sent as a literal placeholder.
          </p>
        </div>

        <div
          className="flex flex-wrap items-center gap-3 pt-3.5"
          style={{ borderTop: "1px solid var(--border-t)" }}
        >
          <span className="kv-key">Template set</span>
          <Select
            value={productId == null ? "account" : String(productId)}
            onValueChange={v => setProductId(v === "account" ? null : Number(v))}
          >
            <SelectTrigger className="w-64 h-9 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="account">Account default (all products)</SelectItem>
              {(products ?? []).map(p => (
                <SelectItem key={p.id} value={String(p.id)}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-xs max-w-xl leading-relaxed" style={{ color: "var(--text-3)" }}>
            {productId == null
              ? "Editing account-wide templates — used by every product that has no override of its own."
              : `Editing templates for ${productName ?? "this product"}. Leads of this product use these; every other product falls back to the account default.`}
          </span>
        </div>
      </Panel>

      {isLoading ? (
        <div>
          <SectionLabel>Loading templates</SectionLabel>
          <div className="space-y-4">
            {[1, 2, 3].map(i => <Skeleton key={i} className="h-64 w-full" />)}
          </div>
        </div>
      ) : (
        <div>
          <SectionLabel count={(data?.templates ?? []).length}>
            Sequence steps · in send order
          </SectionLabel>
          <div className="space-y-6">
            {(data?.templates ?? []).map(t => (
              <TemplateEditor
                key={`${t.templateKey}-${productId ?? "account"}`}
                template={t as TemplateVM}
                variables={data?.variables ?? []}
                productId={productId}
                productName={productName}
                onSaved={() => utils.leadgen.templates.list.invalidate()}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
