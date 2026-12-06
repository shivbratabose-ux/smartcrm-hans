// Local test mode sample data (src/data/localTestData.js).
// Run: node scripts/test-local-test-data.mjs
import { withLocalTestData, localTestData } from "../src/data/localTestData.js";
import { ROLE_MAP } from "../src/data/constants.js";

const { users: LOCAL_TEST_USERS, accounts: LOCAL_TEST_ACCOUNTS, contacts: LOCAL_TEST_CONTACTS, opps: LOCAL_TEST_OPPS } = localTestData();
let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n      expected ${JSON.stringify(want)}\n      got      ${JSON.stringify(got)}`}`);
};

console.log("\nSample data");
check("every user has a real role", LOCAL_TEST_USERS.every((u) => ROLE_MAP[u.role]), true);
check("an admin to sign in as", LOCAL_TEST_USERS.some((u) => u.role === "admin" && u.id === "u_admin"), true);
check("made-up e-mails only", [...LOCAL_TEST_USERS, ...LOCAL_TEST_ACCOUNTS.map((a) => ({ email: a.primaryEmail })), ...LOCAL_TEST_CONTACTS].every((x) => /\.test$/.test(x.email)), true);
const ids = (arr) => new Set(arr.map((x) => x.id));
check("contacts and deals point at sample accounts", [LOCAL_TEST_CONTACTS.every((c) => ids(LOCAL_TEST_ACCOUNTS).has(c.accountId)), LOCAL_TEST_OPPS.every((o) => ids(LOCAL_TEST_ACCOUNTS).has(o.accountId))], [true, true]);
check("owners are sample users", [...LOCAL_TEST_ACCOUNTS, ...LOCAL_TEST_OPPS].every((r) => ids(LOCAL_TEST_USERS).has(r.owner)), true);
check("accounts carry what a quote needs (billing address, GSTIN, state)", LOCAL_TEST_ACCOUNTS.every((a) => a.billingAddress && a.gstin && a.state), true);

console.log("\nFilling");
const empty = withLocalTestData({ orgUsers: [], accounts: [], contacts: [], opps: [], quotes: [] });
check("empty lists are filled", [empty.orgUsers.length, empty.accounts.length, empty.contacts.length, empty.opps.length], [LOCAL_TEST_USERS.length, 2, 2, 2]);
check("other lists untouched", empty.quotes, []);
const mine = [{ id: "acc_mine", name: "My test account" }];
check("records you added are never replaced", withLocalTestData({ accounts: mine, orgUsers: [] }).accounts, mine);
check("works on a missing state", withLocalTestData(undefined).orgUsers.length, LOCAL_TEST_USERS.length);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
