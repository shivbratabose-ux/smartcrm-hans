// E-Annex Ultra quotation (9 Dec 2026): its own wording, notes and terms, and
// AMC printed as one row with its yearly increase (GRI), not a row per year.
// Run: node scripts/test-eannex-quote.mjs
import { HANS_CATALOGUE, QUOTE_CONFIG, CATALOGUE_SUPERSEDED, isSupersededValue } from "../src/data/quotationMasters.js";
import { resolveUnitPrice, computeLine, rowLineRules } from "../src/lib/quotation/pricingEngine.js";
import { billingClassOf } from "../src/lib/quotation/commercial.js";
import { computeAmc, amcTermText } from "../src/lib/quotation/amc.js";
import { quoteDocumentHtml } from "../src/lib/quotation/quoteDocument.js";
import { eannexNotesText, isEannexOnly } from "../src/lib/quotation/eannexNotes.js";
import { resolveTermSets, termSetFor } from "../src/lib/quotation/termSets.js";

let pass = 0, fail = 0;
const check = (label, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "✓" : "✗"} ${label}${ok ? "" : `\n    got:  ${JSON.stringify(got)}\n    want: ${JSON.stringify(want)}`}`);
};

const rowOf = (c) => HANS_CATALOGUE.find((r) => r.code === c);
const catalog = [{ id: "EANNEX", name: "E-Annex Ultra", modules: [] }];
const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");

function quoteFor(items, overrides = {}) {
  const lines = items.map(([code, qty = 1]) => {
    const p = rowOf(code);
    const { unitPrice } = resolveUnitPrice(p, { qty, config: QUOTE_CONFIG, fx: 1, currency: "INR", country: "India" });
    const line = { productCode: p.code, name: p.name, pricingModel: p.pricingModel, billingClass: billingClassOf(p), unit: p.unit, qty, months: 1, unitPriceResolved: unitPrice, discountPct: 0,
      ...rowLineRules(p, { qty, unitPrice, discountPct: 0, currency: "INR", fx: 1, customTotal: null }) };
    return { ...line, ...computeLine(line) };
  });
  const amc = computeAmc(lines, { config: QUOTE_CONFIG, catalogue: HANS_CATALOGUE, overrides });
  const notes = eannexNotesText({ validDays: 7, hasLicence: lines.some((l) => l.pricingModel === "One-time Licence") });
  const quote = {
    quoteNo: "DEL/SQ/0099/2627", createdDate: "2026-12-09", hosting: "Client", currency: "INR", status: "Draft", approvalStatus: "Not Required",
    items: lines.map((l) => ({ productCode: l.productCode, name: l.name, pricingModel: l.pricingModel, billingClass: l.billingClass, unit: l.unit, qty: l.qty, months: 1, unitPriceResolved: l.unitPriceResolved, discountPct: 0, lineTotal: l.lineTotal })),
    hans: { party: { name: "Sample Customs Brokers", country: "India" }, currency: "INR", hostingAsked: false, termsText: amc.applies ? [notes, amcTermText(amc, QUOTE_CONFIG)].join("\n") : notes, amc, milestones: [{ name: "With the order", pct: 100 }] },
  };
  return { amc, t: text(quoteDocumentHtml(quote, { priceRows: HANS_CATALOGUE, catalog, config: QUOTE_CONFIG, autoPrint: false })) };
}

console.log("Price row");
const p18 = rowOf("P18");
check("AMC ₹10,000 per branch, GRI 10% a year from the second AMC year, up to 15%", [p18.unit, p18.amcFixed, p18.amcEscalationPct, p18.amcEscalationMaxPct, p18.amcFixedYears, p18.amcEscalationEvery], ["Branch", 10000, 10, 15, 1, 1]);
check("a saved row still on the old flat AMC moves to the new GRI", [isSupersededValue("P18", "amcEscalationPct", 0), isSupersededValue("P18", "amcEscalationPct", 12), isSupersededValue("P17", "amcEscalationPct", 0)], [true, false, false]);
check("the old notes text is superseded too", isSupersededValue("P18", "notes", CATALOGUE_SUPERSEDED.P18.notes), true);

console.log("\nCommercial notes");
check("E-Annex only", [isEannexOnly(["EANNEX"]), isEannexOnly(["EANNEX", "iCAFFE"]), isEannexOnly([])], [true, false, false]);
check("licence quote", eannexNotesText({ validDays: 7, hasLicence: true }), "1. This quotation is valid for 7 days from its date.\n2. Each licence covers one location (branch), for up to 1+4 users; every further location is a licence of its own.");
check("services only: validity alone", eannexNotesText({ validDays: 10 }), "1. This quotation is valid for 10 days from its date.");

console.log("\nLicence, 2 branches");
const a = quoteFor([["P18", 2]]);
check("about: desktop software, shipping bills and bills of entry", [a.t.includes("E-Annex Ultra is Hans Infomatic's desktop software"), /web-based|SaaS/.test(a.t)], [true, false]);
check("plan: what it is for, licence per location", [a.t.includes("What it is for Preparation and filing of Shipping Bills and Bills of Entry"), a.t.includes("Licence Per location (branch), for up to 1+4 users")], [true, true]);
check("AMC: one row per branch per year, not a row per contract year", [a.t.includes("AMC: E-Annex Ultra Per branch per year ₹10,000 2 ₹20,000"), /AMC, contract year/.test(a.t)], [true, false]);
check("AMC section and GRI row", [a.t.includes("Annual maintenance (AMC) from contract year 2, billed annually in advance"), a.t.includes("Yearly increase (GRI): +10% a year, from contract year 3.")], [true, true]);
check("notes: no prepayment, recurring fees or 30 days", [/prepayment|Recurring fees|30 days/.test(a.t), a.t.includes("valid for 7 days from its date")], [false, true]);
check("the AMC note names the branch and the GRI", a.t.includes("AMC: ₹10,000 per branch per year, from contract year 2 (year 1 under warranty); yearly increase (GRI) +10% a year, from contract year 3."), true);
check("installation and training for a licence", [a.t.includes("Installation On your server and client machines"), a.t.includes("Training User guidance during installation")], [true, true]);
check("no browser or IIS / SQL server spec", /Chrome|IIS|SQL Server/.test(a.t), false);
check("E-Annex terms: licence per location, data on your machines", [a.t.includes("Licence. Each licence is for one location (branch)"), a.t.includes("Your data. Your data is stored on your own machines"), /500 rupees per GB/.test(a.t)], [true, true, false]);
check("payment: 100% with the order", a.t.includes("One-time charges 100% (₹1,10,000) with the order."), true);

console.log("\nGRI set to 12% by the rep");
const b = quoteFor([["P18", 1]], { lineEscalation: { P18: 12 } });
check("no approval, and the quote prints 12%", [b.amc.breached, b.t.includes("Yearly increase (GRI): +12% a year, from contract year 3.")], [false, true]);
check("18% needs approval", quoteFor([["P18", 1]], { lineEscalation: { P18: 18 } }).amc.breached, true);

console.log("\nServices only (no licence)");
const c = quoteFor([["EA05", 1], ["EA07", 1], ["EA08", 3]]);
check("no AMC, no installation or training", [/Annual maintenance|AMC:/.test(c.t), c.t.includes("Installation On your"), c.t.includes("Training User guidance"), c.t.includes("Services Carried out by our support team")], [false, false, false, true]);

console.log("\nTerms set");
const sets = resolveTermSets(null);
check("E-Annex has its own set", termSetFor("EANNEX", sets).id, "eannex");
check("a saved Hans set that lists EANNEX does not take it", termSetFor("EANNEX", resolveTermSets({ quotation: { termSets: [{ id: "hans", productIds: ["iCAFFE", "EANNEX"] }] } })).id, "eannex");
check("iCAFFE stays on the Hans set", termSetFor("iCAFFE", sets).id, "hans");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
