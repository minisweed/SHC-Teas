# Salisbury Hockey Club — `SHC-Teas`

Live site target: `https://teas.dave-hillier.co.uk/` (custom domain in `CNAME`, GitHub Pages from `https://github.com/minisweed/SHC-Teas`).

## Cross-PC Sync Rule
- Companion project to `salisbury-stats` (edited across desktop/laptop via NAS or GitHub).
- **Always update `GEMINI.md`** when layout, naming, email templates, or Apps Script rules change.

## Architecture & Privacy Rules
- **Zero club data in GitHub:** Only static frontend code (`index.html`, `config.js`, `sw.js`, `manifest.json`, `CNAME`, `shc-logo.png`, `icon-*.png`), docs, and the blank Apps Script template (`apps-script/Code.gs`) live in git.
- **Private storage & automation:** All live fixtures, tea counts, umpire names, contacts, `CLUB_TEAS_EMAIL`, and audit logs stay in Dave's private Google Sheet in Google Drive.
- **Security model:**
  - Coordinator dashboard & mutations require `COORDINATOR_PIN` stored strictly in Apps Script `Script Properties` (constant-time verified server-side).
  - Public Captain RSVP links use `#rsvp=<token>` (32-hex unguessable token) scoped strictly to that single fixture — never exposing other games, umpires, club email, or the opposite side's token.
  - Opposition email sending is capped at `3` sends per fixture and restricted to Coordinator PIN or valid fixture `homeToken`.
  - All Sheets writes pass through `safeCell()` (formula-injection protection) and all HTML emails escape dynamic values with `escapeHtml_()`.

## Product, Naming & Visual Conventions
- **Club naming:** Always write **`Ladies`** with **no trailing apostrophe** (`Ladies 1s`–`Ladies 6s`), and keep **`Men’s`** with apostrophe (`Men’s 1s`–`Men’s 4s`, `Striders`, `Strollers`).
- **Visual design:** Light warm-neutral canvas (`#f6f4f2`) with crisp white rounded cards (`22px`), pure Salisbury HC claret hero gradient (`#3a0a10` → `#6f1a22` → `#8c222d`), real `shc-logo.png` crest in a rounded-square white badge, warm gold accents (`#c9973b` / `#fffaf0`), and dark ink (`#171314`). **Zero blue accents anywhere.**
- **Navigation (3 calm tabs):** `Saturday` | `Club Teas Email` | `Captain Link`.
- **Dietary requirements:** Only the 4 standard categories (**Vegetarian**, **Vegan**, **Gluten-free**, **Dairy-free**). Tapping a chip adds `+1` each time (with inline `−` step-down when `> 0`), plus a free-text **Allergies or Notes** field for specific foods. Do **not** add food-specific chips (e.g. baked beans or beef).
- **No menu section:** Do not add Saturday menu fields or display blocks.
- **Tidworth Oval guide:** Info-only modal & Thursday auto-email (keys at Leisure Centre `SP9 7QN`, 24h Helpdesk `01980 885103`, Oval `SP9 7SG` / `///caressing.aviators.badly`, Clarendon Social Club `SP9 7QA` free picnic teas, On Arrival & Lock-Up bullets). **No interactive checklist.**
- **Automated weekly triggers (`Europe/London`):**
  - Mon 08:00 — `syncFixturesFromStats`
  - Wed 17:00 — `sendWednesdayNudges`
  - Thu 09:00 — `sendThursdayTidworthGuides`
  - Thu 18:00 — `sendThursdayClubTeasEmail` (skips gracefully and alerts `COORDINATOR_EMAIL` while `CLUB_TEAS_EMAIL` is blank)
