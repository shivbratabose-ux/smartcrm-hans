// Wording for the customer quotation (format approved Nov 2026, from the
// Orbis EDI Intelligent quotation DEL/SQ/0035/2627). Product- and plan-specific
// text lives here; anything not listed is derived from the price list and the
// Product Catalogue (lib/quotation/quoteDocument.js), never invented.
// OrbisOne wording follows the OrbisOne Quote Builder v2 workbook (7 Dec 2026);
// its plans, features and standard terms are in data/orbisQuote.js.
import { ORBIS_TERMS } from "./orbisQuote.js";

/** "Quarterly" → "quarterly", "Annual" → "annually": how a billing frequency reads after "billed". */
export const billedAdverb = (frequency) => ({ monthly: "monthly", quarterly: "quarterly", "half-yearly": "half-yearly", annual: "annually", annually: "annually" }[String(frequency || "Quarterly").trim().toLowerCase()] || String(frequency).trim().toLowerCase());
const daysOr = (v, fallback) => (Number(v) > 0 ? Math.round(Number(v)) : fallback);
/** How to pay: wire transfer for a customer outside India, else cheque / RTGS / NEFT at New Delhi. */
export const howToPay = (p = {}) => (p.international
  ? `International wire transfer (SWIFT) in ${p.currencyWord || "US dollars"} to the ${p.company} bank account shown on the invoice. All bank and transfer charges are borne by the customer. Fees once received are not refundable.`
  : `Account-payee cheque, RTGS or NEFT in favour of ${p.company}, payable at New Delhi. Fees once received are not refundable.`);

// About OrbisOne. `p` = { international, hosted }: outside India the customs wording is left out.
const orbisAbout = (edi) => (p = {}) => [
  edi
    ? "Orbis EDI is the customs clearance edition of OrbisOne, the AI-native freight management ERP from Hans Infomatic. Shipping bills and bills of entry are prepared, checked and filed with ICEGATE from the job, with documents, status and history kept on one record."
    : `OrbisOne is the AI-native freight management ERP from Hans Infomatic. ${p.international
      ? "Sales, operations, accounts and customer updates run on one shipment record, from the first enquiry to the final payment collected, so every detail is entered once."
      : "Sales, operations, customs, accounts and customer updates run on one shipment record, from the first enquiry to the last rupee collected, so every detail is entered once."}`,
  `Saathi, OrbisOne's AI agents, work alongside your team: they read documents, ${p.international ? "watch cut-offs, send shipment updates" : "check filings, watch cut-offs"} and keep receivables up to date. Your people approve every step, and every action is kept in the audit trail. ${p.hosted === false
    ? "This quotation is for deployment on your own servers."
    : "OrbisOne is delivered as a web-based SaaS service hosted by Hans Infomatic: there is no hardware to buy, and your team works from any modern browser."}`,
];

// Keyed by Product Catalogue id. `about`: paragraphs, or a function of the quote context returning them.
export const PRODUCT_CONTENT = {
  OrbisEDI: { brand: "OrbisOne", about: orbisAbout(true) },
  OrbisOne: { brand: "OrbisOne", about: orbisAbout(false) },
};

// AMS® (Advanced Manifest System): web-based filing services, billed on use.
const AMS_ABOUT = [
  "AMS® Version 2.0 is Hans Infomatic's web-based Advanced Manifest System for filing with Indian Customs (ICEGATE): IGM and EGM, consol manifests (air and ocean, including SCMTR), FWB and FHL messages, Cargo Transfer Manifests (CTM) and Transshipment Permits (TP).",
  "There is nothing to install: your team files from a browser, or sends the data and Hans staff enter it for you. Acknowledgements and status are kept with each filing.",
];
const AMS_SECTIONS = {
  implementation: () => [
    ["Implementation", "Immediate, once registration and the DSC details are received."],
    ["Data entry", "Done by Hans staff if the data is not received online."],
    ["Support", "Helpdesk from 9:30 am to 6:30 pm, Monday to Saturday, except public holidays."],
  ],
  payment: (p) => [
    p.hasOneTime && ["One-time charges", p.milestoneText || "Payable with the order."],
    ["Usage charges", "Invoiced by the 5th day of each month, on the jobs created in the previous month; payable in full by the 15th of the same month, as per the AMS® MSA."],
    ["Taxes and levies", "GST and government levies are charged extra. Other than TDS, no other deductions are allowed. Customs receipted charges, bank challans, penalties and levies are on the customer's account."],
    ["How to pay", `RTGS, NEFT or demand draft in favour of ${p.company}, payable at New Delhi.`],
  ].filter(Boolean),
  requirements: () => [
    ["DSC", "The Digital Signature Certificate of your authorised person, registered at ICEGATE, used only for your filings."],
    ["Users", "A recent browser (Chrome recommended) and a stable internet connection."],
    ["Server", "Not needed: AMS® is hosted by Hans Infomatic."],
  ],
};
for (const id of ["AMSOcean", "AMSAir", "AMSIGM"]) PRODUCT_CONTENT[id] = { brand: "AMS®", about: AMS_ABOUT, sections: AMS_SECTIONS };

// E-Annex Ultra: desktop software for customs brokers, sold as a licence per
// location (branch) with AMC from contract year 2. Wording from the E-Annex
// Ultra FAQ (Jan 2026) and the price list (P18, EA02–EA08).
const EANNEX_ABOUT = [
  "E-Annex Ultra is Hans Infomatic's desktop software for customs brokers and freight forwarders. It prepares and files Shipping Bills for exports and Bills of Entry for imports (home consumption, in-bond and ex-bond) with Indian Customs through ICEGATE, in line with the latest customs technical requirements.",
  "Job files and PDFs are signed with your Digital Signature Certificate. Data can be uploaded in bulk from Excel, MIS reports can be set to your needs, and an automatic backup protects your data.",
];
const EANNEX_SECTIONS = {
  // A services-only quote (reinstallation, CHA changes) has no installation or training.
  implementation: (p) => [
    p.hasLicence
      ? ["Installation", "On your server and client machines, by our support team, once the order and your CHA and ICEGATE details are received."]
      : ["Services", "Carried out by our support team once the order is received."],
    p.hasLicence && ["Training", "User guidance during installation, so your team can start filing straight away."],
    ["Support", "Technical support by phone and email, from 9:30 am to 6:30 pm, Monday to Saturday, except public holidays."],
  ].filter(Boolean),
  payment: (p) => [
    p.hasOneTime !== false && ["One-time charges", p.milestoneText || p.paymentTerms || "100% with the purchase order; installation starts on receipt."],
    ["How to pay", `Account-payee cheque, RTGS or NEFT in favour of ${p.company}, payable at New Delhi. Fees once received are not refundable.`],
  ].filter(Boolean),
  requirements: () => [
    ["Machines", "A server machine and a client machine for each user, on your office network, with licensed operating system software and an internet connection. Hardware and licences are not included in this quotation."],
    ["DSC", "The Digital Signature Certificate of your authorised person, registered at ICEGATE."],
  ],
};
PRODUCT_CONTENT.EANNEX = { brand: "E-Annex Ultra", about: EANNEX_ABOUT, sections: EANNEX_SECTIONS };

// WiseCargo®: air cargo management and revenue accounting for airlines, cargo
// terminal operators and freight stations, hosted by Hans or on the customer's
// servers. Wording from the WiseCargo quote template (quoteTemplates.js) and
// the WiseCargo® MSA & EULA (9 Dec 2026).
const WISECARGO_ABOUT = (p = {}) => [
  "WiseCargo® is Hans Infomatic's web-based air cargo management and revenue accounting system for airlines, cargo terminal operators and freight stations. It covers cargo booking, acceptance, warehouse and terminal operations through to delivery, with revenue accounting and IATA-standard messaging on the same records.",
  p.hosted === false
    ? "This quotation is for deployment on your own servers. WiseCargo® is built on Microsoft .NET and SQL Server, and your users work from a modern browser."
    : "WiseCargo® is delivered as a web-based service hosted by Hans Infomatic: there is no server to buy, and your users work from a modern browser.",
];
const WISECARGO_SECTIONS = {
  implementation: (p) => [
    ["Installation and go-live", `Within ${daysOr(p.goLiveDays, 20)} working days: ${p.hosted === false ? "installation on your servers, " : "set-up, "}configuration, upload of your airline tariffs and master data, and user acceptance sign-off by our onboarding team.`],
    ["User training", `${daysOr(p.trainingDays, 10)} days covering acceptance, operations and revenue accounting, at your premises${p.city ? ` in ${p.city}` : ""}, with training material.`],
    ...STANDARD_SECTIONS.implementation(p).slice(2),
  ],
  payment: (p) => STANDARD_SECTIONS.payment(p),
  requirements: (p) => [
    STANDARD_SECTIONS.requirements(p)[0],
    STANDARD_SECTIONS.requirements(p)[1],
    ["Interfaces", "For the interfaces quoted: your message network addresses (Type-B), your e-AWB and CASS participation, and your customs and other registrations, as listed in Schedule C of the WiseCargo® MSA."],
  ],
};

// WiseCCS®: the cargo community system, in three models (price rows CC05–CC11):
// TRS billed to the trade with a revenue share, hybrid, and SaaS without
// infrastructure. Wording from the WiseCCS quote template (quoteTemplates.js),
// the price rows and the WiseCCS® MSA & EULA (9 Dec 2026). `p` adds { hasTrade, hasHybrid }.
const WISECCS_ABOUT = (p = {}) => [
  "WiseCCS® is Hans Infomatic's web-based cargo community system: a neutral data exchange hub at the airport, through which airlines, ground handlers, customs brokers, freight forwarders and the terminal share cargo data and documents. It cuts manual work and speeds up cargo release.",
  p.hosted === false
    ? "This quotation is for WiseCCS® on infrastructure that you host and manage. Community users work from a modern browser."
    : "WiseCCS® is hosted by Hans Infomatic: there is no server to buy, and community users work from a modern browser.",
];
const WISECCS_SECTIONS = {
  implementation: (p) => [
    ["Onboarding and go-live", `Within ${daysOr(p.goLiveDays, 25)} working days: community onboarding, integration testing with the stakeholders at the terminal, and user acceptance sign-off.`],
    ["Training", `${daysOr(p.trainingDays, 8)} days at the terminal${p.city ? ` in ${p.city}` : ""}, covering the community portal, data exchange and analytics, for each stakeholder group, with training material.`],
    ["Support", p.hasTrade
      ? "24x7 support, included in the transaction-based model."
      : p.hasSubscription && !p.hasHybrid
        ? "L2/L3 application support and product maintenance, included in the subscription."
        : STANDARD_SECTIONS.implementation(p)[3][1]],
  ],
  payment: (p) => [
    p.hasOneTime && ["One-time charges", p.milestoneText || p.paymentTerms || "100% with the purchase order."],
    p.hasTrade && ["Charges to the trade", "Collected by Hans Infomatic from each user's pre-deposit account; nothing is invoiced to you for them."],
    p.hasTrade && ["Your revenue share", "Paid within 15 days of receipt of your invoice for each monthly statement."],
    p.hasHybrid && ["Monthly fees", "Invoiced monthly: the fixed fee with the month's adjustment for the transactions processed, payable within 30 days of the invoice."],
    p.hasSubscription && ["Subscription", `Billed ${billedAdverb(p.billing)} in advance, starting from go-live.`],
    (p.hasOneTime || p.hasHybrid || p.hasSubscription) && ["How to pay", howToPay(p)],
  ].filter(Boolean),
  requirements: (p) => [
    STANDARD_SECTIONS.requirements(p)[0],
    STANDARD_SECTIONS.requirements(p)[1],
    ["Interfaces", "For the interfaces quoted: access to your terminal systems, and your customs and message network registrations, as listed in Schedule C of the WiseCCS® MSA."],
  ],
};
const WISECCS_FEATURES = [
  "One neutral platform for airlines, ground handlers, customs brokers, freight forwarders and the terminal, with role-based access",
  "Customs integration (ICEGATE in India): pre-arrival data, IGM filing and out-of-charge notifications",
  "Customs broker and forwarder portal",
  "Airline and ground handler interfaces",
  "Type-B, XML, e-AWB and Cargo-IMP messaging, with conversion between formats",
  "Shipment status updates to the community",
  "Document digitisation",
  "Bank guarantee management",
  "Dwell time analytics by airline, forwarder, commodity and route",
  "Cargo release dashboards and SLA alerts",
  "Customs compliance reports and audit trails",
  "Community-wide MIS, exportable to Excel and PDF",
];
const WISECCS_PURPOSE = "A cargo community system at your terminal: one neutral platform for data exchange among all cargo stakeholders.";
const WISECCS_MODELS = {
  trs: { purpose: WISECCS_PURPOSE, features: WISECCS_FEATURES, extra: [["Model", "Transaction-based revenue sharing: billed by Hans Infomatic to the trade, with a revenue share to you"], ["Included", "Hosting on Hans cloud, onboarding, on-site training and 24x7 support"]] },
  hybrid: { purpose: WISECCS_PURPOSE, features: WISECCS_FEATURES, extra: [["Model", "Hybrid: a fixed monthly fee and a charge per transaction"], ["Included", "Hosting by Hans Infomatic and onboarding"]] },
  saas: { purpose: WISECCS_PURPOSE, features: WISECCS_FEATURES, extra: [["Model", "Subscription without infrastructure: a fixed monthly fee per terminal"], ["Included", "Software licence, L2/L3 application support and product maintenance; you host and manage the infrastructure"]] },
};

// WiseHandling® Enterprise: ground handling operations, sold two ways (price rows
// WH13–WH22): SaaS per flight (WH13), or a perpetual licence (WH14) with AMC from
// year 2 and hosting, map licence and security audits charged separately (WH20–WH22).
// Implementation and training are per station (WH15, WH16). `p` adds { hasLicence, hasUsage, hasPerFlight }.
const WISEHANDLING_ABOUT = (p = {}) => [
  "WiseHandling® is Hans Infomatic's ground handling operations system for ground handling agents, airlines and airport operators. It brings flight operations and turnaround tasks, ground support equipment (GSE) and vehicles, manpower planning, and safety and quality into one web-based platform, with a mobile app for ground staff.",
  p.hasLicence
    ? `This quotation is for a perpetual enterprise licence of WiseHandling® for your own operations, with annual maintenance (AMC) from year 2. ${p.hosted === false ? "It runs on infrastructure that you host and manage." : "Hans Infomatic hosts it on a MeitY-empanelled cloud (DC + DR), charged separately below."}`
    : "This quotation is for WiseHandling® as a service, charged per flight handled. Hosting on a MeitY-empanelled cloud (DC + DR), support, upgrades, the airside map licence and security audits are included.",
];
const WISEHANDLING_SECTIONS = {
  implementation: (p) => [
    ["Roll-out", "Phased, station by station: a pilot station first, then the metro stations, then the rest. Deployment, testing and commissioning are quoted per station."],
    ["Training", "Train-the-trainer at each station quoted, with user manuals, e-learning and change management support."],
    ["Configuration", "Masters, airside maps and geofences set up as quoted. Further changes after go-live are quoted as change requests."],
    ["Support", p.hasLicence
      ? "In year 1 under warranty, and from year 2 under the annual maintenance (AMC), at the support levels set out in the agreement."
      : "24x7 L1/L2 support, upgrades and statutory changes, included in the per-flight charge."],
  ],
  payment: (p) => [
    p.hasOneTime && ["One-time charges", p.milestoneText || p.paymentTerms || "50% with the purchase order, 50% on go-live."],
    p.hasPerFlight && ["Per-flight charges", "Invoiced monthly in arrears on the flights handled in the month, payable within 30 days of the invoice."],
    p.hasUsage && !p.hasPerFlight && ["Variable charges", "Invoiced monthly in arrears on actual use at the rates above, payable within 30 days of the invoice."],
    p.hasSubscription && ["Recurring charges", `Billed ${billedAdverb(p.billing)} in advance, starting from go-live.`],
    p.hasLicence && ["Annual maintenance (AMC)", "Billed annually in advance, from year 2."],
    ["How to pay", howToPay(p)],
  ].filter(Boolean),
  requirements: (p) => [
    STANDARD_SECTIONS.requirements(p)[0],
    STANDARD_SECTIONS.requirements(p)[1],
    ["Ground staff", "Smartphones or tablets with mobile data for staff using the mobile app. GSE trackers, SIM plans and their installation are quoted separately."],
  ],
};
const WISEHANDLING_FEATURES = [
  "Flight schedule, planning and allocation, with operations recorded and closed for each flight",
  "Turnaround tasks for each flight, monitored as they happen",
  "GSE and vehicles: inventory, status checklists, maintenance, tracking and allocation",
  "Manpower planning: employee records, shifts, roster groups, attendance and breath-analyser tests",
  "Training: courses, allocation, reminders and status for each employee",
  "Safety and quality",
  "MIS and real-time operational dashboards",
  "Alerts",
  "Audit trail",
  "Mobile app for ground staff",
];
const WISEHANDLING_PURPOSE = "Ground handling operations at all your stations, on one platform.";

// Keyed by price-row code: { purpose, extra: [[label, value]], features, featureNote }.
// `features` replaces the list derived from the row's description.
// OrbisOne and Orbis EDI plans are not listed here: their content comes from
// data/orbisQuote.js (lib/quotation/orbisRules.js → orbisPlanContent), because
// it depends on where the customer is.
export const PLAN_CONTENT = {
  P18: {
    purpose: "Preparation and filing of Shipping Bills and Bills of Entry with Indian Customs (ICEGATE).",
    extra: [["Licence", "Per location (branch), for up to 1+4 users"]],
    features: ["Shipping Bills (export)", "Bills of Entry: home consumption, in-bond and ex-bond", "Direct filing with ICEGATE", "Digital signing of job files and PDFs", "Bulk upload from Excel", "MIS reports, customisable", "Automatic backup"],
  },
  // WiseCargo: features from the WiseCargo quote template (quoteTemplates.js).
  P06: {
    purpose: "Air cargo acceptance, warehouse and terminal operations, messaging and revenue accounting.",
    extra: [["Licence", "Per site (airport, terminal or warehouse)"]],
    features: [
      "Air waybill lifecycle, from booking and issuance to delivery, with e-AWB",
      "Dangerous goods acceptance (IATA DGR) and NOTOC",
      "Warehouse receipt, screening, storage location and delivery",
      "ULD build-up, loading, offloading and reconciliation",
      "Flight manifest and load planning",
      "Import consol and breakdown, with delivery orders",
      "Type-B message processing",
      "AWB revenue accounting with airline tariffs (general, specific commodity and class rates)",
      "Interline prorate, billing and CASS settlement",
      "GSA and agent commission",
      "MIS and financial dashboards, exportable to Excel and PDF",
    ],
  },
};

/** Footnote on every quotation. `p` = { company, customer }. */
export const CONFIDENTIAL_NOTE = (p) => `Confidential. This quotation, including its prices, rates, discounts, product scope, plan details and terms, is confidential and proprietary information of ${p.company}, shared only with ${p.customer || "the addressee"} to evaluate this proposal. Please do not disclose, copy, publish or forward it, in whole or in part, to any third party (including other vendors, consultants or competitors) without our prior written consent, except to your own employees and advisers who need to know it for this evaluation and are bound by confidentiality obligations no less strict than these. If you have received it in error, please let us know and delete it. These obligations continue whether or not an order is placed, in line with the confidentiality clause of the governing terms.`;

/** Standard sections, used unless a product overrides them. `p` = { product, customer, validUntil, hosted, billing, company, city, goLiveDays, trainingDays }. */
export const STANDARD_SECTIONS = {
  implementation: (p) => [
    ["Installation and go-live", `Within ${daysOr(p.goLiveDays, 15)} working days: set-up, help with migrating master data, configuration and user acceptance sign-off by our onboarding team.`],
    ["User training", `${daysOr(p.trainingDays, 10)} days of structured training, 2 hours a day, at your premises${p.city ? ` in ${p.city}` : ""}, covering your users, with training material.`],
    ["Other locations", "Training at other branches can be arranged; travel and stay are charged at actuals by mutual agreement."],
    ["Support", "Helpdesk from 9:30 am to 6:30 pm, Monday to Saturday, except public holidays. Priority support with a named representative is available as an option."],
  ],
  payment: (p) => [
    p.hasOneTime !== false && ["One-time charges", p.milestoneText || p.paymentTerms || "50% with the purchase order; set-up starts on receipt. 50% on go-live and user acceptance sign-off."],
    p.hasSubscription && ["Subscription", `Billed ${billedAdverb(p.billing)} in advance, starting from go-live.`],
    ["How to pay", howToPay(p)],
  ].filter(Boolean),
  requirements: (p) => [
    ["Users", "Windows 10 or 11, or a recent macOS; Chrome (recommended), Edge or Firefox; at least 8 GB RAM and an Intel Core i3 or equivalent; screen 1366 x 768 or higher; a stable broadband connection (5 Mbps leased line recommended for offices)."],
    ["Server", p.hosted
      ? `Not needed: ${p.product} is hosted by Hans Infomatic.`
      : "Hosted on your own servers: Windows Server 2019 or later (licensed), IIS 10 or later with .NET Framework 4.5+, Microsoft SQL Server 2019 or later, and a leased line of at least 10 Mbps. Hardware and licensed software are not included in this quotation."],
  ],
  terms: (p) => [
    ["Intellectual property", `${p.product}, including any customisation, remains the property of ${p.company} You receive a non-exclusive, non-transferable right to use it as set out in this quotation.`],
    ["Master data", "Master data such as airlines, airports, countries, cities and customs codes is maintained with care, but please cross-check it against authorised published sources. Hans Infomatic is not liable for loss caused by errors in such data."],
    ["Confidentiality", "The contents of this quotation are confidential and may not be shared with third parties without written consent. A separate NDA will be signed."],
    ["Your data", "Your data stays yours. On request, or when the contract ends, we hand it over in database and PDF format, and then delete it securely. Keeping data after the contract ends is charged at 500 rupees per GB per month."],
    ["Continuity", "If fees remain unpaid, the service is suspended. Hans Infomatic is not liable for business loss arising from the suspension."],
    ["Assumptions", "You provide a stable internet connection, compatible devices and any licensed software needed, give access to master data for migration, and own any third-party integration not quoted here. On-site training is confirmed at least four weeks in advance."],
    ["Validity", `This quotation is valid until ${p.validUntil}. Disputes are subject to the jurisdiction of the courts of Delhi, India.`],
  ],
};

// OrbisOne and Orbis EDI: as the standard sections, with the quote's own
// go-live and training days, 100% of the one-time charges with the order,
// wire transfer for a customer outside India, and the self-hosted server need.
// `p` adds { productId, international, currencyWord }.
const ORBIS_SECTIONS = {
  implementation: (p) => [
    ["Installation and go-live", `Within ${daysOr(p.goLiveDays, ORBIS_TERMS.goLiveDays)} working days: set-up, help with migrating master data, configuration and user acceptance sign-off by our onboarding team.`],
    ["User training", `${daysOr(p.trainingDays, ORBIS_TERMS.trainingDays)} days of structured training, 2 hours a day, at your premises${p.city ? ` in ${p.city}` : ""}, covering ${p.productId === "OrbisEDI" ? "customs users" : p.international ? "operations and accounts users" : "customs, operations and accounts users"}, with training material.`],
    ...STANDARD_SECTIONS.implementation(p).slice(2),
  ],
  payment: (p) => [
    p.hasOneTime !== false && ["One-time charges", p.milestoneText || p.paymentTerms || "100% with the purchase order; set-up starts on receipt."],
    p.hasSubscription && ["Subscription", `Billed ${billedAdverb(p.billing)} in advance, starting from go-live.`],
    ["How to pay", howToPay(p)],
  ].filter(Boolean),
  requirements: (p) => [
    STANDARD_SECTIONS.requirements(p)[0],
    ["Server", p.hosted
      ? `Not needed: ${p.product} is hosted by Hans Infomatic.`
      : "Windows Server 2019 or later and SQL Server 2019 or later (Standard or Web), IIS 10 and .NET Framework 4.5 or later, at least 64 GB RAM and a quad-core Xeon processor, two static IP addresses and a 20 Mbps leased line. All software must be original and licensed."],
  ],
};
for (const id of ["OrbisOne", "OrbisEDI"]) PRODUCT_CONTENT[id].sections = ORBIS_SECTIONS;
// planName: the quotation's plan is the product, not one terminal's price row.
PRODUCT_CONTENT.WiseCCS = { brand: "WiseCCS®", planName: "WiseCCS®", about: WISECCS_ABOUT, sections: WISECCS_SECTIONS };
for (const [code, model] of [["CC05", "trs"], ["CC06", "trs"], ["CC07", "trs"], ["CC08", "hybrid"], ["CC09", "hybrid"], ["CC10", "saas"], ["CC11", "saas"]]) PLAN_CONTENT[code] = WISECCS_MODELS[model];
PRODUCT_CONTENT.WiseHandling = { brand: "WiseHandling®", planName: "WiseHandling® Enterprise", about: WISEHANDLING_ABOUT, sections: WISEHANDLING_SECTIONS, noDsc: true, demoOn: "your own flights" };
PLAN_CONTENT.WH13 = { purpose: WISEHANDLING_PURPOSE, features: WISEHANDLING_FEATURES, extra: [
  ["Model", "Software as a service: a charge per flight handled, billed monthly in arrears"],
  ["Included", "All modules; unlimited users and stations; hosting on a MeitY-empanelled cloud (DC + DR); 24x7 L1/L2 support; upgrades and statutory changes; the airside map licence and yearly security audits"],
] };
PLAN_CONTENT.WH14 = { purpose: WISEHANDLING_PURPOSE, features: WISEHANDLING_FEATURES, extra: [
  ["Model", "Perpetual enterprise licence, non-exclusive and non-transferable, for your own operations"],
  ["Included", "All modules; no limit on users, stations or flights; warranty in year 1"],
  ["Annual maintenance", "From year 2, as shown under the prices"],
] };
// noDsc: no "DSC server licence: not applicable" row (WiseCargo does not sign ICEGATE filings).
PRODUCT_CONTENT.WiseCargo = { brand: "WiseCargo®", about: WISECARGO_ABOUT, sections: WISECARGO_SECTIONS, noDsc: true };
