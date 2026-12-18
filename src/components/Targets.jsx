import { useState, useMemo, useRef, Fragment } from "react";
import { Plus, Edit2, Trash2, Check, Download, Target, TrendingUp, TrendingDown, Users, Package, GitBranch, X, ClipboardPaste, Sparkles, Send, RotateCcw, AlertTriangle } from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend, LabelList } from "recharts";
import { PRODUCTS, PROD_MAP, TEAM, TEAM_MAP } from '../data/constants';
import { BLANK_TARGET } from '../data/seed';
import { fmt, uid, sanitizeObj, hasErrors, softDeleteById, today } from '../utils/helpers';
import { parseTargetText, planTargetUpdates, validateTarget, aiChangesToRows } from '../utils/targetPaste';
import { aiTargetsAssistant, isAiFeatureOn } from '../utils/ai';
// Fiscal calendar + stage-kind helpers shared with My Performance — one
// definition so the two dashboards can never disagree about quarters or
// what "won" means.
import { periodOf, fyOf, wonStageNames, lostStageNames, prodMatches } from '../utils/fiscal';
import { buildSalesGraph, allocationFor } from '../utils/salesOrg';
import { UserPill, Modal, Confirm, FormError, Empty, lookupUser } from './shared';
import Pagination, { usePagination } from './Pagination';
import { exportCSV } from '../utils/csv';
import { isCallPerson } from '../utils/teamSummary';

// Column 0 (Salesperson) is supplied by the Export button instead, which
// resolves names from LIVE users — this static TEAM_MAP left every real
// Supabase user blank. Kept as the shared tail via CSV_COLS.slice(1).
const CSV_COLS = [
  { label: "Salesperson", accessor: t => lookupUser(t.userId)?.name || t.userId || "" },
  { label: "Period", accessor: t => t.period },
  { label: "Product", accessor: t => t.product === "All" ? "All Products" : (PROD_MAP[t.product]?.name || t.product) },
  { label: "Vertical", accessor: t => t.vertical || "" },
  { label: "Target (L)", accessor: t => t.targetValue },
  { label: "Achieved (L)", accessor: t => t.achievedValue },
  { label: "Gap (L)", accessor: t => t.targetValue - t.achievedValue },
  { label: "% Achievement", accessor: t => t.targetValue > 0 ? ((t.achievedValue/t.targetValue)*100).toFixed(0) : 0 },
  { label: "Target Deals", accessor: t => t.targetDeals },
  { label: "Achieved Deals", accessor: t => t.achievedDeals },
  { label: "Target Calls", accessor: t => t.targetCalls },
  { label: "Achieved Calls", accessor: t => t.achievedCalls },
];


// ── Business verticals ──────────────────────────────────────────────
// Falls back to the Hans ecosystem's known verticals when Masters carries no
// `verticals` list. Reads masters first so the set stays configurable without
// a code change once a verticals master exists.
const DEFAULT_VERTICALS = [
  "CHA / End Customer", "Freight Forwarder", "Port Management",
  "Airline / Liner", "Warehouse / Custodians", "TMS / Transportation",
];
const verticalOptions = (masters) => {
  const list = Array.isArray(masters?.verticals) ? masters.verticals : null;
  const names = list ? list.map(v => (typeof v === "string" ? v : v?.name)).filter(Boolean) : null;
  return names && names.length ? names : DEFAULT_VERTICALS;
};

// ── Contribution-source attribution ─────────────────────────────────
// Which department ORIGINATED a deal. Derived from data the CRM already
// captures — nothing is invented: an opp's campaignSource, its own source
// field (OPP_SOURCES), and the source of its linked lead(s) (LEAD_SOURCES,
// via sourceLeadIds / leadId). Unknowns land in "Direct Sales" because in
// this CRM a bare opp with no origin metadata is a rep-sourced deal.
const CONTRIB_SOURCES = ["Direct Sales", "Cross-Sell", "Marketing", "Pre-Sales", "Customer Success", "Partner / Alliance", "Operations", "Other"];
const LEAD_SOURCE_DEPT = {
  "social media": "Marketing", "events": "Marketing",
  "inside sales": "Direct Sales", "direct sales": "Direct Sales",
  "support": "Customer Success",
  "development": "Pre-Sales",
  "collection": "Operations",
  "referrals": "Other",
};
const originOf = (opp, leadById) => {
  if (opp?.campaignSource) return "Marketing";
  const src = String(opp?.source || "").toLowerCase();
  if (src === "partner") return "Partner / Alliance";
  if (src.includes("cross-sell") || opp?.upsellFlag) return "Cross-Sell";
  if (src === "referral") return "Other";
  const leadIds = [...(Array.isArray(opp?.sourceLeadIds) ? opp.sourceLeadIds : []), opp?.leadId].filter(Boolean);
  for (const lid of leadIds) {
    const lsrc = String(leadById[lid]?.source || "").toLowerCase();
    if (LEAD_SOURCE_DEPT[lsrc]) return LEAD_SOURCE_DEPT[lsrc];
  }
  return "Direct Sales";
};

function Targets({ targets, setTargets, opps = [], callReports = [], leads = [], orgUsers = [], currentUser, canDelete, masters, canWrite = true, aiConfig }) {
  const [periodF, setPeriodF] = useState("All");
  // Product + line-manager filters: lets leadership see "iCAFFE targets for
  // Lalchand's team" rather than one flat list.
  const [productF, setProductF] = useState("All");
  const [teamF, setTeamF] = useState("All");
  const [fyF, setFyF] = useState("All");            // financial year (from period keys)
  const [verticalF, setVerticalF] = useState("All");
  const [salesF, setSalesF] = useState("All");      // individual salesperson
  const [typeF, setTypeF] = useState("All");        // Company / Product / Individual
  const [sourceF, setSourceF] = useState("All");    // deal origin (contribution source)
  const [groupBy, setGroupBy] = useState("salesperson"); // chart grouping
  const [drill, setDrill] = useState(null);         // { title, deals } → drill-down modal
  const [goalsFor, setGoalsFor] = useState(null);   // owner id → per-owner goals editor
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(BLANK_TARGET);
  const [confirm, setConfirm] = useState(null);
  const [formErrors, setFormErrors] = useState({});
  // Paste / type box: update many targets at once (utils/targetPaste.js).
  // mode "text" parses what was pasted/typed; mode "ai" chats with the
  // Targets Assistant, whose proposed changes go through the same checks.
  const [paste, setPaste] = useState(null);         // null = closed, else { mode, text, period, msgs, input, busy, err, aiChanges }

  // Live-user helpers (fall back to the static seed when orgUsers is empty).
  const userOpts = (orgUsers && orgUsers.length ? orgUsers.filter(u => u.active !== false) : TEAM);
  const userName = (id) => (orgUsers || []).find(u => u.id === id)?.name || TEAM_MAP[id]?.name || id || "";

  // ── The sales org graph (shared with My Performance) ──
  // Who owns a slice of the plan, whose branch is whose, and where a
  // person's numbers credit — one definition in utils/salesOrg so no page
  // can disagree with another about the hierarchy.
  const orgGraph = useMemo(() => buildSalesGraph(orgUsers && orgUsers.length ? orgUsers : TEAM), [orgUsers]);
  const managers = orgGraph.managers;

  // Team filter = the manager's real reporting branch, not their visibility
  // scope (getScopedUserIds returns the whole org for global roles, which
  // made "Shivbrata's team" a no-op that included Finance).
  const teamIds = useMemo(() => teamF === "All" ? null : orgGraph.branchOf(teamF), [teamF, orgGraph]);
  const managerOf = (uid) => {
    const mid = orgGraph.salesManagerOf(uid);
    return mid ? userName(mid) : "";
  };

  // Won-stage names resolved from Masters, so renaming the stage doesn't
  // silently zero this page. See wonStageNames().
  const wonNames = useMemo(() => wonStageNames(masters), [masters]);
  const isWon = (o) => wonNames.has(o?.stage);

  // Auto-compute achievement for a target from won opps (revenue + deal count)
  // and call reports (calls), matched on owner × fiscal-quarter × product.
  const computeAchievement = (t) => {
    let rev = 0, deals = 0, calls = 0;
    (opps || []).forEach(o => {
      if (o.owner !== t.userId || !isWon(o)) return;
      if (periodOf(o.closeDate) !== t.period) return;
      if (!prodMatches(t.product, o.products)) return;
      rev += Number(o.value) || 0; deals += 1;
    });
    (callReports || []).forEach(r => {
      if (r.isDeleted || !isCallPerson(r, t.userId)) return;   // logged it or joined it
      if (periodOf(r.callDate) !== t.period) return;
      if (!prodMatches(t.product, r.productSelection, r.product)) return;
      calls += 1;
    });
    return { achievedValue: +rev.toFixed(2), achievedDeals: deals, achievedCalls: calls };
  };
  // Targets with achievement overlaid from live CRM data (ignores any stored
  // manual achieved* values so the screen always reflects reality).
  const enriched = useMemo(() => targets.map(t => ({ ...t, ...computeAchievement(t) })), [targets, opps, callReports, wonNames]);

  const periods = useMemo(() => [...new Set(enriched.map(t => t.period))].sort().reverse(), [enriched]);

  // Selectable periods for the form: current FY ±1, all four quarters, newest first.
  const periodOptions = useMemo(() => {
    const now = new Date();
    const curFy = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
    const opts = [];
    for (let fy = curFy + 1; fy >= curFy - 1; fy--) for (let q = 4; q >= 1; q--) opts.push(`${fy}-Q${q}`);
    return opts;
  }, []);

  // Target TYPE is derived, not stored (Company / Vertical / Product /
  // Individual). Company = a company-wide (product All) target held by the
  // plan tier; Product = product-specific; Individual = held by a team member.
  const managerIds = orgGraph.gridIds;
  // Top of the sales line (the VP) — only THEIR rows are the company plan;
  // a Line Manager's target is an allocation of it.
  const topIds = orgGraph.tops;
  const typeOfTarget = (t) => {
    const wide = !t.product || t.product === "All";
    if (wide && topIds.has(t.userId)) return "Company";
    if (!wide) return t.vertical ? "Vertical" : "Product";
    return "Individual";
  };

  const fys = useMemo(() => [...new Set(enriched.map(t => fyOf(t.period)).filter(Boolean))].sort().reverse(), [enriched]);
  const verticals = verticalOptions(masters);

  const filtered = useMemo(() => {
    let list = [...enriched];
    if (fyF !== "All") list = list.filter(t => fyOf(t.period) === fyF);
    if (periodF !== "All") list = list.filter(t => t.period === periodF);
    // "__company" = the company-wide targets, which store product "All".
    if (productF === "__company") list = list.filter(t => !t.product || t.product === "All");
    else if (productF !== "All") list = list.filter(t => t.product === productF);
    if (verticalF !== "All") list = list.filter(t => t.vertical === verticalF);
    if (teamIds) list = list.filter(t => teamIds.has(t.userId));
    if (salesF !== "All") list = list.filter(t => t.userId === salesF);
    if (typeF !== "All") list = list.filter(t => typeOfTarget(t) === typeF);
    return list;
  }, [enriched, fyF, periodF, productF, verticalF, teamIds, salesF, typeF, managerIds]);

  // ── Overlapping commitments ──
  // Nothing stops two targets covering the same salesperson, period and
  // product — the live data already carries a pair like that. Because
  // achievement is computed PER TARGET, both rows claim the same won deals,
  // so the old `sum of every row's achieved` double-counted them. A softer
  // version of the same problem: an "All Products" target and a
  // product-specific one for the same person and period both match that
  // product's deals.
  //
  // Exact duplicates are now blocked on save and flagged below; for anything
  // already in the data, the KPI cards count each won deal ONCE instead of
  // once per matching target.
  const dupKeys = useMemo(() => {
    const seen = {};
    filtered.forEach(t => {
      const k = `${t.userId}|${t.period}|${t.product || "All"}`;
      seen[k] = (seen[k] || 0) + 1;
    });
    return new Set(Object.keys(seen).filter(k => seen[k] > 1));
  }, [filtered]);
  const keyOf = (t) => `${t.userId}|${t.period}|${t.product || "All"}`;

  // People holding both a company-wide and a product-specific target in the
  // same period — legitimate (a split quota), but their achievement overlaps.
  const overlapCount = useMemo(() => {
    const wide = new Set(), narrow = new Set();
    filtered.forEach(t => {
      const k = `${t.userId}|${t.period}`;
      (!t.product || t.product === "All" ? wide : narrow).add(k);
    });
    return [...narrow].filter(k => wide.has(k)).length;
  }, [filtered]);

  // ── The deal ledger ──
  // Every won deal classified ONCE: period, value, seller, products, and the
  // department that originated it. The KPI cards, owner-table splits,
  // contribution section and every drill-down all read from this single list —
  // one source of truth is what makes "no double counting" checkable rather
  // than hoped-for.
  const lostNames = useMemo(() => lostStageNames(masters), [masters]);
  const leadById = useMemo(() => Object.fromEntries((leads || []).map(l => [l.id, l])), [leads]);
  const ledger = useMemo(() =>
    (opps || [])
      .filter(o => o?.id && isWon(o))
      .map(o => ({
        id: o.id, title: o.title || o.oppNo || o.id, accountId: o.accountId,
        owner: o.owner, per: periodOf(o.closeDate), closeDate: o.closeDate,
        products: Array.isArray(o.products) ? o.products : [],
        value: Number(o.value) || 0,
        origin: originOf(o, leadById),
      })),
    [opps, wonNames, leadById]);
  // Open pipeline: neither won nor lost. An open deal with no close date is
  // still pipeline (it just is not booked to a quarter yet), so it matches
  // any period — unlike won revenue, where an undated deal is a data error.
  const openDeals = useMemo(() =>
    (opps || []).filter(o => o?.id && !isWon(o) && !lostNames.has(o?.stage))
      .map(o => ({ id: o.id, owner: o.owner, per: periodOf(o.closeDate),
        products: Array.isArray(o.products) ? o.products : [], value: Number(o.value) || 0 })),
    [opps, wonNames, lostNames]);

  // The (period, product) commitments in scope; achievement figures also
  // respect the contribution-source filter.
  const scopePairs = useMemo(() => {
    const pairs = new Set();
    filtered.forEach(t => pairs.add(`${t.period}|${t.product || "All"}`));
    return pairs;
  }, [filtered]);
  const pairMatch = (pairs, per, products) => {
    if (!per) return false;
    for (const pair of pairs) {
      const sep = pair.indexOf("|");
      if (pair.slice(0, sep) !== per) continue;
      if (!prodMatches(pair.slice(sep + 1), products)) continue;
      return true;
    }
    return false;
  };
  const ledgerScoped = useMemo(() =>
    ledger.filter(d => pairMatch(scopePairs, d.per, d.products))
          .filter(d => sourceF === "All" || d.origin === sourceF),
    [ledger, scopePairs, sourceF]);

  // ── Company ABP ──
  // The company plan is the target ASSIGNED to the top of the sales line —
  // NOT the sum of every row. Line Manager and salesperson targets are
  // allocations OF it (rule 1: a target assigned to a manager is the
  // complete team target and must never be added on top again). The card
  // shows the distribution alongside: what is allocated to teams and what
  // therefore remains as the VP's own individual number.
  // Computed once here and reused by the owner panel below, so the card and
  // the table can never disagree about the plan.
  const planAlloc = useMemo(() => allocationFor(filtered, orgGraph), [filtered, orgGraph]);
  const topPlans = [...orgGraph.tops].map(id => planAlloc[id]).filter(Boolean);
  const companyTarget = +topPlans.reduce((s, a) => s + a.teamTarget, 0).toFixed(2);
  const allocatedTarget = +topPlans.reduce((s, a) => s + a.allocated, 0).toFixed(2);
  const companyIndividual = +topPlans.reduce((s, a) => s + a.individual, 0).toFixed(2);
  const totalTarget = companyTarget;
  const totalTargetDeals = filtered.reduce((s, t) => s + (Number(t.targetDeals) || 0), 0);

  // Achieved: every won deal matching an in-scope commitment, counted once —
  // whoever sold it (ownership model: a deal counts toward the plan even when
  // the seller personally holds no target row).
  const totalAchieved = +ledgerScoped.reduce((s, d) => s + d.value, 0).toFixed(2);
  const totalAchievedDeals = ledgerScoped.length;
  const overallPct = totalTarget > 0 ? +((totalAchieved / totalTarget) * 100).toFixed(1) : 0;
  const totalGap = +(totalTarget - totalAchieved).toFixed(2);

  // Qualified pipeline against the remaining plan.
  const totalPipeline = +openDeals
    .filter(d => pairMatch(scopePairs, d.per, d.products) || (!d.per && scopePairs.size > 0))
    .reduce((s, d) => s + d.value, 0).toFixed(2);

  // Win rate over deals closed in scope (won vs lost).
  const winRate = useMemo(() => {
    const lost = (opps || []).filter(o => lostNames.has(o?.stage) && pairMatch(scopePairs, periodOf(o.closeDate), Array.isArray(o.products) ? o.products : [])).length;
    const closed = totalAchievedDeals + lost;
    return closed > 0 ? Math.round((totalAchievedDeals / closed) * 100) : null;
  }, [opps, lostNames, scopePairs, totalAchievedDeals]);

  // Won deals that can't be booked to any quarter because they have no close
  // date. They are silently absent from every attainment figure, so say so.
  const undatedWon = useMemo(
    () => (opps || []).filter(o => isWon(o) && !periodOf(o.closeDate)).length,
    [opps, wonNames]);

  const pg = usePagination(filtered);

  // Chart data — groupable by salesperson / line manager / product /
  // vertical. Achievement comes from the DEDUPED ledger (a deal counted once
  // per group), not from per-target sums, which double-counted whenever two
  // targets overlapped. NB: grouping by product books a multi-product deal
  // into each of its products — a breakdown view, flagged in the caption.
  const chartData = useMemo(() => {
    const groups = {};
    const add = (key, name, field, v) => {
      if (!key) return;
      const g = groups[key] || (groups[key] = { name, target: 0, achieved: 0, deals: 0 });
      g[field] = +(g[field] + v).toFixed(2);
      if (field === "achieved") g.deals += 1;
    };
    // Nearest ABP owner (self for grid members) — a target held by Sudhir
    // groups under the VP, not under the Product Head; a support engineer's
    // stray deal groups under their Line Manager.
    const mgrIdOf = (uid2) => { const m2 = orgGraph.creditOf(uid2); return m2 === "__none" ? "" : m2; };
    filtered.forEach(t => {
      const v = Number(t.targetValue) || 0;
      if (groupBy === "salesperson") add(t.userId, (userName(t.userId) || "?").split(" ")[0], "target", v);
      else if (groupBy === "manager") { const mid = managerIds.has(t.userId) ? t.userId : mgrIdOf(t.userId); add(mid, (userName(mid) || "?").split(" ")[0], "target", v); }
      else if (groupBy === "product") add(t.product || "All", t.product && t.product !== "All" ? (PROD_MAP[t.product]?.name || t.product) : "Company-wide", "target", v);
      else add(t.vertical || "—", t.vertical || "Unassigned", "target", v);
    });
    ledgerScoped.forEach(d => {
      if (groupBy === "salesperson") add(d.owner, (userName(d.owner) || "?").split(" ")[0], "achieved", d.value);
      else if (groupBy === "manager") { const mid = managerIds.has(d.owner) ? d.owner : mgrIdOf(d.owner); add(mid, (userName(mid) || "?").split(" ")[0], "achieved", d.value); }
      else if (groupBy === "product") (d.products.length ? d.products : ["All"]).forEach(pid => add(pid, PROD_MAP[pid]?.name || pid, "achieved", d.value));
      else {
        const vset = new Set(filtered.filter(t => t.userId === d.owner && t.vertical).map(t => t.vertical));
        add([...vset][0] || "—", [...vset][0] || "Unassigned", "achieved", d.value);
      }
    });
    return Object.values(groups).map(g => ({ ...g,
      pct: g.target > 0 ? Math.round((g.achieved / g.target) * 100) : null,
      gap: +(g.target - g.achieved).toFixed(2),
    })).sort((a, b) => b.target - a.target);
  }, [filtered, ledgerScoped, groupBy, orgUsers, managerIds, orgGraph]);

  // ── ABP / AOP rollup ──
  // The annual plan is distributed across the Line Managers by vertical and
  // product; whatever stays company-level is owned by the VP. Each row
  // therefore answers two different questions, which is why it carries two
  // sets of figures:
  //
  //   ABP (owned)    — the commitment this person is ACCOUNTABLE for, and the
  //                    revenue booked against it from ANY seller. A product's
  //                    number belongs to the manager who owns that product,
  //                    whoever closed the deal.
  //   Team sold      — what this person's own reports actually closed, across
  //                    the WHOLE portfolio, because every team is expected to
  //                    cross-sell outside its primary line.
  //
  // The gap between them is the cross-sell story: positive Δ means this team
  // sold more into other lines than other teams sold into theirs.
  //
  // Neither figure double-counts inside itself — a deal matching several of a
  // person's commitments is counted once. Across rows they deliberately
  // overlap (a cross-sold deal appears in one manager's ABP and another's Team
  // sold), so only the ABP Target column is meant to reconcile with the page
  // totals above.
  const byManager = useMemo(() => {
    const users = orgUsers || [];
    const byId = Object.fromEntries(users.map(u => [u.id, u]));
    const gridIds = new Set(managers.map(m => m.id));

    // Branch / credit walks come from the shared org graph so every widget
    // agrees on what the hierarchy means.
    const { branchOf, creditOf } = orgGraph;

    // Every target, grouped under the ABP owner accountable for it.
    const credited = {};
    filtered.forEach(t => {
      const key = creditOf(t.userId);
      const c = credited[key] || (credited[key] = {
        target: 0, deals: 0, people: new Set(), pairs: new Set(), products: new Set(), verticals: new Set(), rows: [],
      });
      c.target += Number(t.targetValue) || 0;
      c.deals += Number(t.targetDeals) || 0;
      c.people.add(t.userId);
      // The (period, product) commitments this owner is measured against.
      // A blank product means the company-level objective, which matches
      // every product — that is the VP's row.
      c.pairs.add(`${t.period}|${t.product || "All"}`);
      if (t.product && t.product !== "All") c.products.add(t.product);
      if (t.vertical) c.verticals.add(t.vertical);
      c.rows.push(t);
    });

    // Periods currently in view — used to scope "team sold" for a manager who
    // holds no target yet, so their team's contribution is still visible.
    const visiblePeriods = [...new Set(filtered.map(t => t.period).filter(Boolean))];

    // Deals matching a set of "period|product" commitments, taken from the
    // scoped ledger so the contribution-source filter applies here too. Each
    // deal appears once even when several commitments would match it.
    const dealsFor = (pairs, owners) => ledgerScoped.filter(d => {
      if (owners && !owners.has(d.owner)) return false;
      return pairMatch(pairs, d.per, d.products);
    });
    const sum = (ds) => +ds.reduce((acc, d) => acc + d.value, 0).toFixed(2);

    const teamPairs = new Set(visiblePeriods.map(p => `${p}|All`));

    // ── Allocation model ──
    // A target assigned TO a manager is their COMPLETE TEAM TARGET; targets
    // held by their reports are carve-outs of it, never additions. The
    // unallocated remainder is automatically that manager's own individual
    // target, so at every level
    //     Σ member targets + manager individual = manager team target
    // and nothing is ever counted twice. allocationFor() recurses the same
    // rule upward: each Line Manager's team target is an allocation of the
    // VP's, whose individual target is what remains.
    const tops = orgGraph.tops;
    const alloc = planAlloc;

    // EVERY ABP owner gets a row — including one with no target yet, so a
    // missing commitment is visible instead of the manager silently absent.
    const rows = managers.map(m => {
      const isTop = tops.has(m.id);
      const branchIds = branchOf(m.id);
      const a = alloc[m.id] || { teamTarget: 0, allocated: 0, individual: 0, noTeamTarget: false, overAllocated: false };

      // Commitments the TEAM is measured against — the manager's own rows
      // plus their members' (creditOf routes members here). The top row
      // unions the whole branch so company achievement is complete.
      let pairs;
      if (isTop) {
        pairs = new Set();
        Object.entries(credited).forEach(([ownerId, c2]) => {
          if (ownerId === "__none" || !branchIds.has(ownerId)) return;
          c2.pairs.forEach(pr => pairs.add(pr));
        });
      } else {
        pairs = credited[m.id] ? credited[m.id].pairs : new Set();
      }
      const abpTarget = a.teamTarget;
      const consolidated = isTop;
      const c = credited[m.id];

      // Accountability: deals on the commitments this owner holds (for the
      // top row: the whole consolidated plan), from ANY seller — then
      // PARTITIONED by who sold them, so the columns sum to Total Achieved
      // with nothing counted twice:
      //   own (the owner personally) + team (their branch) + crossIn
      //   (sellers outside the branch) = total.
      // A TEAM target is the team's number, so achievement against it is what
      // THIS BRANCH delivered — plus revenue others closed on a product this
      // owner specifically owns (genuine cross-sell in).
      //
      // Splitting it this way matters because a company-wide ("All Products")
      // commitment matches every deal in the company. Judging the whole row
      // by "does any pair match" therefore gave every Line Manager the entire
      // company's closes — two managers with different teams showing the same
      // achieved figure. Cross-in is now drawn ONLY from product-specific
      // commitments, where "someone else sold my product" is meaningful.
      // The top of the sales line still gets everything, because its branch
      // IS the whole sales org.
      const productPairs = new Set([...pairs].filter(pr => !pr.endsWith("|All")));
      const branchDeals = pairs.size ? dealsFor(pairs, branchIds) : [];
      const crossInDeals = productPairs.size
        ? dealsFor(productPairs, null).filter(d => !branchIds.has(d.owner))
        : [];
      // Disjoint by construction: branchDeals are inside the branch,
      // crossInDeals explicitly outside it.
      const abpDeals = [...branchDeals, ...crossInDeals];
      const ownDeals  = branchDeals.filter(d => d.owner === m.id);
      const teamDeals = branchDeals.filter(d => d.owner !== m.id);
      // Origin overlay (informational — a subset of the partition above, NOT
      // an extra column to add): deals a non-sales department originated.
      const deptDeals = abpDeals.filter(d => d.origin !== "Direct Sales" && d.origin !== "Cross-Sell");

      // Contribution: what this branch closed across the whole portfolio,
      // and the slice of it that lands in OTHER owners' plans (cross-out).
      const soldDeals = dealsFor(teamPairs, branchIds);
      const soldIds = new Set(abpDeals.map(d => d.id));
      const crossOutDeals = soldDeals.filter(d => !soldIds.has(d.id));

      // Open pipeline on the owner's commitments (any seller), undated open
      // deals included — they are pipeline that just isn't quarter-booked yet.
      const pipeline = +openDeals
        .filter(d => pairs.size && (pairMatch(pairs, d.per, d.products) || !d.per))
        .reduce((acc, d) => acc + d.value, 0).toFixed(2);

      const achieved = sum(abpDeals);
      return {
        mgrId: m.id, role: m.role || "",
        consolidated,
        // Allocation view (rules 1-9): team target assigned from above, the
        // slice distributed to the team, and the automatically-derived
        // remainder that IS this manager's own individual number.
        teamTarget: a.teamTarget,
        allocated: a.allocated,
        individual: a.individual,
        noTeamTarget: a.noTeamTarget,
        overAllocated: a.overAllocated,
        balance: +(a.teamTarget - achieved).toFixed(2),
        products: c ? [...c.products] : [],
        verticals: c ? [...c.verticals] : [],
        companyWide: [...(c ? c.pairs : pairs)].some(pr => pr.endsWith("|All")),
        headcount: orgGraph.sellingCount(m.id),       // quota-carrying reports only
        achieved,
        own: sum(ownDeals), team: sum(teamDeals), crossIn: sum(crossInDeals),
        dept: sum(deptDeals),
        crossOut: sum(crossOutDeals),
        pipeline,
        wonDeals: abpDeals.length,
        deals: c ? c.deals : 0,
        teamSold: sum(soldDeals),
        pct: abpTarget > 0 ? Math.round((achieved / abpTarget) * 100) : null,
        gap: +(abpTarget - achieved).toFixed(2),
        target: abpTarget,
        drillDeals: abpDeals,           // powers click-through to the deals
        targetRows: c ? c.rows : [],    // commitments credited to THIS owner (goals editor)
      };
    });

    // Any target whose owner sits outside the sales roles stays visible, so
    // the ABP Target column can never silently under-sum the page total.
    const o = credited["__none"];
    if (o && o.target > 0) {
      const abpDeals = dealsFor(o.pairs, null);
      rows.push({
        mgrId: "__none", role: "", consolidated: false, products: [], verticals: [], companyWide: false,
        teamTarget: o.target, allocated: 0, individual: o.target,
        noTeamTarget: false, overAllocated: false,
        balance: +(o.target - sum(abpDeals)).toFixed(2),
        headcount: o.people.size, target: o.target, achieved: sum(abpDeals),
        own: 0, team: 0, crossIn: sum(abpDeals), dept: 0, crossOut: 0, pipeline: 0,
        wonDeals: abpDeals.length, deals: o.deals, teamSold: 0,
        pct: o.target > 0 ? Math.round((sum(abpDeals) / o.target) * 100) : null,
        gap: +(o.target - sum(abpDeals)).toFixed(2), drillDeals: abpDeals,
        targetRows: o.rows,
      });
    }
    // Top of the sales line first (it is the whole plan), then by size.
    return rows.sort((x, y) =>
      (y.consolidated ? 1 : 0) - (x.consolidated ? 1 : 0) ||
      y.teamTarget - x.teamTarget || y.teamSold - x.teamSold);
  }, [filtered, orgUsers, managers, ledgerScoped, openDeals, orgGraph, planAlloc]);

  // Company-level cross-sell = revenue that landed in an owner's plan from a
  // seller OUTSIDE that owner's branch. Summed over Line-Manager rows only —
  // the consolidation row and company-wide commitments match everything by
  // definition and would re-count every cross-sold deal.
  const crossSellTotal = +byManager
    .filter(r => r.mgrId !== "__none" && !r.consolidated && !r.companyWide)
    .reduce((acc, r) => acc + r.crossIn, 0).toFixed(2);

  // True while every Line Manager's commitment is "All Products". In that
  // state structural cross-sell is undefined (there is no product boundary to
  // cross), every owner's figures overlap the same deals, and the fix is in
  // the DATA — scope targets by product/vertical. The UI says so explicitly
  // rather than showing numbers that contradict each other.
  const allCompanyWide = byManager.length > 0 &&
    byManager.filter(r => r.mgrId !== "__none" && !r.consolidated && r.target > 0)
             .every(r => r.companyWide);

  // ── Hans portfolio ──
  // Per-product plan vs revenue from the live catalog. A deal carrying
  // several products is shown under each (breakdown view — the company totals
  // above stay deal-deduped). Cross-sell per product = revenue where the
  // seller's credited owner does not hold that product.
  const portfolio = useMemo(() => {
    const ownerProducts = {};   // creditOwnerId → Set(products)
    byManager.forEach(r => { if (r.mgrId !== "__none") ownerProducts[r.mgrId] = new Set(r.products); });
    const creditOwnerOf = (uid2) => { const m2 = orgGraph.creditOf(uid2); return m2 === "__none" ? null : m2; };
    return PRODUCTS.map(prod => {
      const target = +filtered.filter(t => t.product === prod.id)
        .reduce((acc, t) => acc + (Number(t.targetValue) || 0), 0).toFixed(2);
      const deals = ledgerScoped.filter(d => d.products.includes(prod.id));
      const revenue = +deals.reduce((acc, d) => acc + d.value, 0).toFixed(2);
      const crossSell = +deals.filter(d => {
        // Cross-sell needs a product boundary to cross. An owner whose
        // commitments are company-wide (empty product set) has no boundary,
        // so nothing their team sells is "cross" — the earlier version
        // treated the empty set as owning NOTHING and marked 100% of all
        // revenue as cross-sell.
        const own = ownerProducts[creditOwnerOf(d.owner)];
        return own && own.size > 0 ? !own.has(prod.id) : false;
      }).reduce((acc, d) => acc + d.value, 0).toFixed(2);
      const customers = new Set(deals.map(d => d.accountId).filter(Boolean)).size;
      return { id: prod.id, name: prod.name, target, revenue, crossSell,
        // The stack is direct + cross-sell = revenue, so the two segments
        // never double-count the same rupees.
        direct: +(revenue - crossSell).toFixed(2),
        customers, dealCount: deals.length };
    }).filter(prow => prow.target > 0 || prow.revenue > 0);
  }, [filtered, ledgerScoped, byManager, orgUsers, managers, orgGraph]);

  // ── Contribution by source ──
  // Won revenue in scope grouped by originating department, plus raw lead
  // counts by the same mapping so lead-generation effort is visible before
  // anything converts.
  const contribRows = useMemo(() => {
    const rows = Object.fromEntries(CONTRIB_SOURCES.map(src => [src, { source: src, revenue: 0, deals: 0, leads: 0, dealsList: [] }]));
    ledgerScoped.forEach(d => {
      const r = rows[d.origin] || rows["Other"];
      r.revenue = +(r.revenue + d.value).toFixed(2); r.deals += 1; r.dealsList.push(d);
    });
    (leads || []).forEach(l => {
      if (l.isDeleted) return;
      const dept = LEAD_SOURCE_DEPT[String(l.source || "").toLowerCase()] || "Direct Sales";
      (rows[dept] || rows["Other"]).leads += 1;
    });
    return Object.values(rows);
  }, [ledgerScoped, leads]);

  // Chart form of the same data: only sources that actually contributed,
  // biggest first, so the bars read as a ranking.
  const contribChart = useMemo(
    () => contribRows.filter(r => r.revenue > 0 || r.leads > 0 || r.deals > 0)
                     .sort((a, b) => b.revenue - a.revenue || b.leads - a.leads),
    [contribRows]);

  // presetUserId lets the per-owner goals editor open the form pre-filled.
  // Always called via an arrow fn — passing it straight to onClick would hand
  // it the click event as presetUserId.
  const openAdd = (presetUserId) => {
    setForm({ ...BLANK_TARGET, id: `tgt${uid()}`, period: periods[0] || "2026-Q1",
      userId: (typeof presetUserId === "string" && presetUserId) || currentUser || BLANK_TARGET.userId });
    setFormErrors({});
    setModal({ mode: "add" });
  };
  const openEdit = (t) => { setForm({ ...t }); setFormErrors({}); setModal({ mode: "edit" }); };
  // The checks shared with the paste box (utils/targetPaste.js).
  const checkCtx = {
    salesManagerOf: (id) => orgGraph.salesManagerOf(id),
    isOwnerRow: (id) => orgGraph.gridIds.has(id),
    userName,
    money: (n) => fmt.inr(n),
    productName: (id) => PROD_MAP[id]?.name || id,
  };
  const save = () => {
    // Required fields, one target per salesperson × period × product ×
    // vertical (the DB has the same partial unique index), and team-member
    // allocations within the manager's team target. All checked against ALL
    // live targets, not the filtered view.
    const errs = validateTarget(form, targets, checkCtx);
    if (hasErrors(errs)) { setFormErrors(errs); return; }
    const clean = sanitizeObj(form);
    if (modal.mode === "add") setTargets(p => [...p, { ...clean }]);
    else setTargets(p => p.map(t => t.id === clean.id ? { ...clean } : t));
    setModal(null); setFormErrors({});
  };
  const del = (id) => { setTargets(p => softDeleteById(p, id, currentUser)); setConfirm(null); };

  // Paste box: parse → plan against ALL targets → preview → apply the valid rows.
  const curPeriod = periodOf(today);
  const aiOn = isAiFeatureOn(aiConfig, "targetsAssistant");
  // Each chat gets a number; a reply that arrives after the box was closed,
  // reopened or started over belongs to an old chat and is dropped.
  const chatSeq = useRef(0);
  const openPaste = (mode) => { chatSeq.current += 1; setPaste({ mode, text: "", period: curPeriod, msgs: [], input: "", busy: false, err: "", aiChanges: [] }); };
  const pastePlan = useMemo(() => {
    if (!paste) return [];
    let rows;
    if (paste.mode === "ai") {
      if (!paste.aiChanges.length) return [];
      rows = aiChangesToRows(paste.aiChanges, { users: userOpts, products: PRODUCTS, verticals });
    } else {
      if (!paste.text.trim()) return [];
      rows = parseTargetText(paste.text, {
        users: userOpts.map(u => ({ id: u.id, name: u.name, email: u.email })),
        products: PRODUCTS, verticals, defaultPeriod: paste.period,
      });
    }
    let n = 0;
    return planTargetUpdates(rows, targets, { ...checkCtx, blank: BLANK_TARGET, newId: () => `tgt${uid()}${n++}` });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paste, targets, userOpts, verticals, orgGraph]);
  const pasteChanges = pastePlan.filter(r => r.status === "add" || r.status === "update");
  const applyPaste = () => {
    if (!canWrite || !pasteChanges.length) return;
    const updates = new Map(pasteChanges.filter(r => r.status === "update").map(r => [r.after.id, sanitizeObj(r.after)]));
    const adds = pasteChanges.filter(r => r.status === "add").map(r => sanitizeObj(r.after));
    setTargets(p => [...p.map(t => updates.get(t.id) || t), ...adds]);
    chatSeq.current += 1;
    setPaste(null);
  };
  // Ask AI: send the chat + what this user can see; nothing is saved until Apply.
  const sendAi = async () => {
    const text = (paste?.input || "").trim();
    if (!text || paste.busy) return;
    const msgs = [...paste.msgs, { role: "user", text }];
    const seq = chatSeq.current;
    setPaste(p => ({ ...p, msgs, input: "", busy: true, err: "" }));
    const context = {
      currentPeriod: curPeriod,
      people: userOpts.map(u => ({ id: u.id, name: u.name, role: u.role || "", reportsTo: u.reportsTo || "" })),
      products: PRODUCTS.map(p => ({ id: p.id, name: p.name })),
      verticals,
      targets: enriched.map(t => ({
        userId: t.userId, period: t.period, product: t.product || "All", vertical: t.vertical || "",
        targetValue: t.targetValue, targetDeals: t.targetDeals, targetCalls: t.targetCalls,
        achievedValue: t.achievedValue, achievedDeals: t.achievedDeals, achievedCalls: t.achievedCalls,
      })),
    };
    // Development only: window.__targetsAssistantMock lets the chat be tried without the AI service.
    const call = (import.meta.env.DEV && typeof window !== "undefined" && window.__targetsAssistantMock) || aiTargetsAssistant;
    let res;
    try { res = await call({ messages: msgs, context }); } catch (e) { res = { ok: false, error: e?.message }; }
    if (seq !== chatSeq.current) return;   // closed or started over meanwhile
    setPaste(p => !p ? p : res?.ok
      ? { ...p, busy: false, msgs: [...msgs, { role: "assistant", text: res.result?.reply || "Here are the changes." }],
          aiChanges: Array.isArray(res.result?.changes) ? res.result.changes : [] }
      : { ...p, busy: false, err: res?.error || "The assistant didn't answer. Please try again." });
  };

  const pctColor = (pct) => pct >= 100 ? "#22C55E" : pct >= 75 ? "#F59E0B" : pct >= 50 ? "#F97316" : "#EF4444";

  return (
    <div>
      <div className="pg-head">
        <div>
          <div className="pg-title">Target vs Achievement</div>
          <div className="pg-sub">
            {fmt.inr(totalTarget)} {companyTarget > 0 ? "company ABP" : "target"} · {fmt.inr(totalAchieved)} achieved · {overallPct}% · {fmt.inr(totalPipeline)} pipeline
          </div>
        </div>
        <div className="pg-actions">
          {/* Export resolves names from LIVE users (CSV_COLS' static TEAM_MAP
              left real Supabase users blank) and includes the line manager. */}
          <button className="btn btn-sec" onClick={() => exportCSV(filtered, [
            { label: "Salesperson", accessor: t => userName(t.userId) },
            { label: "Line Manager", accessor: t => managerOf(t.userId) },
            ...CSV_COLS.slice(1),
          ], "targets")}><Download size={14}/>Export</button>
          {canWrite && aiOn && <button className="btn btn-sec" onClick={() => openPaste("ai")}
            title="Describe target changes in a chat; check the preview, then Apply"><Sparkles size={14}/>Ask AI</button>}
          {canWrite && <button className="btn btn-sec" onClick={() => openPaste("text")}
            title="Paste rows from Excel, or type targets one per line"><ClipboardPaste size={14}/>Paste or type</button>}
          {canWrite && <button className="btn btn-primary" onClick={() => openAdd()}><Plus size={14}/>Add Target</button>}
        </div>
      </div>

      {/* KPI Cards — company ABP is the plan, not the sum of its allocations */}
      <div className="kpi-grid" style={{display:"grid",gridTemplateColumns:"repeat(6,1fr)",gap:12,marginBottom:16}}>
        <div className="kpi">
          <div className="kpi-label">Company ABP</div>
          <div className="kpi-val">{fmt.inr(totalTarget)}</div>
          {companyTarget > 0 && (
            <div className="kpi-sub" title="The plan assigned to the top of the sales line. Team targets beneath are allocations OF it, never additions to it.">
              {fmt.inr(allocatedTarget)} allocated · {fmt.inr(companyIndividual)} unallocated
            </div>
          )}
        </div>
        <div className="kpi">
          <div className="kpi-label">Achieved</div>
          <div className="kpi-val" style={{color:pctColor(+overallPct)}}>{fmt.inr(totalAchieved)}</div>
          <div className="kpi-sub"><span style={{color:pctColor(+overallPct),fontWeight:700}}>{overallPct}%</span> of target · each deal counted once</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Gap</div>
          <div className="kpi-val" style={{color: totalGap > 0 ? "var(--red)" : "var(--green)"}}>{fmt.inr(Math.abs(totalGap))}</div>
          {totalGap < 0 && <div className="kpi-sub">ahead of plan</div>}
        </div>
        <div className="kpi">
          <div className="kpi-label">Pipeline</div>
          <div className="kpi-val" style={{color:"var(--brand)"}}>{fmt.inr(totalPipeline)}</div>
          <div className="kpi-sub">{totalGap > 0
            ? (totalPipeline >= totalGap
                ? `covers the remaining gap ${(totalPipeline / totalGap).toFixed(1)}×`
                : `${Math.round((totalPipeline / totalGap) * 100)}% of remaining gap`)
            : "open deals in scope"}</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Cross-sell</div>
          <div className="kpi-val" style={{color:"#7C3AED"}}>{fmt.inr(crossSellTotal)}</div>
          <div className="kpi-sub">
            {crossSellTotal > 0 && totalAchieved > 0
              ? `${Math.round((crossSellTotal / totalAchieved) * 100)}% of achieved`
              : allCompanyWide
                ? "needs product-scoped targets"
                : "sold outside own line"}
          </div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Deals</div>
          <div className="kpi-val">{totalAchievedDeals}/{totalTargetDeals}</div>
          <div className="kpi-sub">{winRate !== null ? `${winRate}% win rate` : "no closed deals in scope"}</div>
        </div>
      </div>

      {/* Chart — grouping switches between the plan's four axes; achievement
          is deduped per group via the ledger. Bar width scales with count so
          two records don't float in an empty chart. */}
      {chartData.length > 0 && (
        <div className="card" style={{marginBottom:16}}>
          <div className="card-title" style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
            Target vs Achievement (₹L)
            <div style={{marginLeft:"auto",display:"flex",gap:0,border:"1.5px solid var(--border)",borderRadius:6,overflow:"hidden"}}>
              {[["salesperson","Salesperson"],["manager","Line Manager"],["product","Product"],["vertical","Vertical"]].map(([k,label]) => (
                <button key={k} onClick={() => setGroupBy(k)}
                  style={{fontSize:11,padding:"4px 10px",fontWeight:600,cursor:"pointer",border:"none",
                    background: groupBy === k ? "var(--brand)" : "#fff", color: groupBy === k ? "#fff" : "var(--text2)"}}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <ResponsiveContainer width="100%" height={Math.max(180, Math.min(260, 120 + chartData.length * 18))}>
            <BarChart data={chartData} barGap={4} barCategoryGap="22%" maxBarSize={44}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)"/>
              <XAxis dataKey="name" tick={{fontSize:11}} tickLine={false}/>
              <YAxis tick={{fontSize:11}} tickLine={false} axisLine={false}/>
              <Tooltip contentStyle={{borderRadius:8,fontSize:12}} content={({active, payload, label}) => {
                if (!active || !payload?.length) return null;
                const d = payload[0].payload;
                return (
                  <div style={{background:"#fff",border:"1px solid var(--border)",borderRadius:8,padding:"8px 12px",fontSize:12,boxShadow:"0 4px 12px rgba(0,0,0,0.08)"}}>
                    <div style={{fontWeight:700,marginBottom:4}}>{label}</div>
                    <div>Target <b>{fmt.inr(d.target)}</b></div>
                    <div>Achieved <b style={{color:pctColor(d.pct ?? 0)}}>{fmt.inr(d.achieved)}</b></div>
                    {d.pct !== null && <div>Attainment <b>{d.pct}%</b></div>}
                    <div>Gap <b>{fmt.inr(Math.abs(d.gap))}{d.gap < 0 ? " ahead" : ""}</b></div>
                    <div>Deals won <b>{d.deals}</b></div>
                  </div>
                );
              }}/>
              <Legend wrapperStyle={{fontSize:12}}/>
              <Bar dataKey="target" name="Target" fill="#94A3B8" radius={[4,4,0,0]}/>
              <Bar dataKey="achieved" name="Achieved" fill="var(--brand)" radius={[4,4,0,0]}/>
            </BarChart>
          </ResponsiveContainer>
          {groupBy === "product" && <div style={{fontSize:10.5,color:"var(--text3)",marginTop:4}}>A deal carrying several products appears in each of its products — a breakdown view, not a sum.</div>}
        </div>
      )}

      {/* ── ABP / AOP rollup ── accountability vs contribution ── */}
      {byManager.length > 0 && (
        <div className="card" style={{padding:0, marginBottom:16}}>
          <div style={{padding:"10px 14px", borderBottom:"1px solid var(--border)", fontSize:13, fontWeight:700, color:"var(--text1)", display:"flex", alignItems:"center", gap:8, flexWrap:"wrap"}}>
            <Users size={15} style={{color:"var(--brand)"}}/> ABP / AOP by owner
            <span style={{fontSize:11, fontWeight:400, color:"var(--text3)"}}>
              one hierarchy · clear ownership · multiple contributors · no double counting — reflects the filters below
            </span>
          </div>
          <div style={{overflowX:"auto"}}>
            <table className="tbl" style={{minWidth:1150}}>
              <thead>
                <tr>
                  <th>Owner</th>
                  <th>Role</th>
                  <th>Vertical / Products</th>
                  <th style={{textAlign:"right"}} title="Quota-carrying people in this branch — support engineers report here too but don't count toward selling capacity">Team</th>
                  <th style={{textAlign:"right"}} title="The complete team target assigned to this manager from above. Allocations beneath are carved OUT of it, never added to it.">Team Target</th>
                  <th style={{textAlign:"right"}} title="Sum of the individual targets distributed to this manager's team">Allocated</th>
                  <th style={{textAlign:"right"}} title="Team Target minus Allocated — automatically this manager's own individual number. It falls as team allocations rise and rises as they fall.">Mgr Individual</th>
                  <th style={{textAlign:"right"}} title="Deals the owner closed personally">Own</th>
                  <th style={{textAlign:"right"}} title="Deals the owner's branch closed (excluding the owner)">Team</th>
                  <th style={{textAlign:"right"}} title="Deals sellers OUTSIDE this branch closed into this plan">Cross-in</th>
                  <th style={{textAlign:"right"}} title="Own + Team + Cross-in — every deal counted once. Click to see the deals.">Team Achieved</th>
                  <th>Attainment</th>
                  <th style={{textAlign:"right"}} title="Team Target minus Team Achieved — what is still to be brought in">Balance</th>
                  <th style={{textAlign:"right"}} title="Revenue this branch closed into OTHER owners' plans">Cross-out</th>
                  <th style={{textAlign:"right"}} title="Of Total Achieved, deals originated by a non-sales department (Marketing, Pre-Sales, Customer Success, Partner, Operations). A subset of the partition, not an addition.">via Depts</th>
                  <th style={{textAlign:"right"}}>Pipeline</th>
                  <th style={{textAlign:"right"}}>Deals (T/A)</th>
                  {canWrite && <th></th>}
                </tr>
              </thead>
              <tbody>
                {byManager.map(r => (
                  <tr key={r.mgrId}>
                    <td style={{fontWeight:600, cursor: r.mgrId !== "__none" ? "pointer" : "default"}}
                      onClick={() => r.mgrId !== "__none" && setTeamF(teamF === r.mgrId ? "All" : r.mgrId)}
                      title={r.mgrId !== "__none" ? "Click to filter the page to this team" : ""}>
                      {r.mgrId === "__none" ? <span style={{color:"var(--text3)"}}>— Outside sales roles —</span> : userName(r.mgrId)}
                    </td>
                    <td style={{fontSize:11, color:"var(--text3)"}}>{(r.role || "").replace(/_/g," ") || "—"}</td>
                    <td style={{fontSize:11}}>
                      {r.products.length === 0 && r.verticals.length === 0 && !r.companyWide && <span style={{color:"var(--text3)"}}>—</span>}
                      {r.consolidated && <span style={{fontSize:10, fontWeight:700, padding:"2px 7px", borderRadius:4, color:"#0F766E", background:"#0D948818", marginRight:4}} title="This row is the whole plan: own commitments plus every allocation beneath, each counted once. Don't add the rows below to it.">Consolidated</span>}
                      {!r.consolidated && r.companyWide && <span style={{fontSize:10, fontWeight:700, padding:"2px 7px", borderRadius:4, color:"#0F766E", background:"#0D948818", marginRight:4}}>Company-wide</span>}
                      {r.verticals.map(v => (
                        <span key={v} style={{fontSize:10, fontWeight:700, padding:"2px 7px", borderRadius:4, color:"#9333EA", background:"#9333EA15", marginRight:4}}>{v}</span>
                      ))}
                      {r.products.map(pid => (
                        <span key={pid} style={{fontSize:10, fontWeight:700, padding:"2px 7px", borderRadius:4, color:"#1E40AF", background:"#1E40AF18", marginRight:4}}>
                          {PROD_MAP[pid]?.name || pid}
                        </span>
                      ))}
                    </td>
                    <td style={{textAlign:"right", fontSize:12, color:"var(--text3)"}}>{r.headcount || "—"}</td>
                    <td style={{textAlign:"right", fontFamily:"'Outfit',sans-serif", fontWeight:700}}>
                      {fmt.inr(r.teamTarget)}
                      {r.noTeamTarget && r.teamTarget > 0 && (
                        <span title="No team target has been assigned to this manager, so the sum of their team's allocations is shown. Assign one to make the split explicit." style={{marginLeft:4, fontSize:9, fontWeight:700, padding:"1px 5px", borderRadius:4, color:"#92400E", background:"#F59E0B22"}}>implied</span>
                      )}
                    </td>
                    <td style={{textAlign:"right", fontSize:12, color: r.overAllocated ? "var(--red)" : "var(--text2)"}}>
                      {r.allocated ? fmt.inr(r.allocated) : <span style={{color:"var(--text3)"}}>—</span>}
                      {r.overAllocated && <span title="Team allocations exceed the assigned team target" style={{marginLeft:3}}>⚠</span>}
                    </td>
                    <td style={{textAlign:"right", fontFamily:"'Outfit',sans-serif", fontWeight:700, color: r.individual < 0 ? "var(--red)" : "var(--text1)"}}>
                      {r.teamTarget || r.allocated ? fmt.inr(r.individual) : <span style={{color:"var(--text3)"}}>—</span>}
                    </td>
                    <td style={{textAlign:"right", fontSize:12}}>{r.own ? fmt.inr(r.own) : <span style={{color:"var(--text3)"}}>—</span>}</td>
                    <td style={{textAlign:"right", fontSize:12}}>{r.team ? fmt.inr(r.team) : <span style={{color:"var(--text3)"}}>—</span>}</td>
                    <td style={{textAlign:"right", fontSize:12, color: r.companyWide && !r.consolidated ? "var(--text3)" : "#7C3AED"}}
                      title={r.companyWide && !r.consolidated ? "This commitment spans all products, so \"cross\" has no boundary — these are simply deals closed by sellers outside the branch. Scope the target by product/vertical for true cross-sell." : undefined}>
                      {r.crossIn ? fmt.inr(r.crossIn) : <span style={{color:"var(--text3)"}}>—</span>}{r.companyWide && !r.consolidated && r.crossIn ? " *" : ""}</td>
                    <td style={{textAlign:"right", fontFamily:"'Outfit',sans-serif", fontWeight:700, color:pctColor(r.pct ?? 0), cursor: r.drillDeals.length ? "pointer" : "default", textDecoration: r.drillDeals.length ? "underline dotted" : "none"}}
                      onClick={(e) => { e.stopPropagation(); if (r.drillDeals.length) setDrill({ title: `${r.mgrId === "__none" ? "Outside sales roles" : userName(r.mgrId)} — ${fmt.inr(r.achieved)} achieved`, deals: r.drillDeals }); }}
                      title={r.drillDeals.length ? "Click to see the contributing deals" : ""}>
                      {fmt.inr(r.achieved)}
                    </td>
                    <td>
                      {r.pct === null ? <span style={{color:"var(--text3)", fontSize:11}}>no target</span> : (
                        <div style={{display:"flex", alignItems:"center", gap:8}}>
                          <div style={{width:54, height:6, background:"#E2E8F0", borderRadius:3, overflow:"hidden"}}>
                            <div style={{width:`${Math.min(r.pct,100)}%`, height:"100%", background:pctColor(r.pct), borderRadius:3}}/>
                          </div>
                          <span style={{fontSize:12, fontWeight:700, color:pctColor(r.pct)}}>{r.pct}%</span>
                        </div>
                      )}
                    </td>
                    <td style={{textAlign:"right", fontFamily:"'Outfit',sans-serif", fontSize:12, fontWeight:700, color: r.balance > 0 ? "var(--red)" : "var(--green)"}}>
                      {r.teamTarget ? fmt.inr(Math.abs(r.balance)) : <span style={{color:"var(--text3)"}}>—</span>}
                      {r.teamTarget > 0 && r.balance < 0 && <span style={{fontSize:9, marginLeft:3}}>over</span>}
                    </td>
                    <td style={{textAlign:"right", fontSize:12, color: r.companyWide && !r.consolidated ? "var(--text3)" : "#0D9488"}}>{r.crossOut ? fmt.inr(r.crossOut) : <span style={{color:"var(--text3)"}}>—</span>}</td>
                    <td style={{textAlign:"right", fontSize:12, color:"var(--text3)"}}>{r.dept ? fmt.inr(r.dept) : "—"}</td>
                    <td style={{textAlign:"right", fontSize:12, color:"var(--brand)"}}>{r.pipeline ? fmt.inr(r.pipeline) : <span style={{color:"var(--text3)"}}>—</span>}</td>
                    <td style={{textAlign:"right", fontSize:12, color:"var(--text3)"}}>{r.deals}/{r.wonDeals}</td>
                    {canWrite && (
                      <td style={{textAlign:"right"}}>
                        {r.mgrId !== "__none" && (
                          <button className="icon-btn" aria-label="Edit goals" title="View and edit this owner's goals"
                            onClick={() => setGoalsFor(r.mgrId)}><Edit2 size={14}/></button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{padding:"8px 14px", fontSize:11, color:"var(--text3)", borderTop:"1px solid var(--border)"}}>
            A target assigned to a manager is their <b>complete team target</b>; the targets beneath are carved out of it. So <b>Allocated + Mgr Individual = Team Target</b> on every row, and the <b>Team Target column must not be summed down</b> — the top row already contains every allocation below it. Give a team member more and that manager's individual number falls automatically; take it away and it rises. Per row, <b>Own + Team + Cross-in = Team Achieved</b> (a partition, every deal counted once); <b>Cross-out</b> and <b>via Depts</b> are informational overlays.
          </div>
        </div>
      )}

      {/* ── Hans portfolio ── per-product plan vs revenue.
          Horizontal bars because there are up to eleven products with long
          names. Target is the de-emphasis gray (context); revenue is the
          brand hue and is STACKED into direct + cross-sell, because
          cross-sell is a part OF revenue — showing it as a third sibling bar
          would double-represent the same rupees. Renders from the LIVE
          product catalog, so adding products in Masters makes them appear. */}
      {portfolio.length > 0 && (
        <div className="card" style={{padding:0, marginBottom:16}}>
          <div style={{padding:"10px 14px", borderBottom:"1px solid var(--border)", fontSize:13, fontWeight:700, color:"var(--text1)", display:"flex", alignItems:"center", gap:8, flexWrap:"wrap"}}>
            <Package size={15} style={{color:"var(--brand)"}}/> Hans portfolio
            <span style={{fontSize:11, fontWeight:400, color:"var(--text3)"}}>target vs revenue by product · click a bar to focus the page on it · a multi-product deal appears under each of its products</span>
          </div>
          <div style={{padding:"12px 14px 4px"}}>
            <ResponsiveContainer width="100%" height={Math.max(140, portfolio.length * 38 + 30)}>
              <BarChart data={portfolio} layout="vertical" barGap={2}
                margin={{top:0, right:64, left:8, bottom:0}}>
                <CartesianGrid horizontal={false} stroke="var(--border)"/>
                <XAxis type="number" tick={{fontSize:11, fill:"var(--text3)"}} tickLine={false} axisLine={false}
                  tickFormatter={v => fmt.lakh(v)}/>
                <YAxis type="category" dataKey="name" width={92} tick={{fontSize:11.5, fill:"var(--text2)"}}
                  tickLine={false} axisLine={false}/>
                <Tooltip cursor={{fill:"var(--s2)"}} content={({active, payload}) => {
                  if (!active || !payload?.length) return null;
                  const d = payload[0].payload;
                  const pct = d.target > 0 ? Math.round((d.revenue / d.target) * 100) : null;
                  return (
                    <div style={{background:"#fff",border:"1px solid var(--border)",borderRadius:8,padding:"8px 12px",fontSize:12,boxShadow:"0 4px 12px rgba(0,0,0,0.08)"}}>
                      <div style={{fontWeight:700,marginBottom:4}}>{d.name}</div>
                      <div>Target <b>{d.target ? fmt.inr(d.target) : "none set"}</b></div>
                      <div>Revenue <b>{fmt.inr(d.revenue)}</b>{pct !== null && <> · <b style={{color:pctColor(pct)}}>{pct}%</b></>}</div>
                      <div>Cross-sell <b style={{color:"#7C3AED"}}>{d.crossSell ? fmt.inr(d.crossSell) : "—"}</b>{d.revenue > 0 && d.crossSell > 0 ? ` (${Math.round((d.crossSell / d.revenue) * 100)}% of revenue)` : ""}</div>
                      <div style={{color:"var(--text3)",marginTop:2}}>{d.customers} customer{d.customers === 1 ? "" : "s"} · {d.dealCount} deal{d.dealCount === 1 ? "" : "s"}</div>
                    </div>
                  );
                }}/>
                <Legend wrapperStyle={{fontSize:11.5}} iconSize={9}/>
                {/* Target is context, not a peer series — de-emphasis gray, and
                    directly labelled because that gray sits under 3:1 on this
                    surface. */}
                <Bar dataKey="target" name="Target" fill="#94A3B8" radius={[0,4,4,0]} barSize={9} isAnimationActive={false}
                  onClick={(d) => d && setProductF(productF === d.id ? "All" : d.id)} cursor="pointer">
                  <LabelList dataKey="target" position="right" offset={6}
                    formatter={v => v ? fmt.inr(v) : ""} style={{fontSize:10, fill:"var(--text3)"}}/>
                </Bar>
                <Bar dataKey="direct" name="Revenue" stackId="rev" fill="var(--brand)" barSize={9} isAnimationActive={false}
                  onClick={(d) => d && setProductF(productF === d.id ? "All" : d.id)} cursor="pointer"/>
                <Bar dataKey="crossSell" name="of which cross-sell" stackId="rev" fill="#7C3AED" radius={[0,4,4,0]} barSize={9} isAnimationActive={false}
                  onClick={(d) => d && setProductF(productF === d.id ? "All" : d.id)} cursor="pointer">
                  <LabelList dataKey="revenue" position="right" offset={6}
                    formatter={v => v ? fmt.inr(v) : ""} style={{fontSize:10, fill:"var(--text2)", fontWeight:700}}/>
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* ── Contribution by source ── which department originated the business.
          One series, so one hue for every bar and no legend — colouring each
          bar darker-where-bigger would double-encode length as hue on
          categories that have no natural order. Derived from data the CRM
          already captures (campaign source, opp source, linked lead source). */}
      {contribChart.length > 0 && (
        <div className="card" style={{padding:0, marginBottom:16}}>
          <div style={{padding:"10px 14px", borderBottom:"1px solid var(--border)", fontSize:13, fontWeight:700, color:"var(--text1)", display:"flex", alignItems:"center", gap:8, flexWrap:"wrap"}}>
            <GitBranch size={15} style={{color:"var(--brand)"}}/> Contribution by source
            <span style={{fontSize:11, fontWeight:400, color:"var(--text3)"}}>won revenue by originating department · click a bar for its deals</span>
          </div>
          <div style={{padding:"12px 14px 4px"}}>
            <ResponsiveContainer width="100%" height={Math.max(120, contribChart.length * 34 + 20)}>
              <BarChart data={contribChart} layout="vertical"
                margin={{top:0, right:96, left:8, bottom:0}}>
                <CartesianGrid horizontal={false} stroke="var(--border)"/>
                <XAxis type="number" tick={{fontSize:11, fill:"var(--text3)"}} tickLine={false} axisLine={false}
                  tickFormatter={v => fmt.lakh(v)}/>
                <YAxis type="category" dataKey="source" width={116} tick={{fontSize:11.5, fill:"var(--text2)"}}
                  tickLine={false} axisLine={false}/>
                <Tooltip cursor={{fill:"var(--s2)"}} content={({active, payload}) => {
                  if (!active || !payload?.length) return null;
                  const d = payload[0].payload;
                  return (
                    <div style={{background:"#fff",border:"1px solid var(--border)",borderRadius:8,padding:"8px 12px",fontSize:12,boxShadow:"0 4px 12px rgba(0,0,0,0.08)"}}>
                      <div style={{fontWeight:700,marginBottom:4}}>{d.source}</div>
                      <div>Revenue <b>{fmt.inr(d.revenue)}</b>{totalAchieved > 0 && d.revenue > 0 ? ` · ${Math.round((d.revenue / totalAchieved) * 100)}% of achieved` : ""}</div>
                      <div style={{color:"var(--text3)",marginTop:2}}>{d.deals} deal{d.deals === 1 ? "" : "s"} won{d.leads ? ` · ${d.leads} lead${d.leads === 1 ? "" : "s"} generated` : ""}</div>
                      {d.dealsList.length > 0 && <div style={{color:"var(--text3)",marginTop:2,fontStyle:"italic"}}>click for the deals</div>}
                    </div>
                  );
                }}/>
                <Bar dataKey="revenue" name="Revenue" fill="var(--brand)" radius={[0,4,4,0]} barSize={14} isAnimationActive={false}
                  cursor="pointer"
                  onClick={(d) => d?.dealsList?.length && setDrill({ title: `${d.source} — ${fmt.inr(d.revenue)} originated`, deals: d.dealsList })}>
                  <LabelList position="right" offset={6} style={{fontSize:10, fill:"var(--text2)"}}
                    content={({x, y, width, height, index}) => {
                      const d = contribChart[index];
                      if (!d) return null;
                      const parts = [d.revenue ? fmt.inr(d.revenue) : "—"];
                      if (d.leads) parts.push(`${d.leads} lead${d.leads === 1 ? "" : "s"}`);
                      return (
                        <text x={x + width + 6} y={y + height / 2} dy={4}
                          style={{fontSize:10, fill:"var(--text2)"}}>{parts.join(" · ")}</text>
                      );
                    }}/>
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Data-quality notices — these distort attainment, so say so rather
          than letting the numbers quietly disagree with the pipeline. */}
      {(dupKeys.size > 0 || overlapCount > 0 || undatedWon > 0 || allCompanyWide || orgGraph.discoveredHead) && (
        <div style={{marginBottom:12, padding:"10px 14px", borderRadius:8, border:"1px solid #F59E0B55", background:"#FFFBEB", fontSize:12, color:"#92400E", display:"flex", flexDirection:"column", gap:4}}>
          {dupKeys.size > 0 && (
            <div><b>{dupKeys.size} duplicate commitment{dupKeys.size === 1 ? "" : "s"}</b> — the same salesperson, period and product appears on more than one row (marked <b>duplicate</b> below). Each row claims the same won deals, so per-row attainment is inflated. Keep one and delete the rest.</div>
          )}
          {overlapCount > 0 && (
            <div><b>{overlapCount} overlapping commitment{overlapCount === 1 ? "" : "s"}</b> — someone holds a company-wide target and a product target for the same period, so that product's deals count toward both rows.</div>
          )}
          {orgGraph.discoveredHead && (
            <div><b>{userName(orgGraph.discoveredHead.id)} heads the sales line but their role is "{String(orgGraph.discoveredHead.role || "").replace(/_/g," ")}"</b> — the Line Managers report to them, so they're treated as the plan owner here. Set their role to VP Sales &amp; Marketing (or Director) in Team &amp; Users so the hierarchy is explicit rather than inferred.</div>
          )}
          {allCompanyWide && (
            <div><b>Targets aren't product-scoped</b> — every Line Manager's commitment is "All Products", so their figures all match the same deals (marked *), cross-sell reads zero, and the portfolio strip has no per-product targets. Edit each target and set its Product / Vertical to give ownership a boundary.</div>
          )}
          {undatedWon > 0 && (
            <div><b>{undatedWon} won deal{undatedWon === 1 ? "" : "s"} with no close date</b> — they can't be booked to a quarter and are missing from every figure here. Set a close date on the deal to include them.</div>
          )}
          <div style={{color:"#B45309"}}>The cards above already count each won deal once, so they stay correct regardless.</div>
        </div>
      )}

      <div className="filter-bar" style={{flexWrap:"wrap"}}>
        {fys.length > 1 && (
          <select className="filter-select" value={fyF} onChange={e => { setFyF(e.target.value); setPeriodF("All"); }} title="Financial year (Apr–Mar)">
            <option value="All">All FYs</option>
            {fys.map(y => <option key={y} value={y}>FY {y}–{String(Number(y) + 1).slice(2)}</option>)}
          </select>
        )}
        <select className="filter-select" value={periodF} onChange={e => setPeriodF(e.target.value)} title="Annual = every quarter of the FY in scope">
          <option value="All">{fyF !== "All" ? "Annual" : "All Periods"}</option>
          {periods.filter(pr => fyF === "All" || fyOf(pr) === fyF).map(pr => <option key={pr}>{pr}</option>)}
        </select>
        {/* Product focus — surfaces the product-specific targets that drive
            per-LOB attainment on Reports → LOB Analysis. */}
        <select className="filter-select" value={productF} onChange={e => setProductF(e.target.value)}
          title="Filter by the target's product focus">
          <option value="All">Any Product Focus</option>
          <option value="__company">— Company-wide (All Products) —</option>
          {PRODUCTS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {managers.length > 0 && (
          <select className="filter-select" value={teamF} onChange={e => setTeamF(e.target.value)}
            title="Roll up to one line manager's team (manager + all their reports)">
            <option value="All">All Teams</option>
            {managers.map(m => <option key={m.id} value={m.id}>{m.name}'s team</option>)}
          </select>
        )}
        <select className="filter-select" value={verticalF} onChange={e => setVerticalF(e.target.value)} title="Business vertical of the target">
          <option value="All">All Verticals</option>
          {verticals.map(v => <option key={v}>{v}</option>)}
        </select>
        <select className="filter-select" value={salesF} onChange={e => setSalesF(e.target.value)} title="One salesperson's targets">
          <option value="All">All Salespeople</option>
          {userOpts.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
        <select className="filter-select" value={typeF} onChange={e => setTypeF(e.target.value)} title="Company = plan-tier company-wide · Product/Vertical = scoped · Individual = team member's allocation">
          <option value="All">All Target Types</option>
          <option>Company</option>
          <option>Vertical</option>
          <option>Product</option>
          <option>Individual</option>
        </select>
        <select className="filter-select" value={sourceF} onChange={e => setSourceF(e.target.value)} title="Restrict achievement to deals a given department originated">
          <option value="All">Any Source</option>
          {CONTRIB_SOURCES.map(src => <option key={src}>{src}</option>)}
        </select>
        {(fyF !== "All" || periodF !== "All" || productF !== "All" || teamF !== "All" || verticalF !== "All" || salesF !== "All" || typeF !== "All" || sourceF !== "All") && (
          <button className="btn btn-sec btn-xs" onClick={() => { setFyF("All"); setPeriodF("All"); setProductF("All"); setTeamF("All"); setVerticalF("All"); setSalesF("All"); setTypeF("All"); setSourceF("All"); }}>Clear</button>
        )}
      </div>

      <div className="card" style={{padding:0}}>
        {filtered.length === 0 ? (
          <Empty icon={<Target size={22}/>} title="No targets set" sub="Define targets for your sales team.">
            <button className="btn btn-primary" style={{marginTop:12}} onClick={() => openAdd()}><Plus size={14}/>Add First Target</button>
          </Empty>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Salesperson</th>
                <th>Line Manager</th>
                <th>Period</th>
                <th>Vertical</th>
                <th>Product</th>
                <th style={{textAlign:"right"}}>Target</th>
                <th style={{textAlign:"right"}}>Achieved</th>
                <th>Achievement</th>
                <th style={{textAlign:"right"}}>Gap</th>
                <th style={{textAlign:"right"}} title="This salesperson's open deals matching the target's period and product">Pipeline</th>
                <th>Deals (T/A)</th>
                <th>Calls (T/A)</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {pg.paged.map(t => {
                const pct = t.targetValue > 0 ? ((t.achievedValue / t.targetValue) * 100).toFixed(0) : 0;
                const dealPct = t.targetDeals > 0 ? ((t.achievedDeals / t.targetDeals) * 100).toFixed(0) : 0;
                return (
                  <tr key={t.id}>
                    <td>
                      <UserPill uid={t.userId}/>
                      {dupKeys.has(keyOf(t)) && (
                        <span title="Another target covers the same salesperson, period and product. Both claim the same won deals."
                          style={{marginLeft:6, fontSize:9, fontWeight:700, padding:"1px 6px", borderRadius:4, color:"#92400E", background:"#F59E0B22", verticalAlign:"middle"}}>
                          duplicate
                        </span>
                      )}
                    </td>
                    <td style={{fontSize:12,color:"var(--text3)"}}>{managerOf(t.userId) || "—"}</td>
                    <td style={{fontSize:12.5,fontWeight:600}}>{t.period}</td>
                    <td style={{fontSize:11,color:"var(--text3)"}}>{t.vertical || "—"}</td>
                    <td style={{fontSize:12}}>
                      {t.product === "All" || !t.product
                        ? <span style={{color:"var(--text3)"}}>All Products</span>
                        : <span style={{fontSize:11,fontWeight:700,padding:"2px 8px",borderRadius:4,color:"#1E40AF",background:"#1E40AF18"}}>{PROD_MAP[t.product]?.name || t.product}</span>}
                    </td>
                    <td style={{textAlign:"right",fontFamily:"'Outfit',sans-serif",fontWeight:700}}>{fmt.inr(t.targetValue)}</td>
                    <td style={{textAlign:"right",fontFamily:"'Outfit',sans-serif",color:pctColor(+pct)}}>{fmt.inr(t.achievedValue)}</td>
                    <td>
                      <div style={{display:"flex",alignItems:"center",gap:8}}>
                        <div style={{width:60,height:6,background:"#E2E8F0",borderRadius:3,overflow:"hidden"}}>
                          <div style={{width:`${Math.min(pct,100)}%`,height:"100%",background:pctColor(+pct),borderRadius:3}}/>
                        </div>
                        <span style={{fontSize:12,fontWeight:700,color:pctColor(+pct)}}>{pct}%</span>
                        {+pct >= 100 ? <TrendingUp size={13} style={{color:"#22C55E"}}/> : <TrendingDown size={13} style={{color:pctColor(+pct)}}/>}
                      </div>
                    </td>
                    <td style={{textAlign:"right",fontSize:12,color:(t.targetValue - t.achievedValue) > 0 ? "var(--red)" : "var(--green)"}}>{fmt.inr(Math.abs(+(t.targetValue - t.achievedValue).toFixed(2)))}</td>
                    <td style={{textAlign:"right",fontSize:12,color:"var(--brand)"}}>{(() => {
                      const pv = +openDeals.filter(d => d.owner === t.userId && (d.per === t.period || !d.per) && prodMatches(t.product, d.products)).reduce((acc, d) => acc + d.value, 0).toFixed(2);
                      return pv ? fmt.inr(pv) : <span style={{color:"var(--text3)"}}>—</span>;
                    })()}</td>
                    <td style={{fontSize:12,color:"var(--text3)"}}>{t.targetDeals}/{t.achievedDeals} <span style={{fontSize:10}}>({dealPct}%)</span></td>
                    <td style={{fontSize:12,color:"var(--text3)"}}>{t.targetCalls}/{t.achievedCalls}</td>
                    <td>
                      <div style={{display:"flex",gap:4}}>
                        {canWrite && <button className="icon-btn" aria-label="Edit" onClick={() => openEdit(t)}><Edit2 size={14}/></button>}
                        {canDelete && <button className="icon-btn" aria-label="Delete" onClick={() => setConfirm(t.id)}><Trash2 size={14}/></button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {filtered.length > 0 && <Pagination {...pg}/>}
      </div>

      {paste && (
        <Modal title={paste.mode === "ai" ? "Update targets by chatting with AI" : "Update targets by paste or text"} onClose={() => { chatSeq.current += 1; setPaste(null); }} lg
          footer={<>
            <button className="btn btn-sec" onClick={() => { chatSeq.current += 1; setPaste(null); }}>Cancel</button>
            <button className="btn btn-primary" disabled={!pasteChanges.length} onClick={applyPaste}>
              <Check size={14}/>{pasteChanges.length ? `Apply ${pasteChanges.length} change${pasteChanges.length > 1 ? "s" : ""}` : "Apply"}
            </button>
          </>}>
          {aiOn && (
            <div style={{display:"flex",gap:6,marginBottom:10}}>
              {[["text","Paste or type"],["ai","Ask AI"]].map(([m, label]) => (
                <button key={m} className={`btn btn-sm ${paste.mode === m ? "btn-primary" : "btn-sec"}`}
                  onClick={() => setPaste(p => ({ ...p, mode: m }))}>{m === "ai" ? <Sparkles size={13}/> : <ClipboardPaste size={13}/>}{label}</button>
              ))}
            </div>
          )}
          {paste.mode === "ai" ? (
            <div style={{marginBottom:10}}>
              <div style={{fontSize:12,color:"var(--text2)",lineHeight:1.55,marginBottom:8}}>
                Describe the change, for example <i>"Q4 targets for my team: 10% more than their Q3 achievement"</i> or <i>"Split 60L equally across Manoj's team for Q4"</i>.
                The assistant proposes the changes below; each is checked like the Add Target form, and nothing is saved until you press Apply.
              </div>
              <div style={{border:"1px solid var(--border)",borderRadius:10,background:"var(--s1, #F8FAFC)",padding:10,maxHeight:260,overflowY:"auto",display:"flex",flexDirection:"column",gap:8}}>
                {paste.msgs.length === 0 && <div style={{fontSize:12.5,color:"var(--text3)"}}>Who and which period? Tell me the targets you want to set or change.</div>}
                {paste.msgs.map((m, i) => (
                  <div key={i} style={{alignSelf:m.role === "user" ? "flex-end" : "flex-start",maxWidth:"86%",whiteSpace:"pre-wrap",fontSize:12.5,lineHeight:1.45,
                    background:m.role === "user" ? "#1B6B5A" : "#fff",color:m.role === "user" ? "#fff" : "var(--text)",border:m.role === "user" ? "none" : "1px solid var(--border)",borderRadius:10,padding:"7px 10px"}}>{m.text}</div>
                ))}
                {paste.busy && <div style={{fontSize:12,color:"var(--text3)"}}>Thinking…</div>}
                {paste.err && <div style={{display:"flex",gap:6,color:"#B91C1C",fontSize:12}}><AlertTriangle size={14}/>{paste.err}</div>}
              </div>
              <div style={{display:"flex",gap:8,marginTop:8}}>
                <textarea rows={2} value={paste.input} disabled={paste.busy} autoFocus aria-label="Message to the targets assistant"
                  onChange={e => setPaste(p => ({ ...p, input: e.target.value }))}
                  onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendAi(); } }}
                  placeholder="e.g. Give Ravi 10% more than his Q3 achievement for Q4"
                  style={{flex:1,resize:"none",padding:"8px 10px",border:"1.5px solid var(--border)",borderRadius:8,fontSize:12.5,fontFamily:"inherit"}}/>
                <button className="btn btn-primary" disabled={paste.busy || !paste.input.trim()} onClick={sendAi} title="Send (Enter)"><Send size={14}/></button>
                <button className="icon-btn" title="Start over" onClick={() => { chatSeq.current += 1; setPaste(p => ({ ...p, msgs: [], aiChanges: [], err: "", busy: false })); }}><RotateCcw size={14}/></button>
              </div>
            </div>
          ) : (<>
          <div style={{fontSize:12,color:"var(--text2)",lineHeight:1.55,marginBottom:10}}>
            Paste rows copied from Excel (the <b>Export</b> layout works as-is: export, edit, paste back), or type one target per line:
            <div style={{fontFamily:"monospace",fontSize:11.5,background:"var(--s2)",borderRadius:6,padding:"6px 10px",margin:"6px 0",color:"var(--text)"}}>
              Ravi Kumar Q3 2026-27 iCAFFE 30L 8 deals 40 calls<br/>
              Set Sita's Q4 target to 2.5 Cr<br/>
              Manoj Gupta, Q3 FY27, 60L
            </div>
            A line for a salesperson, period, product and vertical that already has a target updates it; anything left out keeps its current value. Nothing is saved until you press Apply. Achieved figures are calculated from won deals and are never changed here.
          </div>
          <div className="form-row">
            <div className="form-group"><label>Period for lines that don't give one</label>
              <select value={paste.period} onChange={e => setPaste(p => ({ ...p, period: e.target.value }))}>
                {[...new Set([curPeriod, ...periodOptions].filter(Boolean))].map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div className="form-group"/>
          </div>
          <div className="form-group">
            <textarea rows={7} value={paste.text} autoFocus aria-label="Targets to paste or type"
              placeholder="Paste from Excel, or type e.g. Ravi Kumar Q3 2026-27 30L 8 deals"
              onChange={e => setPaste(p => ({ ...p, text: e.target.value }))}
              style={{width:"100%",fontFamily:"monospace",fontSize:12}}/>
          </div>
          </>)}
          {pastePlan.length > 0 && (
            <div style={{overflowX:"auto",marginTop:4}}>
              <table className="tbl" style={{fontSize:12}}>
                <thead><tr><th>{paste.mode === "ai" ? "#" : "Line"}</th><th>Result</th><th>Salesperson</th><th>Period</th><th>Product</th><th>Vertical</th><th>Target</th><th>Deals</th><th>Calls</th></tr></thead>
                <tbody>
                  {pastePlan.map(r => {
                    const t = r.after || r;
                    const was = (f, show) => r.status === "update" && Number(r.before?.[f] || 0) !== Number(r.after?.[f] || 0)
                      ? <span><s style={{color:"var(--text3)"}}>{show(r.before?.[f] || 0)}</s> → <b>{show(r.after[f])}</b></span>
                      : (t[f] === undefined ? <span style={{color:"var(--text3)"}}>—</span> : show(t[f]));
                    const pill = {
                      add: ["New", "#15803D", "#F0FDF4"], update: ["Update", "#1D4ED8", "#EFF6FF"],
                      same: ["No change", "#64748B", "#F1F5F9"], error: ["Not saved", "#B91C1C", "#FEF2F2"],
                    }[r.status];
                    const msg = r.errors.length ? r.errors.join("; ") : (r.notes || []).join("; ");
                    return (
                      <Fragment key={r.line}>
                        <tr>
                          <td style={{color:"var(--text3)"}}>{r.line}</td>
                          <td><span style={{fontSize:11,fontWeight:700,padding:"2px 8px",borderRadius:4,color:pill[1],background:pill[2],whiteSpace:"nowrap"}}>{pill[0]}</span></td>
                          <td style={{whiteSpace:"nowrap"}}>{r.userId ? userName(r.userId) : <span style={{color:"var(--text3)"}}>?</span>}</td>
                          <td style={{whiteSpace:"nowrap"}}>{t.period || "—"}</td>
                          <td style={{whiteSpace:"nowrap"}}>{!t.product || t.product === "All" ? "All Products" : (PROD_MAP[t.product]?.name || t.product)}</td>
                          <td>{t.vertical || "—"}</td>
                          <td style={{whiteSpace:"nowrap"}}>{was("targetValue", v => fmt.inr(v))}</td>
                          <td style={{whiteSpace:"nowrap"}}>{was("targetDeals", v => v)}</td>
                          <td style={{whiteSpace:"nowrap"}}>{was("targetCalls", v => v)}</td>
                        </tr>
                        {msg && <tr><td/><td colSpan={8} style={{fontSize:11,paddingTop:0,color:r.errors.length ? "#B91C1C" : "var(--text3)"}}><div style={{maxWidth:400,whiteSpace:"normal"}}>{msg}</div></td></tr>}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Modal>
      )}

      {modal && (
        <Modal title={modal.mode === "add" ? "Add Target" : "Edit Target"} onClose={() => { setModal(null); setFormErrors({}); setForm(BLANK_TARGET); }} lg
          footer={<>
            <button className="btn btn-sec" onClick={() => { setModal(null); setFormErrors({}); setForm(BLANK_TARGET); }}>Cancel</button>
            <button className="btn btn-primary" onClick={save}><Check size={14}/>Save</button>
          </>}>
          <div className="form-row">
            <div className="form-group"><label>Salesperson *</label>
              <select value={form.userId} onChange={e => {setForm(f => ({...f, userId: e.target.value})); setFormErrors(e => ({...e, userId: undefined}));}}>
                {userOpts.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
              <FormError error={formErrors.userId}/>
            </div>
            <div className="form-group"><label>Period *</label>
              <select value={form.period} onChange={e => {setForm(f => ({...f, period: e.target.value})); setFormErrors(e => ({...e, period: undefined}));}}
                style={formErrors.period ? {borderColor:"#DC2626"} : {}}>
                {[...new Set([form.period, ...periodOptions].filter(Boolean))].map(p => <option key={p} value={p}>{p}</option>)}
              </select>
              <FormError error={formErrors.period}/>
            </div>
          </div>
          <div className="form-row">
            <div className="form-group"><label>Product Focus</label>
              <select value={form.product} onChange={e => setForm(f => ({...f, product: e.target.value}))}>
                <option value="All">All Products</option>
                {PRODUCTS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <div className="form-group"><label>Vertical</label>
              <select value={form.vertical || ""} onChange={e => setForm(f => ({...f, vertical: e.target.value}))}>
                <option value="">— None —</option>
                {verticals.map(v => <option key={v}>{v}</option>)}
              </select>
            </div>
          </div>
          {(() => {
            const a = computeAchievement(form);
            const ro = { padding: "8px 10px", background: "var(--s2)", borderRadius: 6, fontWeight: 700, fontFamily: "'Outfit',sans-serif" };
            const note = { fontSize: 10, color: "var(--text3)", marginTop: 2 };
            return (
              <>
                <div style={{fontSize:12,fontWeight:700,color:"var(--text3)",marginTop:14,marginBottom:8,display:"flex",alignItems:"center",gap:6}}>
                  REVENUE TARGET <span style={{fontWeight:400,textTransform:"none"}}>· achieved is auto-calculated from won deals & call reports for {form.period || "the period"}</span>
                </div>
                <div className="form-row">
                  <div className="form-group"><label>Target Value (₹L) *</label>
                    <input type="number" min={0} step={1} value={form.targetValue} onChange={e => setForm(f => ({...f, targetValue: +e.target.value}))}/>
                    <FormError error={formErrors.targetValue}/>
                  </div>
                  <div className="form-group"><label>Achieved (auto)</label>
                    <div style={ro}>{fmt.lakh(a.achievedValue)}</div>
                    <div style={note}>{a.achievedDeals} won deal{a.achievedDeals===1?"":"s"} in {form.period||"period"}</div>
                  </div>
                </div>
                <div style={{fontSize:12,fontWeight:700,color:"var(--text3)",marginTop:14,marginBottom:8}}>ACTIVITY TARGETS</div>
                <div className="form-row">
                  <div className="form-group"><label>Target Deals</label>
                    <input type="number" min={0} value={form.targetDeals} onChange={e => setForm(f => ({...f, targetDeals: +e.target.value}))}/>
                  </div>
                  <div className="form-group"><label>Achieved Deals (auto)</label>
                    <div style={ro}>{a.achievedDeals}</div>
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group"><label>Target Calls</label>
                    <input type="number" min={0} value={form.targetCalls} onChange={e => setForm(f => ({...f, targetCalls: +e.target.value}))}/>
                  </div>
                  <div className="form-group"><label>Achieved Calls (auto)</label>
                    <div style={ro}>{a.achievedCalls}</div>
                  </div>
                </div>
              </>
            );
          })()}
        </Modal>
      )}

      {/* Per-owner goals editor: the commitments credited to one ABP owner,
          editable in place. Team members' targets appear on their MANAGER's
          list (that's where they credit); the consolidated VP row edits only
          the VP's own slice — allocations are edited on each Line Manager. */}
      {goalsFor && (() => {
        const r = byManager.find(x => x.mgrId === goalsFor);
        if (!r) return null;
        const rows = [...(r.targetRows || [])].sort((a, b) =>
          (b.period || "").localeCompare(a.period || "") || (a.userId || "").localeCompare(b.userId || ""));
        return (
          <Modal title={`Goals — ${userName(goalsFor)}`} onClose={() => setGoalsFor(null)} lg
            footer={<>
              <button className="btn btn-sec" onClick={() => setGoalsFor(null)}><X size={14}/>Close</button>
              <button className="btn btn-primary" onClick={() => { setGoalsFor(null); openAdd(goalsFor); }}><Plus size={14}/>Add Goal</button>
            </>}>
            <div style={{fontSize:11, color:"var(--text3)", marginBottom:8}}>
              Commitments credited to this owner{r.consolidated ? " — their own slice only; team allocations are edited on each Line Manager's row" : " (their team's targets roll up here)"}. Total {fmt.inr(+rows.reduce((acc2, t) => acc2 + (Number(t.targetValue) || 0), 0).toFixed(2))}.
            </div>
            {rows.length === 0 ? (
              <Empty icon={<Target size={20}/>} title="No goals yet" sub="Add the first commitment for this owner."/>
            ) : (
              <table className="tbl">
                <thead><tr><th>Salesperson</th><th>Period</th><th>Product</th><th>Vertical</th>
                  <th style={{textAlign:"right"}}>Target</th><th style={{textAlign:"right"}}>Achieved</th>
                  <th style={{textAlign:"right"}}>Deals</th><th style={{textAlign:"right"}}>Calls</th><th></th></tr></thead>
                <tbody>
                  {rows.map(t => (
                    <tr key={t.id}>
                      <td><UserPill uid={t.userId}/></td>
                      <td style={{fontSize:12, fontWeight:600}}>{t.period}</td>
                      <td style={{fontSize:11}}>{!t.product || t.product === "All" ? <span style={{color:"var(--text3)"}}>All Products</span> : (PROD_MAP[t.product]?.name || t.product)}</td>
                      <td style={{fontSize:11, color:"var(--text3)"}}>{t.vertical || "—"}</td>
                      <td style={{textAlign:"right", fontFamily:"'Outfit',sans-serif", fontWeight:700}}>{fmt.inr(t.targetValue)}</td>
                      <td style={{textAlign:"right", fontSize:12, color:"var(--text2)"}}>{fmt.inr(t.achievedValue)}</td>
                      <td style={{textAlign:"right", fontSize:12, color:"var(--text3)"}}>{t.targetDeals}/{t.achievedDeals}</td>
                      <td style={{textAlign:"right", fontSize:12, color:"var(--text3)"}}>{t.targetCalls}/{t.achievedCalls}</td>
                      <td style={{textAlign:"right"}}>
                        <div style={{display:"flex", gap:4, justifyContent:"flex-end"}}>
                          <button className="icon-btn" aria-label="Edit" onClick={() => { setGoalsFor(null); openEdit(t); }}><Edit2 size={14}/></button>
                          {canDelete && <button className="icon-btn" aria-label="Delete" onClick={() => { setGoalsFor(null); setConfirm(t.id); }}><Trash2 size={14}/></button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Modal>
        );
      })()}

      {/* Drill-down: the deals behind a number. Live opportunity rows — no
          synthesised data. */}
      {drill && (
        <Modal title={drill.title} onClose={() => setDrill(null)} lg
          footer={<button className="btn btn-sec" onClick={() => setDrill(null)}><X size={14}/>Close</button>}>
          <table className="tbl">
            <thead><tr><th>Deal</th><th>Salesperson</th><th>Products</th><th>Origin</th><th>Closed</th><th style={{textAlign:"right"}}>Value</th></tr></thead>
            <tbody>
              {drill.deals.map(d => (
                <tr key={d.id}>
                  <td style={{fontSize:12,fontWeight:600}}>{d.title}</td>
                  <td><UserPill uid={d.owner}/></td>
                  <td style={{fontSize:11}}>{d.products.length ? d.products.map(pid => PROD_MAP[pid]?.name || pid).join(", ") : "—"}</td>
                  <td style={{fontSize:11,color:"var(--text3)"}}>{d.origin}</td>
                  <td style={{fontSize:12}}>{fmt.date(d.closeDate)}</td>
                  <td style={{textAlign:"right",fontFamily:"'Outfit',sans-serif",fontWeight:700}}>{fmt.inr(d.value)}</td>
                </tr>
              ))}
              <tr style={{borderTop:"2px solid var(--border)"}}>
                <td colSpan={5} style={{fontWeight:700,fontSize:12}}>Total — {drill.deals.length} deal{drill.deals.length === 1 ? "" : "s"}, each counted once</td>
                <td style={{textAlign:"right",fontFamily:"'Outfit',sans-serif",fontWeight:800}}>{fmt.inr(+drill.deals.reduce((acc, d) => acc + d.value, 0).toFixed(2))}</td>
              </tr>
            </tbody>
          </table>
        </Modal>
      )}

      {confirm && <Confirm title="Delete Target" msg="Remove this target entry?" onConfirm={() => del(confirm)} onCancel={() => setConfirm(null)}/>}
    </div>
  );
}

export default Targets;
