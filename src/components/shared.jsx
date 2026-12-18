import React, { useEffect, useState, useMemo, useRef } from "react";
import { X, Send, FileText, Check, Paperclip, HelpCircle, Lightbulb, ChevronRight, AlertTriangle, RotateCcw, Edit2, Trash2, Lock, Star, Users, TrendingUp, Phone, MessageSquare, Calendar, ArrowRightCircle, Clock, Plus } from "lucide-react";
import { PROD_MAP, TEAM_MAP, FILE_TYPES, TEAM, CALL_TYPES, CALL_OBJECTIVES, CALL_OUTCOMES } from "../data/constants";
import { withDemoCallType, isDemoCall } from "../utils/teamSummary";
import { relatedContacts } from "../utils/relatedContacts";
import { fmt, uid, today, hasErrors } from "../utils/helpers";
import { notify } from "../utils/toast";

// ── Live user registry — updated by SmartCRM whenever orgUsers changes ──
// Allows UserPill to resolve real Supabase users without prop-drilling.
let _liveUsers = [];
export function registerOrgUsers(users) { _liveUsers = users || []; }
function resolveUser(id) {
  if (!id) return null;
  return _liveUsers.find(u => u.id === id) || TEAM_MAP[id] || null;
}
// Display name for a user id, from the live Supabase users (TEAM_MAP is
// empty in production, so `TEAM_MAP[id]?.name` shows raw ids).
export function userName(id) { return resolveUser(id)?.name || id || ""; }
// The full live user record ({ name, initials, email, role… }) or null.
export function lookupUser(id) { return resolveUser(id); }
const initialsOf = (u) => u?.initials || String(u?.name || "").split(/\s+/).map(w => w[0]).join("").slice(0, 2).toUpperCase() || "?";

export function StatusBadge({status}) {
  const s = (status||"").toLowerCase().replace(/\s+/g,"-");
  const cls = {
    "active":"bs-active","won":"bs-won","prospect":"bs-prospect",
    "pending-approval":"bs-review",
    "negotiation":"bs-negotiation","proposal":"bs-proposal",
    "demo":"bs-demo","qualified":"bs-demo","lost":"bs-lost",
    "in-progress":"bs-pending","pending-qa":"bs-review",
    "pending-customer":"bs-review","resolved":"bs-active",
    "closed":"bs-closed","open":"bs-prospect",
    "planned":"bs-planned","completed":"bs-completed","cancelled":"bs-cancelled",
  }[s]||"bs-closed";
  return <span className={`badge ${cls}`}>{status}</span>;
}
/**
 * EditLockActions — standard row-action cluster for the company-wide-read /
 * owner-scoped-edit model. If the user can edit the record it renders the
 * normal Edit (+ Delete) buttons; otherwise it shows either a "Requested"
 * chip (a request is already pending) or a lock button that fires onRequest
 * to ask the owner for edit access. `children` (extra leading buttons) render
 * first in all states.
 */
export function EditLockActions({ editable, pending, onEdit, onDelete, onRequest, canDelete, children }) {
  return (
    <div style={{display:"flex",gap:4,alignItems:"center"}}>
      {children}
      {editable ? (
        <>
          <button className="icon-btn" aria-label="Edit" onClick={onEdit}><Edit2 size={14}/></button>
          {canDelete && <button className="icon-btn" aria-label="Delete" onClick={onDelete}><Trash2 size={14}/></button>}
        </>
      ) : pending ? (
        <span style={{fontSize:10.5,fontWeight:600,color:"#B45309",padding:"3px 7px",borderRadius:5,background:"#FFFBEB",border:"1px solid #FDE68A",whiteSpace:"nowrap"}} title="Edit-access request pending with the owner">Requested</span>
      ) : (
        <button className="icon-btn" aria-label="Request edit access" title="Read-only — request edit access from the owner" style={{color:"#64748B"}} onClick={onRequest}><Lock size={14}/></button>
      )}
    </div>
  );
}
export function PriorityBadge({priority}) {
  const cls={Critical:"bp-critical",High:"bp-high",Medium:"bp-medium",Low:"bp-low"}[priority]||"bp-low";
  return <span className={`badge-pill ${cls}`}>{priority}</span>;
}
export function ProdTag({pid}) {
  const p=PROD_MAP[pid];
  if(!p) return <span className="badge-pill" style={{background:"#F3F5F7",color:"#4A6070"}}>{pid}</span>;
  return <span className="prod-tag" style={{background:p.bg,color:p.text}}>{p.name}</span>;
}
export function UserPill({uid:u}) {
  const user = resolveUser(u);
  if (!user) return u ? <span className="u-pill"><span className="u-av" style={{background:"#94A3B8"}}>{String(u).slice(0,2).toUpperCase()}</span><span className="u-name">{u}</span></span> : null;
  const initials = user.initials || user.name?.split(" ").map(w=>w[0]).join("").slice(0,2).toUpperCase() || "?";
  return <span className="u-pill"><span className="u-av">{initials}</span><span className="u-name">{user.name}</span></span>;
}
/**
 * Modal — base dialog used across the app.
 *
 * Opt-in props for floating-window behaviour (added for the Quotations
 * modal whose Items composer is wider than fits in lg, but kept generic
 * so any heavy modal can adopt them):
 *   - size="xl" → ~1100px wide, ~95vw cap
 *   - draggable → grab the title bar to move the modal anywhere on screen
 *   - resizable → drag the bottom-right corner to grow / shrink
 *
 * State is local to the Modal instance; closing & re-opening resets the
 * window back to centered + default size, which matches how desktop
 * apps usually behave for transient dialogs.
 */
export function Modal({title,onClose,children,footer,lg,size,draggable,resizable}) {
  const [pos, setPos] = useState(null);   // {x,y} once user has dragged
  const dragStart = useRef(null);

  // Per UX policy: modals stay open until the user takes an INTENTIONAL
  // close action (Submit / Save / Cancel button, or the X icon top-right).
  // We deliberately do NOT close on:
  //   - clicks on the overlay backdrop (too easy to do accidentally while
  //     reaching for a form field; was costing users their unsaved data)
  //   - the Esc key (also accidental, especially while editing fields where
  //     Esc cancels input — that cancel is then re-purposed to close the
  //     whole modal, dropping all other unsaved fields)
  // See PR #101 for the full rationale.

  const onHeadMouseDown = (e) => {
    if (!draggable) return;
    // Don't start a drag from the close button or any interactive child.
    if (e.target.closest("button, input, select, textarea, a")) return;
    const modalEl = e.currentTarget.parentElement;
    const rect = modalEl.getBoundingClientRect();
    dragStart.current = { offsetX: e.clientX - rect.left, offsetY: e.clientY - rect.top };
    const onMove = (ev) => {
      if (!dragStart.current) return;
      // Keep at least 80px of the modal on-screen so the user can always grab it back.
      const x = Math.max(8 - rect.width + 80, Math.min(window.innerWidth - 80, ev.clientX - dragStart.current.offsetX));
      const y = Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - dragStart.current.offsetY));
      setPos({ x, y });
    };
    const onUp = () => {
      dragStart.current = null;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const sizeCls = size === "xl" ? " modal-xl" : (lg ? " modal-lg" : "");
  const floatCls = `${draggable ? " modal-draggable" : ""}${resizable ? " modal-resizable" : ""}${pos ? " modal-floating" : ""}`;
  const modalStyle = pos ? { position:"fixed", top: pos.y, left: pos.x, margin: 0 } : undefined;

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={title}>
      <div className={`modal${sizeCls}${floatCls}`} style={modalStyle}>
        <div className="modal-head" onMouseDown={onHeadMouseDown} title={draggable ? "Drag to move" : undefined}>
          <div className="modal-title">{title}</div>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18}/></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer&&<div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}
export function Confirm({title,msg,onConfirm,onCancel}) {
  return (
    <Modal title={title} onClose={onCancel} footer={<><button className="btn btn-sec btn-sm" onClick={onCancel}>Cancel</button><button className="btn btn-danger btn-sm" onClick={onConfirm}>Delete</button></>}>
      <p style={{color:"var(--text2)",fontSize:13}}>{msg}</p>
    </Modal>
  );
}

/**
 * DeleteConfirm — two-step typed confirmation required for destructive deletes.
 * User must type "DELETE" exactly before the confirm button enables.
 * Shows a clear warning that only Admins can reverse the action.
 */
export function DeleteConfirm({title, recordLabel, onConfirm, onCancel}) {
  const [typed, setTyped] = useState("");
  const ready = typed.trim() === "DELETE";
  return (
    <Modal title={title || "Confirm Delete"} onClose={onCancel}
      footer={<>
        <button className="btn btn-sec btn-sm" onClick={onCancel}>Cancel</button>
        <button className="btn btn-danger btn-sm" onClick={onConfirm} disabled={!ready}
          style={{opacity: ready ? 1 : 0.45, cursor: ready ? "pointer" : "not-allowed"}}>
          Delete{recordLabel ? ` "${recordLabel}"` : ""}
        </button>
      </>}>
      <div style={{display:"flex",alignItems:"flex-start",gap:10,padding:"10px 14px",background:"#FEF3C7",border:"1px solid #F59E0B",borderRadius:8,marginBottom:16}}>
        <AlertTriangle size={16} style={{color:"#D97706",flexShrink:0,marginTop:1}}/>
        <div style={{fontSize:12.5,color:"#92400E",lineHeight:1.5}}>
          <strong>This action can only be reversed by an Admin.</strong><br/>
          The record will be soft-deleted and hidden from all users.
        </div>
      </div>
      <p style={{fontSize:13,color:"var(--text2)",marginBottom:8}}>
        Type <code style={{background:"#F3F4F6",padding:"1px 6px",borderRadius:4,fontWeight:700}}>DELETE</code> to confirm:
      </p>
      <input
        autoFocus
        value={typed}
        onChange={e => setTyped(e.target.value)}
        onKeyDown={e => e.key === "Enter" && ready && onConfirm()}
        placeholder="Type DELETE"
        style={{width:"100%",boxSizing:"border-box",padding:"8px 12px",border:`1.5px solid ${ready?"#EF4444":"var(--border)"}`,borderRadius:8,fontSize:13,fontFamily:"inherit",outline:"none"}}
      />
    </Modal>
  );
}

/**
 * DeleteWithReasonModal — required-reason variant of DeleteConfirm.
 * Used for soft-deleting Lead / Opportunity / Account / Contact / etc.
 * Captures both a controlled category (Duplicate / Test data / GDPR
 * request / Mistake / Other) and a free-text justification, both of
 * which get persisted to the row and to the immutable audit_log so
 * "why was this deleted?" is answerable months later.
 *
 * Validation:
 *   - category must be picked
 *   - reason free text must be ≥ 10 chars (avoids drive-by "ok"/"x"
 *     that defeats the audit purpose)
 *   - typed "DELETE" still required as the typo-resistant gate
 */
export const DELETE_REASON_CATEGORIES = [
  "Duplicate",
  "Test data",
  "GDPR request",
  "Mistake",
  "Other",
];

export function DeleteWithReasonModal({ title, recordLabel, onConfirm, onCancel }) {
  const [category, setCategory] = useState("");
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const reasonOk = reason.trim().length >= 10;
  const ready = typed.trim() === "DELETE" && !!category && reasonOk;
  return (
    <Modal title={title || "Confirm Delete"} onClose={onCancel}
      footer={<>
        <button className="btn btn-sec btn-sm" onClick={onCancel}>Cancel</button>
        <button className="btn btn-danger btn-sm"
          onClick={() => onConfirm({ category, reason: reason.trim() })}
          disabled={!ready}
          style={{opacity: ready ? 1 : 0.45, cursor: ready ? "pointer" : "not-allowed"}}>
          Delete{recordLabel ? ` "${recordLabel}"` : ""}
        </button>
      </>}>
      <div style={{display:"flex",alignItems:"flex-start",gap:10,padding:"10px 14px",background:"#FEF3C7",border:"1px solid #F59E0B",borderRadius:8,marginBottom:14}}>
        <AlertTriangle size={16} style={{color:"#D97706",flexShrink:0,marginTop:1}}/>
        <div style={{fontSize:12.5,color:"#92400E",lineHeight:1.5}}>
          <strong>Soft delete with audit trail.</strong><br/>
          The record will be hidden from all users for 90 days, then permanently removed. The reason you give here is recorded and cannot be edited later.
        </div>
      </div>

      <div style={{marginBottom:12}}>
        <label style={{fontSize:11,fontWeight:700,color:"var(--text3)",letterSpacing:"0.06em",textTransform:"uppercase",display:"block",marginBottom:6}}>Reason category *</label>
        <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
          {DELETE_REASON_CATEGORIES.map(c => {
            const active = category === c;
            return (
              <button
                key={c}
                type="button"
                onClick={() => setCategory(c)}
                style={{
                  fontSize:12,fontWeight:600,padding:"6px 12px",borderRadius:14,
                  border: `1.5px solid ${active ? "#EF4444" : "var(--border)"}`,
                  background: active ? "#FEF2F2" : "white",
                  color: active ? "#991B1B" : "var(--text2)",
                  cursor:"pointer",
                }}>
                {c}
              </button>
            );
          })}
        </div>
      </div>

      <div style={{marginBottom:12}}>
        <label style={{fontSize:11,fontWeight:700,color:"var(--text3)",letterSpacing:"0.06em",textTransform:"uppercase",display:"block",marginBottom:6}}>What happened? *</label>
        <textarea
          rows={3}
          autoFocus
          value={reason}
          onChange={e => setReason(e.target.value)}
          placeholder="Be specific so an auditor can understand later. e.g. 'Duplicate of FL-2026-088 — same email + company; merged contact history into surviving record.'"
          style={{width:"100%",boxSizing:"border-box",padding:"8px 12px",border:`1.5px solid ${reasonOk ? "#22C55E" : "var(--border)"}`,borderRadius:8,fontSize:13,fontFamily:"inherit",outline:"none",resize:"vertical"}}
        />
        <div style={{fontSize:11,color: reasonOk ? "#16A34A" : "var(--text3)",marginTop:4}}>
          {reasonOk ? "✓ Looks good." : `${reason.trim().length}/10 chars minimum`}
        </div>
      </div>

      <p style={{fontSize:13,color:"var(--text2)",marginBottom:6}}>
        Type <code style={{background:"#F3F4F6",padding:"1px 6px",borderRadius:4,fontWeight:700}}>DELETE</code> to confirm:
      </p>
      <input
        value={typed}
        onChange={e => setTyped(e.target.value)}
        onKeyDown={e => e.key === "Enter" && ready && onConfirm({ category, reason: reason.trim() })}
        placeholder="Type DELETE"
        style={{width:"100%",boxSizing:"border-box",padding:"8px 12px",border:`1.5px solid ${typed.trim()==="DELETE"?"#EF4444":"var(--border)"}`,borderRadius:8,fontSize:13,fontFamily:"inherit",outline:"none"}}
      />
    </Modal>
  );
}

/**
 * RestoreConfirm — simple confirmation for admin restoring a soft-deleted record.
 */
export function RestoreConfirm({recordLabel, onConfirm, onCancel}) {
  return (
    <Modal title="Restore Record" onClose={onCancel}
      footer={<>
        <button className="btn btn-sec btn-sm" onClick={onCancel}>Cancel</button>
        <button className="btn btn-primary btn-sm" onClick={onConfirm} style={{background:"#0D9488"}}>
          <RotateCcw size={13}/> Restore
        </button>
      </>}>
      <p style={{fontSize:13,color:"var(--text2)"}}>
        Restore <strong>{recordLabel}</strong>? It will become visible to all users again.
      </p>
    </Modal>
  );
}
export function Empty({icon,title,sub,children}) {
  return <div className="empty"><div className="empty-icon">{icon}</div><div className="empty-title">{title}</div><div className="empty-sub">{sub}</div>{children}</div>;
}
export function FormError({error}) {
  if (!error) return null;
  return <div style={{color:"#DC2626",fontSize:11,marginTop:3,fontWeight:500}}>{error}</div>;
}

// ═══════════════════════════════════════════════════════════════════
// HELP TOOLTIP — inline ? icon with hover popover
// Usage: <HelpTooltip text="This is what this field means" />
// ═══════════════════════════════════════════════════════════════════
export function HelpTooltip({ text, width = 240 }) {
  const [show, setShow] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!show) return;
    const close = e => { if (ref.current && !ref.current.contains(e.target)) setShow(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [show]);
  return (
    <span ref={ref} className="help-tooltip-wrap" style={{ position:"relative", display:"inline-flex", alignItems:"center", marginLeft:4 }}>
      <button
        type="button"
        className="help-tooltip-trigger"
        onClick={e => { e.stopPropagation(); setShow(s => !s); }}
        aria-label="Help"
      >
        <HelpCircle size={13} />
      </button>
      {show && (
        <div className="help-tooltip-pop" style={{ width }}>
          <div className="help-tooltip-arrow" />
          {text}
        </div>
      )}
    </span>
  );
}

// ═══════════════════════════════════════════════════════════════════
// PAGE TIP — dismissible contextual tip banner shown once per page
// Usage: <PageTip id="leads-tip-1" icon={...} title="..." text="..." />
// ═══════════════════════════════════════════════════════════════════
// A tip shows on a user's first few visits to a page (TIP_VISITS), then steps
// aside by itself; × hides it at once and "Hide all tips" hides every page's.
const TIPS_KEY = "smartcrm_dismissed_tips";
const TIP_VIEWS_KEY = "smartcrm_tip_views";
const TIPS_OFF_KEY = "smartcrm_tips_off";
const TIP_VISITS = 3;
const readJson = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") ?? d; } catch { return d; } };
const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } };
const getDismissed = () => readJson(TIPS_KEY, []);
const dismissTip   = id => {
  const d = getDismissed();
  if (!d.includes(id)) writeJson(TIPS_KEY, [...d, id]);
};
/** Should this page's tip show on this visit? Counts the visit. */
const tipVisible = (id) => {
  if (readJson(TIPS_OFF_KEY, false) || getDismissed().includes(id)) return false;
  const views = readJson(TIP_VIEWS_KEY, {});
  const n = (Number(views[id]) || 0) + 1;
  writeJson(TIP_VIEWS_KEY, { ...views, [id]: n });
  return n <= TIP_VISITS;
};
/** Bring every page tip back (Help → "Show page tips again"). */
export const resetPageTips = () => { try { [TIPS_KEY, TIP_VIEWS_KEY, TIPS_OFF_KEY].forEach((k) => localStorage.removeItem(k)); } catch { /* storage unavailable */ } };

// ═══════════════════════════════════════════════════════════════════
// TYPEAHEAD SELECT — drop-in replacement for static <select> dropdowns
// where the option list could grow large (Account / Contact / Owner /
// Lead / Opportunity selectors, list-page filters etc.).
//
// Why this exists: the app started with simple <select> + <option>
// lists, which becomes unusable past ~50 options and unviable past
// ~500. This component keeps the same API shape (value / onChange)
// but renders a free-typing input with a filtered suggestion panel,
// keyboard nav, and click-outside dismiss.
//
// API:
//   <TypeaheadSelect
//     value={ownerF}                              // current value (id, name, or "" for cleared)
//     onChange={(val, opt) => setOwnerF(val)}     // fires with selected value (and full option)
//     options={team.map(u => ({ value:u.id, label:u.name, sub:u.role }))}
//     placeholder="Search owners…"
//     allowAll={true}                             // adds an "All" pseudo-option at top
//     allLabel="All Owners"                       // text for the All option
//     allValue="All"                              // value to emit when All is picked
//     size="filter"                               // "filter" (compact) | "form" (default field height)
//     icon={<Search size={14}/>}                  // optional leading icon
//     allowFreeText={false}                       // if true, Enter on no-match emits the typed value
//     maxResults={50}                             // safety cap
//   />
//
// Matching: case-insensitive substring on label + sub. Results are
// ranked so prefix matches sort above mid-string matches; ties broken
// by label length then alphabetical.
// ═══════════════════════════════════════════════════════════════════
export function TypeaheadSelect({
  value, onChange, options = [],
  placeholder = "Search…",
  allowAll = false, allLabel = "All", allValue = "All",
  size = "form", icon, allowFreeText = false, maxResults = 50,
  disabled = false, autoFocus = false, className = "", error = false,
}) {
  const [open, setOpen]   = useState(false);
  const [query, setQuery] = useState("");
  const [hi, setHi]       = useState(0);   // highlighted index in filtered list
  const wrapRef = useRef(null);
  const inputRef = useRef(null);

  // Resolve the *display* text for the current value.
  // When the dropdown is open we show the user's query instead.
  const selected = useMemo(
    () => options.find(o => String(o.value) === String(value)) || null,
    [options, value]
  );
  const displayValue = open
    ? query
    : (value === allValue && allowAll ? allLabel : (selected?.label ?? ""));

  // Filtered + ranked suggestions.
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let pool = options;
    if (q) {
      const scored = [];
      for (const o of options) {
        const lbl = (o.label || "").toLowerCase();
        const sub = (o.sub   || "").toLowerCase();
        const li = lbl.indexOf(q);
        const si = sub.indexOf(q);
        if (li === -1 && si === -1) continue;
        // Score: prefix-on-label = 0, prefix-on-sub = 1,
        // substring-on-label = 2, substring-on-sub = 3.
        // Lower is better.
        const score = li === 0 ? 0 : si === 0 ? 1 : li > 0 ? 2 : 3;
        scored.push({ o, score, lblLen: lbl.length });
      }
      scored.sort((a, b) =>
        a.score - b.score ||
        a.lblLen - b.lblLen ||
        (a.o.label || "").localeCompare(b.o.label || "")
      );
      pool = scored.map(s => s.o);
    }
    return pool.slice(0, maxResults);
  }, [options, query, maxResults]);

  // Reset highlight whenever the visible result set changes.
  useEffect(() => { setHi(0); }, [query, open]);

  // Click-outside to close.
  useEffect(() => {
    if (!open) return;
    const onDown = e => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const commit = (opt) => {
    onChange?.(opt.value, opt);
    setOpen(false);
    setQuery("");
    inputRef.current?.blur();
  };

  const onKey = e => {
    if (!open && (e.key === "ArrowDown" || e.key === "Enter")) {
      setOpen(true); return;
    }
    if (!open) return;
    const list = allowAll
      ? [{ value: allValue, label: allLabel, _all: true }, ...filtered]
      : filtered;
    if (e.key === "ArrowDown") { e.preventDefault(); setHi(i => Math.min(i + 1, list.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHi(i => Math.max(i - 1, 0)); }
    else if (e.key === "Enter") {
      e.preventDefault();
      if (list[hi]) commit(list[hi]);
      else if (allowFreeText && query.trim()) commit({ value: query.trim(), label: query.trim() });
    }
    else if (e.key === "Escape") { setOpen(false); setQuery(""); inputRef.current?.blur(); }
    else if (e.key === "Tab") { setOpen(false); }
  };

  const clear = () => { onChange?.(allowAll ? allValue : "", null); setQuery(""); inputRef.current?.focus(); };

  // The visible list when the panel is open. We prepend a synthetic
  // "All" row when allowAll is set so users always see it as the first
  // suggestion regardless of query.
  const listForRender = allowAll
    ? [{ value: allValue, label: allLabel, _all: true }, ...filtered]
    : filtered;

  return (
    <div ref={wrapRef} className={`ts-wrap ts-${size} ${error ? "ts-error" : ""} ${className}`} style={{ position: "relative" }}>
      {icon && <span className="ts-icon">{icon}</span>}
      <input
        ref={inputRef}
        type="text"
        className={`ts-input ${icon ? "ts-input-with-icon" : ""}`}
        value={displayValue}
        placeholder={placeholder}
        disabled={disabled}
        autoFocus={autoFocus}
        onChange={e => { setQuery(e.target.value); if (!open) setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKey}
        autoComplete="off"
        spellCheck="false"
      />
      {!disabled && (selected || (allowAll && value !== allValue && value !== "")) && !open && (
        <button type="button" className="ts-clear" aria-label="Clear" onClick={clear}>×</button>
      )}
      {open && (
        <div className="ts-panel" role="listbox">
          {listForRender.length === 0 ? (
            <div className="ts-empty">
              {allowFreeText && query.trim()
                ? <>Press Enter to use “<b>{query.trim()}</b>”</>
                : "No matches"}
            </div>
          ) : (
            listForRender.map((o, i) => (
              <div
                key={o._all ? "__all" : `${o.value}_${i}`}
                className={`ts-row ${i === hi ? "ts-row-hi" : ""} ${o._all ? "ts-row-all" : ""}`}
                role="option"
                aria-selected={i === hi}
                onMouseEnter={() => setHi(i)}
                onMouseDown={e => { e.preventDefault(); commit(o); }}
              >
                <div className="ts-row-label">{o.label}</div>
                {o.sub && <div className="ts-row-sub">{o.sub}</div>}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export function PageTip({ id, title, text, link, linkLabel, onLink }) {
  const [visible, setVisible] = useState(() => tipVisible(id));
  if (!visible) return null;
  return (
    <div className="page-tip">
      <Lightbulb size={16} className="page-tip-icon" />
      <div className="page-tip-body">
        {title && <span className="page-tip-title">{title} </span>}
        <span className="page-tip-text">{text}</span>
        {link && onLink && (
          <button className="page-tip-link" onClick={onLink}>
            {linkLabel || link} <ChevronRight size={11} />
          </button>
        )}
      </div>
      <button className="page-tip-link" style={{ marginLeft: "auto", whiteSpace: "nowrap" }} onClick={() => { writeJson(TIPS_OFF_KEY, true); setVisible(false); }} title="Hide the tips on every page (Help → Show page tips again brings them back)">Hide all tips</button>
      <button className="page-tip-close" onClick={() => { dismissTip(id); setVisible(false); }} aria-label="Dismiss tip">
        <X size={13} />
      </button>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// NOTES THREAD (reusable on Account/Opp detail)
// ═══════════════════════════════════════════════════════════════════
export function NotesThread({notes,onAdd,currentUser}) {
  const [text,setText] = useState("");
  const add = () => {
    if(!text.trim()) return;
    onAdd(text.trim());
    setText("");
  };
  return (
    <div>
      {notes.length===0 && <div style={{color:"var(--text3)",fontSize:13,padding:"12px 0"}}>No notes yet. Add the first note below.</div>}
      <div className="notes-thread">
        {[...notes].sort((a,b)=>b.date.localeCompare(a.date)).map(n=>{
          const u=lookupUser(n.author);
          return (
            <div key={n.id} className="note-item">
              <div className="note-av">{initialsOf(u)}</div>
              <div className="note-bubble">
                <div className="note-head">
                  <span className="note-author">{u?.name||"Unknown"}</span>
                  <span className="note-date">{n.date}</span>
                </div>
                <div className="note-text">{n.text}</div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="note-compose">
        <div className="note-av" style={{marginTop:4}}>{initialsOf(lookupUser(currentUser))}</div>
        <div className="note-input-wrap">
          <textarea className="note-input" rows={2} placeholder="Add a note, update, or internal comment…"
            value={text} onChange={e=>setText(e.target.value)}
            onKeyDown={e=>{ if(e.key==="Enter"&&e.ctrlKey) add(); }}/>
          <div style={{display:"flex",justifyContent:"flex-end",marginTop:6}}>
            <button className="btn btn-primary btn-sm" onClick={add}><Send size={12}/>Add Note</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// FILES LIST (reusable on Account/Opp/Activity detail)
// ═══════════════════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════════════════
// INLINE CONTACT FORM (Quick Add Contact)
// ───────────────────────────────────────────────────────────────────
// Used inside Lead / Pipeline detail panels for "add a contact without
// leaving the parent record". Per company policy every contact MUST be
// associated with an office address from the linked account's address
// book — same requirement enforced by validateContact() in the full
// Contact form. Without this, contacts created via Quick Add would be
// orphan-of-address rows that downstream PDF / quote generation can't
// resolve a billing-from-address for.
//
// Behaviour:
//   - accounts prop → look up the linked account's addresses array
//   - Pre-fills addressId with the primary address (or single address
//     if there's only one) so the rep doesn't have to pick in the 90%
//     case where the account has one office
//   - Multiple addresses → dropdown picker
//   - Zero addresses → amber warning + disabled save with a clear
//     explanation that the account needs at least one address first
//   - Save is disabled until both name AND addressId are set
// ═══════════════════════════════════════════════════════════════════
export function InlineContactForm({ accountId, accounts = [], onSave, onCancel }) {
  // Look up the account's address book. When accounts isn't passed
  // (older callsites), `addrs` stays empty and we surface a softer
  // warning rather than blocking — the caller should pass accounts.
  const account = accounts.find(a => a.id === accountId);
  const addrs = account?.addresses || [];

  // Default the address to the primary one (or the only one). This is
  // what users almost always want — picking from a dropdown is noise
  // for the 90% case of one-office accounts.
  const defaultAddrId = addrs.length === 1
    ? addrs[0].id
    : (addrs.find(a => a.isPrimary)?.id || "");

  const [form, setForm] = useState({
    name: "", email: "", phone: "", designation: "", department: "",
    addressId: defaultAddrId,
  });
  const set = (k, v) => setForm(p => ({ ...p, [k]: v }));

  // Re-default addressId when the account / its addresses change
  // (e.g. user adds an address on the account in another tab).
  useEffect(() => {
    if (!form.addressId && defaultAddrId) {
      set("addressId", defaultAddrId);
    }
  }, [defaultAddrId]);

  // Only thing strictly required is a name. An office address is required ONLY
  // when the account actually has an address book to pick from — leads (no
  // account) and accounts with no addresses yet can still capture a contact;
  // the address gets linked later (there's an auto-heal that backfills it).
  const lblSt = { fontSize: 11, color: "var(--text3)", fontWeight: 600, marginBottom: 3, display: "block" };
  const colFull = { gridColumn: "1/-1", display: "flex", flexDirection: "column" };
  const colHalf = { display: "flex", flexDirection: "column" };
  const fieldsNeedAddress = addrs.length > 0;
  const canSave = !!form.name.trim() && (!fieldsNeedAddress || !!form.addressId);

  return (
    <div style={{ background: "var(--s1)", border: "1px solid var(--border)", borderRadius: 10, padding: 14, marginTop: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <span style={{ fontWeight: 600, fontSize: 13 }}>Quick Add Contact</span>
        <button onClick={onCancel} aria-label="Close" style={{ background: "none", border: "none", cursor: "pointer", color: "var(--text3)", fontSize: 15, lineHeight: 1 }}>&#x2715;</button>
      </div>

      {/* Soft note when an account exists but has no addresses yet — no longer
          blocks the save; just tells the user the contact won't be address-linked. */}
      {accountId && addrs.length === 0 && (
        <div style={{ background: "#FEF3C7", border: "1px solid #FCD34D", padding: "8px 12px", borderRadius: 6, fontSize: 11.5, color: "#92400E", marginBottom: 12, display: "flex", gap: 8, alignItems: "flex-start" }}>
          <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 1 }} />
          <span><strong>{account?.name || "This account"}</strong> has no office address on file yet. The contact will be saved now and you can link an address later from the account record.</span>
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <div style={colFull}>
          <label style={lblSt}>Full Name *</label>
          <input placeholder="e.g. Surinder Singh Sandhu" value={form.name} onChange={e => set("name", e.target.value)} className="f-input" autoFocus />
        </div>
        <div style={colHalf}>
          <label style={lblSt}>Email</label>
          <input placeholder="name@company.com" value={form.email} onChange={e => set("email", e.target.value)} className="f-input" />
        </div>
        <div style={colHalf}>
          <label style={lblSt}>Phone</label>
          <input placeholder="Mobile / WhatsApp" value={form.phone} onChange={e => set("phone", e.target.value)} className="f-input" />
        </div>
        <div style={colHalf}>
          <label style={lblSt}>Designation</label>
          <input placeholder="e.g. Director" value={form.designation} onChange={e => set("designation", e.target.value)} className="f-input" />
        </div>
        <div style={colHalf}>
          <label style={lblSt}>Department</label>
          <input placeholder="e.g. Operations" value={form.department} onChange={e => set("department", e.target.value)} className="f-input" />
        </div>
        {fieldsNeedAddress && (
          <div style={colFull}>
            <label style={lblSt}>Office Address *</label>
            <select className="f-input" value={form.addressId} onChange={e => set("addressId", e.target.value)}>
              <option value="">Select office address…</option>
              {addrs.map(a => (
                <option key={a.id} value={a.id}>
                  {a.label}{a.city ? ` — ${a.city}` : ""}{a.isPrimary ? " (Primary)" : ""}{a.isBilling ? " [Billing]" : ""}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
        <button onClick={onCancel} className="btn btn-sec btn-sm" style={{ fontSize: 12, padding: "5px 14px" }}>Cancel</button>
        <button
          onClick={() => { if (!canSave) return; onSave({ ...form, accountId }); }}
          className="btn btn-primary btn-sm"
          style={{ fontSize: 12, padding: "5px 14px", opacity: canSave ? 1 : 0.5, cursor: canSave ? "pointer" : "not-allowed" }}
          disabled={!canSave}
          title={!form.name.trim() ? "Enter a name" : (fieldsNeedAddress && !form.addressId ? "Pick an office address" : "Add contact")}
        >Add Contact</button>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// RECORD JOURNEY — reusable filterable activity timeline
// ═══════════════════════════════════════════════════════════════════
// Renders a unified "complete history" timeline (created / assigned / stage
// changes / calls / activities / follow-ups / converted) with filter chips
// and expandable cards. Caller passes a normalised `events` array; this only
// renders. Originally inline in Leads; extracted so Pipeline/Opportunity (and
// anything else) can show the same structure.
//
// Each event: { kind, date, title, subtitle?, desc?, meta?, by?, status? }
//   kind ∈ created|assigned|stage|call|activity|followup|converted|system
const JOURNEY_COLORS = {
  created:   { bg:"#E8F5F1", color:"#1B6B5A", border:"#A7F3D0" },
  assigned:  { bg:"#EFF6FF", color:"#2563EB", border:"#BFDBFE" },
  stage:     { bg:"#F5F3FF", color:"#7C3AED", border:"#DDD6FE" },
  call:      { bg:"#FFF7ED", color:"#D97706", border:"#FDE68A" },
  activity:  { bg:"#F0FDF4", color:"#16A34A", border:"#BBF7D0" },
  followup:  { bg:"#FEF3C7", color:"#B45309", border:"#FDE68A" },
  converted: { bg:"#DCFCE7", color:"#15803D", border:"#86EFAC" },
  system:    { bg:"#F8FAFC", color:"#64748B", border:"#E2E8F0" },
};
const JOURNEY_ICON = {
  created:   <Star size={13}/>,        assigned:  <Users size={13}/>,
  stage:     <TrendingUp size={13}/>,  call:      <Phone size={13}/>,
  activity:  <MessageSquare size={13}/>, followup: <Calendar size={13}/>,
  converted: <ArrowRightCircle size={13}/>, system: <Clock size={13}/>,
};
const JOURNEY_LABEL = {
  created:"Created", assigned:"Assigned", stage:"Stage Change", call:"Call",
  activity:"Activity", followup:"Follow-up", converted:"Converted", system:"System",
};

export function RecordJourney({ events = [], totalCount, orgUsers = [], onLogCall, onLogActivity, onSetFollowup, title = "Record Journey" }) {
  const [filter, setFilter] = useState("all");
  const [expanded, setExpanded] = useState(null);
  const nameOf = (id) => (orgUsers || []).find(u => u.id === id)?.name || id || "";

  const FILTER_OPTS = [
    { id:"all",      label:"All Events" },
    { id:"call",     label:"📞 Calls" },
    { id:"activity", label:"✅ Activities" },
    { id:"stage",    label:"📊 Stage Changes" },
    { id:"system",   label:"⚙️ System" },
  ];
  const filtered = filter === "all"
    ? events
    : filter === "system"
      ? events.filter(e => ["created","assigned","converted"].includes(e.kind))
      : events.filter(e => e.kind === filter || (filter === "activity" && e.kind === "followup"));

  return (
    <>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:12,flexWrap:"wrap",gap:8}}>
        <div>
          <div style={{fontSize:14,fontWeight:700,color:"var(--text1)"}}>{title}</div>
          <div style={{fontSize:11,color:"var(--text3)",marginTop:1}}>{totalCount ?? events.length} events · complete history</div>
        </div>
        <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
          {onLogCall && <button className="btn btn-sm btn-sec" style={{fontSize:11}} onClick={onLogCall}><Phone size={12}/>Log Call</button>}
          {onLogActivity && <button className="btn btn-sm btn-sec" style={{fontSize:11}} onClick={onLogActivity}><Plus size={12}/>Log Activity</button>}
          {onSetFollowup && <button className="btn btn-sm btn-sec" style={{fontSize:11}} onClick={onSetFollowup}><Calendar size={12}/>Set Follow-up</button>}
        </div>
      </div>

      <div style={{display:"flex",gap:6,marginBottom:14,flexWrap:"wrap"}}>
        {FILTER_OPTS.map(f => (
          <button key={f.id} onClick={() => setFilter(f.id)}
            style={{fontSize:11,padding:"4px 10px",borderRadius:20,border:"1px solid",fontWeight:600,cursor:"pointer",
              background: filter===f.id ? "var(--brand)" : "transparent",
              color: filter===f.id ? "white" : "var(--text3)",
              borderColor: filter===f.id ? "var(--brand)" : "var(--border)"}}>
            {f.label}
          </button>
        ))}
      </div>

      {filtered.length === 0
        ? <div style={{textAlign:"center",padding:"32px 20px",color:"var(--text3)",fontSize:12}}>No events match this filter.</div>
        : (
        <div style={{position:"relative"}}>
          <div style={{position:"absolute",left:19,top:8,bottom:8,width:2,background:"var(--border)",borderRadius:1}}/>
          <div style={{display:"flex",flexDirection:"column",gap:0}}>
            {filtered.map((ev, i) => {
              const c = JOURNEY_COLORS[ev.kind] || JOURNEY_COLORS.system;
              const byUser = ev.by ? nameOf(ev.by) : null;
              const isExpanded = expanded === i;
              const isLast = i === filtered.length - 1;
              return (
                <div key={i} style={{display:"flex",gap:12,paddingBottom: isLast ? 0 : 16,cursor: ev.desc ? "pointer" : "default"}}
                  onClick={() => ev.desc && setExpanded(isExpanded ? null : i)}>
                  <div style={{flexShrink:0,display:"flex",flexDirection:"column",alignItems:"center",zIndex:1}}>
                    <div style={{width:38,height:38,borderRadius:10,background:c.bg,border:`1.5px solid ${c.border}`,display:"flex",alignItems:"center",justifyContent:"center",color:c.color,flexShrink:0}}>
                      {JOURNEY_ICON[ev.kind] || <Clock size={13}/>}
                    </div>
                  </div>
                  <div style={{flex:1,minWidth:0,background:"white",borderRadius:10,border:"1px solid var(--border)",padding:"10px 14px",boxShadow:"0 1px 3px rgba(0,0,0,0.04)"}}>
                    <div style={{display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:8}}>
                      <div style={{flex:1,minWidth:0}}>
                        <div style={{display:"flex",alignItems:"center",gap:6,flexWrap:"wrap"}}>
                          <span style={{fontSize:11,fontWeight:700,padding:"1px 7px",borderRadius:10,background:c.bg,color:c.color,border:`1px solid ${c.border}`,whiteSpace:"nowrap"}}>
                            {JOURNEY_LABEL[ev.kind] || "Event"}
                          </span>
                          {ev.status && (
                            <span style={{fontSize:10,padding:"1px 6px",borderRadius:8,background: ev.status==="Completed"?"#DCFCE7":ev.status==="Planned"?"#FEF9C3":"var(--s2)",color: ev.status==="Completed"?"#15803D":ev.status==="Planned"?"#92400E":"var(--text3)",fontWeight:600}}>
                              {ev.status}
                            </span>
                          )}
                        </div>
                        <div style={{fontSize:12.5,fontWeight:600,color:"var(--text1)",marginTop:4}}>{ev.title}</div>
                        {ev.subtitle && <div style={{fontSize:11,color:"var(--text3)",marginTop:1}}>{ev.subtitle}</div>}
                      </div>
                      <div style={{flexShrink:0,textAlign:"right"}}>
                        <div style={{fontSize:11,color:"var(--text3)",whiteSpace:"nowrap"}}>{ev.date}</div>
                        {byUser && <div style={{fontSize:10,color:"var(--text3)",marginTop:1}}>by {byUser}</div>}
                      </div>
                    </div>
                    {isExpanded && (ev.desc || ev.meta) && (
                      <div style={{marginTop:10,paddingTop:10,borderTop:"1px solid var(--border)"}}>
                        {ev.desc && <div style={{fontSize:12,color:"var(--text2)",lineHeight:1.6,whiteSpace:"pre-wrap"}}>{ev.desc}</div>}
                        {ev.meta && <div style={{fontSize:11,color:"var(--text3)",marginTop:6,padding:"6px 10px",background:"var(--s2)",borderRadius:6}}>{ev.meta}</div>}
                      </div>
                    )}
                    {!isExpanded && ev.desc && (
                      <div style={{fontSize:11,color:"var(--text3)",marginTop:4,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",maxWidth:"100%"}}>
                        {ev.desc.length > 90 ? ev.desc.slice(0,90)+"…" : ev.desc}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}

export function FilesList({files,onAdd,currentUser}) {
  const [form,setForm] = useState({name:"",type:"PDF",size:""});
  const [adding,setAdding] = useState(false);
  const add = () => {
    if(!form.name.trim()) { notify.error("Enter a file name before adding."); return; }
    onAdd({...form,id:`fi${uid()}`,uploadedBy:currentUser,date:today,linkedTo:[]});
    setForm({name:"",type:"PDF",size:""}); setAdding(false);
  };
  const TYPE_COL = {PDF:"#DC2626",Excel:"#16A34A",Word:"#2563EB",PPT:"#EA580C",Image:"#7C3AED",CSV:"#0D9488",Zip:"#D97706",Other:"#64748B"};
  return (
    <div>
      {files.length===0&&!adding && <div style={{color:"var(--text3)",fontSize:13,padding:"8px 0"}}>No files attached. Upload the first document below.</div>}
      <div className="files-list">
        {files.map(f=>(
          <div key={f.id} className="file-item">
            <div className="file-icon" style={{background:TYPE_COL[f.type]+"18",color:TYPE_COL[f.type]||"var(--brand)"}}><FileText size={16}/></div>
            <div style={{flex:1,minWidth:0}}>
              <div className="file-name">{f.name}</div>
              <div className="file-meta">
                <span>{f.type}</span><span>{f.size}</span>
                <span>{userName(f.uploadedBy)}</span><span>{fmt.date(f.date)}</span>
              </div>
            </div>
          </div>
        ))}
      </div>
      {adding ? (
        <div style={{marginTop:14,background:"var(--s2)",borderRadius:8,padding:14,border:"1px solid var(--border)"}}>
          <div className="form-row three" style={{marginBottom:10}}>
            <div className="form-group" style={{gridColumn:"span 2"}}>
              <label>File Name *</label>
              <input value={form.name} onChange={e=>setForm(f=>({...f,name:e.target.value}))} placeholder="e.g. Proposal_Colossal_v3.pdf"/>
            </div>
            <div className="form-group">
              <label>Type</label>
              <select value={form.type} onChange={e=>setForm(f=>({...f,type:e.target.value}))}>
                {FILE_TYPES.map(t=><option key={t}>{t}</option>)}
              </select>
            </div>
          </div>
          <div className="form-row" style={{marginBottom:0}}>
            <div className="form-group">
              <label>Size</label>
              <input value={form.size} onChange={e=>setForm(f=>({...f,size:e.target.value}))} placeholder="e.g. 2.4 MB"/>
            </div>
          </div>
          <div style={{display:"flex",gap:8,marginTop:12,justifyContent:"flex-end"}}>
            <button className="btn btn-sec btn-sm" onClick={()=>setAdding(false)}>Cancel</button>
            <button className="btn btn-primary btn-sm" onClick={add}><Check size={12}/>Attach File</button>
          </div>
        </div>
      ) : (
        <button className="btn btn-sec btn-sm" style={{marginTop:14}} onClick={()=>setAdding(true)}><Paperclip size={13}/>Attach File</button>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// SEND EMAIL MODAL — composes & sends a transactional email via the
// `send-email` edge function, then hands a CommLog entry back to the
// caller via `onSent` so they can append it to their commLogs state.
//
// Pickers: To (any contact), Template (5 built-in), Subject + Body
// editable after template fill. Variable interpolation runs every time
// the context (recipient / template / entity) changes so the preview
// always matches what'll be sent.
//
// Context the modal can interpolate against (optional, all defaulting
// to safe empty values):
//   contact, account, quote, opp, lead, contract, invoice
// Plus auto-derived: org, owner, lastSubject, daysToRenewal etc.
// ═══════════════════════════════════════════════════════════════════
import { EMAIL_TEMPLATES, TEMPLATES_BY_ID } from "../data/emailTemplates";
import { interpolate, withFirstName, sendEmail } from "../utils/email";
import { loadProductResources } from "../lib/db";

export function SendEmailModal({
  onClose, onSent,
  accounts = [], contacts = [],
  prefill = {},
  currentUser, orgUsers = [],
}) {
  // Resolve sender (the rep) for {{owner.*}} interpolation. Falls back to a
  // friendly default so previews don't break when orgUsers isn't passed.
  const me = orgUsers.find(u => u.id === currentUser) || { name: "You", email: "" };
  const meWithFirst = withFirstName(me);

  // Org name for the brand strip + signature footer in every template.
  const ORG_NAME = "Hans Infomatic";

  const [templateId, setTemplateId] = useState(prefill.templateId || "");
  const [toEmail, setToEmail] = useState(prefill.toEmail || "");
  const [ccEmail, setCcEmail] = useState(prefill.ccEmail || "");
  const [contactId, setContactId] = useState(prefill.contactId || "");
  const [accountId, setAccountId] = useState(prefill.accountId || "");
  const [subject, setSubject] = useState("");
  const [bodyHtml, setBodyHtml] = useState("");
  const [showHtmlSource, setShowHtmlSource] = useState(false);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  // Resource Library — load org-wide once when the modal opens. Filter
  // pre-narrows by the picked product (account.products / opp.products
  // / lead.product) so the panel surfaces what's relevant by default;
  // user can flip the filter to "All" to browse everything.
  const [resources, setResources] = useState([]);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryFilter, setLibraryFilter] = useState("relevant"); // 'relevant' | 'all'
  const [pickedResourceIds, setPickedResourceIds] = useState([]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const list = await loadProductResources();
      if (!cancelled) setResources(list);
    })();
    return () => { cancelled = true; };
  }, []);

  // Derive the recipient contact (if picked) so {{contact.*}} resolves.
  const contact = useMemo(() => {
    if (!contactId) return null;
    return contacts.find(c => c.id === contactId) || null;
  }, [contactId, contacts]);

  const account = useMemo(() => {
    const id = accountId || contact?.accountId || "";
    if (!id) return null;
    return accounts.find(a => a.id === id) || null;
  }, [accountId, contact, accounts]);

  // Build the interpolation context the templates reference. Any prefill
  // entity (quote, contract, invoice, lead, opp) flows through verbatim
  // so callers can pass record-shaped objects.
  const ctx = useMemo(() => ({
    org: { name: ORG_NAME },
    owner: meWithFirst,
    contact: withFirstName(contact || prefill.contact || { name: "" }),
    account: account || prefill.account || { name: "" },
    quote: prefill.quote || {},
    opp: prefill.opp || {},
    lead: prefill.lead || {},
    contract: prefill.contract || {},
    invoice: prefill.invoice || {},
    lastSubject: prefill.lastSubject || "our last conversation",
    daysToRenewal: prefill.daysToRenewal || "",
  }), [contact, account, prefill, meWithFirst]);

  // When the picked template changes, refill subject + body from it.
  // Subsequent edits in the textareas are preserved (we don't re-fill on
  // every ctx change once the user starts typing).
  const lastFilledTemplateRef = useRef("");
  useEffect(() => {
    // The empty-templateId branch must only fire when the user
    // actually clears a previously-picked template. Without the
    // lastFilledTemplateRef guard, this effect re-runs every time
    // `ctx` changes identity (e.g. `meWithFirst` is a new object on
    // each render) and silently wipes any body content the user has
    // since composed — including resource-link blocks inserted from
    // the Library panel.
    if (!templateId) {
      if (lastFilledTemplateRef.current) {
        setSubject("");
        setBodyHtml("");
        lastFilledTemplateRef.current = "";
      }
      return;
    }
    if (templateId === lastFilledTemplateRef.current) return;
    const t = TEMPLATES_BY_ID[templateId];
    if (!t) return;
    setSubject(interpolate(t.subject, ctx));
    setBodyHtml(interpolate(t.body, ctx));
    lastFilledTemplateRef.current = templateId;
  }, [templateId, ctx]);

  // Auto-fill the To field from the picked contact (only if currently empty
  // or matches the previous contact's email, so a manual override sticks).
  const lastContactEmailRef = useRef("");
  useEffect(() => {
    const email = contact?.email || "";
    if (!email) return;
    if (toEmail === "" || toEmail === lastContactEmailRef.current) {
      setToEmail(email);
    }
    lastContactEmailRef.current = email;
  }, [contact, toEmail]);

  const canSend = !!toEmail.trim() && !!subject.trim() && !!bodyHtml.trim() && !sending;

  const send = async () => {
    setErrorMsg("");
    setSending(true);
    const res = await sendEmail({
      to: toEmail.trim(),
      cc: ccEmail.trim() || undefined,
      subject: subject.trim(),
      html: bodyHtml,
    });
    setSending(false);
    if (!res.ok) {
      setErrorMsg(res.error || "Send failed");
      return;
    }
    // Hand a CommLog-shaped entry back to the caller so they can append +
    // persist. The caller controls the JSONB write to keep us out of
    // double-write races.
    onSent?.({
      id: `cm_${Date.now()}_${Math.random().toString(36).slice(2,8)}`,
      type: "Email Sent",
      subject: subject.trim(),
      body: bodyHtml,
      from: res.from || me.email,
      to: toEmail.trim(),
      cc: ccEmail.trim() || "",
      accountId: account?.id || accountId || "",
      contactId: contact?.id || contactId || "",
      oppId: prefill.opp?.id || "",
      date: new Date().toISOString().slice(0,16).replace("T"," "),
      status: "Sent",
      owner: currentUser,
      messageId: res.messageId,
      templateId: templateId || "",
    });
    onClose?.();
  };

  // Filter contacts to those scoped to the picked account if any.
  const contactOptions = (accountId
    ? contacts.filter(c => c.accountId === accountId)
    : contacts
  ).map(c => ({ value: c.id, label: c.name, sub: c.email || c.designation || "" }));

  const accountOptions = accounts.map(a => ({
    value: a.id, label: a.name, sub: a.country || a.type || "",
  }));

  const templateOptions = EMAIL_TEMPLATES.map(t => ({
    value: t.id, label: t.name, sub: t.description,
  }));

  return (
    <Modal
      title="Send Email"
      size="xl" draggable resizable
      onClose={onClose}
      footer={<>
        <button className="btn btn-sec" onClick={onClose} disabled={sending}>Cancel</button>
        <button className="btn btn-primary" onClick={send} disabled={!canSend}>
          {sending ? "Sending…" : <><Send size={14}/>Send Email</>}
        </button>
      </>}
    >
      {errorMsg && (
        <div style={{background:"#FEF2F2",border:"1px solid #FECACA",color:"#991B1B",padding:"10px 12px",borderRadius:8,fontSize:12.5,marginBottom:12,display:"flex",alignItems:"center",gap:8}}>
          <AlertTriangle size={14}/> {errorMsg}
        </div>
      )}

      <div className="form-row">
        <div className="form-group"><label>Account</label>
          <TypeaheadSelect
            value={accountId}
            onChange={(id) => { setAccountId(id); setContactId(""); }}
            options={accountOptions}
            placeholder="Search accounts (optional)…"
          />
        </div>
        <div className="form-group"><label>Contact</label>
          <TypeaheadSelect
            value={contactId}
            onChange={(id) => setContactId(id)}
            options={contactOptions}
            placeholder={accountId ? "Search contacts in account…" : "Search any contact…"}
          />
        </div>
      </div>

      <div className="form-row">
        <div className="form-group"><label>To *</label>
          <input value={toEmail} onChange={e => setToEmail(e.target.value)} placeholder="recipient@example.com" type="email"/>
        </div>
        <div className="form-group">
          <label style={{display:"flex",alignItems:"center",gap:6}}>
            CC
            <span style={{fontSize:10,fontWeight:500,color:"var(--text3)",background:"var(--s2)",padding:"1px 6px",borderRadius:4}}>account owner auto-added</span>
          </label>
          <input value={ccEmail} onChange={e => setCcEmail(e.target.value)} placeholder="cc@example.com, another@example.com" type="text"/>
        </div>
      </div>
      <div className="form-row">
        <div className="form-group" style={{flex:"1 1 100%"}}><label>Template</label>
          <TypeaheadSelect
            value={templateId}
            onChange={(id) => setTemplateId(id || "")}
            options={templateOptions}
            placeholder="Pick a template (optional)…"
          />
        </div>
      </div>

      <div className="form-group"><label>Subject *</label>
        <input value={subject} onChange={e => setSubject(e.target.value)} placeholder="Email subject"/>
      </div>

      <div className="form-group">
        <label style={{display:"flex",alignItems:"center",justifyContent:"space-between"}}>
          <span>Message *</span>
          <button type="button" className="btn btn-sec btn-xs" onClick={() => setShowHtmlSource(s => !s)}>
            {showHtmlSource ? "Hide HTML" : "Edit HTML"}
          </button>
        </label>
        {showHtmlSource ? (
          <textarea
            rows={14}
            value={bodyHtml}
            onChange={e => setBodyHtml(e.target.value)}
            placeholder="<html>…</html>"
            style={{width:"100%",fontFamily:"'Courier New',monospace",fontSize:12,resize:"vertical"}}
          />
        ) : (
          <div
            style={{border:"1.5px solid var(--border)",borderRadius:8,padding:0,background:"#FAFBFC",height:360,overflow:"auto"}}
          >
            <iframe
              title="Email preview"
              srcDoc={bodyHtml}
              style={{width:"100%",height:"100%",border:"none",background:"#fff"}}
              sandbox=""
            />
          </div>
        )}
      </div>

      {/* Resource Library attach panel — collapsed by default. When
          opened, lists library items filtered by relevance to the
          picked account/opp/lead's product set. Picking items appends
          a styled link block to the email body. We don't try to send
          actual binary attachments via SMTP — see PR description. */}
      <ResourceAttachPanel
        open={libraryOpen}
        onToggle={() => setLibraryOpen(o => !o)}
        resources={resources}
        relevantProductIds={(() => {
          const ids = new Set();
          if (account?.products?.length) account.products.forEach(p => ids.add(p));
          if (prefill.opp?.products?.length) prefill.opp.products.forEach(p => ids.add(p));
          if (prefill.lead?.product) ids.add(prefill.lead.product);
          if (prefill.opp?.product) ids.add(prefill.opp.product);
          return ids;
        })()}
        filter={libraryFilter}
        onFilterChange={setLibraryFilter}
        picked={pickedResourceIds}
        onPickedChange={(nextIds, pickedResources) => {
          setPickedResourceIds(nextIds);
          // Replace the link block in the body so re-toggling stays in
          // sync with the picked set. We bracket the block with HTML
          // comment markers we can find on subsequent edits.
          // The panel passes the resolved resource objects directly so
          // we don't depend on the parent's closure (.filter against
          // resources was returning stale refs in some flows).
          const START = "<!-- resource-links:start -->";
          const END   = "<!-- resource-links:end -->";
          const block = pickedResources.length === 0 ? "" :
            `${START}\n<div style="margin-top:18px;padding:12px 14px;background:#F8FAFB;border:1px solid #E2E9EF;border-radius:8px;">` +
            `<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:#475569;margin-bottom:8px;">Resources</div>` +
            pickedResources.map(r => `<div style="margin:4px 0;"><a href="${r.url}" style="color:#1B6B5A;text-decoration:none;font-weight:600;">${r.name}</a> <span style="color:#94A3B8;font-size:11px;">(${r.kind}${r.version ? ` · v${r.version}` : ""})</span></div>`).join("") +
            `</div>\n${END}`;
          setBodyHtml(prev => {
            // Remove any existing block then append the new one (or nothing).
            const re = new RegExp(`${START}[\\s\\S]*?${END}`, "g");
            const stripped = prev.replace(re, "").replace(/\n+$/,"");
            if (!block) return stripped;
            return stripped ? `${stripped}\n${block}` : block;
          });
        }}
      />

      <div style={{fontSize:11,color:"var(--text3)",marginTop:6}}>
        Replies will go to <strong>{me.email || "your email on file"}</strong>. Sent via the configured outbound mail provider — see Help → Email Setup if delivery fails.
      </div>
    </Modal>
  );
}

// ── ResourceAttachPanel — collapsible library picker for SendEmailModal ─

function ResourceAttachPanel({ open, onToggle, resources, relevantProductIds, filter, onFilterChange, picked, onPickedChange }) {
  const visible = useMemo(() => {
    if (filter === "all" || relevantProductIds.size === 0) return resources;
    return resources.filter(r => relevantProductIds.has(r.productId));
  }, [resources, filter, relevantProductIds]);

  const toggle = (id) => {
    const next = picked.includes(id) ? picked.filter(x => x !== id) : [...picked, id];
    // Resolve picked resource objects from the panel's own (always-current)
    // `resources` prop and hand them back so the parent doesn't have to
    // re-filter against a potentially-stale closure copy.
    const nextResources = next.map(rid => resources.find(r => r.id === rid)).filter(Boolean);
    onPickedChange(next, nextResources);
  };

  return (
    <div style={{marginTop:10,border:"1px solid var(--border)",borderRadius:8,background:"var(--s2)"}}>
      <button
        type="button"
        onClick={onToggle}
        style={{
          width:"100%",display:"flex",alignItems:"center",gap:8,
          padding:"8px 12px",border:"none",background:"transparent",
          fontSize:12,fontWeight:600,color:"var(--text2)",cursor:"pointer",
        }}>
        <Paperclip size={13}/>
        <span>Attach from Library</span>
        {picked.length > 0 && (
          <span style={{fontSize:10,fontWeight:700,padding:"2px 8px",borderRadius:10,background:"var(--brand)",color:"white"}}>{picked.length} picked</span>
        )}
        <span style={{marginLeft:"auto",fontSize:11,color:"var(--text3)"}}>{open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <div style={{padding:"4px 12px 12px"}}>
          <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:8,fontSize:11}}>
            <button
              type="button"
              onClick={() => onFilterChange("relevant")}
              style={{padding:"3px 10px",borderRadius:14,border:"1px solid var(--border)",background: filter === "relevant" ? "var(--brand)" : "white",color: filter === "relevant" ? "white" : "var(--text2)",fontWeight:600,cursor:"pointer",fontSize:11}}>
              Relevant to this email
            </button>
            <button
              type="button"
              onClick={() => onFilterChange("all")}
              style={{padding:"3px 10px",borderRadius:14,border:"1px solid var(--border)",background: filter === "all" ? "var(--brand)" : "white",color: filter === "all" ? "white" : "var(--text2)",fontWeight:600,cursor:"pointer",fontSize:11}}>
              All resources
            </button>
            <span style={{marginLeft:"auto",color:"var(--text3)"}}>{visible.length} item{visible.length === 1 ? "" : "s"}</span>
          </div>
          {visible.length === 0 ? (
            <div style={{fontSize:11.5,color:"var(--text3)",padding:"8px 0",fontStyle:"italic"}}>
              {resources.length === 0
                ? "No resources in the library yet. Add presentations / brochures / pricing decks under Communications → Resource Library."
                : "No resources match the picked product. Switch to 'All resources' to browse everything."}
            </div>
          ) : (
            <div style={{maxHeight:200,overflowY:"auto",display:"grid",gap:4}}>
              {visible.map(r => {
                const isPicked = picked.includes(r.id);
                return (
                  <label key={r.id} style={{
                    display:"flex",alignItems:"center",gap:8,padding:"6px 8px",
                    background: isPicked ? "var(--brand-bg)" : "white",
                    border: `1px solid ${isPicked ? "var(--brand)" : "var(--border)"}`,
                    borderRadius:6,cursor:"pointer",fontSize:12,
                  }}>
                    <input type="checkbox" checked={isPicked} onChange={() => toggle(r.id)}/>
                    <span style={{flex:1,minWidth:0,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                      <strong>{r.name}</strong>
                      <span style={{color:"var(--text3)",marginLeft:6}}>· {r.kind}{r.version ? ` · v${r.version}` : ""}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          )}
          <div style={{fontSize:10.5,color:"var(--text3)",marginTop:8,lineHeight:1.5}}>
            Picked items are inserted as a "Resources" block at the bottom of the email body. Recipients click each link to open the file in your team's hosting (Drive / Dropbox / SharePoint) — make sure they have permission first.
          </div>
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// LOG CALL MODAL (shared across Pipeline, Accounts, Leads)
// ═══════════════════════════════════════════════════════════════════
const nowTime = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`;
};

export function LogCallModal({ onClose, onSave, accounts, contacts, opps, orgUsers, masters, prefill = {}, leads = [] }) {
  const team = orgUsers?.length ? orgUsers.filter(u => u.status !== "Inactive") : TEAM;
  const callTypes = withDemoCallType(masters?.callTypes?.length ? masters.callTypes : CALL_TYPES);
  const callSubjects = masters?.callSubjects?.length ? masters.callSubjects : CALL_OBJECTIVES;
  const [form, setForm] = useState({
    callType: "Telephone Call", objective: "General Followup", callDate: today, callTime: nowTime(),
    duration: 15, accountId: "", leadId: "", oppId: "", contactIds: [], participantIds: [],
    notes: "", outcome: "Completed", nextCallDate: "", nextStepDesc: "", createFollowup: false,
    followupTitle: "", followupAssign: "", followupDue: "",
    // leadContactIds: optional hint passed by caller when opening from a Lead row.
    // When present we use it to scope the Contacts multi-select strictly to the
    // contacts already attached to that lead (since Contacts don't carry a
    // leadId column, the lead is the source of truth for its contact list).
    leadContactIds: undefined,
    ...prefill,
  });
  const [errors, setErrors] = useState({});

  const set = (k, v) => { setForm(f => ({ ...f, [k]: v })); setErrors(e => ({ ...e, [k]: undefined })); };

  // Scope contacts to the record the call is being logged against.
  // Priority: lead-attached contacts > opp-linked contacts > account contacts.
  // We deliberately do NOT fall through to "show every contact in the system"
  // — that's noise and was confusing users (#bugfix).
  const filteredContacts = useMemo(() => {
    // Same rule as Quick Log (utils/relatedContacts): the picked account,
    // lead and deal together decide the list. The lead is the full record
    // when the caller passed `leads`, else a stub from the prefill ids.
    const lead = form.leadId
      ? ((leads || []).find(l => l.id === form.leadId) || { id: form.leadId, contactIds: form.leadContactIds || [] })
      : null;
    const scope = relatedContacts(contacts || [], {
      account: (accounts || []).find(a => a.id === form.accountId) || null,
      lead,
      opp: (opps || []).find(o => o.id === form.oppId) || null,
    });
    // No record picked — show nothing rather than the whole address book.
    return scope.scoped ? scope.contacts : [];
  }, [contacts, accounts, opps, leads, form.leadId, form.leadContactIds, form.oppId, form.accountId]);

  const filteredOpps = useMemo(() =>
    form.accountId ? (opps || []).filter(o => o.accountId === form.accountId) : (opps || []),
  [opps, form.accountId]);

  const acctName = (accounts || []).find(a => a.id === form.accountId)?.name || "";

  const validate = () => {
    const errs = {};
    if (!form.callDate) errs.callDate = "Call date is required";
    if (!form.notes?.trim()) errs.notes = "Discussion notes are required";
    else if (form.notes.trim().length < 10) errs.notes = "Notes must be at least 10 characters";
    return errs;
  };

  const submit = () => {
    const errs = validate();
    if (hasErrors(errs)) { setErrors(errs); return; }
    // onSave may return a message (e.g. the 2-calls-per-slot limit):
    // show it on the time field and keep the form open.
    const problem = onSave(form);
    if (typeof problem === "string" && problem) { setErrors({ callTime: problem }); return; }
    onClose();
  };

  return (
    <Modal title="Log Call" onClose={onClose} size="xl" footer={
      <>
        <button className="btn btn-sec" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" onClick={submit}><Check size={14} /> Save Call</button>
      </>
    }>
      <div className="form-row">
        <div className="form-group"><label>Call Type</label>
          <select value={form.callType} onChange={e => set("callType", e.target.value)}>
            {callTypes.map(v => <option key={v} value={v}>{v}</option>)}
          </select>
        </div>
        <div className="form-group"><label>Call Subject</label>
          <select value={form.objective} onChange={e => set("objective", e.target.value)}>
            {callSubjects.map(o => { const v = typeof o==="object"?o.name:o; return <option key={v} value={v}>{v}</option>; })}
          </select>
        </div>
      </div>
      <div className="form-row three">
        <div className="form-group"><label>Date *</label>
          <input type="date" value={form.callDate} onChange={e => set("callDate", e.target.value)}
            style={errors.callDate ? { borderColor: "#DC2626" } : {}} />
          <FormError error={errors.callDate} />
        </div>
        <div className="form-group"><label>Time</label>
          <input type="time" value={form.callTime} onChange={e => set("callTime", e.target.value)}
            style={errors.callTime ? { borderColor: "#DC2626" } : {}} />
          <FormError error={errors.callTime} />
        </div>
        <div className="form-group"><label>Duration (min)</label>
          <input type="number" min={0} step={5} value={form.duration}
            onChange={e => set("duration", +e.target.value)} />
        </div>
      </div>
      <div className="form-row">
        <div className="form-group"><label>Company / Account</label>
          <select value={form.accountId} onChange={e => set("accountId", e.target.value)}>
            <option value="">-- Select --</option>
            {(accounts || []).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </div>
        <div className="form-group"><label>Opportunity</label>
          <TypeaheadSelect value={form.oppId} onChange={id => set("oppId", id || "")}
            options={filteredOpps.map(o => ({ value: o.id, label: o.title || o.oppNo || o.oppId || o.id, sub: [o.oppNo || o.oppId, o.stage].filter(Boolean).join(" · ") }))}
            placeholder="Type to search deals… (optional)" maxResults={100} />
        </div>
      </div>
      <div className="form-row">
        <div className="form-group"><label>Outcome</label>
          <select value={form.outcome} onChange={e => set("outcome", e.target.value)}>
            {CALL_OUTCOMES.map(o => <option key={o}>{o}</option>)}
          </select>
        </div>
      </div>

      {/* Multi-select contacts */}
      <div className="form-group" style={{ marginBottom: 12 }}>
        <label>Contacts</label>
        <div style={{ maxHeight: 120, overflowY: "auto", border: "1px solid var(--border)", borderRadius: 6, padding: 4, background: "white" }}>
          {filteredContacts.length === 0 && (
            <div style={{ fontSize: 11, color: "var(--text3)", padding: 8, textAlign: "center" }}>
              {form.leadId
                ? "No contacts attached to this lead. Add one on the lead, or pick an Account above to see its contacts."
                : form.oppId
                  ? "No contacts linked to this opportunity. Pick an Account to see its contacts."
                  : form.accountId
                    ? "No contacts on this account yet."
                    : "Pick an Account above to see its contacts."}
            </div>
          )}
          {filteredContacts.map(c => (
            <label key={c.id} style={{ display: "flex", alignItems: "center", gap: 6, padding: "3px 8px", cursor: "pointer", fontSize: 12 }}>
              <input type="checkbox" checked={(form.contactIds||[]).includes(c.id)}
                onChange={() => { const ids = form.contactIds||[]; set("contactIds", ids.includes(c.id) ? ids.filter(x => x !== c.id) : [...ids, c.id]); }}
                style={{ accentColor: "var(--brand)" }} />
              {c.name}{c.designation ? ` (${c.designation})` : ""}
            </label>
          ))}
        </div>
      </div>

      {/* Multi-select our participants */}
      <div className="form-group" style={{ marginBottom: 12 }}>
        <label>{isDemoCall(form) ? "Who joined the demo?" : "Our Participants"}
          {form.participantIds.length > 0 && <span style={{ fontSize: 10.5, color: "var(--text3)", fontWeight: 400, marginLeft: 6 }}>{form.participantIds.length} selected</span>}
        </label>
        <div style={{ fontSize: 10.5, color: "var(--text3)", margin: "-2px 0 4px" }}>
          Everyone ticked gets this {isDemoCall(form) ? "demo" : "call"} on their calendar and in their own performance numbers.
        </div>
        <div style={{ maxHeight: 120, overflowY: "auto", border: "1px solid var(--border)", borderRadius: 6, padding: 4, background: "white" }}>
          {team.map(u => (
            <label key={u.id} style={{ display: "flex", alignItems: "center", gap: 6, padding: "3px 8px", cursor: "pointer", fontSize: 12 }}>
              <input type="checkbox" checked={form.participantIds.includes(u.id)}
                onChange={() => set("participantIds", form.participantIds.includes(u.id) ? form.participantIds.filter(x => x !== u.id) : [...form.participantIds, u.id])}
                style={{ accentColor: "var(--brand)" }} />
              {u.name}{u.role ? ` (${u.role})` : ""}
            </label>
          ))}
        </div>
      </div>

      <div className="form-group">
        <label>Discussion Notes * <span style={{ fontSize: 10, color: "var(--text3)", fontWeight: 400 }}>(min 10 chars)</span></label>
        <textarea rows={3} value={form.notes}
          onChange={e => set("notes", e.target.value)}
          placeholder="Discussion summary, objections, decisions, and next steps..."
          style={{ ...(errors.notes ? { borderColor: "#DC2626" } : {}), width: "100%", resize: "vertical" }} />
        <FormError error={errors.notes} />
      </div>

      <div className="form-row">
        <div className="form-group"><label>Next Step / Follow-up Date</label>
          <input type="date" value={form.nextCallDate} onChange={e => set("nextCallDate", e.target.value)} />
        </div>
        <div className="form-group"><label>Next Step Description</label>
          <input value={form.nextStepDesc} onChange={e => set("nextStepDesc", e.target.value)}
            placeholder="e.g. Send proposal, Schedule demo..." />
        </div>
      </div>

      {/* Create follow-up task */}
      <div style={{
        marginTop: 10, padding: 12, borderRadius: 8, border: "1px solid var(--border)",
        background: "var(--s2)"
      }}>
        <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 13, fontWeight: 600 }}>
          <input type="checkbox" checked={form.createFollowup}
            onChange={e => set("createFollowup", e.target.checked)}
            style={{ accentColor: "var(--brand)" }} />
          Create Follow-up Task
        </label>
        {form.createFollowup && (
          <div style={{ marginTop: 10 }}>
            <div className="form-row">
              <div className="form-group"><label>Task Title</label>
                <input value={form.followupTitle || `Follow-up: ${acctName}`}
                  onChange={e => set("followupTitle", e.target.value)}
                  placeholder="Follow-up task title" />
              </div>
              <div className="form-group"><label>Assign To</label>
                <TypeaheadSelect
                  value={form.followupAssign}
                  onChange={(id) => set("followupAssign", id)}
                  options={team.map(u => ({ value: u.id, label: u.name, sub: u.role }))}
                  placeholder="Search team…"
                />
              </div>
            </div>
            <div className="form-group"><label>Due Date</label>
              <input type="date" value={form.followupDue || form.nextCallDate}
                onChange={e => set("followupDue", e.target.value)} />
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
