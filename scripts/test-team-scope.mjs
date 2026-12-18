// Whose records and dashboards a user may see: self plus everyone who reports
// to them (solid or dotted line, directly or through others). Global roles see
// everyone. No department / branch fallback (18 Dec 2026).
// Run: node scripts/test-team-scope.mjs
import { getScopedUserIds } from "../src/utils/scope.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    got  ${JSON.stringify(got)}\n    want ${JSON.stringify(want)}`}`);
};
const ids = (who, users) => [...getScopedUserIds(who, users)].sort();

// Sample org: MD → VP → two line managers → reps. Same department for all sales staff.
const users = [
  { id: "md", role: "md" },
  { id: "vp", role: "vp_sales_mkt", reportsTo: "md" },
  { id: "dir", role: "Director ", reportsTo: "md" },
  { id: "lm1", role: "line_mgr", reportsTo: "vp", deptId: "sales", branchId: "del" },
  { id: "lm2", role: "line_mgr", reportsTo: "vp", deptId: "sales", branchId: "del" },
  { id: "se1", role: "sales_exec", reportsTo: "lm1", deptId: "sales", branchId: "del" },
  { id: "se2", role: "sales_exec", reportsTo: "lm2", deptId: "sales", branchId: "del" },
  { id: "pm", role: "product_head", reportsTo: "dir", dottedTo: ["lm1"], deptId: "product" },
  { id: "cm", role: "country_mgr", reportsTo: "vp", deptId: "sales", branchId: "del" },
  { id: "bd", role: "bd_lead", reportsTo: "lm1", deptId: "sales" },
  { id: "bd_rep", role: "sales_exec", reportsTo: "bd", deptId: "sales" },
  { id: "gone", role: "sales_exec", reportsTo: "lm1", active: false },
];
const all = users.map((u) => u.id).sort();

check("MD, VP Sales and Director (role in any case or spacing) see everyone", [ids("md", users), ids("vp", users), ids("dir", users)], [all, all, all]);
check("a line manager sees self, their reps, a dotted-line report and that report's team", ids("lm1", users), ["bd", "bd_rep", "lm1", "pm", "se1"]);
check("a line manager does not see a peer manager or the peer's reps", [ids("lm1", users).includes("lm2"), ids("lm1", users).includes("se2")], [false, false]);
check("a line manager does not see their own manager", ids("lm2", users).includes("vp"), false);
check("a sales executive sees only self", ids("se1", users), ["se1"]);
check("a line manager with nobody reporting sees only self, not the department", ids("lm_new", [...users, { id: "lm_new", role: "line_mgr", deptId: "sales" }]), ["lm_new"]);
check("a country manager with nobody reporting sees only self, not the branch", ids("cm", users), ["cm"]);
check("a BD lead sees self and their reps", ids("bd", users), ["bd", "bd_rep"]);
check("inactive users are left out of a manager's team", ids("lm1", users).includes("gone"), false);
check("an unknown user sees only self", ids("nobody", users), ["nobody"]);
check("a reporting loop does not hang", ids("a", [{ id: "a", role: "line_mgr", reportsTo: "b" }, { id: "b", role: "line_mgr", reportsTo: "a" }]), ["a", "b"]);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
