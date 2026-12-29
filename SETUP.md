# SHC-Teas — 5-Minute Launch Guide

Everything stays **£0/month** with **zero club data stored in GitHub**. Your private data and automated weekly emails live inside a single **Google Sheet in your Google Drive**.

---

## 1. Create the private Google Sheet + Apps Script backend

1. Open [Google Sheets](https://sheets.new) and create a new sheet named **`SHC Matchday Teas 2026-27`**.
2. Click **Extensions → Apps Script**.
3. Delete the placeholder `myFunction()` code and paste in the full contents of [`apps-script/Code.gs`](./apps-script/Code.gs).
4. Click **Save** (floppy disk icon).
5. In the top toolbar, select **`initialSetup`** and click **Run**.
   - Approve the one-time permissions prompt (click **Advanced → Go to… (unsafe)** because it is your own private script).
   - This automatically creates the **Settings**, **Fixtures**, **Contacts**, and **AuditLog** tabs, pulls your upcoming home fixtures from `hockey.dave-hillier.co.uk/data/stats.json`, and installs the 5 weekly UK-time triggers (`Mon 08:00`, `Tue 12:00`, `Wed 17:00`, `Thu 09:00`, `Thu 18:00`).
   - *(Updating an existing setup? Paste the latest `Code.gs`, click **Save**, deploy a **New version** under **Deploy → Manage deployments → Edit**, then select **`installTriggers`** in the toolbar and click **Run** once to add the Tuesday 12:00 nudge.)*

---

## 2. Set your two PINs (Important!)

1. In Apps Script, click the **gear icon (Project Settings)** on the left.
2. Scroll to **Script Properties**:
   - Edit **`COORDINATOR_PIN`** from `SHC2027` to your **shared Club PIN** (for captains and club reps editing fixtures, tea numbers, umpires, and sending opposition invites).
   - Click **Add script property** and add **`ADMIN_PIN`** with your own **private Admin PIN** (locks all editable settings, club teas email, coordinator reply-to email, automation schedules, matchday lock/unlock, and team captain contact details / permanent team links — fail-closed until set).

*(Neither PIN is ever committed to GitHub — both live only inside your private Google account.)*

---

## 3. Deploy the Apps Script Web App

1. Click **Deploy → New deployment**.
2. Click the gear icon beside *Select type* and choose **Web app**.
3. Set:
   - **Execute as:** `Me`
   - **Who has access:** `Anyone` *(required so visiting captains can open their token link without a Google login — all coordinator actions remain locked behind your server-side PIN and RSVP / team links only expose their own fixture or team!)*
4. Click **Deploy** and copy the **Web app URL** (ends in `/exec`).
5. Paste that URL into [`config.js`](./config.js) as `apiUrl`.

---

## 4. Publish on GitHub Pages at `teas.dave-hillier.co.uk`

1. Push this repo to **`https://github.com/minisweed/SHC-Teas`** (public repo — contains zero club data, PINs, or emails).
2. In GitHub: **Settings → Pages → Build and deployment**:
   - **Source:** `Deploy from a branch`
   - **Branch:** `main` / `/ (root)`
   - **Custom domain:** `teas.dave-hillier.co.uk` *(matches [`CNAME`](./CNAME))*
3. In **123 Reg DNS** for `dave-hillier.co.uk`, add one record:
   - **Type:** `CNAME`
   - **Host:** `teas`
   - **Target:** `minisweed.github.io`
4. Back in GitHub Pages settings, tick **Enforce HTTPS** once DNS finishes checking.

---

## 5. Adding your club teas email & team captains

Whenever you’re ready to enable automated club and captain emails:
1. Open `https://teas.dave-hillier.co.uk`, unlock with your shared Club PIN, then open the **Admin** tab and unlock with your private **`ADMIN_PIN`**.
2. Enter the club catering/bar email address and tap **Save Settings**.
   - Thursdays at 18:00 UK time will automatically email the Skew Bridge vs Tidworth split and allergy highlights straight to the club!
3. Under **Team Captains & Contact Details**, add each team’s captain name, phone, and email and tap **Save Captain Details**.
   - Each team automatically receives a permanent **Copy Team Link** (`/#team=...`) they can bookmark on their phone, plus Monday 08:00 requests (including SHC derbies), Tuesday 12:00 pre-deadline nudges, Wednesday 17:00 reminders, and Thursday 09:00 Tidworth guides when playing at Tidworth.
