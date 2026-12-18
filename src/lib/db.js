// ═══════════════════════════════════════════════════════════════════
// SmartCRM Data Service Layer
// Abstracts Supabase calls — falls back to localStorage when not configured
// ═══════════════════════════════════════════════════════════════════
import { supabase, isSupabaseConfigured } from "./supabase";
import { loadState, saveState } from "../utils/helpers";

// Only log in development — never expose DB internals to prod console
const dbLog = import.meta.env.DEV
  ? (level, ...args) => console[level](...args)
  : () => {};

// ── Table name mapping (camelCase → snake_case) ──
const TABLE_MAP = {
  accounts:    "accounts",
  contacts:    "contacts",
  leads:       "leads",
  opps:        "opportunities",
  activities:  "activities",
  callReports: "call_reports",
  tickets:     "tickets",
  contracts:   "contracts",
  collections: "collections",
  targets:     "targets",
  quotes:      "quotations",
  commLogs:    "comm_logs",
  events:      "events",
  notes:       "notes",
  files:       "files",
  users:       "users",
  projects:    "projects",
  updates:     "updates",
};

// ── Per-module field aliases ──
// Some app fields map to differently-named DB columns on a single table.
// The `leads` table only has an `owner` column (not `assigned_to`), and the
// RLS policy keys off `owner`. Without this alias, every lead.assignedTo
// write either fails (column not found) or saves owner=null, making rows
// invisible to non-global roles via RLS — i.e. "I can't see my team's leads".
const MODULE_ALIASES = {
  leads: {
    // `contact` is the legacy primary-contact-name field still used throughout
    // the Leads UI, but the DB column is `contact_name`. Without this alias
    // every lead insert/update threw "Could not find the 'contact' column" —
    // the schema-heal path would strip it, but then the name was never
    // persisted, so reloading from cloud silently dropped the Primary Contact.
    toSnake: { assignedTo: "owner", contact: "contact_name" },
    toCamel: { owner: "assignedTo", contact_name: "contact" },
  },
};

// ── DB columns typed as TEXT[] ──
// Postgres rejects strings for array columns ("malformed array literal:
// 'a;b;c'", SQLSTATE 22P02 → PostgREST 400). CSV bulk uploads regularly
// land semicolon/comma-joined strings into these fields (Papa.parse
// returns the raw cell text); without coercion every retry-insert
// loops forever with the same 400 and the lead never reaches the cloud
// — which is exactly the Edge-vs-Chrome 45-leads bug.
// Coerce string → split-by-comma/semicolon array on the way out so
// the value matches the column type. List is in *snake_case*
// (post-toSnake), and intentionally narrow — only columns we know are
// TEXT[] in supabase/schema.sql. JSONB columns aren't on this list
// because Postgres JSONB accepts any JSON value (strings included).
const TEXT_ARRAY_COLUMNS = new Set([
  // accounts, contracts
  "products",
  // contacts
  "departments", "branches", "countries", "linked_opps",
  // leads
  "pain_points", "contact_ids", "converted_opp_ids",
  "additional_products", "sales_team",
  // opportunities
  "secondary_contact_ids", "source_lead_ids", "loss_impact_areas",
  // quotations
  "terms", "cc_contact_ids",
  // events
  "attendees",
  // call_reports (add_call_report_participants_v1.sql)
  "participant_ids",
]);

// Normalise any value into a TEXT[]-safe string array. Postgres rejects a
// TEXT[] column with "malformed array literal" / "expected JSON array" for a
// non-array (or an array whose elements aren't text), so we coerce element
// types too: objects → JSON string, primitives → String, null → "".
const toArrElem = (x) => x == null ? "" : (typeof x === "string" ? x : (typeof x === "object" ? JSON.stringify(x) : String(x)));
const coerceToTextArray = (v) => {
  if (Array.isArray(v)) return v.map(toArrElem);
  if (v == null) return [];
  if (typeof v === "string") {
    const trimmed = v.trim();
    if (trimmed === "") return [];
    return trimmed.split(/;/).map(s => s.trim()).filter(Boolean);
  }
  // numbers / booleans / objects: wrap as a single-element array so we don't 400.
  return [toArrElem(v)];
};

// ── DB columns typed as INTEGER / NUMERIC ──
// Postgres rejects empty strings for numeric types ("invalid input syntax
// for type numeric: ''", SQLSTATE 22P02 → PostgREST 400). CSV bulk uploads
// regularly leave numeric cells empty; Papa.parse returns "" for those, and
// the spread `{...BLANK_LEAD, ...r}` lets the empty-string CSV value
// overwrite BLANK_LEAD's numeric default. Every retry-insert then loops
// forever with the same 400 — this is the second tier of stuck-leads bug
// after the TEXT[] fix (first tier was 22P02 on TEXT[] columns; this one
// is 22P02 on NUMERIC columns, same SQLSTATE different cause).
// Coerce non-numbers (especially "" and null) → 0 so the column gets a
// sensible default value matching the schema's `DEFAULT 0` intent.
const NUMERIC_COLUMNS = new Set([
  // accounts
  "arr_revenue", "potential", "credit_days",
  // leads
  "score", "no_of_users", "branches", "sw_satisfaction",
  "estimated_value", "annual_revenue",
  // opportunities
  "value", "probability",
  // tickets (csat added in add_missing_account_contact_ticket_fields_v1.sql)
  "csat",
  // contracts
  "gri_percentage", "no_of_branches", "warranty_months",
  // collections
  "billed_amount", "collected_amount", "pending_amount",
  "gst_amount", "tds_amount", "net_payable",
  // targets
  "target_value", "achieved_value",
  "target_deals", "achieved_deals",
  "target_calls", "achieved_calls",
  // quotations
  "subtotal", "tax_rate", "tax_amount", "total", "discount",
  "version", "exchange_rate",
  // events
  "reminder_min",
]);

const coerceToNumber = (v) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (v === "" || v == null) return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

// Coerce DD-MM-YYYY / DD/MM/YYYY / MM-DD-YYYY to YYYY-MM-DD.
// Postgres rejects "30-05-2026" with SQLSTATE 22008 ("date/time field
// value out of range") because it treats the leading 30 as the month.
// Reps in India + sales-collateral CSVs routinely use the local format,
// so silently fixing it at the serialisation boundary saves a manual
// re-edit per row. ISO-shaped strings (YYYY-MM-DD or with timestamp T)
// pass through untouched. Anything we can't recognise is returned as-is
// so Postgres surfaces a clear error instead of us masking it.
const coerceToDate = (v) => {
  if (v == null || v === "") return null;
  if (typeof v !== "string") return v;
  const s = v.trim();
  if (!s) return null;
  // Already YYYY-MM-DD (or with T timestamp suffix) — leave alone.
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s;
  // DD-MM-YYYY / DD/MM/YYYY / MM-DD-YYYY → YYYY-MM-DD. Pads single-digit day/month.
  const m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (m) {
    const p1 = parseInt(m[1], 10);
    const p2 = parseInt(m[2], 10);
    let dd, mm;
    if (p1 > 12) {
      // Unambiguously DD-MM-YYYY
      dd = m[1].padStart(2, "0");
      mm = m[2].padStart(2, "0");
    } else if (p2 > 12) {
      // Unambiguously MM-DD-YYYY
      dd = m[2].padStart(2, "0");
      mm = m[1].padStart(2, "0");
    } else {
      // Ambiguous (e.g. 05-12-2026): default to Indian convention DD-MM-YYYY
      dd = m[1].padStart(2, "0");
      mm = m[2].padStart(2, "0");
    }
    return `${m[3]}-${mm}-${dd}`;
  }
  return s;
};

// ── DB columns typed as DATE/TIMESTAMP ──
// Postgres rejects empty strings for these types ("invalid input syntax for
// type date"). The BLANK_* templates initialize every date field as "", so
// without coercion the first insert/update always fails. Coerce "" → null
// before the write hits Supabase. List is in *snake_case* (post-toSnake).
const DATE_COLUMNS = new Set([
  // Bare `date` column is used by activities, comm_logs, events tables —
  // BLANK_ACT/BLANK_COMM_LOG/BLANK_EVENT all init `date:""`, so editing a
  // record with a blank date would still throw the empty-string error.
  "date", "time",
  "close_date", "call_date", "next_call_date", "invoice_date", "due_date",
  "created_date", "start_date", "end_date", "join_date", "sent_date",
  "expiry_date", "next_call", "call_time", "followup_due", "converted_date",
  "expected_close_date", "last_contact_date", "payment_date", "renewal_date",
  "service_start_date", "go_live_date", "accepted_date", "decision_date",
  "reported_date", "resolved_date", "revisit_date", "approval_requested_at",
  "approved_at", "last_reminder_at", "temp_password_expires_at",
  "renewal_notified_at", "loss_closed_at", "deleted_at", "created_at",
  "updated_at", "uploaded_at", "assigned_at",
  // Opp / Contract / Collection (add_missing_opp_contract_collection_fields_v1.sql)
  "follow_up_date", "bill_period_from", "bill_period_to",
  // Tender bid-calendar dates (add_tender_fields_v1.sql)
  "pre_bid_date", "tech_bid_date", "fin_bid_date", "submission_date",
  "emd_validity", "pbg_validity",
  // Project delivery dates (add_projects_v1.sql)
  "go_live_target", "go_live_actual",
]);

// ── DB columns typed as foreign keys ──
// Postgres rejects an empty string against an FK constraint ("insert or
// update on table X violates foreign key constraint X_Y_fkey") because
// "" isn't a valid id in the parent table. NULL is allowed (FK skipped),
// so we coerce empty FK values to NULL at the serialisation boundary.
//
// Hit on the first attempt to bulk-upload 2,929 customers with empty
// owner cells — every row failed with accounts_owner_fkey. Same gate
// applies to parent_id / account_id / contact_id / opp_id / lead_id and
// any other id-shaped column we introduce.
const FK_COLUMNS = new Set([
  "owner", "assigned",
  "parent_id", "account_id", "contact_id", "opp_id", "lead_id",
  "contract_id", "address_id", "primary_contact_id",
  "auth_user_id", "reports_to",
]);

// ── Field mapping: JS camelCase ↔ DB snake_case ──
const toSnake = (obj, module) => {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return obj;
  const map = {
    accountId:"account_id", accountNo:"account_no", contactId:"contact_id",
    erpAccountNo:"erp_account_no",
    arrRevenue:"arr_revenue", parentId:"parent_id", hierarchyLevel:"hierarchy_level",
    hierarchyPath:"hierarchy_path", createdDate:"created_date", closeDate:"close_date",
    primaryContactId:"primary_contact_id", secondaryContactIds:"secondary_contact_ids",
    ccContactIds:"cc_contact_ids",
    leadId:"lead_id", oppId:"opp_id", callDate:"call_date", callType:"call_type",
    marketingPerson:"marketing_person", leadName:"lead_name", nextCallDate:"next_call_date",
    leadStage:"lead_stage", invoiceNo:"invoice_no", invoiceDate:"invoice_date",
    dueDate:"due_date", billedAmount:"billed_amount", collectedAmount:"collected_amount",
    pendingAmount:"pending_amount", paymentMode:"payment_mode", nextCall:"next_call",
    contactName:"contact_name", noOfUsers:"no_of_users", businessType:"business_type",
    staffSize:"staff_size", monthlyVolume:"monthly_volume", currentSoftware:"current_software",
    swAge:"sw_age", swSatisfaction:"sw_satisfaction", painPoints:"pain_points",
    duplicateOf:"duplicate_of",
    budgetRange:"budget_range", decisionMaker:"decision_maker", decisionTimeline:"decision_timeline",
    evaluatingOthers:"evaluating_others", nextStep:"next_step", startDate:"start_date",
    endDate:"end_date", userId:"user_id", targetValue:"target_value", achievedValue:"achieved_value",
    targetDeals:"target_deals", achievedDeals:"achieved_deals", targetCalls:"target_calls",
    achievedCalls:"achieved_calls", quoteNo:"quote_no", taxType:"tax_type", taxRate:"tax_rate",
    acceptToken:"accept_token",
    taxAmount:"tax_amount", createdAt:"created_at", updatedAt:"updated_at",
    sentDate:"sent_date", expiryDate:"expiry_date", recordType:"record_type",
    recordId:"record_id", linkedTo:"linked_to", linkedOpps:"linked_opps",
    endTime:"end_time", authUserId:"auth_user_id", branchId:"branch_id",
    deptId:"dept_id", joinDate:"join_date", avatarUrl:"avatar_url",
    reportsTo:"reports_to", dottedTo:"dotted_to",
    mustChangePassword:"must_change_password", tempPasswordExpiresAt:"temp_password_expires_at",
    assignedBy:"assigned_by", assignedAt:"assigned_at", assignmentHistory:"assignment_history",
    // Updates (bell notifications) module
    updateId:"update_id", recipientMode:"recipient_mode", recipientTeamIds:"recipient_team_ids",
    recipientUserIds:"recipient_user_ids", taggedUserIds:"tagged_user_ids",
    readStatus:"read_status", editHistory:"edit_history",
    // Lead fields
    assignedTo:"assigned_to", contactIds:"contact_ids", contactRoles:"contact_roles",
    additionalProducts:"additional_products", estimatedValue:"estimated_value", productFields:"product_fields",
    stageHistory:"stage_history",
    // convertedOppId (singular) was renamed to convertedOppIds (plural,
    // array) when the schema started supporting partial conversions to
    // multiple opps. The singular column was never created on the DB
    // (only the plural converted_opp_ids exists). The mapping for the
    // singular form was kept here for years as dead code, but it bites
    // any time a legacy row in localStorage still carries the old field
    // — toSnake emits `converted_opp_id`, Supabase rejects with "Could
    // not find the column", and the entire upsert fails. Drop it.
    convertedOppIds:"converted_opp_ids",
    // convertedOppRefId was also planned but never landed on the schema —
    // same story as convertedOppId. Removing the mapping; the field is
    // also added to STALE_FIELDS so legacy rows in localStorage don't
    // poison the upsert.
    convertedDate:"converted_date", qualificationChecklist:"qualification_checklist",
    // Opportunity fields
    sourceLeadIds:"source_lead_ids", forecastCategory:"forecast_category", dealSize:"deal_size",
    // Contact fields
    linkedLeadIds:"linked_lead_ids",
    // Lead address/team
    salesTeam:"sales_team",
    // General / activity fields
    callTime:"call_time", nextStepDesc:"next_step_desc", participantIds:"participant_ids",
    keepLeadOpen:"keep_lead_open", followupTitle:"followup_title",
    followupAssign:"followup_assign", followupDue:"followup_due",
    taskType:"task_type", taskStatus:"task_status",
    // Lead marketing / extra contact / pipeline fields
    // (columns added by supabase/add_missing_lead_fields_v1.sql)
    companyWebsite:"company_website", alternatePhone:"alternate_phone",
    alternateEmail:"alternate_email", linkedInUrl:"linked_in_url",
    annualRevenue:"annual_revenue", campaignName:"campaign_name",
    // Website lead intake (lead_intake_v1.sql)
    demoStatus:"demo_status", utmSource:"utm_source", utmMedium:"utm_medium",
    utmCampaign:"utm_campaign", utmContent:"utm_content", utmTerm:"utm_term",
    landingPage:"landing_page", firstReferrer:"first_referrer",
    marketingConsent:"marketing_consent", marketingConsentAt:"marketing_consent_at",
    websiteLeadRef:"website_lead_ref", preferredTime:"preferred_time", visitorTimezone:"visitor_timezone",
    referredBy:"referred_by", expectedCloseDate:"expected_close_date",
    proposalSent:"proposal_sent", demoScheduled:"demo_scheduled",
    competitorName:"competitor_name", lastContactDate:"last_contact_date",
    productSelection:"product_selection",
    // Opportunity fields (added by add_missing_opp_contract_collection_fields_v1.sql)
    oppNo:"opp_no", forecastCat:"forecast_cat", lossReason:"loss_reason",
    lossReasonSecondary:"loss_reason_secondary", lostToCompetitor:"lost_to_competitor",
    lossImpactAreas:"loss_impact_areas", lossMgmtFeedback:"loss_mgmt_feedback",
    lossImprovementNotes:"loss_improvement_notes", lossClosedAt:"loss_closed_at",
    upsellFlag:"upsell_flag", crossSellNotes:"cross_sell_notes",
    decisionDate:"decision_date", campaignSource:"campaign_source",
    // Tender management fields (add_tender_fields_v1.sql)
    isTender:"is_tender", tenderNo:"tender_no", tenderAuthority:"tender_authority",
    tenderDepartment:"tender_department", tenderPortal:"tender_portal",
    tenderCategory:"tender_category", tenderState:"tender_state",
    preBidDate:"pre_bid_date", techBidDate:"tech_bid_date", finBidDate:"fin_bid_date",
    submissionDate:"submission_date", emdAmount:"emd_amount", emdValidity:"emd_validity",
    pbgAmount:"pbg_amount", pbgValidity:"pbg_validity", eligibility:"eligibility",
    oemReqs:"oem_reqs", mandatoryReqs:"mandatory_reqs",
    bidQualification:"bid_qualification", bidDecision:"bid_decision",
    bidDecisionNotes:"bid_decision_notes", bidApprovalStatus:"bid_approval_status",
    bidApprovalChain:"bid_approval_chain",
    bidInstruments:"bid_instruments", preBidLog:"pre_bid_log", tenderDocs:"tender_docs",
    // Project delivery (add_projects_v1.sql)
    projectNo:"project_no", goLiveTarget:"go_live_target", goLiveActual:"go_live_actual",
    // Contract fields (added by add_missing_opp_contract_collection_fields_v1.sql)
    contractNo:"contract_no", billTerm:"bill_term", billType:"bill_type",
    approvalStage:"approval_stage", docType:"doc_type", poNumber:"po_number",
    renewalDate:"renewal_date", renewalType:"renewal_type",
    paymentTerms:"payment_terms", billingFrequency:"billing_frequency",
    invoiceGenBasis:"invoice_gen_basis", griApplicable:"gri_applicable",
    griPercentage:"gri_percentage", noOfBranches:"no_of_branches",
    serviceStartDate:"service_start_date", commercialModel:"commercial_model",
    autoRenewal:"auto_renewal", warrantyMonths:"warranty_months",
    goLiveDate:"go_live_date", signedDocUrl:"signed_doc_url",
    eulaUrl:"eula_url", onboardingNotes:"onboarding_notes",
    renewalNotifiedAt:"renewal_notified_at",
    // Collection fields (added by add_missing_opp_contract_collection_fields_v1.sql)
    contractId:"contract_id", invoiceType:"invoice_type",
    gstAmount:"gst_amount", tdsAmount:"tds_amount", netPayable:"net_payable",
    billPeriodFrom:"bill_period_from", billPeriodTo:"bill_period_to",
    paymentDate:"payment_date", agingBucket:"aging_bucket",
    followUpDate:"follow_up_date", chequeRef:"cheque_ref",
    approvedBy:"approved_by",
    // Quotation fields (added by add_missing_quotation_fields_v1.sql)
    isFinal:"is_final", quoteFileUrl:"quote_file_url",
    approvalNotes:"approval_notes", supersedesQuoteId:"supersedes_quote_id",
    approvalStatus:"approval_status", approvalRequestedAt:"approval_requested_at",
    approvedAt:"approved_at", rejectedReason:"rejected_reason",
    acceptedDate:"accepted_date", signedQuoteUrl:"signed_quote_url",
    emailLog:"email_log", lastReminderAt:"last_reminder_at",
    changeLog:"change_log", exchangeRate:"exchange_rate",
    legalName:"legal_name", billingAddressSnapshot:"billing_address_snapshot",
    shippingAddressSnapshot:"shipping_address_snapshot",
    taxTreatment:"tax_treatment", poMandatory:"po_mandatory",
    creditDays:"credit_days", billingContactName:"billing_contact_name",
    billingContactEmail:"billing_contact_email",
    financeContactEmail:"finance_contact_email",
    sourceLeadId:"source_lead_id", preparedBy:"prepared_by",
    sourceOppId:"source_opp_id",
    salesEngineer:"sales_engineer", coverLetter:"cover_letter",
    placeOfSupply:"place_of_supply",
    // ── Account / Contact / Ticket / Event drift ──
    // (columns added by add_missing_account_contact_ticket_fields_v1.sql)
    // Account billing block
    billingAddress:"billing_address", billingCity:"billing_city",
    billingState:"billing_state", billingPincode:"billing_pincode",
    billingCountry:"billing_country",
    // Account primary-contact snapshot
    primaryContact:"primary_contact", primaryEmail:"primary_email",
    primaryPhone:"primary_phone",
    // Account org structure / commercial defaults
    entityType:"entity_type", groupCode:"group_code",
    tdsApplicable:"tds_applicable",
    // Contact qualification
    addressId:"address_id", decisionLevel:"decision_level",
    preferredContactMode:"preferred_contact_mode",
    doNotContact:"do_not_contact",
    // Agent consent & cooldown (add_agent_consent_fields_v1.sql)
    emailVerified:"email_verified", emailOptOut:"email_opt_out",
    doNotContactReason:"do_not_contact_reason",
    lastAgentFollowupAt:"last_agent_followup_at",
    // Ticket triage / classification
    ticketNo:"ticket_no", subCategory:"sub_category",
    reportedBy:"reported_by", reportedDate:"reported_date",
    resolvedDate:"resolved_date", affectedModule:"affected_module",
    internalNotes:"internal_notes", revisitDate:"revisit_date",
    // Event scheduling
    reminderMin:"reminder_min",
    // soft delete
    isDeleted:"is_deleted", deletedAt:"deleted_at", deletedBy:"deleted_by",
  };
  const alias = MODULE_ALIASES[module]?.toSnake || {};
  const out = {};
  // Legacy fields that were renamed in the schema but may still exist on
  // rows in long-lived localStorage caches. Sending them to Supabase makes
  // the whole upsert fail with "Could not find the column 'X'", so we drop
  // them here. List grows only when we observe a real failure in the field.
  const STALE_FIELDS = new Set([
    "convertedOppId",     // → convertedOppIds (plural array)
    "convertedOppRefId",  // never landed on schema; removed from mapping
  ]);
  for (const [k, v] of Object.entries(obj)) {
    // Skip blank or whitespace-only keys. These leak in from bulk CSV
    // uploads with trailing commas in the header line (parseCSV produces
    // `obj[""] = ...`), then ride along on every subsequent edit of that
    // row. Postgres fails the upsert with "Could not find the ' ' column
    // of '<table>' in the schema cache" — a single space or empty string
    // between the quotes is the tell. Drop them at the boundary so the
    // poison row can be edited+saved without manual cleanup.
    if (typeof k !== "string" || k.trim() === "") continue;
    // Skip transient app-only fields (e.g. _warnings, _valid, _mode, _matchedId
    // from BulkUpload) — they don't exist in the DB schema and would cause
    // "Could not find the 'X' column" errors on upsert.
    if (k.startsWith("_")) continue;
    // Skip known-stale legacy fields (see STALE_FIELDS above).
    if (STALE_FIELDS.has(k)) continue;
    // Skip undefined values. Several call sites use the
    // `{...form, password: undefined}` idiom thinking it removes the key —
    // it doesn't, the key stays with value `undefined`. Without this guard
    // toSnake emits the column to Supabase and the upsert fails with
    // "Could not find the 'password' column of 'users'" (or similar).
    // Affected the user-creation flow in Team & Users.
    if (v === undefined) continue;
    const key = alias[k] || map[k] || k;
    let value = v;
    // Coerce empty FK values → null. Postgres rejects "" against a
    // foreign key with "insert or update on table X violates foreign
    // key constraint X_Y_fkey" because "" isn't a valid parent id.
    // NULL satisfies the FK (constraint skipped). Bit Customers bulk
    // upload — 2,929 rows with no owner failed accounts_owner_fkey
    // until this guard landed.
    if (FK_COLUMNS.has(key) && (value === "" || value == null)) {
      value = null;
    }
    // Coerce date/timestamp values: empty string → null (so Postgres
    // doesn't reject "invalid input syntax for type date"), and Indian
    // DD-MM-YYYY / DD/MM/YYYY strings → ISO YYYY-MM-DD (so SQLSTATE
    // 22008 "date/time field value out of range" stops blocking
    // resync/upload of rows reps entered with the local convention).
    if (DATE_COLUMNS.has(key) && (value === "" || typeof value === "string")) {
      value = coerceToDate(value);
    }
    // Coerce CSV-imported strings → arrays for TEXT[] columns. Postgres
    // returns SQLSTATE 22P02 ("malformed array literal") for any non-array
    // value sent to a TEXT[] column, surfacing as PostgREST 400. Bulk
    // uploads landed semicolon/comma-joined strings into pain_points /
    // contact_ids / etc, which made every retry-insert loop forever with
    // the same 400 — these leads never reached the cloud, so a second
    // browser logging in saw a smaller list ("Edge has 60, Chrome 14").
    // `branches` is a column-name COLLISION: TEXT[] on contacts but INTEGER
    // on leads (and contracts uses no_of_branches). Keyed only on column
    // name, the array coercion would wrongly turn a lead's integer branches
    // into e.g. ['5']/['O'] and Postgres rejects it ("invalid input syntax
    // for type integer") — failing the ENTIRE leads batch for every user.
    // So only array-ify branches for contacts; everywhere else it's numeric.
    else if (TEXT_ARRAY_COLUMNS.has(key) && !(key === "branches" && module !== "contacts")) {
      // Run for every value type (string, object, number, null, even an
      // existing array) so a TEXT[] column always receives a clean string[]
      // — fixes "expected JSON array" / "malformed array literal" wholesale.
      value = coerceToTextArray(value);
    }
    // Coerce empty strings / non-numbers → 0 for NUMERIC columns. Postgres
    // returns the same SQLSTATE 22P02 ("invalid input syntax for type
    // numeric: ''") for empty strings in numeric columns. Bulk uploads
    // regularly leave score / no_of_users / estimated_value / etc empty,
    // and the spread {...BLANK_LEAD, ...csvRow} overwrites BLANK_LEAD's
    // numeric defaults with the CSV's "" string.
    else if (NUMERIC_COLUMNS.has(key) && typeof value !== "number") {
      value = coerceToNumber(value);
    }
    out[key] = value;
  }
  return out;
};

const toCamel = (obj, module) => {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return obj;
  const map = {
    account_id:"accountId", account_no:"accountNo", contact_id:"contactId",
    erp_account_no:"erpAccountNo",
    arr_revenue:"arrRevenue", parent_id:"parentId", hierarchy_level:"hierarchyLevel",
    hierarchy_path:"hierarchyPath", created_date:"createdDate", close_date:"closeDate",
    primary_contact_id:"primaryContactId", secondary_contact_ids:"secondaryContactIds",
    cc_contact_ids:"ccContactIds",
    lead_id:"leadId", opp_id:"oppId", call_date:"callDate", call_type:"callType",
    marketing_person:"marketingPerson", lead_name:"leadName", next_call_date:"nextCallDate",
    lead_stage:"leadStage", invoice_no:"invoiceNo", invoice_date:"invoiceDate",
    due_date:"dueDate", billed_amount:"billedAmount", collected_amount:"collectedAmount",
    pending_amount:"pendingAmount", payment_mode:"paymentMode", next_call:"nextCall",
    contact_name:"contactName", no_of_users:"noOfUsers", business_type:"businessType",
    staff_size:"staffSize", monthly_volume:"monthlyVolume", current_software:"currentSoftware",
    sw_age:"swAge", sw_satisfaction:"swSatisfaction", pain_points:"painPoints",
    duplicate_of:"duplicateOf",
    budget_range:"budgetRange", decision_maker:"decisionMaker", decision_timeline:"decisionTimeline",
    evaluating_others:"evaluatingOthers", next_step:"nextStep", start_date:"startDate",
    end_date:"endDate", user_id:"userId", target_value:"targetValue", achieved_value:"achievedValue",
    target_deals:"targetDeals", achieved_deals:"achievedDeals", target_calls:"targetCalls",
    achieved_calls:"achievedCalls", quote_no:"quoteNo", tax_type:"taxType", tax_rate:"taxRate",
    accept_token:"acceptToken",
    tax_amount:"taxAmount", created_at:"createdAt", updated_at:"updatedAt",
    sent_date:"sentDate", expiry_date:"expiryDate", record_type:"recordType",
    record_id:"recordId", linked_to:"linkedTo", linked_opps:"linkedOpps",
    end_time:"endTime", auth_user_id:"authUserId", branch_id:"branchId",
    dept_id:"deptId", join_date:"joinDate", avatar_url:"avatarUrl",
    reports_to:"reportsTo", dotted_to:"dottedTo",
    assigned_by:"assignedBy", assigned_at:"assignedAt", assignment_history:"assignmentHistory",
    // Updates (bell notifications) module
    update_id:"updateId", recipient_mode:"recipientMode", recipient_team_ids:"recipientTeamIds",
    recipient_user_ids:"recipientUserIds", tagged_user_ids:"taggedUserIds",
    read_status:"readStatus", edit_history:"editHistory",
    must_change_password:"mustChangePassword", temp_password_expires_at:"tempPasswordExpiresAt",
    // Lead fields
    assigned_to:"assignedTo", contact_ids:"contactIds", contact_roles:"contactRoles",
    additional_products:"additionalProducts", estimated_value:"estimatedValue", product_fields:"productFields",
    stage_history:"stageHistory",
    // converted_opp_id (singular) intentionally omitted — see toSnake
    // header for context. The column doesn't exist in the schema, so
    // it can never come back in a Supabase response either.
    converted_opp_ids:"convertedOppIds",
    // converted_opp_ref_id intentionally omitted — see toSnake.
    converted_date:"convertedDate", qualification_checklist:"qualificationChecklist",
    // Opportunity fields
    source_lead_ids:"sourceLeadIds", forecast_category:"forecastCategory", deal_size:"dealSize",
    // Contact fields
    linked_lead_ids:"linkedLeadIds",
    // Lead address/team
    sales_team:"salesTeam",
    // General / activity fields
    call_time:"callTime", next_step_desc:"nextStepDesc", participant_ids:"participantIds",
    keep_lead_open:"keepLeadOpen", followup_title:"followupTitle",
    followup_assign:"followupAssign", followup_due:"followupDue",
    task_type:"taskType", task_status:"taskStatus",
    // Lead marketing / extra contact / pipeline fields
    company_website:"companyWebsite", alternate_phone:"alternatePhone",
    alternate_email:"alternateEmail", linked_in_url:"linkedInUrl",
    annual_revenue:"annualRevenue", campaign_name:"campaignName",
    demo_status:"demoStatus", utm_source:"utmSource", utm_medium:"utmMedium",
    utm_campaign:"utmCampaign", utm_content:"utmContent", utm_term:"utmTerm",
    landing_page:"landingPage", first_referrer:"firstReferrer",
    marketing_consent:"marketingConsent", marketing_consent_at:"marketingConsentAt",
    website_lead_ref:"websiteLeadRef", preferred_time:"preferredTime", visitor_timezone:"visitorTimezone",
    referred_by:"referredBy", expected_close_date:"expectedCloseDate",
    proposal_sent:"proposalSent", demo_scheduled:"demoScheduled",
    competitor_name:"competitorName", last_contact_date:"lastContactDate",
    product_selection:"productSelection",
    // Opportunity fields
    opp_no:"oppNo", forecast_cat:"forecastCat", loss_reason:"lossReason",
    loss_reason_secondary:"lossReasonSecondary", lost_to_competitor:"lostToCompetitor",
    loss_impact_areas:"lossImpactAreas", loss_mgmt_feedback:"lossMgmtFeedback",
    loss_improvement_notes:"lossImprovementNotes", loss_closed_at:"lossClosedAt",
    upsell_flag:"upsellFlag", cross_sell_notes:"crossSellNotes",
    decision_date:"decisionDate", campaign_source:"campaignSource",
    // Tender management fields
    is_tender:"isTender", tender_no:"tenderNo", tender_authority:"tenderAuthority",
    tender_department:"tenderDepartment", tender_portal:"tenderPortal",
    tender_category:"tenderCategory", tender_state:"tenderState",
    pre_bid_date:"preBidDate", tech_bid_date:"techBidDate", fin_bid_date:"finBidDate",
    submission_date:"submissionDate", emd_amount:"emdAmount", emd_validity:"emdValidity",
    pbg_amount:"pbgAmount", pbg_validity:"pbgValidity", eligibility:"eligibility",
    oem_reqs:"oemReqs", mandatory_reqs:"mandatoryReqs",
    bid_qualification:"bidQualification", bid_decision:"bidDecision",
    bid_decision_notes:"bidDecisionNotes", bid_approval_status:"bidApprovalStatus",
    bid_approval_chain:"bidApprovalChain",
    bid_instruments:"bidInstruments", pre_bid_log:"preBidLog", tender_docs:"tenderDocs",
    project_no:"projectNo", go_live_target:"goLiveTarget", go_live_actual:"goLiveActual",
    // Contract fields
    contract_no:"contractNo", bill_term:"billTerm", bill_type:"billType",
    approval_stage:"approvalStage", doc_type:"docType", po_number:"poNumber",
    renewal_date:"renewalDate", renewal_type:"renewalType",
    payment_terms:"paymentTerms", billing_frequency:"billingFrequency",
    invoice_gen_basis:"invoiceGenBasis", gri_applicable:"griApplicable",
    gri_percentage:"griPercentage", no_of_branches:"noOfBranches",
    service_start_date:"serviceStartDate", commercial_model:"commercialModel",
    auto_renewal:"autoRenewal", warranty_months:"warrantyMonths",
    go_live_date:"goLiveDate", signed_doc_url:"signedDocUrl",
    eula_url:"eulaUrl", onboarding_notes:"onboardingNotes",
    renewal_notified_at:"renewalNotifiedAt",
    // Collection fields
    contract_id:"contractId", invoice_type:"invoiceType",
    gst_amount:"gstAmount", tds_amount:"tdsAmount", net_payable:"netPayable",
    bill_period_from:"billPeriodFrom", bill_period_to:"billPeriodTo",
    payment_date:"paymentDate", aging_bucket:"agingBucket",
    follow_up_date:"followUpDate", cheque_ref:"chequeRef",
    approved_by:"approvedBy",
    // Quotation fields (added by add_missing_quotation_fields_v1.sql)
    is_final:"isFinal", quote_file_url:"quoteFileUrl",
    approval_notes:"approvalNotes", supersedes_quote_id:"supersedesQuoteId",
    approval_status:"approvalStatus", approval_requested_at:"approvalRequestedAt",
    approved_at:"approvedAt", rejected_reason:"rejectedReason",
    accepted_date:"acceptedDate", signed_quote_url:"signedQuoteUrl",
    email_log:"emailLog", last_reminder_at:"lastReminderAt",
    change_log:"changeLog", exchange_rate:"exchangeRate",
    legal_name:"legalName", billing_address_snapshot:"billingAddressSnapshot",
    shipping_address_snapshot:"shippingAddressSnapshot",
    tax_treatment:"taxTreatment", po_mandatory:"poMandatory",
    credit_days:"creditDays", billing_contact_name:"billingContactName",
    billing_contact_email:"billingContactEmail",
    finance_contact_email:"financeContactEmail",
    source_lead_id:"sourceLeadId", prepared_by:"preparedBy",
    source_opp_id:"sourceOppId",
    sales_engineer:"salesEngineer", cover_letter:"coverLetter",
    place_of_supply:"placeOfSupply",
    // ── Account / Contact / Ticket / Event drift ──
    // (columns added by add_missing_account_contact_ticket_fields_v1.sql)
    // Account billing block
    billing_address:"billingAddress", billing_city:"billingCity",
    billing_state:"billingState", billing_pincode:"billingPincode",
    billing_country:"billingCountry",
    // Account primary-contact snapshot
    primary_contact:"primaryContact", primary_email:"primaryEmail",
    primary_phone:"primaryPhone",
    // Account org / commercial defaults
    entity_type:"entityType", group_code:"groupCode",
    tds_applicable:"tdsApplicable",
    // Contact qualification
    address_id:"addressId", decision_level:"decisionLevel",
    preferred_contact_mode:"preferredContactMode",
    do_not_contact:"doNotContact",
    email_verified:"emailVerified", email_opt_out:"emailOptOut",
    do_not_contact_reason:"doNotContactReason",
    last_agent_followup_at:"lastAgentFollowupAt",
    // Ticket triage / classification
    ticket_no:"ticketNo", sub_category:"subCategory",
    reported_by:"reportedBy", reported_date:"reportedDate",
    resolved_date:"resolvedDate", affected_module:"affectedModule",
    internal_notes:"internalNotes", revisit_date:"revisitDate",
    // Event scheduling
    reminder_min:"reminderMin",
    // soft delete
    is_deleted:"isDeleted", deleted_at:"deletedAt", deleted_by:"deletedBy",
  };
  const alias = MODULE_ALIASES[module]?.toCamel || {};
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const key = alias[k] || map[k] || k;
    out[key] = v;
  }
  return out;
};

// ═══════════════════════════════════════════════════════════════════
// DATABASE OPERATIONS
// ═══════════════════════════════════════════════════════════════════

// ── Paginated table reads ───────────────────────────────────────────
// PostgREST caps every response at `max-rows` (1000 on Supabase by default)
// and returns the truncated page with NO error — a short read is
// indistinguishable from a complete one. Unpaginated `.select("*")` therefore
// silently loses every row past the cap, and the loss is not cosmetic:
// mergeOnLoad sees the missing rows as local-only, retries the insert, gets a
// duplicate-key 23505, concludes "the cloud already has it" and drops the row
// from local cache. The record still exists in Postgres but becomes
// unreachable from the UI, and is re-dropped on every load.
//
// So we page explicitly. Two details that matter:
//
//  1. `created_at` is NOT a total order — a bulk upload writes hundreds of
//     rows sharing a timestamp. Postgres gives no stability guarantee for
//     ties across separate LIMIT/OFFSET queries, so rows can shift between
//     pages and be fetched twice or skipped entirely. We add `id` as a
//     tiebreaker to make the sort total and the paging deterministic.
//
//  2. We advance by the number of rows actually returned and stop only on an
//     empty page, rather than assuming a fixed page size. That keeps us
//     correct if `max-rows` is ever configured below PAGE_SIZE (a fixed-size
//     assumption would see the first short page and stop early — the same
//     silent-truncation bug in a new costume). Cost is one extra empty
//     request per table.
const PAGE_SIZE = 1000;
const MAX_PAGES = 500; // 500k rows — a runaway guard, not an expected limit

// Fetch every row matching a filter, paging until exhausted.
// Returns { rows, error }: on ANY page failure we surface the error and
// discard the partial result, because returning a short list here would
// recreate exactly the truncation bug this function exists to prevent.
async function fetchAllRows(table, orderCol, applyFilter) {
  const rows = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const from = rows.length;
    const { data, error } = await applyFilter(supabase.from(table).select("*"))
      .order(orderCol, { ascending: false })
      .order("id", { ascending: false }) // tiebreaker → total, stable order
      .range(from, from + PAGE_SIZE - 1);
    if (error) return { rows: null, error };
    const batch = data || [];
    rows.push(...batch);
    if (batch.length === 0) return { rows, error: null };
  }
  // Ran out of pages before the table was exhausted. Returning what we have
  // would be a silent truncation, so treat it as an error.
  return {
    rows: null,
    error: { message: `${table}: exceeded ${MAX_PAGES} pages (${rows.length}+ rows) — refusing to return a truncated result` },
  };
}

/**
 * Load all data for a module from Supabase (or localStorage fallback)
 */
export async function loadAll(module) {
  if (!isSupabaseConfigured) return null; // fall back to localStorage in SmartCRM

  const table = TABLE_MAP[module];
  if (!table) return null;

  // files table uses uploaded_at instead of created_at
  const orderCol = table === "files" ? "uploaded_at" : "created_at";
  const { rows, error } = await fetchAllRows(table, orderCol, q => q.eq("is_deleted", false));
  if (error) { dbLog('error', `[DB] loadAll ${module}:`, error); return null; }
  return rows.map(r => toCamel(r, module));
}

/**
 * Load all CRM data at once (initial app load)
 */
export async function loadAllData() {
  if (!isSupabaseConfigured) return loadState(); // localStorage fallback

  const modules = Object.keys(TABLE_MAP);
  const results = {};
  const promises = modules.map(async (mod) => {
    const data = await loadAll(mod);
    if (data) results[mod] = data;
  });
  await Promise.all(promises);
  return Object.keys(results).length > 0 ? results : null;
}

// In-memory cache of "column X does not exist on table Y" results, learned at
// runtime from PostgREST schema-cache errors. We use this to pre-strip those
// columns on subsequent writes so we don't re-trigger the same error every
// time. Resets on page reload (which is fine — schema can have changed).
const UNKNOWN_COLUMNS = {}; // { [tableName]: Set<columnName> }

const COLUMN_NOT_FOUND_RE = /Could not find the '([^']+)' column/i;

function pruneKnownUnknowns(table, snaked) {
  const set = UNKNOWN_COLUMNS[table];
  if (!set || set.size === 0) return snaked;
  const out = {};
  for (const [k, v] of Object.entries(snaked)) if (!set.has(k)) out[k] = v;
  return out;
}

// ── Transient-failure retry ─────────────────────────────────────────
// Some write failures are environment blips, not data problems:
//   - "Lock broken by another request with the 'steal' option" — thrown by
//     supabase-js's auth layer when the SAME app is open in a second tab
//     and both fight over the token-refresh navigator lock. The in-flight
//     request is aborted mid-write.
//   - AbortError / Failed to fetch / NetworkError — dropped connections.
// These writes are perfectly valid; they deserve an automatic in-place
// retry instead of a scary "Cloud sync failed" toast that waits for the
// user's next edit to re-trigger the diff-sync.
const TRANSIENT_ERROR_RE = /Lock broken|AbortError|Failed to fetch|NetworkError|network error|fetch failed|ERR_NETWORK|timeout/i;
const isTransientError = (err) =>
  !!err && TRANSIENT_ERROR_RE.test(String(err.message || err.name || err));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Run a Supabase op; on a transient failure retry up to 3 times with
// backoff. Thrown exceptions (fetch aborts THROW rather than returning
// {error}) are normalised into {error} shape so callers keep their
// existing error handling.
async function runWithTransientRetry(runOp) {
  const DELAYS = [400, 1200, 2500];
  let last = { data: null, error: { message: "runWithTransientRetry: no attempt made" } };
  for (let i = 0; i <= DELAYS.length; i++) {
    try {
      last = await runOp();
    } catch (e) {
      last = { data: null, error: { message: String(e?.message || e), name: e?.name || "Error" } };
    }
    if (!last?.error || !isTransientError(last.error)) return last;
    if (i < DELAYS.length) await sleep(DELAYS[i]);
  }
  return last;
}

// Try a write; if PostgREST rejects with "column X not found", remember it,
// strip it, and retry. Caps at MAX_RETRIES so a truly broken schema can't
// loop forever.
async function writeWithSchemaHeal(table, snaked, runOp) {
  // 30 retries covers tables whose app-side BLANK_* template has drifted well
  // ahead of the migrated schema (e.g. `leads` carries ~20 UI-only fields that
  // were never added to supabase/schema.sql). Each retry strips exactly one
  // unknown column, so 5 was not enough — the heal would give up mid-strip,
  // the insert would fail, and the user would see "leads are not updating".
  const MAX_RETRIES = 30;
  let payload = pruneKnownUnknowns(table, snaked);
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    // Transient blips (auth-lock steal from a second tab, network drops)
    // are retried in place here — they'd otherwise surface as a
    // "Cloud sync failed" toast even though the payload is fine.
    const { data, error } = await runWithTransientRetry(() => runOp(payload));
    if (!error) return { data, error: null };
    const m = COLUMN_NOT_FOUND_RE.exec(error.message || "");
    if (!m || attempt === MAX_RETRIES) return { data: null, error };
    const badCol = m[1];
    if (!(table in UNKNOWN_COLUMNS)) UNKNOWN_COLUMNS[table] = new Set();
    UNKNOWN_COLUMNS[table].add(badCol);
    if (!(badCol in payload)) return { data: null, error }; // can't strip; bail
    const { [badCol]: _drop, ...rest } = payload;
    payload = rest;
  }
  return { data: null, error: { message: "writeWithSchemaHeal: unreachable" } };
}

/**
 * Insert a record
 */
export async function insertRecord(module, record) {
  if (!isSupabaseConfigured) return { data: record, error: null };

  const table = TABLE_MAP[module];
  if (!table) return { data: null, error: "Unknown module" };

  const snaked = toSnake(record, module);
  // Remove undefined/null keys
  Object.keys(snaked).forEach(k => snaked[k] === undefined && delete snaked[k]);

  // Upsert (on the `id` primary key), not a plain insert, so this is
  // idempotent. Some create flows (e.g. Team & Users) insert a record
  // explicitly AND then add it to React state, which the generic diff-sync
  // sees as "new" and tries to insert again — a plain insert made that second
  // write fail with a duplicate-pkey error ("users insert: duplicate key").
  // Upsert turns the redundant second write into a harmless no-op update.
  // .maybeSingle() so a post-write RLS visibility miss (row written, but RLS
  // filter hides it from the caller) returns {data:null,error:null} instead
  // of "Cannot coerce the result to a single JSON object".
  const { data, error } = await writeWithSchemaHeal(table, snaked,
    payload => supabase.from(table).upsert(payload, { onConflict: "id" }).select().maybeSingle());
  if (error) dbLog('error', `[DB] insert ${module}:`, error);
  return { data: data ? toCamel(data, module) : record, error };
}

/**
 * Update a record by id
 */
export async function updateRecord(module, id, updates) {
  if (!isSupabaseConfigured) return { data: updates, error: null };

  const table = TABLE_MAP[module];
  if (!table) return { data: null, error: "Unknown module" };

  const snaked = toSnake(updates, module);
  Object.keys(snaked).forEach(k => snaked[k] === undefined && delete snaked[k]);

  // .maybeSingle() so "update matched 0 rows" or "RLS hides the post-update
  // row from caller" returns {data:null,error:null} instead of the PostgREST
  // "Cannot coerce the result to a single JSON object" error. Users were
  // seeing sync-failed toasts on every contact/lead edit even though the
  // write landed, because RLS filters the returned row post-update.
  const { data, error } = await writeWithSchemaHeal(table, snaked,
    payload => supabase.from(table).update(payload).eq("id", id).select().maybeSingle());
  if (error) dbLog('error', `[DB] update ${module}:`, error);
  return { data: data ? toCamel(data, module) : updates, error };
}

/**
 * Soft-delete a record (sets is_deleted=true + logs audit).
 * Hard DELETEs that bypass the app are also intercepted by the DB trigger.
 */
export async function deleteRecord(module, id, userId, meta = {}) {
  // meta: { category, reason } — both optional in the function signature
  // so legacy call sites still work, but enforced at the UI level via
  // DeleteWithReasonModal. The audit_log row preserves them forever
  // even after the entity row is hard-purged at the 90-day mark.
  if (!isSupabaseConfigured) return { error: null };
  const table = TABLE_MAP[module];
  if (!table) return { error: "Unknown module" };
  const { error } = await runWithTransientRetry(() => supabase.from(table).update({
    is_deleted: true,
    deleted_at: new Date().toISOString(),
    deleted_by: userId || null,
    delete_reason: meta.reason || null,
    delete_reason_category: meta.category || null,
  }).eq("id", id));
  if (error) { dbLog('error', `[DB] softDelete ${module}:`, error); return { error }; }
  await logAudit(userId, "DELETE", table, id, null, {
    is_deleted: true,
    delete_reason: meta.reason || null,
    delete_reason_category: meta.category || null,
  });
  return { error: null };
}

/**
 * Permanently remove a single trashed record. Calls the SQL function
 * purge_trash_record() which double-checks the caller's role and only
 * deletes rows already flagged is_deleted = true. Use this for the
 * "Permanently delete now" admin action in Trash.
 */
export async function purgeTrashRecord(module, id) {
  if (!isSupabaseConfigured) return { error: null, purged: true };
  const table = TABLE_MAP[module];
  if (!table) return { error: "Unknown module" };
  const { data, error } = await supabase.rpc("purge_trash_record", { p_table: table, p_id: id });
  if (error) { dbLog('error', `[DB] purgeTrashRecord ${module}:`, error); return { error, purged: false }; }
  return { error: null, purged: !!data };
}

/**
 * Hard-delete every trashed row past the 90-day retention window
 * across every soft-deletable table. Returns an array of
 * { table_name, purged_count } so the caller can surface a summary.
 */
export async function purgeExpiredTrash() {
  if (!isSupabaseConfigured) return { error: null, results: [] };
  const { data, error } = await supabase.rpc("purge_expired_trash");
  if (error) { dbLog('error', '[DB] purgeExpiredTrash:', error); return { error, results: [] }; }
  return { error: null, results: data || [] };
}

/**
 * Restore a soft-deleted record (admin only — enforced by RLS + caller check).
 */
export async function restoreRecord(module, id, userId) {
  if (!isSupabaseConfigured) return { error: null };
  const table = TABLE_MAP[module];
  if (!table) return { error: "Unknown module" };
  const { error } = await supabase.from(table).update({
    is_deleted: false,
    deleted_at: null,
    deleted_by: null,
  }).eq("id", id);
  if (error) { dbLog('error', `[DB] restore ${module}:`, error); return { error }; }
  await logAudit(userId, "RESTORE", table, id, { is_deleted: true }, { is_deleted: false });
  return { error: null };
}

/**
 * Load soft-deleted records for a module (admin panel).
 */
export async function loadDeleted(module) {
  if (!isSupabaseConfigured) return [];
  const table = TABLE_MAP[module];
  if (!table) return [];
  // Paged for the same reason as loadAll — Trash on a long-lived org easily
  // exceeds the 1000-row cap, and a truncated Trash hides restorable records.
  const { rows, error } = await fetchAllRows(table, "deleted_at", q => q.eq("is_deleted", true));
  if (error) { dbLog('error', `[DB] loadDeleted ${module}:`, error); return []; }
  return rows.map(r => toCamel(r, module));
}

/**
 * Batch upsert (for seed data migration)
 */
export async function batchUpsert(module, records) {
  if (!isSupabaseConfigured) return { error: null };

  const table = TABLE_MAP[module];
  if (!table) return { error: "Unknown module" };

  // Schema-heal the whole batch the same way single-record writes do: a bulk
  // upsert fails wholesale if ANY row carries a column the table doesn't have
  // (app-side BLANK_* templates drift ahead of the migrated schema). Strip the
  // offending column from every row and retry, so one drifted field can't make
  // a whole module report "Couldn't sync". Non-column errors (FK / RLS / NOT
  // NULL / bad value) can't be healed and are returned as-is.
  let snaked = records.map(r => pruneKnownUnknowns(table, toSnake(r, module)));
  const MAX_RETRIES = 30;
  let lastError = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const { error } = await runWithTransientRetry(() => supabase.from(table).upsert(snaked, { onConflict: "id" }));
    if (!error) return { error: null };
    lastError = error;
    const m = COLUMN_NOT_FOUND_RE.exec(error.message || "");
    if (!m) break; // not a column-not-found error — can't strip our way out
    const badCol = m[1];
    if (!(table in UNKNOWN_COLUMNS)) UNKNOWN_COLUMNS[table] = new Set();
    UNKNOWN_COLUMNS[table].add(badCol);
    let stripped = false;
    snaked = snaked.map(r => {
      if (badCol in r) { stripped = true; const { [badCol]: _drop, ...rest } = r; return rest; }
      return r;
    });
    if (!stripped) break; // column already absent — avoid an infinite loop
  }
  if (lastError) dbLog('error', `[DB] batchUpsert ${module}:`, lastError);
  return { error: lastError };
}

// ═══════════════════════════════════════════════════════════════════
// AUTHENTICATION
// ═══════════════════════════════════════════════════════════════════

/**
 * Sign in with email + password
 */
export async function signIn(email, password) {
  if (!isSupabaseConfigured) return { user: null, error: "Supabase not configured" };

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return { user: null, error: error.message };

  // Get CRM user profile — must exist and be active
  const { data: profile } = await supabase
    .from("users")
    .select("*")
    .eq("auth_user_id", data.user.id)
    .single();

  if (!profile) {
    await supabase.auth.signOut();
    return { user: null, error: "No CRM profile found. Contact your administrator." };
  }
  if (!profile.active) {
    await supabase.auth.signOut();
    return { user: null, error: "Your account has been deactivated. Contact your administrator." };
  }
  return { user: toCamel(profile), session: data.session, error: null };
}

/**
 * Sign out
 */
export async function signOut() {
  if (!isSupabaseConfigured) return;
  await supabase.auth.signOut();
}

/**
 * Get current session
 */
export async function getSession() {
  if (!isSupabaseConfigured) return null;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return null;

  const { data: profile } = await supabase
    .from("users")
    .select("*")
    .eq("auth_user_id", session.user.id)
    .single();

  // No profile or deactivated — kill the session immediately
  if (!profile || !profile.active) {
    await supabase.auth.signOut();
    return null;
  }
  return toCamel(profile);
}

/**
 * Create a new user (admin only)
 */
export async function createUser(email, password, profileData) {
  if (!isSupabaseConfigured) return { error: "Supabase not configured" };

  // Note: In production, use Supabase Edge Function for admin user creation
  // This uses the admin API which requires service_role key
  const { data: authData, error: authError } = await supabase.auth.signUp({
    email,
    password,
    options: { data: { name: profileData.name } }
  });
  if (authError) return { error: authError.message };

  // Create CRM user profile
  const profile = toSnake({ ...profileData, authUserId: authData.user.id });
  const { error: profileError } = await supabase.from("users").insert(profile);
  if (profileError) return { error: profileError.message };

  return { user: authData.user, error: null };
}

/**
 * Change password
 */
export async function changePassword(newPassword) {
  if (!isSupabaseConfigured) return { error: "Supabase not configured" };
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  return { error: error?.message || null };
}

/**
 * Update user profile (admin only — used for role, reportsTo, branch/dept changes)
 * Pass any subset of camelCase fields; they are converted to snake_case for the DB.
 */
export async function updateUserProfile(userId, patch) {
  if (!isSupabaseConfigured) return { error: "Supabase not configured" };
  if (!userId) return { error: "Missing userId" };
  // Whitelist of editable columns
  const allowed = ["name", "email", "initials", "role", "lob", "branchId", "deptId",
                   "country", "active", "joinDate", "avatarUrl", "reportsTo", "dottedTo"];
  const clean = {};
  Object.keys(patch || {}).forEach(k => { if (allowed.includes(k)) clean[k] = patch[k]; });
  if (Object.keys(clean).length === 0) return { error: null };
  const snake = toSnake({ ...clean, updatedAt: new Date().toISOString() });
  const { error } = await supabase.from("users").update(snake).eq("id", userId);
  return { error: error?.message || null };
}

// ═══════════════════════════════════════════════════════════════════
// REALTIME SUBSCRIPTIONS
// ═══════════════════════════════════════════════════════════════════

/**
 * Subscribe to realtime changes on a table
 * Returns unsubscribe function
 */
export function subscribeToChanges(module, callback) {
  if (!isSupabaseConfigured) return () => {};

  const table = TABLE_MAP[module];
  if (!table) return () => {};

  const channel = supabase
    .channel(`${table}_changes`)
    .on("postgres_changes", { event: "*", schema: "public", table }, (payload) => {
      const { eventType, new: newRow, old: oldRow } = payload;
      callback({
        type: eventType, // INSERT, UPDATE, DELETE
        record: newRow ? toCamel(newRow, module) : null,
        oldRecord: oldRow ? toCamel(oldRow, module) : null,
      });
    })
    .subscribe();

  return () => supabase.removeChannel(channel);
}

/**
 * Subscribe to all key tables at once
 * Returns single unsubscribe function
 */
export function subscribeToAll(handlers) {
  if (!isSupabaseConfigured) return () => {};

  const unsubscribers = [];
  for (const [module, handler] of Object.entries(handlers)) {
    unsubscribers.push(subscribeToChanges(module, handler));
  }
  return () => unsubscribers.forEach(fn => fn());
}

// ═══════════════════════════════════════════════════════════════════
// APP SETTINGS — masters & catalog persistence
// ───────────────────────────────────────────────────────────────────
// `masters` (every dropdown's allowed values) and `catalog` (product
// catalogue with module pricing logic) live in the JSONB `app_settings`
// table — see supabase/app_settings_v1.sql for schema rationale. These
// helpers wrap the read / write / realtime-subscribe paths. The Supabase
// realtime channel notifies other tabs / users to refetch on remote
// write so two reps editing pipeline stages in two tabs don't end up
// looking at stale lists.
//
// Conflict model: whole-blob upsert, last-write-wins. Masters edits are
// infrequent and the editor is a single-pane CRUD UI — not a multi-pane
// collaborative editor — so optimistic concurrency with a "your changes
// were overwritten" prompt would add friction without solving anything.
// ═══════════════════════════════════════════════════════════════════

/**
 * Load the org-wide settings row. Returns { masters, catalog, updatedAt,
 * updatedBy } or null if Supabase isn't configured / no row exists yet.
 *
 * The caller (SmartCRM.jsx init effect) merges this with INIT_MASTERS /
 * INIT_PRODUCT_CATALOG defaults so any new master added in code since
 * the row was last saved fills in transparently.
 */
export async function loadSettings(scope = "org") {
  if (!isSupabaseConfigured) return null;
  // ai_config was added in add_ai_config_v1.sql. Select it defensively:
  // on an org whose DB hasn't run that migration yet, asking for the
  // column 400s the whole query. We try with ai_config first and fall
  // back to the legacy column set so Masters/Catalog still load.
  let data, error;
  ({ data, error } = await supabase
    .from("app_settings")
    .select("masters, catalog, ai_config, updated_at, updated_by")
    .eq("scope", scope)
    .maybeSingle());
  if (error) {
    // Likely "column app_settings.ai_config does not exist" — retry legacy.
    ({ data, error } = await supabase
      .from("app_settings")
      .select("masters, catalog, updated_at, updated_by")
      .eq("scope", scope)
      .maybeSingle());
  }
  if (error) { dbLog('error', '[DB] loadSettings:', error); return null; }
  if (!data) return null;
  return {
    masters: data.masters || {},
    catalog: data.catalog || [],
    aiConfig: data.ai_config || {},
    updatedAt: data.updated_at,
    updatedBy: data.updated_by,
  };
}

/**
 * Upsert the org settings row. Pass either or both of `masters` / `catalog` —
 * the other is preserved by reading-then-writing the existing row when only
 * one is supplied. Whole-blob write is intentional (see header comment).
 *
 * Returns { error } so the caller can surface a toast on failure without
 * crashing the editor (the localStorage backup keeps the user's work).
 */
export async function saveSettings({ masters, catalog }, scope = "org") {
  if (!isSupabaseConfigured) return { error: null };
  // If the caller only supplied one half, fetch the other from the existing
  // row so we don't accidentally null it out.
  let next = { masters, catalog };
  if (masters === undefined || catalog === undefined) {
    const existing = await loadSettings(scope);
    if (existing) {
      if (masters === undefined) next.masters = existing.masters;
      if (catalog === undefined) next.catalog = existing.catalog;
    } else {
      // First write — fill missing side with empty.
      if (masters === undefined) next.masters = {};
      if (catalog === undefined) next.catalog = [];
    }
  }
  const { error } = await supabase
    .from("app_settings")
    .upsert({
      scope,
      masters: next.masters,
      catalog: next.catalog,
    }, { onConflict: "scope" });
  if (error) dbLog('error', '[DB] saveSettings:', error);
  return { error };
}

/**
 * Upsert ONLY the ai_config blob (feature flags for the Claude assistant).
 * Kept separate from saveSettings so the AI Settings panel can persist its
 * toggles without round-tripping the (potentially large) masters/catalog
 * blobs, and without colliding with the debounced Masters save path.
 *
 * PostgREST upsert (ON CONFLICT DO UPDATE) only writes the columns present
 * in the payload, so masters/catalog on the existing row are preserved.
 *
 * IMPORTANT: never put the Anthropic API key in here — ai_config is
 * company-wide-readable. The key lives only as the ANTHROPIC_API_KEY
 * server-side secret consumed by the edge function. See add_ai_config_v1.sql.
 */
export async function saveAiConfig(aiConfig, scope = "org") {
  if (!isSupabaseConfigured) return { error: null };
  const { error } = await supabase
    .from("app_settings")
    .upsert({ scope, ai_config: aiConfig || {} }, { onConflict: "scope" });
  if (error) dbLog('error', '[DB] saveAiConfig:', error);
  return { error };
}

/**
 * Subscribe to remote changes on the org settings row. Called once from
 * SmartCRM after initial load; the callback receives `{ masters, catalog }`
 * whenever another user / another tab writes the row, so the React state
 * can be re-hydrated without a full page reload.
 *
 * Returns an unsubscribe function for the effect cleanup.
 */
export function subscribeToSettings(scope = "org", callback) {
  if (!isSupabaseConfigured) return () => {};
  const channel = supabase
    .channel(`app_settings_${scope}`)
    .on("postgres_changes",
      { event: "*", schema: "public", table: "app_settings", filter: `scope=eq.${scope}` },
      (payload) => {
        const row = payload.new || {};
        callback({
          masters: row.masters || {},
          catalog: row.catalog || [],
          aiConfig: row.ai_config || {},
          updatedAt: row.updated_at,
          updatedBy: row.updated_by,
        });
      })
    .subscribe();
  return () => supabase.removeChannel(channel);
}

// ═══════════════════════════════════════════════════════════════════
// AUDIT LOG
// ═══════════════════════════════════════════════════════════════════

export async function logAudit(userId, action, tableName, recordId, oldData, newData) {
  if (!isSupabaseConfigured) return;
  await supabase.from("audit_log").insert({
    user_id: userId,
    action,
    table_name: tableName,
    record_id: recordId,
    old_data: oldData,
    new_data: newData,
  });
}

// ═══════════════════════════════════════════════════════════════════
// USER TABLE VIEWS — per-user saved column presets
// ═══════════════════════════════════════════════════════════════════
// Storage for the column-picker / saved-views feature on Pipeline,
// Leads, and Accounts lists. See supabase/user_table_views_v1.sql
// for the schema and the "no auto-rearrange" rationale.
//
// All helpers degrade gracefully when Supabase isn't configured —
// they fall back to localStorage so dev/offline still works. The
// localStorage fallback is keyed by (userId, module) so two users on
// the same browser can't see each other's views.

const LS_USER_VIEWS_KEY = (userId, module) =>
  `smartcrm_user_views::${userId}::${module}`;

const lsLoadViews = (userId, module) => {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(LS_USER_VIEWS_KEY(userId, module));
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
};

const lsSaveViews = (userId, module, views) => {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(LS_USER_VIEWS_KEY(userId, module), JSON.stringify(views));
  } catch {}
};

/**
 * Return all saved views for a (user, module) pair, ordered with the
 * default first then by name. Empty array means "no saved views" — the
 * caller should fall back to its built-in default column registry.
 */
/**
 * Next human document number from the shared DB counter (doc_numbers_v1.sql).
 * kind: "quote:26-27" | "contract". Returns a number, or null when the
 * database can't be reached (callers fall back to a local guess).
 */
export async function allocateDocNo(kind, min) {
  if (!isSupabaseConfigured) return null;
  try {
    // p_min: the number may not be lower than this (office "continue from").
    const args = Number(min) > 1 ? { p_kind: kind, p_min: Number(min) } : { p_kind: kind };
    const { data, error } = await supabase.rpc("allocate_doc_no", args);
    if (error || data == null) { dbLog("warn", "[DB] allocate_doc_no:", error); return null; }
    return Number(data);
  } catch (e) {
    dbLog("warn", "[DB] allocate_doc_no:", e);
    return null;
  }
}

/**
 * Saved states of these quotes, from quotation_versions (written by a
 * trigger: supabase/quotation_versions_v1.sql). Snapshots come back in the
 * app's field names. { rows, error } — error "missing" when the migration
 * has not been run yet.
 */
export async function loadQuoteVersions(quoteIds) {
  const ids = (quoteIds || []).filter(Boolean);
  if (!isSupabaseConfigured || !ids.length) return { rows: [], error: "" };
  try {
    const { data, error } = await supabase.from("quotation_versions")
      .select("id, quote_id, changed_at, changed_by, kind, note, snapshot")
      .in("quote_id", ids).order("changed_at", { ascending: false }).limit(1000); // newest 1000; the panel sorts
    if (error) {
      const missing = error.code === "42P01" || error.code === "PGRST205" || /quotation_versions/.test(error.message || "");
      return { rows: [], error: missing ? "missing" : (error.message || "Could not load the history") };
    }
    return { rows: (data || []).map((r) => ({
      id: r.id, quoteId: r.quote_id, changedAt: r.changed_at, changedBy: r.changed_by || "", kind: r.kind, note: r.note || "",
      snapshot: toCamel(r.snapshot || {}, "quotes"),
    })), error: "" };
  } catch (e) {
    return { rows: [], error: String(e?.message || e) };
  }
}

export async function loadUserTableViews(userId, module) {
  if (!userId || !module) return [];
  if (!isSupabaseConfigured) return lsLoadViews(userId, module);
  const { data, error } = await supabase
    .from("user_table_views")
    .select("id, user_id, module, name, is_default, column_config, updated_at")
    .eq("user_id", userId)
    .eq("module", module)
    .order("is_default", { ascending: false })
    .order("name", { ascending: true });
  if (error) { dbLog('error', '[DB] loadUserTableViews:', error); return []; }
  return (data || []).map(r => ({
    id: r.id,
    userId: r.user_id,
    module: r.module,
    name: r.name,
    isDefault: r.is_default,
    columnConfig: r.column_config || [],
    updatedAt: r.updated_at,
  }));
}

/**
 * Upsert a saved view by (user_id, module, name). Saving the same name
 * again overwrites — that's the intended "save changes" behaviour. To
 * create a copy under a new label, the caller passes a fresh `name`.
 *
 * If `isDefault` is true the DB trigger transparently flips every
 * other view for the same (user, module) to is_default = false, so
 * the caller doesn't need a separate "unset default" round-trip.
 *
 * Returns the saved view (with id) or `{ error }` on failure.
 */
export async function saveUserTableView({ userId, module, name, columnConfig, isDefault = false }) {
  if (!userId || !module || !name) return { error: "missing required fields" };
  if (!isSupabaseConfigured) {
    // Local-only fallback. Mirror the trigger's "single default" rule.
    const all = lsLoadViews(userId, module);
    const existing = all.find(v => v.name === name);
    const id = existing?.id || `lv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const next = { id, userId, module, name, isDefault, columnConfig, updatedAt: new Date().toISOString() };
    let merged = all.filter(v => v.name !== name);
    if (isDefault) merged = merged.map(v => ({ ...v, isDefault: false }));
    merged.push(next);
    lsSaveViews(userId, module, merged);
    return next;
  }
  const { data, error } = await supabase
    .from("user_table_views")
    .upsert({
      user_id: userId,
      module,
      name,
      is_default: isDefault,
      column_config: columnConfig,
    }, { onConflict: "user_id,module,name" })
    .select()
    .single();
  if (error) { dbLog('error', '[DB] saveUserTableView:', error); return { error }; }
  return {
    id: data.id, userId: data.user_id, module: data.module, name: data.name,
    isDefault: data.is_default, columnConfig: data.column_config || [],
    updatedAt: data.updated_at,
  };
}

/**
 * Mark a view as the default for its (user, module). The DB trigger
 * unsets the previous default in the same transaction.
 */
export async function setDefaultUserTableView(viewId, userId, module) {
  if (!isSupabaseConfigured) {
    const all = lsLoadViews(userId, module).map(v => ({ ...v, isDefault: v.id === viewId }));
    lsSaveViews(userId, module, all);
    return { error: null };
  }
  const { error } = await supabase
    .from("user_table_views")
    .update({ is_default: true })
    .eq("id", viewId);
  if (error) dbLog('error', '[DB] setDefaultUserTableView:', error);
  return { error };
}

/**
 * Hard-delete a saved view. RLS guarantees the caller can only delete
 * their own (the policy filters by user_id = get_crm_user_id()), so
 * we don't need to pass userId for safety — but we accept it for the
 * localStorage fallback path.
 */
export async function deleteUserTableView(viewId, userId, module) {
  if (!isSupabaseConfigured) {
    const all = lsLoadViews(userId, module).filter(v => v.id !== viewId);
    lsSaveViews(userId, module, all);
    return { error: null };
  }
  const { error } = await supabase
    .from("user_table_views")
    .delete()
    .eq("id", viewId);
  if (error) dbLog('error', '[DB] deleteUserTableView:', error);
  return { error };
}

// ═══════════════════════════════════════════════════════════════════
// PRODUCT RESOURCES — sales collateral library (URL-only)
// ═══════════════════════════════════════════════════════════════════
// Backed by supabase/product_resources_v1.sql. Files themselves live
// in Drive/Dropbox/SharePoint — we only persist the metadata + URL.
// Localstorage fallback keyed under a single key (org-wide visibility,
// no per-user scoping).

const LS_PRODUCT_RESOURCES_KEY = "smartcrm_product_resources";

const lsLoadResources = () => {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(LS_PRODUCT_RESOURCES_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
};
const lsSaveResources = (rows) => {
  if (typeof localStorage === "undefined") return;
  try { localStorage.setItem(LS_PRODUCT_RESOURCES_KEY, JSON.stringify(rows)); } catch {}
};

const rowToResource = (r) => ({
  id: r.id,
  productId: r.product_id,
  kind: r.kind,
  name: r.name,
  url: r.url,
  description: r.description || "",
  version: r.version || "",
  uploadedBy: r.uploaded_by || "",
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export async function loadProductResources() {
  if (!isSupabaseConfigured) return lsLoadResources();
  const { data, error } = await supabase
    .from("product_resources")
    .select("*")
    .order("updated_at", { ascending: false });
  if (error) { dbLog('error', '[DB] loadProductResources:', error); return []; }
  return (data || []).map(rowToResource);
}

export async function saveProductResource(resource) {
  // resource: { id?, productId, kind, name, url, description?, version? }
  if (!resource.productId || !resource.kind || !resource.name || !resource.url) {
    return { error: "missing required fields" };
  }
  if (!isSupabaseConfigured) {
    const all = lsLoadResources();
    const id = resource.id || `pr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const next = {
      id,
      productId: resource.productId,
      kind: resource.kind,
      name: resource.name,
      url: resource.url,
      description: resource.description || "",
      version: resource.version || "",
      uploadedBy: resource.uploadedBy || "",
      createdAt: resource.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const merged = [next, ...all.filter(r => r.id !== id)];
    lsSaveResources(merged);
    return next;
  }
  const payload = {
    product_id: resource.productId,
    kind: resource.kind,
    name: resource.name,
    url: resource.url,
    description: resource.description || "",
    version: resource.version || "",
  };
  let q;
  if (resource.id) {
    q = supabase.from("product_resources").update(payload).eq("id", resource.id).select().single();
  } else {
    q = supabase.from("product_resources").insert(payload).select().single();
  }
  const { data, error } = await q;
  if (error) { dbLog('error', '[DB] saveProductResource:', error); return { error }; }
  return rowToResource(data);
}

export async function deleteProductResource(id) {
  if (!isSupabaseConfigured) {
    lsSaveResources(lsLoadResources().filter(r => r.id !== id));
    return { error: null };
  }
  const { error } = await supabase.from("product_resources").delete().eq("id", id);
  if (error) dbLog('error', '[DB] deleteProductResource:', error);
  return { error };
}

// ═══════════════════════════════════════════════════════════════════
// EMAIL-TO-CRM AGENT (Module B) — queue reads + review writes
// ═══════════════════════════════════════════════════════════════════
// em_processed is deliberately NOT part of the JSONB app state or the
// localStorage mirror: it is agent metadata, append-heavy, and RLS-scoped
// (each user sees their own rows; global roles see all). The queue page
// reads it directly; realtime is unnecessary at E1 — a manual refresh
// matches how often anyone works this queue.

export async function loadEmailAgentQueue(limit = 200) {
  if (!isSupabaseConfigured) return { rows: [], error: "not-configured" };
  const { data, error } = await supabase
    .from("em_processed")
    .select("*")
    .order("processed_at", { ascending: false })
    .limit(limit);
  if (error) return { rows: [], error: error.message };
  // Generic snake→camel: em_processed keys are regular, no alias table needed.
  const camelKey = (k) => k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
  const rows = (data || []).map(r =>
    Object.fromEntries(Object.entries(r).map(([k, v]) => [camelKey(k), v])));
  return { rows, error: null };
}

// Review actions (RLS restricts to own rows / global roles): re-link to a
// chosen entity, or ignore. Column discipline lives here — only these
// fields are ever sent.
export async function reviewEmailActivity(fingerprint, patch, reviewerId) {
  if (!isSupabaseConfigured) return { error: "not-configured" };
  const allowed = {};
  if (patch.status) allowed.status = patch.status;
  if (patch.matchedEntityType !== undefined) allowed.matched_entity_type = patch.matchedEntityType;
  if (patch.matchedEntityId !== undefined) allowed.matched_entity_id = patch.matchedEntityId;
  allowed.reviewed_by = reviewerId || null;
  allowed.reviewed_at = new Date().toISOString();
  const { error } = await supabase.from("em_processed").update(allowed).eq("fingerprint", fingerprint);
  return { error: error?.message || null };
}

// ── E3: conditional suggestions (spec §7/§9) ─────────────────────────
// Pending suggestions load alongside the queue; approving applies the
// change to the target row UNDER THE USER'S JWT (their RLS decides),
// then marks the suggestion. Realtime propagates the entity change to
// every client, including this one.
import { CONDITIONAL_FIELDS as EM_CONDITIONAL_FIELDS } from "../../supabase/functions/em-ingest/logic.mjs";
export { EM_CONDITIONAL_FIELDS };

export async function loadEmSuggestions(fingerprints) {
  if (!isSupabaseConfigured || !fingerprints?.length) return { rows: [], error: null };
  const camelKey = (k) => k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
  const { data, error } = await supabase
    .from("em_suggested_updates").select("*")
    .in("fingerprint", fingerprints)
    .order("created_at", { ascending: false });
  if (error) return { rows: [], error: error.message };
  return {
    rows: (data || []).map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [camelKey(k), v]))),
    error: null,
  };
}

export async function decideEmSuggestion(sugg, approve, userId) {
  if (!isSupabaseConfigured) return { error: "not-configured" };
  if (approve) {
    const spec = EM_CONDITIONAL_FIELDS[`${sugg.entityType}:${sugg.field}`];
    if (!spec) return { error: `No apply mapping for ${sugg.entityType}:${sugg.field}` };
    const value = spec.isInt ? Number(sugg.newValue) : sugg.newValue;
    const { error: aerr } = await supabase.from(spec.table)
      .update({ [spec.column]: value, updated_at: new Date().toISOString() })
      .eq("id", sugg.entityId);
    if (aerr) return { error: `Couldn't apply: ${aerr.message}` };
  }
  const { error } = await supabase.from("em_suggested_updates")
    .update({ status: approve ? "approved" : "rejected", decided_by: userId, decided_at: new Date().toISOString() })
    .eq("id", sugg.id);
  return { error: error?.message || null };
}

export async function saveEmFeedback(fingerprint, feedback, userId) {
  if (!isSupabaseConfigured) return { error: "not-configured" };
  const { error } = await supabase.from("em_processed")
    .update({ feedback: (feedback || "").slice(0, 500), reviewed_by: userId, reviewed_at: new Date().toISOString() })
    .eq("fingerprint", fingerprint);
  return { error: error?.message || null };
}

export async function loadAgentConfig() {
  if (!isSupabaseConfigured) return { config: null, error: "not-configured" };
  const { data, error } = await supabase.from("agent_config").select("*").eq("scope", "org").maybeSingle();
  return { config: data || null, error: error?.message || null };
}

export async function saveAgentConfig(patch, userId) {
  if (!isSupabaseConfigured) return { error: "not-configured" };
  const { error } = await supabase.from("agent_config")
    .update({ ...patch, updated_by: userId || null, updated_at: new Date().toISOString() })
    .eq("scope", "org");
  return { error: error?.message || null };
}

// ═══════════════════════════════════════════════════════════════════
// RE-ENGAGEMENT AGENT (Module A) — queue reads + review writes
// ═══════════════════════════════════════════════════════════════════
// Same posture as the email agent: relational tables, RLS-scoped
// (owners see their queue, global roles see all), not part of the
// JSONB app state. Sending goes through send-email with the USER's
// JWT so the audit shows who actually approved.

const _camelRow = (r) =>
  Object.fromEntries(Object.entries(r).map(([k, v]) => [k.replace(/_([a-z])/g, (_, c) => c.toUpperCase()), v]));

export async function loadReQueue(limit = 300) {
  if (!isSupabaseConfigured) return { rows: [], error: "not-configured" };
  const { data: cands, error } = await supabase
    .from("re_candidates").select("*")
    .in("status", ["new", "drafted", "sent", "skipped"])
    .order("created_at", { ascending: false }).limit(limit);
  if (error) return { rows: [], error: error.message };
  const ids = (cands || []).filter(c => c.status !== "new").map(c => c.id);
  let draftsBy = {};
  if (ids.length) {
    const { data: drafts } = await supabase.from("re_drafts").select("*").in("candidate_id", ids);
    (drafts || []).forEach(d => { draftsBy[d.candidate_id] = _camelRow(d); });
  }
  return { rows: (cands || []).map(c => ({ ..._camelRow(c), draft: draftsBy[c.id] || null })), error: null };
}

// Approve + send: the caller has already sent the email via send-email
// (user JWT). This records the outcome and stamps the account cooldown.
export async function markReSent(candidateId, accountId, { subject, body, messageId }, userId) {
  if (!isSupabaseConfigured) return { error: "not-configured" };
  const now = new Date().toISOString();
  const { error: e1 } = await supabase.from("re_drafts")
    .update({ edited_subject: subject, edited_body: body, approved_by: userId, sent_at: now, send_message_id: messageId || "" })
    .eq("candidate_id", candidateId);
  if (e1) return { error: e1.message };
  const { error: e2 } = await supabase.from("re_candidates")
    .update({ status: "sent", decided_by: userId, decided_at: now }).eq("id", candidateId);
  if (e2) return { error: e2.message };
  // Cooldown stamp — RLS: account owner (or global) is exactly who's here.
  await supabase.from("accounts").update({ last_agent_followup_at: now.slice(0, 10) }).eq("id", accountId);
  return { error: null };
}

export async function skipReCandidate(candidateId, reason, userId, markDnc = false, accountId = null) {
  if (!isSupabaseConfigured) return { error: "not-configured" };
  const { error } = await supabase.from("re_candidates")
    .update({ status: "skipped", skip_reason: (reason || "").slice(0, 200), decided_by: userId, decided_at: new Date().toISOString() })
    .eq("id", candidateId);
  if (error) return { error: error.message };
  if (markDnc && accountId) {
    await supabase.from("accounts")
      .update({ do_not_contact: "Yes", do_not_contact_reason: "Marked from re-engagement queue" })
      .eq("id", accountId);
  }
  return { error: null };
}

// ═══════════════════════════════════════════════════════════════════
// SEED DATA MIGRATION
// ═══════════════════════════════════════════════════════════════════

/**
 * Migrate seed data to Supabase (run once)
 * Call from admin panel or console: window.__seedSupabase()
 */
export async function seedSupabase(seedData) {
  if (!isSupabaseConfigured) return { error: "Supabase not configured" };

  const order = ["accounts","contacts","leads","opps","activities","callReports",
    "tickets","contracts","collections","targets","quotes","commLogs","events","notes","files"];

  for (const mod of order) {
    if (seedData[mod]?.length) {
      dbLog('log', `[Seed] Upserting ${mod}: ${seedData[mod].length} records`);
      const { error } = await batchUpsert(mod, seedData[mod]);
      if (error) dbLog('error', `[Seed] Failed ${mod}:`, error);
    }
  }
  dbLog('log', "[Seed] Complete!");
  return { error: null };
}

// Export config status
export { isSupabaseConfigured };
