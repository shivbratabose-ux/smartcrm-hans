// Quote history: every saved state of a quote (and of its earlier revisions),
// who saved it and when, and a before → after comparison of any two.
// Snapshots come from quotation_versions (written by a database trigger, see
// supabase/quotation_versions_v1.sql); in local test mode from this browser.
// The comparison itself is src/lib/quotation/quoteHistory.js.
import { useState, useEffect, useMemo } from "react";
import { X, History } from "lucide-react";
import { isSupabaseConfigured } from "../lib/supabase";
import { loadQuoteVersions } from "../lib/db";
import { userName } from "./shared";
import {
  buildTimeline, diffQuotes, whoLabel, fmtLakh, fmtMoney, valueText, LINE_FIELDS, LOCAL_STORE_KEY, localVersionsFor,
} from "../lib/quotation/quoteHistory";

const th = { textAlign: "left", fontSize: 10.5, textTransform: "uppercase", letterSpacing: "0.3px", color: "var(--text3)", padding: "6px 8px", borderBottom: "1px solid var(--border)", whiteSpace: "nowrap" };
const td = { padding: "6px 8px", borderBottom: "1px solid var(--border)", fontSize: 12, verticalAlign: "top" };
const OLD = { color: "#B91C1C", textDecoration: "line-through" };
const NEW = { color: "#047857", fontWeight: 600 };
const KIND = { created: "Created", changed: "Saved", baseline: "History starts", current: "Now" };

const when = (at) => {
  if (!at) return "Not yet in history";
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? String(at) : d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};
const shortDate = (v) => {
  if (!v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};
const short = (v, n = 120) => {
  if (v === undefined || v === null || v === "") return "—";
  const s = typeof v === "object" ? JSON.stringify(v) : String(v);
  return s.length > n ? `${s.slice(0, n)}…` : s;
};

function readLocal(ids) {
  try { return localVersionsFor(JSON.parse(localStorage.getItem(LOCAL_STORE_KEY) || "{}"), ids); } catch { return []; }
}

export default function QuoteHistory({ quote, chain, accounts = [], contacts = [], onClose, load }) {
  const rows = chain && chain.length ? chain : [quote];
  const ids = rows.map((q) => q.id);
  const [state, setState] = useState({ phase: "loading", versions: [], error: "" });
  useEffect(() => {
    let alive = true;
    const fetchRows = load || (async () => {
      if (!isSupabaseConfigured) return { rows: readLocal(ids), error: "", local: true };
      return loadQuoteVersions(ids);
    });
    fetchRows(ids).then((res) => alive && setState({ phase: "ready", versions: res.rows || [], error: res.error || "", local: !!res.local }))
      .catch((e) => alive && setState({ phase: "ready", versions: [], error: String(e?.message || e) }));
    return () => { alive = false; };
  }, [ids.join("|")]);

  const timeline = useMemo(() => buildTimeline(rows, state.versions), [rows, state.versions]);
  // Default: the latest state of this quote against the one before it.
  const [pick, setPick] = useState({ a: "", b: "" });
  useEffect(() => {
    if (!timeline.length) return;
    const has = (id) => timeline.some((e) => String(e.id) === id);
    if (has(pick.a) && has(pick.b)) return; // keep the user's choice
    const own = timeline.filter((e) => e.quoteId === quote.id);
    const b = own[own.length - 1] || timeline[timeline.length - 1];
    const a = timeline[b.seq - 1] || b;
    setPick({ a: String(a.id), b: String(b.id) });
  }, [timeline]);
  const A = timeline.find((e) => String(e.id) === pick.a);
  const B = timeline.find((e) => String(e.id) === pick.b);
  const diff = useMemo(() => (A && B ? diffQuotes(A.snapshot, B.snapshot) : null), [A, B]);
  const [showSame, setShowSame] = useState(false);

  const label = (e) => `${e.quoteNo} v${e.version} · ${KIND[e.kind] || e.kind} · ${when(e.changedAt)}`;
  const who = (e) => (e.kind === "baseline" || e.kind === "current" ? "" : whoLabel(e.changedBy, userName));
  const accName = (id) => accounts.find((a) => a.id === id)?.name || id;
  const conName = (id) => contacts.find((c) => c.id === id)?.name || id;
  const show = (f, v) => {
    if (f.kind === "bool") return v === true || v === "true" ? "Yes" : "No";
    if (v === undefined || v === null || v === "") return "—";
    if (f.kind === "user") return userName(v) || v;
    if (f.kind === "account") return accName(v);
    if (f.kind === "contact") return conName(v);
    if (f.kind === "date") return shortDate(v);
    if (f.key === "version") return `v${v}`;
    return short(v, f.kind === "long" ? 400 : 160);
  };
  const curA = A?.snapshot?.currency || "INR", curB = B?.snapshot?.currency || "INR";
  const lineCell = (r, k) => {
    const fmtv = (l, cur) => (l == null || l[k] === "" ? "—" : (k === "unitPrice" || k === "lineTotal") ? fmtMoney(l[k], cur) : String(l[k]));
    if (r.change === "added") return <span style={NEW}>{fmtv(r.after, curB)}</span>;
    if (r.change === "removed") return <span style={OLD}>{fmtv(r.before, curA)}</span>;
    if (r.fields.includes(k)) return <span><span style={OLD}>{fmtv(r.before, curA)}</span> → <span style={NEW}>{fmtv(r.after, curB)}</span></span>;
    return fmtv(r.after, curB);
  };
  const sameLines = diff ? diff.lines.filter((r) => r.change === "same").length : 0;

  // Long runs of unchanged T&C lines fold to "… N unchanged lines …".
  const termRows = useMemo(() => {
    if (!diff?.terms.changed) return [];
    const ops = diff.terms.ops, out = [];
    const near = (i) => ops.slice(Math.max(0, i - 2), i + 3).some((o) => o.op !== "same");
    let skipped = 0;
    ops.forEach((o, i) => {
      if (o.op === "same" && !near(i)) { skipped++; return; }
      if (skipped) { out.push({ op: "skip", text: `… ${skipped} unchanged line${skipped > 1 ? "s" : ""} …` }); skipped = 0; }
      out.push(o);
    });
    if (skipped) out.push({ op: "skip", text: `… ${skipped} unchanged line${skipped > 1 ? "s" : ""} …` });
    return out;
  }, [diff]);

  const note = state.error === "missing"
    ? "History is not switched on in the database yet (supabase/quotation_versions_v1.sql). Below: each revision as it stands now."
    : state.error ? `History could not be loaded: ${state.error}`
    : state.local ? "Local test mode: history is kept in this browser."
    : "Every save is recorded with who made it and when.";

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.5)", zIndex: 2000, display: "flex", alignItems: "center", justifyContent: "center" }} onClick={onClose}>
      <div role="dialog" aria-label="Quote history" style={{ width: 1180, maxWidth: "97vw", height: "90vh", display: "flex", flexDirection: "column", background: "var(--surface, #fff)", borderRadius: 12, boxShadow: "0 20px 50px rgba(0,0,0,0.25)" }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 16px", borderBottom: "1px solid var(--border)" }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 15, display: "flex", alignItems: "center", gap: 6 }}><History size={15} />History — {quote.quoteNo || quote.id}</div>
            <div style={{ fontSize: 11.5, color: state.error ? "#B45309" : "var(--text3)", marginTop: 2 }}>{note}</div>
          </div>
          <button className="icon-btn" title="Close" onClick={onClose}><X size={16} /></button>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "340px 1fr", flex: 1, minHeight: 0 }}>
          {/* Timeline, newest first */}
          <div style={{ borderRight: "1px solid var(--border)", overflowY: "auto" }}>
            {state.phase === "loading" && <div style={{ padding: 14, fontSize: 12, color: "var(--text3)" }}>Loading…</div>}
            {timeline.slice().reverse().map((e) => {
              const isA = String(e.id) === pick.a, isB = String(e.id) === pick.b;
              return (
                <div key={e.id} data-testid="history-entry" onClick={() => { const prev = timeline[e.seq - 1] || e; setPick({ a: String(prev.id), b: String(e.id) }); }}
                  title="Compare with the state before it"
                  style={{ padding: "9px 12px", borderBottom: "1px solid var(--border)", cursor: "pointer", background: isB ? "#EEF2FF" : isA ? "#FFF7ED" : "transparent", opacity: e.unchanged ? 0.6 : 1 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 6, fontSize: 12 }}>
                    <span style={{ fontWeight: 700 }}>v{e.version} · {KIND[e.kind] || e.kind}</span>
                    <span style={{ color: "var(--text3)", whiteSpace: "nowrap" }}>{isA ? "Before" : isB ? "After" : ""}</span>
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text3)" }}>{when(e.changedAt)}{who(e) ? ` · ${who(e)}` : ""}</div>
                  <div style={{ fontSize: 11.5, color: "var(--text2)", marginTop: 2 }}>{e.summary}</div>
                  {e.note && <div style={{ fontSize: 11, color: "var(--text3)", fontStyle: "italic", marginTop: 1 }}>{short(e.note, 90)}</div>}
                </div>
              );
            })}
          </div>

          {/* Comparison */}
          <div style={{ overflowY: "auto", padding: "12px 16px" }}>
            {timeline.length > 1 && (
              <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", alignItems: "center", gap: "6px 8px", marginBottom: 12 }}>
                <label htmlFor="qh-before" style={{ fontSize: 11, color: "var(--text3)" }}>Before</label>
                <select id="qh-before" aria-label="Before" value={pick.a} onChange={(ev) => setPick((p) => ({ ...p, a: ev.target.value }))} style={{ fontSize: 12, minWidth: 0 }}>
                  {timeline.map((e) => <option key={e.id} value={String(e.id)}>{label(e)}</option>)}
                </select>
                <label htmlFor="qh-after" style={{ fontSize: 11, color: "var(--text3)" }}>After</label>
                <select id="qh-after" aria-label="After" value={pick.b} onChange={(ev) => setPick((p) => ({ ...p, b: ev.target.value }))} style={{ fontSize: 12, minWidth: 0 }}>
                  {timeline.map((e) => <option key={e.id} value={String(e.id)}>{label(e)}</option>)}
                </select>
              </div>
            )}
            {A && B && (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 12 }}>
                {[["Before", A, "#FFF7ED", "#FED7AA"], ["After", B, "#EEF2FF", "#C7D2FE"]].map(([t, e, bg, bd]) => (
                  <div key={t} style={{ background: bg, border: `1px solid ${bd}`, borderRadius: 8, padding: "8px 10px", fontSize: 12 }}>
                    <div style={{ fontSize: 10.5, fontWeight: 700, color: "var(--text3)", letterSpacing: "0.4px" }}>{t.toUpperCase()}</div>
                    <div style={{ fontWeight: 700 }}>{e.quoteNo} v{e.version} · {KIND[e.kind] || e.kind}</div>
                    <div style={{ color: "var(--text2)" }}>{when(e.changedAt)}{who(e) ? ` · ${who(e)}` : ""}</div>
                    <div style={{ color: "var(--text2)" }}>Status {e.snapshot?.status || "—"} · Total {fmtLakh(e.snapshot?.total, e.snapshot?.currency)}</div>
                  </div>
                ))}
              </div>
            )}
            {A && B && A.id === B.id && <div style={{ fontSize: 12, color: "var(--text3)" }}>Pick two different states to compare.</div>}
            {diff && A.id !== B.id && !diff.hasChanges && <div style={{ fontSize: 12.5, color: "var(--text2)" }}>No change to the quoted content between these two.</div>}
            {diff && A.id !== B.id && diff.hasChanges && (
              <>
                {diff.fields.length > 0 && (
                  <Section title="Quote details">
                    <table style={{ width: "100%", borderCollapse: "collapse" }}>
                      <thead><tr><th style={th}>Field</th><th style={th}>Before</th><th style={th}>After</th></tr></thead>
                      <tbody>{diff.fields.map((f) => (
                        <tr key={f.key}><td style={{ ...td, fontWeight: 600 }}>{f.label}</td><td style={{ ...td, ...OLD, whiteSpace: "pre-wrap" }}>{show(f, f.before)}</td><td style={{ ...td, ...NEW, whiteSpace: "pre-wrap" }}>{show(f, f.after)}</td></tr>
                      ))}</tbody>
                    </table>
                  </Section>
                )}
                {diff.totals.length > 0 && (
                  <Section title="Totals">
                    <table style={{ width: "100%", borderCollapse: "collapse" }}>
                      <thead><tr><th style={th}>Amount</th><th style={th}>Before</th><th style={th}>After</th><th style={th}>Change</th></tr></thead>
                      <tbody>{diff.totals.map((t) => {
                        const delta = (Number(t.after) || 0) - (Number(t.before) || 0);
                        return (
                          <tr key={t.key}><td style={{ ...td, fontWeight: 600 }}>{t.label}</td><td style={{ ...td, ...OLD }}>{fmtLakh(t.before, curA)}</td><td style={{ ...td, ...NEW }}>{fmtLakh(t.after, curB)}</td>
                            <td style={{ ...td, color: delta >= 0 ? "#047857" : "#B91C1C" }}>{curA === curB ? `${delta >= 0 ? "+" : "−"}${fmtLakh(Math.abs(delta), curB)}` : "—"}</td></tr>
                        );
                      })}</tbody>
                    </table>
                  </Section>
                )}
                {diff.linesChanged && (
                  <Section title="Line items" right={sameLines > 0 && <button className="btn btn-sec btn-sm" onClick={() => setShowSame((s) => !s)}>{showSame ? "Hide" : "Show"} {sameLines} unchanged</button>}>
                    <table style={{ width: "100%", borderCollapse: "collapse" }}>
                      <thead><tr><th style={th}>Item</th>{LINE_FIELDS.map(([k, l]) => <th key={k} style={{ ...th, textAlign: "right" }}>{l}</th>)}<th style={th}></th></tr></thead>
                      <tbody>{diff.lines.filter((r) => showSame || r.change !== "same").map((r, i) => (
                        <tr key={i} style={{ background: r.change === "added" ? "#ECFDF5" : r.change === "removed" ? "#FEF2F2" : "transparent" }}>
                          <td style={{ ...td, ...(r.change === "removed" ? OLD : {}) }}><div style={{ fontWeight: 600 }}>{r.fields.includes("name") ? <><span style={OLD}>{r.before.name}</span> → <span style={NEW}>{r.after.name}</span></> : r.name}</div>{r.code && r.code !== r.name && <div style={{ fontSize: 10.5, color: "var(--text3)" }}>{r.code}</div>}{r.fields.includes("description") && <div style={{ fontSize: 11, marginTop: 2, whiteSpace: "pre-wrap" }}><span style={OLD}>{r.before.description || "(no description)"}</span> → <span style={NEW}>{r.after.description || "(no description)"}</span></div>}</td>
                          {LINE_FIELDS.map(([k]) => <td key={k} style={{ ...td, textAlign: "right", whiteSpace: "nowrap" }}>{lineCell(r, k)}</td>)}
                          <td style={{ ...td, fontSize: 11, color: r.change === "added" ? "#047857" : r.change === "removed" ? "#B91C1C" : "var(--text3)", whiteSpace: "nowrap" }}>{r.change === "same" ? "" : r.change === "added" ? "Added" : r.change === "removed" ? "Removed" : "Changed"}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </Section>
                )}
                {diff.terms.changed && (
                  <Section title="Terms & conditions">
                    <div style={{ fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace", fontSize: 11.5, border: "1px solid var(--border)", borderRadius: 6, overflow: "hidden" }}>
                      {termRows.map((o, i) => (
                        <div key={i} style={{ padding: "2px 8px", whiteSpace: "pre-wrap", background: o.op === "add" ? "#ECFDF5" : o.op === "del" ? "#FEF2F2" : "transparent", color: o.op === "add" ? "#047857" : o.op === "del" ? "#B91C1C" : o.op === "skip" ? "var(--text3)" : "var(--text2)", textDecoration: o.op === "del" ? "line-through" : "none", fontStyle: o.op === "skip" ? "italic" : "normal" }}>
                          {o.op === "add" ? "+ " : o.op === "del" ? "− " : "  "}{o.text || " "}
                        </div>
                      ))}
                    </div>
                  </Section>
                )}
                {diff.other.length > 0 && (
                  <Section title="Other details">
                    <table style={{ width: "100%", borderCollapse: "collapse" }}>
                      <thead><tr><th style={th}>Field</th><th style={th}>Before</th><th style={th}>After</th></tr></thead>
                      <tbody>{diff.other.map((o) => (
                        <tr key={o.key}><td style={{ ...td, fontWeight: 600 }}>{o.label || o.key}</td><td style={{ ...td, ...OLD, wordBreak: "break-word" }}>{short(o.key === "hans.tcv" ? fmtMoney(o.before, curA) : valueText(o.before), 200)}</td><td style={{ ...td, ...NEW, wordBreak: "break-word" }}>{short(o.key === "hans.tcv" ? fmtMoney(o.after, curB) : valueText(o.after), 200)}</td></tr>
                      ))}</tbody>
                    </table>
                  </Section>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Section({ title, right, children }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text)", letterSpacing: "0.5px" }}>{title.toUpperCase()}</div>
        {right || null}
      </div>
      {children}
    </div>
  );
}
