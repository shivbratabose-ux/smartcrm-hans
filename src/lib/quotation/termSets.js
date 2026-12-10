// Terms sets: which EULA and which Terms & Conditions go on a quotation, per
// product (Masters → Quotation Rules → Terms & EULA).
//
// A set = { id, name, productIds[], isDefault, eulaTitle, eulaMode: "link" |
// "text", eulaUrl, eulaBody, governing, tc, updatedAt }.
//   • The quotation never prints the EULA in full: it links to it. In "link"
//     mode the link is eulaUrl; in "text" mode the EULA is written in the CRM
//     and published at <CRM>/#/terms/<id> (served by the quote-terms function).
//   • `tc` is the Terms and conditions section, one condition per line.
//   • `governing` is the first condition ("Governing terms. …" + the link).
//   • {{product}} {{company}} {{customer}} {{validUntil}} fill from the quote.
//   • byBilling: an optional link per billing structure (decision 21 Nov
//     2026: the company supplies the documents, the CRM only links them), e.g.
//     { licence: "https://…/licence-terms.pdf" }. A quote links to the one for
//     its billing structure, else to the set's EULA link.
// Saved in masters.quotation.termSets (array); the two built-in sets below
// apply until edited, and can be reset.
import { STANDARD_SECTIONS } from "../../data/quoteContent.js";

export const SMART_CRM_SITE = "https://smartcrm-hans.vercel.app";
export const TERMS_PLACEHOLDERS = [
  ["product", "Product name (e.g. OrbisOne, iCAFFE)"],
  ["company", "Hans Infomatic Pvt. Ltd."],
  ["customer", "Customer name"],
  ["validUntil", "Valid-until date of the quote"],
];

/** The standard Terms and conditions, one per line, with placeholders. */
export const DEFAULT_TC = STANDARD_SECTIONS.terms({ product: "{{product}}", company: "{{company}}", validUntil: "{{validUntil}}" })
  .map(([k, v]) => `${k}. ${v}`).join("\n");

/** OrbisOne terms: the standard ones, with the ICEGATE files in the data hand-over (left off for a customer outside India). */
export const ORBIS_TC = DEFAULT_TC
  .replace("in database and PDF format, and then", "in database and PDF format, including ICEGATE files for shipping bills and bills of entry, and then")
  .replace("Continuity. If fees remain unpaid", "Continuity. If subscription fees remain unpaid");

/** WiseCargo terms, in line with the WiseCargo® MSA & EULA (9 Dec 2026). */
export const WISECARGO_TC = [
  "Intellectual property. {{product}}, including any customisation, remains the property of {{company}} You receive a non-exclusive, non-transferable right to use it at the sites and for the modules in this quotation.",
  "Cargo operations. Acceptance, screening, handling, release and delivery of cargo, dangerous goods acceptance and the NOTOC remain the decisions of your own trained staff. Please check every filing, manifest and message before relying on it.",
  "Tariffs and master data. Rates, tariffs, airline, airport, commodity and customs data are maintained with care, but please check them against official and contractual sources. You approve the tariffs loaded for your billing.",
  "Confidentiality. The contents of this quotation are confidential and may not be shared with third parties without written consent. A separate NDA will be signed.",
  "Your data. Your data stays yours. For the hosted service, please export it before the contract ends: it is kept for 90 days after the end, and then deleted securely.",
  "Continuity. If fees remain unpaid after reasonable notice and time to pay, the service may be suspended. Hans Infomatic is not liable for business loss arising from the suspension.",
  "Assumptions. You provide a stable internet connection, compatible devices, handheld devices and printers, and any licensed software needed, give access to master data and tariffs for migration, and own any third-party integration not quoted here. On-site training is confirmed at least four weeks in advance.",
  "Validity. This quotation is valid until {{validUntil}}. Disputes are settled by arbitration seated in New Delhi, as set out in the WiseCargo® MSA & EULA.",
].join("\n");

/** WiseCCS terms, in line with the WiseCCS® MSA & EULA (9 Dec 2026). The revenue
 *  share, statement and hybrid rule print under the price table, so they are not repeated here. */
export const WISECCS_TC = [
  "Intellectual property. {{product}}, including any customisation, remains the property of {{company}} You receive a non-exclusive, non-transferable right to use it at the terminal and for the term in this quotation.",
  "Community data. Each stakeholder's data stays its own: every community user sees only its own data and what others share with it, and you see what you need to run the terminal, with community-wide reports that do not disclose any user's commercial data.",
  "Cargo and customs decisions. Acceptance, clearance, release and delivery of cargo, and the data each stakeholder submits, remain that stakeholder's responsibility.",
  "Confidentiality. The contents of this quotation are confidential and may not be shared with third parties without written consent. A separate NDA will be signed.",
  "Your data. Your data stays yours. For the hosted service, please export it before the contract ends: it is kept for 90 days after the end, and then deleted securely.",
  "Continuity. If fees remain unpaid after reasonable notice and time to pay, the service may be suspended. Hans Infomatic is not liable for business loss arising from the suspension.",
  "Assumptions. You provide connectivity and devices for your own users, help us onboard the stakeholders at the terminal, give access to your terminal systems for the interfaces quoted, and own any third-party integration not quoted here.",
  "Validity. This quotation is valid until {{validUntil}}. Disputes are settled by arbitration seated in New Delhi, as set out in the WiseCCS® MSA & EULA.",
].join("\n");

/** WiseHandling terms, in line with the WiseHandling® MSA & EULA (9 Dec 2026). Billing,
 *  AMC and per-flight terms print in the price table and payment terms, so they are not repeated here. */
export const WISEHANDLING_TC = [
  "Intellectual property. {{product}}, including any customisation, remains the property of {{company}} A subscription gives you a non-exclusive, non-transferable right to use it for its term; a perpetual licence, once paid, lets you use it for your own operations, with support and updates while AMC is paid.",
  "Operations and safety. WiseHandling® is an aid to running your operations: you keep operational control and remain responsible for safety, regulatory compliance and your contracts with airlines and airports.",
  "Staff data. You decide what staff data you record (attendance, training, breath-analyser tests, location on duty), give your staff the notices and obtain the consents the law requires; we process it for you as your processor.",
  "Confidentiality. The contents of this quotation are confidential and may not be shared with third parties without written consent. A separate NDA will be signed.",
  "Your data. Your data stays yours. For the hosted service, please export it before the contract ends: it is kept for 90 days after the end, and then deleted securely.",
  "Continuity. If fees remain unpaid after reasonable notice and time to pay, the service may be suspended. Hans Infomatic is not liable for business loss arising from the suspension.",
  "Assumptions. You provide devices and connectivity for your staff and GSE, your masters and access to the systems to be connected, and own any third-party integration not quoted here.",
  "Validity. This quotation is valid until {{validUntil}}. Disputes are settled by arbitration seated in New Delhi, as set out in the WiseHandling® MSA & EULA.",
].join("\n");

/** Terms for the AMS filing services, in line with the AMS® MSA & EULA (9 Dec 2026). */
export const AMS_TC = [
  "Billing. Usage charges are invoiced by the 5th day of each month, on the number of jobs created in the previous month, whether or not submitted at ICEGATE.",
  "Rate revision. Rates may be revised on 60 days' written notice, from the start of the next billing month, as per the AMS® MSA.",
  "Taxes. GST and government levies are charged extra; any statutory change, new duty or tax is billed additionally. Other than TDS, no other deductions are allowed.",
  "Customs charges. Customs receipted charges, bank challans, penalties and levies are on the customer's account.",
  "Payment. Invoices are payable in full by the 15th day of the month in which they are raised. Penalties, amendment charges and other disbursements paid for the customer are reimbursed at cost within 7 days of the debit note; amounts unpaid after that carry interest at 18% a year.",
  "DSC. The customer provides the DSC of its authorised person registered at ICEGATE; it is used only for the customer's filings.",
  "ICEGATE. Filing, acknowledgement and approval of IGM, EGM, amendments, CTM and TP are subject to ICEGATE.",
  "Liability. {{company}} is not liable for indirect, incidental or consequential loss, including business loss. Its liability, if any, is limited to the usage charges paid for the transactions giving rise to the claim, as per the AMS® MSA.",
  "Data retention. The records of each filing are kept for five years, as per the AMS® MSA.",
  "Validity. This quotation is valid until {{validUntil}}; after that the rates may be renegotiated. Once accepted, the rates are firm for the contract period under normal business conditions, subject to rate revision under the AMS® MSA.",
].join("\n");

/** Terms for E-Annex Ultra, in line with the E-Annex Ultra MSA & EULA (10 Dec 2026): desktop software
 *  licensed per location, AMC from contract year 2. */
export const EANNEX_TC = [
  "Licence. Each licence is for one location (branch), for the users quoted. It is non-exclusive and non-transferable; moving it to another machine or location is a reinstallation, charged as per the rate list.",
  "Intellectual property. {{product}}, including any customisation, remains the property of {{company}}",
  "AMC. From contract year 2 (year 1 is under warranty), the AMC is billed annually in advance for each location, with the yearly increase (GRI) shown in this quotation. Support and software updates, including those for ICEGATE changes, are provided while the AMC is paid.",
  "Your data. Your data is stored on your own machines and stays yours. Please keep regular backups; {{company}} is not liable for data lost from your machines.",
  "Your filings. You remain responsible for the filings you make, as customs broker, importer or exporter. You provide the DSC of your authorised person, registered at ICEGATE. Filing, acknowledgement and approval of shipping bills and bills of entry are subject to ICEGATE.",
  "Customs data. Customs codes, tariffs and rates in the software are maintained with care, but please cross-check them against official notifications. {{company}} is not liable for loss caused by errors in such data.",
  "Confidentiality. The contents of this quotation are confidential and may not be shared with third parties without written consent.",
  "Continuity. If the AMC is not renewed, the licence continues but support and updates stop, and the software may no longer meet ICEGATE's requirements. {{company}} is not liable for business loss arising from this.",
  "Validity. This quotation is valid until {{validUntil}}. Disputes are settled by arbitration seated in New Delhi, as set out in the E-Annex Ultra MSA & EULA.",
].join("\n");

export const BUILTIN_TERM_SETS = [
  {
    id: "orbis", name: "OrbisOne products", productIds: ["OrbisOne", "OrbisEDI"], isDefault: false,
    eulaTitle: "OrbisOne terms of use", eulaMode: "link", eulaUrl: "https://orbisone.in/terms.html", eulaBody: "",
    governing: "Use of {{product}} is governed by the OrbisOne terms of use and the subscription agreement and data processing addendum signed on order. The accepted quotation serves as the order.",
    tc: ORBIS_TC,
  },
  {
    id: "ams", name: "AMS filing services", productIds: ["AMSOcean", "AMSAir", "AMSIGM"], isDefault: false,
    eulaTitle: "AMS® Master Services Agreement & EULA", eulaMode: "link", eulaUrl: `${SMART_CRM_SITE}/legal/msa-eula-ams.html`, eulaBody: "",
    governing: "The {{product}} services are provided under the Hans Infomatic AMS® Master Services Agreement and EULA (MSA). The accepted quotation serves as the Order Form under it.",
    tc: AMS_TC,
  },
  {
    // E-Annex Ultra MSA & EULA (10 Dec 2026): a per-location licence for desktop customs filing software.
    id: "eannex", name: "E-Annex Ultra", productIds: ["EANNEX"], isDefault: false,
    eulaTitle: "E-Annex Ultra Master Services Agreement & EULA", eulaMode: "link", eulaUrl: `${SMART_CRM_SITE}/legal/msa-eula-eannex.html`, eulaBody: "",
    governing: "Use of {{product}} is governed by the Hans Infomatic E-Annex Ultra Master Services Agreement and End-User Licence Agreement (MSA & EULA). The accepted quotation serves as the Order Form under it.",
    tc: EANNEX_TC,
  },
  {
    // WiseCargo® MSA & EULA (9 Dec 2026): Hans's MSA, written for an air cargo system, hosted or self-hosted.
    id: "wisecargo", name: "WiseCargo", productIds: ["WiseCargo"], isDefault: false,
    eulaTitle: "WiseCargo® Master Services Agreement & EULA", eulaMode: "link", eulaUrl: `${SMART_CRM_SITE}/legal/msa-eula-wisecargo.html`, eulaBody: "",
    governing: "Use of {{product}} is governed by the Hans Infomatic WiseCargo® Master Services Agreement and End-User Licence Agreement (MSA & EULA). The accepted quotation serves as the Order Form under it.",
    tc: WISECARGO_TC,
  },
  {
    // WiseCCS® MSA & EULA (9 Dec 2026): the cargo community system, with its three models (TRS, hybrid, SaaS without infrastructure).
    id: "wiseccs", name: "WiseCCS", productIds: ["WiseCCS"], isDefault: false,
    eulaTitle: "WiseCCS® Master Services Agreement & EULA", eulaMode: "link", eulaUrl: `${SMART_CRM_SITE}/legal/msa-eula-wiseccs.html`, eulaBody: "",
    governing: "Use of {{product}} is governed by the Hans Infomatic WiseCCS® Master Services Agreement and End-User Licence Agreement (MSA & EULA). The accepted quotation serves as the Order Form under it.",
    tc: WISECCS_TC,
  },
  {
    // WiseHandling® MSA & EULA (9 Dec 2026): ground handling, SaaS per flight or a perpetual licence with AMC.
    id: "wisehandling", name: "WiseHandling", productIds: ["WiseHandling"], isDefault: false,
    eulaTitle: "WiseHandling® Master Services Agreement & EULA", eulaMode: "link", eulaUrl: `${SMART_CRM_SITE}/legal/msa-eula-wisehandling.html`, eulaBody: "",
    governing: "Use of {{product}} is governed by the Hans Infomatic WiseHandling® Master Services Agreement and End-User Licence Agreement (MSA & EULA). The accepted quotation serves as the Order Form under it.",
    tc: WISEHANDLING_TC,
  },
  {
    id: "hans", name: "Hans products (iCAFFE and others)", productIds: ["iCAFFE"], isDefault: true,
    eulaTitle: "Hans Infomatic Master Services Agreement & EULA", eulaMode: "link", eulaUrl: `${SMART_CRM_SITE}/legal/msa-eula-icaffe.html`, eulaBody: "",
    governing: "Use of {{product}} is governed by the Hans Infomatic Master Services Agreement and End-User Licence Agreement (MSA & EULA). The accepted quotation serves as the Order Form under it.",
    tc: DEFAULT_TC,
  },
];
export const isBuiltinSet = (id) => BUILTIN_TERM_SETS.some((s) => s.id === id);

/** How a quote is billed, for choosing its governing-terms link. */
export const BILLING_STRUCTURES = [
  { id: "subscription", label: "Subscription" },
  { id: "licence", label: "One-time licence + AMC" },
  { id: "usage", label: "Pay per use" },
  { id: "revenue_share", label: "Revenue share (billed to the trade)" },
  { id: "hybrid", label: "Hybrid: fixed fee + usage" },
];

/**
 * A quote's billing structure from what it sells. With several, the one that
 * shapes the contract most wins: a licence, then revenue share, hybrid,
 * subscription, pay per use. flags: { licence, revenueShare, hybrid, subscription, usage }.
 */
export function pickBillingStructure(flags = {}) {
  if (flags.licence) return "licence";
  if (flags.revenueShare) return "revenue_share";
  if (flags.hybrid) return "hybrid";
  if (flags.subscription) return "subscription";
  if (flags.usage) return "usage";
  return "";
}

// Built-in values replaced since: a saved set that still holds the old value
// takes the new one (the AMS set linked to the iCAFFE MSA until 9 Dec 2026, E-Annex until 10 Dec 2026).
const SUPERSEDED = {
  ams: {
    eulaTitle: "Hans Infomatic Master Services Agreement & EULA",
    eulaUrl: `${SMART_CRM_SITE}/legal/msa-eula-icaffe.html`,
    governing: "The {{product}} services are provided under the Hans Infomatic Master Services Agreement (MSA). The accepted quotation serves as the Order Form under it.",
    // The terms printed until 9 Dec 2026 (from an AMS quotation of Jul 2025).
    tc: [
      "Billing. Usage charges are billed on the 1st day of each month, on the actual volume filed in the previous month.",
      "Escalation. Rates escalate by 10% every year.",
      "Taxes. GST and government levies are charged extra; any statutory change, new duty or tax is billed additionally. Other than TDS, no other deductions are allowed.",
      "Customs charges. Customs receipted charges, bank challans, penalties and levies are on the customer's account.",
      "Payment. Invoices are payable as per the Master MSA, or else within 7 days of the invoice date. Delayed payments attract interest on the outstanding amount as per MSME guidelines.",
      "DSC. The customer provides the DSC of its authorised person registered at ICEGATE; it is used only for the customer's filings.",
      "ICEGATE. Filing, acknowledgement and approval of IGM, EGM, amendments, CTM and TP are subject to ICEGATE.",
      "Liability. {{company}} is not liable for indirect, incidental or consequential loss, including loss of profit, business or data. Liability, if any, is limited to the total value of the quoted services, except for gross negligence or wilful misconduct.",
      "Data retention. Transactional records are kept as per the standard policy or the master agreement; extended retention can be agreed in the final agreement.",
      "Validity. This quotation is valid until {{validUntil}}; after that the rates may be renegotiated. Once accepted, the rates are firm for the contract period under normal business conditions, subject to the yearly escalation.",
    ].join("\n"),
  },
  eannex: {
    eulaTitle: "Hans Infomatic Master Services Agreement & EULA",
    eulaUrl: `${SMART_CRM_SITE}/legal/msa-eula-icaffe.html`,
    governing: "Use of {{product}} is governed by the Hans Infomatic Master Services Agreement and End-User Licence Agreement (MSA & EULA). The accepted quotation serves as the Order Form under it.",
    // The terms printed until 10 Dec 2026.
    tc: [
  "Licence. Each licence is for one location (branch), for up to 1+4 users, as quoted. It is non-exclusive and non-transferable; moving it to another machine or location is a reinstallation, charged as per the rate list.",
  "Intellectual property. {{product}}, including any customisation, remains the property of {{company}}",
  "AMC. From contract year 2 (year 1 is under warranty), the AMC is billed annually in advance for each location, with the yearly increase (GRI) shown in this quotation. Support and software updates are provided while the AMC is paid.",
  "Your data. Your data is stored on your own machines and stays yours. Please keep regular backups; {{company}} is not liable for data lost from your machines.",
  "DSC and ICEGATE. You provide the DSC of your authorised person, registered at ICEGATE. Filing, acknowledgement and approval of shipping bills and bills of entry are subject to ICEGATE.",
  "Customs data. Customs codes, tariffs and rates in the software are maintained with care, but please cross-check them against official notifications. {{company}} is not liable for loss caused by errors in such data.",
  "Confidentiality. The contents of this quotation are confidential and may not be shared with third parties without written consent.",
  "Continuity. If AMC fees remain unpaid, support and updates stop. {{company}} is not liable for business loss arising from this.",
  "Validity. This quotation is valid until {{validUntil}}. Disputes are subject to the jurisdiction of the courts of Delhi, India.",
    ].join("\n"),
  },
};
const withoutSuperseded = (id, saved) => {
  const old = SUPERSEDED[id];
  if (!old || !saved) return saved || {};
  return Object.fromEntries(Object.entries(saved).filter(([k, v]) => !(k in old) || v !== old[k]));
};

const str = (v) => String(v == null ? "" : v);
const norm = (s) => ({
  ...s,
  id: str(s.id), name: str(s.name) || "Terms set",
  productIds: Array.isArray(s.productIds) ? s.productIds.map(str).filter(Boolean) : [],
  isDefault: !!s.isDefault,
  eulaTitle: str(s.eulaTitle), eulaMode: s.eulaMode === "text" ? "text" : "link",
  eulaUrl: str(s.eulaUrl).trim(), eulaBody: str(s.eulaBody),
  governing: str(s.governing), tc: str(s.tc),
  byBilling: Object.fromEntries(BILLING_STRUCTURES.map((b) => [b.id, str(s.byBilling?.[b.id]).trim()]).filter(([, v]) => v)),
});

/** Built-ins overlaid with what is saved, then the custom sets. Exactly one default. */
export function resolveTermSets(masters) {
  const saved = Array.isArray(masters?.quotation?.termSets) ? masters.quotation.termSets.filter((s) => s && s.id) : [];
  const byId = new Map(saved.map((s) => [s.id, s]));
  const sets = [
    ...BUILTIN_TERM_SETS.map((b) => norm({ ...b, ...withoutSuperseded(b.id, byId.get(b.id)) })),
    ...saved.filter((s) => !isBuiltinSet(s.id)).map(norm),
  ];
  // A product belongs to one set only: the first set that lists it keeps it.
  const seen = new Set();
  for (const s of sets) { s.productIds = s.productIds.filter((p) => !seen.has(p) && seen.add(p)); }
  const def = sets.findIndex((s) => s.isDefault);
  sets.forEach((s, i) => { s.isDefault = def < 0 ? s.id === "hans" : i === def; });
  return sets;
}

/** The set for a Product Catalogue id: the one that lists it, else the default. */
export function termSetFor(productId, sets = resolveTermSets(null)) {
  return sets.find((s) => productId && s.productIds.includes(productId)) || sets.find((s) => s.isDefault) || sets[0];
}

/** Where the quotation links for the EULA: the billing structure's own link if set, else the set's. */
export function eulaLinkOf(set, site = SMART_CRM_SITE, billing = "") {
  if (!set) return "";
  if (billing && set.byBilling?.[billing]) return set.byBilling[billing];
  if (set.eulaMode === "text" && set.eulaBody.trim()) return `${site.replace(/\/+$/, "")}/#/terms/${encodeURIComponent(set.id)}`;
  return set.eulaUrl;
}

export function fillTerms(text, ctx = {}) {
  return str(text).replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (all, k) => (ctx[k] != null && str(ctx[k]).trim() ? str(ctx[k]) : all));
}

/** Terms and conditions lines for a quote (numbering stripped; the page numbers them). */
export function tcLines(set, ctx = {}) {
  return str(set?.tc).split(/\n+/).map((l) => l.replace(/^\s*\d+[.)]\s*/, "").trim()).filter(Boolean).map((l) => fillTerms(l, ctx));
}

/** Placeholders a set uses that don't exist (shown to the admin). */
export function unknownPlaceholders(set) {
  const all = [set?.governing, set?.tc].map(str).join("\n");
  return [...new Set([...all.matchAll(/\{\{\s*([a-zA-Z.]+)\s*\}\}/g)].map((m) => m[1]))].filter((k) => !TERMS_PLACEHOLDERS.some(([p]) => p === k));
}

/** Saved array after changing one set (stores the whole set, stamped). */
export function upsertTermSet(saved, set, at = new Date().toISOString()) {
  const arr = Array.isArray(saved) ? saved.filter((s) => s && s.id !== set.id) : [];
  return [...arr, { ...norm(set), updatedAt: at }];
}

/** Move products into one set (taking them out of any other). Returns the saved array. */
export function assignProducts(sets, setId, productIds, at) {
  let saved = [];
  for (const s of sets) {
    const next = s.id === setId ? { ...s, productIds: [...new Set(productIds)] } : { ...s, productIds: s.productIds.filter((p) => !productIds.includes(p)) };
    saved = upsertTermSet(saved, next, at);
  }
  return saved;
}

/** Make one set the default for unlisted products. */
export function makeDefault(sets, setId, at) {
  return sets.reduce((saved, s) => upsertTermSet(saved, { ...s, isDefault: s.id === setId }, at), []);
}

/** EULA text → paragraphs and headings, for the public page. */
export function eulaBlocks(body, ctx = {}) {
  return str(body).split(/\n\s*\n/).map((b) => fillTerms(b.trim(), ctx)).filter(Boolean).map((b) => {
    const heading = /^(\d+\.\s+)?[^\n]{2,90}$/.test(b) && !/[.;:]$/.test(b) && (/^\d+\.\s+/.test(b) || b.length < 60);
    return { kind: heading ? "h" : "p", text: b };
  });
}
