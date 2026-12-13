# SORT Inventory — Setup Guide

An offline-capable inventory check-off app backed by Google Sheets.

**Flow:** Sign in → **Inventory** → Agency → Vehicle → Bag → check off equipment + inspect ropes → submit.
The date/time inspected is stamped automatically at the moment the inventory is completed (even offline).

```
tcsort/  (this repository)
├── apps-script/Code.gs   ← the "server": paste it into the Google Sheet's Apps Script editor
└── index.html, app.js…   ← the app people open on their phones, hosted by GitHub Pages
```

**Live app:** https://klandwehrle.github.io/tcsort/ (once GitHub Pages is on: Settings → Pages → Deploy from branch `main`, folder `/ (root)`).
In this repo the `web-app` folder mentioned below is the repository's top level, and the server address is already set in `config.js`.

Why two parts? Google's own Apps Script web pages can't run offline. So the sheet's script acts as the
database API, and the phone app is a small website that saves inventories on the device and syncs when it has signal.

---

## Step 1 — Create the Google Sheet and backend (10 min)

1. Create a new Google Sheet (e.g. "SORT Inventory") in the Google account that should own the data.
2. **Extensions → Apps Script**. Delete what's in `Code.gs`, paste in all of `apps-script/Code.gs`, click **Save**.
3. In the function dropdown at the top choose **`setup`** → **Run**. Approve the permission prompts
   (Advanced → Go to project → Allow — it's your own script).
4. Back in the sheet you'll now have tabs: Settings, Admins, Users, Agencies, Vehicles, Bags, Items, Ropes,
   RopeLog, Inventories, InventoryItems (and a hidden Sessions tab).
   - **Settings → SIGNUP_CODE** is your security code for new accounts (a random one was created; change it any time).
   - **Admins** already contains your Google email. Add one row per admin with these columns:
     - **Role** — `Lead` or `Admin` (dropdown). Both get full admin access; **Leads also get alert emails**.
     - **Agency** — for a Lead, the agency they're responsible for (dropdown of your agency names). One agency per row; add a second row for someone who leads two agencies.
5. **Authorize email (one time):** in the Apps Script function dropdown pick **`sendTestEmail`** → **Run** → Allow.
   This grants permission to send alert emails and sends you a test message.

## Step 2 — Deploy the backend as a Web App

1. In Apps Script: **Deploy → New deployment** → gear icon → **Web app**.
2. **Execute as: Me** · **Who has access: Anyone** → **Deploy**.
3. Copy the **Web app URL** (ends in `/exec`).

"Anyone" only means the app can reach the script. Every request still needs a signed-in account, and only
emails in the Admins tab can use admin features. Nobody can see or edit the sheet itself unless you share it.

## Step 3 — Connect the app

Open `web-app/config.js` and paste the URL:

```js
window.APP_CONFIG = { API_URL: 'https://script.google.com/macros/s/XXXXXXXX/exec' };
```

## Step 4 — Host the app (free)

It must be on **HTTPS** for offline mode to work. Either:

- **Netlify Drop (easiest):** go to app.netlify.com/drop and drag the `web-app` folder onto the page. You get a link immediately (create a free account to keep it permanent).
- **GitHub Pages:** create a repository, upload the contents of `web-app`, then Settings → Pages → Deploy from branch `main` / root.

## Step 5 — First sign-in

1. Open the app link → **Create an account** with your first and last name, the **same email listed in the Admins tab**, and the security code.
   Everyone is told to register with their **agency email**; first and last names are stored in separate columns of the Users tab.
2. You'll see **Inventory**, **Admin** and **Reports**. Regular members see only Inventory.
3. In **Admin**: add your agency → vehicles → on each vehicle: **compartments** (Bulk add, one per line in walk-around order),
   **bags** (pick the compartment), **large equipment** not in a bag (pick the compartment) → then inside each bag: equipment
   (Bulk add: one per line, `Name, qty`) and ropes.

## Step 6 — Install on phones (Share app page)

Open **Share app** from the home menu. It shows a QR code for the app plus step-by-step add-to-home-screen
instructions for iPhone and Android (it opens on the right tab for the phone you're holding). On phones there is
also a **Share link** button for text/email. Hand someone your phone, let them scan, and give them the security code separately.

- **iPhone:** open the link in Safari → Share → **Add to Home Screen** → Add.
- **Android:** open in Chrome → ⋮ → **Add to Home screen / Install app** → Install.

The QR code points to the address the app is hosted at. To point it somewhere else (e.g. a short link), set
`SHARE_URL` in `config.js`.

Sign in once while online; after that inventories work with no signal. They're saved on the device and upload
automatically on reconnect (the pill in the top-right shows "Offline · 1 waiting" / "Synced").

---

## What each part does

| Feature | Where |
|---|---|
| **Full rig check** — compartment by compartment, is each bag and large item present? (missing/damaged + notes, "All present" per compartment) | Inventory → vehicle → Full rig check |
| Compartments, and large equipment not in a bag | Admin → vehicle |
| **Scan a bag or rope label** → opens that bag's inventory (a rope label also jumps to and highlights that rope) | Inventory → Scan a bag or rope label |
| **Print barcode labels** for an agency, a vehicle or one bag (bags and/or ropes; 1¼″, 2″ or 3″) | Admin → Print barcode labels, or a bag's admin page |
| **Training calendar**: see upcoming trainings, pick your yearly trainings (rules enforced), My trainings | Home → Training |
| Add / edit training dates (bulk), rosters, member requirement status, specialty leads | Training → Manage dates / Member status (admins) |
| **★ Lead**: dates + sign-up counts for your specialties, who's going, email everyone going + co-leads | Training → ★ Lead (leads only) |
| Check off items (tap = present, ⋯ = missing / damaged + note, "Check all") | Inventory → bag |
| **"Last check found"** box at the top of every bag check / full rig check, plus a ⚠ tag on each item that was missing or damaged last time and the damage notes on any damaged rope | Automatic |
| Rope inspection: used since last? date used, type of use, damage + description | Inventory → bag |
| Date/time inspected | Auto-stamped at submit |
| Damaged rope → automatically flagged **Damaged - Review** | Reports → Needs attention |
| **Alert email** when an inventory is off (any missing or damaged item, or rope damage) → sent to the inspector and that agency's Lead(s) | Automatic; on/off + test in Admin → Settings |
| Add / edit / remove agencies, vehicles, bags, equipment; move bags & items | Admin |
| Add, edit, **replace** (retires old, keeps its log) and retire ropes | Admin → bag → tap rope |
| Disable users, set temporary passwords | Admin → Users |
| Change signup code, rope types, "type of use" list | Admin → Settings (or the Settings tab) |
| **Build report** — Agency (every vehicle & bag), Vehicle, or Bag; print or save as PDF | Reports → Build report |
| Full history | Reports, or the Inventories / InventoryItems / RopeLog tabs |

Removing anything only hides it from the app; the history stays in the sheet.

## Training calendar & sign-ups

Home → **Training** opens the training calendar (also a direct link: your app address + `#/training`).

**Admins — in January, add the year's dates:** Training → **Manage dates** → pick the year → **Add several dates**
(choose the training type, enter every date for it one per line — `3/6`, `4/10/2027` or `2027-09-11` — plus time,
location and an optional spot limit) or **+ Add training** for a single date. Tap any training to edit it, remove it,
see who's going, add a member or remove one. Admins can add someone even if it breaks a rule; the app shows a note.

**Members — pick your trainings for the year:** the calendar shows every training (colored by type; solid = you're going).
Tap a day, tap a type chip to see all of that type's dates for the year, or tap a requirement pill (e.g. *Rope days 0/2*)
to see only the dates that count for it. **List by training** (switch at the top) skips the month-by-month calendar: it shows
each training type with all of its dates for the year underneath (past dates hidden unless you tick *Show past dates*),
and the app remembers which view each person used last. Tap **Select** to sign up, **Drop** to give the spot back.
**My trainings** shows your requirement checklist and everything you've picked.

**Yearly requirements (enforced by the app):**

| Requirement | Rule |
|---|---|
| USAR | exactly 1 |
| Trench | exactly 1 |
| Confined Space (CSR) | exactly 1 |
| Skills Eval | exactly 1 |
| Rope days | 2, from Rope A / Rope B / Rope Specialist / Deschutes — **must be two different types** |
| Tree, REMS, Team Meeting | optional, no limit |

The app also blocks: two trainings on the same day, full trainings (when a spot limit is set), and changes to
past trainings. A member who wants a different date drops their current pick first.

**Specialty leads.** Each specialty can have several leads (Rope covers Rope A, Rope B, Rope Specialist and Deschutes;
CSR is Confined Space; every other type is its own specialty). Admins add and remove leads in Training → **Manage dates →
Specialty leads**. Members on the leads list get a **★ Lead** button in Training showing each specialty they lead,
with every training date for the year and how many members are signed up. Tapping a date shows the hours, location
and the members going (name and email), and **Email members going** opens a message box: the email goes to everyone
signed up for that date plus every lead for that specialty (and a copy to the sender), with replies going to the sender.
Every message is logged in the **TrainingMessages** tab. To change which types belong to a specialty, edit the
**Specialty** column in the TrainingTypes tab.

**Member status** (admins) lists every active member for a year — who still needs which requirement — incomplete members first.

Types and rules live in the **TrainingTypes** and **TrainingRules** tabs, so you can adjust them without code
(e.g. add a type, change its color or short label, change Rope days from 2 to 3, or make a type count toward a
requirement by setting its Group). Sign-ups are recorded in **TrainingSignups** (dropped ones stay with Status = Cancelled).
Viewing the calendar works offline; signing up needs a connection so spots and rules are checked live.

## Compartments, large equipment & the full rig check

Each vehicle has **compartments** (D1, P2, Rear bay, Roof box… — whatever your rig uses). Bags and **large equipment**
(items stored loose on the rig: Stokes basket, tripod, generator, backboards, ladder) are each assigned to a compartment.
Set these up in **Admin → [vehicle]**. Use **Order** on a compartment (or Bulk add, which keeps the order you type) so the
check follows your walk-around.

There are now two kinds of check on every vehicle page:

- **Full rig check** (the red card at the top): goes compartment by compartment and asks only *is it there?* for every
  bag and large item. Tap to mark present, ⋯ for Missing/Damaged with a note, or **All present** for a whole compartment.
  Bag contents are not checked here.
- **Bag inventories** (listed below it, grouped by compartment): the item-by-item check of what's inside a bag, including ropes.

Full rig checks auto-stamp the date/time, work offline, send the same **alert email** if anything is missing or damaged,
appear in Reports → Inventories as "Full rig check", and agency/vehicle reports show each vehicle's latest full rig check
with its deficiencies by compartment. They're stored in the Inventories tab with Type = **Full Rig**, and each line in
InventoryItems records whether it was a Bag or Large equipment and which compartment.

Anything not assigned to a compartment shows under "No compartment assigned". Removing a compartment moves its bags and
items there until you reassign them. Moving a bag or item to another vehicle clears its compartment.

## Problems carried forward from the last check

When someone opens a bag check (or full rig check), a yellow **Last check found** box at the top lists what the previous
check found — each missing or damaged item with its notes, and for ropes, the damage that was reported (description,
date, who found it). Each of those items also gets a ⚠ *Last check: Missing — note* tag right under its name, and a damaged
rope shows its damage notes on its card. Nothing is pre-filled: the crew still checks every item and marks it again if
the problem is still there.

Item warnings clear once a later check finds the item present. A rope's damage note stays visible until an admin
returns the rope to service (Admin → bag → rope → Edit details / status) or replaces/retires it.

## Barcode labels

1. **Admin → Print barcode labels** (or **Print labels** on any bag's admin page).
2. Choose Agency / Vehicle / One bag, tick Bag labels and/or Rope labels, pick a size, and **Print** at 100% scale.
   **Print from the real hosted app** (not a test copy) so the codes contain your app's address.
3. Stick bag labels on the bag; for ropes, put the label on the rope bag's tag or a rope tag. Weatherproof stock or lamination is recommended.

Each label is a QR code (a 2-D barcode phone cameras read reliably) plus the bag/rope name, vehicle and a short code like `B-1EADE131C9`.

**Scanning:** members tap **Scan a bag or rope label** on the Inventory page and point the camera at a label — the bag's inventory opens
immediately; a rope label opens its bag scrolled to that rope. It works offline, on iPhone and Android.
If the camera can't be used, type the code printed under the barcode. Android shows a 🔦 flashlight button
for dark compartments (iPhone doesn't allow web apps to control the flashlight).
Scanning a label with the phone's regular Camera app also works — it opens the app link and goes straight to that bag
(on iPhone that opens in Safari, which needs its own sign-in the first time, so the in-app **Scan label** button is the better habit).

Labels never need reprinting when you edit a bag's contents or rename it. A replacement rope gets a new code, so print its label when you replace a rope.

## Reports (admins)

Reports → **Build report** → choose **Agency**, **Vehicle** or **Bag** → Generate.

- **Every bag** shows its status from its most recent inventory: **Good**, **Deficient** (with each missing or
  damaged item and its notes), or **Never checked**.
- **Rope bags** (any bag with ropes) also show each in-service rope's history **from the date it was placed in service**:
  age in service, uses and use by type, number of inspections, last inspection, damage reports, and a full usage table.
  A replacement rope starts its own clean history; a retired rope's log stays in the RopeLog tab.
- The top of the report summarizes bags good / deficient / never checked and ropes flagged.
- **Print / Save PDF** gives a clean printable version (on a phone choose *Save as PDF* or share from the print screen).
- Reports need a connection.

## Alert emails

- Sent the moment the inventory reaches the sheet (if it was done offline, when the phone syncs).
- Goes to the person who did the inventory **and** every Admins row with Role = **Lead** and Agency = that vehicle's agency. Replies go to the inspector.
- If an agency has no Lead, **all admins** get the alert (so nothing is missed) and the email says so. Each agency's page in Admin shows who its alerts go to.
- Every Inventories row records who was emailed in the **AlertSentTo** column (or `FAILED: …` if Google refused — e.g. daily quota).
- Daily limit: about 100 recipients/day on a free Gmail account, 1,500 on Google Workspace.
- If you rename an agency in the app, update the Agency column for its Lead.

## Forgotten passwords

On the sign-in screen, **Forgot password?** → enter your email → the app emails a **6-digit code** (it works for
30 minutes) → enter the code and a new password → you're signed in. Passwords are stored scrambled, so the app can't
email anyone their old password — they always set a new one.

- The email comes from the Google account that owns the sheet, with the code in the subject line. Tell members to check spam the first time.
- The app gives the same answer whether or not an email has an account, so it can't be used to find out who's a member.
- Limits: 3 code emails per member per hour, 5 wrong tries per code, each code works once. A reset signs that member out on every other device.
- Disabled accounts don't get codes.
- **Admins:** Admin → Users → tap a member → **Email a password reset code** sends them a code right away (or use **Set a new password** to give them a temporary one).

## Troubleshooting: "Could not reach the server"

That message means the phone got no usable answer from Google — almost always a deployment setting, not the internet.
Open **Connection help** (link on the sign-in screen, or My account → Connection help) and tap **Test the server**.
It checks the address in config.js and tells you which of these is wrong:

1. **Who has access** must be **Anyone** (Deploy → Manage deployments → ✏️), with Execute as **Me**.
2. **New permissions not approved** — after pasting a new Code.gs, run **setup** in the editor and allow the prompts
   (and **sendTestEmail** once). Until the owner approves, every request fails.
3. **Update not published** — saving isn't enough: Manage deployments → ✏️ → Version **New version** → Deploy.
   (A *New deployment* creates a new address, which then has to go into config.js.)
4. **Code pasted twice** — Code.gs must contain only the new code (select all → delete → paste → save).
5. **Open the /exec address in a browser** — you should see `{"ok":true,"service":"SORT Inventory API",...}`.
   A Google sign-in page = #1; "Authorization is required" or an error page = #2 or #4.
6. **Blocked network** — some department Wi-Fi or security apps block script.google.com; try cellular.

The address in config.js must look like `https://script.google.com/macros/s/…/exec` (not `/dev`, not the editor link).

## Updating from an earlier version

**To 1.9.1 (training list view):** web app only — merge the update on GitHub and Pages republishes it. No `Code.gs` or sheet changes.

**To 1.9 (forgot password):** paste the new `Code.gs`, Deploy → Manage deployments → ✏️ → New version, and re-upload the `web-app` folder. No sheet changes. (If you never ran **sendTestEmail** to allow email, do that first — reset codes are sent by email.)

**To 1.8.1 (connection help):** re-upload the `web-app` folder only. Phones now always load the newest files when online, so a changed config.js takes effect the next time the app is opened.

**To 1.8 (specialty leads):** paste the new `Code.gs`, run **`setup`** (adds the TrainingLeads and TrainingMessages tabs
and a Specialty column on TrainingTypes), Deploy → Manage deployments → ✏️ → New version, re-upload the `web-app` folder,
then add your leads in Training → Manage dates.

**To 1.7 (training calendar):** paste the new `Code.gs`, run **`setup`** (creates the four Training tabs with the
default types and rules), Deploy → Manage deployments → ✏️ → New version, and re-upload the `web-app` folder.
Tip: since the app now covers training too, you may want to rename it in Admin → Settings (e.g. "SORT").

**To 1.6 (last-check warnings):** paste the new `Code.gs`, Deploy → Manage deployments → ✏️ → New version, and re-upload the `web-app` folder. No sheet changes.

**To 1.5 (compartments & full rig check):** paste the new `Code.gs`, run **`setup`** — it adds the Compartments and
LargeEquipment tabs, new columns, and **turns any compartment text you already typed on bags into real compartments** —
then Deploy → Manage deployments → ✏️ → New version, and re-upload the `web-app` folder.

**To 1.4 (barcodes):** re-upload the whole `web-app` folder (no `Code.gs` or sheet changes). The camera requires the app to be served over https (Netlify / GitHub Pages are).

**To 1.3 (reports):** paste the new `Code.gs`, Deploy → Manage deployments → ✏️ → New version, and re-upload the `web-app` folder. No sheet changes.

**To 1.2 (alert emails):** paste the new `Code.gs`, run **`setup`** (adds Role/Agency to Admins and AlertSentTo to
Inventories), run **`sendTestEmail`** once to allow email, then **Deploy → Manage deployments → ✏️ → New version**.
Re-upload the `web-app` folder. Then fill in Role/Agency for your Leads.

**From 1.0:**

Paste the new `Code.gs`, run **`setup`** again (it adds the new FirstName /
LastName columns to the Users tab without touching data), then **Deploy → Manage deployments → ✏️ → New version**.
Re-upload the whole `web-app` folder (it now includes `qrcode.js`). Keep your existing `config.js` URL.

## Making changes later

- **Changed Code.gs?** Deploy → **Manage deployments** → ✏️ → Version: **New version** → Deploy. (The URL stays the same.)
- **Changed web-app files?** Change `CACHE` in `sw.js` (e.g. `-v2`) and re-upload, so phones pick up the update.
- Admins are read from the Admins tab on every request — add or remove emails there any time.

## Limits to know

- Admin edits, signing in and creating accounts need a connection; checking inventories does not.
- Google Apps Script quotas comfortably cover a department's daily use.
- Passwords are salted and hashed; after 8 wrong attempts an email is locked out for 15 minutes.
