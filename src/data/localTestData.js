// Local test mode: sample data for running the CRM on a developer machine
// with no database (no Supabase settings). Used only when the app runs from
// the Vite dev server (import.meta.env.DEV) without Supabase; a production
// build never includes it. All names, e-mails and tax numbers are made up.
//
// withLocalTestData() fills a list only when it is empty, so records you add
// while testing are kept across reloads (they are saved in this browser).
import { BLANK_ACC, BLANK_CON, BLANK_OPP } from "./seed.js";


const user = (id, name, role, extra = {}) => ({
  id, name, email: `${id.replace(/^u_/, "")}@local.test`, role, lob: "iCAFFE", branchId: "br1", deptId: "dep1",
  initials: name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase(), active: true, joinDate: "2026-01-01", ...extra,
});

/** The sample data, built on demand (nothing runs at load, so production builds drop this file). */
export function localTestData() {
const today = new Date().toISOString().slice(0, 10);
const inDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const LOCAL_TEST_USERS = [
  user("u_admin", "Test Admin", "admin"),
  user("u_md", "Test Managing Director", "md"),
  user("u_mgr", "Test Line Manager", "line_mgr", { reportsTo: "u_md" }),
  user("u_se", "Test Sales Executive", "sales_exec", { reportsTo: "u_mgr" }),
  user("u_fin", "Test Finance", "finance", { reportsTo: "u_md" }),
];


const account = (id, name, extra) => ({
  ...BLANK_ACC, id, name, legalName: name, type: "Freight Forwarder", status: "Active", segment: "SME", owner: "u_se",
  country: "India", taxTreatment: "Domestic", createdDate: today, ...extra,
});
const LOCAL_TEST_ACCOUNTS = [
  account("acc_t1", "Sample Freight Forwarders Pvt Ltd", {
    city: "New Delhi", state: "Delhi", pincode: "110020", address: "Plot 1, Okhla Phase 1, New Delhi",
    billingAddress: "Plot 1, Okhla Phase 1", billingCity: "New Delhi", billingState: "Delhi", billingPincode: "110020", billingCountry: "India",
    gstin: "07AAAAA0000A1Z5", pan: "AAAAA0000A", primaryContact: "Asha Test", primaryEmail: "accounts@sample-freight.test", primaryPhone: "9000000001",
    billingEmail: "accounts@sample-freight.test", products: ["AMSOcean"],
  }),
  account("acc_t2", "Sample Customs Brokers LLP", {
    type: "Customs Broker", city: "Mumbai", state: "Maharashtra", pincode: "400069", address: "Andheri East, Mumbai",
    billingAddress: "Andheri East", billingCity: "Mumbai", billingState: "Maharashtra", billingPincode: "400069", billingCountry: "India",
    gstin: "27AAAAA0000A1Z1", pan: "AAAAA0000A", primaryContact: "Ravi Test", primaryEmail: "billing@sample-customs.test", primaryPhone: "9000000002",
    billingEmail: "billing@sample-customs.test", products: ["EANNEX"],
  }),
];

const LOCAL_TEST_CONTACTS = [
  { ...BLANK_CON, id: "con_t1", contactId: "CON-T1", name: "Asha Test", designation: "Operations Head", email: "asha@sample-freight.test", phone: "9000000001", accountId: "acc_t1", primary: true, owner: "u_se" },
  { ...BLANK_CON, id: "con_t2", contactId: "CON-T2", name: "Ravi Test", designation: "Director", email: "ravi@sample-customs.test", phone: "9000000002", accountId: "acc_t2", primary: true, owner: "u_se" },
];

const LOCAL_TEST_OPPS = [
  { ...BLANK_OPP, id: "opp_t1", oppNo: "OPP-2026-901", title: "AMS Ocean Consol filing", accountId: "acc_t1", primaryContactId: "con_t1", products: ["AMSOcean"], stage: "Proposal", value: 100000, probability: 50, owner: "u_se", closeDate: inDays(30), createdDate: today },
  { ...BLANK_OPP, id: "opp_t2", oppNo: "OPP-2026-902", title: "E-Annex Ultra, 2 branches", accountId: "acc_t2", primaryContactId: "con_t2", products: ["EANNEX"], stage: "Proposal", value: 110000, probability: 50, owner: "u_se", closeDate: inDays(30), createdDate: today },
];

return { users: LOCAL_TEST_USERS, accounts: LOCAL_TEST_ACCOUNTS, contacts: LOCAL_TEST_CONTACTS, opps: LOCAL_TEST_OPPS };
}

/** Fill the empty lists of a CRM state with the sample data (never replaces records that exist). */
export function withLocalTestData(state) {
  const d = localTestData();
  const s = { ...(state || {}) };
  const fill = (key, rows) => { if (!Array.isArray(s[key]) || s[key].length === 0) s[key] = rows; };
  fill("orgUsers", d.users);
  fill("accounts", d.accounts);
  fill("contacts", d.contacts);
  fill("opps", d.opps);
  return s;
}
