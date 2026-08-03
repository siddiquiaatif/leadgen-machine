import { useEffect, useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { PageHeader, EmptyState } from "@/components/leadline/SwissBits";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import type { Product } from "../../../drizzle/schema";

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
    <div className="container py-6">
      <PageHeader
        title="Products"
        subtitle="Products and ideal customer profiles"
        actions={
          <Button onClick={openCreate} className="font-mono-label text-xs">
            <Plus className="h-4 w-4 mr-1" /> New product
          </Button>
        }
      />

      {isLoading ? (
        <div className="grid md:grid-cols-2 gap-4">
          <Skeleton className="h-52" />
          <Skeleton className="h-52" />
        </div>
      ) : (products ?? []).length === 0 ? (
        <EmptyState
          title="No products yet"
          description="Create your first product with its ideal customer profile — industry, company size, job titles, and geography — so the AI knows who to find."
          action={
            <Button onClick={openCreate} className="font-mono-label text-xs">
              <Plus className="h-4 w-4 mr-1" /> Create product
            </Button>
          }
        />
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {(products ?? []).map(p => (
            <div key={p.id} className="border border-border p-5 flex flex-col">
              <div className="flex items-start justify-between gap-3 mb-3">
                <div className="flex items-center gap-2">
                  <span className="swiss-square" />
                  <h3 className="swiss-heading text-xl">{p.name}</h3>
                </div>
                <div className="flex gap-1">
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
                    <Trash2 className="h-4 w-4 text-primary" />
                  </Button>
                </div>
              </div>
              {p.description ? (
                <p className="text-sm text-muted-foreground mb-4 line-clamp-2">{p.description}</p>
              ) : null}
              <div className="swiss-rule mb-3" />
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                <div>
                  <dt className="font-mono-label text-[9px] text-muted-foreground">Industry</dt>
                  <dd className="truncate">{p.icpIndustry || "—"}</dd>
                </div>
                <div>
                  <dt className="font-mono-label text-[9px] text-muted-foreground">Company size</dt>
                  <dd className="truncate">{p.icpCompanySize || "—"}</dd>
                </div>
                <div>
                  <dt className="font-mono-label text-[9px] text-muted-foreground">Job titles</dt>
                  <dd className="truncate">{p.icpJobTitles || "—"}</dd>
                </div>
                <div>
                  <dt className="font-mono-label text-[9px] text-muted-foreground">Geography</dt>
                  <dd className="truncate">{p.icpGeography || "—"}</dd>
                </div>
              </dl>
            </div>
          ))}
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
            <DialogTitle className="swiss-heading text-xl flex items-center gap-2">
              <span className="swiss-square" />
              {editing ? "Edit product" : "New product"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label className="font-mono-label text-[10px]">Product name *</Label>
              <div className="flex gap-2">
                <Input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder="e.g. LoadGo" className="flex-1" />
                <Button
                  type="button"
                  variant="outline"
                  onClick={generateWithAI}
                  disabled={!form.name.trim() || generateMutation.isPending}
                  className="font-mono-label text-[10px] shrink-0"
                  title="Research this product name on the web and auto-fill the fields below"
                >
                  <Sparkles className="h-3.5 w-3.5 mr-1" />
                  {generateMutation.isPending ? "Researching…" : "Generate with AI"}
                </Button>
              </div>
              {generateMutation.isPending ? (
                <p className="text-[11px] text-muted-foreground animate-pulse">
                  Searching the web for “{form.name.trim()}” and drafting details — this takes ~20–40 seconds…
                </p>
              ) : null}
              {generateMutation.data?.researchSummary && !generateMutation.isPending ? (
                <p className="text-[11px] text-muted-foreground border border-border p-2 mt-1 max-h-24 overflow-y-auto">
                  {generateMutation.data.researchSummary.replace(/^(FOUND|NOT_FOUND):\s*/i, "")}
                </p>
              ) : null}
              {genError && !generateMutation.isPending ? (
                <div className="border border-primary p-2 mt-1 space-y-1.5">
                  <p className="font-mono-label text-[10px] text-primary">AI generation failed</p>
                  <p className="text-[11px] text-muted-foreground">{genError}</p>
                  <p className="text-[11px] text-muted-foreground">
                    Nothing you typed was lost — fix the stack and press Retry, or fill the fields in
                    by hand and save.
                  </p>
                  <div className="flex gap-2 pt-0.5">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={generateWithAI}
                      className="font-mono-label text-[10px] h-7"
                    >
                      Retry
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => window.open("/settings", "_blank", "noopener")}
                      className="font-mono-label text-[10px] h-7"
                    >
                      Check AI settings
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono-label text-[10px]">Description <span className="text-muted-foreground normal-case">(optional)</span></Label>
              <Textarea rows={2} value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} placeholder="What the product does" />
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono-label text-[10px]">Value proposition <span className="text-muted-foreground normal-case">(optional)</span></Label>
              <Textarea rows={2} value={form.valueProposition} onChange={e => setForm(f => ({ ...f, valueProposition: e.target.value }))} placeholder="Why customers buy it" />
            </div>
            <div className="swiss-rule" />
            <p className="font-mono-label text-[10px] text-muted-foreground">Ideal customer profile (optional — improves AI targeting)</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="font-mono-label text-[10px]">Industry</Label>
                <Input value={form.icpIndustry} onChange={e => setForm(f => ({ ...f, icpIndustry: e.target.value }))} placeholder="e.g. Logistics" />
              </div>
              <div className="space-y-1.5">
                <Label className="font-mono-label text-[10px]">Company size</Label>
                <Input value={form.icpCompanySize} onChange={e => setForm(f => ({ ...f, icpCompanySize: e.target.value }))} placeholder="e.g. 10-200" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono-label text-[10px]">Target job titles</Label>
              <Input value={form.icpJobTitles} onChange={e => setForm(f => ({ ...f, icpJobTitles: e.target.value }))} placeholder="e.g. Operations Manager, Fleet Owner" />
            </div>
            <div className="space-y-1.5">
              <Label className="font-mono-label text-[10px]">Geography</Label>
              <Input value={form.icpGeography} onChange={e => setForm(f => ({ ...f, icpGeography: e.target.value }))} placeholder="e.g. India" />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={closeDialog}
              disabled={generateMutation.isPending}
              className="font-mono-label text-xs"
            >
              Cancel
            </Button>
            <Button onClick={submit} disabled={pending || generateMutation.isPending} className="font-mono-label text-xs">
              {pending ? "Saving…" : editing ? "Save changes" : "Create product"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
