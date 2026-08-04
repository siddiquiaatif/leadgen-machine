import { useEffect, useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import {
  PageHeader,
  EmptyState,
  Panel,
  Badge,
  Dot,
  Skeleton,
  SectionLabel,
  NO_VALUE,
} from "@/components/leadline/Terminal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import type { Product } from "../../../drizzle/schema";

/**
 * One ICP field. A blank field renders an em-dash in muted text plus a dashed
 * "not set" badge — an unset targeting axis is missing information, not a
 * neutral default, and the AI's aim is worse for it.
 */
function IcpField({ label, value }: { label: string; value: string | null }) {
  const set = Boolean(value && value.trim());
  return (
    <div className="min-w-0">
      <dt className="kv-key">{label}</dt>
      <dd
        className="truncate text-sm mt-0.5"
        style={{ color: set ? "var(--text)" : "var(--text-3)" }}
        title={set ? value! : `${label} not set`}
      >
        {set ? value : NO_VALUE}
      </dd>
    </div>
  );
}

interface ProductForm {
  name: string;
  description: string;
  valueProposition: string;
  icpIndustry: string;
  icpCompanySize: string;
  icpJobTitles: string;
  icpGeography: string;
}

const emptyForm: ProductForm = {
  name: "",
  description: "",
  valueProposition: "",
  icpIndustry: "",
  icpCompanySize: "",
  icpJobTitles: "",
  icpGeography: "",
};

export default function ProductsPage() {
  const utils = trpc.useUtils();
  const { data: products, isLoading } = trpc.leadgen.products.list.useQuery();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [form, setForm] = useState<ProductForm>(emptyForm);
  // Kept in state (not read off the mutation) so it survives a retry and can be
  // cleared explicitly. A failed generation must never lose the typed name.
  const [genError, setGenError] = useState<string>("");

  const createMutation = trpc.leadgen.products.create.useMutation({
    onSuccess: () => {
      utils.leadgen.products.list.invalidate();
      toast.success("Product created");
      setDialogOpen(false);
    },
    onError: e => toast.error(e.message),
  });
  const updateMutation = trpc.leadgen.products.update.useMutation({
    onSuccess: () => {
      utils.leadgen.products.list.invalidate();
      toast.success("Product updated");
      setDialogOpen(false);
    },
    onError: e => toast.error(e.message),
  });
  const removeMutation = trpc.leadgen.products.remove.useMutation({
    onSuccess: () => {
      utils.leadgen.products.list.invalidate();
      toast.success("Product deleted");
    },
    onError: e => toast.error(e.message),
  });
  const generateMutation = trpc.leadgen.products.generateDetails.useMutation({
    onSuccess: details => {
      setGenError("");
      setForm(f => ({
        ...f,
        description: details.description,
        valueProposition: details.valueProposition,
        icpIndustry: details.icpIndustry,
        icpCompanySize: details.icpCompanySize,
        icpJobTitles: details.icpJobTitles,
        icpGeography: details.icpGeography,
      }));
      toast.success(
        details.foundOnWeb
          ? "Details generated from web research — review and adjust before saving"
          : "No public info found — details inferred from the name; review before saving",
      );
    },
    onError: e => {
      // Surface inline as well as via toast: the dialog stays open so the user can
      // start their tunnel and hit Generate again without retyping anything.
      setGenError(e.message);
      toast.error(`AI generation failed: ${e.message}`);
    },
  });

  const generateWithAI = () => {
    if (!form.name.trim()) {
      toast.error("Enter a product name first");
      return;
    }
    setGenError("");
    const hints = [form.description.trim(), form.valueProposition.trim()].filter(Boolean).join(". ");
    generateMutation.mutate({ name: form.name.trim(), hints: hints || undefined });
  };

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setGenError("");
    setDialogOpen(true);
  };

  // Deep-link: /products?new=1 opens the create dialog
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("new") === "1") {
      setEditing(null);
      setForm(emptyForm);
      setGenError("");
      setDialogOpen(true);
    }
  }, []);

  const openEdit = (p: Product) => {
    setEditing(p);
    setForm({
      name: p.name,
      description: p.description ?? "",
      valueProposition: p.valueProposition ?? "",
      icpIndustry: p.icpIndustry ?? "",
      icpCompanySize: p.icpCompanySize ?? "",
      icpJobTitles: p.icpJobTitles ?? "",
      icpGeography: p.icpGeography ?? "",
    });
    setGenError("");
    setDialogOpen(true);
  };

  const submit = () => {
    if (!form.name.trim()) {
      toast.error("Product name is required");
      return;
    }
    // Only name is required; normalize empty optional fields to undefined
    const payload = {
      name: form.name.trim(),
      description: form.description.trim() || undefined,
      valueProposition: form.valueProposition.trim() || undefined,
      icpIndustry: form.icpIndustry.trim() || undefined,
      icpCompanySize: form.icpCompanySize.trim() || undefined,
      icpJobTitles: form.icpJobTitles.trim() || undefined,
      icpGeography: form.icpGeography.trim() || undefined,
    };
    if (editing) {
      updateMutation.mutate({ id: editing.id, ...payload });
    } else {
      createMutation.mutate(payload);
    }
  };

  const pending = createMutation.isPending || updateMutation.isPending;
  // While a generation is in flight the dialog is locked: an accidental
  // outside-click or Esc must not discard an in-progress research run.
  const closeDialog = () => {
    if (generateMutation.isPending) return;
    setDialogOpen(false);
  };

  return (
    <div className="container py-6 sm:py-8">
      <PageHeader
        eyebrow="Targeting"
        title="Products"
        subtitle="Products · ideal customer profiles · what discovery aims at"
        actions={
          <Button onClick={openCreate} className="h-9 text-[10px] uppercase tracking-[0.18em]">
            <Plus className="h-3.5 w-3.5 mr-1.5" /> New product
          </Button>
        }
      />

      {isLoading ? (
        <div>
          <SectionLabel>Loading products</SectionLabel>
          <div className="grid md:grid-cols-2 gap-4">
            <Skeleton className="h-52 w-full" />
            <Skeleton className="h-52 w-full" />
          </div>
        </div>
      ) : (products ?? []).length === 0 ? (
        <EmptyState
          glyph="◫"
          title="No products yet"
          description="Create your first product with its ideal customer profile — industry, company size, job titles, and geography — so the AI knows who to find."
          action={
            <Button onClick={openCreate} className="h-9 text-[10px] uppercase tracking-[0.18em]">
              <Plus className="h-3.5 w-3.5 mr-1.5" /> Create product
            </Button>
          }
        />
      ) : (
        <div>
          <SectionLabel count={(products ?? []).length}>Products</SectionLabel>
          <div className="grid md:grid-cols-2 gap-4">
            {(products ?? []).map(p => {
              const icp = [p.icpIndustry, p.icpCompanySize, p.icpJobTitles, p.icpGeography];
              const setCount = icp.filter(v => v && v.trim()).length;
              return (
                <Panel
                  key={p.id}
                  hoverable
                  className="p-5 flex flex-col"
                  style={{
                    borderLeft: `3px solid ${setCount === 4 ? "var(--ok)" : setCount === 0 ? "var(--border-strong)" : "var(--warn)"}`,
                  }}
                >
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <Dot state={setCount === 4 ? "ok" : setCount === 0 ? "off" : "warn"} />
                      <h3
                        className="text-lg font-extrabold uppercase tracking-[-0.01em] truncate"
                        style={{ color: "var(--text)" }}
                        title={p.name}
                      >
                        {p.name}
                      </h3>
                    </div>
                    <div className="flex gap-1 shrink-0">
                      <Button variant="ghost" size="icon" onClick={() => openEdit(p)} aria-label="Edit">
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Delete"
                        onClick={() => {
                          if (confirm(`Delete product "${p.name}"? Leads will remain but lose their product link.`)) {
                            removeMutation.mutate({ id: p.id });
                          }
                        }}
                      >
                        <Trash2 className="h-4 w-4" style={{ color: "var(--err)" }} />
                      </Button>
                    </div>
                  </div>
                  {p.description ? (
                    <p className="text-sm mb-4 line-clamp-2 leading-relaxed" style={{ color: "var(--text-2)" }}>
                      {p.description}
                    </p>
                  ) : (
                    <p className="text-sm mb-4" style={{ color: "var(--text-3)" }}>
                      No description recorded.
                    </p>
                  )}
                  <div className="h-px mb-3" style={{ background: "var(--border-t)" }} />
                  <div className="flex items-center gap-2 mb-3">
                    <p className="kv-key">Ideal customer profile</p>
                    {setCount === 4 ? (
                      <Badge role="ok" glyph="✓">Complete</Badge>
                    ) : setCount === 0 ? (
                      <Badge role="muted" ghost title="Discovery has no targeting axes to work from">
                        Not set
                      </Badge>
                    ) : (
                      <Badge role="warn" title="Unset axes are not applied as filters">
                        {setCount}/4 set
                      </Badge>
                    )}
                  </div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5">
                    <IcpField label="Industry" value={p.icpIndustry} />
                    <IcpField label="Company size" value={p.icpCompanySize} />
                    <IcpField label="Job titles" value={p.icpJobTitles} />
                    <IcpField label="Geography" value={p.icpGeography} />
                  </dl>
                </Panel>
              );
            })}
          </div>
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={next => (next ? setDialogOpen(true) : closeDialog())}>
        <DialogContent
          className="max-w-lg max-h-[90vh] overflow-y-auto"
          onInteractOutside={e => {
            if (generateMutation.isPending) e.preventDefault();
          }}
          onEscapeKeyDown={e => {
            if (generateMutation.isPending) e.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-xl font-extrabold uppercase tracking-[-0.01em] flex items-center gap-2">
              <Dot state={editing ? "idle" : "ok"} />
              {editing ? "Edit product" : "New product"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label className="kv-key">Product name — required</Label>
              <div className="flex gap-2">
                <Input
                  value={form.name}
                  onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                  placeholder="e.g. LoadGo"
                  className="flex-1 h-9 text-sm"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={generateWithAI}
                  disabled={!form.name.trim() || generateMutation.isPending}
                  className="h-9 text-[10px] uppercase tracking-[0.16em] shrink-0"
                  title="Research this product name on the web and auto-fill the fields below"
                >
                  <Sparkles className="h-3.5 w-3.5 mr-1" />
                  {generateMutation.isPending ? "Researching…" : "Generate with AI"}
                </Button>
              </div>
              {generateMutation.isPending ? (
                <p className="text-[11px] flex items-start gap-2" style={{ color: "var(--text-3)" }}>
                  <Dot state="warn" pulse className="mt-1.5" />
                  Searching the web for “{form.name.trim()}” and drafting details — this takes ~20–40 seconds…
                </p>
              ) : null}
              {generateMutation.data?.researchSummary && !generateMutation.isPending ? (
                <div
                  className="p-2.5 mt-1 max-h-28 overflow-y-auto custom-scrollbar"
                  style={{
                    border: "1px solid var(--border-t)",
                    borderLeft: `3px solid ${generateMutation.data.foundOnWeb ? "var(--ok)" : "var(--warn)"}`,
                  }}
                >
                  <p className="mb-1.5">
                    <Badge
                      role={generateMutation.data.foundOnWeb ? "ok" : "warn"}
                      glyph={generateMutation.data.foundOnWeb ? "✓" : "~"}
                      title={
                        generateMutation.data.foundOnWeb
                          ? "Drafted from public web results"
                          : "No public information found — fields are inferred from the name alone"
                      }
                    >
                      {generateMutation.data.foundOnWeb ? "From web research" : "Inferred from name"}
                    </Badge>
                  </p>
                  <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-2)" }}>
                    {generateMutation.data.researchSummary.replace(/^(FOUND|NOT_FOUND):\s*/i, "")}
                  </p>
                </div>
              ) : null}
              {genError && !generateMutation.isPending ? (
                <div
                  className="p-2.5 mt-1 space-y-1.5"
                  style={{ border: "1px solid var(--border-t)", borderLeft: "3px solid var(--err)" }}
                >
                  <p><Badge role="err" glyph="✕">AI generation failed</Badge></p>
                  <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-2)" }}>{genError}</p>
                  <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-3)" }}>
                    Nothing you typed was lost — fix the stack and press Retry, or fill the fields in
                    by hand and save.
                  </p>
                  <div className="flex gap-2 pt-0.5">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={generateWithAI}
                      className="h-7 text-[10px] uppercase tracking-[0.16em]"
                    >
                      Retry
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => window.open("/settings", "_blank", "noopener")}
                      className="h-7 text-[10px] uppercase tracking-[0.16em]"
                    >
                      Check AI settings
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <Label className="kv-key">Description — optional</Label>
              <Textarea rows={2} value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} placeholder="What the product does" />
            </div>
            <div className="space-y-1.5">
              <Label className="kv-key">Value proposition — optional</Label>
              <Textarea rows={2} value={form.valueProposition} onChange={e => setForm(f => ({ ...f, valueProposition: e.target.value }))} placeholder="Why customers buy it" />
            </div>
            <div className="h-px" style={{ background: "var(--border-t)" }} />
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.18em]" style={{ color: "var(--text-2)" }}>
                Ideal customer profile
              </p>
              <p className="text-[10px] mt-1" style={{ color: "var(--text-3)" }}>
                Optional, but each axis left blank is one the AI cannot aim with — it is not
                treated as "any".
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="kv-key">Industry</Label>
                <Input className="h-9 text-sm" value={form.icpIndustry} onChange={e => setForm(f => ({ ...f, icpIndustry: e.target.value }))} placeholder="e.g. Logistics" />
              </div>
              <div className="space-y-1.5">
                <Label className="kv-key">Company size</Label>
                <Input className="h-9 text-sm" value={form.icpCompanySize} onChange={e => setForm(f => ({ ...f, icpCompanySize: e.target.value }))} placeholder="e.g. 10-200" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="kv-key">Target job titles</Label>
              <Input className="h-9 text-sm" value={form.icpJobTitles} onChange={e => setForm(f => ({ ...f, icpJobTitles: e.target.value }))} placeholder="e.g. Operations Manager, Fleet Owner" />
            </div>
            <div className="space-y-1.5">
              <Label className="kv-key">Geography</Label>
              <Input className="h-9 text-sm" value={form.icpGeography} onChange={e => setForm(f => ({ ...f, icpGeography: e.target.value }))} placeholder="e.g. India" />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={closeDialog}
              disabled={generateMutation.isPending}
              className="h-9 text-[10px] uppercase tracking-[0.18em]"
            >
              Cancel
            </Button>
            <Button
              onClick={submit}
              disabled={pending || generateMutation.isPending}
              className="h-9 text-[10px] uppercase tracking-[0.18em]"
            >
              {pending ? "Saving…" : editing ? "Save changes" : "Create product"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
