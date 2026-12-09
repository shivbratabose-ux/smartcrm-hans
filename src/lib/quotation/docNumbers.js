// Record ids and human document numbers for quotes and contracts.
//
// Ids are random (qt_…, ct_…): they only need to be unique, and a browser can
// guarantee that without seeing anyone else's records. The human numbers people
// read and quote to customers (SQ/M000012/26-27, CT-004) come from the shared
// database counter (allocate_doc_no, supabase/doc_numbers_v1.sql), so two users
// can never be handed the same one. If the database can't be reached, a local
// guess is used and the record is flagged so the number can be checked.
//
// Kept free of React and of the Supabase client import so it is unit-testable:
// the allocator is passed in.
import { formatQuoteNumber, fiscalYearSuffix } from "./pricingEngine.js";

const rand = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const newQuoteId = () => `qt_${rand()}`;
export const newContractId = () => `ct_${rand()}`;

const seqOf = (s, re) => { const m = typeof s === "string" && s.match(re); return m ? parseInt(m[1], 10) : 0; };

// Office-wise numbers, as on Hans' own quotations: DEL/SQ/0005/2627 =
// office / SQ / 4-digit number / financial year 2026-27. Each office counts
// separately per year. "Continue from" (Quotation Rules) lets numbering
// carry on from the old system instead of restarting at 0001.
// With quoteNumberSeries "shared" (OrbisOne quotation rules, 9 Dec 2026) all
// offices draw from ONE series per financial year: the office code only says
// who issued the quote. quoteSharedStart["26-27"] is where that series
// continues from. Off by default: switching it on is a management decision,
// because the shared series must start above every number already issued.
export const OFFICE_CODES_DEFAULT = { br1: "BOM", br2: "DEL", br3: "CPT", br4: "BLR", br5: "DXB", br6: "CCU" };
export const officeFormat = (config) => (config?.quoteNumberFormat || "office") === "office";
export function officeOf(user, config = {}) {
  const map = { ...OFFICE_CODES_DEFAULT, ...(config.quoteOfficeCodes || {}) };
  const code = String((user && map[user.branchId]) || config.quoteDefaultOffice || "DEL").toUpperCase().replace(/[^A-Z]/g, "");
  return code.slice(0, 5) || "DEL";
}
export const fyCompact = (fy) => fy.replace("-", "");            // "26-27" → "2627"
export const formatOfficeQuoteNo = (office, seq, fy) => `${office}/SQ/${String(seq).padStart(4, "0")}/${fyCompact(fy)}`;

/** Next quote number. Returns { quoteNo, provisional }. */
export async function nextQuoteNo(allocate, config, knownQuotes = [], date = new Date(), { office } = {}) {
  const fy = fiscalYearSuffix(date);
  if (officeFormat(config) && config?.quoteNumberSeries === "shared") {
    const off = office || officeOf(null, config);
    const floor = Number(config?.quoteSharedStart?.[fy]) || 1;
    const n = await allocate(`quote:ALL:${fy}`, floor);
    if (n) return { quoteNo: formatOfficeQuoteNo(off, n, fy), provisional: false };
    const re = new RegExp(`^[A-Z]+/SQ/(\\d+)/${fyCompact(fy)}$`);
    const max = knownQuotes.reduce((m, q) => Math.max(m, seqOf(q.quoteNo, re)), floor - 1);
    return { quoteNo: formatOfficeQuoteNo(off, max + 1, fy), provisional: true };
  }
  if (officeFormat(config)) {
    const off = office || officeOf(null, config);
    const floor = Number(config?.quoteOfficeStart?.[`${off}:${fy}`]) || 1;
    const n = await allocate(`quote:${off}:${fy}`, floor);
    if (n) return { quoteNo: formatOfficeQuoteNo(off, n, fy), provisional: false };
    const re = new RegExp(`^${off}/SQ/(\\d+)/${fyCompact(fy)}$`);
    const max = knownQuotes.reduce((m, q) => Math.max(m, seqOf(q.quoteNo, re)), floor - 1);
    return { quoteNo: formatOfficeQuoteNo(off, max + 1, fy), provisional: true };
  }
  const n = await allocate(`quote:${fy}`);
  if (n) return { quoteNo: formatQuoteNumber(n, date, config), provisional: false };
  // Offline fallback: highest number this browser knows about (may collide; flagged).
  const max = knownQuotes.reduce((m, q) => (typeof q.quoteNo === "string" && q.quoteNo.endsWith(fy)
    ? Math.max(m, seqOf(q.quoteNo, /(\d+)\/\d{2}-\d{2}$/)) : m), 0);
  return { quoteNo: formatQuoteNumber(max + 1, date, config), provisional: true };
}

/** Next contract number, e.g. CT-005. Returns { contractNo, provisional }. */
export async function nextContractNo(allocate, knownContracts = []) {
  const n = await allocate("contract");
  if (n) return { contractNo: `CT-${String(n).padStart(3, "0")}`, provisional: false };
  const max = knownContracts.reduce((m, c) => Math.max(m, seqOf(c.contractNo, /^CT-(\d+)$/), seqOf(c.id, /^CT-(\d+)$/)), 0);
  return { contractNo: `CT-${String(max + 1).padStart(3, "0")}`, provisional: true };
}

/** What a revision must NOT inherit from the quote it revises. */
export function revisionOf(q, { id, today }) {
  const needsReapproval = ["Approved", "Pending", "Rejected"].includes(q.approvalStatus);
  return {
    ...q,
    id,
    status: "Draft",
    version: (q.version || 1) + 1,
    createdDate: today, sentDate: "", expiryDate: "",
    isFinal: false,
    supersedesQuoteId: q.id,
    // Approval belongs to the version that was approved, not to its revision.
    approvalStatus: needsReapproval ? "Pending" : (q.approvalStatus || ""),
    approvalRequestedAt: needsReapproval ? new Date().toISOString() : "",
    approvedBy: "", approvedAt: "", rejectedReason: "", approvalNotes: "",
    // Customer-side state stays with the original.
    acceptToken: "", acceptedDate: "", signedQuoteUrl: "", contractId: "",
    emailLog: [], lastReminderAt: "",
    // A revision starts its own Accounts handover (FINAL, bill, project).
    handover: {},
    changeLog: [{ id: rand(), at: new Date().toISOString(), by: "", field: "", from: "", to: "created", note: `Revision of ${q.quoteNo || q.id}` }],
    notes: `Revised from ${q.quoteNo || q.id}. ` + (q.notes || ""),
  };
}

/** May this quote go to the customer? Approval states set by either quote screen count. */
export function sendBlockedReason(q, legacyNeedsApproval) {
  if (q.approvalStatus === "Pending") return "awaiting approval";
  if (q.approvalStatus === "Rejected") return "approval was rejected";
  if (legacyNeedsApproval && q.approvalStatus !== "Approved") return "needs approval";
  return "";
}
