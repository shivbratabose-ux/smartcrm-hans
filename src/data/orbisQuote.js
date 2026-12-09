// OrbisOne quotation rules (plans, features, add-on rules, standard terms).
// Source: the OrbisOne Quote Builder v2 workbook (state of 9 Dec 2026), which follows
// the Orbis One and Orbis EDI Sales Pricing and Feature Guides of 27 Oct 2026
// and the release tags on www.orbisone.info (14 Nov 2026).
// Prices are NOT here: they stay in the price list (data/quotationMasters.js,
// rows OB.. and OE..). The logic that uses this data is lib/quotation/orbisRules.js.

/** Product Catalogue ids of the OrbisOne family. */
export const ORBIS_PRODUCT_IDS = ["OrbisOne", "OrbisEDI"];

/** Standard terms used on an OrbisOne quotation. */
export const ORBIS_TERMS = {
  uptimePct: 98.5,              // SaaS uptime commitment
  priceLockYears: 2,            // per-user price fixed from go-live; also the gap between revisions
  maxRevisionPct: 10,           // maximum revision after that
  minContractMonths: 36,
  terminationFeeMonths: 3,      // early termination fee, in months of subscription
  customisationPerManDay: 16000,
  retentionPerGbMonth: 500,     // data kept after the contract ends
  annualDiscountFreePct: 0,     // annual-payment discount allowed without approval
  validityDays: 7,
  goLiveDays: 15,               // working days
  trainingDays: 10,
  trainingNoticeDays: 20,       // four weeks' notice for on-site training (working days)
  billingFrequencies: ["Quarterly", "Half-Yearly", "Annual"],   // monthly billing is not offered
  intlCurrency: "USD",          // customers outside India are billed in US dollars only
  intlUpliftPct: 50,            // on the India per-user subscription rate (rule of 18 Oct 2026)
};

// Plan order of the feature and add-on tables below.
export const ORBIS_PLAN_CODES = ["OB01", "OB02", "OB03", "OB04", "OE01", "OE02"];

/**
 * Plans, keyed by price-row code. install: the plan's installation row.
 * intlSale: may be quoted outside India. intl: wording used outside India.
 */
export const ORBIS_PLANS = {
  OB01: { name: "OrbisOne Essential", family: "OrbisOne", install: "OB05", purpose: "Forwarding and customs from one system", saathi: "Collector Saathi and Approval Saathi" },
  OB02: { name: "OrbisOne Professional", family: "OrbisOne", install: "OB06", purpose: "Essential, with advanced accounting", saathi: "Collector Saathi and Approval Saathi" },
  OB03: { name: "OrbisOne Business", family: "OrbisOne", install: "OB07", intlSale: true, purpose: "Automation, AI agents and event-based shipment updates", saathi: "Reader, Watcher, Messenger, Collector and Approval Saathi" },
  OB04: { name: "OrbisOne Enterprise", family: "OrbisOne", install: "OB08", intlSale: true, purpose: "Compliance checks, a communication panel and everything in Business", saathi: "All six Saathi: Reader, Checker, Watcher, Messenger, Collector and Approval",
    intl: { purpose: "A communication panel, the Orbis360 dashboard, warehouse management and everything in Business", saathi: "Reader, Watcher, Messenger, Collector and Approval Saathi" } },
  OE01: { name: "Orbis EDI Essential", family: "Orbis EDI", install: "OE05", purpose: "Customs clearance for import and export", saathi: "Reader Saathi and Approval Saathi" },
  OE02: { name: "Orbis EDI Intelligent", family: "Orbis EDI", install: "OE05", purpose: "Faster customs filing with automation and AI checks", saathi: "Reader, Checker, Watcher, Messenger and Approval Saathi" },
};

/**
 * Features by plan: [name, release, plans, indiaOnly].
 * plans: one digit per ORBIS_PLAN_CODES entry (1 = included).
 * release: "Live", or the release an item that is not live yet arrives in
 * (it is printed after the name). indiaOnly items are left off quotes for
 * customers outside India.
 */
export const ORBIS_FEATURES = [
  ["Shipment and job management", "Live", "111100", 0],
  ["AWB, BL, CAN, DO and freight certificate", "Live", "111100", 0],
  ["Shipment planning", "Live", "001100", 0],
  ["Manual shipment and job status update", "Live", "111111", 0],
  ["Shipping Bill job, checklist and ICEGATE 2.0 filing", "Live", "111111", 1],
  ["Bill of Entry job and ICEGATE filing", "Live", "111111", 1],
  ["Standard EDI checklist, reports and print formats", "Live", "111111", 1],
  ["Quick Entry", "Live", "001101", 0],
  ["Single-Excel upload for a complete job", "Live", "001101", 0],
  ["Automatic e-Sanchit", "Live", "001101", 1],
  ["Automatic IRN / DRN attachment", "Live", "000001", 1],
  ["Auto Status Update", "Live", "001101", 0],
  ["Customs Status Update", "Live", "000101", 1],
  ["Report Designer", "Live", "001101", 0],
  ["Duty Calculator", "Live", "001101", 1],
  ["Automatic compliance checks before filing", "Live", "000101", 1],
  ["Partner agency (PGA) compliance checks", "Live", "000101", 1],
  ["AI assistance for compliance and duty check", "Live", "000101", 1],
  ["Reader Saathi AI document reading (pay per page)", "Live", "001111", 0],
  ["Billing and invoicing", "Live", "111100", 0],
  ["Basic accounting", "Live", "111100", 0],
  ["Advanced accounting", "Live", "011100", 0],
  ["Quotation", "Live", "111100", 0],
  ["CRM", "by March 2027", "001100", 0],
  ["Customer service", "Live", "001100", 0],
  ["Manual shipment status sending", "Live", "111100", 0],
  ["Automatic WhatsApp and email shipment updates", "Live", "001100", 0],
  ["Communication panel", "Live", "000100", 0],
  ["Standard reports and basic dashboard", "Live", "111100", 0],
  ["User Performance", "Live", "001100", 0],
  ["Orbis360 dashboard", "Live", "000100", 0],
  ["Warehouse management (simple WMS)", "Live", "000100", 0],
  ["Transport", "Roadmap", "000100", 0],
];

/** Printed under the feature list when it carries an item that is not live yet. */
export const ORBIS_FEATURE_NOTE = "Items marked by March 2027 arrive in the next release, by 31 March 2027. Items marked Roadmap are planned for a later release. Exact scope is confirmed in the order.";

/**
 * Rules for the pay-per-use add-ons and the self-hosted charges, keyed by price-row code.
 *   plans      — offered only with these plans (absent = every plan of its product)
 *   saasOnly   — only when Hans Infomatic hosts
 *   selfHosted — only when the customer hosts
 *   indiaOnly  — left off quotes for customers outside India
 */
export const ORBIS_ROW_RULES = {
  // OrbisOne
  OB11: { plans: ["OB03", "OB04"] },                 // Reader Saathi: Business and Enterprise
  OB12: { saasOnly: true },                          // additional cloud storage
  OB13: { indiaOnly: true },                         // e-Invoice
  OB16: { indiaOnly: true },                         // Air Import Consol
  OB17: { indiaOnly: true },                         // Sea Import Consol (SCMTR)
  OB18: { indiaOnly: true },                         // SEZ filing
  OB21: { selfHosted: true },                        // server setup
  OB22: { selfHosted: true, indiaOnly: true },       // DSC server licence setup
  // Orbis EDI
  OE10: { plans: ["OE02"], indiaOnly: true },        // SEZ: not with EDI Essential
  OE12: { saasOnly: true },
  OE13: { indiaOnly: true },
  OE16: { indiaOnly: true },
  OE17: { indiaOnly: true },
  OE21: { selfHosted: true },
  OE22: { selfHosted: true, indiaOnly: true },
};

/** The self-hosted one-time charges of each product: { server, dsc } price-row codes. */
export const ORBIS_SELF_HOSTED_ROWS = {
  OrbisOne: { server: "OB21", dsc: "OB22" },
  OrbisEDI: { server: "OE21", dsc: "OE22" },
};

/**
 * The pay-per-use add-on services, in the order they are printed:
 * [OrbisOne row, Orbis EDI row, service as printed, basis as printed].
 * Rates and discounts come from the price rows; who may be offered what is in ORBIS_ROW_RULES.
 */
export const ORBIS_ADDONS = [
  ["OB11", "OE11", "Reader Saathi AI document reading", "Per page"],
  ["OB12", "OE12", "Additional cloud data storage", "Per GB per month above the included allowance"],
  ["OB13", "OE13", "e-Invoice transmission to the GST portal", "Per transmission"],
  ["OB14", "OE14", "Ocean container tracking", "Per container"],
  ["OB15", "OE15", "eAWB transmission to the airline", "Per AWB"],
  ["OB16", "OE16", "Air Import Consol filing", "Per transmission"],
  ["OB17", "OE17", "Sea Import Consol filing (SCMTR)", "Per transmission"],
  ["OB18", "OE10", "SEZ filing services", "Per user per month"],
];
/** Printed last in the add-on table: its rate is not a number. */
export const ORBIS_ADDON_ON_REQUEST = { service: "WhatsApp messages above the included allowance", basis: "Per message", rate: "On request" };

/** Wording of the price table on an OrbisOne quotation. {plan} is the plan's name. */
export const ORBIS_PRICE_TEXT = {
  install: "Installation and training",
  server: "Server setup",
  dsc: "Digital Signature Certificate (DSC) server licence setup",
  subscription: "Per-user subscription, {plan}",
  serverHosted: "Server setup: not applicable, hosted by Hans Infomatic",
  dscHosted: "DSC server licence: not applicable, hosted by Hans Infomatic",
  dscOutsideIndia: "DSC server licence: not applicable outside India",
  oneTimeSection: "One-time charges",
  oneTimeTotal: "Total one-time charges",
  subscriptionSection: "Subscription",
  firstYearSection: "First-year value",
  firstYear: "12 months of subscription{discount} plus one-time charges",
  firstYearDiscount: " (after {pct}% annual-payment discount)",
  exGst: "Excluding GST",
  exTaxes: "Excluding taxes",
  gstEstimate: "GST estimate at {pct}%",
  gstExtra: "GST extra as applicable",
  taxesExtra: "Taxes extra as applicable",
  firstYearWithGst: "First-year value including GST",
  addOnHeading: "Add-on services (pay per use, activated on request)",
};

/** Words that must never appear on an OrbisOne quotation: document reading is "Reader Saathi". */
export const ORBIS_BANNED_WORDS = ["OCR", "IDP", "DataMorph"];
