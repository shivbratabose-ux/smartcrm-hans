# Testing SmartCRM on your own computer (no database)

You can run the CRM on a Windows PC without Supabase or any server, to try
changes before the developer pulls them into HansCRM.

## One-time setup
1. Install Node.js 20 or later from https://nodejs.org (the "LTS" installer).
2. Open PowerShell in the project folder (e.g. `D:\Desktop\smartcrm-hans`) and run:
   ```powershell
   npm install
   ```

## Each time
1. Get the latest code: `git pull`
2. Start the app: `npm run dev`
3. Open the address it prints (usually http://localhost:5173).
4. On the sign-in page, use the **Local test mode** box: pick a user and click **Sign in**.

## What you get
- Sample users with different roles: Test Admin, Test Managing Director,
  Test Line Manager, Test Sales Executive, Test Finance.
- Two sample customers with billing details, a contact each and one deal each
  (AMS Ocean Consol, E-Annex Ultra), so quotations can be built and saved.
- The full price list and product catalogue from the code.

Everything you create is saved **in that browser only**. Nothing reaches HansCRM
or any database. To start again from the sample data, clear the site data for
`localhost` in the browser (or use a private window).

## Limits
- Features that need the database or e-mail don't run: sign-in with a password,
  sending e-mails, the Email and Re-engagement agents, sync to cloud, price
  history and other server reports.
- Local test mode only appears when the app runs with `npm run dev` and no
  Supabase settings (`.env` / `.env.local` without `VITE_SUPABASE_URL`).
  It is never in a production build.
