import { useState, useMemo, useEffect, useCallback, useRef } from "react";

// Data & Utils
import { INIT_USERS, PROD_MAP, STAGE_PROB, registerCatalog, registerMasters } from "./data/constants";
import {
  INIT_ACCOUNTS, INIT_CONTACTS, INIT_OPPS, INIT_ACTIVITIES,
  INIT_TICKETS, INIT_NOTES, INIT_FILES, INIT_MASTERS,
  INIT_PRODUCT_CATALOG, mergeCatalogSeed, INIT_ORG, INIT_TEAMS,
  INIT_LEADS, INIT_CALL_REPORTS, INIT_CONTRACTS, INIT_COLLECTIONS, INIT_TARGETS, INIT_PROJECTS,
  INIT_QUOTES, INIT_COMM_LOGS, INIT_EVENTS, BLANK_LEAD, BLANK_ACC, BLANK_CON, BLANK_TKT, BLANK_CONTRACT, INIT_UPDATES,
  BLANK_INVOICE, INIT_INVOICES, BLANK_OPP, BLANK_QUOTE, BLANK_CALL_REPORT
} from "./data/seed";
import { pendingLeaveFor, callPeople } from "./utils/teamSummary";
import { loadState, saveState, ErrorBoundary, today, refreshToday, uid, canWriteTargets, getScopedUserIds, isGlobalRole, normalizeRole, isValidLeadId, ACCESS_REQ_TYPE, parseAccessReq, canRoleWrite, isReadOnlyRole, canManageUsers, canSeeLeadAssignment, isLeadAssigner, leadAssigners, buildAssignerAlert, buildNotificationUpdate } from "./utils/helpers";
import { ToastContainer, notify, reportSyncError } from "./utils/toast";
import { CSS } from "./styles";

// Supabase integration
import { isSupabaseConfigured, supabase } from "./lib/supabase";
import { withLocalTestData } from "./data/localTestData.js";
import { recordLocalVersions, LOCAL_STORE_KEY as QUOTE_HISTORY_KEY } from "./lib/quotation/quoteHistory";
import { loadAllData, subscribeToAll, signOut as supabaseSignOut, seedSupabase, insertRecord, updateRecord, deleteRecord, restoreRecord, loadDeleted, loadSettings, saveSettings, saveAiConfig, subscribeToSettings, batchUpsert } from "./lib/db";
import { DEFAULT_AI_CONFIG } from "./utils/ai";

// Components
import Login from "./components/Login";
import ForcedPasswordChange from "./components/ForcedPasswordChange";
import Sidebar from "./components/Sidebar";
import Header from "./components/Header";
import Dashboard from "./components/Dashboard";
import Accounts from "./components/Accounts";
import Contacts from "./components/Contacts";
import Pipeline from "./components/Pipeline";
import Activities from "./components/Activities";
import Tickets from "./components/Tickets";
import Reports from "./components/Reports";
import Dashboards from "./components/Dashboards";
import MyPerformance from "./components/MyPerformance";
import PublicQuoteAccept from "./components/PublicQuoteAccept";
import PublicBillConfirm from "./components/PublicBillConfirm";
import PublicTerms from "./components/PublicTerms";
import { becameDelivered, handoverOf, accountsIds } from "./lib/quotation/handover";
import { consoleBucket } from "./lib/quotation/approvalConsole";
import { isProjectSize, projectFromOpp, nextProjectNumber, setProjectChoice } from "./lib/projects";
import Masters from "./components/Masters";
import AiSettings from "./components/AiSettings";
import OrgHierarchy from "./components/OrgHierarchy";
import TeamUsers from "./components/TeamUsers";
import LeadAssignment from "./components/LeadAssignment";
import EmailAgent from "./components/EmailAgent";
import ReEngagement from "./components/ReEngagement";
import Leads from "./components/Leads";
import CallReports from "./components/CallReports";
import Contracts from "./components/Contracts";
import Collections from "./components/Collections";
import Projects from "./components/Projects";
import Targets from "./components/Targets";
import Quotations from "./components/Quotations";
import QuoteAcceptLanding from "./components/QuoteAcceptLanding";
import CalendarView from "./components/CalendarView";
import CommLog from "./components/CommLog";
import BulkUpload from "./components/BulkUpload";
import Profile from "./components/Profile";
import QuickLogFAB from "./components/QuickLog";
import Updates from "./components/Updates";
import Help from "./components/Help";
import Trash from "./components/Trash";
import { registerOrgUsers } from "./components/shared";
import { guardCallSlots } from "./lib/callSlots";

// ── Session persistence with 30-min idle timeout ──
const SESSION_KEY = "smartcrm_session";
const IDLE_TIMEOUT = 30 * 60 * 1000; // 30 minutes

const loadSession = () => {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (Date.now() - s.lastActive > IDLE_TIMEOUT) {
      sessionStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(SESSION_KEY);
      return null;
    }
    return s.userId;
  } catch { return null; }
};
const saveSession = (userId) => {
  const data = JSON.stringify({ userId, lastActive: Date.now() });
  sessionStorage.setItem(SESSION_KEY, data);
  localStorage.setItem(SESSION_KEY, data);
};
const clearSession = () => {
  sessionStorage.removeItem(SESSION_KEY);
  localStorage.removeItem(SESSION_KEY);
};

// ═══════════════════════════════════════════════════════════════════
// DATA MIGRATION — runs on EVERY load, idempotent, NEVER discards user data.
//
// History note: previously a DATA_VERSION mismatch wiped localStorage and
// reseeded INIT_*. That destroyed user-entered records on every schema bump
// and (because the sync-to-Supabase diff treated the wipe as user deletes)
// cascaded the loss to the cloud. The version field is now metadata only;
// migrateState backfills missing arrays and missing fields in place.
// ═══════════════════════════════════════════════════════════════════
const DATA_VERSION = "v13"; // tracking-only; no longer triggers a reset

// Internal sync-state flag. Stamped on every record once it has been
// confirmed in the cloud (initial load, realtime echo, or a successful
// insert/update from this tab). mergeOnLoad uses presence/absence of this
// flag to classify local-only records on reload as either "stale ghost
// the cloud no longer has" (drop) or "genuinely never synced" (retry insert).
// Field name starts with "_" so toSnake (lib/db.js) strips it on outbound,
// keeping the DB schema clean.
const SYNC_STAMP_FIELD = "_syncedAt";

// The column that carries record ownership per module. Used to gate outbound
// writes: the app only pushes a record the current user is allowed to write
// (owner self / hierarchy downline / admin), so it never fires a write the DB
// RLS will reject — which otherwise showed up as "N changes could NOT be
// saved" toasts once company-wide READ let every rep load all records.
const OWNER_FIELD_BY_MODULE = {
  accounts: "owner", contacts: "owner", opps: "owner", leads: "assignedTo",
  activities: "owner", callReports: "marketingPerson", tickets: "assigned",
  contracts: "owner", collections: "owner", projects: "owner",
  targets: "userId", quotes: "owner", commLogs: "owner", events: "owner",
  notes: "owner", files: "owner", users: "id",
};

// True if a Supabase write error indicates a primary-key collision — i.e.
// the cloud already has a row with this id. We use this in mergeOnLoad's
// retry-insert path to distinguish "ghost record the cloud has under RLS /
// is_deleted=true / different owner" (drop locally, cloud is source of
// truth) from "genuinely never-synced row that needs to land in cloud".
// PostgREST surfaces unique-violations with code 23505; we also match on
// the message text as a belt-and-braces guard against future format drift.
const isDuplicateKeyError = (err) => {
  if (!err) return false;
  const code = err.code || err.details?.code || "";
  if (String(code) === "23505") return true;
  const msg = String(err.message || err.details || err.hint || "");
  return /duplicate key|unique constraint|already exists/i.test(msg);
};

// Strip every "_*" key from a record before diffing prev vs. next in the
// sync effect. Without this, stamping _syncedAt would itself look like a
// state change and trigger a second updateRecord round-trip on every sync.
const stripInternalFields = (rec) => {
  if (!rec || typeof rec !== "object") return rec;
  const out = {};
  for (const k of Object.keys(rec)) {
    if (k.charCodeAt(0) === 95 /* "_" */) continue;
    out[k] = rec[k];
  }
  return out;
};

function migrateState(raw) {
  if (!raw) return null;
  const s = { ...raw };

  // ── 0. Backfill any missing top-level arrays from INIT seeds ──
  // Adding a new module previously required bumping DATA_VERSION (which
  // wiped everything). Now we just fill in what's missing and leave
  // existing user data alone.
  if (!Array.isArray(s.accounts))    s.accounts    = INIT_ACCOUNTS;
  if (!Array.isArray(s.contacts))    s.contacts    = INIT_CONTACTS;
  if (!Array.isArray(s.opps))        s.opps        = INIT_OPPS;
  if (!Array.isArray(s.activities))  s.activities  = INIT_ACTIVITIES;
  if (!Array.isArray(s.tickets))     s.tickets     = INIT_TICKETS;
  if (!Array.isArray(s.notes))       s.notes       = INIT_NOTES;
  if (!Array.isArray(s.files))       s.files       = INIT_FILES;
  if (!s.masters || typeof s.masters !== "object") s.masters = INIT_MASTERS;
  if (!Array.isArray(s.catalog))     s.catalog     = INIT_PRODUCT_CATALOG;
  // Product lines added in code since this browser last saved get appended
  // without disturbing any product the org has edited. See mergeCatalogSeed.
  else                               s.catalog     = mergeCatalogSeed(s.catalog);
  if (!s.org || typeof s.org !== "object") s.org   = INIT_ORG;
  if (!Array.isArray(s.teams))       s.teams       = INIT_TEAMS;
  if (!Array.isArray(s.orgUsers))    s.orgUsers    = INIT_USERS;
  if (!Array.isArray(s.leads))       s.leads       = INIT_LEADS;
  if (!Array.isArray(s.callReports)) s.callReports = INIT_CALL_REPORTS;
  if (!Array.isArray(s.contracts))   s.contracts   = INIT_CONTRACTS;
  if (!Array.isArray(s.collections)) s.collections = INIT_COLLECTIONS;
  if (!Array.isArray(s.projects))    s.projects    = INIT_PROJECTS;
  if (!Array.isArray(s.invoices))    s.invoices    = INIT_INVOICES;
  if (!Array.isArray(s.targets))     s.targets     = INIT_TARGETS;
  if (!Array.isArray(s.quotes))      s.quotes      = INIT_QUOTES;
  if (!Array.isArray(s.commLogs))    s.commLogs    = INIT_COMM_LOGS;
  if (!Array.isArray(s.events))      s.events      = INIT_EVENTS;
  if (!s.customPermissions || typeof s.customPermissions !== "object") s.customPermissions = {};

  // Backfill any missing master sections without overwriting user edits.
  // INIT_MASTERS gains new keys over time (regions, slaHours, etc.); copy
  // only the keys the user hasn't already populated.
  if (s.masters && INIT_MASTERS) {
    for (const [k, v] of Object.entries(INIT_MASTERS)) {
      if (s.masters[k] === undefined) s.masters[k] = v;
    }
  }

  // ── 1. Contacts: build a lookup by email ──
  let allContacts = Array.isArray(s.contacts) ? [...s.contacts] : [];
  const byEmail = {};
  allContacts.forEach(c => { if (c.email) byEmail[c.email.toLowerCase()] = c; });
  let conSeq = allContacts.reduce((max, c) => {
    const m = c.contactId?.match(/CON-(\d+)/);
    return m ? Math.max(max, parseInt(m[1])) : max;
  }, 0);
  const newContacts = [];

  // ── 2. Leads: backfill missing fields & auto-create Contact records ──
  if (Array.isArray(s.leads)) {
    s.leads = s.leads.map(l => {
      // Ensure all new schema fields exist
      const patched = {
        addresses: [],
        salesTeam: [],
        contactRoles: {},
        additionalProducts: [],
        stageHistory: [],
        convertedOppIds: [],
        contactIds: [],
        ...l,
      };

      // If no contactIds yet, try to link or create a Contact record
      if (!patched.contactIds?.length && l.email) {
        const key = l.email.toLowerCase();
        let match = byEmail[key] || newContacts.find(c => c.email?.toLowerCase() === key);
        if (!match && l.contact) {
          // Auto-create a contact record for this lead's person
          conSeq++;
          match = {
            id: `c_mig_${l.id}`,
            contactId: `CON-${String(conSeq).padStart(3, "0")}`,
            name: l.contact,
            email: l.email,
            phone: l.phone || "",
            designation: l.designation || "",
            role: l.designation || "Contact",
            department: "",
            departments: [],
            products: l.product ? [l.product] : [],
            branches: [],
            countries: [],
            linkedOpps: [],
            accountId: l.accountId || "",
          };
          newContacts.push(match);
          byEmail[key] = match;
        }
        if (match) patched.contactIds = [match.id];
      }
      return patched;
    });
  }

  // ── 3. Opportunities: backfill missing fields ──
  if (Array.isArray(s.opps)) {
    // Continue the OPP-<year>-<NNN> sequence for any deal created without a
    // number (manual "Add Deal" historically left oppNo blank), so every
    // deal shows a stable, sortable opportunity number in the Pipeline.
    let oppSeq = s.opps.reduce((m, o) => {
      const x = o.oppNo && o.oppNo.match(/OPP-\d+-(\d+)/);
      return x ? Math.max(m, parseInt(x[1], 10)) : m;
    }, 0);
    const oppYear = new Date().getFullYear();
    s.opps = s.opps.map(o => ({
      sourceLeadIds: [],
      contactRoles: [],
      forecastCategory: "Likely-Case",
      dealSize: "Medium",
      ...o,
      // Ensure products is always an array
      products: Array.isArray(o.products) ? o.products : (o.products ? [o.products] : []),
      oppNo: o.oppNo || `OPP-${oppYear}-${String(++oppSeq).padStart(3, "0")}`,
    }));
  }

  // ── 4. Accounts: ensure products is always an array ──
  if (Array.isArray(s.accounts)) {
    // One-time lineage backfill for accounts created before end-to-end ID
    // tracking landed: match each account to its winning opportunity (the
    // opp pointing at this account) and inherit oppNo + originating-lead ids
    // so the lead → opp → account chain is complete for historical records.
    // Idempotent — only fills blanks, so it no-ops once populated.
    const oppByAccount = {};
    (s.opps || []).forEach(o => {
      if (!o.accountId) return;
      // Prefer a Won opp; otherwise the first opp linked to the account.
      if (!oppByAccount[o.accountId] || o.stage === "Won") oppByAccount[o.accountId] = o;
    });
    s.accounts = s.accounts.map(a => {
      const src = oppByAccount[a.id];
      return {
        ...a,
        products: Array.isArray(a.products) ? a.products : (a.products ? [a.products] : []),
        sourceOppId:  a.sourceOppId  || src?.id || "",
        oppNo:        a.oppNo         || src?.oppNo || "",
        sourceLeadId: a.sourceLeadId || (src?.sourceLeadIds || [])[0] || "",
        leadId:       a.leadId        || src?.leadId || "",
      };
    });
  }

  // ── 5. Add newly-created contacts ──
  if (newContacts.length) {
    s.contacts = [...allContacts, ...newContacts];
  }

  // ── 6. Updates: seed if missing ──
  if (!Array.isArray(s.updates)) {
    s.updates = INIT_UPDATES;
  }

  return s;
}

export default function SmartCRM() {
  const saved = useMemo(() => {
    const raw = loadState();
    // Always migrate; never discard. migrateState backfills missing arrays
    // and missing fields from INIT seeds without touching existing records.
    // For brand-new browsers (raw === null) it returns null, so we hand it
    // a minimal seed object so first-run gets the demo data.
    const base = raw || {
      accounts: INIT_ACCOUNTS, contacts: INIT_CONTACTS, opps: INIT_OPPS,
      activities: INIT_ACTIVITIES, tickets: INIT_TICKETS, notes: INIT_NOTES,
      files: INIT_FILES, masters: INIT_MASTERS, catalog: INIT_PRODUCT_CATALOG,
      org: INIT_ORG, teams: INIT_TEAMS, orgUsers: INIT_USERS,
      leads: INIT_LEADS, callReports: INIT_CALL_REPORTS, contracts: INIT_CONTRACTS,
      collections: INIT_COLLECTIONS, projects: INIT_PROJECTS, invoices: INIT_INVOICES, targets: INIT_TARGETS, quotes: INIT_QUOTES,
      commLogs: INIT_COMM_LOGS, events: INIT_EVENTS, updates: INIT_UPDATES, customPermissions: {},
      aiConfig: DEFAULT_AI_CONFIG,
    };
    const st = migrateState(base);
    // Local test mode (dev server, no Supabase): sample users and records to test with.
    return import.meta.env.DEV && !isSupabaseConfigured ? withLocalTestData(st) : st;
  }, []);
  const [currentUser,setCurrentUser] = useState(() => loadSession());

  // ── Hash-based routing ──
  // Everyone lands on My Performance: their numbers, what's due today,
  // what's overdue and their scheduled calls. The Dashboard is #/dashboard.
  const HOME_PAGE = "myperf";
  const getPageFromHash = () => {
    const hash = window.location.hash.replace(/^#\/?/, "");
    return hash || HOME_PAGE;
  };
  const [page,_setPage] = useState(getPageFromHash);
  // Billing and Agreements open as panels over their own page; closing one
  // goes back to the page the user came from. A quote opened from them shows
  // on Quotations (focusQuoteId).
  const lastPageRef = useRef(HOME_PAGE);
  const [focusQuoteId, setFocusQuoteId] = useState("");
  const setPage = useCallback((p) => {
    _setPage(p);
    window.location.hash = p === HOME_PAGE ? "/" : `/${p}`;
  }, []);
  useEffect(() => {
    const onHash = () => _setPage(getPageFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => { if (page !== "billing" && page !== "agreements") lastPageRef.current = page; }, [page]);
  const [collapsed,setCollapsed]     = useState(false);
  // Phone-width sidebar drawer (see useIsMobile). Closed on every navigation.
  const [mobileNavOpen,setMobileNavOpen] = useState(false);
  // Visiting-card scanner → "Create a new lead": details wait here while we
  // switch to Leads, which opens Add Lead with them (then clears this).
  const [leadPrefill,setLeadPrefill] = useState(null);
  useEffect(() => { setMobileNavOpen(false); }, [page]);
  const [accounts,setAccounts]       = useState(saved?.accounts || INIT_ACCOUNTS);
  const [contacts,setContacts]       = useState(saved?.contacts || INIT_CONTACTS);
  const [opps,setOpps]               = useState(saved?.opps || INIT_OPPS);
  const [activities,setActivities]   = useState(saved?.activities || INIT_ACTIVITIES);
  const [tickets,setTickets]         = useState(saved?.tickets || INIT_TICKETS);
  const [notes,setNotes]             = useState(saved?.notes || INIT_NOTES);
  const [files,setFiles]             = useState(saved?.files || INIT_FILES);
  const [masters,setMasters]         = useState(saved?.masters || INIT_MASTERS);
  const [catalog,setCatalog]         = useState(saved?.catalog || INIT_PRODUCT_CATALOG);
  const [aiConfig,setAiConfig]       = useState(saved?.aiConfig || DEFAULT_AI_CONFIG);
  const [org,setOrg]                 = useState(saved?.org || INIT_ORG);
  const [teams,setTeams]             = useState(saved?.teams || INIT_TEAMS);
  const [orgUsers,setOrgUsers]       = useState(saved?.orgUsers || INIT_USERS);
  // Keep UserPill (shared.jsx) in sync with real Supabase users. Registered
  // during render (like registerMasters below), not in an effect — an effect
  // runs after the first paint, so every UserPill / userName() on the first
  // render showed raw ids ("u_se") until something else re-rendered.
  useMemo(() => { registerOrgUsers(orgUsers); }, [orgUsers]);
  // Keep PRODUCTS / PROD_MAP (constants.js) in sync with the live Masters catalog
  // so dropdowns app-wide reflect newly added/edited/deleted Product Lines.
  // NOTE: must run DURING render (useMemo), not in a post-commit useEffect.
  // These splice the shared constant arrays in place; mutating them does not
  // trigger a re-render, so an effect would update them only AFTER children
  // had already rendered with the old values (the "Masters change not showing
  // in the form" bug). Running during render guarantees children read the
  // fresh arrays in the same pass.
  useMemo(() => { registerCatalog(catalog); }, [catalog]);

  // ── One-time seed: product → line manager (PM) mapping ──────────────
  // Real Hans Infomatic ownership snapshot supplied by the COO:
  //   iCAFFE       → Amit Mopari
  //   E-ANNEX      → Amit Mopari
  //   WiseHandling → Shivbrata Bose
  //   WiseCargo    → Shivbrata Bose
  //   WiseCCS      → Shivbrata Bose
  //   WiseDox      → Ritesh Srivastava
  //   WiseTrax     → Lotak Mohapatra
  // Resolved by email (portable across environments where user IDs differ),
  // and only applied to products that don't already carry a lineManagerId so
  // an admin override in the Masters UI is never clobbered.
  useEffect(() => {
    if (!Array.isArray(orgUsers) || orgUsers.length === 0) return;
    if (!Array.isArray(catalog) || catalog.length === 0) return;
    const byEmail = {};
    orgUsers.forEach(u => { if (u.email) byEmail[u.email.trim().toLowerCase()] = u.id; });
    const lookup = (...emails) => {
      for (const e of emails) { const id = byEmail[e]; if (id) return id; }
      return "";
    };
    const SEED = {
      "iCAFFE":       lookup("amit@hansinfomatic.com","amit.mopari@hansinfomatic.com"),
      "E-ANNEX":      lookup("amit@hansinfomatic.com","amit.mopari@hansinfomatic.com"),
      "EANNEX":       lookup("amit@hansinfomatic.com","amit.mopari@hansinfomatic.com"),
      "WiseHandling": lookup("shivbrata.bose@hansinfomatic.com","shivbrata@hansinfomatic.com"),
      "WiseCargo":    lookup("shivbrata.bose@hansinfomatic.com","shivbrata@hansinfomatic.com"),
      "WiseCCS":      lookup("shivbrata.bose@hansinfomatic.com","shivbrata@hansinfomatic.com"),
      "WiseDox":      lookup("ritesh@hansinfomatic.com","ritesh.srivastava@hansinfomatic.com"),
      "WiseTrax":     lookup("lotak@hansinfomatic.com","lotak.mohapatra@hansinfomatic.com"),
      "AMS":          lookup("lotak@hansinfomatic.com","lotak.mohapatra@hansinfomatic.com"),
      // The three AMS filing lines inherit the AMS owner above. The remaining
      // catalogue products (WiseGSA, WiseStox, WiseFleet, WiseDo, BagTrack,
      // WiseHRMS, CRM Expert, VMS) have no PM declared yet — their leads stay
      // unrouted until an admin sets an owner in Masters → Product Catalogue.
      "AMSOcean":     lookup("lotak@hansinfomatic.com","lotak.mohapatra@hansinfomatic.com"),
      "AMSAir":       lookup("lotak@hansinfomatic.com","lotak.mohapatra@hansinfomatic.com"),
      "AMSIGM":       lookup("lotak@hansinfomatic.com","lotak.mohapatra@hansinfomatic.com"),
    };
    let dirty = false;
    const next = catalog.map(p => {
      if (p.lineManagerId) return p;
      const seedId = SEED[p.id] || SEED[p.name];
      if (!seedId) return p;
      dirty = true;
      return { ...p, lineManagerId: seedId };
    });
    if (dirty) setCatalog(next);
    // Re-run if user list grows (e.g. Amit added after first paint) so the
    // mapping eventually fills in once the matching user appears.
  }, [orgUsers, catalog]);
  // Keep ALL master-backed constants (CUST_TYPES, COUNTRIES, ACT_TYPES, VERTICALS,
  // LEAD_SOURCES, OPP_STAGES, BILL_TERMS, PAYMENT_MODES, QUOTE_STATUSES, etc.)
  // in sync with the live Masters editor so every dropdown/filter reflects edits.
  // useMemo (not useEffect) so the in-place array splices happen DURING render,
  // before child forms read them — otherwise a Masters edit (e.g. Business Type)
  // wouldn't appear in the form until an unrelated later re-render.
  useMemo(() => { registerMasters(masters); }, [masters]);
  // New CRM modules
  const [leads,setLeads]             = useState(saved?.leads || INIT_LEADS);
  const [callReports,setCallReports] = useState(saved?.callReports || INIT_CALL_REPORTS);
  const [contracts,setContracts]     = useState(saved?.contracts || INIT_CONTRACTS);
  const [collections,setCollections] = useState(saved?.collections || INIT_COLLECTIONS);
  const [projects,setProjects]       = useState(saved?.projects || INIT_PROJECTS);
  const [invoices,setInvoices]       = useState(saved?.invoices || INIT_INVOICES);
  const [targets,setTargets]         = useState(saved?.targets || INIT_TARGETS);
  const [quotes,setQuotes]           = useState(saved?.quotes || INIT_QUOTES);
  const [commLogs,setCommLogs]       = useState(saved?.commLogs || INIT_COMM_LOGS);
  const [events,setEvents]           = useState(saved?.events || INIT_EVENTS);
  const [updates,setUpdates]         = useState(saved?.updates || INIT_UPDATES);
  const [customPermissions,setCustomPermissions] = useState(saved?.customPermissions || {});

  // ── Derived: unread update count for current user ──
  const myUnreadCount = useMemo(() => {
    if (!currentUser) return 0;
    const allU = orgUsers || [];
    const dbUser = allU.find(u => u.id === currentUser);
    return (updates || []).filter(u => {
      if (u.archived) return false;
      const isRecipient = (u.recipientUserIds || []).includes(currentUser);
      const isAuthor    = u.createdBy === currentUser;
      if (!isRecipient && !isAuthor) return false;
      return (u.readStatus || {})[currentUser] !== "read";
    }).length;
  }, [updates, currentUser, orgUsers]);

  // ── Derived: leave requests waiting for this user's approval (Calendar badge) ──
  const leaveApprovalCount = useMemo(
    () => currentUser ? pendingLeaveFor(currentUser, events || [], orgUsers || []).length : 0,
    [currentUser, events, orgUsers]);

  // ── Role-scoped data visibility ──
  // Computes the set of user IDs whose records the current user may see.
  // High-privilege roles (admin/md/director/bd_lead) receive the full dataset.
  // line_mgr  → department peers; country_mgr → branch peers; others → self only.
  const _scopedIds = useMemo(() => getScopedUserIds(currentUser, orgUsers), [currentUser, orgUsers]);
  const _globalRole = useMemo(() => isGlobalRole(currentUser, orgUsers), [currentUser, orgUsers]);
  // Team & Users (org hierarchy + user credential management) is restricted to
  // top management only — Admin / MD / VP. Everyone else manages just their own
  // profile via the Profile page.
  const _canManageUsers = useMemo(() => canManageUsers((orgUsers || []).find(u => u.id === currentUser)?.role), [currentUser, orgUsers]);
  const _canSeeLeadAssign = useMemo(() => canSeeLeadAssignment((orgUsers || []).find(u => u.id === currentUser)?.role), [currentUser, orgUsers]);
  // Bounce a non-privileged user off restricted pages if reached via a direct
  // URL (the nav items are already hidden for them).
  useEffect(() => { if (page === "team" && orgUsers.length && !_canManageUsers) setPage(HOME_PAGE); }, [page, _canManageUsers, orgUsers.length]);
  useEffect(() => { if (page === "leadassign" && orgUsers.length && !_canSeeLeadAssign) setPage(HOME_PAGE); }, [page, _canSeeLeadAssign, orgUsers.length]);
  // ── Midnight rollover ──
  // `today` in utils/helpers is computed once at module load. CRM tabs stay
  // open for days, so without this the app kept yesterday's date until a hard
  // reload: isToday/isOverdue/isFuture all went stale and follow-ups quietly
  // stopped showing as due. refreshToday() updates the exported binding (a
  // live ES-module binding, so every importer sees it); bumping state is what
  // makes React re-render the now-stale date-derived views.
  const [, setDayStamp] = useState(today);
  useEffect(() => {
    const check = () => { if (refreshToday()) setDayStamp(today); };
    // A minute is well inside the smallest thing we render (a day) and costs
    // nothing; the focus/visibility hooks catch the laptop-reopened-at-9am
    // case immediately rather than up to a minute later.
    const timer = setInterval(check, 60_000);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  // Latest write scope, held in a ref so the sync effect (deps: [syncModules])
  // always reads current values without re-subscribing. Write rule (matches
  // the DB RLS): a user may write records they OWN + their HIERARCHY downline,
  // and admins/global roles may write anything.
  const _scopeRef = useRef({ global: true, ids: new Set(), me: null });
  _scopeRef.current = { global: _globalRole, ids: _scopedIds, me: currentUser };
  // Finance is a cross-cutting role: it needs company-wide read on the
  // financial tables (accounts / contracts / collections) so it can run the
  // account-number approval queue and manage billing for records it doesn't
  // own. On every other module finance is scoped like anyone else.
  const _financeRole = useMemo(() => {
    const r = (orgUsers || []).find(u => u.id === currentUser)?.role;
    return r === "finance";
  }, [currentUser, orgUsers]);
  // Quote desk (Quote → Accounts flow): Finance plus the approvers and the
  // Accounts team picked in Masters → Quotation → Config. They act on quotes
  // they don't own (approve, raise the bill, record the customer's
  // confirmation), so they see every quote and their quote edits sync —
  // mirrored in the DB by is_quote_desk_member() (quote_to_accounts_v1.sql).
  const _quoteDesk = useMemo(() => {
    if (_financeRole) return true;
    const qc = masters?.quotation?.quoteConfig || {};
    // People picked for an approval level count too, or they could not see the quotes they approve.
    const levelIds = (Array.isArray(qc.approvalLevels) ? qc.approvalLevels : []).flatMap(l => Array.isArray(l?.userIds) ? l.userIds : []);
    const ids = [...(Array.isArray(qc.approverIds) ? qc.approverIds : []), ...(Array.isArray(qc.accountsUserIds) ? qc.accountsUserIds : []), ...levelIds];
    return !!currentUser && ids.includes(currentUser);
  }, [masters, currentUser, _financeRole]);
  // Approvals & Pricing console: Admin, MD, Director, and anyone picked as a quote approver or on an approval level.
  const _canApprovals = useMemo(() => {
    const role = String((orgUsers || []).find(u => u.id === currentUser)?.role || "").toLowerCase();
    if (["admin", "md", "director"].includes(role)) return true;
    const qc = masters?.quotation?.quoteConfig || {};
    const levelIds = (Array.isArray(qc.approvalLevels) ? qc.approvalLevels : []).flatMap(l => Array.isArray(l?.userIds) ? l.userIds : []);
    return !!currentUser && [...(Array.isArray(qc.approverIds) ? qc.approverIds : []), ...levelIds].includes(currentUser);
  }, [masters, currentUser, orgUsers]);
  _scopeRef.current.quoteDesk = _quoteDesk;
  // Billing (Post-sales menu): Accounts, Finance and managers, as on the Quotations page.
  const _canBill = useMemo(() => _financeRole || _globalRole || accountsIds(masters?.quotation?.quoteConfig || {}, orgUsers || []).includes(currentUser), [_financeRole, _globalRole, masters, orgUsers, currentUser]);
  // Support roles (support engineer, tech lead) are cross-cutting: to service
  // tickets they need to see ALL accounts, contacts, leads, opportunities and
  // tickets (a ticket must link to an account they likely don't own). They are
  // scoped like anyone else on everything else.
  const _supportRole = useMemo(() => {
    const r = (orgUsers || []).find(u => u.id === currentUser)?.role;
    return r === "support" || r === "tech_lead";
  }, [currentUser, orgUsers]);
  // Can this user write the org Masters/Catalog (app_settings)? If not, we
  // skip the cloud save so scoped users don't get a scary RLS-reject toast.
  const _canWriteSettings = useMemo(() => {
    const r = (orgUsers || []).find(u => u.id === currentUser)?.role;
    return ["admin","md","director","vp_sales_mkt","line_mgr","country_mgr","bd_lead"].includes(r);
  }, [currentUser, orgUsers]);

  // ── Auto-route unowned leads to their product's line manager ──────────
  // Bulk uploads regularly arrive with assignedTo blank. Without routing
  // they sit invisible to every scoped user (since visibleLeads now requires
  // ownership) and only admins see them — which means real follow-up never
  // happens. We close the gap on every load by patching any blank-owner
  // lead with its product's lineManagerId. The PM can then re-assign down
  // to a sales rep from their own dashboard.
  //
  // Idempotent: only patches rows where assignedTo is currently empty AND
  // a non-empty lineManagerId exists for that product. Re-running has no
  // effect once everything is routed. We do NOT touch leads whose product
  // is unmapped — those remain admin-only until a PM is set in Masters.
  const productOwnerById = useMemo(() => {
    const m = {};
    (catalog || []).forEach(p => { if (p.lineManagerId) { m[p.id] = p.lineManagerId; m[p.name] = p.lineManagerId; } });
    return m;
  }, [catalog]);

  useEffect(() => {
    if (!Array.isArray(leads) || leads.length === 0) return;
    if (Object.keys(productOwnerById).length === 0) return;
    let dirty = false;
    const next = leads.map(l => {
      if (l.isDeleted) return l;
      if (l.assignedTo) return l;
      const ownerId = productOwnerById[l.product];
      if (!ownerId) return l;
      dirty = true;
      return { ...l, assignedTo: ownerId };
    });
    if (dirty) setLeads(next);
  }, [leads, productOwnerById]);

  // Mirror routing for opportunities — same rationale: a deal with no owner
  // needs a PM to triage it, otherwise it's invisible to everyone but admins.
  useEffect(() => {
    if (!Array.isArray(opps) || opps.length === 0) return;
    if (Object.keys(productOwnerById).length === 0) return;
    let dirty = false;
    const next = opps.map(o => {
      if (o.isDeleted) return o;
      if (o.owner) return o;
      const firstProd = (o.products && o.products[0]) || (o.productSelection && o.productSelection[0]);
      const ownerId = productOwnerById[firstProd];
      if (!ownerId) return o;
      dirty = true;
      return { ...o, owner: ownerId };
    });
    if (dirty) setOpps(next);
  }, [opps, productOwnerById]);

  // ── 45-DAY DORMANCY ALERT ─────────────────────────────────────────────
  // Scans every account in the user's scope for the most recent touch
  // (activity, call report, comm log, calendar event). Anything that
  // hasn't been touched in 45+ days surfaces as a single summary toast
  // PER LOGIN SESSION — repeating it on every render would be hostile.
  // Sales VP / managers see their full downline's accounts; sales execs
  // see only their own. Account ownership comes via account.owner.
  // ── COMBINED STARTUP ALERTS (dormancy + renewal) ──────────────────────
  // Single session-once toast that combines:
  //  • accounts dormant 45+ days (across activities/callReports/commLogs/events)
  //  • Active contracts expiring in the next 60 days
  // Renewal lines are throttled per-contract via renewalNotifiedAt — once a
  // contract has been mentioned in a toast, we won't re-alert for 30 days
  // even across sessions. Dormancy stays session-only (it self-heals when
  // the user logs an activity).
  const _startupAlertedRef = useRef(false);
  useEffect(() => {
    if (!currentUser) return;
    if (_startupAlertedRef.current) return;
    // Throttle across page refreshes: a browser reload resets the ref, so the
    // heads-up toast used to fire on EVERY refresh. Persist a per-user "last
    // shown" date and show it at most once per calendar day.
    const _alertKey = `scrm_startupAlert_${currentUser}`;
    try {
      if (localStorage.getItem(_alertKey) === today) { _startupAlertedRef.current = true; return; }
    } catch { /* localStorage unavailable — fall through and show once */ }

    /* ── Dormancy scan ── */
    const DORMANCY_DAYS = 45;
    const dormCutoffMs = Date.now() - DORMANCY_DAYS * 24 * 60 * 60 * 1000;
    const latestByAcc = {};
    const bump = (accId, dateStr) => {
      if (!accId || !dateStr) return;
      const t = new Date(dateStr).getTime();
      if (Number.isNaN(t)) return;
      if (!latestByAcc[accId] || t > latestByAcc[accId]) latestByAcc[accId] = t;
    };
    (activities  || []).forEach(a => bump(a.accountId, a.date));
    (callReports || []).forEach(c => bump(c.accountId, c.callDate));
    (commLogs    || []).forEach(c => bump(c.accountId, c.date));
    (events      || []).forEach(e => bump(e.accountId, e.date));

    const dormant = (accounts || []).filter(a => {
      if (a.isDeleted) return false;
      if (a.status === "Inactive" || a.status === "Closed") return false;
      if (!_globalRole && !(a.owner && _scopedIds.has(a.owner))) return false;
      const last = latestByAcc[a.id]
        || (a.lastContactDate ? new Date(a.lastContactDate).getTime() : 0)
        || (a.updatedAt       ? new Date(a.updatedAt).getTime()       : 0)
        || (a.createdAt       ? new Date(a.createdAt).getTime()       : 0);
      if (!last) return false;
      return last < dormCutoffMs;
    });

    /* ── Renewal scan with per-contract throttle ── */
    const RENEWAL_WINDOW_DAYS = 60;
    const RENEWAL_THROTTLE_DAYS = 30;
    const todayMid = new Date(); todayMid.setHours(0,0,0,0);
    const renewalCutoff = new Date(todayMid); renewalCutoff.setDate(renewalCutoff.getDate() + RENEWAL_WINDOW_DAYS);
    const throttleMs = RENEWAL_THROTTLE_DAYS * 24 * 60 * 60 * 1000;
    const nowMs = Date.now();

    const due = (contracts || []).filter(c => {
      if (c.isDeleted) return false;
      if (c.status !== "Active" && c.status !== "Live") return false;
      if (!c.endDate) return false;
      if (!_globalRole && !(c.owner && _scopedIds.has(c.owner))) return false;
      const end = new Date(c.endDate);
      if (end < todayMid || end > renewalCutoff) return false;
      // Skip if we already alerted on this contract within the throttle window
      if (c.renewalNotifiedAt) {
        const notifiedMs = new Date(c.renewalNotifiedAt).getTime();
        if (!Number.isNaN(notifiedMs) && (nowMs - notifiedMs) < throttleMs) return false;
      }
      return true;
    });

    // ── Tender bid calendar: submission within 7 days, EMD/PBG expiring within 14 ──
    const bidCutoff = new Date(todayMid); bidCutoff.setDate(bidCutoff.getDate() + 7);
    const instrCutoff = new Date(todayMid); instrCutoff.setDate(instrCutoff.getDate() + 14);
    const _scoped = (o) => _globalRole || (o.owner && _scopedIds.has(o.owner));
    const tenderDue = (opps || []).filter(o => {
      if (o.isDeleted || !o.isTender || !_scoped(o)) return false;
      if (["Won", "Lost", "closed_won", "closed_lost"].includes(o.stage)) return false;
      const sub = o.submissionDate ? new Date(o.submissionDate) : null;
      return sub && sub >= todayMid && sub <= bidCutoff;
    });
    const instrumentDue = (opps || []).filter(o => {
      if (o.isDeleted || !o.isTender || !_scoped(o)) return false;
      const chk = (d) => { if (!d) return false; const dt = new Date(d); return dt >= todayMid && dt <= instrCutoff; };
      if (chk(o.emdValidity) || chk(o.pbgValidity)) return true;
      // Phase 3: also scan the live instrument register (skip closed instruments)
      return (o.bidInstruments || []).some(it => !["Returned","Forfeited","Expired"].includes(it.status) && chk(it.validTill));
    });

    if (dormant.length === 0 && due.length === 0 && tenderDue.length === 0 && instrumentDue.length === 0) return;
    _startupAlertedRef.current = true;
    try { localStorage.setItem(_alertKey, today); } catch { /* ignore */ }

    const parts = [];
    if (tenderDue.length > 0) {
      const s = tenderDue.slice(0, 3).map(o => o.title || o.tenderNo || "Tender").join(", ");
      const more = tenderDue.length > 3 ? ` +${tenderDue.length - 3}` : "";
      parts.push(`${tenderDue.length} tender bid${tenderDue.length>1?"s":""} closing in 7d (${s}${more})`);
    }
    if (instrumentDue.length > 0) {
      parts.push(`${instrumentDue.length} EMD/PBG instrument${instrumentDue.length>1?"s":""} expiring in 14d`);
    }
    if (dormant.length > 0) {
      const s = dormant.slice(0, 3).map(a => a.name).join(", ");
      const more = dormant.length > 3 ? ` +${dormant.length - 3}` : "";
      parts.push(`${dormant.length} dormant account${dormant.length>1?"s":""} (${s}${more})`);
    }
    if (due.length > 0) {
      const s = due.slice(0, 3).map(c => c.title || c.contractNo || "Untitled").join(", ");
      const more = due.length > 3 ? ` +${due.length - 3}` : "";
      parts.push(`${due.length} contract${due.length>1?"s":""} expiring in 60d (${s}${more})`);
    }
    notify.info(`Heads up — ${parts.join(" · ")}.`);

    // Stamp renewalNotifiedAt on the contracts we just alerted on
    if (due.length > 0) {
      const dueIds = new Set(due.map(c => c.id));
      const stamp = new Date().toISOString();
      setContracts(prev => prev.map(c => dueIds.has(c.id) ? { ...c, renewalNotifiedAt: stamp } : c));
    }
  }, [currentUser, accounts, contracts, opps, activities, callReports, commLogs, events, _scopedIds, _globalRole, setContracts]);

  // ── HELPER: Generate a renewal quote from an existing contract ────────
  // Wired into Contracts.jsx as the "Generate Renewal Quote" action. Drops
  // a Draft quote pre-filled with the contract's account, opp, product,
  // and value. Links back via supersedesQuoteId/contractId so reporting
  // can trace the renewal chain. Pushes the user to Quotations to finish.
  const generateRenewalQuote = useCallback((contract) => {
    if (!contract) return;
    const newQuote = {
      ...BLANK_QUOTE,
      id: `quo${uid()}`,
      title: `Renewal: ${contract.title || contract.contractNo || "Contract"}`,
      accountId: contract.accountId || "",
      oppId: contract.oppId || "",
      product: contract.product || "iCAFFE",
      productSelection: contract.productSelection || [],
      total: contract.value || 0,
      subtotal: contract.value || 0,
      version: 1,
      isFinal: false,
      status: "Draft",
      validity: "30 Days",
      terms: contract.terms || "",
      contractId: contract.id || "",
      owner: contract.owner || currentUser,
      createdDate: today,
      notes: `Auto-generated renewal draft from contract ${contract.contractNo || contract.id}. Review pricing before sending.`,
    };
    setQuotes(prev => [...prev, newQuote]);
    notify.success(`Renewal quote drafted for "${contract.title || contract.contractNo}". Open Quotations to finalise.`);
    setPage("quotations");
  }, [currentUser]);

  // ── Phase 5: Renewal/Expansion → Opportunity ──
  // Pushes a renewal (or upsell/expansion) deal into the Pipeline so it's
  // forecast & tracked like any other opportunity — not just a one-off quote.
  // Value is escalated by the contract's GRI % when applicable. Idempotent:
  // skips if an open renewal opp already exists for this contract's account.
  const generateRenewalOpportunity = useCallback((contract) => {
    if (!contract) return;
    const title = `Renewal: ${contract.title || contract.contractNo || "Contract"}`;
    const exists = opps.some(o => !o.isDeleted && o.accountId === contract.accountId && o.title === title
      && !["Won", "Lost", "closed_won", "closed_lost"].includes(o.stage));
    if (exists) { notify.info("An open renewal opportunity already exists for this contract."); setPage("pipeline"); return; }
    const gri = contract.griApplicable === "Yes" && +contract.griPercentage > 0;
    const value = gri ? Math.round((contract.value || 0) * (1 + (+contract.griPercentage) / 100) * 10) / 10 : (contract.value || 0);
    const newOpp = {
      ...BLANK_OPP,
      id: uid(),
      title,
      accountId: contract.accountId || "",
      products: (Array.isArray(contract.productSelection) && contract.productSelection.length)
        ? contract.productSelection.map(s => s.productId).filter(Boolean)
        : (contract.product ? [contract.product] : []),
      productSelection: Array.isArray(contract.productSelection) ? [...contract.productSelection] : [],
      stage: "Qualified",
      value,
      probability: 60,
      owner: contract.owner || currentUser,
      closeDate: contract.renewalDate || contract.endDate || "",
      source: "Existing Customer – Upsell",
      forecastCat: "Likely-Case",
      upsellFlag: true,
      notes: `Auto-created renewal/expansion from contract ${contract.contractNo || contract.id}.${gri ? ` GRI ${contract.griPercentage}% applied.` : ""}`,
      createdDate: today,
    };
    setOpps(prev => [...prev, newOpp]);
    notify.success(`Renewal opportunity created for "${contract.title || contract.contractNo}" — now in Pipeline.`);
    setPage("pipeline");
  }, [opps, currentUser]);

  // Roles allowed to soft-delete records. Tightened from the previous
  // (admin/md/director/vp_sales_mkt/line_mgr) per audit — irreversible
  // operations now require top-tier authority. Matches the *_delete RLS
  // policies in supabase/delete_reason_retention_v1.sql.
  const canDelete = useMemo(() => {
    const role = normalizeRole(orgUsers.find(u => u.id === currentUser)?.role);
    return ["admin","md","director"].includes(role);
  }, [currentUser, orgUsers]);
  // Targets are deliberately not self-settable, so this is narrower than the
  // generic write check. Mirrors the `targets_write` RLS policy — when the two
  // disagree the UI offers an edit the database then refuses, and the row
  // vanishes on the next reload.
  const _canWriteTargets = useMemo(
    () => canWriteTargets(orgUsers.find(u => u.id === currentUser)?.role),
    [currentUser, orgUsers]);

  // Only the same top-tier roles can restore from Trash — keeping the
  // restore gate aligned with the delete gate so the same people own
  // the irreversible side of the lifecycle.
  const canRestore = useMemo(() => {
    const role = normalizeRole(orgUsers.find(u => u.id === currentUser)?.role);
    return ["admin","md","director"].includes(role);
  }, [currentUser, orgUsers]);

  // canPurge — same set as canDelete; permanent (hard) deletion of
  // trashed rows is at least as sensitive as the original soft-delete.
  const canPurge = canDelete;

  // Exclude soft-deleted records from all visible arrays.
  //
  // Ownership gate: for non-global roles, only records owned by someone in
  // my scope are visible. Previously unowned records leaked to every user
  // because of a `!ownerField ||` escape hatch — fine when bd_lead was a
  // global role, but now that bd_leads and below are scoped, it meant
  // bulk-uploaded leads/opps with no assignedTo showed up in every rep's
  // list. Unassigned records now stay invisible to scoped users and only
  // appear to admins/MDs/directors (who can then route them).
  // ── HIERARCHY-SCOPED READ MODEL (Hans Infomatic policy, restored Jun 2026) ──
  // Each user sees only records they own plus their reporting-line downline
  // (solid + dotted), computed by getScopedUserIds. Global roles
  // (admin/md/director/vp_sales_mkt) see everything. Editing is gated
  // separately by canEditRecord(). Soft-deleted rows are always hidden here
  // (Trash reads raw state). The matching DB read RLS is scoped_read_v1.sql so
  // the boundary holds at the API layer too, not just the UI.
  //
  // Contacts and Updates stay company-wide: contacts have no owner field (they
  // are account-scoped) and Updates are broadcast announcements. Unassigned
  // leads/opps are auto-routed to the product line manager above, so strict
  // scoping doesn't strand them; collections keep unowned rows visible so
  // finance-uploaded invoices that haven't been routed yet aren't hidden.
  // Support roles are NOT exempt here (unlike accounts / tickets): the
  // support team owns onboarded accounts, not the sales pipeline, so they see
  // only leads they own or created (policy 3 Nov 2026). The DB enforces the
  // same boundary — leads_read_support_scope_v1.sql.
  const visibleLeads = useMemo(() => {
    const live = leads.filter(l => !l.isDeleted);
    if (_globalRole) return live;
    // Owner + hierarchy, PLUS assigner retention: whoever assigned/routed a
    // lead keeps READ visibility after handoff (incentives track it). Writes
    // stay owner-scoped via canEditRecord + RLS.
    return live.filter(l => (l.assignedTo && _scopedIds.has(l.assignedTo)) || isLeadAssigner(l, currentUser));
  }, [leads, _scopedIds, _globalRole, currentUser]);

  const visibleOpps = useMemo(() => {
    const live = opps.filter(o => !o.isDeleted);
    if (_globalRole || _supportRole) return live;
    // Assigner retention follows the lead into the pipeline: if I routed the
    // lead, I can watch the opportunity it converted into (read-only).
    const myRoutedLeads = leads.filter(l => !l.isDeleted && isLeadAssigner(l, currentUser));
    const routedLeadIds = new Set(myRoutedLeads.map(l => l.id));
    const routedOppIds = new Set(myRoutedLeads.flatMap(l => l.convertedOppIds || []));
    return live.filter(o => (o.owner && _scopedIds.has(o.owner))
      || routedOppIds.has(o.id)
      || (o.sourceLeadIds || []).some(id => routedLeadIds.has(id)));
  }, [opps, leads, _scopedIds, _globalRole, _supportRole, currentUser]);

  const visibleActivities = useMemo(() => {
    const live = activities.filter(a => !a.isDeleted);
    if (_globalRole) return live;
    return live.filter(a => a.owner && _scopedIds.has(a.owner));
  }, [activities, _scopedIds, _globalRole]);

  const visibleCallReports = useMemo(() => {
    const live = callReports.filter(cr => !cr.isDeleted);
    if (_globalRole) return live;
    // Anyone on the call counts — the logger or a participant. A tech lead
    // who joined a sales exec's demo sees it on their own calendar even
    // though the exec isn't in their reporting line.
    return live.filter(cr => callPeople(cr).some(id => _scopedIds.has(id)));
  }, [callReports, _scopedIds, _globalRole]);

  // Call slots: at most 2 calls per user per hour. The setters handed to
  // the screens where people add or move calls go through this guard, so a
  // 3rd call in a slot is never saved (forms check first and stay open;
  // this is the backstop). Only calls added or moved now are checked —
  // saved calls are never flagged or changed. Sync and imports use the raw
  // setters and are not affected.
  const _actRef = useRef(activities);  _actRef.current = activities;
  const _crRef  = useRef(callReports); _crRef.current  = callReports;
  const _usersRef = useRef(orgUsers); _usersRef.current = orgUsers;
  const _slotGuard = useCallback((kind, setter, mineRef, otherRef) => (upd) => {
    const nameOf = (id) => id === currentUser ? "" : (_usersRef.current.find(u => u.id === id)?.name || "");
    const apply = (p) => (typeof upd === "function" ? upd(p) : upd);
    // Tell the user once, from a snapshot; the updater itself stays pure.
    const preview = guardCallSlots(kind, mineRef.current, apply(mineRef.current), otherRef.current, { nameOf });
    if (preview.blocked.length) notify.error(preview.blocked[0].message + (preview.blocked.length > 1 ? ` (${preview.blocked.length} calls not saved.)` : ""), { duration: 9000 });
    setter(p => guardCallSlots(kind, p, apply(p), otherRef.current, { nameOf }).next);
  }, [currentUser]);
  const setActivitiesSlotted  = useMemo(() => _slotGuard("activity",   setActivities,  _actRef, _crRef),  [_slotGuard]);
  const setCallReportsSlotted = useMemo(() => _slotGuard("callReport", setCallReports, _crRef,  _actRef), [_slotGuard]);

  const visibleAccounts    = useMemo(() => {
    const live = accounts.filter(a => !a.isDeleted);
    if (_globalRole || _financeRole || _supportRole) return live;
    return live.filter(a => a.owner && _scopedIds.has(a.owner));
  }, [accounts, _scopedIds, _globalRole, _financeRole, _supportRole]);
  const visibleContacts    = useMemo(() => contacts.filter(c => !c.isDeleted), [contacts]);
  const visibleTickets     = useMemo(() => {
    const live = tickets.filter(t => !t.isDeleted);
    if (_globalRole || _supportRole) return live;
    return live.filter(t => t.assigned && _scopedIds.has(t.assigned));
  }, [tickets, _scopedIds, _globalRole, _supportRole]);
  const visibleContracts   = useMemo(() => {
    const live = contracts.filter(c => !c.isDeleted);
    if (_globalRole || _financeRole) return live;
    return live.filter(c => c.owner && _scopedIds.has(c.owner));
  }, [contracts, _scopedIds, _globalRole, _financeRole]);
  const visibleCollections = useMemo(() => {
    const live = collections.filter(c => !c.isDeleted);
    if (_globalRole || _financeRole) return live;
    return live.filter(c => !c.owner || _scopedIds.has(c.owner));
  }, [collections, _scopedIds, _globalRole, _financeRole]);
  const visibleProjects    = useMemo(() => {
    const live = projects.filter(p => !p.isDeleted);
    if (_globalRole) return live;
    return live.filter(p => p.owner && _scopedIds.has(p.owner));
  }, [projects, _scopedIds, _globalRole]);
  const visibleQuotes      = useMemo(() => {
    const live = quotes.filter(q => !q.isDeleted);
    if (_globalRole || _quoteDesk) return live;
    return live.filter(q => q.owner && _scopedIds.has(q.owner));
  }, [quotes, _scopedIds, _globalRole, _quoteDesk]);
  const visibleCommLogs    = useMemo(() => {
    const live = commLogs.filter(c => !c.isDeleted);
    if (_globalRole) return live;
    return live.filter(c => c.owner && _scopedIds.has(c.owner));
  }, [commLogs, _scopedIds, _globalRole]);
  const visibleEvents      = useMemo(() => {
    const live = events.filter(e => !e.isDeleted);
    if (_globalRole) return live;
    return live.filter(e => e.owner && _scopedIds.has(e.owner));
  }, [events, _scopedIds, _globalRole]);
  const visibleTargets     = useMemo(() => {
    const live = targets.filter(t => !t.isDeleted);
    if (_globalRole) return live;
    return live.filter(t => t.userId && _scopedIds.has(t.userId));
  }, [targets, _scopedIds, _globalRole]);
  const visibleInvoices    = useMemo(() => {
    const live = invoices.filter(i => !i.isDeleted);
    if (_globalRole || _financeRole) return live;
    return live.filter(i => i.owner && _scopedIds.has(i.owner));
  }, [invoices, _scopedIds, _globalRole, _financeRole]);
  const visibleUpdates     = useMemo(() => updates.filter(u => !u.isDeleted), [updates]);

  // ── Edit-access request / approval workflow ──
  // A user who hits a read-only (non-owned) record can request edit rights
  // from its owner. The request is stored as a comm_logs entry (type
  // "Access Request") so it shows in Communications and persists. The owner
  // approves/denies there; an approved entry grants the requester edit access
  // to that one record until the owner revokes it.
  const requestEditAccess = useCallback((recordType, recordId, recordLabel, ownerId) => {
    const me = (orgUsers || []).find(u => u.id === currentUser);
    const ownerUser = (orgUsers || []).find(u => u.id === ownerId);
    const dup = commLogs.some(e => {
      const p = parseAccessReq(e);
      return p && p.requestStatus !== "denied" && p.requesterId === currentUser
        && p.recordType === recordType && String(p.recordId) === String(recordId);
    });
    if (dup) { notify.info("You already have a request open for this record."); return; }
    const entry = {
      id: `cm_${uid()}`,
      type: ACCESS_REQ_TYPE,
      subject: `Edit-access request: ${recordLabel || recordType}`,
      body: JSON.stringify({ recordType, recordId, recordLabel: recordLabel || "", requesterId: currentUser, ownerId: ownerId || "", requestStatus: "pending" }),
      from: me?.email || me?.name || currentUser,
      to: ownerUser?.email || ownerUser?.name || ownerId || "",
      accountId: recordType === "account" ? recordId : "",
      contactId: "", oppId: "",
      date: new Date().toISOString().slice(0, 16).replace("T", " "),
      status: "Sent",
      owner: ownerId || currentUser, // surfaces in the owner's Communications
    };
    setCommLogs(p => [...p, entry]);
    notify.success("Edit-access request sent to the owner.");
  }, [commLogs, orgUsers, currentUser, setCommLogs]);

  // Owner (or admin) approves / denies / revokes a request from Communications.
  const respondEditAccess = useCallback((entryId, approve) => {
    setCommLogs(p => p.map(e => {
      if (e.id !== entryId) return e;
      const payload = parseAccessReq(e) || {};
      return {
        ...e,
        body: JSON.stringify({ ...payload, requestStatus: approve ? "approved" : "denied", respondedAt: new Date().toISOString(), respondedBy: currentUser }),
        status: "Replied",
      };
    }));
    notify.success(approve ? "Edit access granted." : "Request denied / access revoked.");
  }, [setCommLogs, currentUser]);

  // ── Session: persist login & track idle timeout ──
  const login = useCallback((userId) => { setCurrentUser(userId); saveSession(userId); }, []);
  useEffect(() => {
    if (!currentUser) return;
    saveSession(currentUser);
    const touch = () => saveSession(currentUser);
    const events = ["mousedown","keydown","scroll","touchstart"];
    events.forEach(e => window.addEventListener(e, touch, {passive:true}));
    const timer = setInterval(() => {
      try {
        const raw = localStorage.getItem(SESSION_KEY);
        if (raw) {
          const s = JSON.parse(raw);
          if (Date.now() - s.lastActive > IDLE_TIMEOUT) { clearSession(); setCurrentUser(null); }
        }
      } catch {}
    }, 60000);
    return () => { events.forEach(e => window.removeEventListener(e, touch)); clearInterval(timer); };
  }, [currentUser]);

  // ── Supabase sync: detect array changes via useEffect and sync to DB ──
  // SAFETY: this effect must NOT run until the initial cloud load has
  // resolved. Otherwise a local-state initialisation (or a future state
  // replacement) is read as "user deleted everything" and the diff
  // cascades DELETEs to Supabase, wiping the cloud copy too.
  const prevRef = useRef({});
  const syncReady = useRef(false);
  // Set to true on the FIRST sync-effect run after syncReady flipped on.
  // That first run re-snapshots prevRef from the post-mergeOnLoad state and
  // skips the diff — otherwise mergeOnLoad's local-state replacement would
  // be misread as user-driven changes and cascade to Supabase.
  const syncReadyAcknowledged = useRef(false);
  // Ids of records we've removed from local state purely to clean up stale
  // local cache (mergeOnLoad's duplicate-key drops). The cloud still has
  // these rows — we just couldn't see them via RLS — so the sync effect
  // MUST NOT interpret their disappearance as a user-initiated delete and
  // issue a soft-delete write. Each id is consumed (one-shot) on the next
  // diff-driven delete pass, then forgotten.
  const dropFromSyncRef = useRef(new Set());
  // ms-epoch of the last local masters/catalog edit. Used by the realtime
  // subscription to ignore stale echoes that pre-date a user's most recent
  // local edit (see comment on the subscription effect for the exact race).
  const lastLocalSettingsEditRef = useRef(0);
  const syncModules = useMemo(() => ({
    accounts, contacts, opps, activities, tickets, leads, callReports,
    contracts, collections, projects, targets, quotes, commLogs, events, notes, files,
    updates,
    users: orgUsers,
  }), [accounts,contacts,opps,activities,tickets,leads,callReports,contracts,collections,projects,targets,quotes,commLogs,events,notes,files,updates,orgUsers]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    // Until the initial cloud load completes (or Supabase is unconfigured),
    // just snapshot state and skip the diff. The first real diff fires only
    // when local state changes AFTER cloud-load has hydrated.
    if (!syncReady.current) {
      prevRef.current = { ...syncModules };
      return;
    }
    // First effect run after syncReady flipped to true: re-snapshot from the
    // post-mergeOnLoad state and skip. mergeOnLoad replaces local arrays
    // with cloud-authoritative versions (dropping stale local ghosts), and
    // we MUST NOT diff that replacement against the pre-load snapshot or
    // we'd cascade ghost-record soft-deletes back to Supabase for rows that
    // already exist (or were already deleted) on the cloud.
    if (!syncReadyAcknowledged.current) {
      syncReadyAcknowledged.current = true;
      prevRef.current = { ...syncModules };
      return;
    }
    const prev = prevRef.current;
    // Setter map for stamping `_syncedAt` on records once Supabase has
    // confirmed a successful insert/update. Without this, the next reload's
    // mergeOnLoad would treat newly-created (but successfully synced)
    // records as "never synced" and re-insert them on every load.
    const setterMap = {
      accounts: setAccounts, contacts: setContacts, opps: setOpps,
      activities: setActivities, tickets: setTickets, leads: setLeads,
      callReports: setCallReports, contracts: setContracts,
      collections: setCollections, targets: setTargets, quotes: setQuotes,
      commLogs: setCommLogs, events: setEvents, notes: setNotes,
      files: setFiles, users: setOrgUsers, updates: setUpdates,
    };
    const stampSynced = (module, id) => {
      const setter = setterMap[module];
      if (!setter || !id) return;
      const stamp = new Date().toISOString();
      setter(p => p.map(r => r.id === id ? { ...r, [SYNC_STAMP_FIELD]: stamp } : r));
    };
    // Wrap sync ops so any rejected promise / Supabase error surfaces as a
    // throttled toast instead of disappearing into the console. Local state
    // is already saved by the time we get here, so a sync failure means
    // "cloud out of sync" — important to show, but only once per burst.
    // On success, stamp `_syncedAt` so future mergeOnLoad runs can tell
    // confirmed-in-cloud records apart from never-synced local writes.
    const track = (op, label, module, id) => Promise.resolve(op)
      .then(res => {
        if (res?.error) reportSyncError(label, res.error);
        else if (module && id) stampSynced(module, id);
      })
      .catch(err => reportSyncError(label, err));
    // Can the current user write this record? admin/global → anything;
    // otherwise owner must be self or in their hierarchy downline. Two
    // deliberate widenings (the DB's RLS stays the final arbiter):
    //   • HANDOFF: if the PREVIOUS version's owner was in my scope, pushing
    //     the change must go through even though the NEW owner is outside my
    //     hierarchy — otherwise reassigning a lead/deal to a peer strands the
    //     transfer on this device (old owner stays visible to everyone else).
    //   • AUTHORED: records I created/routed (createdBy / assignedBy = me),
    //     e.g. the notification task owned by the assignee.
    // Records with no owner concept are allowed through.
    const canWriteRec = (module, rec, prevRec) => {
      const scope = _scopeRef.current;
      if (scope.global) return true;
      if (module === "quotes" && scope.quoteDesk) return true;
      const f = OWNER_FIELD_BY_MODULE[module];
      const owner = f ? rec?.[f] : null;
      if (!owner || scope.ids.has(owner)) return true;
      const prevOwner = f && prevRec ? prevRec[f] : null;
      if (prevOwner && scope.ids.has(prevOwner)) return true;
      return !!scope.me && (rec?.assignedBy === scope.me || rec?.createdBy === scope.me);
    };
    for (const [module, next] of Object.entries(syncModules)) {
      const old = prev[module];
      if (!old || old === next || !Array.isArray(next) || !Array.isArray(old)) continue;
      const prevIds = new Set(old.map(r => r.id));
      const nextIds = new Set(next.map(r => r.id));
      const dbModule = module === "users" ? "users" : module;
      // Inserts — a record with no _syncedAt stamp was authored on THIS
      // device (user-created), so push it regardless of owner (e.g. a lead
      // created for a colleague, or the assignee's notification task); the
      // DB insert policies are the arbiter. A stamped record newly appearing
      // in the diff is a cloud/realtime echo — never re-insert it.
      next.forEach(r => { if (r.id && !prevIds.has(r.id) && (!r[SYNC_STAMP_FIELD] || canWriteRec(module, r))) track(insertRecord(dbModule, r), `${module} insert`, module, r.id); });
      // Deletes (soft — deleteRecord now issues UPDATE is_deleted=true).
      // Suppress for ids we just dropped from local cache via mergeOnLoad's
      // duplicate-key path — the cloud still has those rows, our local
      // removal is housekeeping, not a user delete.
      old.forEach(r => {
        if (!r.id || nextIds.has(r.id)) return;
        if (dropFromSyncRef.current.has(r.id)) {
          dropFromSyncRef.current.delete(r.id); // one-shot: consume so a real later delete still propagates
          return;
        }
        if (!canWriteRec(module, r)) return;
        track(deleteRecord(dbModule, r.id, currentUser), `${module} delete`);
      });
      // Updates — only compare records that exist in both. Strip internal
      // "_*" fields (e.g. _syncedAt) before diffing so stamping on success
      // doesn't itself look like a state change and trigger a second
      // updateRecord round-trip on every sync (= infinite re-sync loop).
      next.forEach(r => {
        if (r.id && prevIds.has(r.id)) {
          const o = old.find(p => p.id === r.id);
          // Pass the previous version so a handoff (old owner in my scope →
          // new owner outside it) is still pushed — see canWriteRec.
          if (o && canWriteRec(module, r, o) && JSON.stringify(stripInternalFields(o)) !== JSON.stringify(stripInternalFields(r))) {
            track(updateRecord(dbModule, r.id, r), `${module} update`, module, r.id);
          }
        }
      });
    }
    prevRef.current = { ...syncModules };
  }, [syncModules]);

  // Quote history in local test mode (no database): keep each saved state of
  // every quote in this browser, as the quotation_versions trigger does on
  // the live CRM (supabase/quotation_versions_v1.sql).
  const prevQuotesForHistory = useRef(null);
  useEffect(() => {
    if (isSupabaseConfigured) return;
    const prev = prevQuotesForHistory.current;
    prevQuotesForHistory.current = quotes;
    try {
      const store = JSON.parse(localStorage.getItem(QUOTE_HISTORY_KEY) || "{}");
      const { store: next, changed } = recordLocalVersions(store, quotes, { by: currentUser || "", prevQuotes: prev || [] });
      if (changed) localStorage.setItem(QUOTE_HISTORY_KEY, JSON.stringify(next));
    } catch { /* storage full or blocked: local history is best effort */ }
  }, [quotes]);

  // ── Supabase: Load data from cloud on mount ──
  const [dbReady, setDbReady] = useState(!isSupabaseConfigured);
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    loadAllData().catch(err => {
      notify.error(`Couldn't reach the cloud: ${err?.message || "network error"}. Working in local-only mode — changes won't sync.`);
      return null;
    }).then(data => {
      // Aggregated counts of retry/drop outcomes across all modules, so the
      // user gets a single combined toast instead of one per module.
      const retryTotals = {}; // { [module]: number }  records we tried to push to cloud
      if (data) {
        // ── Merge-on-load (recovery + ghost cleanup) ──
        //
        // Earlier behaviour was a blind union (cloud + local-only), which
        // kept any local row the cloud didn't return — accumulating ghost
        // rows over time (soft-deleted by another user, hard-deleted from
        // the dashboard, reassigned out of RLS scope, never-synced because
        // an earlier insert silently failed). Edge had 60 leads, Chrome
        // 14, on the same login. Both browsers retried the ghosts every
        // load, but the user couldn't tell what was real.
        //
        // New policy: be aggressive about RECOVERING data, conservative
        // about deleting. For every local-only record:
        //   1. Retry insert against Supabase.
        //   2a. Success                    → record is now in cloud.
        //                                    Stamp _syncedAt so we don't
        //                                    redo the round-trip next load.
        //   2b. Duplicate-key (PK 23505)   → cloud already has this id (RLS
        //                                    is hiding it from us, or it's
        //                                    soft-deleted, or its owner
        //                                    moved out of our scope). The
        //                                    cloud is authoritative; drop
        //                                    from local cache. Use
        //                                    dropFromSyncRef so the diff
        //                                    pass doesn't soft-delete it.
        //   2c. Other error (network/RLS) → keep locally, surface to user.
        //                                    Will retry on next reload.
        //
        // Special case: records with `isDeleted: true` are kept in local
        // state untouched — they're stale soft-deletes echoed via realtime
        // and Trash needs them to render the restore list.
        //
        // Empty-cloud guard preserved: if the cloud returns 0 rows for a
        // module while local has data, that's indistinguishable from
        // "cloud unreachable" / "RLS hides everything", so we leave local
        // alone. We only act on local-only rows when the cloud has at
        // least one row for that module to anchor against.
        const stampNow = new Date().toISOString();
        // Push a set of never-synced local records to the cloud (recovery).
        // Safe in all cases: a successful insert stamps the row; a duplicate
        // key means the cloud already has it (RLS-hidden) so we drop the
        // local ghost; any other error (e.g. a permission/RLS rejection) is
        // surfaced LOUDLY via reportSyncError instead of dying in the console,
        // so genuinely-blocked data never strands silently.
        const pushRecords = (module, records, setter) => {
          // Only recover records the current user is allowed to write (own +
          // hierarchy + admin), PLUS records this user authored/routed
          // (createdBy / assignedBy = me — e.g. a lead created for a peer or
          // an assignee's notification task). Others belong to teammates and
          // would just be RLS-rejected — skip them silently.
          const scope = _scopeRef.current;
          const ownerField = OWNER_FIELD_BY_MODULE[module];
          const writable = scope.global ? records : records.filter(rec => {
            const owner = ownerField ? rec?.[ownerField] : null;
            if (!owner || scope.ids.has(owner)) return true;
            return !!scope.me && (rec?.assignedBy === scope.me || rec?.createdBy === scope.me);
          });
          if (!writable.length) return;
          retryTotals[module] = (retryTotals[module] || 0) + writable.length;
          writable.forEach(rec => {
            insertRecord(module === "users" ? "users" : module, rec)
              .then(res => {
                if (!res?.error) {
                  // eslint-disable-next-line no-console
                  console.log(`[recovery] ${module}/${rec.id} re-inserted to cloud`);
                  setter(p => p.map(r =>
                    r.id === rec.id ? { ...r, [SYNC_STAMP_FIELD]: new Date().toISOString() } : r
                  ));
                  return;
                }
                if (isDuplicateKeyError(res.error)) {
                  // eslint-disable-next-line no-console
                  console.log(`[mergeOnLoad] ${module}/${rec.id} already in cloud — dropping local copy.`);
                  dropFromSyncRef.current.add(rec.id);
                  setter(p => p.filter(r => r.id !== rec.id));
                  return;
                }
                reportSyncError(`${module} sync`, res.error);
              });
          });
        };
        const mergeOnLoad = (module, cloud, localArr, setter, retryInsert = true) => {
          const cloudArr = Array.isArray(cloud) ? cloud : [];
          const local = Array.isArray(localArr) ? localArr : [];
          if (cloudArr.length === 0 && local.length === 0) return;

          // Cloud returned no rows for this module — either it's genuinely
          // empty, or a read policy hides them from this user. Keep local
          // intact and STILL push never-synced local records: inserting is
          // safe (duplicate-key handled; permission errors surface) and is the
          // only path by which first-time / stranded data reaches the cloud.
          // mergeOnLoad never deletes, so an empty cloud cannot lose data.
          if (cloudArr.length === 0) {
            setter(local);
            if (retryInsert) pushRecords(module, local.filter(r => r && !r.isDeleted && !r[SYNC_STAMP_FIELD]), setter);
            return;
          }

          // Stamp every cloud row as synced (cloud is the source of truth
          // for ids we already have over there).
          const cloudStamped = cloudArr.map(r =>
            (r && typeof r === "object" && !r[SYNC_STAMP_FIELD])
              ? { ...r, [SYNC_STAMP_FIELD]: stampNow }
              : r
          );
          const cloudIds = new Set(cloudStamped.map(r => r?.id).filter(Boolean));
          const localOnly = local.filter(r => r?.id && !cloudIds.has(r.id));

          // Split: keep soft-deleted rows locally (Trash uses them); the
          // rest are candidates for retry-insert / duplicate-key cleanup.
          const keepSoftDeleted = localOnly.filter(r => r && r.isDeleted);
          const retryCandidates = localOnly.filter(r => r && !r.isDeleted);

          const merged = [...cloudStamped, ...keepSoftDeleted, ...retryCandidates];
          setter(merged);

          if (!retryInsert) return;
          pushRecords(module, retryCandidates, setter);
        };
        mergeOnLoad("accounts",     data.accounts,    accounts,    setAccounts);
        mergeOnLoad("contacts",     data.contacts,    contacts,    setContacts);
        mergeOnLoad("opps",         data.opps,        opps,        setOpps);
        mergeOnLoad("activities",   data.activities,  activities,  setActivities);
        mergeOnLoad("tickets",      data.tickets,     tickets,     setTickets);
        mergeOnLoad("leads",        data.leads,       leads,       setLeads);
        mergeOnLoad("callReports",  data.callReports, callReports, setCallReports);
        mergeOnLoad("contracts",    data.contracts,   contracts,   setContracts);
        mergeOnLoad("collections",  data.collections, collections, setCollections);
        mergeOnLoad("projects",     data.projects,    projects,    setProjects);
        mergeOnLoad("targets",      data.targets,     targets,     setTargets);
        mergeOnLoad("quotes",       data.quotes,      quotes,      setQuotes);
        mergeOnLoad("commLogs",     data.commLogs,    commLogs,    setCommLogs);
        mergeOnLoad("events",       data.events,      events,      setEvents);
        mergeOnLoad("notes",        data.notes,       notes,       setNotes);
        mergeOnLoad("files",        data.files,       files,       setFiles);
        mergeOnLoad("updates",      data.updates,     updates,     setUpdates);
      }
      // ── Recovery summary ────────────────────────────────────────
      // Aggregated user-facing feedback. Tells the user that their local
      // bulk-uploaded records are being pushed to the cloud now, so they
      // know not to refresh until it clears (and so they understand why
      // the count might shrink if some of them turn out to be ghosts the
      // cloud already has under RLS).
      const retrySum = Object.values(retryTotals).reduce((a, b) => a + b, 0);
      if (retrySum > 0) {
        const breakdown = Object.entries(retryTotals)
          .map(([m, n]) => `${n} ${m}`)
          .join(", ");
        notify.info(
          `Recovering ${retrySum} local record(s) (${breakdown}) to the cloud — keep this tab open until sync finishes.`,
        );
      }
      // ── Masters & Catalog (org-wide settings, JSONB blob) ──
      // Stored in app_settings table (see supabase/app_settings_v1.sql).
      // Deep-merge with INIT_MASTERS / INIT_PRODUCT_CATALOG defaults so any
      // master added in code since the last save fills in transparently —
      // older orgs don't lose new dropdowns just because their saved blob
      // pre-dates the schema addition.
      loadSettings().then(remote => {
        if (!remote) return;
        if (remote.masters && Object.keys(remote.masters).length > 0) {
          // Cloud row exists — cloud is authoritative for the keys it has,
          // local INIT_MASTERS fills in any new master added since.
          setMasters(prev => ({ ...INIT_MASTERS, ...prev, ...remote.masters }));
        }
        if (Array.isArray(remote.catalog) && remote.catalog.length > 0) {
          // Cloud is authoritative for the products it carries; seed products
          // added since the org last saved are appended (mergeCatalogSeed).
          setCatalog(mergeCatalogSeed(remote.catalog));
        }
        if (remote.aiConfig && Object.keys(remote.aiConfig).length > 0) {
          // Cloud is authoritative; merge over defaults so a newly added
          // feature flag fills in for orgs whose blob pre-dates it.
          setAiConfig(prev => ({ ...DEFAULT_AI_CONFIG, ...prev, ...remote.aiConfig, features: { ...DEFAULT_AI_CONFIG.features, ...(remote.aiConfig.features || {}) } }));
        }
      }).catch(err => {
        // eslint-disable-next-line no-console
        console.error('[settings] load failed:', err);
      });
      setDbReady(true);
      // Cloud is now the source of truth — start propagating local changes.
      // Any state transition that ran before this point (initial mount,
      // migrateState backfill, cloud hydration) is treated as setup, not
      // as user-driven inserts/deletes, so it won't cascade to Supabase.
      syncReady.current = true;
    });
    // Also load users from Supabase to get latest roles/profiles
    supabase.from("users").select("*").then(({data: dbUsers}) => {
      if (dbUsers?.length) {
        const mapped = dbUsers.map(u => ({
          id: u.id, name: u.name, email: u.email, initials: u.initials,
          role: u.role, lob: u.lob, country: u.country, active: u.active,
          branchId: u.branch_id, deptId: u.dept_id, joinDate: u.join_date,
          authUserId: u.auth_user_id, reportsTo: u.reports_to || undefined,
          dottedTo: Array.isArray(u.dotted_to) ? u.dotted_to : [],
        }));
        setOrgUsers(mapped);
      }
    });
  }, []);

  // ── Supabase: Realtime subscriptions ──
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    // Defensive realtime handlers:
    // - INSERT: skip if id already exists locally (avoids duplicates from
    //   echo of our own writes during the round-trip).
    // - UPDATE: shallow-merge instead of full replace, so a partial
    //   payload (e.g. RLS-filtered columns) cannot clobber local fields
    //   with undefined.
    // - DELETE: never hard-remove from local state. Our app uses soft
    //   delete (isDeleted=true) exclusively; an out-of-band hard DELETE
    //   from the DB (manual SQL, dashboard, future purge job) should NOT
    //   silently destroy the user's local copy. We flag it as deleted
    //   instead so the record stays available in Trash for recovery.
    const makeHandler = (setter) => ({ type, record, oldRecord }) => {
      if (type === "INSERT") {
        if (!record?.id) return;
        // Stamp the incoming row as cloud-confirmed (realtime → DB origin).
        // Without this, INSERTs created by another tab/user arrive with no
        // _syncedAt, and the next mergeOnLoad would misclassify them as
        // never-synced local rows and fire a redundant retry-insert.
        const stamped = { ...record, [SYNC_STAMP_FIELD]: new Date().toISOString() };
        setter(p => {
          const existing = p.find(r => r.id === record.id);
          if (existing) {
            // Already present locally (likely an echo of our own write);
            // just stamp it as synced so the classifier sees it correctly.
            return p.map(r => r.id === record.id
              ? { ...r, [SYNC_STAMP_FIELD]: stamped[SYNC_STAMP_FIELD] }
              : r);
          }
          return [...p, stamped];
        });
      } else if (type === "UPDATE") {
        if (!record?.id) return;
        const stampedAt = new Date().toISOString();
        setter(p => p.map(r => r.id === record.id
          ? { ...r, ...record, [SYNC_STAMP_FIELD]: stampedAt }
          : r));
      } else if (type === "DELETE") {
        const id = oldRecord?.id;
        if (!id) return;
        setter(p => p.map(r => r.id === id
          ? { ...r, isDeleted: true, deletedAt: r.deletedAt || new Date().toISOString(), deletedBy: r.deletedBy || "supabase-delete" }
          : r));
      }
    };
    const unsub = subscribeToAll({
      // Core CRM entities
      accounts:    makeHandler(setAccounts),
      contacts:    makeHandler(setContacts),
      opps:        makeHandler(setOpps),
      activities:  makeHandler(setActivities),
      tickets:     makeHandler(setTickets),
      leads:       makeHandler(setLeads),
      callReports: makeHandler(setCallReports),
      collections: makeHandler(setCollections),
      projects:    makeHandler(setProjects),
      // Added in add_realtime_coverage_v1.sql — without these, contracts
      // / quotes / targets / comms / events / notes / files / users
      // changes from other tabs/users only became visible on manual
      // reload, breaking horizontal sync across browsers.
      contracts:   makeHandler(setContracts),
      targets:     makeHandler(setTargets),
      quotes:      makeHandler(setQuotes),
      commLogs:    makeHandler(setCommLogs),
      events:      makeHandler(setEvents),
      notes:       makeHandler(setNotes),
      files:       makeHandler(setFiles),
      updates:     makeHandler(setUpdates),
      users:       makeHandler(setOrgUsers),
    });
    return unsub;
  }, []);

  // ── Dev-only debug helpers (stripped from production builds) ──
  useEffect(() => {
    if (import.meta.env.DEV) {
      if (isSupabaseConfigured) {
        window.__seedSupabase = () => seedSupabase({
          accounts: INIT_ACCOUNTS, contacts: INIT_CONTACTS, opps: INIT_OPPS,
          activities: INIT_ACTIVITIES, tickets: INIT_TICKETS, leads: INIT_LEADS,
          callReports: INIT_CALL_REPORTS, contracts: INIT_CONTRACTS,
          collections: INIT_COLLECTIONS, targets: INIT_TARGETS, quotes: INIT_QUOTES,
          commLogs: INIT_COMM_LOGS, events: INIT_EVENTS, notes: INIT_NOTES, files: INIT_FILES,
        });
      }
      window.__resetCRM = () => {
        try { localStorage.removeItem("smartcrm_data"); } catch {}
        window.location.reload();
      };
      window.__crmAudit = () => {
        const raw = localStorage.getItem("smartcrm_data");
        const d = raw ? JSON.parse(raw) : null;
        console.table({
          leads: d?.leads?.length,
          contacts: d?.contacts?.length,
          opps: d?.opps?.length,
          accounts: d?.accounts?.length,
          leadsWithContactIds: d?.leads?.filter(l => l.contactIds?.length).length,
          oppsFromLeads: d?.opps?.filter(o => o.sourceLeadIds?.length).length,
        });
        return d;
      };
    }
  }, []);

  // Persist all data to localStorage on every change (works as primary store without Supabase, backup with Supabase)
  useEffect(() => {
    saveState({ version: DATA_VERSION, accounts, contacts, opps, activities, tickets, notes, files, masters, catalog, aiConfig, org, teams, orgUsers,
      leads, callReports, contracts, collections, projects, invoices, targets, quotes, commLogs, events, updates, customPermissions });
  }, [accounts, contacts, opps, activities, tickets, notes, files, masters, catalog, aiConfig, org, teams, orgUsers,
    leads, callReports, contracts, collections, projects, invoices, targets, quotes, commLogs, events, updates, customPermissions]);

  // ── Auto-heal: backfill missing addressId on contacts ──
  // Per company policy (PR #102) every contact must be associated with an
  // office address from its account's address book. Existing rows from
  // before that policy was enforced — and rows created via the Quick Add
  // form when the account had no addresses yet — can sit with empty
  // addressId. Whenever both sides are loaded, look for any contact
  // missing addressId whose account now has at least one address, and
  // backfill to the primary (or only) address.
  // Mirrors the leadId auto-heal pattern from PR #100. Guarded by a
  // needs-heal probe so it doesn't loop on every render.
  useEffect(() => {
    if (!Array.isArray(contacts) || !Array.isArray(accounts)) return;
    const needsHeal = contacts.some(c => {
      if (c.addressId) return false;
      if (!c.accountId) return false;
      const acc = accounts.find(a => a.id === c.accountId);
      return Array.isArray(acc?.addresses) && acc.addresses.length > 0;
    });
    if (!needsHeal) return;
    const updated = contacts.map(c => {
      if (c.addressId || !c.accountId) return c;
      const acc = accounts.find(a => a.id === c.accountId);
      const addrs = acc?.addresses || [];
      if (addrs.length === 0) return c;
      const pickId = addrs.find(a => a.isPrimary)?.id || addrs[0].id;
      return { ...c, addressId: pickId };
    });
    setContacts(updated);
  }, [contacts, accounts]);

  // ── Debounced cloud sync for masters + catalog ──
  // Pushes the latest masters / catalog to the app_settings JSONB blob
  // every time either changes, with a 1.5s debounce so a chip-by-chip
  // edit doesn't fire 50 round-trips. Skipped until syncReady — the
  // initial cloud-hydrate triggers the same masters/catalog setters,
  // and we don't want to immediately echo what we just loaded back to
  // the server (would race with another tab's writes).
  // localStorage write above runs unconditionally as a backup so the
  // user's work survives a transient network failure.
  //
  // We bump lastLocalSettingsEditRef to NOW the moment a local edit
  // arrives (BEFORE the debounce window), so the realtime subscription
  // can ignore stale echoes that pre-date this edit. Without this,
  // Lotak's "Air Consol" edit would be overwritten by an in-flight
  // echo from his own previous save (the bug reported in production).
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    if (!syncReady.current) return;
    // Only management roles can write app_settings (Masters/Catalog). For
    // everyone else, skip the cloud save entirely — otherwise the initial
    // load (which hydrates masters/catalog from the cloud) would trigger a
    // write that RLS rejects, showing a false "couldn't save" error.
    if (!_canWriteSettings) return;
    lastLocalSettingsEditRef.current = Date.now();
    const t = setTimeout(() => {
      saveSettings({ masters, catalog }).then(({ error }) => {
        if (error) {
          notify.error(`Couldn't save Masters / Catalog to the cloud: ${error.message || "unknown error"}. Your changes are safe in this browser.`);
        }
      });
    }, 1500);
    return () => clearTimeout(t);
  }, [masters, catalog, _canWriteSettings]);

  // ── Realtime: pull settings when another user / tab edits Masters ──
  // Reads the new row payload pushed by Supabase realtime and rehydrates
  // local state. The debounced push effect above is gated on
  // syncReady.current, so this incoming write doesn't bounce back as
  // an outgoing write the moment React re-renders.
  //
  // Two important guards (added after Lotak's "Air Consol pricing not
  // updating" report — the realtime echo of his own write was arriving
  // ~1.5s later and overwriting his pending second edit, then the
  // debounced save flushed the overwritten state to the cloud, losing
  // the change forever):
  //
  //   1. Skip echoes where updatedBy === currentUser. If WE wrote it,
  //      our local state already has it (or has something newer that
  //      will be flushed by the next debounce). Applying the echo
  //      can only equal-or-clobber what we have.
  //
  //   2. Skip echoes whose updatedAt is older than our last local edit
  //      timestamp. Defends against the race where we make two edits
  //      back-to-back and the echo of edit #1 arrives between our
  //      local edit #2 and its debounced flush.
  //
  // Together these turn the realtime channel into a strict
  // "updates from OTHER users only" feed, which is what users expect.
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    const unsubscribe = subscribeToSettings("org", ({ masters: m, catalog: c, aiConfig: ai, updatedBy, updatedAt }) => {
      // Guard 1 — our own echo
      if (updatedBy && currentUser && updatedBy === currentUser) {
        return;
      }
      // Guard 2 — stale payload (older than our last local edit)
      if (updatedAt && lastLocalSettingsEditRef.current) {
        const incomingMs = Date.parse(updatedAt);
        if (!Number.isNaN(incomingMs) && incomingMs < lastLocalSettingsEditRef.current) {
          return;
        }
      }
      if (m && Object.keys(m).length > 0) setMasters(prev => ({ ...prev, ...m }));
      if (Array.isArray(c) && c.length > 0) setCatalog(mergeCatalogSeed(c));
      if (ai && Object.keys(ai).length > 0) setAiConfig(prev => ({ ...DEFAULT_AI_CONFIG, ...prev, ...ai, features: { ...DEFAULT_AI_CONFIG.features, ...(ai.features || {}) } }));
    });
    return unsubscribe;
  }, [currentUser]);

  // ── Persist AI config (admin edits in AI Settings). Kept separate from the
  //    debounced Masters/Catalog save so toggles write immediately and don't
  //    round-trip the large masters blob. Off by default; nothing calls Claude
  //    until an admin enables it AND the server key secret is configured.
  const handleSaveAiConfig = useCallback(async (next) => {
    setAiConfig(next);
    if (!isSupabaseConfigured) return;
    const { error } = await saveAiConfig(next);
    if (error) notify.error(`Couldn't save AI settings to the cloud: ${error.message || "unknown error"}.`);
  }, []);

  // ── Global "Sync to Cloud" — push everything in this browser to Supabase.
  // A one-click safety net: batch-upserts every module (idempotent, on id),
  // plus Masters/Catalog and AI config. Useful when a record lives only in the
  // local cache (e.g. a write that hit a transient RLS/FK/network error) and
  // other users can't see it. Gated to admin/MD/director.
  const [syncingAll, setSyncingAll] = useState(false);
  const _canSyncAll = useMemo(() => {
    const r = (orgUsers || []).find(u => u.id === currentUser)?.role;
    return ["admin","md","director"].includes(r);
  }, [currentUser, orgUsers]);
  const syncAllToCloud = useCallback(async () => {
    if (!isSupabaseConfigured) { notify.info("Cloud sync isn't configured in this environment."); return; }
    if (syncingAll) return;
    setSyncingAll(true);
    const modules = {
      accounts, contacts, leads, opps, activities, callReports, tickets, contracts,
      collections, targets, quotes, commLogs, events, notes, files, projects, invoices,
      users: orgUsers,
    };
    let total = 0; const failed = [];
    for (const [mod, arr] of Object.entries(modules)) {
      const live = (arr || []).filter(r => r && !r.isDeleted);
      if (!live.length) continue;
      const { error } = await batchUpsert(mod, live);
      if (!error) { total += live.length; continue; }
      // The bulk upsert fails wholesale on the first bad row (FK / RLS /
      // NOT NULL / bad value that schema-heal can't fix). Fall back to
      // per-record so the good rows still sync, and capture the actual
      // reason + count of the rows that genuinely can't be saved.
      let ok = 0; const reasons = new Set();
      for (const rec of live) {
        const res = await insertRecord(mod, rec);
        if (res?.error) reasons.add(res.error.message || String(res.error));
        else ok++;
      }
      total += ok;
      if (ok < live.length) {
        const why = [...reasons][0] ? ` — ${[...reasons][0]}` : "";
        failed.push(`${mod} (${live.length - ok}/${live.length}${why})`);
      }
    }
    // Masters / Catalog and AI config (only writable by management roles)
    if (_canWriteSettings) { const { error } = await saveSettings({ masters, catalog }); if (error) failed.push("masters/catalog"); }
    setSyncingAll(false);
    if (failed.length) notify.error(`Synced ${total} records. Couldn't sync: ${failed.join("; ")}.`, { duration: 15000 });
    else notify.success(`Synced ${total} records to the cloud. Everyone now sees the same data.`);
  }, [accounts, contacts, leads, opps, activities, callReports, tickets, contracts, collections, targets, quotes, commLogs, events, notes, files, projects, invoices, orgUsers, masters, catalog, syncingAll, _canWriteSettings]);

  const addNote = note => setNotes(p=>[...p,note]);
  const addFile = file => setFiles(p=>[...p,file]);
  const logout  = () => { if(isSupabaseConfigured) supabaseSignOut(); clearSession(); setCurrentUser(null); setPage(HOME_PAGE); };

  // Cascade delete: remove all linked records when an account is deleted.
  // Accepts a meta arg `{ category, reason }` from the front-end
  // DeleteWithReasonModal — only the primary entity (the account /
  // opp / contact the user actually deleted) records the reason. The
  // dependent rows just get the soft-delete flag; their reason is
  // implicit via the parent. Default to {} so legacy callers (older
  // tests or programmatic flows) still work.
  const cascadeDeleteAccount = useCallback((accId, meta = {}) => {
    const now = new Date().toISOString();
    const sdPrimary = { isDeleted: true, deletedAt: now, deletedBy: currentUser, deleteReason: meta.reason || null, deleteReasonCategory: meta.category || null };
    const sdChild   = { isDeleted: true, deletedAt: now, deletedBy: currentUser };
    const canWrite = (owner) => _globalRole || (owner && _scopedIds.has(owner));

    setAccounts(p => p.map(a => a.id === accId ? {...a, ...sdPrimary} : (a.parentId === accId && canWrite(a.owner) ? {...a, parentId: ""} : a)));
    setContacts(p => p.map(c => c.accountId === accId && canWrite(c.owner) ? {...c, ...sdChild} : c));
    setOpps(p => p.map(o => o.accountId === accId && canWrite(o.owner) ? {...o, ...sdChild} : o));
    setActivities(p => p.map(a => a.accountId === accId && canWrite(a.owner) ? {...a, ...sdChild} : a));
    setTickets(p => p.map(t => t.accountId === accId && canWrite(t.assigned) ? {...t, ...sdChild} : t));
    setContracts(p => p.map(c => c.accountId === accId && canWrite(c.owner) ? {...c, ...sdChild} : c));
    setCollections(p => p.map(c => c.accountId === accId && canWrite(c.owner) ? {...c, ...sdChild} : c));
    setCallReports(p => p.map(r => r.accountId === accId && canWrite(r.marketingPerson) ? {...r, ...sdChild} : r));
    // notes/files: orphan rather than soft-delete (they carry content)
  }, [currentUser, _globalRole, _scopedIds]);

  const cascadeDeleteOpp = useCallback((oppId, meta = {}) => {
    const now = new Date().toISOString();
    const sd = { isDeleted: true, deletedAt: now, deletedBy: currentUser, deleteReason: meta.reason || null, deleteReasonCategory: meta.category || null };
    const canWrite = (owner) => _globalRole || (owner && _scopedIds.has(owner));

    setOpps(p => p.map(o => o.id === oppId ? {...o, ...sd} : o));
    // Dependent records: clear the broken FK rather than soft-delete so
    // the user-authored content (activity notes, contract terms, quote
    // line-items, comm bodies) is preserved and can be re-linked later.
    setActivities(p => p.map(a => a.oppId === oppId && canWrite(a.owner) ? {...a, oppId: ""} : a));
    setContracts(p => p.map(c => c.oppId === oppId && canWrite(c.owner) ? {...c, oppId: ""} : c));
    setQuotes(p => p.map(q => q.oppId === oppId && canWrite(q.owner) ? {...q, oppId: ""} : q));
    setCallReports(p => p.map(r => r.oppId === oppId && canWrite(r.marketingPerson) ? {...r, oppId: ""} : r));
    setCommLogs(p => p.map(c => c.oppId === oppId && canWrite(c.owner) ? {...c, oppId: ""} : c));
  }, [currentUser, _globalRole, _scopedIds]);

  const cascadeDeleteContact = useCallback((conId, meta = {}) => {
    const now = new Date().toISOString();
    const sd = { isDeleted: true, deletedAt: now, deletedBy: currentUser, deleteReason: meta.reason || null, deleteReasonCategory: meta.category || null };
    const canWrite = (owner) => _globalRole || (owner && _scopedIds.has(owner));

    setContacts(p => p.map(c => c.id === conId ? {...c, ...sd} : c));
    setActivities(p => p.map(a => a.contactId === conId && canWrite(a.owner) ? {...a, contactId: ""} : a));
    setCallReports(p => p.map(cr => cr.contactId === conId && canWrite(cr.marketingPerson) ? {...cr, contactId: ""} : cr));
    setLeads(p => p.map(l => l.contactIds?.includes(conId) && canWrite(l.assignedTo) ? {...l, contactIds: l.contactIds.filter(id => id !== conId)} : l));
    setOpps(p => p.map(o => {
      if (o.primaryContactId === conId || o.secondaryContactIds?.includes(conId)) {
        if (canWrite(o.owner)) {
          let changed = false, up = {...o};
          if (o.primaryContactId === conId) { up.primaryContactId = ""; changed = true; }
          if (o.secondaryContactIds?.includes(conId)) { up.secondaryContactIds = o.secondaryContactIds.filter(id => id !== conId); changed = true; }
          return changed ? up : o;
        }
      }
      return o;
    }));
  }, [currentUser, _globalRole, _scopedIds]);

  // Deal Won → Customer.
  //
  // A won deal does NOT immediately become a live (Active) customer account.
  // It enters the FINANCE APPROVAL QUEUE: the account is set to
  // "Pending Approval" with no account number. Finance later approves it and
  // manually enters the account number (see Accounts → Approve), which is the
  // only path that flips an account to "Active".
  //
  // Exception: if the deal is linked to an account that is ALREADY a live
  // customer (status Active + has an account number), this is an upsell /
  // cross-sell — we merge products and add ARR immediately, no re-approval.
  const mergeProductSelection = (a, opp) => {
    const existingSel = Array.isArray(a.productSelection) ? a.productSelection : [];
    const incoming = Array.isArray(opp.productSelection) ? opp.productSelection : [];
    const mergedSel = [...existingSel];
    for (const inc of incoming) {
      const idx = mergedSel.findIndex(x => x.productId === inc.productId);
      if (idx === -1) mergedSel.push({ ...inc });
      else mergedSel[idx] = {
        productId: inc.productId,
        moduleIds: [...new Set([...(mergedSel[idx].moduleIds||[]), ...(inc.moduleIds||[])])],
        noAddons: mergedSel[idx].noAddons && inc.noAddons,
      };
    }
    return mergedSel;
  };
  const handleDealWon = useCallback((opp) => {
    const linked = opp.accountId ? accounts.find(a => a.id === opp.accountId) : null;
    const isLiveCustomer = linked && linked.accountNo && linked.status === "Active";

    if (isLiveCustomer) {
      // Existing live customer — upsell/cross-sell. Merge & add ARR now.
      setAccounts(p => p.map(a => a.id !== opp.accountId ? a : {
        ...a,
        status: "Active",
        products: [...new Set([...(a.products || []), ...(opp.products || [])])],
        productSelection: mergeProductSelection(a, opp),
        arrRevenue: (a.arrRevenue || 0) + (opp.value || 0),
      }));
    } else if (linked) {
      // Prospect / not-yet-approved account won → move into finance queue.
      // Stays Pending Approval (no account number, no ARR) until Finance acts.
      setAccounts(p => p.map(a => a.id !== opp.accountId ? a : {
        ...a,
        status: "Pending Approval",
        products: [...new Set([...(a.products || []), ...(opp.products || [])])],
        productSelection: mergeProductSelection(a, opp),
        // Record lineage if this prospect account didn't already carry it.
        sourceOppId: a.sourceOppId || opp.id,
        oppNo: a.oppNo || opp.oppNo || "",
        sourceLeadId: a.sourceLeadId || (opp.sourceLeadIds || [])[0] || "",
        leadId: a.leadId || opp.leadId || "",
      }));
    } else {
      // Won deal with no linked account → create a Pending Approval account
      // (no account number yet — Finance issues it on approval).
      const newAccId = `acc_${uid()}`;
      const newAcc = {
        id: newAccId,
        accountNo: "",
        name: opp.title?.split(' – ').pop() || opp.title || "New Customer",
        status: "Pending Approval",
        owner: opp.owner,
        country: opp.country || "",
        region: "",
        products: opp.products || [],
        productSelection: Array.isArray(opp.productSelection) ? opp.productSelection : [],
        source: "Deal Won",
        arrRevenue: 0,
        // ── End-to-end ID lineage (lead → opp → account) ──
        // Finance issues accountNo on approval; carry the opportunity and
        // originating-lead ids through so the full chain is recorded.
        sourceOppId: opp.id,
        oppNo: opp.oppNo || "",
        sourceLeadId: (opp.sourceLeadIds || [])[0] || "",
        leadId: opp.leadId || "",
      };
      setAccounts(p => [...p, newAcc]);
      setOpps(p => p.map(o => o.id === opp.id ? {...o, accountId: newAccId} : o));
      // Link contacts to new account
      const cIds = [opp.primaryContactId, ...(opp.secondaryContactIds || [])].filter(Boolean);
      if (cIds.length) setContacts(p => p.map(c => cIds.includes(c.id) && !c.accountId ? {...c, accountId: newAccId} : c));
      // Link activities to new account
      setActivities(p => p.map(a => a.oppId === opp.id && !a.accountId ? {...a, accountId: newAccId} : a));
    }
    // Closed/won deal that isn't already a live customer → the ONE alert the
    // rep should see is the Finance hand-off: get approval with the account-
    // creation documents. (No other nudges for a just-closed deal.)
    if (!isLiveCustomer) {
      const _who = linked?.name || opp.title?.split(" – ").pop() || "this customer";
      notify.info(`Deal won — get Finance approval with all account-creation documents to activate ${_who}.`, { duration: 12000 });
    }
    // Create "Deal Won" milestone activity
    setActivities(p => [...p, {
      id: `act_${Date.now()}`, type: "Meeting", status: "Completed", date: today,
      time: new Date().toTimeString().slice(0, 5), duration: 0,
      accountId: opp.accountId || "", contactId: opp.primaryContactId || "",
      oppId: opp.id, owner: opp.owner,
      title: `Deal Won – ${opp.title}`,
      notes: `Deal ${opp.oppId || opp.id} marked as Won. Value: ₹${opp.value || 0}L`,
      outcome: "Positive",
    }]);

    // Progress alert (incentive moment): the deal came from a routed lead →
    // ping everyone who assigned that lead along the way (except the owner,
    // who just won it). Synced via activities so it reaches their device.
    const _srcLeads = leads.filter(l => !l.isDeleted && ((opp.sourceLeadIds || []).includes(l.id) || (l.convertedOppIds || []).includes(opp.id)));
    const _alertIds = new Set();
    _srcLeads.forEach(l => leadAssigners(l, opp.owner).forEach(a => _alertIds.add(a)));
    if (_alertIds.size) {
      setActivities(p => [...p, ...[..._alertIds].map(aid => buildAssignerAlert(aid,
        `Deal WON on a lead you assigned: ${opp.title || opp.oppId || "deal"}`,
        `Value ₹${opp.value || 0}L — closed Won by the current owner. Incentive checkpoint: the lead's assignment history holds the credit trail.`,
        { accountId: opp.accountId || "", oppId: opp.id, leadId: _srcLeads[0]?.id || "", by: opp.owner || "" }))]);
      // Bell 🔔 too.
      setUpdates(p => [...p, ...[..._alertIds].map(aid => buildNotificationUpdate(aid, opp.owner || "",
        `Deal WON on a lead you assigned: ${opp.title || opp.oppId || "deal"}`,
        `Value ₹${opp.value || 0}L — incentive checkpoint.`))]);
    }

    // ── CRM → Project handover (Phase 4) ──
    // Auto-create a delivery Project from the won deal, carrying scope, value,
    // account, owner and products. Idempotent: skip if a project already
    // exists for this opportunity. Only deals of ₹50 lakh or more become
    // projects (lib/projects.js); smaller wins are delivered from the deal.
    if (isProjectSize(opp.value)) setProjects(prev => {
      if (prev.some(p => p.oppId === opp.id && !p.isDeleted)) return prev;
      return [...prev, projectFromOpp(opp, { id: `prj_${uid()}`, projectNo: nextProjectNumber(prev, new Date().getFullYear()), today })];
    });
  }, [accounts, leads]);

  // Accepting a quote wins its deal (decision 21 Nov 2026). Whether the quote
  // was accepted here or by the customer online, the linked deal moves to Won
  // (closed on the acceptance date) and the usual Won steps run: account to
  // Finance, Won activity, project for ₹50L+. Only the deal's owner triggers
  // it (an admin or MD when the owner is no longer active), so two people
  // never win the same deal twice; a deal already Won or Lost is left alone.
  const autoWonRef = useRef(new Set());
  useEffect(() => {
    if (!currentUser) return;
    const me = (orgUsers || []).find(u => u.id === currentUser);
    const topRole = !!me && ["admin", "md"].includes(me.role);
    const stagesList = masters?.stages || [];
    const wonName = stagesList.find(s => s.kind === "won")?.name || "Won";
    const lostName = stagesList.find(s => s.kind === "lost")?.name || "Lost";
    for (const q of quotes || []) {
      if (!q || q.isDeleted || q.status !== "Accepted" || !q.oppId || autoWonRef.current.has(q.id)) continue;
      const opp = (opps || []).find(o => o.id === q.oppId && !o.isDeleted);
      if (!opp || opp.stage === wonName || opp.stage === lostName) continue;
      const ownerActive = (orgUsers || []).some(u => u.id === opp.owner && u.active !== false);
      if (!(opp.owner === currentUser || (topRole && !ownerActive))) continue;
      autoWonRef.current.add(q.id);
      const won = { ...opp, stage: wonName, probability: 100, closeDate: q.acceptedDate || today };
      setOpps(p => p.map(o => (o.id === opp.id ? won : o)));
      handleDealWon(won);
      notify.success(`Quote ${q.quoteNo || ""} accepted: deal “${opp.title || opp.oppNo || ""}” marked Won.`);
    }
  }, [quotes, opps, currentUser, orgUsers, masters, handleDealWon]);

  // "Run as a project" tick-box on a deal (Pipeline) or lead (Leads): adds it
  // to the Projects screen, or takes it off again (nothing is deleted).
  const toggleRecordProject = useCallback((kind, rec, on) => {
    const productName = kind === "lead" ? (PROD_MAP[rec.product]?.name || rec.product || "") : "";
    setProjects(prev => setProjectChoice(prev, kind, rec, on, { today, id: `prj_${uid()}`, productName }));
    notify.success(on ? "Added to the Projects screen." : "Taken off the Projects screen. Nothing is deleted; tick it again to bring it back.");
  }, []);

  // Convert lead to opportunity — accepts conversion data from modal
  const convertLeadToOpp = useCallback((lead, conversionData) => {
    const data = conversionData || {};
    // Build contact roles array from the contactRoles map
    const contactRoles = data.contactRoles ? Object.entries(data.contactRoles).filter(([,role]) => role).map(([contactId, role], i) => ({ contactId, role, isPrimary: i === 0 })) : [];
    // let: the contact-creation block below may resolve/mint the person
    // when the modal supplied none, so the initial activity links them too.
    let primaryContact = contactRoles.find(r => r.isPrimary)?.contactId || data.primaryContactId || (lead.contactIds?.[0]) || "";
    // Generate opportunity ID: O# prefix derived from lead ID
    const oppId = lead.leadId
      ? `O${lead.leadId}`  // e.g. #FL-2026-001 -> O#FL-2026-001
      : `OPP-${new Date().getFullYear()}-${String(Date.now()).slice(-3)}`;
    const newOpp = {
      id: uid(),
      oppId,
      title: data.title || `${PROD_MAP[lead.product]?.name || lead.product} – ${lead.company}`,
      // accountId is intentionally NULL when unset — Postgres treats "" as
      // an invalid FK value against public.accounts(id), so persisting an
      // empty string here caused the cloud insert to fail silently while
      // the lead-stage update still succeeded (the ghost-converted state
      // reported on ATLANTIC AIR AND OCEANFREIGHT #FL-2026-421). Account
      // is optional at convert time; Finance links it in when the deal
      // is Won.
      accountId: data.accountId || lead.accountId || null,
      products: data.selectedProducts?.length ? data.selectedProducts : [lead.product],
      // Carry the lead's full product+module selection through to the opportunity
      // so downstream conversions (opp → quote/contract) inherit the same picks.
      productSelection: Array.isArray(lead.productSelection) ? lead.productSelection : [],
      stage: "Prospect",
      // Inherit Est. Value from the source lead unless the conversion
      // modal carried a different number through. ConvertToOppModal
      // already pre-fills `data.value` from `lead.estimatedValue`, so
      // this fallback only matters for code paths that bypass the
      // modal (programmatic/scripted conversions).
      value: Number(data.value) || Number(lead.estimatedValue) || 0,
      probability: 10,
      owner: data.owner || lead.assignedTo,
      closeDate: data.closeDate || "",
      country: data.country || (lead.region === "South Asia" ? "India" : ""),
      notes: data.notes || lead.notes || "",
      source: "Lead Conversion",
      primaryContactId: primaryContact,
      secondaryContactIds: contactRoles.filter(r => !r.isPrimary).map(r => r.contactId),
      contactRoles,
      leadId: lead.leadId || "",
      sourceLeadIds: [lead.id],
      lob: data.lob || "",
      hierarchyLevel: "Parent Company",
      forecastCategory: data.forecastCategory || "Likely-Case",
      dealSize: data.dealSize || "Medium",
    };
    // If createNewAccount, create the account first
    if (data.createNewAccount && lead.company) {
      const newAccId = `acc_${uid()}`;
      const newAcc = {
        id: newAccId,
        name: lead.company,
        country: newOpp.country,
        region: lead.region || "",
        // Not a live customer yet — a Prospect in the pipeline. It only
        // becomes a real (Active) account once the deal is Won AND Finance
        // approves it + issues an account number. No accountNo until then.
        status: "Prospect",
        owner: newOpp.owner,
        source: "Lead Conversion",
        products: newOpp.products || [],
        productSelection: newOpp.productSelection || [],
        hierarchyLevel: "Parent Company",
        hierarchyPath: lead.company,
        accountNo: "",
        // ── End-to-end ID lineage (lead → opp → account) ──
        // accountNo (the Finance ID) is issued later on approval; these
        // cross-references let us trace the account back to its opportunity
        // and originating lead at any point.
        sourceOppId: newOpp.id,
        sourceLeadId: lead.id,
        leadId: lead.leadId || "",
      };
      setAccounts(p => [...p, newAcc]);
      newOpp.accountId = newAccId;
    }
    // ── Contact creation on conversion (Agents Phase 0) ──────────────
    // Before this, converting a lead created an opp + account but let the
    // person die on the lead: Priya's name/email/phone stayed on a record
    // nobody revisits, and Account 360 opened with no people in it. If no
    // CRM contact is linked yet and the lead carries a person, create one —
    // deduping by email first so re-converting (keepLeadOpen flow) or a
    // contact added meanwhile never produces twins.
    if (!primaryContact && (lead.contact || "").trim() && (lead.email || lead.phone)) {
      const leadEmail = (lead.email || "").trim().toLowerCase();
      const existing = leadEmail
        ? (contacts || []).find(c => !c.isDeleted && (c.email || "").trim().toLowerCase() === leadEmail)
        : null;
      if (existing) {
        primaryContact = existing.id;
        newOpp.primaryContactId = existing.id;
        newOpp.contactRoles = [{ contactId: existing.id, role: "Primary", isPrimary: true }];
        // Backfill the account link if the contact floated unattached.
        if (!existing.accountId && newOpp.accountId) {
          setContacts(p => p.map(c => c.id === existing.id ? { ...c, accountId: newOpp.accountId } : c));
        }
      } else {
        const newContact = {
          ...BLANK_CON,
          id: `c${uid()}`,
          name: lead.contact,
          email: lead.email || "",
          phone: lead.phone || "",
          designation: lead.designation || "",
          accountId: newOpp.accountId || "",
          primary: true,
          source: "Lead Conversion",
          // The rep typed this address and worked the lead with it — that
          // is real-world verification, unlike a bulk-imported address.
          emailVerified: !!leadEmail,
          linkedOpps: [newOpp.id],
        };
        setContacts(p => [...p, newContact]);
        primaryContact = newContact.id;
        newOpp.primaryContactId = newContact.id;
        newOpp.contactRoles = [{ contactId: newContact.id, role: "Primary", isPrimary: true }];
      }
    }
    // Assign the opportunity its own canonical number (OPP-YYYY-NNN — the
    // same scheme the Pipeline and bulk import use), generated against the
    // freshest list inside the updater. The source lead's id is retained on
    // the opp (leadId + sourceLeadIds) so the chain lead → opp stays
    // traceable end-to-end.
    setOpps(p => {
      const maxSeq = p.reduce((m, o) => {
        const x = o.oppNo && o.oppNo.match(/OPP-\d+-(\d+)/);
        return x ? Math.max(m, parseInt(x[1], 10)) : m;
      }, 0);
      newOpp.oppNo = `OPP-${new Date().getFullYear()}-${String(maxSeq + 1).padStart(3, "0")}`;
      return [...p, newOpp];
    });
    // Handle "keep lead open for additional LOBs" vs full conversion
    if (data.keepLeadOpen) {
      setLeads(p => p.map(l => l.id === lead.id ? { ...l, convertedOppIds: [...(l.convertedOppIds||[]), newOpp.id], stageHistory: [...(l.stageHistory||[]), {from:l.stage,to:"Partial Convert",date:today,by:currentUser||""}] } : l));
    } else {
      // convertedOppId (singular) and convertedOppRefId were never added
      // to the leads schema — only convertedOppIds (plural array) lives
      // in the DB. Writing the singular fields onto the lead row poisons
      // the next batch upsert with "Could not find the column 'X' in the
      // schema cache". The opportunity's display-id (newOpp.oppId) can be
      // derived from convertedOppIds[0] at render time if needed.
      setLeads(p => p.map(l => l.id === lead.id ? { ...l, stage: "Converted", convertedDate: today, convertedOppIds: [...(l.convertedOppIds||[]), newOpp.id], stageHistory: [...(l.stageHistory||[]), {from:l.stage,to:"Converted",date:today,by:currentUser||""}] } : l));
    }
    // Create initial activity for the new opportunity
    const initialAct = {
      id: `act_${Date.now()}`,
      type: "Call",
      status: "Completed",
      date: today,
      time: new Date().toTimeString().slice(0, 5),
      duration: 15,
      accountId: newOpp.accountId,
      contactId: primaryContact,
      oppId: newOpp.id,
      // Also stamp leadId so the source lead's timeline can surface the
      // "Lead Conversion" event under the strict-per-lead filter applied
      // in the LeadDetail panel.
      leadId: lead.id,
      owner: newOpp.owner,
      title: `Lead Conversion – ${lead.company}`,
      notes: `Lead ${lead.leadId} converted to opportunity. Qualification: ${data.notes || lead.notes || "Initial qualification complete."}`,
      outcome: "Positive",
    };
    setActivities(p => [...p, initialAct]);
    // Re-link existing activities from lead to new opportunity
    setActivities(p => p.map(a => {
      if (a.leadId === lead.id && !a.oppId) {
        return { ...a, oppId: newOpp.id, accountId: a.accountId || newOpp.accountId };
      }
      return a;
    }));
    // Re-link existing call reports from lead to new opportunity
    setCallReports(p => p.map(cr => {
      if (cr.leadId === lead.id && !cr.oppId) {
        return { ...cr, oppId: newOpp.id, accountId: cr.accountId || newOpp.accountId };
      }
      return cr;
    }));
    // Progress alert (assigner retention): whoever routed this lead gets a
    // synced ping that it converted — the first incentive checkpoint. The
    // current owner is excluded (they did the converting / already know).
    const _assignerIds = leadAssigners(lead, lead.assignedTo);
    if (_assignerIds.length) {
      setActivities(p => [...p, ..._assignerIds.map(aid => buildAssignerAlert(aid,
        `Lead you assigned converted: ${lead.company || lead.leadId || "Lead"}`,
        `${lead.leadId || "The lead"} became opportunity ${newOpp.oppId || ""} (est. ₹${newOpp.value || 0}L). Track it in Pipeline — the lead's assignment history holds the credit trail.`,
        { accountId: newOpp.accountId || "", oppId: newOpp.id, leadId: lead.id, by: lead.assignedTo || "" }))]);
      // Bell 🔔 too — updates sync now, so the ping reaches their device.
      setUpdates(p => [...p, ..._assignerIds.map(aid => buildNotificationUpdate(aid, lead.assignedTo || "",
        `Lead you assigned converted: ${lead.company || lead.leadId || "Lead"}`,
        `It became opportunity ${newOpp.oppId || ""} (est. ₹${newOpp.value || 0}L).`))]);
    }
    if (!data.keepLeadOpen) setPage("pipeline");
    // contacts: the dedupe-by-email read above must see the live list — with
    // [] deps it saw the mount-time (empty) array and minted duplicates.
  }, [contacts, currentUser]);

  // ── Opportunity-number backfill (runs on the LIVE opps state) ──
  // migrateState only numbers opps on the localStorage path; cloud
  // hydration (mergeOnLoad) treats the cloud row as source-of-truth and
  // bypasses it, so opps that reached Supabase without an opp_no would
  // still show "-" in the Pipeline. This effect fills any blank oppNo on
  // the actual rendered state (OPP-YYYY-NNN, continuing the max sequence)
  // and persists via the normal diff-sync. Idempotent: once every opp has
  // a number, `missing` is empty and it no-ops (no render loop).
  useEffect(() => {
    if (!Array.isArray(opps) || opps.length === 0) return;
    const missing = opps.filter(o => o && !o.isDeleted && !o.oppNo);
    if (missing.length === 0) return;
    let seq = opps.reduce((m, o) => {
      const x = o.oppNo && o.oppNo.match(/OPP-\d+-(\d+)/);
      return x ? Math.max(m, parseInt(x[1], 10)) : m;
    }, 0);
    const year = new Date().getFullYear();
    const missingIds = new Set(missing.map(o => o.id));
    setOpps(prev => prev.map(o =>
      missingIds.has(o.id) && !o.oppNo
        ? { ...o, oppNo: `OPP-${year}-${String(++seq).padStart(3, "0")}` }
        : o
    ));
  }, [opps]);

  // Bulk upload handler — supports both INSERT (new records) and UPDATE (existing by ref ID).
  // Each record from BulkUpload carries _bulkMode ("insert"|"update") and _matchedId (for updates).
  const handleBulkUpload = useCallback((type, records) => {
    const inserts = records.filter(r => r._bulkMode === "insert");
    const updates = records.filter(r => r._bulkMode === "update");

    // Helper: apply an array of update records onto existing state array by internal id
    const applyUpdates = (existing, updList, cleanFn = r => r) =>
      existing.map(ex => {
        const upd = updList.find(u => u.id === ex.id);
        return upd ? { ...ex, ...cleanFn(upd) } : ex;
      });

    // Strip BulkUpload-internal meta fields before saving. The list grew as
    // BulkUpload accumulated diagnostic helpers (_resolvedUsers, _warnings,
    // etc.) — keeping them out of the entity row protects downstream
    // serialisation (Supabase JSONB columns + CSV exports).
    const strip = ({ _bulkMode, _matchedId, _rowErrors, _mode, _row, _errors, _valid, _warnings, _productSelection, _resolvedUsers, ...rest }) => rest;

    const year = new Date().getFullYear();

    switch(type) {
      case "Leads": {
        // Build new contacts from INSERT leads (same logic as before)
        const newContacts = [];
        const conMaxSeq = contacts.reduce((max, c) => {
          const m = c.contactId?.match(/CON-(\d+)/);
          return m ? Math.max(max, parseInt(m[1])) : max;
        }, 0);
        let conSeq = conMaxSeq;

        const maxSeq = leads.reduce((max, l) => {
          const m = l.leadId?.match(/#FL-\d+-(\d+)/);
          return m ? Math.max(max, parseInt(m[1])) : max;
        }, 0);

        // CSV-column alias: the bulk-upload schema exposes the friendly
        // header `contactName`, but the lead model stores it under
        // `contact`. Without this copy, the contact column stays blank
        // post-import (which broke the FL-2026-106..113 batch).
        const aliasContactName = (r) => {
          if (!r.contact && r.contactName) {
            const { contactName, ...rest } = r;
            return { ...rest, contact: contactName };
          }
          return r;
        };

        let insertIdx = 0;
        const enrichedInserts = inserts.map(aliasContactName).map(r => {
          const matchedAccount = accounts.find(a => a.name?.toLowerCase().trim() === r.company?.toLowerCase().trim());
          const acctId = r.accountId || matchedAccount?.id || "";
          let matchedContact = r.email ? contacts.find(c => c.email?.toLowerCase() === r.email?.toLowerCase()) : null;
          if (!matchedContact && r.email) matchedContact = newContacts.find(c => c.email?.toLowerCase() === r.email?.toLowerCase());
          let contactId = matchedContact?.id || "";
          if (!contactId && r.contact && r.email) {
            conSeq++;
            const newCon = {
              id: `c_${uid()}`, contactId: `CON-${String(conSeq).padStart(3, '0')}`,
              name: r.contact, email: r.email, phone: r.phone || "",
              designation: r.designation || "", department: r.department || "",
              role: "End User", accountId: acctId, linkedOpps: [],
              products: r.product ? [r.product] : [],
            };
            newContacts.push(newCon);
            contactId = newCon.id;
          }
          insertIdx++;
          // Defense in depth — even if BulkUpload's validateRow somehow misses
          // a placeholder ("x", "n/a", etc.) or a pre-strip-era CSV slips
          // through, isValidLeadId ensures we only preserve a well-formed
          // FL-YYYY-NNN id. Anything else gets a fresh auto-generated id.
          return {
            ...BLANK_LEAD, ...strip(r),
            leadId: isValidLeadId(r.leadId)
              ? r.leadId
              : `#FL-${year}-${String(maxSeq + insertIdx).padStart(3, '0')}`,
            score: Math.max(0, Math.min(100, Number(r.score) || 30)),
            createdDate: r.createdDate || today,
            stage: r.stage || "MQL",
            accountId: acctId,
            contactIds: contactId ? [contactId] : r.contactIds || [],
            temperature: Number(r.score) >= 70 ? "Hot" : Number(r.score) >= 40 ? "Warm" : "Cool",
          };
        });

        if (newContacts.length) setContacts(p => [...p, ...newContacts]);
        setLeads(p => {
          // Same alias on update path so editing a row's `contactName`
          // via CSV writes through to the model's `contact` field.
          const withUpdates = applyUpdates(p, updates.map(aliasContactName).map(strip));
          return [...withUpdates, ...enrichedInserts];
        });
      } break;

      case "Customers": {
        // Resolve products: "iCAFFE;WiseCargo" → ["iCAFFE","WiseCargo"]
        const resolveProducts = (raw) => {
          if (!raw) return [];
          if (Array.isArray(raw)) return raw;
          return String(raw).split(/[;,]/).map(s => s.trim()).filter(Boolean);
        };
        // Resolve owner: name or email → user ID. Returns null when the
        // input is blank — important because accounts.owner is a FK to
        // users(id), and the empty string "" fails the FK whereas NULL
        // satisfies it. Returning "" here was the reason 2,929 rows
        // failed with accounts_owner_fkey on the master customers
        // upload.
        const resolveOwner = (raw) => {
          if (!raw?.trim()) return null;
          const match = orgUsers.find(u =>
            u.name?.toLowerCase() === raw.toLowerCase() ||
            u.email?.toLowerCase() === raw.toLowerCase() ||
            u.id === raw
          );
          return match?.id || raw;
        };
        // ── Build structured addresses[] from CSV's flat address columns ──
        // PR #106 requires every Contact to have an addressId resolved
        // from its Account's addresses[] book. The Customers CSV has flat
        // columns (address, city, state, pincode, country) but the
        // imported account record landed with addresses:[] empty — which
        // then blocked every contact subsequently linked to that account.
        // This builds a primary address entry from the head-office columns
        // (and an optional billing address if the billing* columns differ),
        // so the auto-heal effect can link contacts cleanly.
        const buildAddresses = (r) => {
          const addrs = [];
          const headHasAny = r.address || r.city || r.state || r.pincode;
          if (headHasAny) {
            addrs.push({
              id: `addr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              label: "Head Office",
              address: r.address || "",
              city: r.city || "",
              state: r.state || "",
              pincode: r.pincode || "",
              country: r.country || "",
              isPrimary: true,
              isBilling: !r.billingAddress && !r.billingCity, // mark head as billing only if no separate billing block
            });
          }
          const billHasAny = r.billingAddress || r.billingCity || r.billingState || r.billingPincode;
          if (billHasAny) {
            addrs.push({
              id: `addr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}b`,
              label: "Billing",
              address: r.billingAddress || "",
              city: r.billingCity || "",
              state: r.billingState || "",
              pincode: r.billingPincode || "",
              country: r.billingCountry || r.country || "",
              isPrimary: false,
              isBilling: true,
            });
          }
          return addrs;
        };

        const enrichRow = (r) => ({
          ...strip(r),
          products: resolveProducts(r.products),
          // If the CSV doesn't supply an owner, fall back to the admin
          // running this upload. Accounts you upload land owned by you,
          // matching the behaviour reps expect for inline-created rows.
          // If for some reason currentUser is also unavailable (rare —
          // bulk upload requires admin login), leave NULL so the FK
          // constraint passes.
          owner:    resolveOwner(r.owner) || currentUser || null,
          arrRevenue: Number(r.arrRevenue) || 0,
          potential:  Number(r.potential)  || 0,
        });

        // ── Auto-create primary Contact from primaryContact/primaryEmail/primaryPhone ──
        // The CSV already accepts these as Account-level denormalised fields,
        // but until now the user had to bulk-upload Contacts.csv separately
        // to get a *real* Contact row linked to the new account. For the most
        // common case ("one decision-maker per account at import time") we
        // materialise the Contact here, link it to the account's primary
        // address (PR #102 mandate), and dedupe by email so re-uploading
        // the same CSV doesn't double-create.
        const newContactsFromCustomers = [];
        const conMaxSeq = contacts.reduce((max, c) => {
          const m = c.contactId?.match(/CON-(\d+)/);
          return m ? Math.max(max, parseInt(m[1])) : max;
        }, 0);
        let conSeq = conMaxSeq;
        // Lower-case email lookup against existing contacts so we don't
        // duplicate. Re-checked across rows of the same upload too.
        const contactEmailIndex = new Set();
        contacts.forEach(c => { if (c.email) contactEmailIndex.add(c.email.toLowerCase().trim()); });

        const _bulkCanActivate = ["admin", "md", "director", "finance"].includes(String((orgUsers || []).find(u => u.id === currentUser)?.role || "").toLowerCase());
        const maxSeq = accounts.reduce((max, a) => {
          const m = a.accountNo?.match(/ACC-\d+-(\d+)/);
          return m ? Math.max(max, parseInt(m[1])) : max;
        }, 0);
        let insertIdx = 0;
        const enrichedInserts = inserts.map(r => {
          insertIdx++;
          const addresses = buildAddresses(r);
          const acctId = r.id || `a_${uid()}`;

          const cName  = (r.primaryContact || "").trim();
          const cEmail = (r.primaryEmail   || "").trim().toLowerCase();
          const cPhone = (r.primaryPhone   || "").trim();
          if (cName && cEmail && !contactEmailIndex.has(cEmail)) {
            conSeq++;
            const primaryAddr = addresses.find(a => a.isPrimary) || addresses[0];
            newContactsFromCustomers.push({
              id: `c_${uid()}`,
              contactId: `CON-${String(conSeq).padStart(3, "0")}`,
              accountId: acctId,
              addressId: primaryAddr?.id || "",
              name: cName,
              email: cEmail,
              phone: cPhone,
              primary: true,
              role: "Decision Maker/HOD",
              designation: "",
              department: "",
              departments: [],
              products: resolveProducts(r.products),
              branches: [],
              countries: r.country ? [r.country] : [],
              linkedOpps: [],
              city: r.city || "",
              state: r.state || "",
              country: r.country || "",
              pincode: r.pincode || "",
              source: "Bulk Upload",
              influence: "Medium",
              preferredContactMode: "Email",
              doNotContact: "No",
            });
            contactEmailIndex.add(cEmail);
          }

          return {
            ...BLANK_ACC,
            ...enrichRow(r),
            id: acctId,
            accountNo: r.accountNo || `ACC-${year}-${String(maxSeq + insertIdx).padStart(3, '0')}`,
            // Only Finance, Admin, MD or Director make an account Active;
            // anyone else's "Active" row goes to Finance's approval queue.
            status: r.status === "Active" && !_bulkCanActivate ? "Pending Approval" : (r.status || "Prospect"),
            // Always set addresses[] from the CSV on insert. Empty array
            // is fine if the CSV had no address columns — the user will
            // see a directional prompt when they later add a contact.
            addresses,
          };
        });
        // For UPDATES, build addresses ONLY if the existing account has
        // none AND the CSV row supplies address columns. This protects
        // any addresses the user has manually added since the original
        // import — re-uploading the CSV won't wipe them. It only
        // back-fills when the existing addresses[] is empty.
        const enrichUpdate = (r) => {
          const existing = accounts.find(a => a.id === r.id);
          const existingAddrs = Array.isArray(existing?.addresses) ? existing.addresses : [];
          const enriched = enrichRow(r);
          if (enriched.status === "Active" && existing?.status !== "Active" && !_bulkCanActivate) enriched.status = existing?.status || "Pending Approval";
          // An active account's number is Finance's: a re-upload by anyone else keeps it.
          if (existing?.status === "Active" && !_bulkCanActivate && "accountNo" in enriched) enriched.accountNo = existing.accountNo || "";
          if (existingAddrs.length === 0) {
            const built = buildAddresses(r);
            if (built.length > 0) enriched.addresses = built;
          }
          return enriched;
        };
        // Persist the auto-created Contacts before the Accounts so the
        // sync useEffect inserts contacts first — accounts.account_id FK
        // is on contacts (contact.account_id REFERENCES accounts.id), so
        // ordering doesn't matter for the FK direction, but keeping local
        // state coherent (contacts visible alongside their parent account
        // on first render) is nicer UX. Both setters are independent —
        // failures on one don't block the other.
        if (newContactsFromCustomers.length) {
          setContacts(p => [...p, ...newContactsFromCustomers]);
        }
        setAccounts(p => {
          const withUpdates = applyUpdates(p, updates.map(enrichUpdate));
          return [...withUpdates, ...enrichedInserts];
        });
      } break;

      case "Contacts": {
        const maxSeq = contacts.reduce((max, c) => {
          const m = c.contactId?.match(/CON-(\d+)/);
          return m ? Math.max(max, parseInt(m[1])) : max;
        }, 0);
        // ── Coercion helpers ─────────────────────────────────────────
        // BLANK_CON has products / branches / countries / departments
        // as arrays and `primary` as boolean — but CSV passes everything
        // as strings. Without these coercions:
        //   - array .map / .length calls downstream silently fail or
        //     show wrong counts (the Contacts list "+ N products" badge
        //     read 24 instead of 2 because it's reading string length)
        //   - the string "false" is truthy in JS, so every contact
        //     uploaded with `primary,false` showed up flagged primary
        //   - account lookups that walked a string array produced
        //     misleading results
        // Splitting on comma OR semicolon mirrors the convention used
        // by Customers / Pipeline (resolveProducts).
        const toArr = (v) => {
          if (Array.isArray(v)) return v;
          if (!v) return [];
          return String(v).split(/[;,]/).map(s => s.trim()).filter(Boolean);
        };
        const toBool = (v) => {
          if (typeof v === "boolean") return v;
          if (v == null) return false;
          const s = String(v).trim().toLowerCase();
          return s === "true" || s === "yes" || s === "1" || s === "primary";
        };
        let insertIdx = 0;
        const enrichedInserts = inserts.map(r => {
          // Account lookup: CSV exposes both `accountId` (FK / accountNo)
          // AND `accountName` (friendly column). Previously the lookup
          // only consulted `r.company`, leaving every accountName-only
          // row unlinked. Match against accountNo first (the documented
          // way to reference an account in CSVs), then fall back to
          // name matching from accountName / company / accountName_alias.
          const acctRef = (r.accountId || "").trim();
          const acctName = (r.accountName || r.company || "").trim();
          const matchedByRef = acctRef
            ? accounts.find(a => a.id === acctRef || a.accountNo === acctRef)
            : null;
          const matchedByName = !matchedByRef && acctName
            ? accounts.find(a => a.name?.toLowerCase().trim() === acctName.toLowerCase())
            : null;
          insertIdx++;
          const { accountName, ...rest } = r;
          return {
            ...rest,
            // strip's BulkUpload-internal fields are already gone, but
            // we also need the contactName-style alias removed so it
            // doesn't pollute the row.
            contactId: r.contactId || `CON-${String(maxSeq + insertIdx).padStart(3, '0')}`,
            accountId: matchedByRef?.id || matchedByName?.id || acctRef || "",
            primary:    toBool(r.primary),
            products:   toArr(r.products),
            branches:   toArr(r.branches),
            countries:  toArr(r.countries),
            departments: toArr(r.departments || r.department),
          };
        }).map(strip);
        // Updates get the same coercion + alias so a CSV edit that
        // touches accountName / products / etc. writes through cleanly.
        const enrichUpdate = (r) => {
          const acctRef = (r.accountId || "").trim();
          const acctName = (r.accountName || r.company || "").trim();
          const matchedByRef = acctRef
            ? accounts.find(a => a.id === acctRef || a.accountNo === acctRef)
            : null;
          const matchedByName = !matchedByRef && acctName
            ? accounts.find(a => a.name?.toLowerCase().trim() === acctName.toLowerCase())
            : null;
          const { accountName: _aN, ...rest } = r;
          const out = { ...rest };
          // Only override accountId on the update row when the CSV
          // actually provided one of the lookup signals — never wipe a
          // valid existing accountId because the CSV cell was blank.
          if (matchedByRef || matchedByName) out.accountId = matchedByRef?.id || matchedByName?.id;
          if (r.primary !== undefined)     out.primary     = toBool(r.primary);
          if (r.products !== undefined)    out.products    = toArr(r.products);
          if (r.branches !== undefined)    out.branches    = toArr(r.branches);
          if (r.countries !== undefined)   out.countries   = toArr(r.countries);
          if (r.departments !== undefined || r.department !== undefined) {
            out.departments = toArr(r.departments || r.department);
          }
          return out;
        };
        setContacts(p => {
          const withUpdates = applyUpdates(p, updates.map(enrichUpdate).map(strip));
          return [...withUpdates, ...enrichedInserts];
        });
      } break;

      case "Collections": {
        const enrichCollection = r => ({
          ...strip(r),
          billedAmount:    Number(r.billedAmount)    || 0,
          collectedAmount: Number(r.collectedAmount) || 0,
          pendingAmount:   Number(r.pendingAmount)   || 0,
          gstAmount:       Number(r.gstAmount)       || 0,
          tdsAmount:       Number(r.tdsAmount)       || 0,
          netPayable:      Number(r.netPayable)      || 0,
        });
        setCollections(p => {
          const withUpdates = applyUpdates(p, updates.map(enrichCollection));
          return [...withUpdates, ...inserts.map(enrichCollection)];
        });
      } break;

      case "Support Tickets": {
        const maxSeq = tickets.reduce((max, t) => {
          const m = t.ticketNo?.match(/TKT-\d+-(\d+)/);
          return m ? Math.max(max, parseInt(m[1])) : max;
        }, 0);
        let insertIdx = 0;
        const enrichedInserts = inserts.map(r => {
          insertIdx++;
          return {
            ...BLANK_TKT, ...strip(r),
            ticketNo: r.ticketNo || `TKT-${year}-${String(maxSeq + insertIdx).padStart(3, '0')}`,
          };
        });
        setTickets(p => {
          const withUpdates = applyUpdates(p, updates.map(strip));
          return [...withUpdates, ...enrichedInserts];
        });
      } break;

      case "Contracts": {
        const enrichContract = r => ({
          ...strip(r),
          value:          Number(r.value)          || 0,
          griPercentage:  Number(r.griPercentage)  || 0,
          noOfUsers:      Number(r.noOfUsers)      || 0,
          noOfBranches:   Number(r.noOfBranches)   || 0,
          warrantyMonths: Number(r.warrantyMonths) || 0,
        });
        const maxSeq = contracts.reduce((max, c) => {
          const m = c.contractNo?.match(/CTR-\d+-(\d+)/);
          return m ? Math.max(max, parseInt(m[1])) : max;
        }, 0);
        let insertIdx = 0;
        const enrichedInserts = inserts.map(r => {
          insertIdx++;
          return {
            ...BLANK_CONTRACT, ...enrichContract(r),
            id: r.id || `ctr_${uid()}`,
            contractNo: r.contractNo || `CTR-${year}-${String(maxSeq + insertIdx).padStart(3, '0')}`,
          };
        });
        setContracts(p => {
          const withUpdates = applyUpdates(p, updates.map(enrichContract));
          return [...withUpdates, ...enrichedInserts];
        });
      } break;

      case "Invoices": {
        const maxSeq = invoices.reduce((max, inv) => {
          const m = inv.invoiceNo?.match(/INV-\d+-(\d+)/);
          return m ? Math.max(max, parseInt(m[1])) : max;
        }, 0);
        let insertIdx = 0;
        const enrichedInserts = inserts.map(r => {
          insertIdx++;
          const acct = !r.accountId && r.accountNo
            ? accounts.find(a => a.accountNo === r.accountNo || a.id === r.accountNo) : null;
          return {
            ...BLANK_INVOICE, ...strip(r),
            id: r.id || `inv_${uid()}`,
            invoiceNo: r.invoiceNo || `INV-${year}-${String(maxSeq + insertIdx).padStart(3, '0')}`,
            accountId: r.accountId || acct?.id || "",
            billedAmount:    Number(r.billedAmount)    || 0,
            gstAmount:       Number(r.gstAmount)       || 0,
            tdsAmount:       Number(r.tdsAmount)       || 0,
            netPayable:      Number(r.netPayable)      || 0,
            collectedAmount: Number(r.collectedAmount) || 0,
            pendingAmount:   Number(r.pendingAmount)   || 0,
          };
        });
        setInvoices(p => {
          const withUpdates = applyUpdates(p, updates.map(r => ({
            ...strip(r),
            billedAmount:    Number(r.billedAmount)    || 0,
            gstAmount:       Number(r.gstAmount)       || 0,
            tdsAmount:       Number(r.tdsAmount)       || 0,
            netPayable:      Number(r.netPayable)      || 0,
            collectedAmount: Number(r.collectedAmount) || 0,
            pendingAmount:   Number(r.pendingAmount)   || 0,
          })));
          return [...withUpdates, ...enrichedInserts];
        });
      } break;

      case "Pipeline": {
        // Resolve products: "iCAFFE;WiseCargo" → ["iCAFFE","WiseCargo"]
        const resolveProducts = (raw) => {
          if (!raw) return [];
          if (Array.isArray(raw)) return raw;
          return String(raw).split(/[;,]/).map(s => s.trim()).filter(Boolean);
        };
        const resolveOwner = (raw) => {
          // Same fix as Customers case — return null (not "") for blank
          // input so the opportunities.owner FK passes.
          if (!raw?.trim()) return null;
          const match = orgUsers.find(u =>
            u.name?.toLowerCase() === raw.toLowerCase() ||
            u.email?.toLowerCase() === raw.toLowerCase() ||
            u.id === raw
          );
          return match?.id || raw;
        };
        const resolveAccount = (row) => {
          if (row.accountId && accounts.find(a => a.id === row.accountId)) return row.accountId;
          // try matching by accountNo
          const acct = row.accountId ? accounts.find(a => a.accountNo === row.accountId) : null;
          return acct?.id || row.accountId || "";
        };
        const enrichOpp = (r) => ({
          ...strip(r),
          products:    resolveProducts(r.products),
          owner:       resolveOwner(r.owner) || currentUser || null,
          accountId:   resolveAccount(r),
          value:       Number(r.value)       || 0,
          probability: Number(r.probability) || 0,
        });

        const maxSeq = opps.reduce((max, o) => {
          const m = o.oppNo?.match(/OPP-\d+-(\d+)/);
          return m ? Math.max(max, parseInt(m[1])) : max;
        }, 0);
        let insertIdx = 0;
        const enrichedInserts = inserts.map(r => {
          insertIdx++;
          return {
            ...BLANK_OPP,
            ...enrichOpp(r),
            id: r.id || `opp_${uid()}`,
            oppNo: r.oppNo || `OPP-${year}-${String(maxSeq + insertIdx).padStart(3, '0')}`,
            stage: r.stage || "Prospect",
            createdDate: r.createdDate || today,
          };
        });
        setOpps(p => {
          const withUpdates = applyUpdates(p, updates.map(enrichOpp));
          return [...withUpdates, ...enrichedInserts];
        });
      } break;

      case "Call Reports": {
        // Bulk-log calls against EXISTING records. Each row references one of
        // leadId (#FL-…), oppId (OPP-…), or accountId (ACC-… / account number);
        // we resolve it to the internal record id and link the call so it shows
        // on that record's Record Journey. Unresolved ids import unlinked.
        const nrm = (s) => String(s ?? "").toLowerCase().trim();
        const leadByRef = {}; leads.forEach(l => { if (l.leadId) leadByRef[nrm(l.leadId)] = l; });
        const oppByRef = {};  opps.forEach(o => { if (o.oppNo) oppByRef[nrm(o.oppNo)] = o; });
        const accByRef = {};  accounts.forEach(a => { if (a.accountNo) accByRef[nrm(a.accountNo)] = a; if (a.id) accByRef[nrm(a.id)] = a; });
        // FinID is the finance/ERP customer code stored on the account as
        // erpAccountNo (FinID and ERP Code are the same field). Resolve the
        // upload's finId column against it.
        const finByRef = {};  accounts.forEach(a => { if (a.erpAccountNo) finByRef[nrm(a.erpAccountNo)] = a; });
        const resolveUser = (raw) => {
          if (!raw?.trim()) return currentUser || "u1";
          const m = orgUsers.find(u => u.id === raw || u.name?.toLowerCase() === raw.toLowerCase() || u.email?.toLowerCase() === raw.toLowerCase());
          return m?.id || currentUser || "u1";
        };
        let linked = 0, unlinked = 0;
        const newCalls = inserts.map(r => {
          const s = strip(r);
          const lead = s.leadId ? leadByRef[nrm(s.leadId)] : null;
          const opp  = s.oppId  ? oppByRef[nrm(s.oppId)]   : null;
          // FinID resolves to an account; an accountId column may also hold a FinID.
          const acct = (s.finId ? finByRef[nrm(s.finId)] : null)
            || (s.accountId ? (accByRef[nrm(s.accountId)] || finByRef[nrm(s.accountId)]) : null);
          const out = {
            ...BLANK_CALL_REPORT,
            id: `cr${uid()}`,
            callDate: s.callDate || today,
            callType: s.callType || "Telephone Call",
            objective: s.objective || "General Followup",
            outcome: s.outcome || "Completed",
            notes: s.notes || "",
            nextCallDate: s.nextCallDate || "",
            duration: Number(s.duration) || 15,
            leadStage: s.leadStage || "MQL",
            product: s.product || "iCAFFE",
            marketingPerson: resolveUser(s.marketingPerson),
            leadId: lead ? lead.id : "",
            oppId: opp ? opp.id : "",
            accountId: acct ? acct.id : (opp?.accountId || lead?.accountId || ""),
            company: s.company || "",
            leadName: "",
          };
          if (lead) { out.leadName = lead.contact || lead.company || ""; out.company = out.company || lead.company || ""; if (!s.leadStage) out.leadStage = lead.stage || out.leadStage; if (!s.product) out.product = lead.product || out.product; }
          if (opp)  { const oa = accounts.find(a => a.id === opp.accountId); out.company = out.company || oa?.name || ""; out.leadName = out.leadName || opp.title || ""; }
          if (acct) { out.company = out.company || acct.name || ""; out.leadName = out.leadName || acct.name || ""; }
          if (lead || opp || acct) linked++; else unlinked++;
          return out;
        });
        setCallReports(p => [...p, ...newCalls]);
        notify.success(`Imported ${newCalls.length} call report(s) — ${linked} linked${unlinked ? `, ${unlinked} unlinked (ID not found)` : ""}.`);
      } break;
    }
  }, [accounts, contacts, leads, tickets, contracts, collections, invoices, opps, orgUsers, currentUser]);

  // ── Delivery complete (Quote → Accounts flow, last step) ──
  // A project reaching Go-Live / Hypercare / Closed: stamp its quote and tell
  // the sales owner and Accounts (bell + task, which also reach the mobile app).
  const onProjectDelivered = (prev, next) => {
    if (!becameDelivered(prev, next)) return;
    const q = quotes.find(x => !x.isDeleted && (handoverOf(x).projectId === next.id || (next.oppId && x.oppId === next.oppId && handoverOf(x).confirmedAt)));
    const qc = masters?.quotation?.quoteConfig || {};
    const accountsTeam = (Array.isArray(qc.accountsUserIds) && qc.accountsUserIds.length ? qc.accountsUserIds : (orgUsers || []).filter(u => u.role === "finance" && u.active !== false).map(u => u.id));
    const told = [...new Set([q?.owner, next.owner, ...accountsTeam].filter(id => id && id !== currentUser))];
    const title = `Delivery complete: ${next.name || next.projectNo}`;
    const body = `${next.projectNo || "Project"} is now ${next.status}${q ? ` (quote ${q.quoteNo || q.id})` : ""}. Modules per the quote are live for the customer.`;
    if (told.length) {
      setUpdates(p => [...p, ...told.map(uid => buildNotificationUpdate(uid, currentUser, title, body))]);
      setActivities(p => [...p, ...told.map(uid => buildAssignerAlert(uid, title, body, { accountId: next.accountId || "", oppId: next.oppId || "", by: currentUser }))]);
    }
    if (q) {
      const at = new Date().toISOString();
      setQuotes(p => p.map(r => r.id === q.id ? { ...r, handover: { ...handoverOf(r), deliveredAt: at, deliveredStatus: next.status },
        changeLog: [...(r.changeLog || []), { id: `ce_${uid()}`, at, by: currentUser, field: "handover", from: "Confirmed", to: "Delivered", note: `${next.projectNo || "Project"} reached ${next.status}` }] } : r));
    }
  };

  // ── Public quote-accept ──
  // A customer arriving from the emailed link / printed QR has no CRM login,
  // so this branch renders BEFORE the login gate. The page holds no org data:
  // it talks only to the token-validating `quote-accept` edge function.
  // (Signed-in users fall through to the in-app QuoteAcceptLanding instead —
  // the rep-hands-device-to-customer flow.)
  const publicAcceptToken = (() => {
    const m = /^#\/?quote-accept\/([A-Za-z0-9]+)/.exec(window.location.hash || "");
    return m ? m[1] : null;
  })();
  if (!currentUser && publicAcceptToken) return (
    <><style dangerouslySetInnerHTML={{__html:CSS}}/><PublicQuoteAccept token={publicAcceptToken}/></>
  );
  // Customer confirming a bill (+ ULA / Agreement) from the link Accounts sent.
  // Shown with or without a CRM session: it is always the customer's page.
  const publicBillToken = (() => {
    const m = /^#\/?bill-confirm\/([A-Za-z0-9]+)/.exec(window.location.hash || "");
    return m ? m[1] : null;
  })();
  if (publicBillToken) return (
    <><style dangerouslySetInnerHTML={{__html:CSS}}/><PublicBillConfirm token={publicBillToken}/></>
  );
  // EULA / terms written in the CRM, linked from quotations. Public, with or without a session.
  const publicTermsId = (() => {
    const m = /^#\/?terms\/([A-Za-z0-9_-]+)/.exec(window.location.hash || "");
    return m ? m[1] : null;
  })();
  if (publicTermsId) return <PublicTerms id={publicTermsId}/>;

  if(!currentUser) return (
    <><style dangerouslySetInnerHTML={{__html:CSS}}/><ToastContainer /><Login onLogin={login} orgUsers={orgUsers}/></>
  );

  // Show a lightweight loading screen while the initial cloud hydration runs.
  // Without this, the app renders an empty UI for several seconds on slow
  // connections and users see "no data" until loadAllData() resolves.
  if (!dbReady) return (
    <>
      <style dangerouslySetInnerHTML={{__html:CSS}}/>
      <ToastContainer />
      <div style={{display:"flex",alignItems:"center",justifyContent:"center",height:"100vh",flexDirection:"column",gap:14,fontFamily:"'DM Sans',sans-serif"}}>
        <div style={{width:36,height:36,border:"3px solid #E2E8F0",borderTopColor:"#1B6B5A",borderRadius:"50%",animation:"spin 0.8s linear infinite"}}/>
        <div style={{color:"#64748B",fontSize:13}}>Loading your data…</div>
        <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
      </div>
    </>
  );

  // ── Forced password change gate ──
  // If the admin reset this user's password, the users row carries
  // mustChangePassword=true and a 24h expiry. Block the entire app and
  // force a new password (or sign-out if the window has lapsed).
  const _meRow = orgUsers.find(u => u.id === currentUser);
  if (_meRow?.mustChangePassword) {
    return (
      <>
        <style dangerouslySetInnerHTML={{__html:CSS}}/>
        <ToastContainer />
        <ForcedPasswordChange
          userName={_meRow.name?.split(" ")[0] || "there"}
          expiresAt={_meRow.tempPasswordExpiresAt}
          onDone={() => {
            // Optimistically clear the local flag; the next data refresh
            // will reconcile from the DB. Avoids a full reload.
            setOrgUsers(us => us.map(u => u.id === currentUser
              ? { ...u, mustChangePassword: false, tempPasswordExpiresAt: null }
              : u));
          }}
          onSignOut={logout}
        />
      </>
    );
  }

  return (
    <ErrorBoundary>
      <style dangerouslySetInnerHTML={{__html:CSS}}/>
      <ToastContainer />
      <a href="#main-content" className="skip-link">Skip to main content</a>
      <div className="app">
        <Sidebar page={page} setPage={setPage} canBill={_canBill} canApprovals={_canApprovals} approvalsPending={_canApprovals ? (visibleQuotes || []).filter(q => q && !q.isDeleted && consoleBucket(q) === "pending").length : 0} collapsed={collapsed} setCollapsed={setCollapsed} tickets={visibleTickets} leads={visibleLeads} collections={visibleCollections} currentUser={currentUser} onLogout={logout} orgUsers={orgUsers} customPermissions={customPermissions} myUnreadCount={myUnreadCount} canRestore={canRestore} leaveApprovals={leaveApprovalCount} mobileOpen={mobileNavOpen} onMobileClose={()=>setMobileNavOpen(false)}/>
        <div className="main">
          <Header page={page} onMenu={()=>setMobileNavOpen(true)} accounts={visibleAccounts} contacts={visibleContacts} opps={visibleOpps} tickets={visibleTickets} activities={visibleActivities} leads={visibleLeads} setPage={setPage} currentUser={currentUser} onLogout={logout} orgUsers={orgUsers} updates={visibleUpdates} myUnreadCount={myUnreadCount} onSyncAll={_canSyncAll ? syncAllToCloud : undefined} syncing={syncingAll}/>
          <div className="content" id="main-content" role="main">
            {(() => {
              // Read-only / insufficient-role banner. Mirrors the Supabase RLS
              // write rules (canRoleWrite) so a user knows up-front when their
              // role can't persist changes on this page — instead of finding
              // out only when a save silently strands data on their device.
              const _role = (orgUsers || []).find(u => u.id === currentUser)?.role;
              const _pageModule = { leads:"leads", accounts:"accounts", contacts:"contacts", pipeline:"opps", activities:"activities", callreports:"callReports", quotations:"quotes", contracts:"contracts", collections:"collections", tickets:"tickets", targets:"targets", projects:"projects", calendar:"events" }[page];
              const _viewOnly = isReadOnlyRole(_role);
              const _pageBlocked = _pageModule && !canRoleWrite(_role, _pageModule);
              if (!_viewOnly && !_pageBlocked) return null;
              return (
                <div style={{ display:"flex", alignItems:"center", gap:8, background:"#FEF2F2", border:"1px solid #FCA5A5", color:"#991B1B", borderRadius:8, padding:"8px 12px", marginBottom:12, fontSize:12.5 }}>
                  <span style={{ fontWeight:700 }}>{_viewOnly ? "View-only access" : "Limited access"}</span>
                  <span>— {_viewOnly ? "your role can't create or edit records, so changes won't be saved." : "your role can't create or edit records on this page; changes here won't sync to the cloud."} Contact your admin to update your access.</span>
                </div>
              );
            })()}
            {page==="dashboard"  && <Dashboard accounts={visibleAccounts} contacts={visibleContacts} opps={visibleOpps} tickets={visibleTickets} activities={visibleActivities} leads={visibleLeads} callReports={visibleCallReports} collections={visibleCollections} targets={visibleTargets} setPage={setPage} orgUsers={orgUsers} currentUser={currentUser}/>}
            {page==="leads"      && <Leads projects={visibleProjects} onToggleProject={toggleRecordProject} leadPrefill={leadPrefill} onLeadPrefillUsed={()=>setLeadPrefill(null)} leads={visibleLeads} setLeads={setLeads} accounts={visibleAccounts} contacts={visibleContacts} setContacts={setContacts} currentUser={currentUser} onConvertToOpp={convertLeadToOpp} orgUsers={orgUsers} activities={visibleActivities} setActivities={setActivitiesSlotted} callReports={visibleCallReports} setCallReports={setCallReportsSlotted} masters={masters} catalog={catalog} canDelete={canDelete} commLogs={commLogs} onRequestEditAccess={requestEditAccess} opps={visibleOpps} setUpdates={setUpdates}/>}
            {page==="accounts"   && <Accounts quotes={quotes} accounts={visibleAccounts} setAccounts={setAccounts} onDeleteAccount={cascadeDeleteAccount} opps={visibleOpps} activities={visibleActivities} setActivities={setActivitiesSlotted} notes={notes} files={files} onAddNote={addNote} onAddFile={addFile} currentUser={currentUser} contacts={visibleContacts} setContacts={setContacts} tickets={visibleTickets} contracts={visibleContracts} collections={visibleCollections} leads={visibleLeads} orgUsers={orgUsers} callReports={visibleCallReports} setCallReports={setCallReportsSlotted} masters={masters} catalog={catalog} canDelete={canDelete} commLogs={commLogs} onRequestEditAccess={requestEditAccess}/>}
            {page==="contacts"   && <Contacts contacts={visibleContacts} setContacts={setContacts} onDeleteContact={cascadeDeleteContact} accounts={visibleAccounts} opps={visibleOpps} leads={visibleLeads} contracts={visibleContracts} activities={visibleActivities} setActivities={setActivitiesSlotted} callReports={visibleCallReports} setCallReports={setCallReportsSlotted} orgUsers={orgUsers} masters={masters} canDelete={canDelete} currentUser={currentUser} commLogs={commLogs} onRequestEditAccess={requestEditAccess}/>}
            {page==="pipeline"   && <Pipeline projects={visibleProjects} onToggleProject={toggleRecordProject} opps={visibleOpps} setOpps={setOpps} onDeleteOpp={cascadeDeleteOpp} accounts={visibleAccounts} contacts={visibleContacts} setContacts={setContacts} leads={visibleLeads} setLeads={setLeads} notes={notes} onAddNote={addNote} files={files} onAddFile={addFile} currentUser={currentUser} activities={visibleActivities} setActivities={setActivitiesSlotted} callReports={visibleCallReports} setCallReports={setCallReportsSlotted} orgUsers={orgUsers} masters={masters} catalog={catalog} onDealWon={handleDealWon} canDelete={canDelete} commLogs={commLogs} onRequestEditAccess={requestEditAccess} aiConfig={aiConfig}/>}
            {page==="activities" && <Activities activities={visibleActivities} setActivities={setActivitiesSlotted} callReports={visibleCallReports} accounts={visibleAccounts} contacts={visibleContacts} opps={visibleOpps} currentUser={currentUser} files={files} onAddFile={addFile} orgUsers={orgUsers} canDelete={canDelete} commLogs={commLogs} onRequestEditAccess={requestEditAccess}/>}
            {page==="callreports"&& <CallReports callReports={visibleCallReports} setCallReports={setCallReportsSlotted} activities={visibleActivities} accounts={visibleAccounts} contacts={visibleContacts} opps={visibleOpps} leads={visibleLeads} currentUser={currentUser} orgUsers={orgUsers} canDelete={canDelete} catalog={catalog} aiConfig={aiConfig}/>}
            {page==="tickets"    && <Tickets tickets={visibleTickets} setTickets={setTickets} accounts={visibleAccounts} orgUsers={orgUsers} currentUser={currentUser} canDelete={canDelete} catalog={catalog} commLogs={commLogs} onRequestEditAccess={requestEditAccess}/>}
            {page==="contracts"  && <Contracts onOpenAgreements={()=>setPage("agreements")} contracts={visibleContracts} setContracts={setContracts} accounts={visibleAccounts} opps={visibleOpps} currentUser={currentUser} orgUsers={orgUsers} catalog={catalog} canDelete={canDelete} onGenerateRenewal={generateRenewalQuote} onGenerateRenewalOpp={generateRenewalOpportunity} commLogs={commLogs} onRequestEditAccess={requestEditAccess}/>}
            {page==="collections"&& <Collections collections={visibleCollections} setCollections={setCollections} accounts={visibleAccounts} contracts={visibleContracts} currentUser={currentUser} orgUsers={orgUsers} canDelete={canDelete} commLogs={commLogs} onRequestEditAccess={requestEditAccess}/>}
            {page==="projects"   && <Projects projects={visibleProjects} leads={visibleLeads} setProjects={setProjects} onDelivered={onProjectDelivered} accounts={visibleAccounts} opps={visibleOpps} contracts={visibleContracts} currentUser={currentUser} orgUsers={orgUsers} canDelete={canDelete} catalog={catalog}/>}
            {(page==="quotations"||page==="billing"||page==="agreements"||(page==="approvals"&&_canApprovals)) && <Quotations openPanel={page==="quotations"?"":page} onPanelClose={()=>setPage(lastPageRef.current||HOME_PAGE)} onPanelOpenQuote={(id)=>{setFocusQuoteId(id||"");setPage("quotations");}} focusQuoteId={page==="quotations"?focusQuoteId:""} onFocusDone={()=>setFocusQuoteId("")} quotes={visibleQuotes} setQuotes={setQuotes} aiConfig={aiConfig} accounts={visibleAccounts} contacts={visibleContacts} opps={visibleOpps} leads={visibleLeads} contracts={contracts} setContracts={setContracts} collections={collections} setCollections={setCollections} projects={projects} setProjects={setProjects} setActivities={setActivities} setUpdates={setUpdates} isFinance={_financeRole} commLogs={commLogs} setCommLogs={setCommLogs} currentUser={currentUser} orgUsers={orgUsers} catalog={catalog} masters={masters} canDelete={canDelete} isManager={_globalRole} onRequestEditAccess={requestEditAccess}/>}
            {page.startsWith("quote-accept/") && <QuoteAcceptLanding quoteId={page.replace(/^quote-accept\//,"")} quotes={quotes} setQuotes={setQuotes} accounts={accounts} contacts={contacts} contracts={contracts} setContracts={setContracts} setActivities={setActivities} currentUser={currentUser} onBack={()=>setPage("quotations")}/>}
            {page==="calendar"   && <CalendarView events={visibleEvents} setEvents={setEvents} activities={visibleActivities} setActivities={setActivitiesSlotted} callReports={visibleCallReports} setCallReports={setCallReportsSlotted} leads={visibleLeads} accounts={visibleAccounts} contacts={visibleContacts} opps={visibleOpps} currentUser={currentUser} orgUsers={orgUsers} canDelete={canDelete} commLogs={commLogs} holidays={masters.holidays} adminWorkTypes={masters.adminWorkTypes} onRequestEditAccess={requestEditAccess}/>}
            {page==="communications"&& <CommLog commLogs={visibleCommLogs} setCommLogs={setCommLogs} accounts={visibleAccounts} contacts={visibleContacts} opps={visibleOpps} currentUser={currentUser} canDelete={canDelete} orgUsers={orgUsers} catalog={catalog} onRespondEditAccess={respondEditAccess} aiConfig={aiConfig} setActivities={setActivities}/>}
            {page==="targets"    && <Targets targets={visibleTargets} setTargets={setTargets} opps={visibleOpps} callReports={visibleCallReports} leads={visibleLeads} orgUsers={orgUsers} currentUser={currentUser} canDelete={canDelete} masters={masters} canWrite={_canWriteTargets} aiConfig={aiConfig}/>}
            {page==="reports"    && <Reports files={files} notes={notes} accounts={visibleAccounts} opps={visibleOpps} tickets={visibleTickets} activities={visibleActivities} leads={visibleLeads} callReports={visibleCallReports} collections={visibleCollections} targets={visibleTargets} contacts={visibleContacts} contracts={visibleContracts} quotes={visibleQuotes} currentUser={currentUser} orgUsers={orgUsers} masters={masters}/>}
            {page==="myperf"     && <MyPerformance setPage={setPage} targets={visibleTargets} opps={visibleOpps} activities={visibleActivities} accounts={visibleAccounts} leads={visibleLeads} callReports={visibleCallReports} orgUsers={orgUsers} currentUser={currentUser} masters={masters}/>}
            {page==="dashboards" && <Dashboards accounts={visibleAccounts} opps={visibleOpps} projects={visibleProjects} contracts={visibleContracts} tickets={visibleTickets} quotes={visibleQuotes} orgUsers={orgUsers} currentUser={currentUser} setPage={setPage}/>}
            {page==="leadassign" && _canSeeLeadAssign && <LeadAssignment leads={visibleLeads} setLeads={setLeads} opps={visibleOpps} orgUsers={orgUsers} currentUser={currentUser} setPage={setPage} commLogs={commLogs} catalog={catalog} setActivities={setActivities} setUpdates={setUpdates}/>}
            {page==="emailagent" && <EmailAgent accounts={visibleAccounts} contacts={visibleContacts} opps={visibleOpps} leads={visibleLeads} activities={visibleActivities} orgUsers={orgUsers} currentUser={currentUser}/>}
            {page==="reengage" && <ReEngagement accounts={visibleAccounts} contacts={visibleContacts} orgUsers={orgUsers} currentUser={currentUser}/>}
            {page==="updates"    && <Updates updates={visibleUpdates} setUpdates={setUpdates} currentUser={currentUser} orgUsers={orgUsers}/>}
            {page==="help"       && <Help currentPage={page}/>}
            {page==="bulkupload" && <BulkUpload onUpload={handleBulkUpload} catalog={catalog} orgUsers={orgUsers} existingData={{ leads: visibleLeads, accounts: visibleAccounts, contacts: visibleContacts, collections: visibleCollections, tickets: visibleTickets, contracts: visibleContracts, invoices: visibleInvoices, opps: visibleOpps }}/>}
            {page==="masters"    && <Masters masters={masters} setMasters={setMasters} catalog={catalog} setCatalog={setCatalog} opps={opps} orgUsers={orgUsers} currentUser={currentUser}/>}
            {page==="aisettings" && <AiSettings aiConfig={aiConfig} onSave={handleSaveAiConfig} currentUser={currentUser} orgUsers={orgUsers}/>}
            {page==="org"        && <OrgHierarchy org={org} setOrg={setOrg} users={orgUsers} orgUsers={orgUsers}/>}
            {page==="team"       && _canManageUsers && <TeamUsers teams={teams} setTeams={setTeams} orgUsers={orgUsers} setOrgUsers={setOrgUsers} org={org} currentUser={currentUser} customPermissions={customPermissions} setCustomPermissions={setCustomPermissions}/>}
            {page==="profile"    && <Profile currentUser={currentUser} orgUsers={orgUsers} setOrgUsers={setOrgUsers}/>}
            {page==="trash"      && <Trash canRestore={canRestore} canPurge={canPurge} currentUser={currentUser} orgUsers={orgUsers} sources={[
              { key:"leads",       label:"Leads",        items:leads,        setter:setLeads,        getName:r=>r.company||r.contact||r.name, getMeta:r=>[r.contact, r.email].filter(Boolean).join(" · ") },
              { key:"accounts",    label:"Accounts",     items:accounts,     setter:setAccounts,     getName:r=>r.name,                       getMeta:r=>[r.industry, r.country].filter(Boolean).join(" · ") },
              { key:"contacts",    label:"Contacts",     items:contacts,     setter:setContacts,     getName:r=>r.name,                       getMeta:r=>[r.designation, r.email].filter(Boolean).join(" · ") },
              { key:"opps",        label:"Pipeline",     items:opps,         setter:setOpps,         getName:r=>r.name||r.oppNo,              getMeta:r=>[r.stage, r.value!=null?`$${r.value}`:""].filter(Boolean).join(" · ") },
              { key:"activities",  label:"Activities",   items:activities,   setter:setActivities,   getName:r=>r.title||r.subject,           getMeta:r=>[r.type, r.date].filter(Boolean).join(" · ") },
              { key:"callReports", label:"Call Reports", items:callReports,  setter:setCallReports,  getName:r=>r.subject||r.title||r.id,     getMeta:r=>[r.callType, r.date].filter(Boolean).join(" · ") },
              { key:"tickets",     label:"Tickets",      items:tickets,      setter:setTickets,      getName:r=>r.title,                      getMeta:r=>[r.status, r.priority].filter(Boolean).join(" · ") },
              { key:"contracts",   label:"Contracts",    items:contracts,    setter:setContracts,    getName:r=>r.contractNo||r.title||r.id,  getMeta:r=>[r.status, r.value!=null?`$${r.value}`:""].filter(Boolean).join(" · ") },
              { key:"collections", label:"Collections",  items:collections,  setter:setCollections,  getName:r=>r.invoiceNo||r.id,            getMeta:r=>[r.status, r.amount!=null?`$${r.amount}`:""].filter(Boolean).join(" · ") },
              { key:"projects",    label:"Projects",     items:projects,     setter:setProjects,     getName:r=>r.name||r.projectNo||r.id,    getMeta:r=>[r.status, r.progress!=null?`${r.progress}%`:""].filter(Boolean).join(" · ") },
              { key:"quotes",      label:"Quotations",   items:quotes,       setter:setQuotes,       getName:r=>r.quoteNo||r.title||r.id,     getMeta:r=>[r.status, r.total!=null?`$${r.total}`:""].filter(Boolean).join(" · ") },
              { key:"events",      label:"Calendar",     items:events,       setter:setEvents,       getName:r=>r.title,                      getMeta:r=>[r.type, r.date].filter(Boolean).join(" · ") },
              { key:"commLogs",    label:"Communications",items:commLogs,    setter:setCommLogs,     getName:r=>r.subject||r.channel||r.id,   getMeta:r=>[r.channel, r.date].filter(Boolean).join(" · ") },
              { key:"targets",     label:"Targets",      items:targets,      setter:setTargets,      getName:r=>r.name||r.period||r.id,       getMeta:r=>[r.period, r.amount!=null?`$${r.amount}`:""].filter(Boolean).join(" · ") },
              { key:"updates",     label:"Updates",      items:updates,      setter:setUpdates,      getName:r=>r.title||r.id,                getMeta:r=>[r.type, r.date].filter(Boolean).join(" · ") },
              { key:"invoices",    label:"Invoices",     items:invoices,     setter:setInvoices,     getName:r=>r.invoiceNo||r.id,            getMeta:r=>[r.status, r.amount!=null?`$${r.amount}`:""].filter(Boolean).join(" · ") },
            ]}/>}
          </div>
        </div>
        <QuickLogFAB accounts={accounts} contacts={contacts} opps={visibleOpps} leads={visibleLeads} orgUsers={orgUsers} currentUser={currentUser} callReports={visibleCallReports} setCallReports={setCallReportsSlotted} activities={visibleActivities} setActivities={setActivitiesSlotted} masters={masters} setContacts={setContacts} setLeads={setLeads} setOpps={setOpps} aiConfig={aiConfig} onCreateLead={(prefill)=>{setLeadPrefill(prefill);setPage("leads");}}/>
        {/* Floating Help Button — always visible, bottom-left */}
        {page !== "help" && (
          <button className="help-fab" onClick={() => setPage("help")} title="Open Help & User Guide">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/>
            </svg>
            <span className="help-fab-tooltip">Help & Guide</span>
          </button>
        )}
      </div>
    </ErrorBoundary>
  );
}
