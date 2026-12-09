// Customer quotation format (SaiAsta / DEL/SQ/0035/2627 layout).
// Run: node scripts/test-quote-document.mjs
import { quoteDocModel, quoteDocumentHtml, awaitingApproval, featuresOf } from "../src/lib/quotation/quoteDocument.js";
import { HANS_CATALOGUE } from "../src/data/quotationMasters.js";
import { resolveTermSets, termSetFor, eulaLinkOf, assignProducts, makeDefault, unknownPlaceholders, DEFAULT_TC, eulaBlocks } from "../src/lib/quotation/termSets.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n      expected ${JSON.stringify(want)}\n      got      ${JSON.stringify(got)}`}`);
};
const text = (html) => html.replace(/<style>[\s\S]*?<\/style>/g, "").replace(/<script>[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const catalog = [{ id: "OrbisEDI", name: "Orbis EDI", modules: [] }];
const base = {
  quoteNo: "DEL/SQ/0035/2627", createdDate: "2026-11-18", hosting: "Hans", status: "Draft", approvalStatus: "Not Required",
  items: [
    { productCode: "IC09", name: "EDI set-up", pricingModel: "Implementation", qty: 1, months: 1, unitPriceResolved: 40000, discountPct: 0, lineTotal: 40000 },
    { productCode: "OE02", name: "Orbis EDI Intelligent", pricingModel: "SaaS Subscription", qty: 5, months: 12, unitPriceResolved: 2999, discountPct: 10, lineTotal: 2999 * 5 * 12 * 0.9 },
  ],
  hans: { party: { name: "Sai Asta Logistics", address: "Plot 1, Okhla\nNew Delhi" }, billingFrequency: "Quarterly", overallDiscountPct: 0, showDiscount: false, termsText: "1. Prices are exclusive of GST." },
};
const opts = { priceRows: HANS_CATALOGUE, catalog, logoUrl: "https://crm.example/hans-logo.png", acceptUrl: "https://crm.example/#/accept/abc", autoPrint: false, preparedBy: { name: "A Rep", phone: "99999" } };

console.log("\nLayout");
const html = quoteDocumentHtml(base, opts);
const t = text(html);
check("Hans logo always", html.includes('src="https://crm.example/hans-logo.png"') && html.includes('alt="Hans Infomatic"'), true);
check("title + quotation no.", [t.includes("QUOTATION"), t.includes("DEL/SQ/0035/2627")], [true, true]);
for (const s of ["About OrbisOne", "Your plan", "Features included", "Prices", "Commercial notes", "Implementation, training and support", "Payment terms", "What you need", "Terms and conditions"])
  check(`section: ${s}`, t.includes(s), true);
check("sections are numbered 1..9", (html.match(/<h2>\d+\. /g) || []).length, 9);
check("plan features from the written list (Bill of Entry is live)", [t.includes("Bill of Entry job and ICEGATE filing"), t.includes("(by March 2027)")], [true, false]);
check("OrbisOne: the plan minimum is never printed", [t.includes("Minimum users"), t.includes("Hosting Hans")], [false, false]);
check("hosted: server setup / DSC not applicable", [t.includes("Server setup: not applicable"), t.includes("DSC server licence: not applicable")], [true, true]);
check("hosted: no server needed", t.includes("Not needed: OrbisOne is hosted by Hans Infomatic."), true);

console.log("\nRows removed from the format");
for (const s of [/minimum monthly billing/i, /quarterly in advance/i, /first[- ]year value/i, /12 months of subscription/i])
  check(`no ${s}`, s.test(t.replace("Billed quarterly in advance, starting from go-live", "")), false);

console.log("\nDiscount shown or not");
const net = quoteDocModel(base, opts);
const sub = net.subs[0];
check("hidden: rate printed net (2,999 less 10%)", Math.round(sub.rate), 2699);
check("hidden: per-month amount", Math.round(sub.amount), 13496);
check("hidden: no Discount column", html.includes('<th class="r">Discount</th>'), false);
const shown = { ...base, hans: { ...base.hans, showDiscount: true, overallDiscountPct: 5 } };
const sm = quoteDocModel(shown, opts);
const sh = quoteDocumentHtml(shown, opts);
check("shown: list rate + discount %", [sm.subs[0].rate, sm.subs[0].discountPct], [2999, 10]);
// OrbisOne writes a shown discount beside the item (no Discount column); other products keep the column.
check("shown, OrbisOne: discount beside the item, no column", [sh.includes('<th class="r">Discount</th>'), text(sh).includes("Per-user subscription, Orbis EDI Intelligent (list ₹2,999, 14.5% discount)")], [false, true]);
const otherShown = { ...shown, items: shown.items.map((it) => (it.productCode === "OE02" ? { ...it, productCode: "XS01", name: "Another plan" } : it)) };
const osh = quoteDocumentHtml(otherShown, opts);
check("shown, other products: Discount column", osh.includes('<th class="r">Discount</th>'), true);
check("shown, other products: overall discount row", text(osh).includes("Less: discount 5%"), true);
check("shown and hidden net agree", Math.round(sm.totals.netSubs), Math.round(quoteDocModel({ ...base, hans: { ...base.hans, overallDiscountPct: 5 } }, opts).totals.subsShown));
check("GST at 18% on the net subscription", Math.round(net.totals.gstSubs), Math.round(13495.5 * 0.18));

console.log("\nApproval");
check("not pending → accept QR", html.includes("Scan to accept this quotation online"), true);
const pend = { ...base, status: "Approval Required", approvalStatus: "Pending" };
const ph = quoteDocumentHtml(pend, opts);
check("pending → same letterhead, no watermark or banner", [ph.includes('class="wm"'), ph.includes('class="draft"'), ph.includes('alt="Hans Infomatic"')], [false, false, true]);
check("pending → marked subject to approval", text(ph).includes("Status Draft, subject to approval *"), true);
check("pending → footnote for the customer, after the sign-off", [ph.indexOf('class="footnotes"') > ph.indexOf("With warm regards"), text(ph).includes("we will send you the final quotation")], [true, true]);
check("not pending → no approval note", [text(html).includes("subject to approval"), text(html).includes("we will send you the final quotation")], [false, false]);

console.log("\nConfidentiality and governing terms");
check("confidential footnote on every quote", [text(html).includes("is confidential and proprietary information of"), text(html).includes("shared only with Sai Asta Logistics")], [true, true]);
check("'Confidential' in the page footer", html.includes("· Confidential\";"), true);
check("Orbis product → OrbisOne terms link", [html.includes('href="https://orbisone.in/terms.html"'), html.includes("msa-eula")], [true, false]);
const ic = { ...base, items: [{ productCode: "IC08", name: "iCAFFE registration", pricingModel: "Implementation", qty: 1, months: 1, unitPriceResolved: 25000, discountPct: 0, lineTotal: 25000 }] };
const icHtml = quoteDocumentHtml(ic, { ...opts, catalog: [...catalog, { id: "iCAFFE", name: "iCAFFE", modules: [] }] });
check("iCAFFE product → MSA & EULA link (not the full text)", [icHtml.includes('href="https://smartcrm-hans.vercel.app/legal/msa-eula-icaffe.html"'), icHtml.includes("orbisone.in/terms"), icHtml.includes("Grant of License")], [true, false, false]);
const icOpts = { ...opts, catalog: [...catalog, { id: "iCAFFE", name: "iCAFFE", modules: [] }] };

console.log("\nTerms sets (Masters → Terms & EULA)");
const masters = { quotation: { termSets: [
  { id: "hans", eulaMode: "link", eulaUrl: "https://hansinfomatic.com/eula", tc: "1. Payment. Within 15 days.\n2. Law. Courts of {{company}} city.", governing: "{{product}} is licensed under the EULA." },
  { id: "t_ic", name: "iCAFFE only", productIds: ["iCAFFE"], eulaTitle: "iCAFFE EULA", eulaMode: "text", eulaBody: "1. Definitions\n\nText.", tc: "Only iCAFFE term for {{customer}}.", governing: "" },
] } };
const sets = resolveTermSets(masters);
check("built-ins first, then custom", sets.map((s) => s.id), ["orbis", "ams", "eannex", "wisecargo", "wiseccs", "wisehandling", "hans", "t_ic"]);
check("a product belongs to one set (first wins)", [sets[6].productIds.includes("iCAFFE"), sets[7].productIds.includes("iCAFFE")], [true, false]);
const sets2 = resolveTermSets({ quotation: { termSets: [{ id: "hans", productIds: [] }, { id: "t_ic", productIds: ["iCAFFE"], eulaMode: "text", eulaBody: "1. Definitions\n\nText.", tc: "Only iCAFFE term for {{customer}}." }] } });
check("product moved to a custom set", termSetFor("iCAFFE", sets2).id, "t_ic");
check("unlisted product → default set", termSetFor("WiseTrax", sets2).id, "hans");
check("Orbis product → orbis set", termSetFor("OrbisEDI", sets2).id, "orbis");
check("text mode → CRM public link", eulaLinkOf(termSetFor("iCAFFE", sets2)), "https://smartcrm-hans.vercel.app/#/terms/t_ic");
check("text mode without text → keeps the saved link", [eulaLinkOf({ id: "x", eulaMode: "text", eulaBody: " ", eulaUrl: "https://a" }), eulaLinkOf({ id: "x", eulaMode: "text", eulaBody: "", eulaUrl: "" })], ["https://a", ""]);
const icCustom = quoteDocumentHtml(ic, { ...icOpts, termSets: sets2 });
check("quote prints that set's T&C", [text(icCustom).includes("Only iCAFFE term for Sai Asta Logistics."), text(icCustom).includes("Intellectual property.")], [true, false]);
check("quote links that set's EULA", icCustom.includes('href="https://smartcrm-hans.vercel.app/#/terms/t_ic"'), true);
const icHans = quoteDocumentHtml(ic, { ...icOpts, catalog: [...catalog, { id: "WiseCargo", name: "WiseCargo" }], termSets: sets });
check("edited default set: link + T&C + governing", [icHans.includes('href="https://hansinfomatic.com/eula"'), text(icHans).includes("Payment. Within 15 days."), text(icHans).includes("Law. Courts of Hans Infomatic Pvt. Ltd. city.")], [true, true, true]);
check("T&C numbering not doubled", /<li>\d+\./.test(icHans), false);
check("one default only", resolveTermSets({ quotation: { termSets: [{ id: "orbis", isDefault: true }] } }).filter((s) => s.isDefault).map((s) => s.id), ["orbis"]);
check("assign moves a product between sets", assignProducts(sets, "orbis", ["OrbisOne", "OrbisEDI", "iCAFFE"]).find((s) => s.id === "hans").productIds, []);
check("make default", makeDefault(sets, "t_ic").filter((s) => s.isDefault).map((s) => s.id), ["t_ic"]);
check("unknown placeholders flagged", unknownPlaceholders({ tc: "{{product}} {{custmer}}", governing: "{{quote.no}}" }), ["quote.no", "custmer"]);
check("standard T&C uses placeholders", [DEFAULT_TC.includes("{{product}}"), DEFAULT_TC.split("\n").length], [true, 7]);
check("EULA text → headings and paragraphs", eulaBlocks("1. Definitions\n\n“Customer” means the user.\n\nShort heading").map((b) => b.kind), ["h", "p", "h"]);
check("pending → no accept QR / link", [ph.includes("Scan to accept"), ph.includes("/#/accept/abc")], [false, false]);
check("approved wins over a stale status", awaitingApproval({ status: "Approval Required", approvalStatus: "Approved" }), false);
check("rejected is still not final", awaitingApproval({ approvalStatus: "Rejected" }), true);
check("normal quote", awaitingApproval({ status: "Sent", approvalStatus: "Not Required" }), false);

console.log("\nFallbacks");
const row = HANS_CATALOGUE.find((r) => r.code === "OE01");
check("features from the row description", featuresOf(row, null).length >= 3, true);
const generic = HANS_CATALOGUE.map((r) => (/^O[BE]\d/.test(r.code) ? { ...r, code: "X" + r.code } : r));
const plan = (c) => generic.find((r) => r.code === "X" + c);
const feats = (c) => featuresOf(plan(c), null, generic);
check("Essential: its own features", feats("OB01"), ["Shipment & job management", "AWB, BL, CAN, DO", "Freight certificate", "Manual status update & sending", "Normal EDI (Bill of Entry / Shipping Bill) with standard checklist & reports", "Billing", "Invoicing & basic accounting", "Quotations", "Standard reports & basic dashboard"]);
check("Professional = Essential + advanced accounting", [feats("OB02").length, feats("OB02").slice(-1)], [10, ["Advanced accounting"]]);
const ent = feats("OB04");
check("Enterprise lists everything: Essential, Professional, Business and its own", [ent.length, ent[0], ent.includes("Advanced accounting"), ent.includes("Quick Entry"), ent.includes("User Performance"), ent.slice(-8)],
  [30, "Shipment & job management", true, true, true, ["CCR", "Customs Status Update", "PGA Auto Compliance", "AI Assistance for Compliance & Duty Check", "CENTCOM", "Orbis360 dashboard", "WMS", "Transport"]]);
check("no 'Everything in …, plus' line and no storage sentence among the features", [ent.some((f) => /everything in|plus /i.test(f)), ent.some((f) => /storage|whatsapp/i.test(f))], [false, false]);
check("nothing listed twice", new Set(ent.map((f) => f.toLowerCase())).size, ent.length);
check("labelled sentences stay whole; brackets are not split", featuresOf(plan("OE01"), null, generic).slice(0, 2).map((f) => f.slice(0, 34)), ["Import: Bill of Entry job creation", "Export: Shipping Bill job creation"]);
check("written feature lists still win", featuresOf(HANS_CATALOGUE.find((r) => r.code === "OE02"), null, HANS_CATALOGUE)[0], "Manual shipment and job status update");
check("a plan that names an unknown base keeps its own features", featuresOf({ code: "Z1", productId: "Zed", description: "Everything in Nothing, plus Alpha, Beta, Gamma." }, null, HANS_CATALOGUE), ["Alpha", "Beta", "Gamma"]);
const entQuote = { quoteNo: "E1", createdDate: "2026-11-20", hosting: "Hans", items: [{ productCode: "OB04", name: "Orbis One Enterprise", pricingModel: "SaaS Subscription", billingClass: "subscription", unit: "User", qty: 20, months: 12, unitPriceResolved: 4199, discountPct: 0, lineTotal: 4199 * 20 * 12 }], hans: { party: { name: "Big Forwarder" } } };
const entHtml = quoteDocumentHtml(entQuote, { ...opts, catalog: [{ id: "OrbisOne", name: "Orbis One", modules: [] }] });
check("quotation: complete list, same ticks, two columns when long", [(entHtml.match(/<li>/g) || []).length >= 30, entHtml.includes('<ul class="feat two">'), text(entHtml).includes("Everything in Business"), html.includes('<ul class="feat two">')], [true, true, false, true]);
check("always a light page, whatever the viewer's theme", [html.includes('<meta name="color-scheme" content="light">'), html.includes("body { background: #fff;")], [true, true]);
check("escapes customer text", quoteDocumentHtml({ ...base, hans: { ...base.hans, party: { name: "<b>X</b>" } } }, opts).includes("&lt;b&gt;X&lt;/b&gt;"), true);
check("no accidental 'undefined' / 'NaN'", /undefined|NaN/.test(t), false);

console.log("\nTransaction-model quote (AMS Ocean Consol, request of 24 Nov 2026)");
// As set up in the live price list: CSN Odex / CFS Request / Minimum Month Billing
// saved as monthly items, plus the registration fee and SCMTR slabs.
const amsRows = [
  ...HANS_CATALOGUE.filter((r) => r.code === "AMS01" || r.code === "AMS02"),
  { code: "X1", name: "CSN Odex Upload", module: "AMS - Ocean Consol", productId: "AMSOcean", pricingModel: "SaaS Subscription", unit: "HBL/MBL", listPrice: 200 },
  { code: "X2", name: "CFS REQUEST", module: "AMS - Ocean Consol", productId: "AMSOcean", pricingModel: "SaaS Subscription", unit: "HBL/MBL", listPrice: 200 },
  { code: "X3", name: "Minimum Month Billing", module: "AMS - Ocean Consol", productId: "AMSOcean", pricingModel: "SaaS Subscription", unit: "Per month", listPrice: 1500 },
];
const amsCatalog = [{ id: "AMSOcean", name: "AMS - Ocean Consol", modules: [] }, ...catalog];
const amsSub = (code, name, unit, rate) => ({ productCode: code, name, pricingModel: "SaaS Subscription", unit, qty: 1, months: 12, unitPriceResolved: rate, discountPct: 0, lineTotal: rate * 12 });
const ams = {
  ...base, quoteNo: "New quote (preview)",
  items: [
    amsSub("X1", "CSN Odex Upload", "HBL/MBL", 200), amsSub("X2", "CFS REQUEST", "HBL/MBL", 200), amsSub("X3", "Minimum Month Billing", "Per month", 1500),
    { productCode: "AMS02", name: "Ocean Consol Filing (SCMTR)", pricingModel: "Per-transaction", unit: "HBL", qty: 1, months: 1, unitPriceResolved: 800, discountPct: 0, lineTotal: 0 },
    { productCode: "AMS01", name: "Advanced Manifest System — One-time Registration", pricingModel: "Implementation", qty: 1, months: 1, unitPriceResolved: 5000, discountPct: 0, lineTotal: 5000 },
  ],
  hans: { ...base.hans, hostingAsked: false, party: { name: "SPEEDLOG FREIGHT AND LOGISTICS" } },
};
const amsOpts = { ...opts, priceRows: amsRows, catalog: amsCatalog };
const am = quoteDocModel(ams, amsOpts);
const at = text(quoteDocumentHtml(ams, amsOpts));
check("recognised as a transaction-model quote", am.transactional, true);
check("1. subject names the product, not a charge", [at.includes("Subject: Quotation for AMS - Ocean Consol"), at.includes("Quotation for CSN Odex Upload")], [true, false]);
check("1. header Product and opening line use the product too", [/Product AMS - Ocean Consol Prepared/.test(at), at.includes("quotation for AMS - Ocean Consol for SPEEDLOG"), at.includes("(web-based SaaS)")], [true, true, false]);
const pos = (s) => at.indexOf(s);
check("2. one-time registration first, then the other charges", [pos("A One-time charges") > 0, pos("A One-time charges") < pos("B Fixed recurring charges"), pos("B Fixed recurring charges") < pos("C Variable charges")], [true, true, true]);
check("2. rows numbered in display order", [/A One-time charges 1 Advanced Manifest System/.test(at), /2 CSN Odex Upload/.test(at), /5 Ocean Consol Filing/.test(at)], [true, true, true]);
check("a monthly unit reads 'Per month'", [/Minimum Month Billing Per month ₹1,500/.test(at), at.includes("per month per month")], [true, false]);
check("3. no monthly total", at.includes("Total fixed recurring charges per month"), false);
check("3. no ₹ GST on the monthly charges; GST still disclosed per invoice", [at.includes("GST on fixed recurring charges"), at.includes("GST on monthly and variable charges On each invoice"), at.includes("GST on one-time charges ₹900")], [false, true, true]);
check("one-time total stays", at.includes("Total one-time charges ₹5,000"), true);
check("no accidental 'undefined' / 'NaN'", /undefined|NaN/.test(at), false);

console.log("\nAMS Ocean Consol price rows in code (per HBL, 6 Dec 2026)");
const amsRow = (c) => HANS_CATALOGUE.find((r) => r.code === c);
check("CSN Odex Upload and CFS Request: ₹200 per HBL/MBL, on actual use", ["AMS12", "AMS13"].map((c) => [amsRow(c)?.pricingModel, amsRow(c)?.unit, amsRow(c)?.listPrice, amsRow(c)?.productId]), [["Per-transaction", "HBL/MBL", 200, "AMSOcean"], ["Per-transaction", "HBL/MBL", 200, "AMSOcean"]]);
check("₹1,500 monthly minimum sits on the Ocean Consol filing", amsRow("AMS02")?.monthlyMinimum, 1500);
const usageLine = (c) => ({ productCode: c, name: amsRow(c).name, pricingModel: "Per-transaction", unit: amsRow(c).unit, qty: 0, months: 1, unitPriceResolved: amsRow(c).listPrice ?? 800, discountPct: 0, lineTotal: 0, monthlyMinimum: amsRow(c).monthlyMinimum || 0 });
const real = { ...ams, items: [ams.items[4], usageLine("AMS12"), usageLine("AMS13"), usageLine("AMS02")] };
const rt = text(quoteDocumentHtml(real, { ...opts, catalog: amsCatalog }));
check("quote: product subject, per-HBL rows on actual use, minimum shown, no monthly total", [rt.includes("Quotation for AMS - Ocean Consol"), /CSN Odex Upload Per HBL\/MBL ₹200 On actual use/.test(rt), /CFS Request Per HBL\/MBL ₹200 On actual use/.test(rt), rt.includes("Minimum billing: Ocean Consol Filing (SCMTR) Per month ₹1,500"), rt.includes("Total fixed recurring")], [true, true, true, true, false]);

console.log("\nSaaS quotes keep their layout");
const notOrbis = (q) => ({ ...q, items: q.items.map((it) => (it.productCode === "OE02" ? { ...it, productCode: "XS01", name: "Another plan" } : it)) });
const saasT = text(quoteDocumentHtml(notOrbis({ ...base, items: [...base.items, { ...base.items[1], productCode: "XS02", name: "Another plan Pro" }] }), opts));
check("not transactional", quoteDocModel(base, opts).transactional, false);
const mixed = { ...ams, items: [...ams.items, { productCode: "OE02", name: "Orbis EDI Intelligent", pricingModel: "SaaS Subscription", qty: 5, months: 12, unitPriceResolved: 2999, discountPct: 0, lineTotal: 2999 * 60 }] };
check("a SaaS product on the same quote keeps the SaaS layout", quoteDocModel(mixed, { ...amsOpts, priceRows: [...amsRows, ...HANS_CATALOGUE.filter((r) => r.code === "OE02")] }).transactional, false);
check("fixed recurring first, total and ₹ GST per month kept, one-time last", [saasT.indexOf("A Fixed recurring charges") >= 0, saasT.includes("Total fixed recurring charges per month"), saasT.includes("GST on fixed recurring charges, per month ₹"), saasT.indexOf("Fixed recurring charges") < saasT.indexOf("One-time charges")], [true, true, true, true]);
check("OrbisOne: one-time charges first, then the subscription; no GST rows on quarterly billing", [t.indexOf("A One-time charges") >= 0, t.indexOf("A One-time charges") < t.indexOf("B Subscription"), /GST (at|on|estimate)/.test(t), t.includes("Fixed recurring charges")], [true, true, false, false]);
// The OrbisOne layout stays on OrbisOne quotations: other products keep "(self-hosted)".
// US dollars print as "US$" on every quotation (9 Dec 2026).
const otherSelf = text(quoteDocumentHtml(notOrbis({ ...base, hosting: "Client" }), opts));
check("other products: self-hosted is still said on the product line", otherSelf.includes("(self-hosted)"), true);
const otherUsd = quoteDocumentHtml(notOrbis({ ...base, currency: "USD", hans: { ...base.hans, currency: "USD", party: { ...base.hans.party, country: "UAE" } } }), opts);
check("other products: US dollars print as US$ too", [otherUsd.includes("Rate (US$)"), otherUsd.includes("Rate ($)")], [true, false]);

// ── OrbisOne Quote Builder v2 (7 Dec 2026) ──────────────────────────────
console.log("\nOrbisOne quotation: plan content from the feature matrix");
const obCatalog = [{ id: "OrbisOne", name: "Orbis One", modules: [] }, { id: "OrbisEDI", name: "Orbis EDI", modules: [] }];
const obItem = (code, qty, rate, extra = {}) => ({ productCode: code, name: HANS_CATALOGUE.find((r) => r.code === code).name, pricingModel: HANS_CATALOGUE.find((r) => r.code === code).pricingModel, unit: HANS_CATALOGUE.find((r) => r.code === code).unit, qty, months: 12, unitPriceResolved: rate, discountPct: 0, lineTotal: rate * qty * 12, ...extra });
const biz = { quoteNo: "DEL/SQ/0051/2627", createdDate: "2026-12-07", hosting: "Hans", items: [obItem("OB03", 15, 3799), obItem("OB07", 15, 8000, { months: 1, lineTotal: 120000 })],
  hans: { party: { name: "Sample Logistics Pvt. Ltd.", country: "India" }, billingFrequency: "Annual", milestones: [{ name: "With the purchase order; set-up starts on receipt", pct: 100 }], delivery: { goLiveDays: 25, trainingDays: 8, trainingCity: "Gurugram" } } };
const bizOpts = { ...opts, catalog: obCatalog };
const bm = quoteDocModel(biz, bizOpts);
const bt = text(quoteDocumentHtml(biz, bizOpts));
check("what the plan is for and the Saathi included", [bm.plan.find((r) => r[0] === "What it is for")[1], bm.plan.find((r) => r[0] === "Saathi included")[1]], ["Automation, AI agents and event-based shipment updates", "Reader, Watcher, Messenger, Collector and Approval Saathi"]);
check("Business: 24 features, with the release tag on what is not live", [bm.features.length, bm.features.includes("CRM (by March 2027)"), bm.features.includes("CRM")], [24, true, false]);
check("the note about release tags is printed", bt.includes("Items marked by March 2027 arrive in the next release"), true);
check("document reading is Reader Saathi; never OCR", [bm.features.includes("Reader Saathi AI document reading (pay per page)"), /\bOCR\b/.test(bt)], [true, false]);
const entm = quoteDocModel(entQuote, bizOpts);
check("Enterprise: Transport is marked Roadmap", [entm.features.includes("Transport (Roadmap)"), entm.features.includes("Warehouse management (simple WMS)"), entm.features.length], [true, true, 32]);
const essm = quoteDocModel({ ...biz, items: [obItem("OB01", 5, 2999)] }, bizOpts);
check("Essential: every feature is live, so no release note", [essm.features.length, essm.featureNote, essm.features.some((f) => /Reader Saathi/.test(f))], [11, "", false]);
check("go-live and training days as set on the quote", [bt.includes("Within 25 working days"), bt.includes("8 days of structured training, 2 hours a day, at your premises in Gurugram, covering customs, operations and accounts users")], [true, true]);
check("one-time charges: 100% with the purchase order", bt.includes("100% (₹1,20,000) with the purchase order; set-up starts on receipt."), true);
check("billed annually in advance", bt.includes("Billed annually in advance, starting from go-live."), true);
check("OrbisOne terms: ICEGATE files in the data hand-over", bt.includes("in database and PDF format, including ICEGATE files for shipping bills and bills of entry, and then delete it securely"), true);
check("Orbis EDI training covers customs users", text(quoteDocumentHtml(base, opts)).includes("covering customs users, with training material"), true);

console.log("\nOrbisOne quotation: self-hosted");
const self = { ...biz, hosting: "Client", items: [...biz.items, obItem("OB21", 1, 50000, { months: 1, lineTotal: 50000 }), obItem("OB22", 1, 200000, { months: 1, lineTotal: 200000 })] };
const st = text(quoteDocumentHtml(self, bizOpts));
check("product line: web-based SaaS is said only when hosted", [st.includes("(self-hosted)"), st.includes("web-based SaaS)"), bt.includes("OrbisOne Business (web-based SaaS)")], [false, false, true]);
check("about text: deployment on your own servers", st.includes("This quotation is for deployment on your own servers."), true);
check("storage: not applicable", st.includes("Included storage Not applicable: your data is stored on your own servers"), true);
check("server and DSC setup charged", [st.includes("Server setup One time ₹50,000 1 ₹50,000"), st.includes("Digital Signature Certificate (DSC) server licence setup One time ₹2,00,000 1 ₹2,00,000"), st.includes("not applicable, hosted by Hans")], [true, true, false]);
check("server need as in the workbook", st.includes("at least 64 GB RAM and a quad-core Xeon processor, two static IP addresses and a 20 Mbps leased line"), true);

console.log("\nOrbisOne quotation: customer outside India");
const intl = { ...biz, currency: "USD", exchangeRate: 84, items: [obItem("OB03", 15, 68), obItem("OB07", 15, 95, { months: 1, lineTotal: 1425 }), obItem("OB14", 0, 1.01, { billingClass: "transaction", lineTotal: 0 })],
  hans: { ...biz.hans, currency: "USD", party: { name: "Sample Freight LLC", country: "UAE" } } };
const im = quoteDocModel(intl, bizOpts);
const ih = quoteDocumentHtml(intl, bizOpts);
const it = text(ih);
check("international, in US dollars", [im.international, im.currency], [true, "USD"]);
check("amounts print with US$ and no ₹", [it.includes("US$68"), it.includes("US$1,020"), it.includes("US$1.01"), it.includes("₹"), ih.includes("Rate (US$)")], [true, true, true, false, true]);
check("no GST anywhere; the first-year block says taxes are extra", [/GST/.test(it), it.includes("Excluding taxes"), it.includes("Taxes extra as applicable")], [false, true, true]);
check("India customs features are left off", [im.features.some((f) => /ICEGATE|e-Sanchit|Duty Calculator/.test(f)), im.features.length], [false, 19]);
check("about text without customs", [it.includes("Sales, operations, accounts and customer updates run on one shipment record"), it.includes("check filings")], [true, false]);
check("training covers operations and accounts users", it.includes("covering operations and accounts users"), true);
check("payment by wire transfer", it.includes("International wire transfer (SWIFT) in US dollars to the Hans Infomatic Pvt. Ltd. bank account shown on the invoice"), true);
check("terms: no ICEGATE files, retention in US dollars", [it.includes("ICEGATE"), it.includes("charged at 5.95 US dollars per GB per month")], [false, true]);
const entIntl = quoteDocModel({ ...intl, items: [obItem("OB04", 20, 75)] }, bizOpts);
check("Enterprise outside India: its own positioning and Saathi", [entIntl.plan.find((r) => r[0] === "What it is for")[1], entIntl.plan.find((r) => r[0] === "Saathi included")[1]], ["A communication panel, the Orbis360 dashboard, warehouse management and everything in Business", "Reader, Watcher, Messenger, Collector and Approval Saathi"]);
check("an India quote in rupees, billed annually: GST estimate in the first-year block", [bm.international, bm.currency, bt.includes("GST estimate at 18%")], [false, "INR", true]);

// Every quote is signed by the Managing Director (decision 9 Dec 2026).
const SIG = "https://crm.example/hans-sign.png";
const signed = quoteDocumentHtml(base, { ...opts, signatureUrl: SIG });
const signText = text(signed.slice(signed.indexOf('<div class="sign">')));
check("signed by the MD: signature, name, title, authorised signatory for the company",
  [signed.includes(`src="${SIG}"`), signText.includes("Mr. Parvinder Singh Managing Director Authorised Signatory For HANS INFOMATIC PVT. LTD.")], [true, true]);
check("the sales contact stays in the quote details, not under the signature", [signText.includes("A Rep"), text(signed).includes("Prepared by A Rep")], [false, true]);
const pendSigned = quoteDocumentHtml(pend, { ...opts, signatureUrl: SIG });
check("a draft awaiting approval carries the MD's name but not the signature", [pendSigned.includes(`src="${SIG}"`), text(pendSigned).includes("Mr. Parvinder Singh Managing Director")], [false, true]);
check("no signature image when none is given", quoteDocumentHtml(base, opts).includes('class="sig"'), false);
check("a signatory set in Masters replaces the default", text(quoteDocumentHtml(base, { ...opts, signatureUrl: SIG, config: { company: { signatoryName: "A Director", signatoryTitle: "Director" } } })).includes("A Director Director Authorised Signatory"), true);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
