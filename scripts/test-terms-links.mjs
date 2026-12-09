import { readFileSync } from "node:fs";
// The governing-terms link follows the product and the billing structure
// (decision 21 Nov 2026: documents supplied by the company, the CRM links them).
// Run: node scripts/test-terms-links.mjs
import { resolveTermSets, termSetFor, eulaLinkOf, pickBillingStructure, upsertTermSet } from "../src/lib/quotation/termSets.js";
import { quoteDocModel } from "../src/lib/quotation/quoteDocument.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    got  ${JSON.stringify(got)}\n    want ${JSON.stringify(want)}`}`);
};
const MSA = "https://smartcrm-hans.vercel.app/legal/msa-eula-icaffe.html";

check("billing structure: a licence shapes the contract most, then revenue share, hybrid, subscription, usage",
  [pickBillingStructure({ licence: true, subscription: true }), pickBillingStructure({ revenueShare: true, usage: true }), pickBillingStructure({ hybrid: true, usage: true }), pickBillingStructure({ subscription: true, usage: true }), pickBillingStructure({ usage: true }), pickBillingStructure({})],
  ["licence", "revenue_share", "hybrid", "subscription", "usage", ""]);

const AMS_MSA = "https://smartcrm-hans.vercel.app/legal/msa-eula-ams.html";
const plain = resolveTermSets(null);
check("with no billing links set, every quote keeps its product's link (AMS: the AMS MSA)", eulaLinkOf(termSetFor("AMSOcean", plain), undefined, "usage"), AMS_MSA);
check("AMS Air and IGM-EGM link to the AMS MSA too", ["AMSAir", "AMSIGM"].map((p) => eulaLinkOf(termSetFor(p, plain))), [AMS_MSA, AMS_MSA]);
check("iCAFFE still links to the iCAFFE MSA, OrbisOne to its own terms", [eulaLinkOf(termSetFor("iCAFFE", plain)), eulaLinkOf(termSetFor("OrbisOne", plain))], [MSA, "https://orbisone.in/terms.html"]);
check("the AMS governing line names the AMS MSA", termSetFor("AMSIGM", plain).governing.includes("AMS® Master Services Agreement"), true);
const oldSaved = resolveTermSets({ quotation: { termSets: [{ id: "ams", eulaTitle: "Hans Infomatic Master Services Agreement & EULA", eulaUrl: MSA, tc: "Edited terms." }] } }).find((s) => s.id === "ams");
check("a saved AMS set still on the old iCAFFE link moves to the AMS MSA and keeps its own edits", [oldSaved.eulaUrl, oldSaved.eulaTitle, oldSaved.tc], [AMS_MSA, "AMS® Master Services Agreement & EULA", "Edited terms."]);
const OLD_AMS_TC = ["Billing. Usage charges are billed on the 1st day of each month, on the actual volume filed in the previous month.", "Escalation. Rates escalate by 10% every year.", "Taxes. GST and government levies are charged extra; any statutory change, new duty or tax is billed additionally. Other than TDS, no other deductions are allowed.", "Customs charges. Customs receipted charges, bank challans, penalties and levies are on the customer's account.", "Payment. Invoices are payable as per the Master MSA, or else within 7 days of the invoice date. Delayed payments attract interest on the outstanding amount as per MSME guidelines.", "DSC. The customer provides the DSC of its authorised person registered at ICEGATE; it is used only for the customer's filings.", "ICEGATE. Filing, acknowledgement and approval of IGM, EGM, amendments, CTM and TP are subject to ICEGATE.", "Liability. {{company}} is not liable for indirect, incidental or consequential loss, including loss of profit, business or data. Liability, if any, is limited to the total value of the quoted services, except for gross negligence or wilful misconduct.", "Data retention. Transactional records are kept as per the standard policy or the master agreement; extended retention can be agreed in the final agreement.", "Validity. This quotation is valid until {{validUntil}}; after that the rates may be renegotiated. Once accepted, the rates are firm for the contract period under normal business conditions, subject to the yearly escalation."].join("\n");
const oldTc = resolveTermSets({ quotation: { termSets: [{ id: "ams", tc: OLD_AMS_TC }] } }).find((s) => s.id === "ams");
check("a saved AMS set still on the old terms gets the terms that follow the AMS MSA", [oldTc.tc.includes("10% every year"), oldTc.tc.includes("payable in full by the 15th day")], [false, true]);
const ownLink =resolveTermSets({ quotation: { termSets: [{ id: "ams", eulaUrl: "https://example.com/our-ams.pdf" }] } }).find((s) => s.id === "ams");
check("a saved AMS set with a link of its own keeps it", ownLink.eulaUrl, "https://example.com/our-ams.pdf");

const saved = upsertTermSet([], { ...plain.find((s) => s.id === "ams"), byBilling: { usage: "https://example.com/ams-usage-terms.pdf", subscription: " " } }, "2026-11-21");
const sets = resolveTermSets({ quotation: { termSets: saved } });
const ams = termSetFor("AMSIGM", sets);
check("a usage-billed AMS quote links to the AMS usage document", eulaLinkOf(ams, undefined, "usage"), "https://example.com/ams-usage-terms.pdf");
check("a billing structure with no link of its own falls back to the set's link", eulaLinkOf(ams, undefined, "licence"), AMS_MSA);
check("blank links are not kept", Object.keys(ams.byBilling), ["usage"]);
check("other products are untouched", eulaLinkOf(termSetFor("iCAFFE", sets), undefined, "usage"), MSA);

const quote = (items) => ({ quoteNo: "Q1", createdDate: "2026-11-21", items, hans: { party: { name: "Cargomar" } } });
const amsQuote = quote([
  { productCode: "AMS02", name: "Ocean Consol Filing (SCMTR)", pricingModel: "Per-transaction", billingClass: "transaction", unit: "HBL", qty: 0, unitPriceResolved: 800 },
  { productCode: "AMS10", name: "One-time Registration", pricingModel: "Implementation", billingClass: "one_time", unit: "Fixed", qty: 1, unitPriceResolved: 5000, lineTotal: 5000 },
]);
const priceRows = [{ code: "AMS02", productId: "AMSOcean", name: "Ocean Consol Filing (SCMTR)" }, { code: "AMS10", productId: "AMSOcean", name: "One-time Registration" }];
const m = quoteDocModel(amsQuote, { priceRows, catalog: [{ id: "AMSOcean", name: "AMS - Ocean Consol" }], termSets: sets, config: {} });
check("the AMS quote (filing per HBL + registration) is pay per use and links to the AMS usage document", [m.billingStructure, m.governing.url], ["usage", "https://example.com/ams-usage-terms.pdf"]);

console.log("\nWiseCargo MSA & EULA");
const WC_MSA = "https://smartcrm-hans.vercel.app/legal/msa-eula-wisecargo.html";
const wc = termSetFor("WiseCargo", resolveTermSets(null));
check("WiseCargo quotes link to the WiseCargo MSA & EULA", [wc.id, eulaLinkOf(wc), wc.eulaTitle], ["wisecargo", WC_MSA, "WiseCargo® Master Services Agreement & EULA"]);
check("a saved Hans set listing WiseCargo does not take it", termSetFor("WiseCargo", resolveTermSets({ quotation: { termSets: [{ id: "hans", productIds: ["iCAFFE", "WiseCargo"] }] } })).id, "wisecargo");
const wcPage = readFileSync(new URL("../public/legal/msa-eula-wisecargo.html", import.meta.url), "utf8");
const wcHeads = [...wcPage.matchAll(/<h2>(\d+)\./g)].map((x) => Number(x[1]));
check("the page: version, clauses 1 to 20 in order, no iCAFFE wording", [wcPage.includes("Version WC 09-12-2026"), wcHeads.join(","), /iCAFFE/.test(wcPage)], [true, Array.from({ length: 20 }, (_, k) => k + 1).join(","), false]);
check("cargo, DG and External Systems carve-outs are in it", [/does not take custody of/.test(wcPage), /IATA Dangerous Goods Regulations/.test(wcPage), /loss of, damage to or delay of any cargo/.test(wcPage)], [true, true, true]);
console.log("\nWiseCCS MSA & EULA");
const CCS_MSA = "https://smartcrm-hans.vercel.app/legal/msa-eula-wiseccs.html";
const ccs = termSetFor("WiseCCS", resolveTermSets(null));
check("WiseCCS quotes link to the WiseCCS MSA & EULA", [ccs.id, eulaLinkOf(ccs), ccs.eulaTitle], ["wiseccs", CCS_MSA, "WiseCCS® Master Services Agreement & EULA"]);
check("a saved Hans set listing WiseCCS does not take it", termSetFor("WiseCCS", resolveTermSets({ quotation: { termSets: [{ id: "hans", productIds: ["iCAFFE", "WiseCCS"] }] } })).id, "wiseccs");
const ccsPage = readFileSync(new URL("../public/legal/msa-eula-wiseccs.html", import.meta.url), "utf8");
const ccsHeads = [...ccsPage.matchAll(/<h2>(\d+)\./g)].map((x) => Number(x[1]));
check("the page: version, clauses 1 to 20 in order, no iCAFFE or WiseCargo wording", [ccsPage.includes("Version CCS 09-12-2026"), ccsHeads.join(","), /iCAFFE|WiseCargo/.test(ccsPage)], [true, Array.from({ length: 20 }, (_, k) => k + 1).join(","), false]);
check("the three models, the statement and the 15-day payment are in it", [/Model 1: transaction-based revenue sharing/.test(ccsPage), /Model 2: hybrid/.test(ccsPage), /Model 3: subscription without infrastructure/.test(ccsPage), /pays it within 15 days of receiving a valid invoice/.test(ccsPage)], [true, true, true, true]);
check("WiseCCS quote terms match the page: arbitration, 90-day export, no ₹500 per GB", [/arbitration seated in New Delhi/.test(ccs.tc), /90 days/.test(ccs.tc), /500 rupees|courts of Delhi/.test(ccs.tc)], [true, true, false]);
check("no names of individuals in the WiseCCS page", /\bM[rs]s?\. /.test(ccsPage), false);
check("no names of individuals",/\bM[rs]s?\. /.test(wcPage), false);
check("the quote terms match the page: arbitration, 90-day export, suspension after notice", [/courts of Delhi/.test(wc.tc), /90 days/.test(wc.tc), /after reasonable notice/.test(wc.tc), /500 rupees/.test(wc.tc)], [false, true, true, false]);

console.log("\nWiseHandling MSA & EULA");
const WH_MSA = "https://smartcrm-hans.vercel.app/legal/msa-eula-wisehandling.html";
const wh = termSetFor("WiseHandling", resolveTermSets(null));
check("WiseHandling quotes link to the WiseHandling MSA & EULA", [wh.id, eulaLinkOf(wh), eulaLinkOf(wh, undefined, "licence"), wh.eulaTitle], ["wisehandling", WH_MSA, WH_MSA, "WiseHandling® Master Services Agreement & EULA"]);
const whPage = readFileSync(new URL("../public/legal/msa-eula-wisehandling.html", import.meta.url), "utf8");
const whHeads = [...whPage.matchAll(/<h2>(\d+)\./g)].map((x) => Number(x[1]));
check("the page: version, clauses 1 to 20 in order, no other product's wording", [whPage.includes("Version WH 09-12-2026"), whHeads.join(","), /iCAFFE|WiseCargo|WiseCCS/.test(whPage)], [true, Array.from({ length: 20 }, (_, k) => k + 1).join(","), false]);
check("a perpetual licence survives anything but breach, and is never told to stop otherwise", [/A Perpetual Licence ends only if Hans terminates it for the Customer’s breach/.test(whPage), /a Perpetual Licence continues, with or without AMC, unless it ends under Clause 9\.4, in which case the Customer shall stop using the Software/.test(whPage)], [true, true]);
check("warranty period, AMC lapse, lock-in only for subscriptions, safety carve-out, staff data", [/7\.2 <b>Warranty period/.test(whPage), /If AMC is not renewed, the Perpetual Licence continues/.test(whPage), /neither Party may end a Subscription for convenience during its first twelve/.test(whPage), /do not replace the Customer’s safety management system/.test(whPage), /11\.2 <b>Workforce data/.test(whPage)], [true, true, true, true, true]);
check("WiseHandling quote terms match the page: arbitration, 90-day export, suspension after notice, no ₹500 per GB", [/arbitration seated in New Delhi/.test(wh.tc), /90 days/.test(wh.tc), /after reasonable notice/.test(wh.tc), /500 rupees|courts of Delhi|customs codes/.test(wh.tc)], [true, true, true, false]);
check("no names of individuals or customers in the WiseHandling page", [/\bM[rs]s?\. /.test(whPage), /\b\d+ stations\b/i.test(whPage)], [false, false]);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
