// OrbisOne quotation rules: what the OrbisOne Quote Builder v2 workbook
// (state of 9 Dec 2026) works out for a quote, applied to a CRM quote.
//   • plan content for the customer document: what the plan is for, the
//     Saathi included and the feature list, with release tags, and without
//     the India customs features for a customer outside India
//   • the nine commercial notes, written from the quote's own figures
//   • the checks before sending: what needs management approval, what must
//     be corrected before the quote can be saved, and one-click corrections
//   • which pay-per-use add-ons a plan may carry, and how they are printed
// Pure: no DOM, no state. Data in data/orbisQuote.js. Tested in scripts/test-orbis-rules.mjs.
import {
  ORBIS_PRODUCT_IDS, ORBIS_TERMS, ORBIS_PLAN_CODES, ORBIS_PLANS, ORBIS_FEATURES, ORBIS_FEATURE_NOTE,
  ORBIS_ROW_RULES, ORBIS_SELF_HOSTED_ROWS, ORBIS_BANNED_WORDS, ORBIS_ADDONS,
} from "../../data/orbisQuote.js";
import { billedAdverb } from "../../data/quoteContent.js";
import { isInternationalQuote } from "./pricingEngine.js";

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const addDays = (iso, n) => { const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`); if (Number.isNaN(d.getTime())) return ""; d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const shortDate = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || "")); return m ? `${+m[3]} ${MONTHS[+m[2] - 1]} ${m[1]}` : String(iso || ""); };

export const isOrbisPlan = (code) => !!ORBIS_PLANS[code];
/** Is this price row one of the OrbisOne family (plan, installation, add-on, other charge)? */
export const isOrbisRow = (row) => !!row && (ORBIS_PRODUCT_IDS.includes(row.productId) || /^O[BE]\d{2}$/.test(String(row.code || row.productCode || "")));
/** The Product Catalogue id a plan belongs to. */
export const orbisProductOf = (planCode) => (String(planCode).startsWith("OE") ? "OrbisEDI" : "OrbisOne");
/** The OrbisOne plan on a quote: the code of its first plan line, or "". lines: [{ productCode | code }]. */
export const orbisPlanCode = (lines = []) => { const l = (lines || []).find((x) => x && isOrbisPlan(x.productCode || x.code)); return l ? (l.productCode || l.code) : ""; };

/** "rupees", "US dollars": how a currency is written in a sentence. */
export const currencyWord = (cur) => { const c = String(cur || "INR").toUpperCase(); return c === "INR" ? "rupees" : c === "USD" ? "US dollars" : c === "EUR" ? "euros" : c; };
/** A whole amount as written in a note: 16,000 · 1,60,000 (rupees) · 5.95 (two decimals only when needed). */
export function plainAmount(n, cur = "INR") {
  const v = Math.round(num(n) * 100) / 100;
  return v.toLocaleString(String(cur || "INR").toUpperCase() === "INR" ? "en-IN" : "en-US", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 });
}
/** A rupee list amount in the quote's currency: converted and rounded for a customer outside India. */
export const inQuoteCurrency = (inrAmount, { international, fx, decimals = 0 } = {}) => {
  if (!international || !(num(fx) > 0)) return num(inrAmount);
  const f = 10 ** decimals;
  return Math.round((num(inrAmount) / num(fx)) * f + 1e-9) / f;
};

/** A plan's features as printed: release tag after an item that is not live; India-only items left off outside India. */
export function orbisFeatures(planCode, { international = false } = {}) {
  const col = ORBIS_PLAN_CODES.indexOf(planCode);
  if (col < 0) return [];
  return ORBIS_FEATURES
    .filter(([, , plans, indiaOnly]) => plans[col] === "1" && !(international && indiaOnly))
    .map(([name, release]) => (release === "Live" ? name : `${name} (${release})`));
}

/**
 * Written content of a plan for the customer document, or null when the code is not an OrbisOne plan:
 * { name, purpose, saathi, features, featureNote }.
 */
export function orbisPlanContent(planCode, { international = false } = {}) {
  const plan = ORBIS_PLANS[planCode];
  if (!plan) return null;
  const features = orbisFeatures(planCode, { international });
  return {
    name: plan.name,
    purpose: (international && plan.intl?.purpose) || plan.purpose,
    saathi: (international && plan.intl?.saathi) || plan.saathi,
    features,
    featureNote: features.some((f) => /\((by [A-Z][a-z]+ \d{4}|Roadmap)\)$/.test(f)) ? ORBIS_FEATURE_NOTE : "",
  };
}

/** The installation-and-training rows (one per plan family). */
export const ORBIS_INSTALL_CODES = [...new Set(Object.values(ORBIS_PLANS).map((p) => p.install))];
/** What a self-hosted row is: "server" | "dsc" | "". */
export const orbisSelfHostedKind = (code) => { for (const r of Object.values(ORBIS_SELF_HOSTED_ROWS)) { if (r.server === code) return "server"; if (r.dsc === code) return "dsc"; } return ""; };
/** How an add-on is printed: { service, basis }, or null when the row is not one of the listed add-ons. */
export const orbisAddOnText = (code) => { const a = ORBIS_ADDONS.find((x) => x[0] === code || x[1] === code); return a ? { service: a[2], basis: a[3] } : null; };
/** May this row go on a quote for this plan, hosting and location? Returns "" when it may, else the reason. */
export function orbisRowBar(code, { planCode, hosting, international } = {}) {
  const rule = ORBIS_ROW_RULES[code];
  if (!rule) return "";
  if (rule.plans && planCode && !rule.plans.includes(planCode)) return `is not offered with ${ORBIS_PLANS[planCode]?.name || "this plan"}`;
  if (rule.saasOnly && hosting === "Client") return "is offered only when Hans Infomatic hosts";
  if (rule.indiaOnly && international) return "is not available outside India";
  if (rule.selfHosted && hosting === "Hans") return "applies only when the customer hosts";
  return "";
}
/** The add-on rows a quote for this plan may carry, in printed order. */
export function orbisOfferedAddOns(planCode, { hosting, international } = {}) {
  if (!ORBIS_PLANS[planCode]) return [];
  const col = orbisProductOf(planCode) === "OrbisEDI" ? 1 : 0;
  return ORBIS_ADDONS.map((a) => a[col]).filter((code) => !orbisRowBar(code, { planCode, hosting, international }));
}

/**
 * The commercial notes of an OrbisOne quotation, in order.
 * ctx: { planCode, minUsers, users, rate, addedUserRate, billingFrequency, hosted, international,
 *        currency, fx, hasAddOns, annualDiscountPct, contractMonths }
 *   users: as entered (the plan minimum is billed when it is higher).
 *   rate / addedUserRate: per user per month, in the quote's currency.
 */
export function orbisNotes(ctx = {}) {
  const T = ORBIS_TERMS;
  const intl = !!ctx.international;
  const cur = ctx.currency || "INR";
  const word = currencyWord(cur);
  const hosted = ctx.hosted !== false;
  const addRate = num(ctx.addedUserRate) > 0 ? num(ctx.addedUserRate) : num(ctx.rate);
  const custom = inQuoteCurrency(T.customisationPerManDay, { international: intl, fx: ctx.fx });
  const users = Math.max(num(ctx.users), num(ctx.minUsers));
  const annual = String(ctx.billingFrequency || "") === "Annual" && num(ctx.annualDiscountPct) > 0;
  const months = num(ctx.contractMonths) > 0 ? Math.round(num(ctx.contractMonths)) : T.minContractMonths;
  return [
    intl
      ? `All prices are in ${word} and exclude taxes and government levies, which are charged as applicable.`
      : "All prices are in Indian rupees and exclude GST and other government levies, which are charged as applicable.",
    `The subscription is billed ${billedAdverb(ctx.billingFrequency)} in advance. Payment is due within the agreed credit period from the invoice date.${annual ? ` The ${+num(ctx.annualDiscountPct).toFixed(2)}% annual-payment discount applies only while the subscription is paid annually in advance.` : ""}`,
    `The subscription covers ${users} users, committed for the contract term. Users can be added at any time at ${plainAmount(addRate, cur)} ${word} per user per month from the month they are added; the number of users cannot be reduced below ${users} during the term.`,
    hosted
      ? `The software is hosted on Hans Infomatic servers with a ${T.uptimePct}% uptime commitment. No Annual Licence Renewal applies to the SaaS subscription.`
      : `The software runs on your servers. ${intl ? "The server setup charge above applies" : "Server and DSC setup charges above apply"}, and Annual Licence Renewal is quoted separately.`,
    `${hosted ? "Included storage and WhatsApp messages apply" : "Included WhatsApp messages apply"} to your company and are shared by its users. Use above the allowance, and the add-on services, are billed by use at the ${ctx.hasAddOns ? "rates above" : "list rates in force"}.`,
    `Customisation is billed at ${plainAmount(custom, cur)} ${word} per man-day on a mutually agreed scope of work, under a signed change request.`,
    `The per-user price is fixed for ${T.priceLockYears} years from go-live. After that it may be revised by up to ${T.maxRevisionPct}% once every ${T.priceLockYears} years.`,
    intl
      ? `Payments are made in full in ${word}, without deduction of withholding tax or bank charges, which the customer bears.`
      : "Only TDS as per the Income Tax Act may be deducted from payments; no other deduction is allowed.",
    `Minimum contract term is ${months} months. Early termination carries a fee equal to ${T.terminationFeeMonths} months of subscription.`,
  ];
}
/** The notes as the quote builder keeps them: one numbered line each. */
export const orbisNotesText = (ctx) => orbisNotes(ctx).map((t, i) => `${i + 1}. ${t}`).join("\n");

/**
 * Checks before an OrbisOne quote is saved or sent.
 * ctx: {
 *   lines: [{ productCode, name, qty, discountPct, maxDiscountPct, freqDiscountPct }],
 *   rowOf(code) → price row, hosting: "Hans" | "Client" | "", currency, country, fx,
 *   billingFrequency, rate, addedUserRate, prepaymentApplicable, prepaymentDiscountPct,
 *   goLiveDays, quoteDate, validDays, today, text (notes and terms as typed)
 * }
 * Returns { planCode, plan, international,
 *   approvals: [text]                    needs management approval before the quote goes out
 *   warnings: [{ text, fix?, block? }]   to correct; block: the quote cannot be saved until it is;
 *                                        fix = { label, ops: [...] } for the builder
 *   suggestions: [{ text, fix }]         optional one-click additions
 *   info: [text] }                       reminders
 * fix ops: { op: "add", code, qty } · { op: "qty", code, qty } · { op: "remove", code } · { op: "frequency", value }
 */
export function orbisChecks(ctx = {}) {
  const lines = (ctx.lines || []).filter((l) => l && l.productCode);
  const rowOf = ctx.rowOf || (() => null);
  const planLines = lines.filter((l) => isOrbisPlan(l.productCode));
  const planCode = planLines[0]?.productCode || "";
  const plan = ORBIS_PLANS[planCode] || null;
  const out = { planCode, plan, international: false, approvals: [], warnings: [], suggestions: [], info: [] };
  const orbisLines = lines.filter((l) => isOrbisRow(rowOf(l.productCode) || { code: l.productCode }));
  if (!orbisLines.length) return out;
  const T = ORBIS_TERMS;
  const international = isInternationalQuote({ currency: ctx.currency, country: ctx.country });
  out.international = international;
  const cur = ctx.currency || "INR";
  const nameOf = (l) => l.name || rowOf(l.productCode)?.name || l.productCode;
  const lineOf = (code) => lines.find((l) => l.productCode === code);
  const stop = (text, fix) => out.warnings.push({ text, ...(fix ? { fix } : {}), block: true });
  const warn = (text, fix) => out.warnings.push({ text, ...(fix ? { fix } : {}) });

  // ── Needs management approval ──────────────────────────────────────
  // Any price below list (rows whose own cap is 0 are already named by the discount guardrail).
  for (const l of orbisLines) {
    const d = +num(l.discountPct).toFixed(2);
    if (d > 0 && l.maxDiscountPct !== 0) out.approvals.push(`${nameOf(l)}: priced ${d}% below list. Any discount needs management approval.`);
    if (num(l.freqDiscountPct) > 0) out.approvals.push(`${nameOf(l)}: billing-frequency discount of ${+num(l.freqDiscountPct).toFixed(2)}% needs management approval.`);
  }
  if (ctx.prepaymentApplicable && num(ctx.prepaymentDiscountPct) > T.annualDiscountFreePct) {
    // The annual-payment discount applies only on annual billing; on another cycle it is ignored.
    if (plan && ctx.billingFrequency && ctx.billingFrequency !== "Annual") out.info.push("An annual-payment discount is entered but billing is not annual: it is ignored.");
    else out.approvals.push(`Annual-payment discount of ${+num(ctx.prepaymentDiscountPct).toFixed(2)}% needs management approval.`);
  }
  if (plan && num(ctx.addedUserRate) > 0 && num(ctx.addedUserRate) < num(ctx.rate) - 0.005) {
    out.approvals.push(`Users added later at ${plainAmount(ctx.addedUserRate, cur)} ${currencyWord(cur)}, below the quoted ${plainAmount(ctx.rate, cur)} per user per month: needs management approval.`);
  }

  // ── Not offered: must come off the quote ───────────────────────────
  if (plan && international && !plan.intlSale) stop(`${plan.name} is sold in India only. Outside India, quote OrbisOne Business or Enterprise.`);
  for (const l of orbisLines) {
    const bar = orbisRowBar(l.productCode, { planCode, hosting: ctx.hosting, international });
    if (bar) stop(`${nameOf(l)} ${bar}.`, { label: "Remove", ops: [{ op: "remove", code: l.productCode }] });
  }

  if (plan) {
    const planRow = rowOf(planCode) || {};
    const entered = num(planLines[0].qty), min = num(planRow.minQty);
    const users = Math.max(entered, min);
    if (planLines.length > 1) stop("This quote has more than one OrbisOne plan: quote one plan per quotation.");
    if (entered > 0 && entered < min) out.info.push(`${entered} users entered: ${plan.name} bills its minimum of ${min} users.`);

    // ── Installation and training follows the plan and its users ──────
    const wrong = lines.filter((l) => ORBIS_INSTALL_CODES.includes(l.productCode) && l.productCode !== plan.install);
    const inst = lineOf(plan.install);
    if (wrong.length) {
      stop(`${wrong.map(nameOf).join(", ")} is for another plan: ${plan.name} uses its own installation row.`,
        { label: "Use the right installation", ops: [...wrong.map((l) => ({ op: "remove", code: l.productCode })), ...(inst ? [{ op: "qty", code: plan.install, qty: users }] : [{ op: "add", code: plan.install, qty: users }])] });
    } else if (!inst) {
      stop("Installation and training is not on this quote.", { label: `Add for ${users} users`, ops: [{ op: "add", code: plan.install, qty: users }] });
    } else if (Math.max(num(inst.qty), num(rowOf(plan.install)?.minQty)) !== users) {
      stop(`Installation is for ${num(inst.qty)} users but the plan bills ${users}.`, { label: `Set to ${users} users`, ops: [{ op: "qty", code: plan.install, qty: users }] });
    }

    // ── Hosting ────────────────────────────────────────────────────────
    const own = ORBIS_SELF_HOSTED_ROWS[orbisProductOf(planCode)];
    if (ctx.hosting === "Client" && own) {
      const ops = [];
      if (!lineOf(own.server)) ops.push({ op: "add", code: own.server, qty: 1 });
      if (!international && !lineOf(own.dsc)) ops.push({ op: "add", code: own.dsc, qty: 1 });
      if (ops.length) stop(international ? "Self-hosted outside India: the server setup charge is not on this quote." : "Self-hosted: the server and DSC setup charges are not on this quote.", { label: "Add the charges", ops });
      out.info.push("Self-hosted: confirm the server specification with delivery.");
    }

    // ── Billing ────────────────────────────────────────────────────────
    if (ctx.billingFrequency && !T.billingFrequencies.includes(ctx.billingFrequency)) {
      stop("OrbisOne is billed quarterly, half-yearly or annually in advance: monthly billing is not offered.", { label: "Bill quarterly", ops: [{ op: "frequency", value: "Quarterly" }] });
    }

    // ── Outside India ──────────────────────────────────────────────────
    if (international) {
      if (String(cur).toUpperCase() !== T.intlCurrency) stop("Customers outside India are billed only in US dollars: set the currency to USD.");
      else out.info.push(`International quote: India rate plus ${T.intlUpliftPct}%, billed in US dollars. Check the exchange rate in Quotation Rules (${num(ctx.fx).toFixed(2)} rupees per dollar).`);
      out.info.push("Outside India: GST and the India customs features are left off, and payment is by wire transfer with no deductions.");
    }

    // ── Dates ──────────────────────────────────────────────────────────
    if (num(ctx.goLiveDays) > 0 && num(ctx.goLiveDays) < T.trainingNoticeDays) {
      warn(`Go-live in ${num(ctx.goLiveDays)} working days is sooner than the four weeks' notice for on-site training in the terms: agree training dates with delivery before sending.`);
    }
    if (ctx.quoteDate && ctx.today) {
      const validTo = num(ctx.validDays) > 0 ? addDays(ctx.quoteDate, num(ctx.validDays)) : "";
      if (validTo && validTo < ctx.today) stop(`This quote expired on ${shortDate(validTo)}: make a revision, or extend the validity.`);
      else if (ctx.quoteDate > ctx.today) warn("The quotation date is in the future: check it.");
    }

    // ── Add-on services: the standard quotation lists the pay-per-use rates ──
    const offered = orbisOfferedAddOns(planCode, { hosting: ctx.hosting, international });
    const missing = offered.filter((code) => rowOf(code) && !lineOf(code));
    if (missing.length === offered.length && missing.length) {
      out.suggestions.push({ text: "No add-on services are on this quote. The standard quotation lists their pay-per-use rates.", fix: { label: `Add the ${missing.length} add-ons`, ops: missing.map((code) => ({ op: "add", code, qty: 0 })) } });
    }

    // ── Wording ────────────────────────────────────────────────────────
    out.info.push(plan.family === "Orbis EDI"
      ? "EDI plan: India only."
      : orbisPlanContent(planCode).featureNote
        ? "Items marked by March 2027 or Roadmap (CRM, Transport) are not live yet: never promise them as live."
        : "Every feature of this plan is live.");
  }
  const banned = ORBIS_BANNED_WORDS.filter((w) => new RegExp(`\\b${w}\\b`, "i").test(String(ctx.text || "")));
  if (banned.length) warn(`Never write ${ORBIS_BANNED_WORDS.slice(0, -1).join(", ")} or ${ORBIS_BANNED_WORDS.slice(-1)} on a quote (found: ${banned.join(", ")}). Document reading is Reader Saathi, charged per page.`);
  return out;
}

/**
 * Apply a fix from orbisChecks to the builder's lines. lines: [{ productCode, qty, months, discountPct }].
 * Returns the new lines (the "frequency" op is the builder's own to apply).
 */
export function applyOrbisFix(lines = [], ops = [], blank = { months: 12, discountPct: 0 }) {
  let next = [...lines];
  for (const o of ops || []) {
    if (o.op === "remove") next = next.filter((l) => l.productCode !== o.code);
    else if (o.op === "qty") next = next.map((l) => (l.productCode === o.code ? { ...l, qty: o.qty } : l));
    else if (o.op === "add" && !next.some((l) => l.productCode === o.code)) next = [...next.filter((l) => l.productCode), { ...blank, productCode: o.code, qty: o.qty }];
  }
  return next;
}
