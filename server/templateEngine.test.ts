import { describe, expect, it } from "vitest";
import { DEFAULT_TEMPLATES, TEMPLATE_VARIABLES, renderTemplate, varsFromLead } from "./templateEngine";

describe("renderTemplate", () => {
  it("replaces all supported variables", () => {
    const out = renderTemplate(
      {
        subject: "Idea for {{company_name}}",
        body: "Hi {{contact_name}}, {{product_name}} gives you {{value_prop}} — fixing {{pain_point}}. — {{sender_name}}",
      },
      {
        contactName: "Priya",
        companyName: "Acme",
        productName: "LoadGo",
        valueProp: "faster deliveries",
        senderName: "Aatif",
        painPoint: "slow logistics",
      },
    );
    expect(out.subject).toBe("Idea for Acme");
    expect(out.body).toBe("Hi Priya, LoadGo gives you faster deliveries — fixing slow logistics. — Aatif");
  });

  it("falls back to sensible defaults when variables are missing", () => {
    const out = renderTemplate({ subject: "For {{company_name}}", body: "Hi {{contact_name}}, from {{sender_name}}" }, {});
    expect(out.subject).toBe("For your company");
    expect(out.body).toBe("Hi there, from The Team");
  });

  it("leaves unknown variables untouched", () => {
    const out = renderTemplate({ body: "Hello {{unknown_var}}" }, {});
    expect(out.body).toBe("Hello {{unknown_var}}");
  });

  it("tolerates whitespace inside braces", () => {
    const out = renderTemplate({ body: "Hi {{ contact_name }}" }, { contactName: "Sam" });
    expect(out.body).toBe("Hi Sam");
  });
});

describe("default templates", () => {
  it("provides all three sequence templates using only supported variables", () => {
    const keys = Object.keys(DEFAULT_TEMPLATES);
    expect(keys).toEqual(["initial_email", "followup_day3", "followup_day7"]);
    const supported = new Set(TEMPLATE_VARIABLES.map(v => v.replace(/[{}]/g, "")));
    for (const key of keys) {
      const tpl = DEFAULT_TEMPLATES[key as keyof typeof DEFAULT_TEMPLATES];
      const used = [...`${tpl.subject}\n${tpl.body}`.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map(m => m[1]);
      expect(used.length).toBeGreaterThan(0);
      for (const v of used) expect(supported.has(v)).toBe(true);
    }
  });

  it("default templates render cleanly with lead-derived variables", () => {
    const lead = {
      contactName: "Ravi",
      companyName: "Speedy Movers",
      painPoints: "High fuel costs. Poor route planning.",
      jobTitle: null,
    } as never;
    const product = { name: "LoadGo", valueProposition: "cut logistics costs by 30%" } as never;
    const vars = varsFromLead(lead, product, "Aatif");
    const out = renderTemplate(DEFAULT_TEMPLATES.initial_email, vars);
    expect(out.subject).toBe("Quick idea for Speedy Movers");
    expect(out.body).toContain("Hi Ravi,");
    expect(out.body).toContain("High fuel costs");
    expect(out.body).toContain("LoadGo");
    expect(out.body).not.toMatch(/\{\{/);
  });
});

describe("varsFromLead", () => {
  it("uses first pain point sentence and job title fallback for contact", () => {
    const lead = { contactName: null, jobTitle: "Operations Manager", companyName: "Acme", painPoints: "Slow deliveries; angry customers" } as never;
    const vars = varsFromLead(lead, undefined, null);
    expect(vars.contactName).toBe("Operations Manager");
    expect(vars.painPoint).toBe("Slow deliveries");
    expect(vars.productName).toBeNull();
  });
});
