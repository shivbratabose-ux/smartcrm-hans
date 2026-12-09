// Approvals & Pricing console (9 Dec 2026): one screen where Admin, MD and the
// quote approvers see every quote with its pricing, and approve or reject the
// discounts offered. Until a discount is approved, Finance cannot issue the
// customer's account number and the quote is not billed (lib/quotation/approvalGate.js).
// Rendered inside Quotations, so approve / reject are the same actions as the list's.
import { useState, useMemo } from "react";
import { Search, Check, X, ShieldCheck, Download, ExternalLink, Undo2 } from "lucide-react";
import { consoleRows, consoleKpis, lineRows, quoteDiscounts } from "../lib/quotation/approvalConsole";
import { currencySymbol } from "../lib/quotation/quoteDocument";
import { billingClassLabel } from "../lib/quotation/commercial";
import { exportCSV } from "../utils/csv";
import { Empty } from "./shared";

const money = (v, cur = "INR", dp = 0) => {
  const x = Number(v) || 0;
  return `${currencySymbol(cur)}${x.toLocaleString(cur === "INR" ? "en-IN" : "en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp || (Number.isInteger(x) ? 0 : 2) })}`;
};
const rate = (v, cur) => money(v, cur, Number.isInteger(Number(v) || 0) ? 0 : 2);
const pct = (v) => `${Math.round((Number(v) || 0) * 100) / 100}%`;
const th = { textAlign: "left", fontSize: 10.5, textTransform: "uppercase", color: "var(--text3)", padding: "7px 10px", borderBottom: "1px solid var(--border)", whiteSpace: "nowrap" };
const td = { padding: "7px 10px", borderBottom: "1px solid var(--border)", fontSize: 12.5, verticalAlign: "top" };
const chip = (text, color, bg) => <span style={{ fontSize: 10.5, fontWeight: 700, color, background: bg, padding: "2px 8px", borderRadius: 10, whiteSpace: "nowrap" }}>{text}</span>;
const APPROVAL_CHIP = { Pending: ["#B45309", "#FFFBEB"], Approved: ["#047857", "#ECFDF5"], Rejected: ["#B91C1C", "#FEF2F2"], "Not Required": ["#475569", "#F1F5F9"] };
const approvalChip = (r) => { const s = r.bucket === "pending" ? "Pending" : r.approvalStatus; const [c, bg] = APPROVAL_CHIP[s] || APPROVAL_CHIP["Not Required"]; return chip(s === "Not Required" ? "Within limits" : s, c, bg); };

const CSV_COLS = [
  { key: "quoteNo", label: "Quotation" }, { key: "customer", label: "Customer" }, { key: "ownerName", label: "Sales owner" }, { key: "products", label: "Products" },
  { key: "value", label: "Committed value" }, { key: "discount", label: "Largest discount %" }, { key: "level", label: "Needs" }, { key: "approvalStatus", label: "Approval" },
  { key: "status", label: "Status" }, { key: "days", label: "Days waiting" }, { key: "decidedBy", label: "Decided by" }, { key: "decidedAt", label: "Decided on" }, { key: "reasons", label: "Why" },
];

export default function ApprovalsConsole({ quotes = [], accounts = [], orgUsers = [], priceRows = [], catalog = [], today = "", currentUser = "",
  canApproveQuote = () => false, approversFor = () => [], onApprove, onReject, onOpenQuote, onClose }) {
  const ctx = useMemo(() => ({ quotes, accounts, users: orgUsers, priceRows, catalog, today }), [quotes, accounts, orgUsers, priceRows, catalog, today]);
  const rows = useMemo(() => consoleRows(ctx), [ctx]);
  const kpis = useMemo(() => consoleKpis(rows, today), [rows, today]);
  const [tab, setTab] = useState("pending");
  const [search, setSearch] = useState("");
  const [owner, setOwner] = useState("");
  const [openId, setOpenId] = useState(null);
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");

  const owners = useMemo(() => [...new Map(rows.map((r) => [r.owner, r.ownerName])).entries()].filter(([id]) => id).sort((a, b) => String(a[1]).localeCompare(String(b[1]))), [rows]);
  const s = search.trim().toLowerCase();
  const shown = rows.filter((r) => (tab === "all" || r.bucket === tab) && (!owner || r.owner === owner)
    && (!s || `${r.quoteNo} ${r.customer} ${r.title} ${r.products} ${r.ownerName}`.toLowerCase().includes(s)));
  const count = (b) => rows.filter((r) => r.bucket === b).length;
  const open = openId ? quotes.find((q) => q.id === openId) || null : null;
  const openRow = open ? rows.find((r) => r.id === open.id) : null;

  const select = (id) => { setOpenId(id === openId ? null : id); setNote(""); setErr(""); };
  const decide = (kind) => {
    if (!open) return;
    if (!note.trim()) { setErr(kind === "approve" ? "Give a reason for approving this discount. It is kept on the quote." : kind === "sendback" ? "Say what the sales owner should change." : "Give a reason for rejecting, so the sales owner knows what to change."); return; }
    if (kind === "approve") onApprove && onApprove(open, note.trim());
    else if (kind === "sendback") onReject && onReject(open, `Sent back for changes: ${note.trim()}`);
    else onReject && onReject(open, note.trim());
    setNote(""); setErr("");
  };

  return (
    <div>
      <div className="pg-head">
        <div>
          <div className="pg-title">Approvals &amp; Pricing</div>
          <div className="pg-sub">Every quotation with its pricing. A discount must be approved here before Finance can issue the customer's account number or the quote is billed.</div>
        </div>
        <div className="pg-actions">
          {tab !== "prices" && <button className="btn btn-sec" onClick={() => exportCSV(shown, CSV_COLS, "quote-approvals")}><Download size={14} />Export</button>}
          {onClose && <button className="btn btn-sec" onClick={onClose}>Close</button>}
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 12, marginBottom: 16 }}>
        <div className="kpi"><div className="kpi-label">Awaiting approval</div><div className="kpi-val" style={{ color: kpis.pending ? "var(--amber)" : "var(--text2)" }}>{kpis.pending}</div></div>
        <div className="kpi"><div className="kpi-label">Value awaiting approval</div><div className="kpi-val">{money(kpis.pendingValue)}</div><div className="kpi-sub">committed, before GST</div></div>
        <div className="kpi"><div className="kpi-label">Oldest waiting</div><div className="kpi-val" style={{ color: kpis.oldestDays > 3 ? "var(--red)" : "var(--text2)" }}>{kpis.oldestDays} day{kpis.oldestDays === 1 ? "" : "s"}</div></div>
        <div className="kpi"><div className="kpi-label">Average discount</div><div className="kpi-val">{pct(kpis.avgDiscount)}</div><div className="kpi-sub">discounted quotations this month</div></div>
      </div>

      <div className="filter-bar">
        {[["pending", `Awaiting approval (${count("pending")})`], ["decided", `Decided (${count("decided")})`], ["all", `All quotations (${rows.length})`], ["prices", "Price list"]].map(([k, label]) => (
          <button key={k} className={`btn btn-sm ${tab === k ? "btn-primary" : "btn-sec"}`} onClick={() => { setTab(k); setOpenId(null); }}>{label}</button>
        ))}
        <div className="filter-search" style={{ maxWidth: 240 }}>
          <Search size={14} style={{ color: "var(--text3)", flexShrink: 0 }} />
          <input placeholder={tab === "prices" ? "Search price list..." : "Search quote, customer, product..."} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {tab !== "prices" && (
          <select value={owner} onChange={(e) => setOwner(e.target.value)} style={{ padding: "6px 8px", border: "1px solid var(--border)", borderRadius: 6, fontSize: 12.5 }}>
            <option value="">All sales owners</option>
            {owners.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        )}
      </div>

      {tab === "prices" ? <PriceList priceRows={priceRows} catalog={catalog} search={s} /> : (
        <div style={{ display: "grid", gridTemplateColumns: open ? "minmax(0,1fr) minmax(0,1.1fr)" : "1fr", gap: 14, alignItems: "start" }}>
          <div className="card" style={{ padding: 0, overflowX: "auto" }}>
            {shown.length === 0 ? (
              <Empty icon={<ShieldCheck size={22} />} title={tab === "pending" ? "Nothing is waiting for approval" : "No quotations"} sub={tab === "pending" ? "Quotes whose discount needs a decision appear here." : "Nothing matches the filters."} />
            ) : (
              <table className="tbl" style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead><tr>{["Quotation", "Customer", "Sales owner", ...(open ? [] : ["Products"]), "Value", "Discount", tab === "decided" ? "Decision" : "Needs", ...(open ? [] : ["Why", tab === "decided" ? "Decided by" : "Waiting"])].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={r.id} onClick={() => select(r.id)} style={{ cursor: "pointer", background: r.id === openId ? "var(--s2, #F1F5F9)" : undefined }}>
                      <td style={td}><div style={{ fontWeight: 700 }}>{r.quoteNo}</div><div style={{ fontSize: 11, color: "var(--text3)" }}>{r.status}</div></td>
                      <td style={td}>{r.customer}</td>
                      <td style={td}>{r.ownerName || "—"}</td>
                      {!open && <td style={{ ...td, maxWidth: 200 }}>{r.products}</td>}
                      <td style={{ ...td, textAlign: "right", whiteSpace: "nowrap" }}>{money(r.value, r.currency)}</td>
                      <td style={{ ...td, textAlign: "right", fontWeight: 700, color: r.discount > 0 ? "#B45309" : "var(--text2)" }}>{pct(r.discount)}</td>
                      <td style={td}>{tab === "decided" ? approvalChip(r) : r.bucket === "pending" ? <span style={{ fontSize: 12 }}>{r.level}</span> : approvalChip(r)}</td>
                      {!open && <td style={{ ...td, maxWidth: 240, fontSize: 11.5, color: "var(--text2)" }} title={r.reasons || r.decisionNote}>{(tab === "decided" ? r.decisionNote : r.reasons || r.blocker) || "—"}</td>}
                      {!open && <td style={{ ...td, whiteSpace: "nowrap" }}>{tab === "decided" ? `${r.decidedBy || "—"}${r.decidedAt ? `, ${r.decidedAt}` : ""}` : r.bucket === "pending" ? `${r.days} day${r.days === 1 ? "" : "s"}` : "—"}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {open && openRow && (
            <QuoteDetail q={open} row={openRow} currentUser={currentUser} canApprove={canApproveQuote(open)} approvers={approversFor(open)} orgUsers={orgUsers}
              note={note} setNote={setNote} err={err} onDecide={decide} onClose={() => setOpenId(null)} onOpenQuote={onOpenQuote} />
          )}
        </div>
      )}
    </div>
  );
}

function QuoteDetail({ q, row, currentUser, canApprove, approvers, orgUsers, note, setNote, err, onDecide, onClose, onOpenQuote }) {
  const cur = q.currency || "INR";
  const lines = lineRows(q);
  const d = quoteDiscounts(q);
  const history = (q.changeLog || []).filter((e) => e && (e.field === "approvalStatus" || e.field === "approvalNotice")).slice().reverse();
  const name = (id) => (orgUsers || []).find((u) => u.id === id)?.name || id || "—";
  const pendingNow = row.bucket === "pending";
  return (
    <div className="card" style={{ padding: 0 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", padding: "12px 14px", borderBottom: "1px solid var(--border)" }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: 15 }}>{row.quoteNo} {approvalChip(row)}</div>
          <div style={{ fontSize: 12, color: "var(--text3)" }}>{row.customer} · {row.ownerName || "—"} · {row.status} · created {row.createdDate}</div>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          {onOpenQuote && <button className="btn btn-sm btn-sec" title="Open the quote in Quotations" onClick={() => onOpenQuote(q.id)}><ExternalLink size={13} />Open</button>}
          <button className="icon-btn" onClick={onClose}><X size={16} /></button>
        </div>
      </div>

      <div style={{ padding: 14 }}>
        {(row.reasons || row.blocker) && (
          <div style={{ background: "#FFFBEB", border: "1px solid #FDE68A", borderRadius: 8, padding: "8px 12px", fontSize: 12.5, marginBottom: 12 }}>
            <b>{pendingNow ? `Needs ${row.level || "approval"}` : "Exception"}:</b> {row.reasons || row.blocker}
          </div>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 8, marginBottom: 12 }}>
          {[["Committed value", money(d.committed, cur)], ["Largest discount", pct(d.largestPct)], ["Overall discount", pct(d.overallPct)], ["Prepayment discount", pct(d.prepaymentPct)]].map(([k, v]) => (
            <div key={k} style={{ border: "1px solid var(--border)", borderRadius: 8, padding: "6px 10px" }}><div style={{ fontSize: 10.5, color: "var(--text3)", textTransform: "uppercase" }}>{k}</div><div style={{ fontWeight: 700 }}>{v}</div></div>
          ))}
        </div>

        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr>{["#", "Item", "Qty", "List rate", "Discount", "Offered rate", "Amount"].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
            <tbody>
              {lines.length === 0 && <tr><td style={td} colSpan={7}>No line items.</td></tr>}
              {lines.map((l) => (
                <tr key={`${l.no}-${l.code}`}>
                  <td style={td}>{l.no}</td>
                  <td style={td}><div style={{ fontWeight: 600 }}>{l.name}</div><div style={{ fontSize: 11, color: "var(--text3)" }}>{[l.code, l.cls && billingClassLabel(l.cls), l.unit && `per ${l.unit}`].filter(Boolean).join(" · ")}</div></td>
                  <td style={{ ...td, textAlign: "right" }}>{l.qty}</td>
                  <td style={{ ...td, textAlign: "right", whiteSpace: "nowrap" }}>{rate(l.list, cur)}</td>
                  <td style={{ ...td, textAlign: "right", fontWeight: l.discountPct > 0 ? 700 : 400, color: l.discountPct > 0 ? "#B45309" : undefined }}>{pct(l.discountPct)}</td>
                  <td style={{ ...td, textAlign: "right", whiteSpace: "nowrap" }}>{rate(l.offered, cur)}</td>
                  <td style={{ ...td, textAlign: "right", whiteSpace: "nowrap" }}>{l.amount ? money(l.amount, cur) : "On use"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {d.amcChanges.length > 0 && <div style={{ fontSize: 12, marginTop: 8 }}><b>AMC changes:</b> {d.amcChanges.join("; ")}</div>}

        {pendingNow && (
          <div style={{ marginTop: 14, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
            {canApprove ? (
              <>
                <label style={{ fontSize: 12, fontWeight: 700 }}>Reason (kept on the quote and sent to the sales owner)</label>
                <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} style={{ width: "100%", marginTop: 4, padding: 8, border: "1px solid var(--border)", borderRadius: 6, fontSize: 12.5 }} placeholder="e.g. Strategic account; discount agreed for a 3-year term" />
                {err && <div style={{ color: "var(--red)", fontSize: 12, marginTop: 4 }}>{err}</div>}
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <button className="btn btn-primary" onClick={() => onDecide("approve")}><Check size={14} />Approve discount</button>
                  <button className="btn btn-sec" title="Return to the sales owner to revise the pricing and resubmit" onClick={() => onDecide("sendback")}><Undo2 size={14} />Send back</button>
                  <button className="btn btn-sec" style={{ color: "var(--red)" }} onClick={() => onDecide("reject")}><X size={14} />Reject</button>
                </div>
              </>
            ) : (
              <div style={{ fontSize: 12.5, color: "var(--text3)" }}>
                {q.owner === currentUser ? "You can't approve your own quote. " : ""}
                Approval by: {approvers.filter((id) => id !== q.owner).length ? approvers.filter((id) => id !== q.owner).map(name).join(", ") : "the approvers set in Masters → Quotation Rules"}.
              </div>
            )}
          </div>
        )}

        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text3)", textTransform: "uppercase", marginBottom: 4 }}>Approval history</div>
          {history.length === 0 ? <div style={{ fontSize: 12, color: "var(--text3)" }}>No decisions yet.</div> : history.map((e) => (
            <div key={e.id || e.at} style={{ fontSize: 12, padding: "4px 0", borderBottom: "1px dashed var(--border)" }}>
              <b>{String(e.at || "").slice(0, 10)}</b> · {e.field === "approvalNotice" ? "Approval requested" : `${name(e.by)}: ${e.to}`}{e.note ? ` — ${e.note}` : ""}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function PriceList({ priceRows = [], catalog = [], search = "" }) {
  const [showInactive, setShowInactive] = useState(false);
  const productName = (r) => (catalog || []).find((p) => p.id === r.productId)?.name || r.module || "";
  const rows = (priceRows || []).filter((r) => (showInactive || r.active !== false)
    && (!search || `${r.code} ${r.name} ${r.module || ""} ${productName(r)}`.toLowerCase().includes(search)));
  return (
    <div className="card" style={{ padding: 0, overflowX: "auto" }}>
      <div style={{ padding: "8px 12px", fontSize: 12, color: "var(--text3)", display: "flex", justifyContent: "space-between" }}>
        <span>The list prices quotes start from (Masters → Pricing Master). Read-only here.</span>
        <label style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />Show inactive rows</label>
      </div>
      <table className="tbl" style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead><tr>{["Code", "Item", "Product / module", "Pricing model", "Unit", "List price", "Max discount", "Notes"].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.code} style={{ opacity: r.active === false ? 0.55 : 1 }}>
              <td style={{ ...td, fontWeight: 700 }}>{r.code}</td>
              <td style={{ ...td, maxWidth: 260 }}>{r.name}</td>
              <td style={td}>{productName(r)}</td>
              <td style={td}>{r.pricingModel || "—"}</td>
              <td style={td}>{r.unit || "—"}</td>
              <td style={{ ...td, textAlign: "right", whiteSpace: "nowrap" }}>{r.listPrice == null ? "Set per deal" : rate(r.listPrice, "INR")}</td>
              <td style={{ ...td, textAlign: "right" }}>{r.maxDiscountPct == null || r.maxDiscountPct === "" ? "Company cap" : pct(r.maxDiscountPct)}</td>
              <td style={{ ...td, fontSize: 11.5, color: "var(--text3)", maxWidth: 240 }}>{r.notes || ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
