// ═══════════════════════════════════════════════════════════════════
// pricingEngine — pure quotation pricing module (no UI / state coupling)
// ═══════════════════════════════════════════════════════════════════
// Ports the validated Excel model (Hans_Quotation_Module_3.xlsx, sheets
// Quotation / Product_Catalogue / Pricing_Bands / iCAFFE_RateCard /
// Config). Every export is a pure function so the §11 acceptance vectors
// run headless (see scripts/test-pricing-engine.mjs).
//
// CONVENTIONS
//   • All money is in INR base units (₹), full precision. Round only for
//     display (totals: 0 dp; unit prices: 2 dp) — never inside the engine.
//   • Discounts are PERCENT numbers (e.g. 10 = 10%), per the brief's test
//     vectors. (The workbook stored fractions; we convert at the edge.)
//   • Currency: resolved unit prices are divided by Config.fx (default 1)
//     so multi-currency can be layered on later without reworking formulas.
//
// FORMULA BASIS (resolved per user decision — "workbook wins"):
//   • TCV = Grand Total incl GST                (workbook L44 = L43)
//   • Prepayment discount applies to (subtotal − overall discount), i.e.
//     one-time + recurring                       (workbook L36)
//   • An overall-discount line feeds the taxable base (workbook L34/L37)
//   • One-time lines force effectiveMonths = 1   (brief §5; safer than the
//     workbook's reliance on the user typing Months = 1)
// ═══════════════════════════════════════════════════════════════════

import { usagePrice, escalationMonths, differentialCharge, differentialShare } from "./slabs.js";
import { billingClassOf, commercialModelOf } from "./commercial.js";
import {
  QUOTE_CONFIG, ONE_TIME_MODELS, FLOOR_MODELS,
  PRICING_BANDS, ICAFFE_BAND_FROM, ICAFFE_EDITIONS,
} from "../../data/quotationMasters.js";

// ── Small helpers ────────────────────────────────────────────────────
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

/** True when a pricing model is billed one-time (else recurring). */
export function isOneTimeModel(pricingModel) {
  return ONE_TIME_MODELS.includes(pricingModel);
}
/** "One-time" | "Recurring" bucket for a line (mirrors Quotation!F15). */
export function bucketOf(pricingModel) {
  return isOneTimeModel(pricingModel) ? "One-time" : "Recurring";
}
/** Whether a model honours a per-month minimum floor (greater-of). */
export function hasFloor(pricingModel) {
  return FLOOR_MODELS.includes(pricingModel);
}

/**
 * iCAFFE band index for a user count: the highest band whose threshold
 * ≤ qty (Excel MATCH(qty, ic_bandfrom, 1)). qty below the first threshold
 * maps to band 0 ("5 (Min)").
 */
export function icaffeBandIndex(qty, bandFrom = ICAFFE_BAND_FROM) {
  const q = num(qty);
  let idx = 0;
  for (let i = 0; i < bandFrom.length; i++) {
    if (q >= bandFrom[i]) idx = i; else break;
  }
  return idx;
}

/**
 * Tier/column index for a generic rate card, given that card's own `from`
 * thresholds (Phase 2e+: per-card custom columns). Unlike icaffeBandIndex
 * this does NOT assume the thresholds are sorted ascending — it picks the
 * column with the greatest `from` ≤ qty, and falls back to the lowest-`from`
 * column when qty is below every threshold. This lets admins reorder /
 * rename tiers freely without breaking pricing.
 */
export function cardBandIndex(qty, fromArr = []) {
  const q = num(qty);
  if (!Array.isArray(fromArr) || fromArr.length === 0) return 0;
  let idx = -1, best = -Infinity;
  for (let i = 0; i < fromArr.length; i++) {
    const f = num(fromArr[i]);
    if (f <= q && f > best) { best = f; idx = i; }
  }
  if (idx === -1) { // qty below all thresholds → the lowest tier
    let min = Infinity;
    for (let i = 0; i < fromArr.length; i++) { const f = num(fromArr[i]); if (f < min) { min = f; idx = i; } }
  }
  return idx < 0 ? 0 : idx;
}

/**
 * Generic effective-dated picker (roadmap Phase 2a). From a `rateSchedule`
 * array of { effectiveFrom, [valueKey] } (ISO YYYY-MM-DD), return the value
 * of the latest entry whose effectiveFrom ≤ asOf, or `undefined` if none
 * applies / no schedule / no asOf. Additive — callers fall back to the base.
 */
function pickEffective(schedule, asOf, valueKey) {
  if (!Array.isArray(schedule) || !schedule.length || !asOf) return undefined;
  const eligible = schedule
    .filter((s) => s && s.effectiveFrom && s[valueKey] != null && String(s.effectiveFrom) <= String(asOf))
    .sort((a, b) => (String(a.effectiveFrom) < String(b.effectiveFrom) ? -1 : 1));
  return eligible.length ? eligible[eligible.length - 1][valueKey] : undefined;
}

/**
 * Effective Flat list price for a product as of a date, for a segment.
 * A per-segment override (product.segmentPrices[segment]) wins when present
 * (Phase 2b); otherwise the date-effective base price (Phase 2a). Both
 * additive — no segment map / schedule → the base listPrice.
 */
export function effectiveListPrice(product, asOf, segment) {
  const segMap = product && product.segmentPrices;
  if (segment && segMap && segMap[segment] != null) return num(segMap[segment]);
  const base = product && product.listPrice != null ? num(product.listPrice) : null;
  const v = pickEffective(product?.rateSchedule, asOf, "listPrice");
  return v != null ? num(v) : base;
}

/** Effective per-user/month rate for a pricing band as of a date. */
export function effectiveBandRate(band, asOf) {
  const base = band && band.ratePerUserMonth != null ? num(band.ratePerUserMonth) : null;
  const v = pickEffective(band?.rateSchedule, asOf, "ratePerUserMonth");
  return v != null ? num(v) : base;
}

/** Effective iCAFFE rates row (array, one per band) for an edition as of a date. */
export function effectiveEditionRates(edition, asOf) {
  const base = Array.isArray(edition?.rates) ? edition.rates : [];
  const v = pickEffective(edition?.rateSchedule, asOf, "rates");
  return Array.isArray(v) ? v : base;
}

/**
 * Resolve a per-unit price for a catalogue product at a given quantity.
 * Returns { unitPrice, missingRate }. `missingRate` is true when a priced
 * model resolves to a blank/0 rate, so the UI can flag "enter rate in
 * master" rather than silently producing 0 (brief §9).
 *
 * @param {object} product  catalogue row (rateSource, listPrice, name…)
 * @param {object} opts     { qty, bands, editions, bandFrom, fx, config,
 *                            asOf, segment, currency }
 *   asOf selects the date-effective rate; segment a segment price list;
 *   currency picks an explicit native price (product.currencyPrices) when
 *   set, bypassing FX conversion. Outside India (a quote currency other
 *   than INR) a row with intlUpliftPct adds that % to the India rate before
 *   conversion and rounds to intlDecimals places (OrbisOne: India rate + 50%
 *   on the per-user subscription, whole currency units).
 */
export function resolveUnitPrice(product, opts = {}) {
  if (!product) return { unitPrice: 0, missingRate: true };
  const qty = num(opts.qty);
  const config = opts.config || QUOTE_CONFIG;
  const fx = num(opts.fx ?? config.fx) || 1;
  const bands = opts.bands || PRICING_BANDS;
  const editions = opts.editions || ICAFFE_EDITIONS;
  const bandFrom = opts.bandFrom || ICAFFE_BAND_FROM;

  // Phase 2e: generic rate-card matrix (mirrors iCAFFE). A product attached
  // to a rate card carries matrixId + matrixRow; its rate is the card's row
  // for the qty's user band, per country (→ Default), then /fx.
  if (product.matrixId) {
    const card = (opts.rateCards || []).find((c) => c.id === product.matrixId);
    // Each card may define its own columns/tiers (card.bands = [{label, from}]).
    // Fall back to the shared iCAFFE thresholds for legacy cards without them.
    const fromArr = card && Array.isArray(card.bands) && card.bands.length
      ? card.bands.map((b) => num(b.from))
      : bandFrom;
    const idx = cardBandIndex(qty, fromArr);
    const ctryObj = card && opts.country ? card.rates?.[opts.country] : null;
    const defObj = card && (card.rates?.Default || card.rates?.default);
    // Country row → its Default row (per-row fallback) → missing.
    const row = (ctryObj && ctryObj[product.matrixRow]) || (defObj && defObj[product.matrixRow]);
    const v = Array.isArray(row) && row[idx] != null ? num(row[idx]) : null;
    if (v == null) return { unitPrice: 0, missingRate: true };
    return { unitPrice: v / fx, missingRate: false };
  }

  // Phase 2c: an explicit native price for the quote currency (Flat only)
  // is used as-is, bypassing FX. INR (base) typically has no entry → FX path.
  if (product.rateSource === "Flat" && opts.currency && product.currencyPrices && product.currencyPrices[opts.currency] != null) {
    return { unitPrice: num(product.currencyPrices[opts.currency]), missingRate: false };
  }

  let raw = null; // pre-FX resolved rate
  switch (product.rateSource) {
    case "Band": {
      const bandIdx = bands.findIndex((b) => qty >= num(b.fromUsers) && qty <= num(b.toUsers));
      const band = bands[bandIdx];
      // Per-product, per-country band rates win (Phase 2d): product.bandRates
      // is { Default: [r…], <Country>: [r…] } aligned to the band order.
      // Fall back to the shared (date-effective) global band rate.
      let r = null;
      const pr = product.bandRates;
      if (pr && bandIdx >= 0) {
        const row = pr[opts.country] || pr.Default || pr.default;
        if (Array.isArray(row) && row[bandIdx] != null) r = num(row[bandIdx]);
      }
      if (r == null) r = band ? effectiveBandRate(band, opts.asOf) : null;
      raw = r != null ? num(r) : null;
      break;
    }
    case "Slab": {
      // Volume or graduated slab, on the month's (or the pool's / year's) volume — lib/quotation/slabs.js.
      const up = usagePrice({ ...product, packQty: 0 }, qty, { poolQty: opts.poolQty });
      raw = up.missing ? null : up.unitPrice;
      break;
    }
    case "iCAFFE": {
      const ed = editions.find((e) => e.name === product.name);
      if (ed) {
        const val = effectiveEditionRates(ed, opts.asOf)[icaffeBandIndex(qty, bandFrom)];
        raw = val != null ? num(val) : null;
      }
      break;
    }
    case "Flat":
    default:
      // Segment override → date-effective → base list price.
      raw = effectiveListPrice(product, opts.asOf, opts.segment);
      break;
  }

  // An explicitly-zero rate (e.g. WiseHandling Inclusive / "at actuals"
  // modules) is a deliberate 0, not a missing rate.
  const explicitZero = product.rateSource !== "iCAFFE" && product.rateSource !== "Band" && product.rateSource !== "Slab" && raw === 0;
  // Prepaid pack: packQty units a month for packPrice, beyond that the rate.
  // Returned as the average unit price; the pack price is also the monthly
  // floor (line.monthlyMinimum), so a quantity below the pack bills the pack.
  const packQty = num(product.packQty);
  if (packQty > 0 && raw != null && qty > 0) {
    raw = (num(product.packPrice) + Math.max(0, qty - packQty) * num(raw)) / qty;
  }
  if (raw == null && !explicitZero) {
    return { unitPrice: 0, missingRate: true };
  }
  // International rule of a price row: India rate + uplift, converted, rounded.
  if (opts.currency && opts.currency !== "INR" && product.intlUpliftPct != null && product.intlUpliftPct !== "") {
    const f = 10 ** Math.max(0, Math.min(4, Math.round(num(product.intlDecimals))));
    return { unitPrice: Math.round((num(raw) * (1 + num(product.intlUpliftPct) / 100) / fx) * f + 1e-9) / f, missingRate: false };
  }
  return { unitPrice: num(raw) / fx, missingRate: false };
}

/**
 * A rupee amount of a price row (e.g. its minimum charge) in the quote's
 * currency, by the row's own international rule: uplift, conversion, rounding.
 */
export function rowAmountInCurrency(product, amount, { currency, fx } = {}) {
  const a = num(amount);
  if (!currency || currency === "INR" || !(num(fx) > 0)) return a;
  if (product && product.intlUpliftPct != null && product.intlUpliftPct !== "") {
    const f = 10 ** Math.max(0, Math.min(4, Math.round(num(product.intlDecimals))));
    return Math.round((a * (1 + num(product.intlUpliftPct) / 100) / num(fx)) * f + 1e-9) / f;
  }
  return a / num(fx);
}

/**
 * What a price row adds to a quote line for computeLine: its rounding rule, its
 * minimum charge in the quote's currency and, when a total is agreed for this
 * quote (customTotal, e.g. OrbisOne installation and training), that total with
 * the discount it works out to against the list charge (0 when at or above list).
 * unitPrice: the row's resolved unit price in the quote's currency.
 */
export function rowLineRules(product = {}, { qty, unitPrice, discountPct = 0, currency, fx, customTotal = null } = {}) {
  const minAmount = product.minAmount != null && product.minAmount !== "" ? rowAmountInCurrency(product, product.minAmount, { currency, fx }) : undefined;
  const out = { roundDecimals: product.roundDecimals, minAmount, discountPct };
  if (customTotal == null || customTotal === "") return out;
  const listTotal = Math.max(Math.max(num(qty), num(product.minQty)) * num(unitPrice), num(minAmount));
  return { ...out, fixedTotal: num(customTotal), listTotal, discountPct: listTotal > 0 ? Math.max(0, Math.round((1 - num(customTotal) / listTotal) * 10000) / 100) : 0 };
}

/** Is the customer outside India? A quote in a foreign currency, or a billing country that is not India. */
export function isInternationalQuote({ currency, country } = {}) {
  if (currency && String(currency).toUpperCase() !== "INR") return true;
  const c = String(country || "").trim().toLowerCase();
  return !!c && !["india", "in", "ind", "bharat"].includes(c);
}

/**
 * Compute a single line's totals.
 *
 * @param {object} line  {
 *   pricingModel, unitPriceResolved, qty, months, discountPct, minMonthFloor, minQty
 * }
 * @returns { isOneTime, effectiveMonths, billedQty, minQtyApplied, grossPerPeriod, lineTotal,
 *            lineOneTime, lineRecurring }
 */
export function computeLine(line) {
  const pricingModel = line.pricingModel;
  const oneTime = isOneTimeModel(pricingModel);
  const months = num(line.months);
  const effectiveMonths = oneTime ? 1 : months;
  // Floor: per-flight/platform models' minimum, and any row's monthly
  // minimum or prepaid pack (line.monthlyMinimum, usage pricing).
  const floor = Math.max(hasFloor(pricingModel) ? num(line.minMonthFloor) : 0, oneTime ? 0 : num(line.monthlyMinimum));
  const qty = num(line.qty);
  // Minimum commitment (e.g. Orbis One plans: 5 / 10 / 20 users). Billed on
  // max(qty, minQty) — a quote can never price below the committed minimum.
  // No-op for products without minQty.
  const minQty = num(line.minQty);
  const billedQty = Math.max(qty, minQty);
  const unitPrice = num(line.unitPriceResolved);
  const discountPct = num(line.discountPct);

  // Hybrid (minimumMode "differential"): the fixed fee is the anchor, and the
  // share of the difference to the variable charge is added or deducted.
  const differential = line.minimumMode === "differential" && floor > 0;
  // A one-time charge can carry a minimum amount (line.minAmount, in the quote's
  // currency): OrbisOne installation is per user, with a minimum charge.
  const grossPerPeriod = differential
    ? differentialCharge(floor, billedQty * unitPrice, differentialShare(line)).amount
    : Math.max(billedQty * unitPrice, floor, oneTime ? num(line.minAmount) : 0);
  // Yearly escalation (usage pricing): year 2 at +x%, year 3 at +x% again…
  const billedMonths = !oneTime && num(line.escalationPct) > 0 ? escalationMonths(effectiveMonths, line.escalationPct) : effectiveMonths;
  const billingClass = billingClassOf(line);
  // Rounding rule of a price row (line.roundDecimals; OrbisOne: whole currency
  // units): a recurring line rounds its discounted unit rate, a one-time line
  // its total. Without it nothing is rounded (the engine's default).
  const places = line.roundDecimals == null || line.roundDecimals === "" ? null : 10 ** Math.max(0, Math.min(4, Math.round(num(line.roundDecimals))));
  const rounded = (v) => (places == null ? v : Math.round(v * places + 1e-9) / places);
  const fullTotal = oneTime && line.fixedTotal != null && line.fixedTotal !== ""
    ? num(line.fixedTotal)                                         // a total agreed for this quote, replacing list and discount
    : places != null && oneTime ? rounded(grossPerPeriod * (1 - discountPct / 100))
    : places != null && !differential && floor === 0 && billingClass !== "transaction"
      ? billedQty * rounded(unitPrice * (1 - discountPct / 100)) * billedMonths
      : grossPerPeriod * billedMonths * (1 - discountPct / 100);

  // Variable (transaction) lines are billed on ACTUAL consumption: the quote
  // agrees a rate, not volume × rate. Only a contractual minimum is committed.
  // The expected volume gives an internal estimate (lineEstimate), which is
  // never part of the quote total, the contract value or the bill.
  // Billed to the trade (WiseCCS TRS): the customer pays nothing; the trade's
  // charges (an internal estimate) are shared with the customer by statement.
  if (billingClass === "transaction" && line.billTo === "trade") {
    return {
      isOneTime: false, billingClass, isVariable: true, tradeBilled: true,
      effectiveMonths, billedQty, minQtyApplied: billedQty > qty,
      grossPerPeriod, committedPerPeriod: 0,
      lineEstimate: fullTotal,
      lineTotal: 0, lineOneTime: 0, lineRecurring: 0,
    };
  }
  if (billingClass === "transaction") {
    const committed = floor * billedMonths;
    return {
      isOneTime: false, billingClass, isVariable: true,
      effectiveMonths, billedQty, minQtyApplied: billedQty > qty,
      grossPerPeriod, committedPerPeriod: floor,
      lineEstimate: fullTotal,
      lineTotal: committed, lineOneTime: 0, lineRecurring: committed,
    };
  }

  return {
    isOneTime: oneTime, billingClass, isVariable: false,
    effectiveMonths,
    billedQty,
    minQtyApplied: billedQty > qty,
    grossPerPeriod, committedPerPeriod: oneTime ? 0 : grossPerPeriod,
    lineEstimate: 0,
    lineTotal: fullTotal,
    lineOneTime: oneTime ? fullTotal : 0,
    lineRecurring: oneTime ? 0 : fullTotal,
  };
}

/**
 * GST split on a taxable base. Intra-state (CGST+SGST) when the customer
 * state matches Config.homeState, else inter-state (IGST).
 */
export function computeGst(taxableBase, customerState, config = QUOTE_CONFIG) {
  const base = num(taxableBase);
  const rate = num(config.gstRatePct);
  const intra = (customerState || "") === config.homeState;
  const cgst = intra ? (base * (rate / 2)) / 100 : 0;
  const sgst = intra ? (base * (rate / 2)) / 100 : 0;
  const igst = intra ? 0 : (base * rate) / 100;
  return { cgst, sgst, igst, gstTotal: cgst + sgst + igst, intraState: intra };
}

/**
 * Full quote rollup from priced lines.
 *
 * @param {Array}  lines   each with { pricingModel, unitPriceResolved,
 *                          qty, months, discountPct, minMonthFloor }
 * @param {object} header  { customerState, overallDiscountPct,
 *                           prepaymentApplicable, prepaymentDiscountPct,
 *                           international }  (international: no GST)
 * @param {object} config  defaults to QUOTE_CONFIG
 */
export function computeQuote(lines = [], header = {}, config = QUOTE_CONFIG) {
  const computed = lines.map((l) => ({ ...l, ...computeLine(l) }));

  const oneTimeSubtotal = computed.reduce((s, l) => s + l.lineOneTime, 0);
  const recurringSubtotal = computed.reduce((s, l) => s + l.lineRecurring, 0);
  const subtotal = oneTimeSubtotal + recurringSubtotal;            // L33

  const overallDiscountPct = num(header.overallDiscountPct);
  const overallDiscount = subtotal * (overallDiscountPct / 100);   // L34

  const prepaymentDiscountPct = header.prepaymentApplicable
    ? num(header.prepaymentDiscountPct ?? config.prepaymentDiscountPctDefault)
    : 0;
  // Workbook L36: prepay % of (subtotal − overall discount). With
  // header.prepaymentOn "recurring" (OrbisOne: the annual-payment discount)
  // it comes off the subscription only, never the one-time charges.
  const prepaymentBase = header.prepaymentOn === "recurring" ? recurringSubtotal * (1 - overallDiscountPct / 100) : subtotal - overallDiscount;
  const prepaymentDisc = prepaymentBase * (prepaymentDiscountPct / 100);

  const taxableBase = subtotal - overallDiscount - prepaymentDisc; // L37
  // A customer outside India is not charged GST (export of services).
  const { cgst, sgst, igst, gstTotal, intraState } = header.international
    ? { cgst: 0, sgst: 0, igst: 0, gstTotal: 0, intraState: false }
    : computeGst(taxableBase, header.customerState, config);
  const grandTotal = taxableBase + gstTotal;                       // L43 (upfront; excludes ALR)

  // Licence + ALR (annual support uplift), shown separately, NOT in grandTotal.
  const licenceBase = computed
    .filter((l) => l.pricingModel === "One-time Licence")
    .reduce((s, l) => s + l.lineTotal, 0);
  const alrAnnual = licenceBase * (num(config.alrPctOfLicence) / 100);

  // TCV — workbook basis: Grand Total incl GST (L44 = L43). Committed only.
  const tcv = grandTotal;

  // Variable (consumption) lines: an internal estimate from the expected
  // volume, after the overall discount, before GST. Not in any total above.
  const variableLines = computed.filter((l) => l.isVariable && !l.tradeBilled);
  // Billed to the trade: what Hans collects from the trade a month (estimate, gross, before the revenue share).
  const tradeLines = computed.filter((l) => l.tradeBilled);
  const tradeGrossMonthly = tradeLines.reduce((s, l) => s + num(l.grossPerPeriod) * (1 - num(l.discountPct) / 100), 0);
  const variableEstimate = variableLines.reduce((s, l) => s + l.lineEstimate, 0) * (1 - overallDiscountPct / 100);
  // Per month, from the expected volume. A variable line may have no term
  // (billed monthly until cancelled), so this does not divide by months.
  const variableEstimateMonthly = variableLines.reduce((s, l) => s + num(l.grossPerPeriod) * (1 - num(l.discountPct) / 100), 0) * (1 - overallDiscountPct / 100);
  const commercialModel = commercialModelOf(computed.map((l) => l.billingClass));

  return {
    lines: computed,
    oneTimeSubtotal, recurringSubtotal, subtotal,
    overallDiscountPct, overallDiscount,
    prepaymentDiscountPct, prepaymentDisc,
    taxableBase,
    cgst, sgst, igst, gstTotal, intraState,
    grandTotal,
    licenceBase, alrAnnual,
    tcv,
    committedTotal: taxableBase,
    variableEstimate, variableEstimateMonthly, variableLineCount: variableLines.length,
    tradeLineCount: tradeLines.length, tradeGrossMonthly,
    commercialModel,
  };
}

// ── Guardrails (brief §9) ────────────────────────────────────────────

/**
 * Discount-policy check. Returns { breached, reasons[] } when any line
 * discount or the overall discount exceeds Config.maxUserDiscountPct.
 */
export function evaluateDiscountGuardrail(lines = [], header = {}, config = QUOTE_CONFIG) {
  const cap = num(config.maxUserDiscountPct);
  // A product can set a stricter cap (maxDiscountPct) than the company
  // policy — Orbis One plans carry 0: any price below list needs approval.
  const capOf = (l) => (l.maxDiscountPct == null || l.maxDiscountPct === "") ? cap : Math.min(cap, num(l.maxDiscountPct));
  const reasons = [];
  // Ordinary lines: one message for the largest breach (unchanged wording).
  const maxLine = lines.filter(l => capOf(l) === cap).reduce((m, l) => Math.max(m, num(l.discountPct)), 0);
  if (maxLine > cap) reasons.push(`Line discount ${+maxLine.toFixed(2)}% exceeds policy ${cap}%`);
  // Lines with a stricter product cap: named, so the approver sees which.
  for (const l of lines) {
    const d = +num(l.discountPct).toFixed(2), c = capOf(l);
    if (c < cap && d > c) reasons.push(c === 0
      ? `${l.name || l.productCode || "Line"}: priced ${d}% below list — any discount needs management approval`
      : `${l.name || l.productCode || "Line"}: discount ${d}% exceeds this product's cap ${c}%`);
  }
  // An overall discount applies to every line, so the strictest cap wins.
  const overall = num(header.overallDiscountPct);
  const strictest = lines.reduce((m, l) => Math.min(m, capOf(l)), cap);
  if (overall > strictest) reasons.push(`Overall discount ${overall}% exceeds policy ${strictest}%`);
  return { breached: reasons.length > 0, reasons };
}

/**
 * Gross margin % for a line, after its line discount, given a per-unit cost.
 * Returns null when no cost is set (can't assess) or the price is non-positive.
 */
export function lineMargin(unitPrice, costPerUnit, discountPct = 0) {
  const up = num(unitPrice) * (1 - num(discountPct) / 100);
  const c = num(costPerUnit);
  if (!(up > 0) || !(c > 0)) return null;
  return ((up - c) / up) * 100;
}

/**
 * Margin-floor guardrail (roadmap Phase 3a). Flags any line whose post-
 * discount gross margin falls below Config.minMarginPct. Off (never
 * breaches) when minMarginPct is 0/unset or a line has no cost — so it's
 * additive and changes nothing until costs + a floor are configured.
 *
 * @param {Array} lines  each may carry { productCode, unitPriceResolved,
 *                        costPerUnit, discountPct }
 */
export function evaluateMarginGuardrail(lines = [], config = QUOTE_CONFIG) {
  const min = num(config.minMarginPct);
  if (!(min > 0)) return { breached: false, min: 0, reasons: [], lines: [] };
  const flagged = [];
  for (const l of lines) {
    const m = lineMargin(l.unitPriceResolved, l.costPerUnit, l.discountPct);
    if (m != null && m < min) flagged.push({ code: l.productCode, margin: +m.toFixed(1) });
  }
  return {
    breached: flagged.length > 0,
    min,
    lines: flagged,
    reasons: flagged.map((f) => `${f.code || "line"} margin ${f.margin}% < floor ${min}%`),
  };
}

/**
 * CC03 unit price must be strictly greater than CC04 (brief §9). Returns
 * { ok, error } — hard-block in admin save, warn on a quote using both.
 */
export function validateCcsRule(catalogue = []) {
  const cc03 = catalogue.find((p) => p.code === "CC03");
  const cc04 = catalogue.find((p) => p.code === "CC04");
  if (!cc03 || !cc04) return { ok: true };
  const p3 = cc03.listPrice, p4 = cc04.listPrice;
  if (p3 == null || p4 == null) return { ok: true }; // not yet priced
  if (num(p3) <= num(p4)) {
    return { ok: false, error: `CC03 (₹${num(p3)}) must be priced higher than CC04 (₹${num(p4)}).` };
  }
  return { ok: true };
}

/**
 * WiseHandling needs ≥ 3 chargeable functional modules (brief §9).
 * `lines` should carry productCode. MIS/Mobile (inclusive, rate 0) and
 * the one-time setup/training/integration lines don't count as functional.
 */
const WH_NON_FUNCTIONAL = new Set(["WH06", "WH07", "WH09", "WH10", "WH11", "WH12"]);
export function validateWiseHandlingModules(lines = []) {
  const whFunctional = lines.filter(
    (l) => typeof l.productCode === "string" && l.productCode.startsWith("WH") && !WH_NON_FUNCTIONAL.has(l.productCode)
  );
  if (whFunctional.length === 0) return { ok: true, count: 0 };
  return {
    ok: whFunctional.length >= 3,
    count: whFunctional.length,
    warning: whFunctional.length < 3
      ? `WiseHandling requires at least 3 functional modules (${whFunctional.length} selected).`
      : undefined,
  };
}

// ── Quote numbering (brief §10) ──────────────────────────────────────

/** Indian fiscal year (Apr–Mar) suffix "YY-YY" for a date. */
export function fiscalYearSuffix(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getFullYear();
  const startYear = d.getMonth() >= 3 ? y : y - 1; // Apr (month 3) starts FY
  const yy = (n) => String(n % 100).padStart(2, "0");
  return `${yy(startYear)}-${yy(startYear + 1)}`;
}

/** Format a quote number: SQ/M + zero-padded seq + /YY-YY. */
export function formatQuoteNumber(seq, date = new Date(), config = QUOTE_CONFIG) {
  const padded = String(num(seq)).padStart(config.quoteNumberSeqWidth, "0");
  return `${config.quoteNumberPrefix}${padded}/${fiscalYearSuffix(date)}`;
}
