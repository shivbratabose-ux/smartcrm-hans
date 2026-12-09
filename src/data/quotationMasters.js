// ═══════════════════════════════════════════════════════════════════
// Quotation master data — ported from Hans_Quotation_Module_3.xlsx
// ═══════════════════════════════════════════════════════════════════
// SOURCE OF TRUTH: the workbook. Every value here mirrors a workbook
// cell (sheets: Product_Catalogue, Pricing_Bands, iCAFFE_RateCard,
// Config, Terms_Library). These are *defaults* — once wired into the
// app they are editable via the Master-Data admin and persist in
// `app_settings` (db.saveSettings), so DO NOT hard-code rates anywhere
// else (brief §13).
//
// Discrepancies vs the build brief, resolved in favour of the workbook
// per the brief's "if any value differs, the workbook wins" rule:
//   • AS06 Cloud Data Storage = 150/GB  (brief VAS §6 said 50)
//   • AS08 eAWB Transmission  = 60/AWB   (brief VAS §6 said 65)
//   • iCAFFE VAS section keeps its own list (eAWB 65, storage 50) —
//     that list is informational; the chargeable catalogue items are
//     AS04–AS10 above.
// ═══════════════════════════════════════════════════════════════════

// ── Config singleton (brief §2; Config sheet) ────────────────────────
export const QUOTE_CONFIG = {
  homeState: "Delhi",            // intra- vs inter-state GST pivot
  gstRatePct: 18,
  maxUserDiscountPct: 10,        // above → approval required
  // Products always hosted by Hans: a quote for them never asks "Hans or client hosting".
  hansHostedProductIds: ["AMSOcean", "AMSAir", "AMSIGM"],
  alrPctOfLicence: 20,           // legacy name; AMC uses amcDefaultPct (falls back to this)
  // AMC on one-time licences (lib/quotation/amc.js)
  amcDefaultPct: 20,             // % of the licence fee per year (a product can set its own)
  amcStartYear: 2,               // contract year AMC starts (year 1 = warranty)
  amcFixedYears: 2,              // AMC years before the first increase
  amcEscalationPct: 10,          // increase per step
  amcEscalationEvery: 2,         // years between increases
  amcScheduleYears: 5,           // AMC years shown on the quote
  amcBase: "net",                // "net" = after discount · "list" = listed fee before discount (invoice wording)
  // Quote numbers as on Hans' quotations: DEL/SQ/0005/2627 (office/SQ/no./FY).
  quoteNumberFormat: "office",   // "office" | "classic" (SQ/M000013/26-27)
  quoteDefaultOffice: "DEL",     // when the rep's branch has no office code
  quoteOfficeCodes: {},          // branchId → office code (defaults in docNumbers.js)
  quoteNumberSeries: "office",   // "office": each office counts separately · "shared": one series for all offices
  quoteSharedStart: {},          // "26-27" → the shared series continues from
  quoteOfficeStart: {},          // "DEL:26-27" → continue numbering from
  company: {},                   // letterhead / registration / bank (lib/quotation/company.js)
  prepaymentDiscountPctDefault: 5,
  fx: 1,                         // INR base; divisor on resolved unit price
  // Multi-currency stub (Config sheet) — FX only, no live feeds.
  currencies: [
    { code: "INR", fxToInr: 1 },
    { code: "USD", fxToInr: 84 },
    { code: "EUR", fxToInr: 90 },
  ],
  gstRateOptions: [0, 5, 12, 18, 28],
  validityDays: 30,
  // Margin-floor guardrail (roadmap Phase 3a). 0 = off; set e.g. 20 to flag
  // any line whose post-discount gross margin (vs the product's cost) drops
  // below it. Only acts when products also have a cost set.
  minMarginPct: 0,
  quoteNumberPrefix: "SQ/M",
  quoteNumberSeqWidth: 6,
};

// ── Pricing models & units (Config sheet enums) ──────────────────────
export const PRICING_MODELS = [
  "SaaS Subscription", "One-time Licence", "Implementation", "AMC",
  "Per-transaction", "PaaS Per-Flight", "PaaS Per-Transaction",
];
export const QUOTE_UNITS = [
  "User", "Site", "Transaction", "Month", "Year", "Fixed", "Flight",
  "Page", "Container", "AWB", "GB", "HBL/MBL", "Man-Day", "Branch", "MB", "HAWB", "HBL", "EGM", "Message", "Filing", "Amendment", "Machine",
];

// Which pricing models are billed as one-time (everything else recurring).
// Mirrors the workbook Quotation!F15 charge-type formula.
export const ONE_TIME_MODELS = ["One-time Licence", "Implementation"];
// Models that honour a per-month minimum floor (greater-of). Workbook
// applies MAX(qty*price, min) on every line, but only these carry a min.
export const FLOOR_MODELS = ["PaaS Per-Flight", "PaaS Per-Transaction"];

// ── Product Catalogue (Product_Catalogue sheet) ──────────────────────
// rateSource: "Flat" (Tiered=No) | "Band" (Tiered=Yes) | "iCAFFE".
// listPrice null = "enter rate in master" (flag on quote, never silent 0).

// WiseCCS TRS revenue share (AISATS quote, Annexure A.1): Hans's share by slab of
// the month's combined count (domestic AWB + export SB + import BOE). `mode`:
// "graduated" (each band at its own share) or "volume" (the month's count sets
// one share for all); an agreement can switch it on the Billing screen.
const WISECCS_TRS_SHARE = { group: "WiseCCS TRS", mode: "graduated", paymentDays: 15,
  slabs: [{ from: 0, hansPct: 100 }, { from: 4001, hansPct: 60 }, { from: 8001, hansPct: 50 }, { from: 12001, hansPct: 40 }] };

export const HANS_CATALOGUE = [
  // Core SaaS products (P01–P15)
  { code: "P01", name: "iCAFFE", module: "Freight Forwarding Suite", description: "Freight forwarding & freight management (freight-TMS), SaaS", pricingModel: "SaaS Subscription", unit: "User", listPrice: null, rateSource: "Band", minMonthFloor: null, notes: "Enter list price", active: true },
  { code: "P02", name: "iCAFFE FMS", module: "Freight Management System", description: "Next-generation freight management system", pricingModel: "SaaS Subscription", unit: "User", listPrice: null, rateSource: "Band", minMonthFloor: null, notes: "Enter list price", active: true },
  { code: "P03", name: "iCAFFE AI DataMorph", module: "AI Document Automation", description: "AI-led document & data extraction / automation", pricingModel: "SaaS Subscription", unit: "Transaction", listPrice: null, rateSource: "Flat", minMonthFloor: null, notes: "Enter list price", active: true },
  // P04 / P05 replaced by the WiseCCS price rows CC05–CC11 (21 Nov 2026); ACMES is WiseCCS.
  { code: "P04", name: "WiseCCS", module: "Cargo Community System", description: "Airport cargo community system for multi-stakeholder messaging", pricingModel: "SaaS Subscription", unit: "Site", listPrice: null, rateSource: "Flat", minMonthFloor: null, notes: "Replaced by CC05–CC11", active: false },
  { code: "P05", name: "ACMES", module: "Airport Cargo Community System", description: "ACS platform (deployed via Carico at DEL)", pricingModel: "SaaS Subscription", unit: "Site", listPrice: null, rateSource: "Flat", minMonthFloor: null, productId: "WiseCCS", notes: "ACMES is WiseCCS: use CC05–CC11", active: false },
  { code: "P06", name: "WiseCargo", module: "Cargo Management System", description: "Terminal/airport cargo management solution", pricingModel: "SaaS Subscription", unit: "Site", listPrice: null, rateSource: "Flat", minMonthFloor: null, notes: "Enter list price", active: true },
  { code: "P07", name: "WiseHandling (TAM)", module: "Ground Handling / Terminal & Apron Mgmt", description: "Ground handling, turnaround, workforce & GSE management", pricingModel: "SaaS Subscription", unit: "Site", listPrice: null, rateSource: "Flat", minMonthFloor: null, notes: "Enter list price", active: false },
  { code: "P08", name: "BagTrack", module: "Baggage Tracking", description: "Baggage tracking & reconciliation", pricingModel: "SaaS Subscription", unit: "Site", listPrice: null, rateSource: "Flat", minMonthFloor: null, notes: "Enter list price", active: true },
  { code: "P09", name: "TSM-Air", module: "Truck Slot Management", description: "Truck slot / dock appointment management", pricingModel: "SaaS Subscription", unit: "Site", listPrice: null, rateSource: "Flat", minMonthFloor: null, notes: "Enter list price", active: true },
  { code: "P10", name: "WiseFleet", module: "Fleet / Transport-TMS", description: "Fleet & transport management (transport-TMS)", pricingModel: "SaaS Subscription", unit: "User", listPrice: null, rateSource: "Band", minMonthFloor: null, notes: "Per-user/month from pricing bands", active: true },
  { code: "P11", name: "VMS", module: "Vehicle Management System", description: "Vehicle / parking / gate management", pricingModel: "SaaS Subscription", unit: "Site", listPrice: null, rateSource: "Flat", minMonthFloor: null, notes: "Enter list price", active: true },
  { code: "P12", name: "Business Insights", module: "BI & Analytics", description: "Business intelligence & operational analytics", pricingModel: "SaaS Subscription", unit: "User", listPrice: null, rateSource: "Band", minMonthFloor: null, notes: "Per-user/month from pricing bands", active: true },
  { code: "P13", name: "Business Insights+", module: "Advanced BI & Analytics", description: "Advanced analytics with extended data sources", pricingModel: "SaaS Subscription", unit: "User", listPrice: null, rateSource: "Band", minMonthFloor: null, notes: "Per-user/month from pricing bands", active: true },
  { code: "P14", name: "SmartCRM", module: "CRM", description: "Sales & customer relationship management", pricingModel: "SaaS Subscription", unit: "User", listPrice: null, rateSource: "Band", minMonthFloor: null, notes: "Per-user/month from pricing bands", active: true },
  { code: "P15", name: "HansHub", module: "Project / Partner / GTM Mgmt", description: "Project, partner & go-to-market management", pricingModel: "SaaS Subscription", unit: "User", listPrice: null, rateSource: "Band", minMonthFloor: null, notes: "Per-user/month from pricing bands", active: true },
  { code: "P16", name: "WiseTrax", module: "Track & Trace", description: "Shipment / asset track-and-trace, SaaS", pricingModel: "SaaS Subscription", unit: "User", listPrice: null, rateSource: "Band", minMonthFloor: null, notes: "Per-user/month from pricing bands", active: true },
  { code: "P17", name: "HRMS", module: "Human Resource Management", description: "HR management system (employees, payroll, leave, attendance), SaaS", pricingModel: "SaaS Subscription", unit: "User", listPrice: null, rateSource: "Band", minMonthFloor: null, notes: "Per-user/month from pricing bands", active: true },
  // Billed per filing, matching how the lead form sizes the deal (monthly
  // Bills of Entry + monthly Shipping Bills). Flat rate — one price at any
  // volume; if this ever needs to tier by monthly filing count it becomes a
  // rate card (matrixId) like iCAFFE, not a listPrice change.
  // Advanced Manifest System (web-based) — Cargomar AMS pricing sheet. Ocean
  // consol bills per HBL at the slab of the month's volume (rateSource "Slab").
  { code: "AMS01", name: "Advanced Manifest System — One-time Registration", module: "AMS - Ocean Consol", description: "One-time registration for the web-based Advanced Manifest System", pricingModel: "Implementation", unit: "Fixed", listPrice: 5000, rateSource: "Flat", minMonthFloor: null, productId: "AMSOcean", notes: "Once per customer (covers Air and Ocean consol)", active: true },
  { code: "AMS02", name: "Ocean Consol Filing (SCMTR)", module: "AMS - Ocean Consol", description: "Ocean consol manifest filing to SCMTR, per HBL. Rate by the month's HBL volume", pricingModel: "Per-transaction", unit: "HBL", listPrice: null, rateSource: "Slab", slabs: [{ from: 0, rate: 800 }, { from: 201, rate: 700 }, { from: 501, rate: 500 }, { from: 700, rate: 400 }], minMonthFloor: null, monthlyMinimum: 1500, productId: "AMSOcean", notes: "Slab on monthly HBL count: up to 200 ₹800 · 201–500 ₹700 · 501–699 ₹500 · 700+ ₹400", active: true },
  { code: "AMS12", name: "CSN Odex Upload", module: "AMS - Ocean Consol", description: "CSN upload to Odex, per HBL / MBL", pricingModel: "Per-transaction", unit: "HBL/MBL", listPrice: 200, rateSource: "Flat", minMonthFloor: null, productId: "AMSOcean", notes: "Per HBL / MBL, billed on actual use", active: true },
  { code: "AMS13", name: "CFS Request", module: "AMS - Ocean Consol", description: "CFS request, per HBL / MBL", pricingModel: "Per-transaction", unit: "HBL/MBL", listPrice: 200, rateSource: "Flat", minMonthFloor: null, productId: "AMSOcean", notes: "Per HBL / MBL, billed on actual use", active: true },
  { code: "AMS03", name: "Advanced Manifest System — One-time Registration", module: "AMS - Air Consol", description: "One-time registration for the web-based Advanced Manifest System", pricingModel: "Implementation", unit: "Fixed", listPrice: 5000, rateSource: "Flat", minMonthFloor: null, productId: "AMSAir", notes: "Once per customer (covers Air and Ocean consol)", active: true },
  { code: "AMS04", name: "Air Consol Filing", module: "AMS - Air Consol", description: "Air consol manifest filing, per HAWB", pricingModel: "Per-transaction", unit: "HAWB", listPrice: 30, rateSource: "Flat", minMonthFloor: null, productId: "AMSAir", notes: "Per HAWB", active: true },
  // AMS® Version 2.0 web-based IGM / EGM, FWB & FHL, CTM & TP filing — from the
  // GMR Airport quotation (SQ/00149AMS/2526). Billed monthly on actual use.
  { code: "AMS05", name: "Web IGM Filing", module: "AMS - IGM-EGM Filing", description: "AMS® web-based IGM filing to ICEGATE, per flight", pricingModel: "Per-transaction", unit: "Flight", listPrice: 185, rateSource: "Flat", minMonthFloor: null, productId: "AMSIGM", notes: "Per flight", active: true },
  { code: "AMS06", name: "Web EGM Filing", module: "AMS - IGM-EGM Filing", description: "AMS® web-based EGM filing to ICEGATE, per flight", pricingModel: "Per-transaction", unit: "Flight", listPrice: 185, rateSource: "Flat", minMonthFloor: null, productId: "AMSIGM", notes: "Per flight", active: true },
  { code: "AMS07", name: "EGM Generation", module: "AMS - IGM-EGM Filing", description: "EGM generation charges, per EGM", pricingModel: "Per-transaction", unit: "EGM", listPrice: 100, rateSource: "Flat", minMonthFloor: null, productId: "AMSIGM", notes: "Per EGM", active: true },
  { code: "AMS08", name: "Physical Amendment", module: "AMS - IGM-EGM Filing", description: "Physical amendment per IGM / EGM / MAWB / SB (Delhi)", pricingModel: "Per-transaction", unit: "Amendment", listPrice: 150, rateSource: "Flat", minMonthFloor: null, productId: "AMSIGM", notes: "Per IGM / EGM / MAWB / SB, DEL; levies and penalties on the airline's account", active: true },
  { code: "AMS09", name: "FWB & FHL Filing", module: "AMS - IGM-EGM Filing", description: "AMS® FWB and FHL message filing, per message", pricingModel: "Per-transaction", unit: "Message", listPrice: 10, rateSource: "Flat", minMonthFloor: null, productId: "AMSIGM", notes: "Each FWB / FHL", active: true },
  { code: "AMS10", name: "CTM Filing", module: "AMS - IGM-EGM Filing", description: "e-filing of the Cargo Transfer Manifest (CTM), per filing", pricingModel: "Per-transaction", unit: "Filing", listPrice: 150, rateSource: "Flat", minMonthFloor: null, productId: "AMSIGM", notes: "Per CTM", active: true },
  { code: "AMS11", name: "TP Filing", module: "AMS - IGM-EGM Filing", description: "e-filing of the Transshipment Permit (TP), per filing", pricingModel: "Per-transaction", unit: "Filing", listPrice: 150, rateSource: "Flat", minMonthFloor: null, productId: "AMSIGM", notes: "Per TP", active: true },
  { code: "P18", name: "E-Annex Ultra", module: "ICEGATE Customs Filing", description: "E-Annex Ultra licence per location / branch, up to 1+4 users — Export & Import documentation", pricingModel: "One-time Licence", unit: "Branch", listPrice: 55000, rateSource: "Flat", minMonthFloor: null, amcFixed: 10000, amcEscalationPct: 10, amcEscalationMaxPct: 15, amcFixedYears: 1, amcEscalationEvery: 1, productId: "EANNEX", notes: "Multi-location 100% extra · AMC ₹10,000 per branch per year from contract year 2 (after 365 days); GRI 10% a year, 10–15% without approval", active: true },
  { code: "EA02", name: "E-Annex Ultra — CHA Licence Modification & Update", module: "ICEGATE Customs Filing", description: "Modification and update of the CHA licence on an existing E-Annex Ultra installation", pricingModel: "Implementation", unit: "Fixed", listPrice: 20000, rateSource: "Flat", minMonthFloor: null, productId: "EANNEX", notes: "One-time (as quoted DEL/SQ/0005/2627)", active: true },
  // E-Annex Ultra standard add-on rates (rate list, Nov 2026). One-time services
  // are "Implementation" so no AMC / ALR is added on top of them.
  { code: "EA03", name: "E-Annex Ultra — PDF Digital Signature Solution", module: "ICEGATE Customs Filing", description: "PDF digital signature solution for E-Annex Ultra", pricingModel: "Implementation", unit: "Fixed", listPrice: 5000, rateSource: "Flat", minMonthFloor: null, productId: "EANNEX", notes: "₹5,000 + GST, one-time", active: true },
  { code: "EA04", name: "E-Annex Ultra — Self CHA IEC Integration", module: "ICEGATE Customs Filing", description: "Self CHA IEC integration with E-Annex Ultra", pricingModel: "Implementation", unit: "Fixed", listPrice: 25000, rateSource: "Flat", minMonthFloor: null, productId: "EANNEX", notes: "₹25,000 + GST, one-time", active: true },
  { code: "EA05", name: "E-Annex Ultra — Additional CHA Registration & Integration", module: "ICEGATE Customs Filing", description: "Additional CHA registration and integration on the same (previous) machine", pricingModel: "Implementation", unit: "Fixed", listPrice: 45000, rateSource: "Flat", minMonthFloor: null, productId: "EANNEX", notes: "₹45,000 + GST, one-time · ALR is charged double for this installation", active: true },
  { code: "EA06", name: "E-Annex Ultra — Company & CHA Profile Migration / Modification", module: "ICEGATE Customs Filing", description: "Migration or modification of the company and CHA profile", pricingModel: "Implementation", unit: "Fixed", listPrice: null, rateSource: "Flat", minMonthFloor: null, productId: "EANNEX", notes: "One-time, charged as per new software charges: enter the rate on the quote", active: true },
  { code: "EA07", name: "E-Annex Ultra — Reinstallation (Server machine)", module: "ICEGATE Customs Filing", description: "E-Annex Ultra reinstallation on a server machine, per system", pricingModel: "Implementation", unit: "Machine", listPrice: 3000, rateSource: "Flat", minMonthFloor: null, productId: "EANNEX", notes: "₹3,000 + GST per server machine, one-time", active: true },
  { code: "EA08", name: "E-Annex Ultra — Reinstallation (Client machine)", module: "ICEGATE Customs Filing", description: "E-Annex Ultra reinstallation on a client machine, per system", pricingModel: "Implementation", unit: "Machine", listPrice: 1500, rateSource: "Flat", minMonthFloor: null, productId: "EANNEX", notes: "₹1,500 + GST per client machine, one-time", active: true },

  // Orbis One — freight forwarding & customs clearance (OB01–OB22).
  // Source: Orbis One Sales Pricing and Feature Guide, 27 Oct 2026. Plans are
  // per user / month with a MINIMUM USER COMMITMENT (minQty): the engine bills
  // max(qty, minQty), so Essential can never quote below ₹14,995 / month.
  // Installation is ₹8,000 per committed user, one row per plan so its minimum
  // matches the plan. maxDiscountPct 0: any price below list needs management
  // approval (guide §1), and so does any discount on an add-on (OrbisOne
  // Quote Builder v2, 7 Dec 2026). The WhatsApp charge above the allowance is
  // still to be confirmed (both guides), so it has no price row.
  // Outside India (quote currency other than INR): intlUpliftPct is added to
  // the India rate before conversion, rounded to intlDecimals places. Which
  // plans, add-ons and wording apply is in data/orbisQuote.js.
  { code: "OB01", name: "Orbis One Essential", module: "Orbis One (Freight Forwarding & Customs)", description: "Shipment & job management, AWB, BL, CAN, DO, freight certificate, manual status update & sending; normal EDI (Bill of Entry / Shipping Bill) with standard checklist & reports; billing, invoicing & basic accounting; quotations; standard reports & basic dashboard. Includes 2 GB document storage and 20 WhatsApp messages / month (shared across the company).", pricingModel: "SaaS Subscription", unit: "User", listPrice: 2999, rateSource: "Flat", minMonthFloor: null, minQty: 5, maxDiscountPct: 0, productId: "OrbisOne", notes: "Per user / month · minimum 5 users (₹14,995/month) · below list needs management approval", intlUpliftPct: 50, intlDecimals: 0, roundDecimals: 0, active: true },
  { code: "OB02", name: "Orbis One Professional", module: "Orbis One (Freight Forwarding & Customs)", description: "Everything in Essential, plus advanced accounting. Includes 3 GB document storage and 30 WhatsApp messages / month (shared across the company).", pricingModel: "SaaS Subscription", unit: "User", listPrice: 3299, rateSource: "Flat", minMonthFloor: null, minQty: 5, maxDiscountPct: 0, productId: "OrbisOne", notes: "Per user / month · minimum 5 users (₹16,495/month) · below list needs management approval", intlUpliftPct: 50, intlDecimals: 0, roundDecimals: 0, active: true },
  { code: "OB03", name: "Orbis One Business", module: "Orbis One (Freight Forwarding & Customs)", description: "Everything in Professional, plus shipment planning, Quick Entry, Auto eSANCHIT, Reader Saathi AI document reading, Report Designer, Auto Status Update, Duty Calculator, Single Excel for Complete Job, CRM, customer service, event-based automatic shipment updates and User Performance. Includes 5 GB document storage and 70 WhatsApp messages / month (shared across the company).", pricingModel: "SaaS Subscription", unit: "User", listPrice: 3799, rateSource: "Flat", minMonthFloor: null, minQty: 10, maxDiscountPct: 0, productId: "OrbisOne", notes: "Per user / month · minimum 10 users (₹37,990/month) · below list needs management approval", intlUpliftPct: 50, intlDecimals: 0, roundDecimals: 0, active: true },
  { code: "OB04", name: "Orbis One Enterprise", module: "Orbis One (Freight Forwarding & Customs)", description: "Everything in Business, plus CCR, Customs Status Update, PGA Auto Compliance, AI Assistance for Compliance & Duty Check, CENTCOM, Orbis360 dashboard, WMS and Transport. Includes 6 GB document storage and 100 WhatsApp messages / month (shared across the company).", pricingModel: "SaaS Subscription", unit: "User", listPrice: 4199, rateSource: "Flat", minMonthFloor: null, minQty: 20, maxDiscountPct: 0, productId: "OrbisOne", notes: "Per user / month · minimum 20 users (₹83,980/month) · below list needs management approval", intlUpliftPct: 50, intlDecimals: 0, roundDecimals: 0, active: true },
  { code: "OB05", name: "Orbis One Installation & Training — Essential", module: "Orbis One (Freight Forwarding & Customs)", description: "One-time installation and training, ₹8,000 per committed user (minimum 5 users)", pricingModel: "Implementation", unit: "User", listPrice: 8000, rateSource: "Flat", minMonthFloor: null, minQty: 5, maxDiscountPct: 0, productId: "OrbisOne", notes: "One-time lump sum on committed users · minimum ₹40,000", intlUpliftPct: 0, intlDecimals: 0, minAmount: 40000, roundDecimals: 0, active: true },
  { code: "OB06", name: "Orbis One Installation & Training — Professional", module: "Orbis One (Freight Forwarding & Customs)", description: "One-time installation and training, ₹8,000 per committed user (minimum 5 users)", pricingModel: "Implementation", unit: "User", listPrice: 8000, rateSource: "Flat", minMonthFloor: null, minQty: 5, maxDiscountPct: 0, productId: "OrbisOne", notes: "One-time lump sum on committed users · minimum ₹40,000", intlUpliftPct: 0, intlDecimals: 0, minAmount: 40000, roundDecimals: 0, active: true },
  { code: "OB07", name: "Orbis One Installation & Training — Business", module: "Orbis One (Freight Forwarding & Customs)", description: "One-time installation and training, ₹8,000 per committed user (minimum 10 users)", pricingModel: "Implementation", unit: "User", listPrice: 8000, rateSource: "Flat", minMonthFloor: null, minQty: 10, maxDiscountPct: 0, productId: "OrbisOne", notes: "One-time lump sum on committed users · minimum ₹80,000", intlUpliftPct: 0, intlDecimals: 0, minAmount: 80000, roundDecimals: 0, active: true },
  { code: "OB08", name: "Orbis One Installation & Training — Enterprise", module: "Orbis One (Freight Forwarding & Customs)", description: "One-time installation and training, ₹8,000 per committed user (minimum 20 users)", pricingModel: "Implementation", unit: "User", listPrice: 8000, rateSource: "Flat", minMonthFloor: null, minQty: 20, maxDiscountPct: 0, productId: "OrbisOne", notes: "One-time lump sum on committed users · minimum ₹160,000", intlUpliftPct: 0, intlDecimals: 0, minAmount: 160000, roundDecimals: 0, active: true },
  { code: "OB11", name: "Orbis One — Reader Saathi AI Document Reading", module: "Orbis One (Freight Forwarding & Customs)", description: "Reader Saathi AI document reading, per page", pricingModel: "Per-transaction", unit: "Page", listPrice: 10, rateSource: "Flat", minMonthFloor: null, productId: "OrbisOne", notes: "Pay-per-use, activated on request", maxDiscountPct: 0, intlUpliftPct: 0, intlDecimals: 2, active: true },
  { code: "OB12", name: "Orbis One — Additional Cloud Storage", module: "Orbis One (Freight Forwarding & Customs)", description: "Additional cloud data storage above the plan allowance, per GB / month", pricingModel: "Per-transaction", unit: "GB", listPrice: 500, rateSource: "Flat", minMonthFloor: null, productId: "OrbisOne", notes: "Per GB / month above allowance", maxDiscountPct: 0, intlUpliftPct: 0, intlDecimals: 2, active: true },
  { code: "OB13", name: "Orbis One — e-Invoice Transmission", module: "Orbis One (Freight Forwarding & Customs)", description: "e-Invoice transmission to the GST portal, per transmission", pricingModel: "Per-transaction", unit: "Transaction", listPrice: 4, rateSource: "Flat", minMonthFloor: null, productId: "OrbisOne", notes: "Pay-per-use, activated on request", maxDiscountPct: 0, intlUpliftPct: 0, intlDecimals: 2, active: true },
  { code: "OB14", name: "Orbis One — Ocean Container Tracking", module: "Orbis One (Freight Forwarding & Customs)", description: "Ocean container tracking, per container", pricingModel: "Per-transaction", unit: "Container", listPrice: 85, rateSource: "Flat", minMonthFloor: null, productId: "OrbisOne", notes: "Pay-per-use, activated on request", maxDiscountPct: 0, intlUpliftPct: 0, intlDecimals: 2, active: true },
  { code: "OB15", name: "Orbis One — eAWB Transmission", module: "Orbis One (Freight Forwarding & Customs)", description: "eAWB transmission to the airline, per AWB", pricingModel: "Per-transaction", unit: "AWB", listPrice: 80, rateSource: "Flat", minMonthFloor: null, productId: "OrbisOne", notes: "Pay-per-use, activated on request", maxDiscountPct: 0, intlUpliftPct: 0, intlDecimals: 2, active: true },
  { code: "OB16", name: "Orbis One — Air Import Consol Filing", module: "Orbis One (Freight Forwarding & Customs)", description: "Air import consol filing, per transmission", pricingModel: "Per-transaction", unit: "Transaction", listPrice: 35, rateSource: "Flat", minMonthFloor: null, productId: "OrbisOne", notes: "Pay-per-use, activated on request", maxDiscountPct: 0, intlUpliftPct: 0, intlDecimals: 2, active: true },
  { code: "OB17", name: "Orbis One — Sea Import Consol Filing (SCMTR)", module: "Orbis One (Freight Forwarding & Customs)", description: "Sea import consol filing (SCMTR), per transmission", pricingModel: "Per-transaction", unit: "Transaction", listPrice: 800, rateSource: "Flat", minMonthFloor: null, productId: "OrbisOne", notes: "Pay-per-use, activated on request", maxDiscountPct: 0, intlUpliftPct: 0, intlDecimals: 2, active: true },
  { code: "OB18", name: "Orbis One — SEZ Filing Services", module: "Orbis One (Freight Forwarding & Customs)", description: "SEZ filing services, per user per month", pricingModel: "Per-transaction", unit: "User", listPrice: 500, rateSource: "Flat", minMonthFloor: null, productId: "OrbisOne", notes: "Pay-per-use, per user per month, activated on request", maxDiscountPct: 0, intlUpliftPct: 0, intlDecimals: 2, active: true },
  // Customisation and the self-hosted one-time charges (OrbisOne Quote Builder v2, 7 Dec 2026).
  // The rates come from an earlier customer quotation (Nov 2026): confirm with management.
  { code: "OB20", name: "Orbis One — Customisation", module: "Orbis One (Freight Forwarding & Customs)", description: "Customisation on a mutually agreed scope of work, under a signed change request, per man-day", pricingModel: "Per-transaction", unit: "Man-day", listPrice: 16000, rateSource: "Flat", minMonthFloor: null, maxDiscountPct: 0, productId: "OrbisOne", notes: "Per man-day, agreed scope of work", intlUpliftPct: 0, intlDecimals: 0, active: true },
  { code: "OB21", name: "Orbis One — Server Setup (self-hosted)", module: "Orbis One (Freight Forwarding & Customs)", description: "One-time server setup on the customer's own servers", pricingModel: "Implementation", unit: "Fixed", listPrice: 50000, rateSource: "Flat", minMonthFloor: null, maxDiscountPct: 0, productId: "OrbisOne", notes: "One-time · self-hosted only", intlUpliftPct: 0, intlDecimals: 0, active: true },
  { code: "OB22", name: "Orbis One — DSC Server Licence Setup (self-hosted)", module: "Orbis One (Freight Forwarding & Customs)", description: "One-time Digital Signature Certificate (DSC) server licence setup on the customer's own servers", pricingModel: "Implementation", unit: "Fixed", listPrice: 200000, rateSource: "Flat", minMonthFloor: null, maxDiscountPct: 0, productId: "OrbisOne", notes: "One-time · self-hosted only · India only", intlUpliftPct: 0, intlDecimals: 0, active: true },

  // Orbis EDI — customs clearance EDI (OE01–OE22).
  // Source: Orbis EDI Pricing and Feature Guide, 27 Oct 2026. Two plans per
  // user / month with a 5-user minimum (minQty). Installation is ₹7,000 per
  // committed user, minimum ₹35,000 — one row, as both plans share the minimum.
  // maxDiscountPct 0, as for Orbis One: prices below list need management
  // approval (price list note in the OrbisOne Quote Builder v2, 7 Dec 2026).
  // To confirm (guide §5): filing allowance / transaction charges, IGM & EGM,
  // SEZ scope, users added after installation, iCAFFE migration pricing.
  { code: "OE01", name: "Orbis EDI Essential", module: "Orbis EDI (Customs Clearance)", description: "Import: Bill of Entry job creation, invoice & item entry, party details, BoE checklist (invoice-wise & item-wise), filing & acknowledgement. Export: Shipping Bill job creation, invoice & item entry, party details, SB checklist, filing & acknowledgement. Customs job search, standard EDI reports, manual job status update, standard documents & print formats. Includes 2 GB document storage and 10 WhatsApp messages / month (shared across the company).", pricingModel: "SaaS Subscription", unit: "User", listPrice: 2499, rateSource: "Flat", minMonthFloor: null, minQty: 5, productId: "OrbisEDI", notes: "Per user / month · minimum 5 users (₹12,495/month)", maxDiscountPct: 0, intlUpliftPct: 50, intlDecimals: 0, roundDecimals: 0, active: true },
  { code: "OE02", name: "Orbis EDI Intelligent", module: "Orbis EDI (Customs Clearance)", description: "Everything in EDI Essential, plus Report Designer, Customs Status Update, Quick Entry, Single Excel for Complete Job, Auto eSANCHIT, automatic IRN / DRN attachment, Auto Status Update, Duty Calculator, CCR, PGA Auto Compliance and AI assistance for compliance & duty check. Includes 5 GB document storage and 100 WhatsApp messages / month (shared across the company).", pricingModel: "SaaS Subscription", unit: "User", listPrice: 2999, rateSource: "Flat", minMonthFloor: null, minQty: 5, productId: "OrbisEDI", notes: "Per user / month · minimum 5 users (₹14,995/month)", maxDiscountPct: 0, intlUpliftPct: 50, intlDecimals: 0, roundDecimals: 0, active: true },
  { code: "OE05", name: "Orbis EDI Installation & Training", module: "Orbis EDI (Customs Clearance)", description: "One-time installation and training, ₹7,000 per committed user (minimum 5 users)", pricingModel: "Implementation", unit: "User", listPrice: 7000, rateSource: "Flat", minMonthFloor: null, minQty: 5, productId: "OrbisEDI", notes: "One-time lump sum on committed users · minimum ₹35,000", maxDiscountPct: 0, intlUpliftPct: 0, intlDecimals: 0, minAmount: 35000, roundDecimals: 0, active: true },
  { code: "OE10", name: "Orbis EDI — SEZ Add-on (EDI Intelligent)", module: "Orbis EDI (Customs Clearance)", description: "SEZ filing add-on for the EDI Intelligent plan, per user / month", pricingModel: "SaaS Subscription", billingClass: "transaction", unit: "User", listPrice: 500, rateSource: "Flat", minMonthFloor: null, productId: "OrbisEDI", notes: "Per user / month · EDI Intelligent only", maxDiscountPct: 0, intlUpliftPct: 0, intlDecimals: 2, active: true },
  { code: "OE11", name: "Orbis EDI — Reader Saathi AI Document Reading", module: "Orbis EDI (Customs Clearance)", description: "Reader Saathi AI document reading, per page — not free on either plan", pricingModel: "Per-transaction", unit: "Page", listPrice: 10, rateSource: "Flat", minMonthFloor: null, productId: "OrbisEDI", notes: "Pay-per-use, activated on request", maxDiscountPct: 0, intlUpliftPct: 0, intlDecimals: 2, active: true },
  { code: "OE12", name: "Orbis EDI — Additional Cloud Storage", module: "Orbis EDI (Customs Clearance)", description: "Additional cloud data storage above the plan allowance, per GB / month", pricingModel: "Per-transaction", unit: "GB", listPrice: 500, rateSource: "Flat", minMonthFloor: null, productId: "OrbisEDI", notes: "Per GB / month above allowance", maxDiscountPct: 0, intlUpliftPct: 0, intlDecimals: 2, active: true },
  { code: "OE13", name: "Orbis EDI — e-Invoice Transmission", module: "Orbis EDI (Customs Clearance)", description: "e-Invoice transmission to the GST portal, per transmission", pricingModel: "Per-transaction", unit: "Transaction", listPrice: 4, rateSource: "Flat", minMonthFloor: null, productId: "OrbisEDI", notes: "Pay-per-use, activated on request", maxDiscountPct: 0, intlUpliftPct: 0, intlDecimals: 2, active: true },
  { code: "OE14", name: "Orbis EDI — Ocean Container Tracking", module: "Orbis EDI (Customs Clearance)", description: "Ocean container tracking, per container", pricingModel: "Per-transaction", unit: "Container", listPrice: 85, rateSource: "Flat", minMonthFloor: null, productId: "OrbisEDI", notes: "Pay-per-use, activated on request", maxDiscountPct: 0, intlUpliftPct: 0, intlDecimals: 2, active: true },
  { code: "OE15", name: "Orbis EDI — eAWB Transmission", module: "Orbis EDI (Customs Clearance)", description: "eAWB transmission to the airline, per AWB", pricingModel: "Per-transaction", unit: "AWB", listPrice: 80, rateSource: "Flat", minMonthFloor: null, productId: "OrbisEDI", notes: "Pay-per-use, activated on request", maxDiscountPct: 0, intlUpliftPct: 0, intlDecimals: 2, active: true },
  { code: "OE16", name: "Orbis EDI — Air Import Consol Filing", module: "Orbis EDI (Customs Clearance)", description: "Air import consol filing, per transmission", pricingModel: "Per-transaction", unit: "Transaction", listPrice: 35, rateSource: "Flat", minMonthFloor: null, productId: "OrbisEDI", notes: "Pay-per-use, activated on request", maxDiscountPct: 0, intlUpliftPct: 0, intlDecimals: 2, active: true },
  { code: "OE17", name: "Orbis EDI — Sea Import Consol Filing (SCMTR)", module: "Orbis EDI (Customs Clearance)", description: "Sea import consol filing (SCMTR), per transmission", pricingModel: "Per-transaction", unit: "Transaction", listPrice: 800, rateSource: "Flat", minMonthFloor: null, productId: "OrbisEDI", notes: "Pay-per-use, activated on request", maxDiscountPct: 0, intlUpliftPct: 0, intlDecimals: 2, active: true },
  // Customisation and the self-hosted one-time charges (OrbisOne Quote Builder v2, 7 Dec 2026).
  // The rates come from an earlier customer quotation (Nov 2026): confirm with management.
  { code: "OE20", name: "Orbis EDI — Customisation", module: "Orbis EDI (Customs Clearance)", description: "Customisation on a mutually agreed scope of work, under a signed change request, per man-day", pricingModel: "Per-transaction", unit: "Man-day", listPrice: 16000, rateSource: "Flat", minMonthFloor: null, maxDiscountPct: 0, productId: "OrbisEDI", notes: "Per man-day, agreed scope of work", intlUpliftPct: 0, intlDecimals: 0, active: true },
  { code: "OE21", name: "Orbis EDI — Server Setup (self-hosted)", module: "Orbis EDI (Customs Clearance)", description: "One-time server setup on the customer's own servers", pricingModel: "Implementation", unit: "Fixed", listPrice: 50000, rateSource: "Flat", minMonthFloor: null, maxDiscountPct: 0, productId: "OrbisEDI", notes: "One-time · self-hosted only", intlUpliftPct: 0, intlDecimals: 0, active: true },
  { code: "OE22", name: "Orbis EDI — DSC Server Licence Setup (self-hosted)", module: "Orbis EDI (Customs Clearance)", description: "One-time Digital Signature Certificate (DSC) server licence setup on the customer's own servers", pricingModel: "Implementation", unit: "Fixed", listPrice: 200000, rateSource: "Flat", minMonthFloor: null, maxDiscountPct: 0, productId: "OrbisEDI", notes: "One-time · self-hosted only · India only", intlUpliftPct: 0, intlDecimals: 0, active: true },

  // Services (S01–S04)
  { code: "S01", name: "Implementation & Onboarding", module: "Professional Services", description: "One-time implementation, configuration & onboarding", pricingModel: "Implementation", unit: "Fixed", listPrice: null, rateSource: "Flat", minMonthFloor: null, notes: "Enter list price", active: true },
  { code: "S02", name: "Annual Maintenance (AMC)", module: "Support", description: "Annual maintenance & support contract", pricingModel: "AMC", unit: "Year", listPrice: null, rateSource: "Flat", minMonthFloor: null, notes: "Enter list price", active: true },
  { code: "S03", name: "Perpetual Licence", module: "Licence", description: "One-time perpetual software licence", pricingModel: "One-time Licence", unit: "Site", listPrice: null, rateSource: "Flat", minMonthFloor: null, notes: "Enter list price", active: true },
  { code: "S04", name: "Customization", module: "Professional Services", description: "Custom development / change requests", pricingModel: "Per-transaction", unit: "Transaction", listPrice: 14000, rateSource: "Flat", minMonthFloor: null, notes: "Per man-day, agreed SOW", active: true },

  // Optional Additional Services (AS01–AS11)
  { code: "AS01", name: "Server Setup, Implementation & Training", module: "Optional Additional Service", description: "One-time server setup, implementation & user training", pricingModel: "Implementation", unit: "Fixed", listPrice: null, rateSource: "Flat", minMonthFloor: null, notes: "One-time (NA in V2 — often waived)", active: true },
  { code: "AS02", name: "DSC Server Licence Setup", module: "Optional Additional Service", description: "One-time DSC server licence setup (self-hosted)", pricingModel: "Implementation", unit: "Fixed", listPrice: 170000, rateSource: "Flat", minMonthFloor: null, notes: "One-time (if self-hosted)", active: true },
  { code: "AS03", name: "Data Migration", module: "Optional Additional Service", description: "Data migration from client's current system", pricingModel: "Implementation", unit: "Fixed", listPrice: 450000, rateSource: "Flat", minMonthFloor: null, notes: "One-time", active: true },
  { code: "AS04", name: "AI OCR Document Reading", module: "Optional Additional Service", description: "AI OCR scan per page (pay-per-use)", pricingModel: "Per-transaction", unit: "Page", listPrice: 10, rateSource: "Flat", minMonthFloor: null, notes: "Pay-per-use", active: true },
  { code: "AS05", name: "Ocean Container Tracking", module: "Optional Additional Service", description: "Container tracking (monthly billing)", pricingModel: "Per-transaction", unit: "Container", listPrice: 85, rateSource: "Flat", minMonthFloor: null, notes: "Monthly billing", active: true },
  { code: "AS06", name: "Cloud Data Storage", module: "Optional Additional Service", description: "Data storage per GB per month", pricingModel: "Per-transaction", unit: "GB", listPrice: 150, rateSource: "Flat", minMonthFloor: null, notes: "Monthly billing", active: true },
  { code: "AS07", name: "e-Invoice Transmission", module: "Optional Additional Service", description: "e-Invoice transmission to GST portal", pricingModel: "Per-transaction", unit: "Transaction", listPrice: 4, rateSource: "Flat", minMonthFloor: null, notes: "Monthly billing", active: true },
  { code: "AS08", name: "eAWB Transmission", module: "Optional Additional Service", description: "eAWB per MAWB/HAWB (monthly billing)", pricingModel: "Per-transaction", unit: "AWB", listPrice: 60, rateSource: "Flat", minMonthFloor: null, notes: "Monthly billing", active: true },
  { code: "AS09", name: "Import Air Consol Filing", module: "Optional Additional Service", description: "Air import consol filing per HAWB/MAWB", pricingModel: "Per-transaction", unit: "AWB", listPrice: 50, rateSource: "Flat", minMonthFloor: null, notes: "Monthly billing", active: true },
  { code: "AS10", name: "Import Sea Consol Filing", module: "Optional Additional Service", description: "Sea import consol filing per HBL/MBL", pricingModel: "Per-transaction", unit: "HBL/MBL", listPrice: 500, rateSource: "Flat", minMonthFloor: null, notes: "Monthly billing", active: true },
  { code: "AS11", name: "Infrastructure / Hosting", module: "Optional Additional Service", description: "Managed cloud infrastructure / hosting (recurring monthly)", pricingModel: "SaaS Subscription", unit: "Month", listPrice: null, rateSource: "Flat", minMonthFloor: null, notes: "Recurring monthly hosting (pair with CC04 / self-hosted)", active: true },

  // WiseHandling — PaaS Per-Flight (WH01–WH12), per-flight rate + monthly floor
  { code: "WH01", name: "Manpower & Roster Management", module: "WiseHandling (Ground Handling)", description: "Employee details, shifts, roster groups, attendance, BA test", pricingModel: "PaaS Per-Flight", unit: "Flight", listPrice: 50, rateSource: "Flat", minMonthFloor: 100000, notes: "Per-flight; monthly minimum floor", active: false },
  { code: "WH02", name: "Equipment Management", module: "WiseHandling (Ground Handling)", description: "GSE inventory, status checklist, maintenance, tracking, allocation", pricingModel: "PaaS Per-Flight", unit: "Flight", listPrice: 50, rateSource: "Flat", minMonthFloor: 100000, notes: "Per-flight; monthly minimum floor", active: false },
  { code: "WH03", name: "Training Management", module: "WiseHandling (Ground Handling)", description: "Training master, allocation, notifications, status & tracking", pricingModel: "PaaS Per-Flight", unit: "Flight", listPrice: 50, rateSource: "Flat", minMonthFloor: 100000, notes: "Per-flight; monthly minimum floor", active: false },
  { code: "WH04", name: "Contract Management & Billing", module: "WiseHandling (Ground Handling)", description: "Contracts, SLAs, service rates, billing, invoicing, reconciliation", pricingModel: "PaaS Per-Flight", unit: "Flight", listPrice: 75, rateSource: "Flat", minMonthFloor: 150000, notes: "Per-flight; monthly minimum floor", active: false },
  { code: "WH05", name: "Flight Allocation & Operations", module: "WiseHandling (Ground Handling)", description: "Flight schedule, planning, allocation, ops recording, monitor, close", pricingModel: "PaaS Per-Flight", unit: "Flight", listPrice: 75, rateSource: "Flat", minMonthFloor: 150000, notes: "Per-flight; monthly minimum floor", active: false },
  { code: "WH06", name: "MIS & Dashboard", module: "WiseHandling (Ground Handling)", description: "Real-time operational metrics & dashboards", pricingModel: "PaaS Per-Flight", unit: "Flight", listPrice: 0, rateSource: "Flat", minMonthFloor: null, notes: "Inclusive", active: false, inclusive: true },
  { code: "WH07", name: "Mobile Application", module: "WiseHandling (Ground Handling)", description: "Ground-staff mobile app", pricingModel: "PaaS Per-Flight", unit: "Flight", listPrice: 0, rateSource: "Flat", minMonthFloor: null, notes: "Inclusive", active: false, inclusive: true },
  { code: "WH08", name: "Onboarding / Technical Support", module: "WiseHandling (Ground Handling)", description: "Onboarding cost variable / 24x7 technical support", pricingModel: "PaaS Per-Flight", unit: "Flight", listPrice: 300, rateSource: "Flat", minMonthFloor: 600000, notes: "Per-flight; monthly minimum floor", active: false },
  { code: "WH09", name: "One-Time Setup Cost", module: "WiseHandling (Ground Handling)", description: "One-time setup", pricingModel: "Implementation", unit: "Fixed", listPrice: 600000, rateSource: "Flat", minMonthFloor: null, notes: "One-time", active: false },
  { code: "WH10", name: "Training & Handholding", module: "WiseHandling (Ground Handling)", description: "One-time training & handholding", pricingModel: "Implementation", unit: "Fixed", listPrice: 500000, rateSource: "Flat", minMonthFloor: null, notes: "One-time", active: false },
  { code: "WH11", name: "Customization (after 90 days)", module: "WiseHandling (Ground Handling)", description: "Per man-day; first 90 days free", pricingModel: "Per-transaction", unit: "Man-Day", listPrice: 16800, rateSource: "Flat", minMonthFloor: null, notes: "Per man-day; 90 days free", active: true },
  { code: "WH12", name: "Integration (As Per Actual)", module: "WiseHandling (Ground Handling)", description: "Airline/financial/tax/3rd-party/WhatsApp/SMS/BI — quoted at actuals", pricingModel: "Implementation", unit: "Fixed", listPrice: 0, rateSource: "Flat", minMonthFloor: null, notes: "As per actual", active: true },
  // WiseHandling Enterprise, all modules (software only; GSE trackers, installation,
  // SIM plans and field engineers are quoted separately by hand). From the AIASL
  // GHOMS budgetary quotes (19–20 Nov 2026): two ways to sell —
  //   SaaS:    ₹350 per flight, all modules incl. hosting, support, map licence and
  //            security audits; billed monthly in arrears on flights handled, with a
  //            minimum monthly charge agreed per contract (WH13).
  //   Licence: perpetual enterprise licence (WH14) + AMC 20% a year from year 2, with
  //            hosting, map licence and security audit charged separately (WH19–WH21).
  //   Either:  implementation ₹1,75,000 and training ₹70,000 per station; integration
  //            ₹25,00,000 per standard interface; configuration, maps / geofence set-up
  //            as quoted; change requests ₹16,800 per man-day (WH11).
  //   One-time charges: 50% with the purchase order, 50% on go-live.
  // Lump sums are the AIASL amounts (85 stations, about 2 lakh flights a year): adjust per deal.
  { code: "WH13", name: "WiseHandling Enterprise SaaS — all modules, per flight", module: "WiseHandling (Ground Handling)", description: "Flight operations and tasks, GSE and vehicles, manpower planning and tracking, safety and quality, MIS, dashboards, alerts, audit trail and mobile app; hosting on a MeitY-empanelled cloud (DC + DR), 24x7 L1/L2 support, upgrades and statutory changes, map licence and yearly security audits. Unlimited users and stations.", pricingModel: "PaaS Per-Flight", billingClass: "transaction", unit: "Flight", listPrice: 350, rateSource: "Flat", minMonthFloor: null, productId: "WiseHandling", itemType: "Plan", notes: "Billed monthly in arrears on flights handled; minimum monthly charge agreed per contract; no licence fee or AMC", active: true },
  { code: "WH14", name: "WiseHandling Perpetual Enterprise Licence — all modules", module: "WiseHandling (Ground Handling)", description: "One-time, perpetual, non-exclusive, non-transferable enterprise licence for the customer's own operations: flight operations and tasks, GSE and vehicles, manpower planning and tracking, safety and quality, MIS, dashboards and mobile app. No limit on users, stations or flights. Year 1 under warranty; AMC 20% of the licence a year from year 2.", pricingModel: "One-time Licence", unit: "Licence", listPrice: 226800000, rateSource: "Flat", minMonthFloor: null, amcPct: 20, productId: "WiseHandling", itemType: "Licence", notes: "AIASL budgetary price (85 stations); set per deal", active: true },
  { code: "WH15", name: "Implementation, deployment, testing and commissioning", module: "WiseHandling (Ground Handling)", description: "Per station, phased roll-out (pilot, metros, then remaining stations)", pricingModel: "Implementation", unit: "Station", listPrice: 175000, rateSource: "Flat", minMonthFloor: null, productId: "WiseHandling", itemType: "Implementation", notes: "₹1,75,000 per station", active: true },
  { code: "WH16", name: "Training, documentation and change management", module: "WiseHandling (Ground Handling)", description: "Per station; train-the-trainer, manuals and e-learning", pricingModel: "Implementation", unit: "Station", listPrice: 70000, rateSource: "Flat", minMonthFloor: null, productId: "WiseHandling", itemType: "Implementation", notes: "₹70,000 per station", active: true },
  { code: "WH17", name: "Configuration and customisation (gap build)", module: "WiseHandling (Ground Handling)", description: "Gap build on WiseHandling to the customer's requirements (e.g. GPS / geofence engine, reconciliation, safety and CAPA)", pricingModel: "Implementation", unit: "Lump sum", listPrice: 17500000, rateSource: "Flat", minMonthFloor: null, productId: "WiseHandling", itemType: "Service", notes: "AIASL scope; set per deal", active: true },
  { code: "WH18", name: "Integration — per standard interface", module: "WiseHandling (Ground Handling)", description: "Standard documented APIs, e.g. GPS / telematics, HRMS and biometric attendance; further interfaces as per actuals", pricingModel: "Implementation", unit: "Interface", listPrice: 2500000, rateSource: "Flat", minMonthFloor: null, productId: "WiseHandling", itemType: "Integration", notes: "₹25,00,000 per interface", active: true },
  { code: "WH19", name: "Airside maps and geofence set-up", module: "WiseHandling (Ground Handling)", description: "One-time digitisation of airside maps and geofences for the customer's stations", pricingModel: "Implementation", unit: "Lump sum", listPrice: 3500000, rateSource: "Flat", minMonthFloor: null, productId: "WiseHandling", itemType: "Service", notes: "AIASL: 85 stations; set per deal", active: true },
  { code: "WH20", name: "Hosting on MeitY-empanelled cloud (DC + DR) — licence model", module: "WiseHandling (Ground Handling)", description: "Hosting with disaster recovery for the licence model (included in the SaaS fee). Set-up ₹12,00,000 is quoted as WH21.", pricingModel: "SaaS Subscription", unit: "Month", listPrice: 625000, rateSource: "Flat", minMonthFloor: null, productId: "WiseHandling", itemType: "Service", oneTimeAllowed: false, notes: "₹75,00,000 a year (AIASL scale)", active: true },
  { code: "WH21", name: "Hosting set-up, map licence and security audit — licence model", module: "WiseHandling (Ground Handling)", description: "Hosting set-up ₹12,00,000 and CERT-In security audit at go-live ₹12,00,000 (one time). The yearly map licence (₹10,00,000) and security audit (₹10,00,000) are quoted as WH22.", pricingModel: "Implementation", unit: "Lump sum", listPrice: 2400000, rateSource: "Flat", minMonthFloor: null, productId: "WiseHandling", itemType: "Service", notes: "Licence model only; included in the SaaS fee", active: true },
  { code: "WH22", name: "Map licence and yearly security audit — licence model", module: "WiseHandling (Ground Handling)", description: "Annual airside map licence (₹10,00,000) and yearly CERT-In security audit (₹10,00,000)", pricingModel: "SaaS Subscription", unit: "Month", listPrice: 166666.67, rateSource: "Flat", minMonthFloor: null, productId: "WiseHandling", itemType: "Service", oneTimeAllowed: false, notes: "₹20,00,000 a year; licence model only", active: true },

  // WiseCCS (CC01–CC04): the earlier unpriced placeholders, replaced by CC05–CC11.
  { code: "CC01", name: "WiseCCS — Community Fee (per AWB)", module: "WiseCCS (Cargo Community System)", description: "Per-AWB community / messaging transaction fee", pricingModel: "PaaS Per-Transaction", unit: "AWB", listPrice: null, rateSource: "Flat", minMonthFloor: null, notes: "Replaced by CC05–CC11", active: false },
  { code: "CC02", name: "WiseCCS — Stakeholder Subscription", module: "WiseCCS (Cargo Community System)", description: "Per-stakeholder / user monthly subscription (agents, airlines, GHAs)", pricingModel: "SaaS Subscription", unit: "User", listPrice: null, rateSource: "Band", minMonthFloor: null, notes: "Replaced by CC05–CC11", active: false },
  { code: "CC03", name: "WiseCCS — SaaS (with Infrastructure)", module: "WiseCCS (Cargo Community System)", description: "Hosted SaaS — Hans-managed infrastructure / hosting included", pricingModel: "SaaS Subscription", unit: "Site", listPrice: null, rateSource: "Flat", minMonthFloor: null, notes: "Replaced by CC05–CC11. Must be > CC04.", active: false },
  { code: "CC04", name: "WiseCCS — SaaS (without Infrastructure)", module: "WiseCCS (Cargo Community System)", description: "SaaS software subscription — client provides / hosts the infrastructure", pricingModel: "SaaS Subscription", unit: "Site", listPrice: null, rateSource: "Flat", minMonthFloor: null, notes: "Replaced by CC05–CC11", active: false },

  // WiseCCS standard pricing (AISATS Noida quote v2.0, 6 Nov 2025; decision 21 Nov 2026).
  // ACMES (Delhi, through Carico System) is WiseCCS and is quoted from these rows.
  //   Model 1, TRS (CC05–CC07): billed by Hans to the trade per transaction from each
  //     forwarder's pre-deposit account; nothing is invoiced to the operator. Hans's
  //     share by slab of the month's combined count (domestic + export + import):
  //     up to 4,000: 100% · 4,001–8,000: 60% · 8,001–12,000: 50% · 12,001+: 40%;
  //     the operator gets the rest on a monthly revenue share statement and is paid
  //     within 15 days of its invoice. 84 months; Hans-hosted; onboarding included.
  //   Model 2, hybrid (CC08–CC09): fixed monthly fee + per-consignment charge;
  //     payable = fixed fee + 40% × (variable − fixed fee). 60 months; Hans-hosted.
  //   Model 3, SaaS without infrastructure (CC10–CC11): fixed monthly fee per
  //     terminal category; the operator hosts. 60 months.
  { code: "CC05", name: "WiseCCS TRS — domestic, per AWB (billed to the trade)", module: "WiseCCS (Cargo Community System)", description: "Transaction-based revenue sharing: billed by Hans Infomatic to the trade per domestic air waybill; hosting on Hans cloud, onboarding, on-site training and 24x7 support included", pricingModel: "PaaS Per-Transaction", billingClass: "transaction", unit: "AWB", listPrice: 75, rateSource: "Flat", minMonthFloor: null, productId: "WiseCCS", itemType: "Plan", termMonths: 84, oneTimeAllowed: false, billTo: "trade", revenueShare: WISECCS_TRS_SHARE, notes: "₹75 per AWB, paid by the trade; revenue share to the operator by slab", active: true },
  { code: "CC06", name: "WiseCCS TRS — export, per shipping bill (billed to the trade)", module: "WiseCCS (Cargo Community System)", description: "Transaction-based revenue sharing: billed by Hans Infomatic to the trade per international export shipping bill", pricingModel: "PaaS Per-Transaction", billingClass: "transaction", unit: "Shipping bill", listPrice: 165, rateSource: "Flat", minMonthFloor: null, productId: "WiseCCS", itemType: "Plan", termMonths: 84, oneTimeAllowed: false, billTo: "trade", revenueShare: WISECCS_TRS_SHARE, notes: "₹165 per SB, paid by the trade", active: true },
  { code: "CC07", name: "WiseCCS TRS — import, per bill of entry (billed to the trade)", module: "WiseCCS (Cargo Community System)", description: "Transaction-based revenue sharing: billed by Hans Infomatic to the trade per international import bill of entry", pricingModel: "PaaS Per-Transaction", billingClass: "transaction", unit: "Bill of entry", listPrice: 165, rateSource: "Flat", minMonthFloor: null, productId: "WiseCCS", itemType: "Plan", termMonths: 84, oneTimeAllowed: false, billTo: "trade", revenueShare: WISECCS_TRS_SHARE, notes: "₹165 per BOE, paid by the trade", active: true },
  { code: "CC08", name: "WiseCCS hybrid — domestic, fixed fee + per AWB", module: "WiseCCS (Cargo Community System)", description: "Fixed core + variable scale: fixed monthly platform fee ₹6,50,000 and ₹45 per consignment; 40% of the difference between the variable charge and the fixed fee is added or deducted each month. Hans-hosted; onboarding included.", pricingModel: "PaaS Per-Transaction", billingClass: "transaction", unit: "AWB", listPrice: 45, rateSource: "Flat", minMonthFloor: null, monthlyMinimum: 650000, minimumMode: "differential", differentialSharePct: 40, productId: "WiseCCS", itemType: "Plan", termMonths: 60, oneTimeAllowed: false, notes: "Payable = ₹6,50,000 + 40% × (₹45 × AWBs − ₹6,50,000)", active: true },
  { code: "CC09", name: "WiseCCS hybrid — international, fixed fee + per SB / BOE", module: "WiseCCS (Cargo Community System)", description: "Fixed core + variable scale: fixed monthly platform fee ₹15,50,000 and ₹100 per shipping bill or bill of entry; 40% of the difference between the variable charge and the fixed fee is added or deducted each month. Hans-hosted; onboarding included.", pricingModel: "PaaS Per-Transaction", billingClass: "transaction", unit: "SB / BOE", listPrice: 100, rateSource: "Flat", minMonthFloor: null, monthlyMinimum: 1550000, minimumMode: "differential", differentialSharePct: 40, productId: "WiseCCS", itemType: "Plan", termMonths: 60, oneTimeAllowed: false, notes: "Payable = ₹15,50,000 + 40% × (₹100 × SB/BOE − ₹15,50,000)", active: true },
  { code: "CC10", name: "WiseCCS SaaS without infrastructure — domestic terminal", module: "WiseCCS (Cargo Community System)", description: "Fixed monthly subscription for the domestic terminal: software licence, L2/L3 application support and product maintenance. The operator hosts and manages the infrastructure.", pricingModel: "SaaS Subscription", billingClass: "subscription", unit: "Terminal", listPrice: 550000, rateSource: "Flat", minMonthFloor: null, productId: "WiseCCS", itemType: "Plan", termMonths: 60, oneTimeAllowed: false, notes: "₹5,50,000 a month per terminal category", active: true },
  { code: "CC11", name: "WiseCCS SaaS without infrastructure — international terminal", module: "WiseCCS (Cargo Community System)", description: "Fixed monthly subscription for the international terminal: software licence, L2/L3 application support and product maintenance. The operator hosts and manages the infrastructure.", pricingModel: "SaaS Subscription", billingClass: "subscription", unit: "Terminal", listPrice: 1050000, rateSource: "Flat", minMonthFloor: null, productId: "WiseCCS", itemType: "Plan", termMonths: 60, oneTimeAllowed: false, notes: "₹10,50,000 a month per terminal category", active: true },

  // iCAFFE editions (IC01–IC07) — matrix-driven; product.name === rate-card edition
  { code: "IC01", name: "FULL Stack iCAFFE", module: "iCAFFE Edition", description: "Customs + Freight Forwarding + Accounts (full stack)", pricingModel: "SaaS Subscription", unit: "User", listPrice: null, rateSource: "iCAFFE", minMonthFloor: null, notes: "Per-user/month from iCAFFE rate card (edition × band)", active: true },
  { code: "IC02", name: "EDI + Account", module: "iCAFFE Edition", description: "EDI/ICEGATE + Accounts", pricingModel: "SaaS Subscription", unit: "User", listPrice: null, rateSource: "iCAFFE", minMonthFloor: null, notes: "Per-user/month from iCAFFE rate card (edition × band)", active: true },
  { code: "IC03", name: "EDI + Freight Forwarding", module: "iCAFFE Edition", description: "EDI/ICEGATE + Freight Forwarding", pricingModel: "SaaS Subscription", unit: "User", listPrice: null, rateSource: "iCAFFE", minMonthFloor: null, notes: "Per-user/month from iCAFFE rate card (edition × band)", active: true },
  { code: "IC04", name: "EDI + Billing", module: "iCAFFE Edition", description: "EDI/ICEGATE + Billing", pricingModel: "SaaS Subscription", unit: "User", listPrice: null, rateSource: "iCAFFE", minMonthFloor: null, notes: "Per-user/month from iCAFFE rate card (edition × band)", active: true },
  { code: "IC05", name: "EDI", module: "iCAFFE Edition", description: "EDI/ICEGATE customs filing", pricingModel: "SaaS Subscription", unit: "User", listPrice: null, rateSource: "iCAFFE", minMonthFloor: null, notes: "Per-user/month from iCAFFE rate card (edition × band)", active: true },
  { code: "IC06", name: "EDI - Export Only", module: "iCAFFE Edition", description: "EDI export only", pricingModel: "SaaS Subscription", unit: "User", listPrice: null, rateSource: "iCAFFE", minMonthFloor: null, notes: "Per-user/month from iCAFFE rate card (edition × band)", active: true },
  { code: "IC08", name: "iCAFFE One-time Registration (per branch)", module: "iCAFFE Edition", description: "One-time registration charges per branch — SaaS", pricingModel: "Implementation", unit: "Branch", listPrice: 25000, rateSource: "Flat", minMonthFloor: null, productId: "iCAFFE", notes: "Non-refundable", active: true },
  { code: "IC09", name: "iCAFFE EDI One-time Set-up", module: "iCAFFE Edition", description: "One-time set-up for the iCAFFE EDI (custom clearance) SaaS module", pricingModel: "Implementation", unit: "Branch", listPrice: 40000, rateSource: "Flat", minMonthFloor: null, productId: "iCAFFE", notes: "As quoted DEL/SQ/0077/2526", active: true },
  { code: "IC07", name: "EDI - Import Only", module: "iCAFFE Edition", description: "EDI import only", pricingModel: "SaaS Subscription", unit: "User", listPrice: null, rateSource: "iCAFFE", minMonthFloor: null, notes: "Per-user/month from iCAFFE rate card (edition × band). Independent of Export-Only by design.", active: true },
  // iCAFFE standard add-on rates (rate list, Nov 2026).
  { code: "IC10", name: "iCAFFE — OCR Document Processing Service", module: "iCAFFE Add-on Services", description: "OCR document processing, per page (pay-per-use)", pricingModel: "Per-transaction", unit: "Page", listPrice: 10, rateSource: "Flat", minMonthFloor: null, productId: "iCAFFE", notes: "₹10 per page, billed monthly on actual use", active: true },
  { code: "IC11", name: "iCAFFE — Automated IRN / DRN Generation Solution", module: "iCAFFE Add-on Services", description: "Automated IRN / DRN generation, per month", pricingModel: "SaaS Subscription", unit: "Month", listPrice: 3000, rateSource: "Flat", minMonthFloor: null, productId: "iCAFFE", notes: "₹3,000 + GST per month", active: true },
  { code: "IC12", name: "iCAFFE — CHA Licence Modification & Update", module: "iCAFFE Add-on Services", description: "Modification and update of the CHA licence in iCAFFE", pricingModel: "Implementation", unit: "Fixed", listPrice: 20000, rateSource: "Flat", minMonthFloor: null, productId: "iCAFFE", notes: "₹20,000, one-time", active: true },
  { code: "IC13", name: "iCAFFE — Additional Branch Registration & Integration", module: "iCAFFE Add-on Services", description: "Registration and integration of an additional branch", pricingModel: "Implementation", unit: "Branch", listPrice: 25000, rateSource: "Flat", minMonthFloor: null, productId: "iCAFFE", notes: "100% additional charges = ₹25,000 per additional branch, one-time", active: true },
  { code: "IC14", name: "iCAFFE — Self CHA IEC Integration", module: "iCAFFE Add-on Services", description: "Self CHA IEC integration with iCAFFE", pricingModel: "Implementation", unit: "Fixed", listPrice: 25000, rateSource: "Flat", minMonthFloor: null, productId: "iCAFFE", notes: "100% additional charges = ₹25,000, one-time", active: true },
];

// ── Pricing Bands (Pricing_Bands sheet) — rates intentionally blank ──
export const PRICING_BANDS = [
  { band: "0 – 150",  fromUsers: 0,   toUsers: 150,    ratePerUserMonth: null },
  { band: "151 – 250", fromUsers: 151, toUsers: 250,    ratePerUserMonth: null },
  { band: "251 – 350", fromUsers: 251, toUsers: 350,    ratePerUserMonth: null },
  { band: "350 +",    fromUsers: 351, toUsers: 999999, ratePerUserMonth: null },
];

// ── iCAFFE rate card (iCAFFE_RateCard sheet) ─────────────────────────
// Band thresholds (ascending) → band index 0…9; bandIndex = highest band
// whose bandFrom ≤ qty (qty < 5 maps to band 0, the "5 (Min)" band).
export const ICAFFE_BAND_FROM = [0, 6, 11, 16, 26, 36, 46, 61, 81, 111];
export const ICAFFE_BAND_LABELS = ["5 (Min)", "6-10", "11-15", "16-25", "26-35", "36-45", "46-60", "61-80", "81-110", "111+"];

// Section A — per-user/month matrix (rows = editions; cols align to ICAFFE_BAND_FROM).
export const ICAFFE_EDITIONS = [
  { name: "FULL Stack iCAFFE",       setupPerBranch: 25000, migration: 450000, rates: [3500, 3400, 3300, 3100, 3050, 3000, 2900, 2800, 2700, 2500] },
  { name: "EDI + Account",           setupPerBranch: 25000, migration: null,   rates: [3100, 3050, 3000, 2900, 2800, 2700, 2600, 2500, 2400, 2300] },
  { name: "EDI + Freight Forwarding", setupPerBranch: 25000, migration: null,  rates: [2800, 2750, 2700, 2600, 2500, 2400, 2300, 2200, 2100, 2000] },
  { name: "EDI + Billing",           setupPerBranch: 25000, migration: null,   rates: [2600, 2550, 2500, 2400, 2300, 2200, 2100, 2000, 1900, 1800] },
  { name: "EDI",                     setupPerBranch: 20000, migration: null,   rates: [2400, 2350, 2300, 2200, 2100, 2000, 1900, 1800, 1700, 1600] },
  { name: "EDI - Export Only",       setupPerBranch: 20000, migration: null,   rates: [2200, 2000, 1950, 1900, 1850, 1800, 1750, 1700, 1650, 1500] },
  { name: "EDI - Import Only",       setupPerBranch: 20000, migration: null,   rates: [2200, 2000, 1950, 1900, 1850, 1800, 1750, 1700, 1650, 1500] },
];

// Section B — plan presets (set Months + discountPct/prepayment on the quote).
export const ICAFFE_PLANS = {
  // Month-to-month subscription — no prepayment discount; billed monthly or
  // quarterly (cadence is invoicing only, it doesn't change the total).
  saasMonthly: { label: "SaaS Monthly", months: 12, prepaymentDiscountPct: 0, billingFrequency: "Monthly" },
  saasAdvance: { label: "SaaS Advance", months: 12, prepaymentDiscountPct: 10, billingFrequency: "Annual" },
  // OTP factor 0.55 ≈ 45% discount applied as discountPct on the 42-month value.
  otpArr: { label: "OTP + ARR (42-mo adv)", months: 42, otpFactor: 0.55, discountPct: 45, prebillingDiscPct: 10, arrPct: 25, griPct: 10, billingFrequency: "Annual" },
};

// Billing cadence options for recurring SaaS (invoicing schedule only).
export const BILLING_FREQUENCIES = ["Monthly", "Quarterly", "Half-Yearly", "Annual"];

// Customer segments for segment-based price lists (roadmap Phase 2b).
// "Commercial" is the default (the base list price); others can carry a
// per-product override in product.segmentPrices.
export const QUOTE_SEGMENTS = ["Commercial", "Government / PSU", "SME", "Enterprise"];

// Section C — VAS price list (informational; chargeable equivalents are AS04–AS10).
export const ICAFFE_VAS = [
  { service: "eAWB Charges", rate: 65, unit: "Per MAWB/HAWB" },
  { service: "OCR", rate: 10, unit: "Per Page" },
  { service: "Ocean Tracking", rate: 85, unit: "Per Container" },
  { service: "DMS", rate: 0.65, unit: "Per Page" },
  { service: "Data Storage", rate: 50, unit: "Per GB/Month" },
  { service: "Customisation", rate: 14000, unit: "Per Man-Day" },
];

// Section D — lump-sum / one-time setup tiers by branch count.
export const ICAFFE_LUMPSUM = {
  hansServer:   { lt3: 50000,  b3to8: 125000, gt8: 200000 },
  clientServer: { lt3: 100000, b3to8: 175000, gt8: 300000 },
  extraPerUser: 5500,
  migrationLogisys: 450000,
};

// ── Terms library (Terms_Library sheet) ──────────────────────────────
export const QUOTE_TERMS = [
  { key: "Validity", text: "This quotation is valid for 30 days from the date of issue." },
  { key: "Taxes", text: "GST as applicable (default 18%); any statutory variation will be charged at actuals." },
  { key: "Payment", text: "Recurring fees billed in advance; one-time charges as per agreed milestones." },
  { key: "Prepayment", text: "5% discount on annual prepayment, where opted." },
  { key: "Implementation", text: "Implementation timelines, scope and SLAs as per the signed agreement." },
  { key: "Support / AMC", text: "AMC commences post warranty/go-live as per agreement." },
  { key: "Confidentiality", text: "All information shared is confidential to Hans Infomatic Pvt. Ltd." },
  { key: "Exclusions", text: "Third-party licences, hardware, travel and infrastructure are excluded unless stated." },
];

// Built-in values that have since changed: a saved row that still holds the old
// value takes the new one (an admin's own value is kept). 9 Dec 2026: E-Annex
// Ultra AMC moves from flat to GRI 10% a year (10–15% without approval).
export const CATALOGUE_SUPERSEDED = {
  P18: { amcEscalationPct: 0, notes: "Multi-location 100% extra · ALR ₹10,000 per branch per year after 365 days" },
};

/** True when a saved price-row value is a built-in value that has since changed. */
export const isSupersededValue = (code, field, value) => {
  const old = CATALOGUE_SUPERSEDED[code];
  return !!old && field in old && old[field] === value;
};
