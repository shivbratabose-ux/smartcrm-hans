import { normProductKey } from './leadFieldDict.js';
import {
  ACT_TYPES, ACT_STATUS, CUST_TYPES, COUNTRIES, REGIONS, PRIORITIES,
  STAGES, STAGE_PROB, STAGE_COL, TICKET_TYPES, TICKET_STATUSES, CALL_TYPES, CALL_OBJECTIVES,
  CALL_OUTCOMES, VERTICALS, LEAD_SOURCES, LEAD_TEMPERATURES, BUSINESS_TYPES,
  STAFF_SIZES, CURRENT_SOFTWARE, PAIN_POINTS, BUDGET_RANGES, DECISION_MAKERS,
  DECISION_TIMELINES, OPP_PHASES, OPP_STAGES, FORECAST_CATS, OPP_SIZES,
  OPP_SOURCES, OPP_CONTACT_ROLES, LEAD_CONTACT_ROLES, LEAD_STAGES,
  BILL_TERMS, BILL_TYPES, WIN_REASONS, LOSS_REASONS, SUSPEND_REASONS,
  CONTACT_ROLES, CONTACT_DISPOSITIONS, CONTACT_DEPARTMENTS, CUSTOMER_TYPES,
  ESCALATION_LEVELS, AGEING_BUCKETS, COLLECTION_STATUSES, PAYMENT_MODES,
  CONTRACT_STATUSES, APPROVAL_CHAIN, CONTRACT_DOC_TYPES, QUOTE_STATUSES,
  TAX_TYPES, QUOTE_VALIDITY, COMM_TYPES, COMM_STATUSES, EVENT_TYPES,
  EVENT_STATUSES, HIERARCHY_LEVELS, UPDATE_CATEGORIES,
  SW_AGE, EVALUATION_STATUS, NEXT_STEPS, UPDATE_ATTACHMENT_TYPES,
  FILE_TYPES, STANDARD_TERMS, SLA_HOURS, UPLOAD_TYPES
} from './constants.js';

// Helper: convert a plain string list into master-item objects with ids
const mk = (prefix, arr) => (arr||[]).map((t,i)=>({id:`${prefix}${i+1}`,name:typeof t==="string"?t:t.name,...(typeof t==="object"?t:{})}));

// ═══════════════════════════════════════════════════════════════════
// SEED DATA — All transactional data cleared for production use.
// Only structural/config data (product catalog, org hierarchy,
// teams, masters) and blank form templates are retained.
// ═══════════════════════════════════════════════════════════════════
export const INIT_ACCOUNTS = [];
export const INIT_CONTACTS = [];
export const INIT_OPPS = [];
export const INIT_ACTIVITIES = [];
export const INIT_TICKETS = [];
export const INIT_NOTES = [];
export const INIT_FILES = [];

// ── Product Catalog with Sub-Products / Modules (structural — keep) ──
export const INIT_PRODUCT_CATALOG = [
  { id:"iCAFFE",       name:"iCAFFE",       color:"#2563EB", bg:"#EFF6FF", desc:"e-Sanchit / EDI / CHA Platform",
    modules:[
      {id:"m_ic1",name:"eSanchit Filing",   type:"Core",        desc:"ICEGATE eSanchit gateway for BE/TP filing"},
      {id:"m_ic2",name:"OCR Engine",        type:"Add-on",      desc:"AI-based document OCR extraction for invoices"},
      {id:"m_ic3",name:"Bulk Upload",       type:"Core",        desc:"Batch BE / transport permit bulk submission"},
      {id:"m_ic4",name:"Mobile App",        type:"Add-on",      desc:"Field agent mobile companion app (iOS & Android)"},
      {id:"m_ic5",name:"Ocean Tracking",    type:"Add-on",      desc:"Sea cargo real-time status and container tracking"},
      {id:"m_ic6",name:"EDI Integration",   type:"Integration", desc:"ICES 1.5 EDI direct connectivity"},
      {id:"m_ic7",name:"CHA Portal",        type:"Core",        desc:"Customs House Agent client-facing portal"},
    ]},
  { id:"WiseHandling", name:"WiseHandling", color:"#16A34A", bg:"#F0FDF4", desc:"Ground Handling Ops Management",
    modules:[
      {id:"m_wh1",name:"Flight Movement",   type:"Core",        desc:"AODB integration, flight schedule management"},
      {id:"m_wh2",name:"Passenger Ops",     type:"Core",        desc:"Check-in, boarding, PRM, IROP handling"},
      {id:"m_wh3",name:"Ramp & GSE",        type:"Core",        desc:"Ground support equipment scheduling and tracking"},
      {id:"m_wh4",name:"Staff Roster",      type:"Add-on",      desc:"Shift planning, duty rosters, attendance"},
      {id:"m_wh5",name:"Airline Billing",   type:"Core",        desc:"SGHA Annex B SLA tracking and billing"},
      {id:"m_wh6",name:"ACSA Integration",  type:"Integration", desc:"ACSA AODB and ISAGO compliance layer"},
      {id:"m_wh7",name:"Mobile Ramp App",   type:"Add-on",      desc:"Ramp agent mobile for real-time updates"},
    ]},
  { id:"WiseCargo",    name:"WiseCargo",    color:"#7C3AED", bg:"#F5F3FF", desc:"Air Cargo Management System",
    modules:[
      {id:"m_wc1",name:"AWB Management",    type:"Core",        desc:"Airway bill creation, amendment, tracking"},
      {id:"m_wc2",name:"DG Handling",       type:"Add-on",      desc:"Dangerous goods declaration and NOTOC"},
      {id:"m_wc3",name:"Cargo Terminal Ops",type:"Core",        desc:"Acceptance, build-up, breakdown workflows"},
      {id:"m_wc4",name:"Revenue Management",type:"Add-on",      desc:"Yield management and dynamic pricing"},
      {id:"m_wc5",name:"Claims Module",     type:"Add-on",      desc:"Cargo claims processing and settlement"},
      {id:"m_wc6",name:"Analytics Dashboard",type:"Analytics",  desc:"Cargo volume, revenue, and SLA dashboards"},
    ]},
  { id:"WiseCCS",      name:"WiseCCS",      color:"#D97706", bg:"#FFFBEB", desc:"Cargo Community System",
    modules:[
      {id:"m_cs1",name:"Community Hub",     type:"Core",        desc:"Multi-party cargo data exchange platform"},
      {id:"m_cs2",name:"Manifest Reconciliation",type:"Core",   desc:"Daily carrier vs CCS manifest reconciliation"},
      {id:"m_cs3",name:"Customs Interface", type:"Integration", desc:"Customs EDI submission and status tracking"},
      {id:"m_cs4",name:"Shipper Portal",    type:"Add-on",      desc:"Self-service shipper booking and tracking portal"},
    ]},
  { id:"WiseDox",      name:"WiseDox",      color:"#0D9488", bg:"#F0FDFA", desc:"Document & Compliance Management",
    modules:[
      {id:"m_wd1",name:"e-AWB Signing",     type:"Core",        desc:"Digital e-AWB with DocuSign integration"},
      {id:"m_wd2",name:"Doc Repository",    type:"Core",        desc:"Centralised document storage with versioning"},
      {id:"m_wd3",name:"Compliance Checks", type:"Core",        desc:"Automated regulatory compliance validation"},
      {id:"m_wd4",name:"Audit Trail",       type:"Add-on",      desc:"Full activity log for regulatory audits"},
    ]},
  { id:"WiseTrax",     name:"WiseTrax",     color:"#DC2626", bg:"#FEF2F2", desc:"Air Cargo Type-B Messaging Hub",
    modules:[
      {id:"m_wt1",name:"Type-B Gateway",    type:"Core",        desc:"SITA / ARINC Type-B message processing"},
      {id:"m_wt2",name:"IATA Messaging",    type:"Core",        desc:"FSU, FFM, FWB, AWR message handling"},
      {id:"m_wt3",name:"Routing Engine",    type:"Core",        desc:"Admin-configurable message routing rules"},
      {id:"m_wt4",name:"Monitoring Console",type:"Add-on",      desc:"Real-time message queue monitoring"},
      {id:"m_wt5",name:"API Connector",     type:"Integration", desc:"REST API bridge for modern system integration"},
    ]},
  // ── Product lines carried by the lead-capture field dictionary ──────
  // These ship with no modules on purpose: their qualifying questions are
  // already defined in leadFieldDict.js, but the module/pricing breakdown
  // is owned by each product's PM and gets filled in via Masters →
  // Product Catalogue. An empty modules[] still lets sales select the line
  // (the picker auto-sets noAddons), so nothing is blocked while it's empty.
  // `id` is the alias the field dictionary matches on (see normProductKey);
  // `name` is what sales sees on the chip.
  { id:"EANNEX",       name:"E-Annex Ultra", color:"#0EA5E9", bg:"#F0F9FF", desc:"ICEGATE Customs Filing — BE / SB",           modules:[] },
  // AMS (web-based Advanced Manifest System) — Cargomar pricing sheet. Price
  // rows AMS01–AMS04 in src/data/quotationMasters.js (ocean consol by slab).
  { id:"AMSOcean",     name:"AMS - Ocean Consol", color:"#0369A1", bg:"#F0F9FF", desc:"Ocean Consol Manifest Filing",         modules:[
      {id:"m_amo1", name:"One-time Registration",              type:"Core",    desc:"₹5,000 one time (covers Air and Ocean consol)", mrp:5000, unit:"One time", currency:"INR"},
      {id:"m_amo2", name:"Ocean Consol Filing (SCMTR), per HBL", type:"Core",    desc:"Slab on the month's HBL count: up to 200 ₹800 · 201–500 ₹700 · 501–699 ₹500 · 700 and above ₹400 (whole month at its slab's rate)", mrp:800, unit:"HBL", currency:"INR"},
      {id:"m_amo3", name:"CSN Odex Upload, per HBL / MBL",   type:"Core",    desc:"₹200 per HBL / MBL, on actual use", mrp:200, unit:"HBL/MBL", currency:"INR"},
      {id:"m_amo4", name:"CFS Request, per HBL / MBL",        type:"Core",    desc:"₹200 per HBL / MBL, on actual use", mrp:200, unit:"HBL/MBL", currency:"INR"},
      {id:"m_amo5", name:"Minimum monthly billing",           type:"Core",    desc:"₹1,500 a month minimum on Ocean Consol filing", mrp:1500, unit:"Month", currency:"INR"},
    ] },
  { id:"AMSAir",       name:"AMS - Air Consol",   color:"#0284C7", bg:"#F0F9FF", desc:"Air Consol Manifest Filing",           modules:[
      {id:"m_ama1", name:"One-time Registration",  type:"Core",    desc:"₹5,000 one time (covers Air and Ocean consol)", mrp:5000, unit:"One time", currency:"INR"},
      {id:"m_ama2", name:"Air Consol Filing, per HAWB", type:"Core",    desc:"₹30 per HAWB", mrp:30, unit:"HAWB", currency:"INR"},
    ] },
  { id:"AMSIGM",       name:"AMS - IGM-EGM Filing", color:"#075985", bg:"#F0F9FF", desc:"IGM / EGM Filing to Customs",        modules:[
      {id:"m_ami1", name:"Web IGM Filing, per flight",  type:"Core", desc:"₹185 per flight",  mrp:185, unit:"Flight", currency:"INR"},
      {id:"m_ami2", name:"Web EGM Filing, per flight",  type:"Core", desc:"₹185 per flight",  mrp:185, unit:"Flight", currency:"INR"},
      {id:"m_ami3", name:"EGM Generation",              type:"Core", desc:"₹100 per EGM",     mrp:100, unit:"EGM", currency:"INR"},
      {id:"m_ami4", name:"Physical Amendment (DEL)",    type:"Core", desc:"₹150 per IGM / EGM / MAWB / SB", mrp:150, unit:"Amendment", currency:"INR"},
      {id:"m_ami5", name:"FWB & FHL Filing",            type:"Core", desc:"₹10 per FWB / FHL", mrp:10, unit:"Message", currency:"INR"},
      {id:"m_ami6", name:"CTM Filing",                  type:"Core", desc:"₹150 per Cargo Transfer Manifest", mrp:150, unit:"Filing", currency:"INR"},
      {id:"m_ami7", name:"TP Filing",                   type:"Core", desc:"₹150 per Transshipment Permit", mrp:150, unit:"Filing", currency:"INR"},
    ] },
  { id:"WiseGSA",      name:"WiseGSA",      color:"#9333EA", bg:"#FAF5FF", desc:"GSA / Airline Representation Management",    modules:[] },
  { id:"WiseStox",     name:"WiseStox",     color:"#CA8A04", bg:"#FEFCE8", desc:"Warehouse & Inventory Management",           modules:[] },
  { id:"WiseFleet",    name:"WiseFleet",    color:"#EA580C", bg:"#FFF7ED", desc:"Fleet & Transport Management (TMS)",         modules:[] },
  { id:"WiseDo",       name:"WiseDo",       color:"#059669", bg:"#ECFDF5", desc:"Electronic Delivery Order",                  modules:[] },
  { id:"BagTrack",     name:"BagTrack",     color:"#DB2777", bg:"#FDF2F8", desc:"Baggage Tracking & Reconciliation",          modules:[] },
  // Named to match their existing price-book rows (P17 HRMS, P14 SmartCRM) so
  // the quotation catalogue dedupes them instead of listing the same product
  // twice. The ids stay distinct and are what the lead field dictionary
  // matches on, so their qualifying questions are unaffected.
  { id:"WiseHRMS",     name:"HRMS",         color:"#4F46E5", bg:"#EEF2FF", desc:"Human Resource Management System",           modules:[] },
  { id:"CRMExpert",    name:"SmartCRM",     color:"#0D9488", bg:"#F0FDFA", desc:"Sales & Customer Relationship Management",   modules:[] },
  { id:"VMS",          name:"VMS",          color:"#65A30D", bg:"#F7FEE7", desc:"Vehicle / Visitor Management System",        modules:[] },
  // Orbis One — freight forwarding & customs clearance. Plans are modules of
  // type "Plan" so a lead / deal records which plan the customer wants
  // (OrbisOne[Business]); pay-per-use services are "Add-on". Prices live in
  // the quotation price book (OB01–OB18, src/data/quotationMasters.js).
  { id:"OrbisOne",     name:"Orbis One",    color:"#BE185D", bg:"#FDF2F8", desc:"Freight Forwarding & Customs Clearance Platform",
    modules:[
      {id:"m_ob1", name:"Essential",    type:"Plan", desc:"₹2,999/user/month, min 5 users · jobs, AWB/BL/CAN/DO, normal EDI, billing & basic accounting, quotations, standard reports"},
      {id:"m_ob2", name:"Professional", type:"Plan", desc:"₹3,299/user/month, min 5 users · Essential + advanced accounting"},
      {id:"m_ob3", name:"Business",     type:"Plan", desc:"₹3,799/user/month, min 10 users · Professional + shipment planning, Quick Entry, Auto eSANCHIT, CB Saathi, CRM, event-based updates"},
      {id:"m_ob4", name:"Enterprise",   type:"Plan", desc:"₹4,199/user/month, min 20 users · Business + CCR, PGA compliance, AI compliance & duty check, CENTCOM, Orbis360, WMS, Transport"},
      {id:"m_ob11",name:"CB Saathi AI Document Reading", type:"Add-on", desc:"₹10 per page"},
      {id:"m_ob12",name:"Additional Cloud Storage",      type:"Add-on", desc:"₹500 per GB / month above allowance"},
      {id:"m_ob13",name:"e-Invoice Transmission",        type:"Add-on", desc:"₹4 per transmission to the GST portal"},
      {id:"m_ob14",name:"Ocean Container Tracking",      type:"Add-on", desc:"₹85 per container"},
      {id:"m_ob15",name:"eAWB Transmission",             type:"Add-on", desc:"₹80 per AWB"},
      {id:"m_ob16",name:"Air Import Consol Filing",      type:"Add-on", desc:"₹35 per transmission"},
      {id:"m_ob17",name:"Sea Import Consol Filing (SCMTR)", type:"Add-on", desc:"₹800 per transmission"},
      {id:"m_ob18",name:"SEZ Filing Services",           type:"Add-on", desc:"₹500 per user"},
    ]},
  // Orbis EDI — customs clearance EDI. Prices in the quotation price book
  // (OE01–OE17, src/data/quotationMasters.js).
  { id:"OrbisEDI",     name:"Orbis EDI",    color:"#0891B2", bg:"#ECFEFF", desc:"Customs Clearance EDI (Bill of Entry / Shipping Bill)",
    modules:[
      {id:"m_oe1", name:"EDI Essential",   type:"Plan", desc:"₹2,499/user/month, min 5 users · BoE & SB jobs, entry, checklists, filing & acknowledgement, standard EDI reports · 2 GB, 10 WhatsApp/mo"},
      {id:"m_oe2", name:"EDI Intelligent", type:"Plan", desc:"₹2,999/user/month, min 5 users · Essential + Quick Entry, Auto eSANCHIT, IRN/DRN, Duty Calculator, CCR, PGA compliance, AI checks · 5 GB, 100 WhatsApp/mo"},
      {id:"m_oe10",name:"SEZ Add-on",                    type:"Add-on", desc:"₹500 per user / month (EDI Intelligent only)"},
      {id:"m_oe11",name:"CB Saathi AI Document Reading", type:"Add-on", desc:"₹10 per page"},
      {id:"m_oe12",name:"Additional Cloud Storage",      type:"Add-on", desc:"₹500 per GB / month above allowance"},
      {id:"m_oe13",name:"e-Invoice Transmission",        type:"Add-on", desc:"₹4 per transmission to the GST portal"},
      {id:"m_oe14",name:"Ocean Container Tracking",      type:"Add-on", desc:"₹85 per container"},
      {id:"m_oe15",name:"eAWB Transmission",             type:"Add-on", desc:"₹80 per AWB"},
      {id:"m_oe16",name:"Air Import Consol Filing",      type:"Add-on", desc:"₹35 per transmission"},
      {id:"m_oe17",name:"Sea Import Consol Filing (SCMTR)", type:"Add-on", desc:"₹800 per transmission"},
    ]},
  // Billing module, Phase 1 (Nov 2026): products billed through SmartCRM that
  // had no catalogue entry. Prices are set in Masters → Billing / Pricing.
  { id:"AAIICMS",       name:"AAI ICMS",           color:"#0369A1", bg:"#F0F9FF", desc:"White-label cargo system for an airport authority", modules:[] },
  { id:"EAWBSolutions", name:"eAWB Solutions",     color:"#0E7490", bg:"#ECFEFF", desc:"Electronic air waybill transmission", modules:[] },
  { id:"SCMTRDesk",     name:"SCMTR Filing Desk",  color:"#9A3412", bg:"#FFF7ED", desc:"Managed SCMTR filing service", modules:[] },
  { id:"GateMgmt",      name:"Gate Management",    color:"#4D7C0F", bg:"#F7FEE7", desc:"Gate and vehicle movement management", modules:[] },
];

// ── Product-catalogue backfill ────────────────────────────────────────
// The catalogue is org data: it lives in localStorage and in the Supabase
// app_settings blob, and the cloud copy is authoritative. That means adding
// a product to INIT_PRODUCT_CATALOG above does NOT reach an org that has
// already saved a catalogue — their stored blob simply wins and the new
// product never appears in any picker.
//
// This merges any seed product the stored catalogue is missing, keyed on a
// normalised id/name so an admin who renamed "WiseDox" → "WiseDOX" doesn't
// get a duplicate. Stored entries are never touched: an admin's edits to
// colour, description, modules and lineManagerId all survive.
//
// CATALOG_RENAMES additionally corrects names we shipped and then changed.
// Renaming in the seed alone would not reach an org that already stored the
// old name — the same "cloud blob wins" trap this whole function exists for.
// Applied only when the stored name still matches the exact string we
// shipped, so an admin who has since renamed the product keeps their label.
const CATALOG_RENAMES = {
  // id → { from: name as shipped, to: name that dedupes against the price book }
  WiseHRMS:  { from: "WiseHRMS",   to: "HRMS" },
  CRMExpert: { from: "CRM Expert", to: "SmartCRM" },
};

export function mergeCatalogSeed(stored) {
  if (!Array.isArray(stored) || stored.length === 0) return INIT_PRODUCT_CATALOG;
  let renamed = false;
  const next = stored.map(p => {
    const r = p?.id && CATALOG_RENAMES[p.id];
    if (!r || p.name !== r.from) return p;
    renamed = true;
    return { ...p, name: r.to };
  });
  const seen = new Set();
  next.forEach(p => {
    if (p?.id)   seen.add(normProductKey(p.id));
    if (p?.name) seen.add(normProductKey(p.name));
  });
  const missing = INIT_PRODUCT_CATALOG.filter(
    p => !seen.has(normProductKey(p.id)) && !seen.has(normProductKey(p.name))
  );
  // A stored product with NO modules picks up the built-in list (e.g. AMS
  // pricing added Nov 2026). A product the org has given modules is untouched.
  let filled = false;
  const withModules = next.map(p => {
    if (!p?.id || (Array.isArray(p.modules) && p.modules.length)) return p;
    const seed = INIT_PRODUCT_CATALOG.find(s => s.id === p.id);
    if (!seed || !seed.modules?.length) return p;
    filled = true;
    return { ...p, modules: seed.modules.map(m => ({ ...m })) };
  });
  // Return the original array when nothing changed, so callers that diff on
  // identity (setCatalog → the debounced app_settings push) don't see a write.
  if (!renamed && !filled && missing.length === 0) return stored;
  return [...withModules, ...missing];
}

// ── Org Hierarchy: Market -> Company -> Division -> Country -> Branch -> Department (structural — keep) ──
export const INIT_ORG = {
  markets:[
    {id:"mk1",name:"South Asia",   region:"Asia",        head:"", notes:"India domestic + SAARC"},
    {id:"mk2",name:"Africa",       region:"Africa",      head:"", notes:"East & Southern Africa + North Africa"},
    {id:"mk3",name:"Middle East",  region:"MEA",         head:"", notes:"UAE, Qatar, Saudi Arabia"},
    {id:"mk4",name:"Rest of World",region:"Global",      head:"", notes:"Europe, Americas, Southeast Asia"},
  ],
  companies:[
    {id:"co1",name:"Hans Infomatic Pvt. Ltd.",marketId:"mk1",type:"Internal HQ",country:"India",   regNo:"U72900MH2018PTC308XXX"},
    {id:"co2",name:"MPC Marketing (Pty) Ltd.", marketId:"mk2",type:"Partner",    country:"South Africa",regNo:"MPC-ZA-2024"},
    {id:"co3",name:"Hans Infomatic DMCC",      marketId:"mk3",type:"Subsidiary", country:"UAE",    regNo:"DMCC-HANS-2025"},
  ],
  divisions:[
    {id:"dv1",name:"Aviation Products",  companyId:"co1",head:"",products:["WiseHandling","WiseCargo","WiseCCS","WiseTrax"]},
    {id:"dv2",name:"CHA & Logistics",    companyId:"co1",head:"",products:["iCAFFE","WiseDox"]},
    {id:"dv3",name:"Africa Business",    companyId:"co1",head:"",products:["WiseHandling","WiseCargo"]},
    {id:"dv4",name:"MPC Reseller Ops",   companyId:"co2",head:"",products:["WiseHandling"]},
    {id:"dv5",name:"Middle East Ops",    companyId:"co3",head:"",products:["WiseTrax","WiseCargo"]},
  ],
  branches:[
    {id:"br1",name:"Mumbai HQ",        divisionId:"dv1",city:"Mumbai",      country:"India",       type:"HQ",     address:"Andheri East, Mumbai 400069"},
    {id:"br2",name:"Delhi NCR Office", divisionId:"dv2",city:"New Delhi",   country:"India",       type:"Office", address:"Connaught Place, New Delhi 110001"},
    {id:"br3",name:"Cape Town Desk",   divisionId:"dv3",city:"Cape Town",   country:"South Africa",type:"Remote", address:"c/o MPC, 5 Sugarbird Lane, Tokai 7495"},
    {id:"br4",name:"Bangalore Office", divisionId:"dv2",city:"Bengaluru",   country:"India",       type:"Office", address:"Whitefield, Bengaluru 560066"},
    {id:"br5",name:"Dubai DMCC Office",divisionId:"dv5",city:"Dubai",       country:"UAE",         type:"Office", address:"DMCC Free Zone, Dubai"},
    {id:"br6",name:"Kolkata Office",   divisionId:"dv2",city:"Kolkata",     country:"India",       type:"Office", address:"Salt Lake, Kolkata 700091"},
  ],
  departments:[
    {id:"dep1",name:"Business Development", branchId:"br1",head:"",headcount:4},
    {id:"dep2",name:"Technology & Products",branchId:"br1",head:"",headcount:3},
    {id:"dep3",name:"Customer Support",     branchId:"br1",head:"",headcount:2},
    {id:"dep4",name:"Africa Sales",         branchId:"br3",head:"",headcount:1},
    {id:"dep5",name:"CHA Sales – North",    branchId:"br2",head:"",headcount:2},
    {id:"dep6",name:"CHA Sales – East",     branchId:"br6",head:"",headcount:1},
    {id:"dep7",name:"MEA Business",         branchId:"br5",head:"",headcount:1},
  ],
};

// Teams cleared for production — created by admin in the app
export const INIT_TEAMS = [];

// Masters – editable reference data (structural — keep)
// Grouped into Sales / Customer / Contact / Activity / Support / Finance / Org
// for a compact, tabbed Masters UI.
export const INIT_MASTERS = {
  // ── Sales ─────────────────────────────────────────────
  verticals:        mk("vert", VERTICALS),
  leadSources:      mk("lsrc", LEAD_SOURCES),
  leadTemperatures: mk("ltmp", LEAD_TEMPERATURES),
  leadStages:       (LEAD_STAGES||[]).map(s=>({id:`lst_${s.id}`, name:s.name, stage:s.stage, color:s.color})),
  oppPhases:        mk("oph", OPP_PHASES),
  oppStages:        (OPP_STAGES||[]).map(s=>({id:`ost_${s.id}`, name:s.name, phase:s.phase, probability:s.probability, color:s.color})),
  oppSources:       mk("osrc", OPP_SOURCES),
  oppSizes:         mk("osz", OPP_SIZES),
  forecastCats:     mk("fct", FORECAST_CATS),
  oppContactRoles:  mk("ocr", OPP_CONTACT_ROLES),
  leadContactRoles: mk("lcr", LEAD_CONTACT_ROLES),
  winReasons:       mk("wr", WIN_REASONS),
  lossReasons:      mk("lr", LOSS_REASONS),
  suspendReasons:   mk("sr", SUSPEND_REASONS),
  // Pipeline stages — editable via Masters → Sales → Pipeline Stages.
  // `kind` is the semantic role of the stage so downstream forecast / win-rate
  // logic can identify the closing stages even after a rename. Two kinds are
  // reserved as system stages: "won" and "lost". They can't be deleted (UI
  // prevents it) but can be renamed (e.g. "Won" → "Closed Won").
  stages: STAGES.map(s => ({
    id: `st${s}`,
    name: s,
    probability: STAGE_PROB[s] || 0,
    color: STAGE_COL[s] || "#94A3B8",
    kind: s === "Won" ? "won" : s === "Lost" ? "lost" : "open",
  })),
  evaluationStatus: mk("evs2", EVALUATION_STATUS),
  nextSteps:        mk("ns", NEXT_STEPS),

  // ── Customer / Account ────────────────────────────────
  customerTypes:    mk("ct", CUST_TYPES),
  customerLifecycle:mk("clc", CUSTOMER_TYPES),
  businessTypes:    mk("bt", BUSINESS_TYPES),
  staffSizes:       mk("ss", STAFF_SIZES),
  currentSoftware:  mk("csw", CURRENT_SOFTWARE),
  painPoints:       mk("pp", PAIN_POINTS),
  budgetRanges:     mk("br", BUDGET_RANGES),
  decisionMakers:   mk("dm", DECISION_MAKERS),
  decisionTimelines:mk("dtl", DECISION_TIMELINES),
  hierarchyLevels:  mk("hl", HIERARCHY_LEVELS),
  countries:        COUNTRIES.map((c,i)=>({id:`co${i+1}`,name:c,region:REGIONS[i%REGIONS.length]})),
  regions:          mk("rg", REGIONS),
  swAge:            mk("swa", SW_AGE),

  // ── Contact ───────────────────────────────────────────
  contactRoles:       mk("cr", CONTACT_ROLES),
  contactDispositions:mk("cd", CONTACT_DISPOSITIONS),
  contactDepartments: mk("cdep", CONTACT_DEPARTMENTS),

  // ── Activity / Calendar / Communication ──────────────
  activityTypes:    mk("at", ACT_TYPES),
  activityStatuses: mk("ast", ACT_STATUS),
  callTypes:        mk("clt", CALL_TYPES),
  callSubjects:     mk("cls", CALL_OBJECTIVES),
  callOutcomes:     mk("clo", CALL_OUTCOMES),
  eventTypes:       mk("evt", EVENT_TYPES),
  eventStatuses:    mk("evs", EVENT_STATUSES),
  commTypes:        mk("cm", COMM_TYPES),
  commStatuses:     mk("cms", COMM_STATUSES),
  updateCategories: mk("uc", UPDATE_CATEGORIES),
  updateAttachmentTypes: mk("uat", UPDATE_ATTACHMENT_TYPES),
  fileTypes:        mk("ft", FILE_TYPES),

  // ── Support ───────────────────────────────────────────
  ticketTypes:      mk("tt", TICKET_TYPES),
  ticketStatuses:   mk("ts", TICKET_STATUSES),
  priorities:       mk("pr", PRIORITIES),
  escalationLevels: mk("el", ESCALATION_LEVELS),
  // SLA hours are paired with priority names; "hours" is the resolution target
  slaHours:         Object.entries(SLA_HOURS).map(([name,hours],i)=>({id:`sla${i+1}`,name,hours})),

  // ── Finance / Contracts / Quotes ─────────────────────
  billTerms:        mk("blt", BILL_TERMS),
  billTypes:        mk("btp", BILL_TYPES),
  paymentModes:     mk("pm", PAYMENT_MODES),
  collectionStatuses:mk("cs", COLLECTION_STATUSES),
  ageingBuckets:    mk("ab", AGEING_BUCKETS),
  taxTypes:         mk("tx", TAX_TYPES),
  contractStatuses: mk("cst", CONTRACT_STATUSES),
  contractDocTypes: mk("cdt", CONTRACT_DOC_TYPES),
  approvalChain:    mk("ac", APPROVAL_CHAIN),
  quoteStatuses:    mk("qs", QUOTE_STATUSES),
  quoteValidity:    mk("qv", QUOTE_VALIDITY),
  standardTerms:    mk("stt", STANDARD_TERMS),

  // ── System / Bulk Upload ─────────────────────────────
  uploadTypes:      mk("upt", UPLOAD_TYPES),

  // ── Holidays & Admin days ────────────────────────────
  // [{id, date:"YYYY-MM-DD", name, type:"Holiday"|"Admin day"}]. Non-working
  // weekdays org-wide; excluded from the daily call target (Calendar → Team).
  holidays:         [],

  // Purposes offered for timed "Admin work" in Calendar → Mark leave.
  adminWorkTypes:   mk("awt", ["Preparing quotation / proposal", "Internal meeting", "Training", "Tender / RFP documentation",
                              "Customer documentation (PO, invoice, KYC)", "CRM data update / reporting", "Other"]),
};

// ── Blank form templates ──
export const BLANK_ACC={name:"",type:"",country:"India",city:"",website:"",segment:"Enterprise",status:"Prospect",products:[],productSelection:[],owner:"",doNotContact:"No",doNotContactReason:"",lastAgentFollowupAt:"",arrRevenue:0,potential:0,parentId:"",hierarchyLevel:"Parent Company",hierarchyPath:"",address:"",accountNo:"",erpAccountNo:"",state:"",pincode:"",legalName:"",pan:"",gstin:"",cin:"",taxTreatment:"Domestic",tdsApplicable:"No",poMandatory:"No",billingAddress:"",billingCity:"",billingState:"",billingPincode:"",billingCountry:"",primaryContact:"",primaryEmail:"",primaryPhone:"",billingContactName:"",billingContactEmail:"",financeContactEmail:"",paymentTerms:"Net 30",creditDays:30,currency:"INR",billingFrequency:"Annual",entityType:"Head Office",groupCode:"",territory:"",addresses:[]};
export const BLANK_ADDRESS={id:"",label:"Head Office",line1:"",city:"",state:"",country:"India",pincode:"",isPrimary:true,isBilling:true};
export const BLANK_CON={name:"",role:"",email:"",phone:"",accountId:"",addressId:"",primary:false,contactId:"",designation:"",department:"",departments:[],products:[],branches:[],countries:[],linkedOpps:[],city:"",state:"",country:"",pincode:"",alternateEmail:"",alternatePhone:"",linkedInUrl:"",decisionLevel:"",influence:"Medium",category:"",preferredContactMode:"Email",doNotContact:"No",emailVerified:false,emailOptOut:false,lastContactDate:"",source:""};
export const BLANK_OPP={oppNo:"",title:"",accountId:"",products:[],productSelection:[],stage:"Prospect",value:0,probability:10,owner:"u1",closeDate:"",country:"India",notes:"",source:"New Lead",primaryContactId:"",secondaryContactIds:[],hierarchyLevel:"Parent Company",leadId:"",contactRoles:[],sourceLeadIds:[],lob:"",dealSize:"Medium",forecastCat:"Pipeline",currency:"INR",competitors:"",lossReason:"",lossReasonSecondary:"",lostToCompetitor:"",lossImpactAreas:[],lossMgmtFeedback:"",lossImprovementNotes:"",lossClosedAt:"",upsellFlag:false,crossSellNotes:"",nextStep:"",decisionDate:"",budget:"",territory:"",campaignSource:"",createdDate:"",
  // ── Tender management (Phase 1): government/RFP bid metadata ──
  isTender:false,tenderNo:"",tenderAuthority:"",tenderDepartment:"",tenderPortal:"",tenderCategory:"",tenderState:"",
  preBidDate:"",techBidDate:"",finBidDate:"",submissionDate:"",
  emdAmount:0,emdValidity:"",pbgAmount:0,pbgValidity:"",
  eligibility:"",oemReqs:"",mandatoryReqs:"",
  // ── Bid qualification & approval (Phase 2) ──
  bidQualification:{},bidDecision:"",bidDecisionNotes:"",bidApprovalStatus:"Not Submitted",bidApprovalChain:[],
  // ── EMD/PBG register, pre-bid log, document repository (Phase 3) ──
  bidInstruments:[],preBidLog:[],tenderDocs:[]};

// ── Project Delivery (Phase 4) ──
export const BLANK_PROJECT={projectNo:"",name:"",accountId:"",oppId:"",contractId:"",owner:"u1",products:[],
  status:"Requirement Gathering",progress:0,startDate:"",goLiveTarget:"",goLiveActual:"",value:0,
  scope:"",deliverables:"",risks:"",notes:"",milestones:[],team:[],createdDate:""};
export const BLANK_ACT={title:"",type:"Call",status:"Planned",date:"",time:"",duration:30,accountId:"",contactId:"",oppId:"",owner:"u1",notes:"",outcome:"",files:[]};
export const BLANK_TKT={ticketNo:"",title:"",accountId:"",product:"iCAFFE",productSelection:[],type:"Bug / Glitch",priority:"Medium",status:"Open",assigned:"u7",description:"",sla:"",escalation:"L1 – Support Engineer",resolution:"",csat:0,category:"Technical",subCategory:"",reportedBy:"",reportedDate:"",resolvedDate:"",affectedModule:"",severity:"Medium",environment:"Production",workaround:"No",internalNotes:"",revisitDate:"",tags:""};
export const BLANK_LEAD={company:"",contact:"",email:"",phone:"",product:"",productSelection:[],productFields:{},vertical:"",region:"South Asia",source:"",stage:"MQL",assignedTo:"",assignedBy:"",assignedAt:"",assignmentHistory:[],notes:"",nextCall:"",score:50,createdDate:"",leadId:"",accountId:"",temperature:"",designation:"",noOfUsers:0,businessType:"",staffSize:"",branches:0,monthlyVolume:{airExp:"",airImp:"",seaTEU:"",customsEntries:""},currentSoftware:"",swAge:"",swSatisfaction:0,painPoints:[],budgetRange:"",decisionMaker:"",decisionTimeline:"",evaluatingOthers:"",nextStep:"",objections:"",contactIds:[],contactRoles:{},additionalProducts:[],estimatedValue:0,stageHistory:[],convertedOppIds:[],branch:"",location:"",department:"",addresses:[],salesTeam:[],country:"",state:"",city:"",companyWebsite:"",alternatePhone:"",alternateEmail:"",linkedInUrl:"",annualRevenue:0,campaignName:"",referredBy:"",expectedCloseDate:"",proposalSent:"No",demoScheduled:"No",competitorName:"",lastContactDate:"",duplicateOf:""};
export const BLANK_CALL_REPORT={leadName:"",company:"",marketingPerson:"",leadStage:"MQL",callType:"Telephone Call",product:"",productSelection:[],callDate:"",notes:"",nextCallDate:"",objective:"General Followup",outcome:"Completed",contactId:"",accountId:"",oppId:"",duration:15};
export const BLANK_CONTRACT={contractNo:"",title:"",accountId:"",oppId:"",product:"iCAFFE",productSelection:[],status:"Draft",startDate:"",endDate:"",value:0,billTerm:"Yearly",billType:"Renewals",approvalStage:"",terms:"",docType:"Contract",owner:"u1",poNumber:"",renewalDate:"",renewalType:"Manual",paymentTerms:"Net 30",currency:"INR",billingFrequency:"Annual",invoiceGenBasis:"Advance",griApplicable:"No",griPercentage:0,noOfUsers:0,noOfBranches:0,serviceStartDate:"",commercialModel:"Annual SaaS",autoRenewal:"No",warrantyMonths:0,goLiveDate:"",territory:"",signedDocUrl:"",eulaUrl:"",onboardingNotes:"",renewalNotifiedAt:""};
export const BLANK_COLLECTION={invoiceNo:"",accountId:"",contractId:"",invoiceDate:"",dueDate:"",billedAmount:0,collectedAmount:0,pendingAmount:0,status:"Current",paymentMode:"NEFT",paymentDate:"",remarks:"",owner:"u1",invoiceType:"Tax Invoice",product:"",currency:"INR",gstAmount:0,tdsAmount:0,netPayable:0,billPeriodFrom:"",billPeriodTo:"",agingBucket:"",followUpDate:"",chequeRef:"",approvedBy:""};
export const BLANK_TARGET={userId:"u1",period:"",product:"All",vertical:"",targetValue:0,achievedValue:0,targetDeals:0,achievedDeals:0,targetCalls:0,achievedCalls:0};

export const INIT_LEADS = [];
export const INIT_CALL_REPORTS = [];
export const INIT_CONTRACTS = [];
export const INIT_COLLECTIONS = [];
export const INIT_TARGETS = [];
export const INIT_PROJECTS = [];

export const BLANK_QUOTE={title:"",accountId:"",oppId:"",contactId:"",ccContactIds:[],product:"iCAFFE",productSelection:[],items:[],subtotal:0,taxType:"GST 18%",taxAmount:0,discount:0,total:0,status:"Draft",validity:"30 Days",version:1,isFinal:false,quoteFileUrl:"",approvalNotes:"",supersedesQuoteId:"",contractId:"",terms:"",owner:"u1",notes:"",createdDate:"",sentDate:"",expiryDate:"",approvalStatus:"Not Required",approvalRequestedAt:"",approvedBy:"",approvedAt:"",rejectedReason:"",acceptedDate:"",signedQuoteUrl:"",emailLog:[],lastReminderAt:"",changeLog:[],attachments:[],
  // ── Customer billing snapshot (taken at quote creation; editable on quote) ──
  currency:"INR",exchangeRate:1,legalName:"",billingAddressSnapshot:"",shippingAddressSnapshot:"",gstin:"",pan:"",taxTreatment:"",poMandatory:"",poNumber:"",paymentTerms:"",creditDays:0,billingContactName:"",billingContactEmail:"",financeContactEmail:"",
  // ── Place of Supply (drives intra-state CGST+SGST vs inter-state IGST split per line) ──
  // Empty = "use customer billing state" at line-recompute time. Setting it
  // explicitly here lets the rep override (e.g. ship-to differs from bill-to).
  placeOfSupply:"",
  // ── Sales / deal context (from Opportunity) ──
  territory:"",lob:"",dealSize:"",secondaryContactIds:[],contactRoles:[],sourceLeadId:"",
  // ── Sales narrative ──
  scope:"",assumptions:"",exclusions:"",deliverables:"",preparedBy:"",salesEngineer:"",coverLetter:""
};

// Change-log entry: pushed onto quote.changeLog[] whenever the quote is mutated.
// field=null is reserved for status / lifecycle transitions.
export const BLANK_CHANGE_ENTRY={id:"",at:"",by:"",field:"",from:"",to:"",note:""};
// Attachment entry: file metadata + URL. Storage is out of scope (link from Drive/SharePoint).
export const BLANK_ATTACHMENT={id:"",name:"",url:"",kind:"document",addedBy:"",addedAt:""};

// Approval thresholds: a quote needs manager approval before Send if either
// the discount % exceeds DISCOUNT_PCT_THRESHOLD or the total exceeds VALUE_THRESHOLD.
// Both numbers are intentionally generous defaults; tune per business.
export const QUOTE_APPROVAL_THRESHOLDS={discountPct:20,totalValue:500}; // total in same units as quote.total (Lakh / Cr / etc.)

// Email send-log entry: pushed onto quote.emailLog[] every time the quote is mailed.
// kind = "initial" | "reminder" | "manual" — used to drive the reminder cadence.
export const BLANK_EMAIL_LOG={id:"",sentAt:"",sentBy:"",to:"",cc:"",subject:"",kind:"initial"};

// Reminder cadence after a quote is Sent (and not yet Accepted / Rejected / Expired):
// fire follow-up nudges at these day offsets relative to sentDate.
export const QUOTE_REMINDER_OFFSETS=[7,14];
// Quote line item.
//   - mrp / unit / currency: snapshot from catalogue at time of "Add from Catalogue".
//     Stored on the line so a later master-rate edit doesn't silently rewrite
//     historical quote PDFs.
//   - discountType ("pct" | "abs"): whether discountValue is a % off MRP or an
//     absolute amount (in same currency as MRP).
//   - unitPrice: derived = mrp - discount (per unit). Stays editable so a sales
//     rep can override even after picking from the catalogue.
//   - amount: unitPrice * qty (taxable value before GST).
//   - productId / moduleId: cross-reference back to the catalogue master so the
//     PDF and approval flow can group lines by product.
//   - chargeName: SKU-style short code printed on the invoice (separate from
//     the long human description). Optional.
//   - exRate: line-level FX (foreign currency → INR). Defaults to 1.
//   - igstRate / cgstRate / sgstRate: per-line rates. Computed by the form
//     based on quote.placeOfSupply vs seller home state, but stored explicitly
//     on the line so the historic invoice survives later POS / rate changes.
//   - igstAmount / cgstAmount / sgstAmount / totalWithTax: derived; carried on
//     the line for stable PDF rendering.
export const BLANK_QUOTE_ITEM={
  description:"", qty:1, unitPrice:0, amount:0, unitCost:0,
  productId:"", moduleId:"", chargeName:"",
  mrp:0, unit:"", currency:"INR", exRate:1,
  discountType:"pct", discountValue:0,
  igstRate:0, igstAmount:0,
  cgstRate:0, cgstAmount:0,
  sgstRate:0, sgstAmount:0,
  totalWithTax:0,
  // ── Pricing-logic snapshot from Masters / Product Catalogue ──
  // These are NOT used for tax math today (POS still drives the GST split,
  // and quote-level taxType still picks the rate). They are carried on the
  // line so the PDF / contract generator / invoice scheduler can read the
  // module's intended commercial behaviour even if the catalog is later
  // edited. All fields are optional ("" / 0) when the module has no value
  // set — downstream code falls back to quote/contract defaults.
  licenseType:"",        // commercial framing — one of:
                         //   "SaaS Subscription"
                         //   "SaaS — Per User / Month" | "SaaS — Per User / Quarterly" | "SaaS — Per User / Yearly"
                         //   "Term License" | "Perpetual (OTD)" | "Perpetual + AMC"
  billingFrequency:"",   // "One-time" | "Monthly" | "Quarterly" | "Half-Yearly" | "Annual" | "Per-Transaction" | "Usage-based"
  pricingModel:"",       // "Flat" | "Per-Unit" | "Per-User" | "Per-Transaction" | "Tiered" | "Volume"
  hsnSac:"",             // HSN/SAC code for compliance on invoice/PDF
  setupFee:0,            // One-time onboarding fee (in module currency)
  griApplicable:"",      // "Yes" | "No"
  griPercentage:0,       // % YoY escalation when griApplicable="Yes"
  defaultTermMonths:0,   // Default contract term (12 / 24 / 36)
  minCommitment:0,       // Minimum revenue floor per period (in module currency)
};
export const BLANK_COMM_LOG={type:"Email Sent",subject:"",body:"",from:"",to:"",accountId:"",contactId:"",oppId:"",date:"",status:"Sent",owner:"u1"};
export const BLANK_EVENT={title:"",type:"Call",status:"Scheduled",date:"",time:"09:00",endTime:"09:30",accountId:"",contactId:"",oppId:"",owner:"u1",attendees:[],location:"",notes:"",reminderMin:15};

export const INIT_QUOTES = [];
export const INIT_COMM_LOGS = [];
export const INIT_EVENTS = [];

// ── Blank template for Internal Updates ──
export const BLANK_UPDATE = {
  id:"", updateId:"", title:"", description:"", category:"Announcement", priority:"Medium",
  tags:[], createdBy:"", createdAt:"", updatedAt:"",
  recipientMode:"org", recipientTeamIds:[], recipientUserIds:[],
  taggedUserIds:[], attachments:[], readStatus:{}, editHistory:[], archived:false,
};

export const INIT_UPDATES = [];

export const BLANK_INVOICE={
  invoiceNo:"", accountId:"", accountNo:"", contractNo:"",
  invoiceType:"Tax Invoice",
  billPeriodFrom:"", billPeriodTo:"",
  invoiceDate:"", dueDate:"",
  product:"iCAFFE", description:"",
  billedAmount:0, gstRate:18, gstAmount:0,
  tdsRate:0, tdsAmount:0, netPayable:0,
  currency:"INR",
  paymentTerms:"Net 30",
  status:"Draft",
  paymentDate:"", paymentRef:"",
  paymentMode:"NEFT",
  collectedAmount:0, pendingAmount:0,
  agingBucket:"",
  remarks:"", owner:"u1"
};
export const INIT_INVOICES = [];
