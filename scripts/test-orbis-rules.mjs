// OrbisOne quotation rules (src/lib/quotation/orbisRules.js): plan content,
// the commercial notes and the checks before sending, as the OrbisOne Quote
// Builder v2 workbook (state of 9 Dec 2026) works them out.
// Run: node scripts/test-orbis-rules.mjs
import { HANS_CATALOGUE } from "../src/data/quotationMasters.js";
import { ORBIS_PLANS, ORBIS_PLAN_CODES, ORBIS_FEATURES, ORBIS_ROW_RULES, ORBIS_SELF_HOSTED_ROWS } from "../src/data/orbisQuote.js";
import {
  isOrbisPlan, isOrbisRow, orbisProductOf, orbisPlanCode, currencyWord, plainAmount, inQuoteCurrency,
  orbisFeatures, orbisPlanContent, orbisNotes, orbisNotesText, orbisChecks, applyOrbisFix,
} from "../src/lib/quotation/orbisRules.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) pass++; else { fail++; console.log(`  ✗ ${name}\n      got:  ${JSON.stringify(got)}\n      want: ${JSON.stringify(want)}`); }
};
const rowOf = (c) => HANS_CATALOGUE.find((r) => r.code === c) || null;
const line = (code, qty, extra = {}) => ({ productCode: code, name: rowOf(code)?.name, qty, discountPct: 0, maxDiscountPct: rowOf(code)?.maxDiscountPct, ...extra });
const base = { rowOf, hosting: "Hans", currency: "INR", country: "India", fx: 1, billingFrequency: "Quarterly", rate: 3799, goLiveDays: 25, quoteDate: "2026-12-07", validDays: 7, today: "2026-12-07", text: "" };
const run = (lines, extra = {}) => orbisChecks({ ...base, lines, ...extra });
const texts = (r) => r.warnings.map((w) => w.text);
const has = (arr, re) => arr.some((t) => re.test(t));

console.log("OrbisOne data: every code points at a real price row");
check("every plan and its installation row is in the price list", ORBIS_PLAN_CODES.every((c) => rowOf(c) && rowOf(ORBIS_PLANS[c].install)), true);
check("every rule is for a real price row", Object.keys(ORBIS_ROW_RULES).filter((c) => !rowOf(c)), []);
check("self-hosted rows exist", Object.values(ORBIS_SELF_HOSTED_ROWS).flatMap((r) => [r.server, r.dsc]).filter((c) => !rowOf(c)), []);
check("each feature marks all six plans", ORBIS_FEATURES.filter((f) => !/^[01]{6}$/.test(f[2])).length, 0);
check("only Business and Enterprise are sold outside India", ORBIS_PLAN_CODES.filter((c) => ORBIS_PLANS[c].intlSale), ["OB03", "OB04"]);

console.log("\nHelpers");
check("plan, row and product", [isOrbisPlan("OB03"), isOrbisPlan("OB07"), isOrbisRow({ code: "OB14" }), isOrbisRow({ code: "S04" }), isOrbisRow({ productId: "OrbisEDI" }), orbisProductOf("OE02"), orbisProductOf("OB01")], [true, false, true, false, true, "OrbisEDI", "OrbisOne"]);
check("the plan on a quote", [orbisPlanCode([{ productCode: "OB07" }, { productCode: "OB03" }]), orbisPlanCode([{ productCode: "S04" }])], ["OB03", ""]);
check("currency in words", [currencyWord("INR"), currencyWord("usd"), currencyWord()], ["rupees", "US dollars", "rupees"]);
check("amounts as written in a note", [plainAmount(160000), plainAmount(160000, "USD"), plainAmount(5.95, "USD"), plainAmount(190, "USD")], ["1,60,000", "160,000", "5.95", "190"]);
check("a rupee amount in the quote's currency", [inQuoteCurrency(16000, { international: true, fx: 84 }), inQuoteCurrency(500, { international: true, fx: 84, decimals: 2 }), inQuoteCurrency(16000, { international: false, fx: 84 }), inQuoteCurrency(16000, { international: true, fx: 0 })], [190, 5.95, 16000, 16000]);

console.log("\nPlan content");
const biz = orbisPlanContent("OB03");
check("Business: purpose, release tags and the note", [biz.name, biz.features.length, biz.features.includes("CRM (by March 2027)"), !!biz.featureNote], ["OrbisOne Business", 24, true, true]);
check("Enterprise: Transport is on the roadmap", orbisFeatures("OB04").includes("Transport (Roadmap)"), true);
check("Essential: all live, so no note", [orbisPlanContent("OB01").featureNote, orbisFeatures("OB01").some((f) => /\((by |Roadmap)/.test(f))], ["", false]);
check("outside India the customs features are left off", [orbisFeatures("OB03", { international: true }).length, orbisFeatures("OB03", { international: true }).some((f) => /ICEGATE|e-Sanchit|Duty Calculator/.test(f))], [19, false]);
check("Enterprise outside India has its own positioning", orbisPlanContent("OB04", { international: true }).purpose === orbisPlanContent("OB04").purpose, false);
check("not an OrbisOne plan", [orbisPlanContent("OB07"), orbisPlanContent("S04"), orbisFeatures("XX")], [null, null, []]);

console.log("\nCommercial notes");
const n = orbisNotes({ planCode: "OB03", minUsers: 10, rate: 3799, billingFrequency: "Quarterly", hosted: true, currency: "INR", fx: 1, hasAddOns: true });
check("nine notes", n.length, 9);
check("1. prices in rupees, GST extra", n[0], "All prices are in Indian rupees and exclude GST and other government levies, which are charged as applicable.");
check("2. billing frequency", n[1].startsWith("The subscription is billed quarterly in advance."), true);
check("3. users committed for the term, and the rate for added users", n[2], "The subscription covers 10 users, committed for the contract term. Users can be added at any time at 3,799 rupees per user per month from the month they are added; the number of users cannot be reduced below 10 during the term.");
check("3. the users entered, when above the plan minimum", orbisNotes({ minUsers: 10, users: 15, rate: 3799 })[2].startsWith("The subscription covers 15 users,") && orbisNotes({ minUsers: 10, users: 15, rate: 3799 })[2].endsWith("cannot be reduced below 15 during the term."), true);
check("2. the annual-payment discount is named only on annual billing", [orbisNotes({ minUsers: 10, rate: 3799, billingFrequency: "Annual", annualDiscountPct: 5 })[1].endsWith("The 5% annual-payment discount applies only while the subscription is paid annually in advance."), /annual-payment/.test(orbisNotes({ minUsers: 10, rate: 3799, billingFrequency: "Quarterly", annualDiscountPct: 5 })[1]), /annual-payment/.test(orbisNotes({ minUsers: 10, rate: 3799, billingFrequency: "Annual" })[1])], [true, false, false]);
check("9. the contract months set on the quote", orbisNotes({ minUsers: 10, rate: 3799, contractMonths: 24 })[8].startsWith("Minimum contract term is 24 months."), true);
check("4. hosted, with the uptime commitment", n[3], "The software is hosted on Hans Infomatic servers with a 98.5% uptime commitment. No Annual Licence Renewal applies to the SaaS subscription.");
check("5. allowances, at the rates above", n[4].endsWith("are billed by use at the rates above."), true);
check("6. customisation per man-day", n[5].startsWith("Customisation is billed at 16,000 rupees per man-day"), true);
check("7. price lock", n[6], "The per-user price is fixed for 2 years from go-live. After that it may be revised by up to 10% once every 2 years.");
check("8. only TDS may be deducted", n[7].startsWith("Only TDS"), true);
check("9. term and early termination", n[8], "Minimum contract term is 36 months. Early termination carries a fee equal to 3 months of subscription.");
check("a lower rate for added users is written in", orbisNotes({ minUsers: 10, rate: 3799, addedUserRate: 3500 })[2].includes("added at any time at 3,500 rupees"), true);
check("billed annually; no add-ons quoted", [orbisNotes({ billingFrequency: "Annual" })[1].includes("billed annually in advance"), orbisNotes({ hasAddOns: false })[4].endsWith("at the list rates in force.")], [true, true]);
const sn = orbisNotes({ minUsers: 10, rate: 3799, hosted: false });
check("self-hosted: server and DSC charges, no storage allowance", [sn[3], sn[4].startsWith("Included WhatsApp messages apply")], ["The software runs on your servers. Server and DSC setup charges above apply, and Annual Licence Renewal is quoted separately.", true]);
const inn = orbisNotes({ planCode: "OB03", minUsers: 10, rate: 68, billingFrequency: "Annual", hosted: true, international: true, currency: "USD", fx: 84 });
check("outside India: US dollars, taxes extra", inn[0], "All prices are in US dollars and exclude taxes and government levies, which are charged as applicable.");
check("outside India: added users and customisation in dollars", [inn[2].includes("added at any time at 68 US dollars per user per month"), inn[5].startsWith("Customisation is billed at 190 US dollars per man-day")], [true, true]);
check("outside India: no deductions", inn[7], "Payments are made in full in US dollars, without deduction of withholding tax or bank charges, which the customer bears.");
check("outside India, self-hosted: server charge only", orbisNotes({ hosted: false, international: true, currency: "USD", fx: 84 })[3].startsWith("The software runs on your servers. The server setup charge above applies"), true);
const nt = orbisNotesText({ minUsers: 10, rate: 3799 }).split("\n");
check("as numbered lines", [nt.length, nt[0].slice(0, 3), nt[8].slice(0, 3)], [9, "1. ", "9. "]);

console.log("\nChecks: a clean quote");
const clean = run([line("OB03", 15), line("OB07", 15)]);
check("nothing to approve or correct", [clean.planCode, clean.international, clean.approvals, clean.warnings], ["OB03", false, [], []]);
check("reminder about what is not live yet", has(clean.info, /not live yet/), true);
check("Essential: everything is live", run([line("OB01", 5), line("OB05", 5)]).info, ["Every feature of this plan is live."]);
check("EDI plan", [run([line("OE01", 5), line("OE05", 5)]).info, run([line("OE01", 5), line("OE05", 5)]).warnings], [["EDI plan: India only."], []]);
check("a quote without OrbisOne is left alone", run([{ productCode: "S04", name: "Customization", qty: 2, discountPct: 20 }]), { planCode: "", plan: null, international: false, approvals: [], warnings: [], suggestions: [], info: [] });

console.log("\nChecks: what needs management approval");
check("a discount on a row capped at 0 is named by the discount guardrail, not twice", run([line("OB03", 15, { discountPct: 5 }), line("OB07", 15)]).approvals, []);
check("any discount on a row with a saved allowance still needs approval", has(run([line("OB03", 15, { discountPct: 5, maxDiscountPct: 10 }), line("OB07", 15)]).approvals, /priced 5% below list/), true);
check("billing-frequency discount", has(run([line("OB03", 15, { freqDiscountPct: 4 }), line("OB07", 15)]).approvals, /billing-frequency discount of 4%/), true);
check("users added later below the quoted rate", [has(run([line("OB03", 15), line("OB07", 15)], { addedUserRate: 3500 }).approvals, /Users added later at 3,500 rupees, below the quoted 3,799/), run([line("OB03", 15), line("OB07", 15)], { addedUserRate: 3799 }).approvals], [true, []]);
const pre = run([line("OB03", 15), line("OB07", 15)], { prepaymentApplicable: true, prepaymentDiscountPct: 5 });
check("annual-payment discount when billing is not annual: ignored, said as a reminder", [has(pre.approvals, /Annual-payment discount/), texts(pre), has(pre.info, /billing is not annual: it is ignored/)], [false, [], true]);
check("annual-payment discount with annual billing: approval only", texts(run([line("OB03", 15), line("OB07", 15)], { prepaymentApplicable: true, prepaymentDiscountPct: 5, billingFrequency: "Annual" })), []);
const blocks = (r) => r.warnings.filter((w) => w.block);
const notOffered = run([line("OB01", 5), line("OB05", 5), line("OB11", 0)]);
check("document reading is offered with Business and Enterprise only: it must come off", [has(blocks(notOffered).map((w) => w.text), /Reader Saathi AI Document Reading is not offered with OrbisOne Essential/), blocks(notOffered)[0]?.fix, blocks(run([line("OB03", 15), line("OB07", 15), line("OB11", 0)]))], [true, { label: "Remove", ops: [{ op: "remove", code: "OB11" }] }, []]);
check("extra cloud storage only when Hans hosts", has(blocks(run([line("OB03", 15), line("OB07", 15), line("OB12", 0), line("OB21", 1), line("OB22", 1)], { hosting: "Client" })).map((w) => w.text), /Additional Cloud Storage is offered only when Hans Infomatic hosts/), true);

console.log("\nChecks: installation follows the plan");
const noInst = run([line("OB03", 15)]);
check("missing: add it for the billed users", [texts(noInst), noInst.warnings[0].fix], [["Installation and training is not on this quote."], { label: "Add for 15 users", ops: [{ op: "add", code: "OB07", qty: 15 }] }]);
check("below the plan minimum: billed users are the minimum", run([line("OB03", 4)]).warnings[0].fix.ops, [{ op: "add", code: "OB07", qty: 10 }]);
const wrongInst = run([line("OB03", 15), line("OB05", 15)]);
check("another plan's installation row", [has(texts(wrongInst), /is for another plan/), wrongInst.warnings[0].fix.ops], [true, [{ op: "remove", code: "OB05" }, { op: "add", code: "OB07", qty: 15 }]]);
const instQty = run([line("OB03", 15), line("OB07", 10)]);
check("installation for fewer users than the plan bills", [texts(instQty), instQty.warnings[0].fix.ops], [["Installation is for 10 users but the plan bills 15."], [{ op: "qty", code: "OB07", qty: 15 }]]);
check("one plan per quotation", has(texts(run([line("OB03", 15), line("OB04", 20), line("OB07", 15)])), /more than one OrbisOne plan/), true);

console.log("\nChecks: hosting and billing");
const selfHosted = run([line("OB03", 15), line("OB07", 15)], { hosting: "Client" });
check("self-hosted: add the server and DSC setup", [has(texts(selfHosted), /server and DSC setup charges are not on this quote/), selfHosted.warnings[0].fix.ops, has(selfHosted.info, /server specification/)], [true, [{ op: "add", code: "OB21", qty: 1 }, { op: "add", code: "OB22", qty: 1 }], true]);
check("self-hosted with both charges: nothing to correct", texts(run([line("OB03", 15), line("OB07", 15), line("OB21", 1), line("OB22", 1)], { hosting: "Client" })), []);
check("self-hosted EDI uses its own rows", run([line("OE01", 5), line("OE05", 5)], { hosting: "Client" }).warnings[0].fix.ops, [{ op: "add", code: "OE21", qty: 1 }, { op: "add", code: "OE22", qty: 1 }]);
const hostedServer = run([line("OB03", 15), line("OB07", 15), line("OB21", 1)]);
check("a server setup charge on a hosted quote", [has(texts(hostedServer), /applies only when the customer hosts/), hostedServer.warnings[0].fix], [true, { label: "Remove", ops: [{ op: "remove", code: "OB21" }] }]);
const monthly = run([line("OB03", 15), line("OB07", 15)], { billingFrequency: "Monthly" });
check("monthly billing is not offered", [has(texts(monthly), /monthly billing is not offered/), monthly.warnings[0].fix.ops], [true, [{ op: "frequency", value: "Quarterly" }]]);
check("half-yearly and annual are fine", [texts(run([line("OB03", 15), line("OB07", 15)], { billingFrequency: "Half-Yearly" })), texts(run([line("OB03", 15), line("OB07", 15)], { billingFrequency: "Annual" }))], [[], []]);

console.log("\nChecks: a customer outside India");
const usd = { currency: "USD", country: "UAE", fx: 84, rate: 68 };
const intl = run([line("OB03", 15), line("OB07", 15)], usd);
check("Business in US dollars: nothing to approve or correct", [intl.international, intl.approvals, intl.warnings], [true, [], []]);
check("reminders: the uplift, the rate of exchange and what is left off", [has(intl.info, /India rate plus 50%, billed in US dollars.*84\.00 rupees per dollar/), has(intl.info, /GST and the India customs features are left off/)], [true, true]);
check("Essential is sold in India only: the quote cannot be saved", has(run([line("OB01", 5), line("OB05", 5)], usd).warnings.filter((w) => w.block).map((w) => w.text), /OrbisOne Essential is sold in India only/), true);
check("a billing country outside India, still in rupees", [run([line("OB03", 15), line("OB07", 15)], { country: "UAE" }).international, has(texts(run([line("OB03", 15), line("OB07", 15)], { country: "UAE" })), /billed only in US dollars/)], [true, true]);
check("India-only add-ons must come off", has(run([line("OB03", 15), line("OB07", 15), line("OB13", 0)], usd).warnings.filter((w) => w.block).map((w) => w.text), /is not available outside India/), true);
check("self-hosted outside India: server setup only", run([line("OB03", 15), line("OB07", 15)], { ...usd, hosting: "Client" }).warnings[0].fix.ops, [{ op: "add", code: "OB21", qty: 1 }]);

console.log("\nChecks: dates and wording");
check("go-live sooner than the training notice", [has(texts(run([line("OB03", 15), line("OB07", 15)], { goLiveDays: 15 })), /Go-live in 15 working days is sooner/), texts(run([line("OB03", 15), line("OB07", 15)], { goLiveDays: 20 }))], [true, []]);
check("an expired quote", texts(run([line("OB03", 15), line("OB07", 15)], { quoteDate: "2026-11-01" })), ["This quote expired on 8 Nov 2026: make a revision, or extend the validity."]);
check("valid until today is still valid", texts(run([line("OB03", 15), line("OB07", 15)], { quoteDate: "2026-11-30" })), []);
check("a quotation date in the future", texts(run([line("OB03", 15), line("OB07", 15)], { quoteDate: "2026-12-20" })), ["The quotation date is in the future: check it."]);
check("words never written on a quote", [has(texts(run([line("OB03", 15), line("OB07", 15)], { text: "Includes OCR of invoices" })), /Never write OCR, IDP or DataMorph on a quote \(found: OCR\)/), texts(run([line("OB03", 15), line("OB07", 15)], { text: "Reader Saathi reads documents. Procurement." }))], [true, []]);
check("the price list itself never uses those words", HANS_CATALOGUE.filter((r) => isOrbisRow(r) && /\b(OCR|IDP|DataMorph)\b/i.test(`${r.name} ${r.description}`)).map((r) => r.code), []);

console.log("\nOne-click corrections");
const L = [{ productCode: "OB03", qty: 15, months: 12, discountPct: 0 }, { productCode: "OB05", qty: 15, months: 12, discountPct: 0 }, { productCode: "", qty: 1, months: 12, discountPct: 0 }];
const blank = { productCode: "", qty: 1, months: 12, discountPct: 0 };
check("swap the installation row", applyOrbisFix(L, wrongInst.warnings[0].fix.ops, blank), [L[0], { ...blank, productCode: "OB07", qty: 15 }]);
check("change a quantity", applyOrbisFix([L[0], { ...blank, productCode: "OB07", qty: 10 }], instQty.warnings[0].fix.ops, blank)[1].qty, 15);
check("a row already on the quote is not added twice", applyOrbisFix([L[0], { ...blank, productCode: "OB07", qty: 15 }], [{ op: "add", code: "OB07", qty: 15 }], blank).length, 2);
check("the billing-frequency correction leaves the lines alone", applyOrbisFix(L, monthly.warnings[0].fix.ops, blank), L);
check("corrected, the quote is clean", run(applyOrbisFix(L, wrongInst.warnings[0].fix.ops, blank).map((l) => line(l.productCode, l.qty))).warnings, []);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
