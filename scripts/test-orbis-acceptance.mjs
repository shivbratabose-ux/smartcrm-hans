// OrbisOne quotation rules, acceptance cases (state of 9 Dec 2026): a quote is
// priced from the price list the way the quote builder does it (unit price →
// row rules → line → totals → checks → printed quotation) and the figures are
// compared with the OrbisOne Quote Builder v2 workbook.
// Run: node scripts/test-orbis-acceptance.mjs
import { HANS_CATALOGUE, QUOTE_CONFIG } from "../src/data/quotationMasters.js";
import { ORBIS_PLANS, ORBIS_SELF_HOSTED_ROWS } from "../src/data/orbisQuote.js";
import { resolveUnitPrice, rowLineRules, computeLine, computeQuote, evaluateDiscountGuardrail, isInternationalQuote } from "../src/lib/quotation/pricingEngine.js";
import { billingClassOf } from "../src/lib/quotation/commercial.js";
import { orbisChecks, orbisNotes, orbisNotesText, orbisOfferedAddOns, orbisProductOf, ORBIS_INSTALL_CODES } from "../src/lib/quotation/orbisRules.js";
import { quoteDocModel, quoteDocumentHtml } from "../src/lib/quotation/quoteDocument.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) pass++; else { fail++; console.log(`  ✗ ${name}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`); }
};
const rowOf = (c) => HANS_CATALOGUE.find((r) => r.code === c) || null;
const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const FX = 84;

/**
 * Price an OrbisOne quote as the builder does.
 * o: { plan, users, hosting: "Hans" | "Client", billing, india, priceDiscount, instDiscount, customInst,
 *      annualDiscount, addOns: true | [codes], addOnDiscount: { code: pct }, showDiscount, showGst, addedUserRate }
 */
function quoteFor(o) {
  const india = o.india !== false;
  const currency = india ? "INR" : "USD", country = india ? "India" : "UAE", fx = india ? 1 : FX;
  const hosting = o.hosting || "Hans", billing = o.billing || "Quarterly";
  const plan = ORBIS_PLANS[o.plan];
  const international = isInternationalQuote({ currency, country });
  const own = ORBIS_SELF_HOSTED_ROWS[orbisProductOf(o.plan)];
  const addOns = o.addOns === true ? orbisOfferedAddOns(o.plan, { hosting, international }) : o.addOns || [];
  const picked = [
    { code: o.plan, qty: o.users, discountPct: o.priceDiscount || 0 },
    { code: plan.install, qty: o.users, discountPct: o.instDiscount || 0 },
    ...(hosting === "Client" ? [{ code: own.server, qty: 1 }, ...(international ? [] : [{ code: own.dsc, qty: 1 }])] : []),
    ...addOns.map((code) => ({ code, qty: 0, discountPct: o.addOnDiscount?.[code] || 0 })),
  ];
  const lines = picked.map((l) => {
    const p = rowOf(l.code);
    const { unitPrice } = resolveUnitPrice(p, { qty: l.qty, config: QUOTE_CONFIG, fx, currency, country });
    const oneTime = billingClassOf(p) === "one_time", usage = billingClassOf(p) === "transaction";
    const customTotal = o.customInst != null && ORBIS_INSTALL_CODES.includes(p.code) ? Math.round(o.customInst) : null;
    const rules = rowLineRules(p, { qty: l.qty, unitPrice, discountPct: l.discountPct || 0, currency, fx, customTotal });
    const months = oneTime ? 1 : usage ? 0 : 12;
    const line = { productCode: p.code, name: p.name, pricingModel: p.pricingModel, billingClass: billingClassOf(p), unit: p.unit, qty: l.qty, months, minQty: p.minQty, maxDiscountPct: p.maxDiscountPct, unitPriceResolved: unitPrice, ...rules };
    return { ...line, ...computeLine(line) };
  });
  const prepaymentApplicable = Number(o.annualDiscount) > 0;
  const prepaymentOn = prepaymentApplicable && billing === "Annual";
  const summary = computeQuote(lines, { customerState: "Delhi", overallDiscountPct: 0, prepaymentApplicable: prepaymentOn, prepaymentDiscountPct: o.annualDiscount || 0, international, prepaymentOn: "recurring" }, QUOTE_CONFIG);
  const planLine = lines[0], instLine = lines[1];
  const rate = planLine.lineTotal / planLine.months / Math.max(planLine.qty, planLine.minQty);
  const checks = orbisChecks({
    lines, rowOf, hosting, currency, country, fx, billingFrequency: billing, rate, addedUserRate: o.addedUserRate || 0,
    prepaymentApplicable, prepaymentDiscountPct: o.annualDiscount || 0, goLiveDays: 25, quoteDate: "2026-12-09", validDays: 7, today: "2026-12-09", text: "",
  });
  const approvals = [...evaluateDiscountGuardrail(lines, { overallDiscountPct: 0 }, QUOTE_CONFIG).reasons, ...checks.approvals];
  // The commercial notes, as the builder writes them into the quote's terms.
  const termsText = orbisNotesText({ planCode: o.plan, minUsers: planLine.minQty, users: o.users, rate, addedUserRate: o.addedUserRate || 0, annualDiscountPct: prepaymentOn ? o.annualDiscount : 0, contractMonths: 36, billingFrequency: billing, hosted: hosting !== "Client", international, currency, fx, hasAddOns: lines.some((l) => l.isVariable) });
  const oneTime = lines.filter((l) => l.billingClass === "one_time").reduce((s, l) => s + l.lineTotal, 0);
  const quote = {
    quoteNo: "DEL/SQ/0051/2627", createdDate: "2026-12-09", hosting, currency, status: "Draft", approvalStatus: "Not Required",
    items: lines.map((l) => ({ productCode: l.productCode, name: l.name, pricingModel: l.pricingModel, billingClass: l.billingClass, unit: l.unit, qty: l.qty, months: l.months || 1, unitPriceResolved: l.unitPriceResolved, discountPct: l.discountPct, lineTotal: +l.lineTotal.toFixed(2) })),
    hans: {
      party: { name: o.partyName || "Sample Freight", address: "1 Sample Road\nSample City", country, gstin: o.taxId || "" }, currency, international, billingFrequency: billing, overallDiscountPct: 0,
      showDiscount: !!o.showDiscount, showGst: o.showGst !== false, prepaymentApplicable: prepaymentOn, prepaymentDiscountPct: o.annualDiscount || 0, customInstall: o.customInst ?? null,
      delivery: { goLiveDays: 25, trainingDays: 10, trainingCity: "Sample City" }, termsText,
    },
  };
  const docOpts = { priceRows: HANS_CATALOGUE, catalog: [{ id: "OrbisOne", name: "Orbis One", modules: [] }, { id: "OrbisEDI", name: "Orbis EDI", modules: [] }], config: QUOTE_CONFIG, logoUrl: "x.png", autoPrint: false, preparedBy: { name: "A Rep" } };
  const model = quoteDocModel(quote, docOpts);
  return {
    lines, summary, checks, approvals, rate, monthly: summary.recurringSubtotal / 12, inst: instLine.lineTotal, oneTime,
    blocks: checks.warnings.filter((w) => w.block).map((w) => w.text), model, t: text(quoteDocumentHtml(quote, docOpts)),
    line: (code) => lines.find((l) => l.productCode === code),
  };
}

console.log("1. India, Business, 15 users, cloud, quarterly");
const a = quoteFor({ plan: "OB03", users: 15 });
check("rate 3,799; monthly 56,985; installation 1,20,000", [a.rate, a.monthly, a.inst, a.oneTime], [3799, 56985, 120000, 120000]);
check("no approval, nothing to correct", [a.approvals, a.blocks], [[], []]);
check("printed: one-time first, then the subscription", [a.t.includes("A One-time charges 1 Installation and training One time ₹8,000 15 ₹1,20,000"), a.t.includes("Server setup: not applicable, hosted by Hans Infomatic"), a.t.includes("DSC server licence: not applicable, hosted by Hans Infomatic"), a.t.includes("Total one-time charges ₹1,20,000"), a.t.includes("B Subscription 4 Per-user subscription, OrbisOne Business Per user per month ₹3,799 15 ₹56,985")], [true, true, true, true, true]);
check("quarterly billing: no first-year value, no GST rows", [/First-year value/.test(a.t), /12 months of subscription/.test(a.t), /GST (estimate|extra)/.test(a.t)], [false, false, false]);
check("Your plan has no minimum-users or hosting row", a.model.plan.map((r) => r[0]), ["Plan", "What it is for", "Saathi included", "Included storage", "WhatsApp messages included"]);
check("product line and subject", [a.t.includes("OrbisOne Business (web-based SaaS)"), a.t.includes("Subject: Quotation for OrbisOne Business")], [true, true]);

console.log("\n2. The same, billed annually with a 5% annual-payment discount");
const b = quoteFor({ plan: "OB03", users: 15, billing: "Annual", annualDiscount: 5 });
check("year of subscription 6,49,629; first-year value 7,69,629", [Math.round(b.summary.recurringSubtotal - b.summary.prepaymentDisc), b.model.orbis.firstYear.amount], [649629, 769629]);
check("the discount comes off the subscription only", [Math.round(b.summary.prepaymentDisc), b.oneTime], [34191, 120000]);
check("needs approval", b.approvals.some((r) => /Annual-payment discount of 5%/.test(r)), true);
check("printed: first-year value with the GST estimate", [b.t.includes("C First-year value 5 12 months of subscription (after 5% annual-payment discount) plus one-time charges Excluding GST ₹7,69,629"), b.t.includes("6 GST estimate at 18% ₹1,38,533"), b.t.includes("7 First-year value including GST ₹9,08,162")], [true, true, true]);
check("note 2 names the annual-payment discount", b.t.includes("The 5% annual-payment discount applies only while the subscription is paid annually in advance."), true);
const b2 = quoteFor({ plan: "OB03", users: 15, billing: "Annual", showGst: false });
check("annual, no discount, GST estimate off", [b2.model.orbis.firstYear.amount, b2.t.includes("12 months of subscription plus one-time charges Excluding GST ₹8,03,820"), b2.t.includes("GST extra as applicable"), /GST estimate|including GST/.test(b2.t), b2.approvals], [803820, true, true, false, []]);
const b3 = quoteFor({ plan: "OB03", users: 15, billing: "Quarterly", annualDiscount: 5 });
check("an annual discount on quarterly billing is ignored", [b3.summary.prepaymentDisc, b3.approvals, b3.checks.info.some((t) => /it is ignored/.test(t))], [0, [], true]);

console.log("\n3. Installation discount and custom installation");
const c = quoteFor({ plan: "OB03", users: 15, instDiscount: 50, showDiscount: true });
check("50% discount: installation 60,000, needs approval", [c.inst, c.approvals.length > 0], [60000, true]);
check("printed 4,000 x 15, with the list and the discount beside it", c.t.includes("Installation and training (list ₹1,20,000, 50% discount) One time ₹4,000 15 ₹60,000"), true);
check("discount hidden: net figures only", quoteFor({ plan: "OB03", users: 15, instDiscount: 50 }).t.includes("1 Installation and training One time ₹4,000 15 ₹60,000"), true);
const d = quoteFor({ plan: "OB03", users: 15, customInst: 100000, instDiscount: 50, showDiscount: true });
check("custom 1,00,000 replaces the list charge and the discount; needs approval", [d.inst, d.oneTime, d.approvals.length > 0], [100000, 100000, true]);
check("it does not divide by 15: printed as one amount, quantity 1", [d.t.includes("1 Installation and training One time ₹1,00,000 1 ₹1,00,000"), /list ₹1,20,000/.test(d.t)], [true, false]);
const e = quoteFor({ plan: "OB03", users: 15, customInst: 150000 });
check("custom 1,50,000: 10,000 x 15, no approval", [e.inst, e.approvals, e.t.includes("1 Installation and training One time ₹10,000 15 ₹1,50,000")], [150000, [], true]);

console.log("\n4. Professional, 5 users");
const f = quoteFor({ plan: "OB02", users: 5 });
check("rate 3,299; monthly 16,495; installation at its minimum of 40,000", [f.rate, f.monthly, f.inst], [3299, 16495, 40000]);
check("every feature is live: no release footnote", [f.model.featureNote, /by March 2027|Roadmap/.test(f.t)], ["", false]);
const f2 = quoteFor({ plan: "OB03", users: 6 });
check("users below the plan minimum: the minimum is billed, said as a reminder", [f2.monthly, f2.inst, f2.checks.info.some((t) => /6 users entered: OrbisOne Business bills its minimum of 10 users/.test(t)), f2.blocks], [37990, 80000, true, []]);

console.log("\n5. Business, 15 users, self-hosted");
const g = quoteFor({ plan: "OB03", users: 15, hosting: "Client" });
check("one-time charges 3,70,000", [g.inst, g.line("OB21").lineTotal, g.line("OB22").lineTotal, g.oneTime], [120000, 50000, 200000, 370000]);
check("printed: server and DSC charged; no web-based SaaS", [g.t.includes("2 Server setup One time ₹50,000 1 ₹50,000"), g.t.includes("3 Digital Signature Certificate (DSC) server licence setup One time ₹2,00,000 1 ₹2,00,000"), g.t.includes("Total one-time charges ₹3,70,000"), g.t.includes("web-based SaaS")], [true, true, true, false]);

console.log("\n6. Outside India");
const h = quoteFor({ plan: "OB03", users: 15, india: false });
const i = quoteFor({ plan: "OB04", users: 20, india: false });
check("Business US$68, Enterprise US$75", [h.rate, i.rate], [68, 75]);
check("printed in US$, no GST, no rupee sign", [h.t.includes("Rate (US$)"), h.t.includes("Per-user subscription, OrbisOne Business Per user per month US$68 15 US$1,020"), /GST|₹/.test(h.t)], [true, true, false]);
const j = quoteFor({ plan: "OB03", users: 15, india: false, hosting: "Client" });
check("self-hosted: installation US$1,425, server US$595, no DSC, one-time US$2,020", [j.inst, j.line("OB21").lineTotal, !!j.line("OB22"), j.oneTime, j.blocks], [1425, 595, false, 2020, []]);
check("printed: DSC not applicable outside India", [j.t.includes("DSC server licence: not applicable outside India"), j.t.includes("Total one-time charges US$2,020")], [true, true]);
const iu = quoteFor({ plan: "OB04", users: 20, india: false, hosting: "Client" });
check("an uneven minimum (US$1,905 for 20 users) prints as rate x users, not quantity 1", [iu.t.includes("1 Installation and training One time US$95.25 20 US$1,905"), iu.t.includes("One time US$1,905 1 US$1,905")], [true, false]);
const dot = quoteFor({ plan: "OB03", users: 15, partyName: "Sample Freight Forwarders Pvt. Ltd." });
check("a customer name ending in a full stop gets no second one", [dot.t.includes("Pvt. Ltd.."), dot.t.includes("for Sample Freight Forwarders Pvt. Ltd. It sets out"), dot.t.includes("working with Sample Freight Forwarders Pvt. Ltd. For any question")], [false, true, true]);
check("a name without one still ends the sentence", [h.t.includes("for Sample Freight. It sets out"), h.t.includes("working with Sample Freight. For any question")], [true, true]);
const k = quoteFor({ plan: "OB02", users: 5, india: false });
check("another plan outside India is blocked", k.blocks.some((t) => /OrbisOne Professional is sold in India only/.test(t)), true);
const ja = quoteFor({ plan: "OB03", users: 15, india: false, billing: "Annual" });
check("annual, outside India: excluding taxes, taxes extra", [ja.t.includes("12 months of subscription plus one-time charges Excluding taxes US$13,665"), ja.t.includes("Taxes extra as applicable"), /including GST/.test(ja.t)], [true, true, false]);

console.log("\n7. Enterprise wording, India and outside India");
const en = quoteFor({ plan: "OB04", users: 20 });
const purpose = (q) => q.model.plan.find((r) => r[0] === "What it is for")[1];
check("the wording differs outside India, and never names India customs there", [purpose(en) !== purpose(i), /customs|ICEGATE/i.test(purpose(i))], [true, false]);
check("India customs features are left off outside India", [en.model.features.some((x) => /ICEGATE/.test(x)), i.model.features.some((x) => /ICEGATE|e-Sanchit/.test(x)), i.model.features.length < en.model.features.length], [true, false, true]);
check("Enterprise shows a release tag, so the footnote prints", [!!en.model.featureNote, en.model.features.includes("Transport (Roadmap)")], [true, true]);

console.log("\n8. Add-on services");
const ad = quoteFor({ plan: "OB03", users: 15, addOns: true });
check("their own table, after the prices", [ad.t.includes("Add-on services (pay per use, activated on request)"), ad.t.indexOf("Add-on services (pay per use") > ad.t.indexOf("B Subscription"), ad.t.includes("Service Basis Rate (₹)")], [true, true, true]);
check("printed service, basis and rate", [ad.t.includes("1 Reader Saathi AI document reading Per page ₹10"), ad.t.includes("Additional cloud data storage Per GB per month above the included allowance ₹500"), ad.t.includes("SEZ filing services Per user per month ₹500"), ad.t.includes("WhatsApp messages above the included allowance Per message On request")], [true, true, true, true]);
check("no approval for add-ons at list", ad.approvals, []);
const adEss = quoteFor({ plan: "OB01", users: 5, addOns: true });
check("Essential is not offered document reading", [adEss.lines.some((l) => l.productCode === "OB11"), adEss.blocks], [false, []]);
const adSelf = quoteFor({ plan: "OB03", users: 15, hosting: "Client", addOns: true });
check("self-hosted: no extra cloud storage", adSelf.lines.some((l) => l.productCode === "OB12"), false);
const adIntl = quoteFor({ plan: "OB03", users: 15, india: false, addOns: true });
check("outside India: India-only add-ons are left off; rates to two decimals", [adIntl.lines.some((l) => ["OB13", "OB16", "OB17", "OB18"].includes(l.productCode)), adIntl.t.includes("Reader Saathi AI document reading Per page US$0.12"), adIntl.t.includes("Ocean container tracking Per container US$1.01"), adIntl.blocks], [false, true, true, []]);
const adDisc = quoteFor({ plan: "OB03", users: 15, addOns: ["OB14"], addOnDiscount: { OB14: 10 }, showDiscount: true });
check("a discounted add-on needs approval and prints the reduced rate", [adDisc.approvals.length > 0, adDisc.t.includes("Ocean container tracking (10% off) Per container ₹76.50")], [true, true]);
check("an add-on that is not offered must come off before saving", quoteFor({ plan: "OB01", users: 5, addOns: ["OB11"] }).blocks.length, 1);

console.log("\n9. Other approvals and notes");
const pd = quoteFor({ plan: "OB03", users: 15, priceDiscount: 10, showDiscount: true });
check("a price discount rounds the rate to whole rupees and needs approval", [pd.rate, pd.monthly, pd.approvals.length > 0, pd.t.includes("Per-user subscription, OrbisOne Business (list ₹3,799, 10% discount) Per user per month ₹3,419 15 ₹51,285")], [3419, 51285, true, true]);
check("users added later below the quoted rate need approval", quoteFor({ plan: "OB03", users: 15, addedUserRate: 3500 }).approvals.some((r) => /Users added later at 3,500 rupees/.test(r)), true);
const n3 = orbisNotes({ planCode: "OB03", minUsers: 10, users: 15, rate: 3799, billingFrequency: "Quarterly", hosted: true, currency: "INR", fx: 1, hasAddOns: true, contractMonths: 36 });
check("note 3: users committed for the term", n3[2], "The subscription covers 15 users, committed for the contract term. Users can be added at any time at 3,799 rupees per user per month from the month they are added; the number of users cannot be reduced below 15 during the term.");
check("note 5 ends: billed by use at the rates above", n3[4].endsWith("billed by use at the rates above."), true);
check("Tax ID outside India, GSTIN in India", [quoteFor({ plan: "OB03", users: 15, india: false, taxId: "TRN100" }).t.includes("Tax ID: TRN100"), quoteFor({ plan: "OB03", users: 15, taxId: "07AAAAA0000A1Z5" }).t.includes("GSTIN: 07AAAAA0000A1Z5")], [true, true]);
const edi = quoteFor({ plan: "OE02", users: 5 });
check("Orbis EDI: subject adds customs clearance; installation 7,000 x 5", [edi.t.includes("Subject: Quotation for Orbis EDI Intelligent customs clearance"), edi.inst, edi.approvals, edi.blocks], [true, 35000, [], []]);
check("never OCR, IDP or DataMorph on any of these quotations", [a, b, g, h, j, ad, edi].some((q) => /\b(OCR|IDP|DataMorph)\b/i.test(q.t)), false);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
