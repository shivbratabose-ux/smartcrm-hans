// Hierarchy scope: whose records a user may see, and whose dashboards they
// may open. Plain JS (no JSX) so the Node tests can load it; helpers.jsx
// re-exports everything here.

// ── Hierarchy-based data scoping ──
// Returns the Set of user IDs whose records the given user is allowed to see.
// Rules (in order of precedence):
//   1. Global roles (admin/md/director/vp_sales_mkt)    → ALL users
//   2. Everyone else → self + everyone who reports to them, directly or
//      through others, on a solid (reportsTo) or dotted (dottedTo) line, as
//      set in Team & Users. Nobody reporting → only self.
// There is no department / branch fallback (removed 18 Dec 2026): the
// database read rule (scoped_read_v1.sql, user_downline()) never had one, so
// it only listed peers whose records the database then refused.
//
// Scoping by Product Line (LOB), Branch, Department is layered ON TOP of the
// reporting tree: a manager sees their entire downline regardless of LOB,
// because the org was structured so that LOB-specific teams have their own
// reporting chain (e.g., iCAFFE Sales Exec → iCAFFE Line Manager → Sales VP → Director → Admin).
// Roles with unrestricted (global) data visibility. Single source of truth
// shared by getScopedUserIds + isGlobalRole.
//
// NOTE: bd_lead was previously global but was downgraded — a BD Lead now
// only sees their own assigned records plus anyone reporting (solid or
// dotted) to them. BD Leads with no reports see only themselves.
// vp_sales_mkt is global by design — the VP Sales & Marketing role exists
// specifically so one person can oversee + act across every sales, support,
// and marketing team org-wide (leads, deals, calls, tickets, invoices,
// quotes, comms, events). Keeping them out of GLOBAL_ROLES would defeat
// the entire purpose of the role.
export const GLOBAL_ROLES = ["admin", "md", "director", "vp_sales_mkt"];

// Normalize a role value before any comparison. Live data has been observed
// with mixed casing / whitespace ("Admin", " director"), which silently
// dropped managers into self-only scope. Lowercase + trim guards every check.
export const normalizeRole = (r) => String(r ?? "").trim().toLowerCase();

export const getScopedUserIds = (currentUserId, orgUsers) => {
  const allUsers = orgUsers || [];
  const user = allUsers.find(u => u.id === currentUserId);
  if (!user) return new Set([currentUserId]);

  const role = normalizeRole(user.role);

  // Rule 1: Global roles see everything
  if (GLOBAL_ROLES.includes(role)) {
    return new Set(allUsers.map(u => u.id));
  }

  // Rule 2: Walk the reporting tree downward — start with self, add all who
  // (directly or transitively) report up to me. Follows BOTH the solid line
  // (reportsTo, single parent) AND every dotted line (dottedTo[], 0..N extra
  // parents). This is what lets a PM whose primary line is Product Dev but
  // who's dotted into Sales & Marketing show up in BOTH managers' scopes.
  const reportsToMe = (u, mgrId) => {
    if (u.reportsTo === mgrId) return true;
    const dotted = Array.isArray(u.dottedTo) ? u.dottedTo : [];
    return dotted.includes(mgrId);
  };
  const scoped = new Set([currentUserId]);
  let frontier = [currentUserId];
  while (frontier.length > 0) {
    const next = [];
    for (const mgrId of frontier) {
      for (const u of allUsers) {
        if (u.active === false) continue;
        if (reportsToMe(u, mgrId) && !scoped.has(u.id)) {
          scoped.add(u.id);
          next.push(u.id);
        }
      }
    }
    frontier = next;
  }

  // Self + downline. Governs both what a user sees (the visible* selectors in
  // SmartCRM, matching scoped_read_v1.sql) and whose dashboards they can open.
  return scoped;
};
