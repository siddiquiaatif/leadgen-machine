import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { PageHeader } from "@/components/leadline/SwissBits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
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
  initial_email: "DAY 1 — INITIAL EMAIL",
  followup_day3: "DAY 3 — FOLLOW-UP",
  followup_day7: "DAY 7 — FINAL FOLLOW-UP",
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
    <div className="border border-border">
      <div className="border-b border-border bg-secondary/50 px-4 py-3 flex flex-wrap items-center gap-2">
        <span className="font-mono-label text-[10px]">{KEY_LABELS[template.templateKey]}</span>
        <span className="text-sm font-medium">{template.name}</span>
        {productId != null ? (
          template.level === "product" ? (
            <span className="font-mono-label text-[9px] border border-primary text-primary px-1.5 py-0.5">
              PRODUCT-SPECIFIC
            </span>
          ) : (
            <span
              className="font-mono-label text-[9px] border border-border text-muted-foreground px-1.5 py-0.5"
              title={template.level === "account" ? "Inherited from your account default — save to create a product-specific copy" : "Built-in default — save to create a product-specific copy"}
            >
              INHERITED — {template.level === "account" ? "ACCOUNT" : "BUILT-IN"}
            </span>
          )
        ) : (
          template.isCustomized && (
            <span className="font-mono-label text-[9px] border border-primary text-primary px-1.5 py-0.5">CUSTOMIZED</span>
          )
        )}
        {dirty && (
          <span className="font-mono-label text-[9px] border border-amber-600 text-amber-600 px-1.5 py-0.5">UNSAVED</span>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            className="font-mono-label text-[10px] h-7"
            onClick={() => setShowPreview(p => !p)}
          >
            <Eye className="h-3 w-3 mr-1" /> {showPreview ? "Hide preview" : "Preview"}
          </Button>
          {(productId != null ? template.level === "product" : template.isCustomized) && (
            <Button
              size="sm"
              variant="outline"
              className="font-mono-label text-[10px] h-7"
              disabled={resetMutation.isPending}
              onClick={() => resetMutation.mutate({ templateKey: template.templateKey, productId })}
            >
              <RotateCcw className="h-3 w-3 mr-1" /> {productId != null ? "Remove override" : "Reset to default"}
            </Button>
          )}
          <Button
            size="sm"
            className="font-mono-label text-[10px] h-7"
            disabled={saveMutation.isPending || !dirty || body.trim().length === 0}
            onClick={() => saveMutation.mutate({ templateKey: template.templateKey, subject, body, productId })}
          >
            <Save className="h-3 w-3 mr-1" />{" "}
            {saveMutation.isPending ? "Saving…" : productId != null && template.level !== "product" ? `Save for ${productName ?? "product"}` : "Save"}
          </Button>
        </div>
      </div>

      <div className={`grid ${showPreview ? "md:grid-cols-2" : "grid-cols-1"}`}>
        <div className="p-4 space-y-3">
          <div className="space-y-1.5">
            <Label className="font-mono-label text-[10px]">Subject</Label>
            <Input value={subject} onChange={e => setSubject(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label className="font-mono-label text-[10px]">Body</Label>
            <Textarea ref={bodyRef} rows={10} value={body} onChange={e => setBody(e.target.value)} className="font-mono text-xs" />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {variables.map(v => (
              <button
                key={v}
                type="button"
                className="font-mono-label text-[9px] border border-border px-2 py-1 hover:bg-foreground hover:text-background transition-colors"
                onClick={() => insertVariable(v)}
                title={`Insert ${v} at cursor`}
              >
                {v}
              </button>
            ))}
          </div>
        </div>

        {showPreview && (
          <div className="p-4 border-t md:border-t-0 md:border-l border-border bg-secondary/30">
            <p className="font-mono-label text-[10px] text-muted-foreground mb-3">
              LIVE PREVIEW (SAMPLE LEAD){previewLoading ? " — RENDERING…" : ""}
            </p>
            {preview ? (
              <div className="space-y-2">
                {preview.subject && (
                  <p className="text-sm font-medium border-b border-border pb-2">{preview.subject}</p>
                )}
                <p className="text-sm whitespace-pre-wrap leading-relaxed">{preview.body}</p>
              </div>
            ) : (
              <Skeleton className="h-40" />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function TemplatesPage() {
  const utils = trpc.useUtils();
  const [productId, setProductId] = useState<number | null>(null);
  const { data: products } = trpc.leadgen.products.list.useQuery();
  const { data, isLoading } = trpc.leadgen.templates.list.useQuery({ productId });
  const productName = productId != null ? products?.find(p => p.id === productId)?.name ?? null : null;

  return (
    <div className="container py-6">
      <PageHeader
        title="Templates"
        subtitle="Customize the emails your sequences send — variables are filled per lead"
      />
      <p className="text-sm text-muted-foreground mb-4 max-w-2xl">
        These templates power your outreach emails and Day 3 / Day 7 follow-ups. When a template is
        customized, sent emails use it instead of the AI-generated copy. Variables like{" "}
        <code className="text-xs border border-border px-1">{"{{company_name}}"}</code> are replaced
        with each lead's real data at send time.
      </p>

      <div className="mb-6 flex flex-wrap items-center gap-3 border border-border bg-secondary/30 px-4 py-3">
        <span className="font-mono-label text-[10px]">TEMPLATE SET</span>
        <Select
          value={productId == null ? "account" : String(productId)}
          onValueChange={v => setProductId(v === "account" ? null : Number(v))}
        >
          <SelectTrigger className="w-64 h-8">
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
        <span className="text-xs text-muted-foreground">
          {productId == null
            ? "Editing account-wide templates — used by every product without its own override."
            : `Editing templates for ${productName ?? "this product"} — leads of this product use these; others fall back to the account default.`}
        </span>
      </div>

      {isLoading ? (
        <div className="space-y-4">
          {[1, 2, 3].map(i => <Skeleton key={i} className="h-64" />)}
        </div>
      ) : (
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
      )}
    </div>
  );
}
