/**
 * Salisbury Hockey Club — Matchday Teas & Umpires (Google Apps Script Backend)
 *
 * Lives privately inside Dave Hillier's Google Sheet in Google Drive.
 * Powers https://teas.dave-hillier.co.uk with:
 *   - Coordinator PIN-gated dashboard & management API
 *   - Single-fixture zero-login Captain RSVP links (Home & Away)
 *   - Opposition invite emails (Skew Bridge or Tidworth Oval auto-details)
 *   - Automated weekly triggers (all configurable in Admin Settings, UK time):
 *       Mon 08:00 — syncFixturesFromStats (syncs stats.json + emails unconfirmed home & derby captains)
 *       Mon 20:00 — sendMondayUninvitedOppAlert (alerts coordinator if any non-derby fixture is uninvited)
 *       Tue 12:00 — sendTuesdayCaptainNudge (gentle reminder before the 5pm Tuesday deadline)
 *       Wed 12:00 — sendWednesdayNudges (unconfirmed SHC captains + 1 polite away reminder)
 *       Thu 07:00 — sendThursdayClubTeasEmail (Skew Bridge vs Tidworth order + 11+11+2u/2 veg deadline defaults)
 *       Thu 08:00 — checkClubTeasWatchdog (+1h backup check; sends only if clubEmailSentAt is still blank)
 *       Thu 09:00 — sendThursdayTidworthGuides (info-only guide to Tidworth home captains)
 *
 * IMPORTANT: Never commit real PINs, emails, or Sheet data into GitHub.
 * Change COORDINATOR_PIN under: Project Settings -> Script Properties.
 */

var SHEET_SETTINGS = "Settings";
var SHEET_FIXTURES = "Fixtures";
var SHEET_CONTACTS = "Contacts";
var SHEET_AUDIT = "AuditLog";

var FIXTURE_HEADERS = [
  "fixtureId", "matchdayDate", "matchdayLabel", "time", "section",
  "homeTeam", "awayTeam", "isDerby", "division", "venue", "venueLabel", "teasMode",
  "homePlayers", "includeUmpires", "homeVeg", "homeVegan", "homeGf", "homeDf", "homeNotes", "homeConfirmed",
  "awayPlayers", "awayVeg", "awayVegan", "awayGf", "awayDf", "awayNotes", "awayConfirmed",
  "awayEmail", "inviteSentAt", "inviteCount", "autoRemind", "reminderSentAt",
  "umpSource", "umpires", "keyHolder",
  "homeToken", "awayToken", "locked", "clubEmailSentAt", "updatedAt", "homeRequestSentAt", "umpireTeas", "umpireNotes"
];

var CONTACT_HEADERS = ["type", "teamName", "email", "updatedAt", "contactName", "phone", "teamToken"];
var AUDIT_HEADERS = ["timestamp", "actor", "action", "detail"];

var DEFAULT_SKEW_BRIDGE_INFO = "Salisbury & South Wilts Sports Club, Skewbridge, Wilton Road, Salisbury SP2 9NY. Parking and changing facilities are both available on-site, close to the pitch.";
var DEFAULT_TIDWORTH_INFO = "Tidworth Oval, 3 Hampshire Cross, Tidworth SP9 7SG. Gate What3Words: ///caressing.aviators.badly (overflow parking outside Tidworth Barracks past the 3G Astro). Post-match picnic teas are at Clarendon Social Club (SP9 7QA) \u2014 free use for visiting sides; drinks available at the bar.";
var DEFAULT_UMPIRES_SHC = "we will provide two umpires unless you tell us otherwise. Names will be confirmed on GMS ahead of the fixture.";
var DEFAULT_UMPIRES_SC = "South Central neutral umpires are appointed for this fixture. Names will be confirmed on GMS ahead of the fixture.";
var DEFAULT_KIT_INFO = "Salisbury will be playing in their home kit which comprises of maroon/dark red tops, black shorts and black socks.";
var DEFAULT_SIGN_OFF = "Salisbury Hockey Club";
var DEFAULT_PHOTO_NOTICE = "Please be aware that Salisbury Hockey Club may take photographs and videos during matches and club activities for use on social media and to help promote SHC and hockey more generally. We may also have matches filmed for training purposes and to support GCSE/A level studies.\nWe want everyone to feel comfortable and enjoy their hockey. If anyone in your team would prefer not to be included in photographs or videos, please ensure they email comms@salisburyhockeyclub.co.uk in advance and inform the Salisbury team captain on the day.";

var WEEKDAY_NAMES = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"];
var WEEKDAY_SHORT = {
  MONDAY: "Mon",
  TUESDAY: "Tue",
  WEDNESDAY: "Wed",
  THURSDAY: "Thu",
  FRIDAY: "Fri",
  SATURDAY: "Sat",
  SUNDAY: "Sun"
};

var WEEKLY_SCHEDULES = [
  { key: "home_mon", fn: "syncFixturesFromStats", toggleKey: "AUTO_EMAIL_HOME_CAPTAINS_MON", dayKey: "SCHED_HOME_MON_DAY", hourKey: "SCHED_HOME_MON_HOUR", defDay: "MONDAY", defHour: 8, shortLabel: "Sync & Home Captains" },
  { key: "opp_alert", fn: "sendMondayUninvitedOppAlert", toggleKey: "AUTO_ALERT_UNINVITED_OPP", dayKey: "SCHED_OPP_ALERT_DAY", hourKey: "SCHED_OPP_ALERT_HOUR", defDay: "MONDAY", defHour: 20, shortLabel: "Uninvited Opp Alert" },
  { key: "tue_nudge", fn: "sendTuesdayCaptainNudge", toggleKey: "AUTO_NUDGE_TUE", dayKey: "SCHED_TUE_NUDGE_DAY", hourKey: "SCHED_TUE_NUDGE_HOUR", defDay: "TUESDAY", defHour: 12, shortLabel: "Pre-deadline Nudge" },
  { key: "wed_nudge", fn: "sendWednesdayNudges", toggleKey: "AUTO_NUDGE_WED", dayKey: "SCHED_WED_NUDGE_DAY", hourKey: "SCHED_WED_NUDGE_HOUR", defDay: "WEDNESDAY", defHour: 12, shortLabel: "Captain & Opp Reminders" },
  { key: "club_email", fn: "sendThursdayClubTeasEmail", toggleKey: "AUTO_SEND_CLUB_THU", dayKey: "SCHED_CLUB_EMAIL_DAY", hourKey: "SCHED_CLUB_EMAIL_HOUR", defDay: "THURSDAY", defHour: 7, shortLabel: "Club Teas Email" },
  { key: "tidworth", fn: "sendThursdayTidworthGuides", toggleKey: "AUTO_TIDWORTH_THU", dayKey: "SCHED_TIDWORTH_DAY", hourKey: "SCHED_TIDWORTH_HOUR", defDay: "THURSDAY", defHour: 9, shortLabel: "Tidworth Info" }
];

var DEFAULT_SETTINGS = [
  ["CLUB_TEAS_EMAIL", ""],
  ["AUTO_EMAIL_HOME_CAPTAINS_MON", "TRUE"],
  ["AUTO_ALERT_UNINVITED_OPP", "TRUE"],
  ["AUTO_NUDGE_TUE", "TRUE"],
  ["AUTO_SEND_CLUB_THU", "TRUE"],
  ["AUTO_NUDGE_WED", "TRUE"],
  ["AUTO_TIDWORTH_THU", "TRUE"],
  ["LOCK_AFTER_CLUB_EMAIL", "TRUE"],
  ["AUTO_DEFAULT_UNCONFIRMED", "TRUE"],
  ["CLUB_WATCHDOG_ENABLED", "TRUE"],
  ["BCC_COORDINATOR_ON_CLUB_EMAIL", "TRUE"],
  ["SCHED_HOME_MON_DAY", "MONDAY"],
  ["SCHED_HOME_MON_HOUR", "8"],
  ["SCHED_OPP_ALERT_DAY", "MONDAY"],
  ["SCHED_OPP_ALERT_HOUR", "20"],
  ["SCHED_TUE_NUDGE_DAY", "TUESDAY"],
  ["SCHED_TUE_NUDGE_HOUR", "12"],
  ["SCHED_WED_NUDGE_DAY", "WEDNESDAY"],
  ["SCHED_WED_NUDGE_HOUR", "12"],
  ["SCHED_CLUB_EMAIL_DAY", "THURSDAY"],
  ["SCHED_CLUB_EMAIL_HOUR", "7"],
  ["SCHED_TIDWORTH_DAY", "THURSDAY"],
  ["SCHED_TIDWORTH_HOUR", "9"],
  ["COORDINATOR_EMAIL", "hockey@dave-hillier.co.uk"],
  ["SENDER_EMAIL", ""],
  ["SITE_URL", "https://teas.dave-hillier.co.uk"],
  ["STATS_URL", "https://hockey.dave-hillier.co.uk/data/stats.json"],
  ["INVITE_EXTRA_INFO", ""],
  ["INVITE_SKEW_BRIDGE_INFO", DEFAULT_SKEW_BRIDGE_INFO],
  ["INVITE_TIDWORTH_INFO", DEFAULT_TIDWORTH_INFO],
  ["INVITE_UMPIRES_SHC", DEFAULT_UMPIRES_SHC],
  ["INVITE_UMPIRES_SC", DEFAULT_UMPIRES_SC],
  ["INVITE_KIT_INFO", DEFAULT_KIT_INFO],
  ["INVITE_SIGN_OFF", DEFAULT_SIGN_OFF],
  ["INVITE_PHOTO_NOTICE", DEFAULT_PHOTO_NOTICE]
];

var SC_NEUTRAL_TEAMS = {
  "Ladies 1s": true,
  "Ladies 2s": true,
  "Men\u2019s 1s": true
};

var MAX_INVITES_PER_FIXTURE = 3;
var MAX_OPP_EMAILS = 5;
var EMAIL_RETRY_ATTEMPTS = 3;
var LOW_QUOTA_THRESHOLD = 20;
var WATCHDOG_FN = "checkClubTeasWatchdog";

/* -------------------------------------------------------------------------- */
/* One-time setup & weekly trigger installation                               */
/* -------------------------------------------------------------------------- */

function initialSetup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureSheet_(ss, SHEET_SETTINGS, ["key", "value"]);
  ensureSheet_(ss, SHEET_FIXTURES, FIXTURE_HEADERS);
  ensureSheet_(ss, SHEET_CONTACTS, CONTACT_HEADERS);
  ensureSheet_(ss, SHEET_AUDIT, AUDIT_HEADERS);

  // Seed missing settings without overwriting values the user has edited
  var settingsSheet = ss.getSheetByName(SHEET_SETTINGS);
  var existingKeys = {};
  var sRows = settingsSheet.getDataRange().getValues();
  for (var i = 1; i < sRows.length; i++) {
    existingKeys[String(sRows[i][0] || "").trim()] = true;
  }
  DEFAULT_SETTINGS.forEach(function (pair) {
    if (!existingKeys[pair[0]]) {
      settingsSheet.appendRow([pair[0], safeCell_(pair[1])]);
    }
  });

  // Initialize default PIN in Script Properties only if unset
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty("COORDINATOR_PIN")) {
    props.setProperty("COORDINATOR_PIN", "SHC2027");
    Logger.log("Default COORDINATOR_PIN set to SHC2027. Change it immediately in Project Settings -> Script Properties.");
  }

  installWeeklyTriggers_();
  syncFixturesFromStats(true);
  logAudit_("system", "initialSetup", "Sheets created and weekly triggers installed");
}

function installTriggers() {
  installWeeklyTriggers_();
  logAudit_("system", "installTriggers", "Weekly triggers refreshed");
}

function authorizeSenderAlias() {
  var aliases = GmailApp.getAliases();
  var primary = "";
  try { primary = Session.getEffectiveUser().getEmail() || ""; } catch (e) {}
  Logger.log("Primary account: " + primary);
  Logger.log("Verified Gmail 'Send mail as' aliases: " + (aliases.length ? aliases.join(", ") : "(none yet)"));
  return aliases;
}

function normalizeWeekDay_(val, fallback) {
  var clean = String(val || "").trim().toUpperCase();
  if (WEEKDAY_NAMES.indexOf(clean) !== -1) return clean;
  return fallback;
}

function formatHour24_(h) {
  var n = clampInt_(h, 0, 23, 0);
  return (n < 10 ? "0" : "") + n + ":00";
}

function formatScheduleShort_(dayName, hourNum) {
  var d = normalizeWeekDay_(dayName, "THURSDAY");
  return (WEEKDAY_SHORT[d] || "Thu") + " " + formatHour24_(hourNum);
}

function getScheduleConfig_(settingsOpt) {
  var s = settingsOpt || getSettings_();
  var out = {};
  WEEKLY_SCHEDULES.forEach(function (item) {
    out[item.dayKey] = normalizeWeekDay_(s[item.dayKey], item.defDay);
    out[item.hourKey] = String(clampInt_(s[item.hourKey], 0, 23, item.defHour));
  });
  return out;
}

function computeWatchdogSchedule_(clubDay, clubHour) {
  var dayIdx = WEEKDAY_NAMES.indexOf(normalizeWeekDay_(clubDay, "THURSDAY"));
  if (dayIdx === -1) dayIdx = 3;
  var h = clampInt_(clubHour, 0, 23, 7);
  if (h < 23) {
    return { day: WEEKDAY_NAMES[dayIdx], hour: h + 1 };
  }
  return { day: WEEKDAY_NAMES[(dayIdx + 1) % 7], hour: 0 };
}

function installWeeklyTriggers_(settingsOpt) {
  var managed = {};
  WEEKLY_SCHEDULES.forEach(function (item) {
    managed[item.fn] = true;
  });
  managed[WATCHDOG_FN] = true;

  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (managed[t.getHandlerFunction()]) {
      ScriptApp.deleteTrigger(t);
    }
  });

  var sched = getScheduleConfig_(settingsOpt);
  var tz = "Europe/London";
  WEEKLY_SCHEDULES.forEach(function (item) {
    var dayName = sched[item.dayKey];
    var hourNum = clampInt_(sched[item.hourKey], 0, 23, item.defHour);
    ScriptApp.newTrigger(item.fn)
      .timeBased()
      .onWeekDay(ScriptApp.WeekDay[dayName])
      .atHour(hourNum)
      .inTimezone(tz)
      .create();
  });

  var wd = computeWatchdogSchedule_(sched.SCHED_CLUB_EMAIL_DAY, sched.SCHED_CLUB_EMAIL_HOUR);
  ScriptApp.newTrigger(WATCHDOG_FN)
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay[wd.day])
    .atHour(wd.hour)
    .inTimezone(tz)
    .create();
}

function syncWeeklyTriggersSafe_(settingsOpt) {
  try {
    installWeeklyTriggers_(settingsOpt);
    return true;
  } catch (err) {
    Logger.log("Could not update weekly triggers automatically: " + err);
    return false;
  }
}

function ensureSheet_(ss, name, headers) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/* -------------------------------------------------------------------------- */
/* Security, validation & formatting helpers                                  */
/* -------------------------------------------------------------------------- */

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function safeEqual_(a, b) {
  var sa = String(a == null ? "" : a);
  var sb = String(b == null ? "" : b);
  var len = Math.max(sa.length, sb.length);
  var diff = sa.length ^ sb.length;
  for (var i = 0; i < len; i++) {
    diff |= (sa.charCodeAt(i) || 0) ^ (sb.charCodeAt(i) || 0);
  }
  return diff === 0 && sa.length > 0;
}

function isValidPin_(pin) {
  var stored = PropertiesService.getScriptProperties().getProperty("COORDINATOR_PIN") || "";
  if (!stored) return false;
  return safeEqual_(String(pin || "").trim(), stored.trim());
}

function isAdminPinConfigured_() {
  var stored = String(PropertiesService.getScriptProperties().getProperty("ADMIN_PIN") || "").trim();
  return stored.length > 0;
}

function isValidAdminPin_(pin) {
  var stored = String(PropertiesService.getScriptProperties().getProperty("ADMIN_PIN") || "").trim();
  if (!stored) return false;
  return safeEqual_(String(pin || "").trim(), stored);
}

function adminAuthError_(pin) {
  if (!isAdminPinConfigured_()) {
    return "Admin PIN is not set yet. Add ADMIN_PIN in Apps Script \u2192 Project Settings \u2192 Script Properties.";
  }
  if (!isValidAdminPin_(pin)) {
    return "Incorrect Admin PIN.";
  }
  return "";
}

function safeCell_(val) {
  if (typeof val === "boolean" || typeof val === "number") return val;
  var s = String(val == null ? "" : val);
  if (/^[=+\-@\t\r]/.test(s)) {
    return "'" + s;
  }
  return s;
}

function escapeHtml_(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function clampInt_(val, min, max, fallback) {
  var n = Number(val);
  if (!isFinite(n)) return fallback;
  n = Math.round(n);
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

function cleanStr_(val, maxLen) {
  var s = String(val == null ? "" : val).trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function cleanMultiline_(val, maxLen) {
  var s = String(val == null ? "" : val).replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function formatMultilineHtml_(text) {
  var raw = String(text == null ? "" : text).replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!raw) return "";
  return raw.split("\n").map(function (line) {
    var trimmed = line.trim();
    if (!trimmed) return '<div style="height:6px;"></div>';
    var m = trimmed.match(/^([A-Za-z0-9 &\/-]{2,28}):\s*(.*)$/);
    if (m && !/^https?$/i.test(m[1])) {
      return '<div><strong>' + escapeHtml_(m[1]) + ':</strong> ' + escapeHtml_(m[2]) + '</div>';
    }
    return '<div>' + escapeHtml_(trimmed) + '</div>';
  }).join("");
}

function formatNoticeParagraphsHtml_(text) {
  var raw = String(text == null ? "" : text).replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!raw) return "";
  var lines = raw.split("\n").map(function (line) { return line.trim(); }).filter(Boolean);
  return lines.map(function (line, idx) {
    var safe = escapeHtml_(line).replace(
      /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g,
      '<a href="mailto:$1" style="color:#6f1a22;">$1</a>'
    );
    var margin = idx === lines.length - 1 ? "0" : "0 0 6px";
    return '<p style="margin:' + margin + ';">' + safe + '</p>';
  }).join("");
}

function isValidEmail_(email) {
  var s = String(email || "").trim();
  return s.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

function parseEmailList_(raw, maxCount) {
  var limit = maxCount || MAX_OPP_EMAILS;
  var parts = String(raw || "").split(/[,;\r\n]+/);
  var emails = [];
  var invalid = [];
  var seen = {};
  for (var i = 0; i < parts.length; i++) {
    var item = parts[i].trim();
    if (!item) continue;
    var angle = item.match(/<([^<>]+)>/);
    if (angle) item = angle[1].trim();
    var lower = item.toLowerCase();
    if (!isValidEmail_(lower)) {
      invalid.push(item);
      continue;
    }
    if (!seen[lower]) {
      seen[lower] = true;
      emails.push(lower);
    }
  }
  return {
    emails: emails,
    invalid: invalid,
    tooMany: emails.length > limit,
    formatted: emails.slice(0, limit).join(", ")
  };
}

function normalizeEmailList_(raw, maxCount) {
  var parsed = parseEmailList_(raw, maxCount);
  if (!parsed.emails.length || parsed.invalid.length || parsed.tooMany) return "";
  return parsed.formatted;
}

function firstValidEmail_(raw) {
  var parsed = parseEmailList_(raw, MAX_OPP_EMAILS);
  return parsed.emails.length ? parsed.emails[0] : "";
}

function toBool_(val) {
  if (typeof val === "boolean") return val;
  var s = String(val == null ? "" : val).trim().toUpperCase();
  return s === "TRUE" || s === "YES" || s === "1";
}

function settingBoolDefault_(settings, key, defaultVal) {
  if (!settings || settings[key] === undefined || settings[key] === null || String(settings[key]).trim() === "") {
    return defaultVal;
  }
  return toBool_(settings[key]);
}

function applyDeadlineDefaults_(fx, enabled) {
  var out = cloneObj_(fx, { _homeDefaulted: false, _awayDefaulted: false });
  if (!enabled || out.teasMode === "no") return out;
  if (!out.homeConfirmed) {
    out.homePlayers = 11;
    out.homeVeg = Math.max(clampInt_(out.homeVeg, 0, 30, 0), 1);
    out._homeDefaulted = true;
  }
  if (!out.awayConfirmed) {
    out.awayPlayers = 11;
    out.awayVeg = Math.max(clampInt_(out.awayVeg, 0, 30, 0), 1);
    out._awayDefaulted = true;
  }
  return out;
}

function generateToken_() {
  var raw = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
  return raw.slice(0, 32).toLowerCase();
}

function formatIsoNow_() {
  return new Date().toISOString();
}

function formatShortUkTimestamp_(dateObj) {
  var d = dateObj || new Date();
  return Utilities.formatDate(d, "Europe/London", "EEE HH:mm");
}

function formatMatchdayLabel_(isoDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ""))) return String(isoDate || "");
  var parts = isoDate.split("-");
  var d = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12, 0, 0));
  var dayNum = Number(parts[2]);
  var suffix = (dayNum >= 11 && dayNum <= 13) ? "th"
    : (dayNum % 10 === 1 ? "st" : dayNum % 10 === 2 ? "nd" : dayNum % 10 === 3 ? "rd" : "th");
  var weekday = Utilities.formatDate(d, "UTC", "EEEE");
  var monthYear = Utilities.formatDate(d, "UTC", "MMMM yyyy");
  return weekday + " " + dayNum + suffix + " " + monthYear;
}

function formatShortDate_(isoDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ""))) return String(isoDate || "");
  var parts = isoDate.split("-");
  var d = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12, 0, 0));
  return Utilities.formatDate(d, "UTC", "EEE d MMM");
}

function formatCommaDate_(isoDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ""))) return String(isoDate || "");
  var parts = isoDate.split("-");
  var d = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12, 0, 0));
  return Utilities.formatDate(d, "UTC", "EEEE, d MMMM yyyy");
}

function formatSlashDate_(isoDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ""))) return String(isoDate || "");
  var parts = isoDate.split("-");
  var d = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12, 0, 0));
  return Utilities.formatDate(d, "UTC", "dd/MM/yy");
}

function formatMatchWeekday_(isoDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ""))) return "Saturday";
  var parts = isoDate.split("-");
  var d = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12, 0, 0));
  return Utilities.formatDate(d, "UTC", "EEEE");
}

function formatTeasDeadlineDate_(isoDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ""))) return "Tuesday";
  var parts = isoDate.split("-");
  var d = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12, 0, 0));
  var dow = d.getUTCDay(); // 0=Sun..2=Tue..6=Sat
  var back = (dow - 2 + 7) % 7 || 7; // Always preceding Tuesday
  d.setUTCDate(d.getUTCDate() - back);
  return Utilities.formatDate(d, "UTC", "EEEE d MMMM");
}

function formatFullSalisburyTeam_(homeTeam) {
  var t = String(homeTeam || "").trim();
  if (!t) return "Salisbury";
  if (/^salisbury\b/i.test(t)) return t;
  return "Salisbury " + t;
}

function buildCaptainContactParts_(fullHome, cap, ccEmail) {
  var name = cap ? String(cap.contactName || "").trim() : "";
  var phone = cap ? String(cap.phone || "").trim() : "";
  var email = cap ? String(cap.email || "").trim() : "";
  if (!email && ccEmail && isValidEmail_(ccEmail)) {
    email = String(ccEmail).trim();
  }
  var hasCc = Boolean(ccEmail && isValidEmail_(ccEmail));
  if (!name && !phone && !email) {
    return { text: "", html: "" };
  }
  var firstName = name ? name.split(/\s+/)[0] : "";
  var ccText = hasCc ? (" " + (firstName || "They") + (firstName ? " is" : " are") + " cc'd into this email.") : "";
  var ccHtml = hasCc ? (" " + escapeHtml_(firstName || "They") + (firstName ? " is" : " are") + " cc\u2019d into this email.") : "";
  var mailHtml = email
    ? '<a href="mailto:' + escapeHtml_(email) + '" style="color:#6f1a22;text-decoration:underline;">' + escapeHtml_(email) + '</a>'
    : "";

  if (name && phone && email) {
    return {
      text: "The " + fullHome + " captain/contact is " + name + ". Their contact number is " + phone + " and email is " + email + " should you need them." + ccText,
      html: "The " + escapeHtml_(fullHome) + " captain/contact is <strong>" + escapeHtml_(name) + "</strong>. Their contact number is " + escapeHtml_(phone) + " and email is " + mailHtml + " should you need them." + ccHtml
    };
  }
  if (name && email) {
    return {
      text: "The " + fullHome + " captain/contact is " + name + " (" + email + ") should you need them." + ccText,
      html: "The " + escapeHtml_(fullHome) + " captain/contact is <strong>" + escapeHtml_(name) + "</strong> (" + mailHtml + ") should you need them." + ccHtml
    };
  }
  if (name && phone) {
    return {
      text: "The " + fullHome + " captain/contact is " + name + ". Their contact number is " + phone + " should you need them.",
      html: "The " + escapeHtml_(fullHome) + " captain/contact is <strong>" + escapeHtml_(name) + "</strong>. Their contact number is " + escapeHtml_(phone) + " should you need them."
    };
  }
  if (name) {
    return {
      text: "The " + fullHome + " captain/contact is " + name + ".",
      html: "The " + escapeHtml_(fullHome) + " captain/contact is <strong>" + escapeHtml_(name) + "</strong>."
    };
  }
  if (phone && email) {
    return {
      text: "The " + fullHome + " captain/contact number is " + phone + " and email is " + email + " should you need them." + ccText,
      html: "The " + escapeHtml_(fullHome) + " captain/contact number is " + escapeHtml_(phone) + " and email is " + mailHtml + " should you need them." + ccHtml
    };
  }
  if (phone) {
    return {
      text: "The " + fullHome + " captain/contact number is " + phone + " should you need it.",
      html: "The " + escapeHtml_(fullHome) + " captain/contact number is " + escapeHtml_(phone) + " should you need it."
    };
  }
  return {
    text: "The " + fullHome + " captain/contact email is " + email + " should you need it." + ccText,
    html: "The " + escapeHtml_(fullHome) + " captain/contact email is " + mailHtml + " should you need it." + ccHtml
  };
}

function isDateObj_(val) {
  return Object.prototype.toString.call(val) === "[object Date]" && !isNaN(val.getTime());
}

function pad2_(n) {
  return n < 10 ? "0" + n : String(n);
}

function normalizeDateCell_(val, tz) {
  var zone = tz || "Europe/London";
  if (isDateObj_(val)) {
    return Utilities.formatDate(val, zone, "yyyy-MM-dd");
  }
  var s = String(val == null ? "" : val).trim();
  if (!s) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  var months = {
    jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
    jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12"
  };
  var m = s.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2}),?\s+(\d{4})\b/i);
  if (m) {
    var mon = months[m[1].slice(0, 3).toLowerCase()];
    if (mon) return m[3] + "-" + mon + "-" + pad2_(Number(m[2]));
  }
  var parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    return Utilities.formatDate(parsed, zone, "yyyy-MM-dd");
  }
  return s;
}

function normalizeTimeCell_(val, displayVal, tz) {
  var zone = tz || "Europe/London";
  var disp = String(displayVal == null ? "" : displayVal).trim();
  var m;
  if (disp) {
    m = disp.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (m) return pad2_(Number(m[1])) + ":" + m[2];
    m = disp.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)$/i);
    if (m) {
      var h = Number(m[1]) % 12;
      if (m[3].toUpperCase() === "PM") h += 12;
      return pad2_(h) + ":" + m[2];
    }
  }
  if (isDateObj_(val)) {
    return Utilities.formatDate(val, zone, "HH:mm");
  }
  var s = String(val == null ? "" : val).trim();
  if (!s || /^tbc$/i.test(s)) return "TBC";
  m = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (m) return pad2_(Number(m[1])) + ":" + m[2];
  m = s.match(/\b(\d{1,2}):(\d{2}):\d{2}\b/);
  if (m) return pad2_(Number(m[1])) + ":" + m[2];
  return s;
}

function normalizeStampCell_(val, tz) {
  var zone = tz || "Europe/London";
  if (isDateObj_(val)) {
    return Utilities.formatDate(val, zone, "EEE HH:mm");
  }
  var s = String(val == null ? "" : val).trim();
  if (s && /GMT|UTC/i.test(s)) {
    var parsed = new Date(s);
    if (!isNaN(parsed.getTime())) {
      return Utilities.formatDate(parsed, zone, "EEE HH:mm");
    }
  }
  return s;
}

/**
 * Enforce SHC club naming rules:
 *   - Ladies with NO apostrophe ("Ladies 1s"–"Ladies 6s")
 *   - Men’s with apostrophe ("Men’s 1s"–"Men’s 4s", "Striders", "Strollers")
 */
function formatShcTeam(rawName, section) {
  var name = cleanStr_(rawName, 80);
  if (!name) return "";
  var lower = name.toLowerCase();
  if (lower.indexOf("stroller") !== -1) return "Strollers";
  if (lower.indexOf("strider") !== -1) return "Striders";

  var m = name.match(/^Salisbury\s+(\d+)\b/i);
  if (m) {
    if (section === "women") {
      return "Ladies " + m[1] + "s";
    }
    return "Men\u2019s " + m[1] + "s";
  }
  return name;
}

function umpireTeasCount_(fx) {
  if (fx.teasMode === "no") return 0;
  if (fx.umpireTeas !== undefined && fx.umpireTeas !== "" && fx.umpireTeas !== null && isFinite(Number(fx.umpireTeas))) {
    return clampInt_(fx.umpireTeas, 0, 2, fx.includeUmpires ? 2 : 0);
  }
  return fx.includeUmpires ? 2 : 0;
}

function homeTotal_(fx) {
  if (fx.teasMode === "no") return 0;
  return clampInt_(fx.homePlayers, 0, 30, 0) + umpireTeasCount_(fx);
}

function awayTotal_(fx) {
  if (fx.teasMode === "no") return 0;
  return clampInt_(fx.awayPlayers, 0, 30, 0);
}

function combinedDiet_(fx) {
  var parts = [fx.homeNotes, fx.awayNotes]
    .map(function (s) { return String(s || "").trim(); })
    .filter(Boolean);
  var umpNote = String(fx.umpireNotes || "").trim();
  if (umpireTeasCount_(fx) > 0 && umpNote) {
    parts.push("Umpires: " + umpNote);
  }
  return {
    veg: clampInt_(fx.homeVeg, 0, 30, 0) + clampInt_(fx.awayVeg, 0, 30, 0),
    vegan: clampInt_(fx.homeVegan, 0, 30, 0) + clampInt_(fx.awayVegan, 0, 30, 0),
    gf: clampInt_(fx.homeGf, 0, 30, 0) + clampInt_(fx.awayGf, 0, 30, 0),
    df: clampInt_(fx.homeDf, 0, 30, 0) + clampInt_(fx.awayDf, 0, 30, 0),
    notes: parts.join("; ")
  };
}

function dietShortText_(d) {
  var parts = [];
  if (d.veg) parts.push(d.veg + " Veg");
  if (d.vegan) parts.push(d.vegan + " Vegan");
  if (d.gf) parts.push(d.gf + " GF");
  if (d.df) parts.push(d.df + " DF");
  if (d.notes) parts.push(d.notes);
  return parts.length ? parts.join(", ") : "Standard";
}

/* -------------------------------------------------------------------------- */
/* Sheet read / write helpers                                                 */
/* -------------------------------------------------------------------------- */

function getSettings_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureSheet_(ss, SHEET_SETTINGS, ["key", "value"]);
  var rows = sheet.getDataRange().getValues();
  var out = {};
  DEFAULT_SETTINGS.forEach(function (pair) { out[pair[0]] = pair[1]; });
  for (var i = 1; i < rows.length; i++) {
    var k = String(rows[i][0] || "").trim();
    if (k) out[k] = String(rows[i][1] == null ? "" : rows[i][1]).trim();
  }
  return out;
}

function saveSettingsMap_(updates) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureSheet_(ss, SHEET_SETTINGS, ["key", "value"]);
  var rows = sheet.getDataRange().getValues();
  var rowIndexByKey = {};
  for (var i = 1; i < rows.length; i++) {
    var k = String(rows[i][0] || "").trim();
    if (k) rowIndexByKey[k] = i + 1;
  }
  Object.keys(updates).forEach(function (key) {
    var val = safeCell_(updates[key]);
    if (rowIndexByKey[key]) {
      sheet.getRange(rowIndexByKey[key], 2).setValue(val);
    } else {
      sheet.appendRow([key, val]);
    }
  });
}

function rowToFixture_(row, displayRow, tz) {
  var obj = {};
  FIXTURE_HEADERS.forEach(function (h, i) { obj[h] = row[i]; });
  var timeIdx = FIXTURE_HEADERS.indexOf("time");
  var cleanDate = normalizeDateCell_(obj.matchdayDate, tz);
  var rawLabel = String(obj.matchdayLabel || "").trim();
  var cleanLabel = (!rawLabel || /GMT|UTC|00:00:00/i.test(rawLabel))
    ? formatMatchdayLabel_(cleanDate)
    : rawLabel;
  var cleanTime = normalizeTimeCell_(obj.time, displayRow ? displayRow[timeIdx] : null, tz);
  var cleanUpdated = isDateObj_(obj.updatedAt) ? obj.updatedAt.toISOString() : String(obj.updatedAt || "");
  var incUmps = toBool_(obj.includeUmpires);
  var rawUt = obj.umpireTeas;
  var umpireTeas = (rawUt !== "" && rawUt !== null && rawUt !== undefined && isFinite(Number(rawUt)))
    ? clampInt_(rawUt, 0, 2, incUmps ? 2 : 0)
    : (incUmps ? 2 : 0);
  return {
    fixtureId: String(obj.fixtureId || ""),
    matchdayDate: cleanDate,
    matchdayLabel: cleanLabel,
    time: cleanTime,
    section: obj.section === "women" ? "women" : "men",
    homeTeam: String(obj.homeTeam || ""),
    awayTeam: String(obj.awayTeam || ""),
    isDerby: toBool_(obj.isDerby),
    division: String(obj.division || ""),
    venue: String(obj.venue || "skew_bridge"),
    venueLabel: String(obj.venueLabel || "Skew Bridge"),
    teasMode: String(obj.teasMode || "yes"),
    homePlayers: clampInt_(obj.homePlayers, 0, 30, 12),
    includeUmpires: umpireTeas > 0,
    homeVeg: clampInt_(obj.homeVeg, 0, 30, 0),
    homeVegan: clampInt_(obj.homeVegan, 0, 30, 0),
    homeGf: clampInt_(obj.homeGf, 0, 30, 0),
    homeDf: clampInt_(obj.homeDf, 0, 30, 0),
    homeNotes: String(obj.homeNotes || ""),
    homeConfirmed: toBool_(obj.homeConfirmed),
    awayPlayers: clampInt_(obj.awayPlayers, 0, 30, 0),
    awayVeg: clampInt_(obj.awayVeg, 0, 30, 0),
    awayVegan: clampInt_(obj.awayVegan, 0, 30, 0),
    awayGf: clampInt_(obj.awayGf, 0, 30, 0),
    awayDf: clampInt_(obj.awayDf, 0, 30, 0),
    awayNotes: String(obj.awayNotes || ""),
    awayConfirmed: toBool_(obj.awayConfirmed),
    awayEmail: String(obj.awayEmail || ""),
    inviteSentAt: normalizeStampCell_(obj.inviteSentAt, tz),
    inviteCount: clampInt_(obj.inviteCount, 0, 99, 0),
    autoRemind: toBool_(obj.autoRemind),
    reminderSentAt: normalizeStampCell_(obj.reminderSentAt, tz),
    umpSource: obj.umpSource === "sc" ? "sc" : "shc",
    umpires: String(obj.umpires || "TBC"),
    keyHolder: String(obj.keyHolder || ""),
    homeToken: String(obj.homeToken || ""),
    awayToken: String(obj.awayToken || ""),
    locked: toBool_(obj.locked),
    clubEmailSentAt: normalizeStampCell_(obj.clubEmailSentAt, tz),
    updatedAt: cleanUpdated,
    homeRequestSentAt: normalizeStampCell_(obj.homeRequestSentAt, tz),
    umpireTeas: umpireTeas,
    umpireNotes: String(obj.umpireNotes || "")
  };
}

function ensureFixtureHeaders_(sheet) {
  if (sheet.getLastRow() >= 1 && sheet.getRange) {
    var totalCols = FIXTURE_HEADERS.length;
    if (sheet.getMaxColumns && sheet.getMaxColumns() < totalCols) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), totalCols - sheet.getMaxColumns());
    }
    for (var col = 41; col <= totalCols; col++) {
      var existing = String(sheet.getRange(1, col).getValue() || "").trim();
      if (!existing) {
        sheet.getRange(1, col).setValue(FIXTURE_HEADERS[col - 1]);
      }
    }
  }
}

function fixtureToRow_(fx) {
  return FIXTURE_HEADERS.map(function (h) {
    return safeCell_(fx[h]);
  });
}

function setPlainTextDateCols_(sheet, rowIndex) {
  var dateCell = sheet.getRange(rowIndex, 2);
  if (dateCell && dateCell.setNumberFormat) {
    dateCell.setNumberFormat("@");
  }
  var timeCell = sheet.getRange(rowIndex, 4);
  if (timeCell && timeCell.setNumberFormat) {
    timeCell.setNumberFormat("@");
  }
}

function appendFixtureRow_(sheet, fx) {
  ensureFixtureHeaders_(sheet);
  var nextRow = sheet.getLastRow() + 1;
  if (sheet.getMaxRows && nextRow > sheet.getMaxRows()) {
    sheet.insertRowAfter(sheet.getMaxRows());
  }
  setPlainTextDateCols_(sheet, nextRow);
  sheet.getRange(nextRow, 1, 1, FIXTURE_HEADERS.length).setValues([fixtureToRow_(fx)]);
}

function readAllFixtures_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureSheet_(ss, SHEET_FIXTURES, FIXTURE_HEADERS);
  ensureFixtureHeaders_(sheet);
  var tz = (ss.getSpreadsheetTimeZone && ss.getSpreadsheetTimeZone()) || "Europe/London";
  var range = sheet.getDataRange();
  var rows = range.getValues();
  var dispRows = range.getDisplayValues ? range.getDisplayValues() : null;
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0] || "").trim()) {
      out.push({
        rowIndex: i + 1,
        fixture: rowToFixture_(rows[i], dispRows ? dispRows[i] : null, tz)
      });
    }
  }
  return out;
}

function findFixtureById_(fixtureId) {
  var target = String(fixtureId || "").trim();
  var all = readAllFixtures_();
  for (var i = 0; i < all.length; i++) {
    if (all[i].fixture.fixtureId === target) return all[i];
  }
  return null;
}

function findFixtureByToken_(token) {
  var target = String(token || "").trim().toLowerCase();
  if (!/^[a-f0-9]{16,64}$/.test(target)) return null;
  var all = readAllFixtures_();
  for (var i = 0; i < all.length; i++) {
    var fx = all[i].fixture;
    if (fx.homeToken && safeEqual_(fx.homeToken.toLowerCase(), target)) {
      return { rowIndex: all[i].rowIndex, fixture: fx, side: "home" };
    }
    if (fx.awayToken && safeEqual_(fx.awayToken.toLowerCase(), target)) {
      return { rowIndex: all[i].rowIndex, fixture: fx, side: "away" };
    }
  }
  return null;
}

function updateFixtureRow_(rowIndex, fx) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureSheet_(ss, SHEET_FIXTURES, FIXTURE_HEADERS);
  ensureFixtureHeaders_(sheet);
  fx.updatedAt = formatIsoNow_();
  setPlainTextDateCols_(sheet, rowIndex);
  sheet.getRange(rowIndex, 1, 1, FIXTURE_HEADERS.length).setValues([fixtureToRow_(fx)]);
}

function normalizeTeamKey_(name) {
  return String(name == null ? "" : name)
    .trim()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function ensureContactHeaders_(sheet) {
  if (sheet.getLastRow() >= 1 && sheet.getRange) {
    if (sheet.getMaxColumns && sheet.getMaxColumns() < CONTACT_HEADERS.length) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), CONTACT_HEADERS.length - sheet.getMaxColumns());
    }
    var col5 = String(sheet.getRange(1, 5).getValue() || "").trim();
    var col6 = String(sheet.getRange(1, 6).getValue() || "").trim();
    var col7 = String(sheet.getRange(1, 7).getValue() || "").trim();
    if (!col5) sheet.getRange(1, 5).setValue("contactName");
    if (!col6) sheet.getRange(1, 6).setValue("phone");
    if (!col7) sheet.getRange(1, 7).setValue("teamToken");
  }
}

function readContacts_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureSheet_(ss, SHEET_CONTACTS, CONTACT_HEADERS);
  ensureContactHeaders_(sheet);
  var range = sheet.getDataRange();
  var rows = range.getValues();
  var dispRows = range.getDisplayValues ? range.getDisplayValues() : null;
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    var type = String(rows[i][0] || "opposition").trim();
    var teamName = String(rows[i][1] || "").trim();
    var email = String(rows[i][2] || "").trim();
    var contactName = String(rows[i][4] || "").trim();
    var rawPhone = (dispRows && dispRows[i] && dispRows[i][5] !== undefined && String(dispRows[i][5]).trim() !== "")
      ? String(dispRows[i][5]).trim()
      : String(rows[i][5] || "").trim();
    var teamToken = String(rows[i][6] || "").trim();
    if (!teamName) continue;
    if (type === "home_captain" ? (email || contactName || rawPhone || teamToken) : email) {
      out.push({
        type: type,
        teamName: teamName,
        email: email,
        updatedAt: isDateObj_(rows[i][3]) ? rows[i][3].toISOString() : String(rows[i][3] || ""),
        contactName: contactName,
        phone: rawPhone,
        teamToken: teamToken
      });
    }
  }
  return out;
}

function ensureTeamTokens_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureSheet_(ss, SHEET_CONTACTS, CONTACT_HEADERS);
  ensureContactHeaders_(sheet);
  var rows = sheet.getDataRange().getValues();
  var changed = false;
  for (var i = 1; i < rows.length; i++) {
    var type = String(rows[i][0] || "").trim();
    var teamName = String(rows[i][1] || "").trim();
    var existingTok = String(rows[i][6] || "").trim();
    if (type === "home_captain" && teamName && !existingTok) {
      var tok = generateToken_();
      var cell = sheet.getRange(i + 1, 7);
      if (cell && cell.setNumberFormat) cell.setNumberFormat("@");
      cell.setValue(tok);
      changed = true;
    }
  }
  return changed;
}

function getHomeCaptainContact_(teamName) {
  var target = normalizeTeamKey_(teamName);
  if (!target) return null;
  var contacts = readContacts_();
  for (var i = 0; i < contacts.length; i++) {
    var c = contacts[i];
    if (c.type === "home_captain" && normalizeTeamKey_(c.teamName) === target) {
      return {
        teamName: c.teamName,
        contactName: String(c.contactName || "").trim(),
        phone: String(c.phone || "").trim(),
        email: isValidEmail_(c.email) ? String(c.email).trim().toLowerCase() : "",
        teamToken: String(c.teamToken || "").trim()
      };
    }
  }
  return null;
}

function getHomeCaptainEmail_(teamName) {
  var cap = getHomeCaptainContact_(teamName);
  return (cap && isValidEmail_(cap.email)) ? cap.email : "";
}

function findTeamByToken_(token) {
  var clean = String(token || "").trim().toLowerCase();
  if (!/^[a-f0-9]{16,64}$/.test(clean)) return null;
  var contacts = readContacts_();
  for (var i = 0; i < contacts.length; i++) {
    var c = contacts[i];
    if (c.type === "home_captain" && c.teamToken && safeEqual_(String(c.teamToken).trim().toLowerCase(), clean)) {
      return {
        teamName: c.teamName,
        teamToken: String(c.teamToken).trim()
      };
    }
  }
  return null;
}

function extractClubPrefix_(teamName) {
  var s = normalizeTeamKey_(teamName);
  if (!s) return "";
  var prev;
  do {
    prev = s;
    s = s.replace(/\s+(?:men's|mens|ladies|women's|womens|mixed|vets|dev|development|boys|girls)$/i, "").trim();
    s = s.replace(/\s+(?:\d+[a-z]?s?|[ivx]+|[a-z])$/i, "").trim();
  } while (s !== prev && s.length > 0);
  if (s.length < 4 || s === "salisbury") return "";
  return s;
}

function getExactOppositionEmail_(teamName, contactsOpt) {
  var target = normalizeTeamKey_(teamName);
  if (!target) return "";
  var contacts = contactsOpt || readContacts_();
  for (var i = 0; i < contacts.length; i++) {
    var c = contacts[i];
    if (c.type === "opposition" && normalizeTeamKey_(c.teamName) === target) {
      var norm = normalizeEmailList_(c.email, MAX_OPP_EMAILS);
      if (norm) return norm;
    }
  }
  return "";
}

function getSameClubOppositionContacts_(teamName, contactsOpt) {
  var prefix = extractClubPrefix_(teamName);
  if (!prefix) return [];
  var target = normalizeTeamKey_(teamName);
  var contacts = contactsOpt || readContacts_();
  var out = [];
  var seen = {};
  for (var i = 0; i < contacts.length; i++) {
    var c = contacts[i];
    if (c.type !== "opposition") continue;
    var norm = normalizeEmailList_(c.email, MAX_OPP_EMAILS);
    if (!norm) continue;
    var ck = normalizeTeamKey_(c.teamName);
    if (!ck || ck === target || seen[ck]) continue;
    if (extractClubPrefix_(c.teamName) === prefix) {
      seen[ck] = true;
      out.push({ teamName: c.teamName, email: norm });
      if (out.length >= 4) break;
    }
  }
  return out;
}

function upsertContact_(type, teamName, email) {
  var cleanType = type === "home_captain" ? "home_captain" : "opposition";
  var cleanTeam = cleanStr_(teamName, 80);
  var cleanEmail;
  if (cleanType === "home_captain") {
    cleanEmail = cleanStr_(email, 120).toLowerCase();
    if (!cleanTeam || !isValidEmail_(cleanEmail)) return;
  } else {
    cleanEmail = normalizeEmailList_(email, MAX_OPP_EMAILS);
    if (!cleanTeam || !cleanEmail || cleanEmail.length > 400) return;
  }

  var targetKey = normalizeTeamKey_(cleanTeam);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureSheet_(ss, SHEET_CONTACTS, CONTACT_HEADERS);
  ensureContactHeaders_(sheet);
  var rows = sheet.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0] || "") === cleanType &&
        normalizeTeamKey_(rows[i][1]) === targetKey) {
      sheet.getRange(i + 1, 3, 1, 2).setValues([[safeCell_(cleanEmail), formatIsoNow_()]]);
      if (cleanType === "home_captain" && !String(rows[i][6] || "").trim()) {
        var tokCell = sheet.getRange(i + 1, 7);
        if (tokCell && tokCell.setNumberFormat) tokCell.setNumberFormat("@");
        tokCell.setValue(generateToken_());
      }
      return;
    }
  }
  var nextRow = sheet.getLastRow() + 1;
  if (sheet.getMaxRows && nextRow > sheet.getMaxRows()) {
    sheet.insertRowAfter(sheet.getMaxRows());
  }
  var newTok = cleanType === "home_captain" ? generateToken_() : "";
  if (newTok) {
    var ntCell = sheet.getRange(nextRow, 7);
    if (ntCell && ntCell.setNumberFormat) ntCell.setNumberFormat("@");
  }
  sheet.getRange(nextRow, 1, 1, CONTACT_HEADERS.length).setValues([[
    cleanType, safeCell_(cleanTeam), safeCell_(cleanEmail), formatIsoNow_(), "", "", newTok
  ]]);
}

function logAudit_(actor, action, detail) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ensureSheet_(ss, SHEET_AUDIT, AUDIT_HEADERS);
    sheet.appendRow([formatIsoNow_(), safeCell_(cleanStr_(actor, 60)), safeCell_(cleanStr_(action, 60)), safeCell_(cleanStr_(detail, 400))]);
  } catch (err) {
    Logger.log("Audit log failed: " + err);
  }
}

function formatAuditStamp_(raw) {
  if (raw instanceof Date && !isNaN(raw.getTime())) {
    return Utilities.formatDate(raw, "Europe/London", "EEE dd/MM HH:mm");
  }
  var str = String(raw == null ? "" : raw).trim();
  if (!str) return "";
  var parsed = new Date(str);
  if (!isNaN(parsed.getTime()) && /^\d{4}-\d{2}-\d{2}/.test(str)) {
    return Utilities.formatDate(parsed, "Europe/London", "EEE dd/MM HH:mm");
  }
  return str;
}

function classifyAuditEntry_(actor, action, detail) {
  var act = String(action || "").trim();
  var det = String(detail || "");
  var jobActions = {
    sendOppositionEmail: true,
    sendClubEmail: true,
    sendHomeCaptainRequests: true,
    sendSingleHomeCaptainRequest: true,
    sendTuesdayCaptainNudge: true,
    sendWednesdayNudges: true,
    sendThursdayTidworthGuides: true,
    sendThursdayClubTeasEmail: true,
    sendMondayUninvitedOppAlert: true,
    clubTeasWatchdog: true,
    sendTestEmail: true,
    alert: true,
    lowQuota: true,
    syncFixturesFromStats: true,
    installTriggers: true
  };
  var category = "other";
  if (act === "emailSent" || act === "emailFailed") {
    category = "email";
  } else if (jobActions[act]) {
    category = "job";
  }

  var status = "info";
  if (act === "emailFailed" || /\bFAILED\b|failed:\s*\S|failed\s+[1-9]|Sync failed/i.test(det)) {
    status = "failed";
  } else if (act === "alert" || act === "lowQuota") {
    status = "alert";
  } else if (/\bskipped\b/i.test(det)) {
    status = "skipped";
  } else if (
    act === "emailSent" ||
    act === "sendClubEmail" ||
    act === "sendOppositionEmail" ||
    act === "sendSingleHomeCaptainRequest" ||
    act === "sendTestEmail" ||
    /backup send succeeded|verified already sent/i.test(det)
  ) {
    status = "sent";
  }
  return { category: category, status: status };
}

function readRecentAuditLogs_(limitOpt) {
  try {
    var maxRows = clampInt_(limitOpt, 1, 200, 80);
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(SHEET_AUDIT);
    if (!sheet) return [];
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) return [];
    var startRow = Math.max(2, lastRow - maxRows + 1);
    var numRows = lastRow - startRow + 1;
    var vals = sheet.getRange(startRow, 1, numRows, AUDIT_HEADERS.length).getDisplayValues();
    var out = [];
    for (var i = vals.length - 1; i >= 0; i--) {
      var row = vals[i];
      if (!row || (!String(row[0] || "").trim() && !String(row[2] || "").trim() && !String(row[3] || "").trim())) {
        continue;
      }
      var actor = String(row[1] || "");
      var action = String(row[2] || "");
      var detail = String(row[3] || "");
      var cls = classifyAuditEntry_(actor, action, detail);
      out.push({
        timestamp: formatAuditStamp_(row[0]),
        rawTimestamp: String(row[0] || ""),
        actor: actor,
        action: action,
        detail: detail,
        category: cls.category,
        status: cls.status
      });
    }
    return out;
  } catch (err) {
    Logger.log("Could not read audit log: " + err);
    return [];
  }
}

function logEmailSend_(action, to, subject, opts, errText) {
  var o = opts || {};
  var parts = ["To: " + String(to || "")];
  if (o.cc) parts.push("CC: " + String(o.cc));
  if (o.bcc) parts.push("BCC: " + String(o.bcc));
  if (subject) parts.push(String(subject));
  if (errText) parts.push("Error: " + String(errText));
  logAudit_("email", action, parts.join(" | "));
}

function inviteSettingsView_(settings) {
  return {
    INVITE_EXTRA_INFO: settings.INVITE_EXTRA_INFO || "",
    INVITE_SKEW_BRIDGE_INFO: settings.INVITE_SKEW_BRIDGE_INFO !== undefined ? settings.INVITE_SKEW_BRIDGE_INFO : DEFAULT_SKEW_BRIDGE_INFO,
    INVITE_TIDWORTH_INFO: settings.INVITE_TIDWORTH_INFO !== undefined ? settings.INVITE_TIDWORTH_INFO : DEFAULT_TIDWORTH_INFO,
    INVITE_UMPIRES_SHC: settings.INVITE_UMPIRES_SHC !== undefined ? settings.INVITE_UMPIRES_SHC : DEFAULT_UMPIRES_SHC,
    INVITE_UMPIRES_SC: settings.INVITE_UMPIRES_SC !== undefined ? settings.INVITE_UMPIRES_SC : DEFAULT_UMPIRES_SC,
    INVITE_KIT_INFO: settings.INVITE_KIT_INFO !== undefined ? settings.INVITE_KIT_INFO : DEFAULT_KIT_INFO,
    INVITE_SIGN_OFF: settings.INVITE_SIGN_OFF !== undefined ? settings.INVITE_SIGN_OFF : DEFAULT_SIGN_OFF,
    INVITE_PHOTO_NOTICE: settings.INVITE_PHOTO_NOTICE !== undefined ? settings.INVITE_PHOTO_NOTICE : DEFAULT_PHOTO_NOTICE
  };
}

function buildDashboardPayload_() {
  var all = readAllFixtures_().map(function (r) { return r.fixture; });
  all.sort(function (a, b) {
    var cmp = a.matchdayDate.localeCompare(b.matchdayDate);
    if (cmp !== 0) return cmp;
    return a.time.localeCompare(b.time);
  });
  var settings = getSettings_();
  var allContacts = readContacts_();
  var capEmailByKey = {};
  var capContactByKey = {};
  var oppContacts = [];
  allContacts.forEach(function (c) {
    if (c.type === "home_captain") {
      var k = normalizeTeamKey_(c.teamName);
      if (isValidEmail_(c.email)) capEmailByKey[k] = true;
      if (c.email || c.contactName || c.phone) capContactByKey[k] = true;
    } else if (c.type === "opposition") {
      oppContacts.push(c);
    }
  });
  var safeFixtures = all.map(function (fx) {
    var copy = {};
    Object.keys(fx).forEach(function (k) { copy[k] = fx[k]; });
    var key = normalizeTeamKey_(fx.homeTeam);
    copy.hasCaptainEmail = Boolean(capEmailByKey[key]);
    copy.hasCaptainContact = Boolean(capContactByKey[key]);
    return copy;
  });
  var sched = getScheduleConfig_(settings);
  var pubSettings = {
    CLUB_TEAS_EMAIL_SET: isValidEmail_(settings.CLUB_TEAS_EMAIL),
    AUTO_DEFAULT_UNCONFIRMED: settingBoolDefault_(settings, "AUTO_DEFAULT_UNCONFIRMED", true),
    CLUB_EMAIL_SCHEDULE_LABEL: formatScheduleShort_(sched.SCHED_CLUB_EMAIL_DAY, sched.SCHED_CLUB_EMAIL_HOUR),
    SITE_URL: settings.SITE_URL || "https://teas.dave-hillier.co.uk"
  };
  var inv = inviteSettingsView_(settings);
  Object.keys(inv).forEach(function (k) { pubSettings[k] = inv[k]; });
  return {
    ok: true,
    fixtures: safeFixtures,
    settings: pubSettings,
    contacts: oppContacts,
    adminConfigured: isAdminPinConfigured_()
  };
}

function getInstalledTriggersSummary_(settingsOpt) {
  var sched = getScheduleConfig_(settingsOpt);
  try {
    var active = {};
    ScriptApp.getProjectTriggers().forEach(function (t) {
      active[t.getHandlerFunction()] = true;
    });
    var list = WEEKLY_SCHEDULES.map(function (item) {
      var timeLbl = formatScheduleShort_(sched[item.dayKey], sched[item.hourKey]);
      return { fn: item.fn, label: timeLbl + " \u00b7 " + item.shortLabel, installed: Boolean(active[item.fn]) };
    });
    var wd = computeWatchdogSchedule_(sched.SCHED_CLUB_EMAIL_DAY, sched.SCHED_CLUB_EMAIL_HOUR);
    list.push({
      fn: WATCHDOG_FN,
      label: formatScheduleShort_(wd.day, wd.hour) + " \u00b7 Club Teas Watchdog (+1h)",
      installed: Boolean(active[WATCHDOG_FN])
    });
    return list;
  } catch (err) {
    Logger.log("Trigger summary unavailable: " + err);
    return null;
  }
}

function getRemainingEmailQuota_() {
  try {
    if (typeof MailApp !== "undefined" && MailApp.getRemainingDailyQuota) {
      return Number(MailApp.getRemainingDailyQuota());
    }
  } catch (err) {
    Logger.log("Email quota unavailable: " + err);
  }
  return -1;
}

function getSenderStatus_(settingsOpt) {
  var s = settingsOpt || getSettings_();
  var desired = String(s.SENDER_EMAIL || "").trim().toLowerCase();
  var primaryEmail = "";
  try {
    if (typeof Session !== "undefined" && Session.getEffectiveUser) {
      primaryEmail = String(Session.getEffectiveUser().getEmail() || "").trim().toLowerCase();
    }
  } catch (e) {}

  var aliases = [];
  var gmailAuthorized = false;
  try {
    if (typeof GmailApp !== "undefined" && GmailApp.getAliases) {
      var rawAliases = GmailApp.getAliases();
      if (Array.isArray(rawAliases)) {
        aliases = rawAliases.map(function (a) { return String(a || "").trim(); }).filter(Boolean);
      }
      gmailAuthorized = true;
    }
  } catch (err) {
    gmailAuthorized = false;
  }

  if (!desired) {
    return { configured: "", effectiveFrom: primaryEmail, mode: "default", verified: true, gmailAuthorized: gmailAuthorized, aliases: aliases };
  }
  if (primaryEmail && desired === primaryEmail) {
    return { configured: desired, effectiveFrom: primaryEmail, mode: "primary", verified: true, gmailAuthorized: gmailAuthorized, aliases: aliases };
  }
  for (var i = 0; i < aliases.length; i++) {
    if (aliases[i].toLowerCase() === desired) {
      return { configured: desired, effectiveFrom: aliases[i], mode: "alias", verified: true, gmailAuthorized: true, aliases: aliases };
    }
  }
  if (!gmailAuthorized) {
    return { configured: desired, effectiveFrom: primaryEmail, mode: "needs_auth", verified: false, gmailAuthorized: false, aliases: [] };
  }
  return { configured: desired, effectiveFrom: primaryEmail, mode: "not_verified", verified: false, gmailAuthorized: true, aliases: aliases };
}

function errMsg_(err) {
  return String((err && err.message) ? err.message : (err || "Unknown error"));
}

function sleepMs_(ms) {
  try {
    if (typeof Utilities !== "undefined" && Utilities.sleep) {
      Utilities.sleep(ms);
    }
  } catch (e) {}
}

function isPermanentEmailError_(err) {
  return /invalid email|no recipient|too many times for one day|daily limit/i.test(errMsg_(err));
}

function sendShcEmail_(to, subject, plain, opts, maxAttemptsOpt) {
  var baseOpts = opts || {};
  var status = getSenderStatus_();
  var maxAttempts = clampInt_(maxAttemptsOpt, 1, 5, EMAIL_RETRY_ATTEMPTS);
  var lastErr = null;
  for (var attempt = 1; attempt <= maxAttempts; attempt++) {
    if (status.mode === "alias" && typeof GmailApp !== "undefined" && GmailApp.sendEmail) {
      try {
        var sendOpts = cloneObj_(baseOpts);
        sendOpts.from = status.effectiveFrom;
        GmailApp.sendEmail(to, subject, plain, sendOpts);
        logEmailSend_("emailSent", to, subject, baseOpts, "");
        return;
      } catch (err) {
        Logger.log("GmailApp alias send failed (attempt " + attempt + "), falling back to MailApp: " + err);
      }
    }
    try {
      MailApp.sendEmail(to, subject, plain, baseOpts);
      logEmailSend_("emailSent", to, subject, baseOpts, "");
      return;
    } catch (err) {
      lastErr = err;
      if (isPermanentEmailError_(err) || attempt >= maxAttempts) {
        break;
      }
      Logger.log("MailApp send failed (attempt " + attempt + "/" + maxAttempts + "), retrying: " + err);
      sleepMs_(attempt === 1 ? 1000 : 2500);
    }
  }
  logEmailSend_("emailFailed", to, subject, baseOpts, errMsg_(lastErr));
  throw lastErr;
}

function notifyCoordinatorSystemAlert_(subject, lines, settingsOpt) {
  var s = settingsOpt || getSettings_();
  var coord = String(s.COORDINATOR_EMAIL || "").trim();
  var body = Array.isArray(lines) ? lines.join("\n") : String(lines || "");
  logAudit_("system", "alert", subject);
  if (!isValidEmail_(coord)) {
    return false;
  }
  try {
    sendShcEmail_(coord, subject, body, { name: "Salisbury Hockey Club \u2014 Matchday Teas" }, 2);
    return true;
  } catch (err) {
    Logger.log("Coordinator alert failed: " + err);
    return false;
  }
}

function checkLowEmailQuota_(contextLabel, settingsOpt) {
  var rem = getRemainingEmailQuota_();
  if (rem < 0 || rem >= LOW_QUOTA_THRESHOLD) {
    return { low: false, remaining: rem, alerted: false };
  }
  var todayUk = Utilities.formatDate(new Date(), "Europe/London", "yyyy-MM-dd");
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty("LAST_LOW_QUOTA_ALERT_DATE") === todayUk) {
    return { low: true, remaining: rem, alerted: false };
  }
  logAudit_("system", "lowQuota", contextLabel + ": " + rem + " remaining");
  if (rem === 0) {
    return { low: true, remaining: 0, alerted: false };
  }
  props.setProperty("LAST_LOW_QUOTA_ALERT_DATE", todayUk);
  var s = settingsOpt || getSettings_();
  var siteUrl = String(s.SITE_URL || "https://teas.dave-hillier.co.uk").replace(/\/+$/, "");
  notifyCoordinatorSystemAlert_(
    "SHC Teas \u2014 Low daily email quota (" + rem + " left)",
    [
      "Your Google Apps Script daily email quota is running low ahead of: " + contextLabel + ".",
      "",
      "Remaining daily quota: " + rem + " (free Google accounts get 100/day).",
      "Open dashboard to check or copy WhatsApp Sheet if needed: " + siteUrl
    ],
    s
  );
  return { low: true, remaining: rem, alerted: true };
}

function buildAdminPayload_() {
  var base = buildDashboardPayload_();
  var settings = getSettings_();
  var sched = getScheduleConfig_(settings);
  ensureTeamTokens_();
  var allContacts = readContacts_();
  var admSettings = {
    CLUB_TEAS_EMAIL: settings.CLUB_TEAS_EMAIL || "",
    COORDINATOR_EMAIL: settings.COORDINATOR_EMAIL || "",
    SENDER_EMAIL: settings.SENDER_EMAIL || "",
    AUTO_EMAIL_HOME_CAPTAINS_MON: settingBoolDefault_(settings, "AUTO_EMAIL_HOME_CAPTAINS_MON", true),
    AUTO_ALERT_UNINVITED_OPP: settingBoolDefault_(settings, "AUTO_ALERT_UNINVITED_OPP", true),
    AUTO_NUDGE_TUE: settingBoolDefault_(settings, "AUTO_NUDGE_TUE", true),
    AUTO_SEND_CLUB_THU: settingBoolDefault_(settings, "AUTO_SEND_CLUB_THU", true),
    AUTO_NUDGE_WED: settingBoolDefault_(settings, "AUTO_NUDGE_WED", true),
    AUTO_TIDWORTH_THU: settingBoolDefault_(settings, "AUTO_TIDWORTH_THU", true),
    LOCK_AFTER_CLUB_EMAIL: settingBoolDefault_(settings, "LOCK_AFTER_CLUB_EMAIL", true),
    AUTO_DEFAULT_UNCONFIRMED: settingBoolDefault_(settings, "AUTO_DEFAULT_UNCONFIRMED", true),
    CLUB_WATCHDOG_ENABLED: settingBoolDefault_(settings, "CLUB_WATCHDOG_ENABLED", true),
    BCC_COORDINATOR_ON_CLUB_EMAIL: settingBoolDefault_(settings, "BCC_COORDINATOR_ON_CLUB_EMAIL", true)
  };
  Object.keys(sched).forEach(function (k) { admSettings[k] = sched[k]; });
  var inv = inviteSettingsView_(settings);
  Object.keys(inv).forEach(function (k) { admSettings[k] = inv[k]; });
  base.adminUnlocked = true;
  base.adminSettings = admSettings;
  base.captains = allContacts.filter(function (c) { return c.type === "home_captain"; });
  base.triggers = getInstalledTriggersSummary_(settings);
  base.remainingEmailQuota = getRemainingEmailQuota_();
  base.senderStatus = getSenderStatus_(settings);
  base.auditLog = readRecentAuditLogs_(80);
  return base;
}

/**
 * Safe single-fixture payload for public #rsvp=<token> links.
 * NEVER exposes other fixtures, umpires, club email, captain email, teamToken, or the opposite side's token.
 */
function buildRsvpPayload_(match) {
  var fx = match.fixture;
  var side = match.side;
  var isHome = side === "home";
  var out = {
    side: side,
    fixtureId: fx.fixtureId,
    matchdayDate: fx.matchdayDate,
    matchdayLabel: fx.matchdayLabel,
    time: fx.time,
    section: fx.section,
    homeTeam: fx.homeTeam,
    awayTeam: fx.awayTeam,
    isDerby: fx.isDerby,
    venue: fx.venue,
    venueLabel: fx.venueLabel,
    teasMode: fx.teasMode,
    locked: fx.locked,
    players: isHome ? fx.homePlayers : (fx.awayConfirmed ? fx.awayPlayers : (fx.awayPlayers || 12)),
    includeUmpires: isHome ? (umpireTeasCount_(fx) > 0) : false,
    diet: {
      veg: isHome ? fx.homeVeg : fx.awayVeg,
      vegan: isHome ? fx.homeVegan : fx.awayVegan,
      gf: isHome ? fx.homeGf : fx.awayGf,
      df: isHome ? fx.homeDf : fx.awayDf,
      notes: isHome ? fx.homeNotes : fx.awayNotes
    },
    confirmed: isHome ? fx.homeConfirmed : fx.awayConfirmed
  };
  if (isHome) {
    var contacts = readContacts_();
    var exactOpp = fx.isDerby ? "" : getExactOppositionEmail_(fx.awayTeam, contacts);
    var effectiveAwayEmail = fx.isDerby ? "" : (fx.awayEmail || exactOpp || "");
    out.umpireTeas = umpireTeasCount_(fx);
    out.umpireNotes = fx.umpireNotes || "";
    out.keyHolder = fx.venue === "tidworth" ? fx.keyHolder : "";
    out.awayEmail = effectiveAwayEmail;
    out.awayEmailPrefilled = Boolean(!fx.isDerby && !fx.awayEmail && exactOpp);
    out.sameClubContacts = (!fx.isDerby && !effectiveAwayEmail) ? getSameClubOppositionContacts_(fx.awayTeam, contacts) : [];
    out.awayInviteSentAt = fx.inviteSentAt;
    out.awayConfirmed = fx.awayConfirmed;
    out.awayPlayers = awayTotal_(fx);
    out.awayDietText = fx.awayConfirmed ? dietShortText_({
      veg: clampInt_(fx.awayVeg, 0, 30, 0),
      vegan: clampInt_(fx.awayVegan, 0, 30, 0),
      gf: clampInt_(fx.awayGf, 0, 30, 0),
      df: clampInt_(fx.awayDf, 0, 30, 0),
      notes: String(fx.awayNotes || "").trim()
    }) : "";
    out.awayNotes = fx.awayConfirmed ? String(fx.awayNotes || "") : "";
    out.hasCaptainEmail = Boolean(getHomeCaptainEmail_(fx.homeTeam));
  }
  return out;
}

/**
 * Safe single-team permanent portal payload for public #team=<teamToken> links.
 * NEVER exposes club/coordinator emails, captain contact details, or other teams' fixtures.
 */
function handleGetTeamPortal_(token) {
  var team = findTeamByToken_(token);
  if (!team) {
    return { ok: false, error: "Team link not recognised. Ask your club coordinator for your team\u2019s link." };
  }
  var today = Utilities.formatDate(new Date(), "Europe/London", "yyyy-MM-dd");
  var teamKey = normalizeTeamKey_(team.teamName);
  var matches = [];
  readAllFixtures_().forEach(function (entry) {
    var fx = entry.fixture;
    if (!fx.matchdayDate || fx.matchdayDate < today) return;
    if (normalizeTeamKey_(fx.homeTeam) === teamKey) {
      matches.push({ rowIndex: entry.rowIndex, fixture: fx, side: "home" });
    } else if (fx.isDerby && normalizeTeamKey_(fx.awayTeam) === teamKey) {
      matches.push({ rowIndex: entry.rowIndex, fixture: fx, side: "away" });
    }
  });
  matches.sort(function (a, b) {
    var cmp = a.fixture.matchdayDate.localeCompare(b.fixture.matchdayDate);
    if (cmp !== 0) return cmp;
    return a.fixture.time.localeCompare(b.fixture.time);
  });

  var upcoming = matches.slice(0, 8).map(function (m) {
    var fx = m.fixture;
    var isHome = m.side === "home";
    return {
      fixtureId: fx.fixtureId,
      matchdayDate: fx.matchdayDate,
      matchdayLabel: fx.matchdayLabel,
      time: fx.time,
      homeTeam: fx.homeTeam,
      awayTeam: fx.awayTeam,
      venue: fx.venue,
      venueLabel: fx.venueLabel,
      side: m.side,
      token: isHome ? fx.homeToken : fx.awayToken,
      confirmed: isHome ? fx.homeConfirmed : fx.awayConfirmed,
      awayConfirmed: fx.awayConfirmed,
      locked: fx.locked,
      isDerby: fx.isDerby
    };
  });

  var active = matches.length ? matches[0] : null;
  return {
    ok: true,
    teamName: team.teamName,
    upcoming: upcoming,
    activeRsvp: active ? buildRsvpPayload_(active) : null,
    activeToken: active ? (active.side === "home" ? active.fixture.homeToken : active.fixture.awayToken) : ""
  };
}

/* -------------------------------------------------------------------------- */
/* HTTP Web App Endpoints (doGet / doPost)                                    */
/* -------------------------------------------------------------------------- */

function doGet(e) {
  var params = (e && e.parameter) ? e.parameter : {};
  var action = String(params.action || "ping").trim();

  if (action === "ping") {
    return jsonResponse_({ ok: true, service: "SHC-Teas" });
  }

  if (action === "rsvp") {
    var token = String(params.token || "").trim();
    var match = findFixtureByToken_(token);
    if (!match) {
      return jsonResponse_({ ok: false, error: "Invalid or expired RSVP link." });
    }
    return jsonResponse_({ ok: true, rsvp: buildRsvpPayload_(match) });
  }

  if (action === "team") {
    return jsonResponse_(handleGetTeamPortal_(params.token));
  }

  return jsonResponse_({ ok: false, error: "Unknown action." });
}

function doPost(e) {
  var body;
  try {
    var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : "{}";
    body = JSON.parse(raw);
  } catch (err) {
    return jsonResponse_({ ok: false, error: "Invalid JSON request." });
  }

  var action = String(body.action || "").trim();

  // Read-only dashboard request does not need a write lock
  if (action === "dashboard") {
    if (!isValidPin_(body.pin) && !isValidAdminPin_(body.adminPin)) {
      return jsonResponse_({ ok: false, error: "Incorrect PIN." });
    }
    if (isValidAdminPin_(body.adminPin)) {
      return jsonResponse_(buildAdminPayload_());
    }
    return jsonResponse_(buildDashboardPayload_());
  }

  // Read-only admin unlock request (strictly requires ADMIN_PIN)
  if (action === "adminUnlock") {
    var unlockErr = adminAuthError_(body.adminPin);
    if (unlockErr) {
      return jsonResponse_({ ok: false, error: unlockErr });
    }
    return jsonResponse_(buildAdminPayload_());
  }

  // Read-only test email preview (strictly requires ADMIN_PIN, sends 0 emails, writes 0 cells)
  if (action === "previewTestEmail") {
    var prevErr = adminAuthError_(body.adminPin);
    if (prevErr) {
      return jsonResponse_({ ok: false, error: prevErr });
    }
    return jsonResponse_(handleTestEmail_(body, false));
  }

  // Read-only recent audit log (strictly requires ADMIN_PIN)
  if (action === "getAuditLog") {
    var logErr = adminAuthError_(body.adminPin);
    if (logErr) {
      return jsonResponse_({ ok: false, error: logErr });
    }
    return jsonResponse_({
      ok: true,
      auditLog: readRecentAuditLogs_(80),
      remainingEmailQuota: getRemainingEmailQuota_()
    });
  }

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (lockErr) {
    return jsonResponse_({ ok: false, error: "Busy updating — please try again in a second." });
  }

  try {
    if (action === "submitRsvp") {
      return jsonResponse_(handleSubmitRsvp_(body));
    }

    if (action === "sendOppositionEmail") {
      return jsonResponse_(handleSendOppositionEmail_(body));
    }

    // Admin-only mutations strictly require ADMIN_PIN (Club PIN alone is rejected)
    if (action === "toggleLock" || action === "saveSettings" || action === "saveCaptains" || action === "sendClubEmail" || action === "sendHomeCaptainRequests" || action === "sendTestEmail") {
      var adminErr = adminAuthError_(body.adminPin);
      if (adminErr) {
        return jsonResponse_({ ok: false, error: adminErr });
      }
      if (action === "toggleLock") {
        return jsonResponse_(handleToggleLock_(body.matchdayDate, toBool_(body.locked)));
      }
      if (action === "saveSettings") {
        return jsonResponse_(handleSaveSettings_(body.settings || {}));
      }
      if (action === "saveCaptains") {
        return jsonResponse_(handleSaveCaptains_(body.captains || []));
      }
      if (action === "sendClubEmail") {
        return jsonResponse_(handleSendClubEmail_(body.matchdayDate, "coordinator"));
      }
      if (action === "sendHomeCaptainRequests") {
        return jsonResponse_(handleSendHomeCaptainRequests_(body.matchdayDate, "admin"));
      }
      if (action === "sendTestEmail") {
        return jsonResponse_(handleTestEmail_(body, true));
      }
    }

    // Shared Club PIN mutations (also accessible with Admin PIN)
    var isAdmin = isValidAdminPin_(body.adminPin);
    if (!isValidPin_(body.pin) && !isAdmin) {
      return jsonResponse_({ ok: false, error: "Incorrect PIN." });
    }

    if (action === "syncGms") {
      var stats = syncFixturesFromStats(true);
      var payload = isAdmin ? buildAdminPayload_() : buildDashboardPayload_();
      payload.sync = stats;
      return jsonResponse_(payload);
    }

    if (action === "sendSingleHomeCaptainRequest") {
      return jsonResponse_(handleSendSingleHomeCaptainRequest_(body.fixtureId, isAdmin));
    }

    if (action === "saveFixture") {
      var saved = handleSaveFixture_(body.fixture || {});
      return jsonResponse_(saved.ok === false ? saved : (isAdmin ? buildAdminPayload_() : saved));
    }

    if (action === "deleteFixture") {
      var deleted = handleDeleteFixture_(body.fixtureId);
      return jsonResponse_(deleted.ok === false ? deleted : (isAdmin ? buildAdminPayload_() : deleted));
    }

    return jsonResponse_({ ok: false, error: "Unknown action." });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    lock.releaseLock();
  }
}

/* -------------------------------------------------------------------------- */
/* Mutation Handlers                                                          */
/* -------------------------------------------------------------------------- */

function handleSubmitRsvp_(body) {
  var match = findFixtureByToken_(body.token);
  if (!match) return { ok: false, error: "Invalid or expired RSVP link." };

  var fx = match.fixture;
  if (fx.locked) {
    return { ok: false, error: "Teas numbers for this Saturday are now locked. Please contact the club directly for late changes." };
  }

  var players = clampInt_(body.players, 0, 30, 0);
  var d = body.diet || {};
  var veg = clampInt_(d.veg, 0, players + 2, 0);
  var vegan = clampInt_(d.vegan, 0, players + 2, 0);
  var gf = clampInt_(d.gf, 0, players + 2, 0);
  var df = clampInt_(d.df, 0, players + 2, 0);
  var notes = cleanStr_(d.notes, 300);

  if (match.side === "home") {
    if (body.umpireTeas !== undefined) {
      fx.umpireTeas = fx.teasMode === "no" ? 0 : clampInt_(body.umpireTeas, 0, 2, 0);
      fx.includeUmpires = fx.umpireTeas > 0;
    } else {
      var incUmps = toBool_(body.includeUmpires);
      fx.includeUmpires = incUmps;
      fx.umpireTeas = incUmps ? (fx.umpireTeas > 0 ? fx.umpireTeas : 2) : 0;
    }
    var maxSide = players + fx.umpireTeas;
    fx.homePlayers = players;
    fx.homeVeg = Math.min(veg, maxSide);
    fx.homeVegan = Math.min(vegan, maxSide);
    fx.homeGf = Math.min(gf, maxSide);
    fx.homeDf = Math.min(df, maxSide);
    fx.homeNotes = notes;
    fx.homeConfirmed = true;
    if (fx.venue === "tidworth" && body.keyHolder !== undefined) {
      fx.keyHolder = cleanStr_(body.keyHolder, 80);
    }
    logAudit_("home_rsvp", "submitRsvp", fx.homeTeam + " v " + fx.awayTeam + " (" + homeTotal_(fx) + " teas)");
  } else {
    fx.awayPlayers = players;
    fx.awayVeg = Math.min(veg, players);
    fx.awayVegan = Math.min(vegan, players);
    fx.awayGf = Math.min(gf, players);
    fx.awayDf = Math.min(df, players);
    fx.awayNotes = notes;
    fx.awayConfirmed = true;
    logAudit_("away_rsvp", "submitRsvp", fx.awayTeam + " @ " + fx.homeTeam + " (" + awayTotal_(fx) + " teas)");
  }

  updateFixtureRow_(match.rowIndex, fx);

  if (match.side === "away") {
    try {
      var capEmail = getHomeCaptainEmail_(fx.homeTeam);
      if (capEmail && isValidEmail_(capEmail)) {
        sendAwayRsvpCaptainNotice_(fx, capEmail);
      }
    } catch (notifyErr) {
      Logger.log("Captain RSVP notify failed: " + notifyErr);
    }
  }

  return { ok: true, rsvp: buildRsvpPayload_(match) };
}

function handleSaveFixture_(data) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureSheet_(ss, SHEET_FIXTURES, FIXTURE_HEADERS);
  var fid = cleanStr_(data.fixtureId, 80);
  var existing = fid ? findFixtureById_(fid) : null;

  var section = data.section === "women" ? "women" : "men";
  var venue = (data.venue === "tidworth" || data.venue === "other") ? data.venue : "skew_bridge";
  var venueLabel = cleanStr_(data.venueLabel, 80) || (venue === "tidworth" ? "Tidworth Oval" : "Skew Bridge");
  var teasMode = (data.teasMode === "picnic" || data.teasMode === "no") ? data.teasMode : "yes";

  if (existing) {
    var fx = existing.fixture;
    if (data.time !== undefined) fx.time = cleanStr_(data.time, 10) || "TBC";
    if (data.section !== undefined) fx.section = section;
    if (data.homeTeam !== undefined) fx.homeTeam = cleanStr_(data.homeTeam, 80) || fx.homeTeam;
    if (data.awayTeam !== undefined) fx.awayTeam = cleanStr_(data.awayTeam, 80) || fx.awayTeam;
    if (data.isDerby !== undefined) fx.isDerby = toBool_(data.isDerby);
    if (data.venue !== undefined) {
      fx.venue = venue;
      fx.venueLabel = venueLabel;
    }
    if (data.teasMode !== undefined) fx.teasMode = teasMode;
    if (data.homePlayers !== undefined) fx.homePlayers = clampInt_(data.homePlayers, 0, 30, fx.homePlayers);
    if (data.umpireTeas !== undefined) {
      fx.umpireTeas = clampInt_(data.umpireTeas, 0, 2, 2);
      fx.includeUmpires = fx.umpireTeas > 0;
    } else if (data.includeUmpires !== undefined) {
      var inc = toBool_(data.includeUmpires);
      fx.includeUmpires = inc;
      fx.umpireTeas = inc ? (fx.umpireTeas > 0 ? fx.umpireTeas : 2) : 0;
    }
    if (data.umpireNotes !== undefined) fx.umpireNotes = cleanStr_(data.umpireNotes, 200);
    if (data.homeVeg !== undefined) fx.homeVeg = clampInt_(data.homeVeg, 0, 30, fx.homeVeg);
    if (data.homeVegan !== undefined) fx.homeVegan = clampInt_(data.homeVegan, 0, 30, fx.homeVegan);
    if (data.homeGf !== undefined) fx.homeGf = clampInt_(data.homeGf, 0, 30, fx.homeGf);
    if (data.homeDf !== undefined) fx.homeDf = clampInt_(data.homeDf, 0, 30, fx.homeDf);
    if (data.homeNotes !== undefined) fx.homeNotes = cleanStr_(data.homeNotes, 300);
    if (data.homeConfirmed !== undefined) fx.homeConfirmed = toBool_(data.homeConfirmed);
    if (data.awayPlayers !== undefined) fx.awayPlayers = clampInt_(data.awayPlayers, 0, 30, fx.awayPlayers);
    if (data.awayVeg !== undefined) fx.awayVeg = clampInt_(data.awayVeg, 0, 30, fx.awayVeg);
    if (data.awayVegan !== undefined) fx.awayVegan = clampInt_(data.awayVegan, 0, 30, fx.awayVegan);
    if (data.awayGf !== undefined) fx.awayGf = clampInt_(data.awayGf, 0, 30, fx.awayGf);
    if (data.awayDf !== undefined) fx.awayDf = clampInt_(data.awayDf, 0, 30, fx.awayDf);
    if (data.awayNotes !== undefined) fx.awayNotes = cleanStr_(data.awayNotes, 300);
    if (data.awayConfirmed !== undefined) fx.awayConfirmed = toBool_(data.awayConfirmed);
    if (data.awayEmail !== undefined) fx.awayEmail = cleanStr_(data.awayEmail, 400);
    if (data.umpSource !== undefined) fx.umpSource = data.umpSource === "sc" ? "sc" : "shc";
    if (data.umpires !== undefined) fx.umpires = cleanStr_(data.umpires, 120) || "TBC";
    if (data.keyHolder !== undefined) fx.keyHolder = cleanStr_(data.keyHolder, 80);

    updateFixtureRow_(existing.rowIndex, fx);
    logAudit_("coordinator", "saveFixture", "Updated " + fx.homeTeam + " v " + fx.awayTeam);
  } else {
    var date = cleanStr_(data.matchdayDate, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return { ok: false, error: "Invalid matchday date (expected YYYY-MM-DD)." };
    }
    var homeTeam = cleanStr_(data.homeTeam, 80);
    var awayTeam = cleanStr_(data.awayTeam, 80);
    if (!homeTeam || !awayTeam) {
      return { ok: false, error: "Home and away team names are required." };
    }
    var newIncUmps = data.includeUmpires !== false;
    var newUmpTeas = data.umpireTeas !== undefined ? clampInt_(data.umpireTeas, 0, 2, 2) : (newIncUmps ? 2 : 0);
    var newFx = {
      fixtureId: "custom-" + generateToken_().slice(0, 12),
      matchdayDate: date,
      matchdayLabel: formatMatchdayLabel_(date),
      time: cleanStr_(data.time, 10) || "TBC",
      section: section,
      homeTeam: homeTeam,
      awayTeam: awayTeam,
      isDerby: toBool_(data.isDerby),
      division: cleanStr_(data.division, 120) || "Club Fixture / Friendly",
      venue: venue,
      venueLabel: venueLabel,
      teasMode: teasMode,
      homePlayers: clampInt_(data.homePlayers, 0, 30, 12),
      includeUmpires: newUmpTeas > 0,
      homeVeg: clampInt_(data.homeVeg, 0, 30, 0),
      homeVegan: clampInt_(data.homeVegan, 0, 30, 0),
      homeGf: clampInt_(data.homeGf, 0, 30, 0),
      homeDf: clampInt_(data.homeDf, 0, 30, 0),
      homeNotes: cleanStr_(data.homeNotes, 300),
      homeConfirmed: toBool_(data.homeConfirmed),
      awayPlayers: clampInt_(data.awayPlayers, 0, 30, 0),
      awayVeg: 0, awayVegan: 0, awayGf: 0, awayDf: 0, awayNotes: "",
      awayConfirmed: toBool_(data.awayConfirmed),
      awayEmail: cleanStr_(data.awayEmail, 400),
      inviteSentAt: "",
      inviteCount: 0,
      autoRemind: true,
      reminderSentAt: "",
      umpSource: data.umpSource === "sc" ? "sc" : (SC_NEUTRAL_TEAMS[homeTeam] ? "sc" : "shc"),
      umpires: cleanStr_(data.umpires, 120) || "TBC",
      keyHolder: cleanStr_(data.keyHolder, 80),
      homeToken: generateToken_(),
      awayToken: generateToken_(),
      locked: false,
      clubEmailSentAt: "",
      updatedAt: formatIsoNow_(),
      homeRequestSentAt: "",
      umpireTeas: newUmpTeas,
      umpireNotes: cleanStr_(data.umpireNotes, 200)
    };
    appendFixtureRow_(sheet, newFx);
    logAudit_("coordinator", "createFixture", "Added " + newFx.homeTeam + " v " + newFx.awayTeam + " on " + date);
  }

  return buildDashboardPayload_();
}

function handleDeleteFixture_(fixtureId) {
  var existing = findFixtureById_(fixtureId);
  if (!existing) return { ok: false, error: "Fixture not found." };
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureSheet_(ss, SHEET_FIXTURES, FIXTURE_HEADERS);
  sheet.deleteRow(existing.rowIndex);
  logAudit_("coordinator", "deleteFixture", existing.fixture.homeTeam + " v " + existing.fixture.awayTeam);
  return buildDashboardPayload_();
}

function handleToggleLock_(matchdayDate, locked) {
  var date = cleanStr_(matchdayDate, 10);
  var all = readAllFixtures_();
  var count = 0;
  all.forEach(function (entry) {
    if (entry.fixture.matchdayDate === date) {
      entry.fixture.locked = locked;
      updateFixtureRow_(entry.rowIndex, entry.fixture);
      count++;
    }
  });
  logAudit_("admin", "toggleLock", date + " locked=" + locked + " (" + count + " fixtures)");
  return buildAdminPayload_();
}

function handleSaveSettings_(s) {
  var updates = {};
  if (s.CLUB_TEAS_EMAIL !== undefined) {
    var em = cleanStr_(s.CLUB_TEAS_EMAIL, 120);
    if (em && !isValidEmail_(em)) {
      return { ok: false, error: "Club recipient email does not look valid." };
    }
    updates.CLUB_TEAS_EMAIL = em;
  }
  if (s.COORDINATOR_EMAIL !== undefined) {
    var cem = cleanStr_(s.COORDINATOR_EMAIL, 120);
    if (cem && !isValidEmail_(cem)) {
      return { ok: false, error: "Coordinator email does not look valid." };
    }
    updates.COORDINATOR_EMAIL = cem;
  }
  if (s.SENDER_EMAIL !== undefined) {
    var sem = cleanStr_(s.SENDER_EMAIL, 120).toLowerCase();
    if (sem && !isValidEmail_(sem)) {
      return { ok: false, error: "Sender alias email does not look valid." };
    }
    updates.SENDER_EMAIL = sem;
  }
  ["AUTO_EMAIL_HOME_CAPTAINS_MON", "AUTO_ALERT_UNINVITED_OPP", "AUTO_NUDGE_TUE", "AUTO_SEND_CLUB_THU", "AUTO_NUDGE_WED", "AUTO_TIDWORTH_THU", "LOCK_AFTER_CLUB_EMAIL", "AUTO_DEFAULT_UNCONFIRMED", "CLUB_WATCHDOG_ENABLED", "BCC_COORDINATOR_ON_CLUB_EMAIL"].forEach(function (k) {
    if (s[k] !== undefined) updates[k] = toBool_(s[k]) ? "TRUE" : "FALSE";
  });
  var schedChanged = false;
  WEEKLY_SCHEDULES.forEach(function (item) {
    if (s[item.dayKey] !== undefined) {
      var validDay = String(s[item.dayKey] || "").trim().toUpperCase();
      if (WEEKDAY_NAMES.indexOf(validDay) === -1) {
        validDay = item.defDay;
      }
      updates[item.dayKey] = validDay;
      schedChanged = true;
    }
    if (s[item.hourKey] !== undefined) {
      updates[item.hourKey] = String(clampInt_(s[item.hourKey], 0, 23, item.defHour));
      schedChanged = true;
    }
  });
  if (s.INVITE_EXTRA_INFO !== undefined) {
    updates.INVITE_EXTRA_INFO = cleanMultiline_(s.INVITE_EXTRA_INFO, 1500);
  }
  if (s.INVITE_SKEW_BRIDGE_INFO !== undefined) {
    updates.INVITE_SKEW_BRIDGE_INFO = cleanMultiline_(s.INVITE_SKEW_BRIDGE_INFO, 1000);
  }
  if (s.INVITE_TIDWORTH_INFO !== undefined) {
    updates.INVITE_TIDWORTH_INFO = cleanMultiline_(s.INVITE_TIDWORTH_INFO, 1000);
  }
  if (s.INVITE_UMPIRES_SHC !== undefined) {
    updates.INVITE_UMPIRES_SHC = cleanMultiline_(s.INVITE_UMPIRES_SHC, 600);
  }
  if (s.INVITE_UMPIRES_SC !== undefined) {
    updates.INVITE_UMPIRES_SC = cleanMultiline_(s.INVITE_UMPIRES_SC, 600);
  }
  if (s.INVITE_KIT_INFO !== undefined) {
    updates.INVITE_KIT_INFO = cleanMultiline_(s.INVITE_KIT_INFO, 600);
  }
  if (s.INVITE_SIGN_OFF !== undefined) {
    updates.INVITE_SIGN_OFF = cleanStr_(s.INVITE_SIGN_OFF, 100);
  }
  if (s.INVITE_PHOTO_NOTICE !== undefined) {
    updates.INVITE_PHOTO_NOTICE = cleanMultiline_(s.INVITE_PHOTO_NOTICE, 1500);
  }
  saveSettingsMap_(updates);
  var triggersSynced = false;
  if (schedChanged) {
    triggersSynced = syncWeeklyTriggersSafe_();
  }
  logAudit_("admin", "saveSettings", Object.keys(updates).join(", ") + (triggersSynced ? " [triggers updated]" : ""));
  var payload = buildAdminPayload_();
  if (schedChanged) {
    payload.triggersSynced = triggersSynced;
    payload.message = triggersSynced
      ? "Settings saved (weekly schedule triggers updated)"
      : "Settings saved (run installTriggers in Apps Script if trigger permissions are needed)";
  } else {
    payload.message = "Settings saved";
  }
  return payload;
}

function handleSaveCaptains_(captains) {
  if (!Array.isArray(captains)) {
    return { ok: false, error: "Invalid captain list." };
  }
  var list = captains.slice(0, 40);
  var cleaned = [];
  for (var i = 0; i < list.length; i++) {
    var item = list[i] || {};
    var teamName = cleanStr_(item.teamName, 80);
    var email = cleanStr_(item.email, 120).toLowerCase();
    var contactName = cleanStr_(item.contactName, 80);
    var phone = cleanStr_(item.phone, 40);
    if (!teamName) continue;
    if (email && !isValidEmail_(email)) {
      return { ok: false, error: "Invalid email address for " + teamName + "." };
    }
    cleaned.push({
      teamName: teamName,
      key: normalizeTeamKey_(teamName),
      email: email,
      contactName: contactName,
      phone: phone
    });
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureSheet_(ss, SHEET_CONTACTS, CONTACT_HEADERS);
  ensureContactHeaders_(sheet);
  var rows = sheet.getDataRange().getValues();
  var existingRowByKey = {};
  var existingTokByKey = {};
  for (var r = 1; r < rows.length; r++) {
    if (String(rows[r][0] || "") === "home_captain") {
      var rk = normalizeTeamKey_(rows[r][1]);
      if (rk) {
        existingRowByKey[rk] = r + 1;
        existingTokByKey[rk] = String(rows[r][6] || "").trim();
      }
    }
  }

  var rowsToDelete = [];
  var updatedCount = 0;
  var clearedCount = 0;
  var seenDelete = {};
  var nowIso = formatIsoNow_();

  cleaned.forEach(function (entry) {
    var rowIndex = existingRowByKey[entry.key];
    var hasAny = Boolean(entry.email || entry.contactName || entry.phone);
    if (hasAny) {
      var teamToken = existingTokByKey[entry.key] || generateToken_();
      if (rowIndex) {
        var phoneCell = sheet.getRange(rowIndex, 6);
        if (phoneCell && phoneCell.setNumberFormat) phoneCell.setNumberFormat("@");
        var tokCell = sheet.getRange(rowIndex, 7);
        if (tokCell && tokCell.setNumberFormat) tokCell.setNumberFormat("@");
        sheet.getRange(rowIndex, 3, 1, 5).setValues([[
          safeCell_(entry.email),
          nowIso,
          safeCell_(entry.contactName),
          safeCell_(entry.phone),
          teamToken
        ]]);
      } else {
        var nextRow = sheet.getLastRow() + 1;
        if (sheet.getMaxRows && nextRow > sheet.getMaxRows()) {
          sheet.insertRowAfter(sheet.getMaxRows());
        }
        var newPhoneCell = sheet.getRange(nextRow, 6);
        if (newPhoneCell && newPhoneCell.setNumberFormat) newPhoneCell.setNumberFormat("@");
        var newTokCell = sheet.getRange(nextRow, 7);
        if (newTokCell && newTokCell.setNumberFormat) newTokCell.setNumberFormat("@");
        sheet.getRange(nextRow, 1, 1, 7).setValues([[
          "home_captain",
          safeCell_(entry.teamName),
          safeCell_(entry.email),
          nowIso,
          safeCell_(entry.contactName),
          safeCell_(entry.phone),
          teamToken
        ]]);
      }
      updatedCount++;
    } else if (rowIndex && !seenDelete[rowIndex]) {
      rowsToDelete.push(rowIndex);
      seenDelete[rowIndex] = true;
      clearedCount++;
    }
  });

  rowsToDelete.sort(function (a, b) { return b - a; });
  rowsToDelete.forEach(function (rowIdx) {
    sheet.deleteRow(rowIdx);
  });

  logAudit_("admin", "saveCaptains", updatedCount + " assigned, " + clearedCount + " cleared");
  return buildAdminPayload_();
}

function handleSendOppositionEmail_(body) {
  var isAdmin = isValidAdminPin_(body.adminPin);
  var actor = isAdmin ? "admin" : "coordinator";
  var match = null;

  if (isAdmin || (body.pin && isValidPin_(body.pin))) {
    match = findFixtureById_(body.fixtureId);
  } else if (body.token) {
    var tokMatch = findFixtureByToken_(body.token);
    if (tokMatch && tokMatch.side === "home") {
      match = { rowIndex: tokMatch.rowIndex, fixture: tokMatch.fixture };
      actor = "home_captain";
    }
  }

  if (!match) {
    return { ok: false, error: "Unauthorized or fixture not found." };
  }

  var fx = match.fixture;
  var parsedOpp = parseEmailList_(body.email, MAX_OPP_EMAILS);
  if (parsedOpp.invalid.length) {
    return { ok: false, error: "This opposition email does not look valid: " + parsedOpp.invalid[0] };
  }
  if (!parsedOpp.emails.length) {
    return { ok: false, error: "Please enter at least one valid opposition email address." };
  }
  if (parsedOpp.tooMany) {
    return { ok: false, error: "Please enter up to " + MAX_OPP_EMAILS + " opposition email addresses at once." };
  }
  var email = parsedOpp.formatted;

  // Only Admin PIN callers may override replyTo or persist default captain emails
  var explicitReplyTo = "";
  if (isAdmin) {
    explicitReplyTo = cleanStr_(body.replyTo, 120).toLowerCase();
    if (explicitReplyTo && !isValidEmail_(explicitReplyTo)) {
      return { ok: false, error: "Reply-to captain email does not look valid." };
    }
  }

  if (fx.inviteCount >= MAX_INVITES_PER_FIXTURE) {
    return { ok: false, error: "Invite limit reached for this fixture (" + MAX_INVITES_PER_FIXTURE + " sends). Copy the RSVP link instead." };
  }

  var settings = getSettings_();
  var note = cleanStr_(body.note, 240);
  var autoRemind = body.autoRemind !== undefined ? toBool_(body.autoRemind) : true;
  var siteUrl = String(settings.SITE_URL || "https://teas.dave-hillier.co.uk").replace(/\/+$/, "");
  var rsvpUrl = siteUrl + "/#rsvp=" + fx.awayToken;
  var teamCapEmail = getHomeCaptainEmail_(fx.homeTeam);
  var ccEmail = explicitReplyTo || teamCapEmail || "";
  var replyTo = ccEmail || (isValidEmail_(settings.COORDINATOR_EMAIL) ? settings.COORDINATOR_EMAIL : undefined);

  sendBrandedOppositionEmail_(fx, email, rsvpUrl, note, replyTo, false, ccEmail);

  if (isAdmin && toBool_(body.saveCaptainEmail) && explicitReplyTo) {
    upsertContact_("home_captain", fx.homeTeam, explicitReplyTo);
  }

  fx.awayEmail = email;
  fx.inviteSentAt = formatShortUkTimestamp_();
  fx.inviteCount = fx.inviteCount + 1;
  fx.autoRemind = autoRemind;
  updateFixtureRow_(match.rowIndex, fx);
  upsertContact_("opposition", fx.awayTeam, email);
  logAudit_(actor, "sendOppositionEmail", fx.homeTeam + " v " + fx.awayTeam + " -> " + email + (replyTo ? " (reply-to " + replyTo + ")" : ""));

  var sentMsg = isAdmin
    ? ("Invite sent to " + email + (replyTo ? " (replies go to " + replyTo + ")" : ""))
    : ("Invite sent to " + email + (teamCapEmail ? " (replies go to " + fx.homeTeam + " captain)" : ""));
  if (actor === "admin" || actor === "coordinator") {
    var payload = isAdmin ? buildAdminPayload_() : buildDashboardPayload_();
    payload.message = sentMsg;
    return payload;
  }
  return {
    ok: true,
    message: sentMsg,
    rsvp: buildRsvpPayload_({ fixture: fx, side: "home" })
  };
}

function handleSendClubEmail_(matchdayDate, actor) {
  var settings = getSettings_();
  var clubEmail = String(settings.CLUB_TEAS_EMAIL || "").trim();
  if (!isValidEmail_(clubEmail)) {
    return { ok: false, error: "Club recipient email is not configured yet. Add it under Admin settings first." };
  }

  var date = cleanStr_(matchdayDate, 10);
  var dayEntries = readAllFixtures_().filter(function (e) { return e.fixture.matchdayDate === date; });
  if (!dayEntries.length) {
    return { ok: false, error: "No home fixtures found for " + date + "." };
  }

  dayEntries.sort(function (a, b) { return a.fixture.time.localeCompare(b.fixture.time); });
  var useDefaults = settingBoolDefault_(settings, "AUTO_DEFAULT_UNCONFIRMED", true);
  var effFixtures = dayEntries.map(function (e) { return applyDeadlineDefaults_(e.fixture, useDefaults); });
  var label = effFixtures[0].matchdayLabel || formatMatchdayLabel_(date);
  var shortD = formatShortDate_(date);

  var html = buildClubTeasEmailHtml_(label, effFixtures);
  var textBody = buildClubTeasEmailText_(label, effFixtures);
  var subject = "SHC Matchday Teas \u2014 " + shortD + " (" + effFixtures.length + " home fixtures)";

  var opts = {
    htmlBody: html,
    name: "Salisbury Hockey Club \u2014 Matchday Teas"
  };
  var coordEmail = String(settings.COORDINATOR_EMAIL || "").trim();
  if (isValidEmail_(coordEmail)) {
    opts.replyTo = coordEmail;
    if (settingBoolDefault_(settings, "BCC_COORDINATOR_ON_CLUB_EMAIL", true) &&
        coordEmail.toLowerCase() !== clubEmail.toLowerCase()) {
      opts.bcc = coordEmail;
    }
  }
  sendShcEmail_(clubEmail, subject, textBody, opts);

  var sentStamp = formatShortUkTimestamp_();
  var lockAfter = settingBoolDefault_(settings, "LOCK_AFTER_CLUB_EMAIL", true);
  var isAutoActor = (actor === "trigger" || actor === "watchdog");
  dayEntries.forEach(function (entry, idx) {
    var eff = effFixtures[idx];
    entry.fixture.clubEmailSentAt = sentStamp;
    if (isAutoActor && useDefaults) {
      if (eff._homeDefaulted) {
        entry.fixture.homePlayers = eff.homePlayers;
        entry.fixture.homeVeg = eff.homeVeg;
      }
      if (eff._awayDefaulted) {
        entry.fixture.awayPlayers = eff.awayPlayers;
        entry.fixture.awayVeg = eff.awayVeg;
      }
    }
    if (lockAfter && isAutoActor) {
      entry.fixture.locked = true;
    }
    updateFixtureRow_(entry.rowIndex, entry.fixture);
  });

  logAudit_(actor, "sendClubEmail", date + " -> " + clubEmail + " (" + effFixtures.length + " fixtures)" + (opts.bcc ? " [bcc coordinator]" : ""));
  if (actor === "coordinator") {
    var payload = buildAdminPayload_();
    payload.message = "Club teas email sent to " + clubEmail;
    return payload;
  }
  return { ok: true, sentTo: clubEmail, sentAt: sentStamp, count: effFixtures.length, bccCoordinator: Boolean(opts.bcc) };
}

function handleSendHomeCaptainRequests_(matchdayDate, actor) {
  var date = cleanStr_(matchdayDate, 10);
  var dayEntries = readAllFixtures_().filter(function (e) {
    return e.fixture.matchdayDate === date && !e.fixture.locked;
  });
  if (!dayEntries.length) {
    if (actor === "admin") {
      return { ok: false, error: "No unlocked home fixtures found for " + date + "." };
    }
    return { ok: true, sent: 0, skippedConfirmed: 0, skippedAlreadySent: 0, missingEmail: [] };
  }

  dayEntries.sort(function (a, b) { return a.fixture.time.localeCompare(b.fixture.time); });
  ensureTeamTokens_();
  var settings = getSettings_();
  var siteUrl = String(settings.SITE_URL || "https://teas.dave-hillier.co.uk").replace(/\/+$/, "");
  var replyTo = isValidEmail_(settings.COORDINATOR_EMAIL) ? settings.COORDINATOR_EMAIL : undefined;
  var sent = 0;
  var skippedConfirmed = 0;
  var skippedAlreadySent = 0;
  var missingEmail = [];
  var failed = [];

  dayEntries.forEach(function (entry) {
    var fx = entry.fixture;
    var fxChanged = false;
    var stamp = formatShortUkTimestamp_();

    if (fx.homeConfirmed) {
      skippedConfirmed++;
    } else if (actor === "trigger" && fx.homeRequestSentAt) {
      skippedAlreadySent++;
    } else {
      var cap = getHomeCaptainContact_(fx.homeTeam);
      if (!cap || !isValidEmail_(cap.email)) {
        missingEmail.push(fx.homeTeam);
      } else {
        try {
          var homeTeamUrl = cap.teamToken ? (siteUrl + "/#team=" + cap.teamToken) : "";
          sendHomeCaptainRequestEmail_(
            fx,
            cap.email,
            cap.contactName,
            siteUrl + "/#rsvp=" + fx.homeToken,
            replyTo,
            "monday",
            "home",
            homeTeamUrl
          );
          fx.homeRequestSentAt = stamp;
          fxChanged = true;
          sent++;
        } catch (err) {
          failed.push(fx.homeTeam + " (" + cap.email + "): " + errMsg_(err));
        }
      }
    }

    if (fx.isDerby) {
      if (fx.awayConfirmed) {
        skippedConfirmed++;
      } else if (actor === "trigger" && fx.inviteSentAt) {
        skippedAlreadySent++;
      } else {
        var awayCap = getHomeCaptainContact_(fx.awayTeam);
        if (!awayCap || !isValidEmail_(awayCap.email)) {
          missingEmail.push(fx.awayTeam + " (derby)");
        } else {
          try {
            var awayTeamUrl = awayCap.teamToken ? (siteUrl + "/#team=" + awayCap.teamToken) : "";
            sendHomeCaptainRequestEmail_(
              fx,
              awayCap.email,
              awayCap.contactName,
              siteUrl + "/#rsvp=" + fx.awayToken,
              replyTo,
              "monday",
              "away",
              awayTeamUrl
            );
            // Never store an SHC captain email in fx.awayEmail (visible to shared Club PIN users).
            fx.inviteSentAt = stamp;
            fx.inviteCount = (fx.inviteCount || 0) + 1;
            fxChanged = true;
            sent++;
          } catch (err) {
            failed.push(fx.awayTeam + " derby (" + awayCap.email + "): " + errMsg_(err));
          }
        }
      }
    }

    if (fxChanged) {
      updateFixtureRow_(entry.rowIndex, fx);
    }
  });

  logAudit_(
    actor,
    "sendHomeCaptainRequests",
    date + ": sent " + sent +
      (skippedConfirmed ? ", confirmed=" + skippedConfirmed : "") +
      (missingEmail.length ? ", missing email: " + missingEmail.join(", ") : "") +
      (failed.length ? ", failed: " + failed.join("; ") : "")
  );

  if (failed.length && actor === "trigger") {
    notifyCoordinatorSystemAlert_(
      "SHC Teas \u2014 Home captain email issue (" + formatShortDate_(date) + ")",
      [
        "The automated home captain email run completed with " + sent + " sent and " + failed.length + " delivery failure(s):",
        "",
        "- " + failed.join("\n- "),
        "",
        "Open dashboard: " + siteUrl
      ],
      settings
    );
  }

  if (actor === "admin") {
    var payload = buildAdminPayload_();
    var parts = [];
    if (sent > 0) {
      parts.push("Emailed " + sent + " captain request" + (sent === 1 ? "" : "s"));
    } else if (missingEmail.length || failed.length) {
      parts.push("No emails sent");
    } else {
      parts.push("All teams are already confirmed");
    }
    if (skippedConfirmed > 0 && sent > 0) {
      parts.push("skipped " + skippedConfirmed + " already confirmed");
    }
    if (missingEmail.length) {
      parts.push("no email saved for: " + missingEmail.join(", "));
    }
    if (failed.length) {
      parts.push("failed for " + failed.length + " team(s)");
    }
    payload.message = parts.join(" \u00b7 ");
    return payload;
  }

  return {
    ok: failed.length === 0,
    sent: sent,
    skippedConfirmed: skippedConfirmed,
    skippedAlreadySent: skippedAlreadySent,
    missingEmail: missingEmail,
    failed: failed
  };
}

function handleSendSingleHomeCaptainRequest_(fixtureId, isAdmin) {
  var fid = cleanStr_(fixtureId, 120);
  var matches = readAllFixtures_().filter(function (e) { return e.fixture.fixtureId === fid; });
  if (!matches.length) {
    return { ok: false, error: "Fixture not found." };
  }
  var entry = matches[0];
  var fx = entry.fixture;
  if (fx.locked) {
    return { ok: false, error: "This matchday is locked." };
  }
  ensureTeamTokens_();
  var cap = getHomeCaptainContact_(fx.homeTeam);
  if (!cap || !isValidEmail_(cap.email)) {
    return { ok: false, error: "No captain email is assigned for " + fx.homeTeam + " yet. Add one in Admin settings." };
  }

  var settings = getSettings_();
  var siteUrl = String(settings.SITE_URL || "https://teas.dave-hillier.co.uk").replace(/\/+$/, "");
  var replyTo = isValidEmail_(settings.COORDINATOR_EMAIL) ? settings.COORDINATOR_EMAIL : undefined;
  var mode = fx.homeRequestSentAt ? "wednesday" : "monday";
  var teamUrl = cap.teamToken ? (siteUrl + "/#team=" + cap.teamToken) : "";

  sendHomeCaptainRequestEmail_(
    fx,
    cap.email,
    cap.contactName,
    siteUrl + "/#rsvp=" + fx.homeToken,
    replyTo,
    mode,
    "home",
    teamUrl
  );
  fx.homeRequestSentAt = formatShortUkTimestamp_();
  updateFixtureRow_(entry.rowIndex, fx);

  logAudit_(isAdmin ? "admin" : "coordinator", "sendSingleHomeCaptainRequest", fx.fixtureId + " -> " + cap.email);
  var payload = isAdmin ? buildAdminPayload_() : buildDashboardPayload_();
  payload.message = isAdmin
    ? ("Home teas link emailed to " + cap.email)
    : ("Home teas link emailed to the assigned " + fx.homeTeam + " captain");
  return payload;
}

/* -------------------------------------------------------------------------- */
/* Automated weekly triggers                                                  */
/* -------------------------------------------------------------------------- */

function syncFixturesFromStats(skipAutoHomeRequests) {
  var settings = getSettings_();
  var statsUrl = settings.STATS_URL || "https://hockey.dave-hillier.co.uk/data/stats.json";
  var added = 0;
  var updated = 0;
  var totalUpcomingHome = 0;
  try {
  var resp = UrlFetchApp.fetch(statsUrl, { muteHttpExceptions: true });
  if (resp.getResponseCode() !== 200) {
    throw new Error("Could not fetch fixtures from stats.json (HTTP " + resp.getResponseCode() + ")");
  }

  var data = JSON.parse(resp.getContentText());
  var upcoming = (data.fixtures && data.fixtures.upcoming) ? data.fixtures.upcoming : [];
  var homeGames = upcoming.filter(function (f) { return !!f.homeUs; });

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureSheet_(ss, SHEET_FIXTURES, FIXTURE_HEADERS);
  var existingList = readAllFixtures_();
  var allContacts = readContacts_();
  var rawRows = sheet.getDataRange().getValues();
  var needsFormatByRow = {};
  for (var r = 1; r < rawRows.length; r++) {
    var dCell = rawRows[r][1];
    var tCell = rawRows[r][3];
    if (isDateObj_(dCell) || isDateObj_(tCell) ||
        /GMT|UTC|1899/i.test(String(dCell == null ? "" : dCell)) ||
        /GMT|UTC|1899/i.test(String(tCell == null ? "" : tCell))) {
      needsFormatByRow[r + 1] = true;
    }
  }
  var byId = {};
  existingList.forEach(function (e) { byId[e.fixture.fixtureId] = e; });

  homeGames.forEach(function (g) {
    var fid = String(g.id || "");
    if (!fid || !g.date) return;
    var sec = g.section === "women" ? "women" : "men";
    var homeName = formatShcTeam(g.homeTeam, sec);
    var awayName = g.awayUs ? formatShcTeam(g.awayTeam, sec) : cleanStr_(g.awayTeam, 80);
    var isDerby = Boolean(g.homeUs && g.awayUs);
    var rawVenue = String(g.venue || "");
    var isTidworth = rawVenue.toLowerCase().indexOf("tidworth") !== -1;
    var venue = isTidworth ? "tidworth" : "skew_bridge";
    var venueLabel = isTidworth ? "Tidworth Oval" : "Skew Bridge";
    var teasMode = isTidworth ? "picnic" : "yes";
    var rawTime = String(g.time || "").trim();
    var timeStr = (!rawTime || rawTime === "00:00") ? "TBC" : rawTime;

    if (byId[fid]) {
      var entry = byId[fid];
      var fx = entry.fixture;
      var changed = !!needsFormatByRow[entry.rowIndex];
      if (fx.time !== timeStr) { fx.time = timeStr; changed = true; }
      if (fx.division !== cleanStr_(g.division, 120)) { fx.division = cleanStr_(g.division, 120); changed = true; }
      if (fx.venue !== venue && !fx.homeConfirmed) {
        fx.venue = venue;
        fx.venueLabel = venueLabel;
        fx.teasMode = teasMode;
        changed = true;
      }
      if (!fx.isDerby && !fx.awayEmail && !fx.inviteSentAt && !fx.awayConfirmed) {
        var prefill = getExactOppositionEmail_(fx.awayTeam, allContacts);
        if (prefill) {
          fx.awayEmail = prefill;
          changed = true;
        }
      }
      if (changed) {
        updateFixtureRow_(entry.rowIndex, fx);
        updated++;
      }
    } else {
      var newFx = {
        fixtureId: fid,
        matchdayDate: String(g.date).slice(0, 10),
        matchdayLabel: formatMatchdayLabel_(String(g.date).slice(0, 10)),
        time: timeStr,
        section: sec,
        homeTeam: homeName,
        awayTeam: awayName,
        isDerby: isDerby,
        division: cleanStr_(g.division, 120),
        venue: venue,
        venueLabel: venueLabel,
        teasMode: teasMode,
        homePlayers: 12,
        includeUmpires: true,
        homeVeg: 0, homeVegan: 0, homeGf: 0, homeDf: 0, homeNotes: "",
        homeConfirmed: false,
        awayPlayers: 0,
        awayVeg: 0, awayVegan: 0, awayGf: 0, awayDf: 0, awayNotes: "",
        awayConfirmed: false,
        awayEmail: isDerby ? "" : getExactOppositionEmail_(awayName, allContacts),
        inviteSentAt: "",
        inviteCount: 0,
        autoRemind: true,
        reminderSentAt: "",
        umpSource: SC_NEUTRAL_TEAMS[homeName] ? "sc" : "shc",
        umpires: SC_NEUTRAL_TEAMS[homeName] ? "SC appointed" : "TBC",
        keyHolder: "",
        homeToken: generateToken_(),
        awayToken: generateToken_(),
        locked: false,
        clubEmailSentAt: "",
        updatedAt: formatIsoNow_(),
        homeRequestSentAt: "",
        umpireTeas: 2,
        umpireNotes: ""
      };
      appendFixtureRow_(sheet, newFx);
      added++;
    }
  });

  totalUpcomingHome = homeGames.length;
  logAudit_("system", "syncFixturesFromStats", "Added " + added + ", updated " + updated);
  } catch (syncErr) {
    var syncMsg = errMsg_(syncErr);
    if (skipAutoHomeRequests === true) {
      logAudit_("system", "syncFixturesFromStats", "Sync failed: " + syncMsg);
      throw syncErr;
    }
    logAudit_("system", "syncFixturesFromStats", "Sync failed (" + syncMsg + ") \u2014 continuing with existing Sheet fixtures");
    var fallbackReqRes = null;
    var fallbackReqNote = "";
    try {
      fallbackReqRes = sendMondayHomeCaptainRequests();
      if (fallbackReqRes && fallbackReqRes.skipped) {
        fallbackReqNote = "Home captain emails skipped (" + fallbackReqRes.reason + ").";
      } else if (fallbackReqRes) {
        fallbackReqNote = "Home captain emails still ran from existing Sheet fixtures (sent: " + (fallbackReqRes.sent || 0) +
          ((fallbackReqRes.failed && fallbackReqRes.failed.length) ? (", failed: " + fallbackReqRes.failed.length) : "") + ").";
      }
    } catch (reqErr) {
      fallbackReqNote = "Home captain email fallback also failed: " + errMsg_(reqErr);
      logAudit_("system", "syncFixturesFromStats", fallbackReqNote);
    }
    notifyCoordinatorSystemAlert_(
      "SHC Teas \u2014 Monday fixture sync failed (captains still emailed)",
      [
        "Could not fetch latest fixtures from stats.json on Monday morning.",
        "",
        "Sync error: " + syncMsg,
        fallbackReqNote,
        "Open dashboard: " + String(settings.SITE_URL || "https://teas.dave-hillier.co.uk").replace(/\/+$/, "")
      ],
      settings
    );
    return { ok: false, syncError: syncMsg, homeRequests: fallbackReqRes };
  }

  // Strict check: Apps Script time triggers pass an event object as arg 0 (truthy).
  if (skipAutoHomeRequests !== true) {
    try {
      sendMondayHomeCaptainRequests();
    } catch (err) {
      var reqMsg = errMsg_(err);
      Logger.log("Auto home captain email failed: " + reqMsg);
      logAudit_("system", "sendMondayHomeCaptainRequests", "FAILED \u2014 " + reqMsg);
      notifyCoordinatorSystemAlert_(
        "SHC Teas \u2014 Monday home captain email run failed",
        [
          "Fixtures synced cleanly, but the Monday home captain email run failed.",
          "",
          "Error: " + reqMsg,
          "Open dashboard: " + String(settings.SITE_URL || "https://teas.dave-hillier.co.uk").replace(/\/+$/, "")
        ],
        settings
      );
    }
  }

  return { added: added, updated: updated, totalUpcomingHome: totalUpcomingHome };
}

function getNextMatchdayDate_() {
  var today = Utilities.formatDate(new Date(), "Europe/London", "yyyy-MM-dd");
  var dates = {};
  readAllFixtures_().forEach(function (e) {
    if (e.fixture.matchdayDate >= today) dates[e.fixture.matchdayDate] = true;
  });
  var sorted = Object.keys(dates).sort();
  return sorted.length ? sorted[0] : "";
}

function getThisWeeksMatchdayDate_(maxDaysAhead) {
  var today = Utilities.formatDate(new Date(), "Europe/London", "yyyy-MM-dd");
  var limitDays = (maxDaysAhead !== undefined && maxDaysAhead !== null) ? Number(maxDaysAhead) : 6;
  var parts = today.split("-");
  var endObj = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12, 0, 0));
  endObj.setUTCDate(endObj.getUTCDate() + limitDays);
  var endDate = Utilities.formatDate(endObj, "UTC", "yyyy-MM-dd");
  var dates = {};
  readAllFixtures_().forEach(function (e) {
    var d = e.fixture.matchdayDate;
    if (d >= today && d <= endDate) dates[d] = true;
  });
  var sorted = Object.keys(dates).sort();
  return sorted.length ? sorted[0] : "";
}

function sendMondayHomeCaptainRequests() {
  var settings = getSettings_();
  if (!settingBoolDefault_(settings, "AUTO_EMAIL_HOME_CAPTAINS_MON", true)) {
    return { ok: true, skipped: true, reason: "disabled" };
  }
  var nextDate = getThisWeeksMatchdayDate_(6);
  if (!nextDate) {
    return { ok: true, skipped: true, reason: "no_fixture_this_week" };
  }
  checkLowEmailQuota_("Monday home captain requests", settings);
  return handleSendHomeCaptainRequests_(nextDate, "trigger");
}

function sendTuesdayCaptainNudge() {
  var settings = getSettings_();
  if (!settingBoolDefault_(settings, "AUTO_NUDGE_TUE", true)) {
    return { ok: true, skipped: true, reason: "disabled" };
  }
  var nextDate = getThisWeeksMatchdayDate_(6);
  if (!nextDate) {
    return { ok: true, skipped: true, reason: "no_fixture_this_week" };
  }

  checkLowEmailQuota_("Tuesday captain nudge", settings);
  ensureTeamTokens_();
  var siteUrl = String(settings.SITE_URL || "https://teas.dave-hillier.co.uk").replace(/\/+$/, "");
  var homeCapByKey = {};
  readContacts_().forEach(function (c) {
    if (c.type === "home_captain") homeCapByKey[normalizeTeamKey_(c.teamName)] = c;
  });
  var replyTo = isValidEmail_(settings.COORDINATOR_EMAIL) ? settings.COORDINATOR_EMAIL : undefined;
  var entries = readAllFixtures_().filter(function (e) { return e.fixture.matchdayDate === nextDate && !e.fixture.locked; });
  var sent = 0;
  var failed = [];

  entries.forEach(function (entry) {
    var fx = entry.fixture;
    if (!fx.homeConfirmed) {
      var cap = homeCapByKey[normalizeTeamKey_(fx.homeTeam)];
      var capEmail = (cap && isValidEmail_(cap.email)) ? String(cap.email).trim().toLowerCase() : "";
      if (capEmail) {
        try {
          var homeTeamUrl = cap.teamToken ? (siteUrl + "/#team=" + cap.teamToken) : "";
          sendHomeCaptainRequestEmail_(fx, capEmail, cap.contactName || "", siteUrl + "/#rsvp=" + fx.homeToken, replyTo, "tuesday", "home", homeTeamUrl);
          sent++;
        } catch (err) {
          failed.push(fx.homeTeam + " (" + capEmail + "): " + errMsg_(err));
        }
      }
    }
    if (fx.isDerby && !fx.awayConfirmed) {
      var awayCap = homeCapByKey[normalizeTeamKey_(fx.awayTeam)];
      var awayEmail = (awayCap && isValidEmail_(awayCap.email)) ? String(awayCap.email).trim().toLowerCase() : "";
      if (awayEmail) {
        try {
          var awayTeamUrl = awayCap.teamToken ? (siteUrl + "/#team=" + awayCap.teamToken) : "";
          sendHomeCaptainRequestEmail_(fx, awayEmail, awayCap.contactName || "", siteUrl + "/#rsvp=" + fx.awayToken, replyTo, "tuesday", "away", awayTeamUrl);
          sent++;
        } catch (err) {
          failed.push(fx.awayTeam + " derby (" + awayEmail + "): " + errMsg_(err));
        }
      }
    }
  });

  logAudit_("system", "sendTuesdayCaptainNudge", nextDate + ": sent " + sent + (failed.length ? ", failed " + failed.length : ""));
  if (failed.length) {
    notifyCoordinatorSystemAlert_(
      "SHC Teas \u2014 Tuesday captain nudge issue (" + formatShortDate_(nextDate) + ")",
      [
        "The Tuesday captain nudge completed with " + sent + " sent and " + failed.length + " delivery failure(s):",
        "",
        "- " + failed.join("\n- "),
        "",
        "Open dashboard: " + siteUrl
      ],
      settings
    );
  }
  return { ok: failed.length === 0, sent: sent, failed: failed };
}

function sendWednesdayNudges() {
  var settings = getSettings_();
  if (!settingBoolDefault_(settings, "AUTO_NUDGE_WED", true)) return { ok: true, skipped: true, reason: "disabled" };
  var nextDate = getThisWeeksMatchdayDate_(6);
  if (!nextDate) return { ok: true, skipped: true, reason: "no_fixture_this_week" };

  checkLowEmailQuota_("Wednesday reminders", settings);
  ensureTeamTokens_();
  var siteUrl = String(settings.SITE_URL || "https://teas.dave-hillier.co.uk").replace(/\/+$/, "");
  var contacts = readContacts_();
  var homeCapByKey = {};
  contacts.forEach(function (c) {
    if (c.type === "home_captain") homeCapByKey[normalizeTeamKey_(c.teamName)] = c;
  });

  var replyTo = isValidEmail_(settings.COORDINATOR_EMAIL) ? settings.COORDINATOR_EMAIL : undefined;
  var entries = readAllFixtures_().filter(function (e) { return e.fixture.matchdayDate === nextDate && !e.fixture.locked; });
  var pendingSummary = [];
  var failed = [];

  entries.forEach(function (entry) {
    var fx = entry.fixture;
    var cap = homeCapByKey[normalizeTeamKey_(fx.homeTeam)];
    var capEmail = (cap && isValidEmail_(cap.email)) ? String(cap.email).trim().toLowerCase() : "";
    var capName = cap ? String(cap.contactName || "").trim() : "";
    var homeTeamUrl = (cap && cap.teamToken) ? (siteUrl + "/#team=" + cap.teamToken) : "";
    var fxReplyTo = capEmail ? capEmail : replyTo;
    if (!fx.homeConfirmed) {
      pendingSummary.push(fx.time + " " + fx.homeTeam + " (home unconfirmed)");
      if (capEmail) {
        try {
          sendHomeCaptainRequestEmail_(fx, capEmail, capName, siteUrl + "/#rsvp=" + fx.homeToken, replyTo, "wednesday", "home", homeTeamUrl);
        } catch (err) {
          failed.push(fx.homeTeam + " home (" + capEmail + "): " + errMsg_(err));
        }
      }
    }
    if (!fx.awayConfirmed) {
      if (fx.isDerby) {
        pendingSummary.push(fx.time + " " + fx.awayTeam + " (SHC derby away unconfirmed)");
        var awayCap = homeCapByKey[normalizeTeamKey_(fx.awayTeam)];
        var awayCapEmail = (awayCap && isValidEmail_(awayCap.email)) ? String(awayCap.email).trim().toLowerCase() : "";
        if (awayCapEmail) {
          try {
            var awayTeamUrl = awayCap.teamToken ? (siteUrl + "/#team=" + awayCap.teamToken) : "";
            sendHomeCaptainRequestEmail_(fx, awayCapEmail, awayCap.contactName || "", siteUrl + "/#rsvp=" + fx.awayToken, replyTo, "wednesday", "away", awayTeamUrl);
          } catch (err) {
            failed.push(fx.awayTeam + " derby (" + awayCapEmail + "): " + errMsg_(err));
          }
        }
      } else {
        pendingSummary.push(fx.time + " " + fx.awayTeam + (fx.inviteSentAt ? " (away invited)" : (fx.awayEmail ? " (away email saved, not invited yet)" : " (away not invited)")));
        var awayTo = normalizeEmailList_(fx.awayEmail, MAX_OPP_EMAILS);
        if (fx.autoRemind && fx.inviteSentAt && !fx.reminderSentAt && awayTo) {
          try {
            sendBrandedOppositionEmail_(fx, awayTo, siteUrl + "/#rsvp=" + fx.awayToken, "", fxReplyTo, true, capEmail);
            fx.reminderSentAt = formatShortUkTimestamp_();
            updateFixtureRow_(entry.rowIndex, fx);
          } catch (err) {
            failed.push(fx.awayTeam + " opposition (" + awayTo + "): " + errMsg_(err));
          }
        }
      }
    }
  });

  if ((pendingSummary.length || failed.length) && isValidEmail_(settings.COORDINATOR_EMAIL)) {
    var bodyParts = [];
    if (pendingSummary.length) {
      bodyParts.push("The following fixtures still need confirmation ahead of " + formatMatchdayLabel_(nextDate) + ":\n\n- " + pendingSummary.join("\n- "));
    } else {
      bodyParts.push("All fixtures are confirmed ahead of " + formatMatchdayLabel_(nextDate) + ".");
    }
    if (failed.length) {
      bodyParts.push("Delivery failures in this run:\n\n- " + failed.join("\n- "));
    }
    bodyParts.push("Open dashboard: " + siteUrl);
    var coordSubject = failed.length
      ? ("SHC Teas \u2014 Pending confirmations & " + failed.length + " delivery failure(s) for " + formatShortDate_(nextDate))
      : ("SHC Teas \u2014 Pending confirmations for " + formatShortDate_(nextDate));
    try {
      sendShcEmail_(
        settings.COORDINATOR_EMAIL,
        coordSubject,
        bodyParts.join("\n\n"),
        { name: "Salisbury Hockey Club \u2014 Matchday Teas" },
        2
      );
    } catch (err) {
      Logger.log("Wednesday coordinator summary failed: " + err);
    }
  }
  logAudit_("system", "sendWednesdayNudges", nextDate + ": " + pendingSummary.length + " pending" + (failed.length ? ", " + failed.length + " failed" : ""));
  return { ok: failed.length === 0, pending: pendingSummary.length, failed: failed };
}

function sendThursdayTidworthGuides() {
  var settings = getSettings_();
  if (!settingBoolDefault_(settings, "AUTO_TIDWORTH_THU", true)) return { ok: true, skipped: true, reason: "disabled" };
  var nextDate = getThisWeeksMatchdayDate_(6);
  if (!nextDate) return { ok: true, skipped: true, reason: "no_fixture_this_week" };

  var twEntries = readAllFixtures_().filter(function (e) {
    return e.fixture.matchdayDate === nextDate && e.fixture.venue === "tidworth";
  });
  if (!twEntries.length) return { ok: true, sent: 0, failed: [] };

  checkLowEmailQuota_("Thursday Tidworth info", settings);
  var siteUrl = String(settings.SITE_URL || "https://teas.dave-hillier.co.uk").replace(/\/+$/, "");
  var homeCapEmails = {};
  readContacts_().forEach(function (c) {
    if (c.type === "home_captain") homeCapEmails[normalizeTeamKey_(c.teamName)] = c.email;
  });

  var sent = 0;
  var failed = [];
  twEntries.forEach(function (e) {
    var fx = e.fixture;
    var to = homeCapEmails[normalizeTeamKey_(fx.homeTeam)] || settings.COORDINATOR_EMAIL;
    if (!isValidEmail_(to)) return;
    try {
      sendShcEmail_(
        to,
        "Tidworth Oval Home Game Info \u2014 " + fx.homeTeam + " (" + formatShortDate_(nextDate) + ")",
        buildTidworthPlainText_(fx),
        {
          htmlBody: buildTidworthEmailHtml_(fx),
          name: "Salisbury Hockey Club \u2014 Matchday Teas"
        }
      );
      sent++;
    } catch (err) {
      failed.push(fx.homeTeam + " (" + to + "): " + errMsg_(err));
    }
  });
  logAudit_("system", "sendThursdayTidworthGuides", nextDate + ": sent " + sent + (failed.length ? ", failed " + failed.length : ""));
  if (failed.length) {
    notifyCoordinatorSystemAlert_(
      "SHC Teas \u2014 Tidworth info email issue (" + formatShortDate_(nextDate) + ")",
      [
        "The Tidworth Oval info email run completed with " + sent + " sent and " + failed.length + " delivery failure(s):",
        "",
        "- " + failed.join("\n- "),
        "",
        "Open dashboard: " + siteUrl
      ],
      settings
    );
  }
  return { ok: failed.length === 0, sent: sent, failed: failed };
}

function sendThursdayClubTeasEmail() {
  var lock = (typeof LockService !== "undefined" && LockService.getScriptLock) ? LockService.getScriptLock() : null;
  var locked = false;
  if (lock) {
    locked = lock.tryLock(15000);
    if (!locked) {
      return { ok: false, skipped: true, reason: "lock_busy" };
    }
  }
  try {
    var settings = getSettings_();
    if (!settingBoolDefault_(settings, "AUTO_SEND_CLUB_THU", true)) {
      return { ok: true, skipped: true, reason: "disabled" };
    }
    var nextDate = getThisWeeksMatchdayDate_(6);
    if (!nextDate) {
      return { ok: true, skipped: true, reason: "no_fixture_this_week" };
    }

    var dayEntries = readAllFixtures_().filter(function (e) {
      return e.fixture.matchdayDate === nextDate;
    });
    if (!dayEntries.length) {
      return { ok: true, skipped: true, reason: "no_fixtures" };
    }

    var existingStamp = "";
    for (var i = 0; i < dayEntries.length; i++) {
      var st = String(dayEntries[i].fixture.clubEmailSentAt || "").trim();
      if (st) {
        existingStamp = st;
        break;
      }
    }
    if (existingStamp) {
      logAudit_("system", "sendThursdayClubTeasEmail", nextDate + ": skipped \u2014 already sent (" + existingStamp + ")");
      return { ok: true, skipped: true, reason: "already_sent" };
    }

    var siteUrl = String(settings.SITE_URL || "https://teas.dave-hillier.co.uk").replace(/\/+$/, "");
    if (!isValidEmail_(settings.CLUB_TEAS_EMAIL)) {
      notifyCoordinatorSystemAlert_(
        "SHC Teas \u2014 Club email not set yet (" + formatShortDate_(nextDate) + ")",
        [
          "The automatic club teas email could not send because CLUB_TEAS_EMAIL is still blank.",
          "",
          "Add the club email in the Admin tab to enable automatic sends.",
          "Open dashboard: " + siteUrl
        ],
        settings
      );
      logAudit_("system", "sendThursdayClubTeasEmail", "Skipped \u2014 CLUB_TEAS_EMAIL blank");
      return { ok: false, skipped: true, reason: "no_club_email" };
    }

    checkLowEmailQuota_("Club teas email", settings);
    try {
      return handleSendClubEmail_(nextDate, "trigger");
    } catch (err) {
      var msg = errMsg_(err);
      logAudit_("system", "sendThursdayClubTeasEmail", nextDate + ": FAILED \u2014 " + msg);
      notifyCoordinatorSystemAlert_(
        "SHC Teas \u2014 Club teas email failed (watchdog will retry in 1h)",
        [
          "The scheduled club teas email for " + formatMatchdayLabel_(nextDate) + " failed after automatic retries.",
          "",
          "Error: " + msg,
          "Remaining daily quota: " + getRemainingEmailQuota_(),
          "The +1h backup watchdog will retry automatically (or send manually now).",
          "Open dashboard: " + siteUrl
        ],
        settings
      );
      return { ok: false, error: msg };
    }
  } finally {
    if (lock && locked) {
      try { lock.releaseLock(); } catch (e) {}
    }
  }
}

function checkClubTeasWatchdog() {
  var lock = (typeof LockService !== "undefined" && LockService.getScriptLock) ? LockService.getScriptLock() : null;
  var locked = false;
  if (lock) {
    locked = lock.tryLock(15000);
    if (!locked) {
      return { ok: false, skipped: true, reason: "lock_busy" };
    }
  }
  try {
    var settings = getSettings_();
    if (!settingBoolDefault_(settings, "AUTO_SEND_CLUB_THU", true)) {
      return { ok: true, skipped: true, reason: "club_email_disabled" };
    }
    if (!settingBoolDefault_(settings, "CLUB_WATCHDOG_ENABLED", true)) {
      return { ok: true, skipped: true, reason: "watchdog_disabled" };
    }
    var nextDate = getThisWeeksMatchdayDate_(6);
    if (!nextDate) {
      return { ok: true, skipped: true, reason: "no_fixture_this_week" };
    }
    var dayEntries = readAllFixtures_().filter(function (e) {
      return e.fixture.matchdayDate === nextDate;
    });
    if (!dayEntries.length) {
      return { ok: true, skipped: true, reason: "no_fixtures" };
    }

    var alreadySent = false;
    for (var i = 0; i < dayEntries.length; i++) {
      if (String(dayEntries[i].fixture.clubEmailSentAt || "").trim()) {
        alreadySent = true;
        break;
      }
    }
    if (alreadySent) {
      logAudit_("system", "clubTeasWatchdog", nextDate + ": verified already sent");
      return { ok: true, skipped: true, reason: "already_sent" };
    }

    var siteUrl = String(settings.SITE_URL || "https://teas.dave-hillier.co.uk").replace(/\/+$/, "");
    if (!isValidEmail_(settings.CLUB_TEAS_EMAIL)) {
      logAudit_("system", "clubTeasWatchdog", nextDate + ": skipped \u2014 CLUB_TEAS_EMAIL blank");
      notifyCoordinatorSystemAlert_(
        "URGENT: SHC Club Teas email not sent (" + formatShortDate_(nextDate) + ")",
        [
          "CLUB_TEAS_EMAIL is still blank so neither the scheduled send nor the +1h watchdog could send.",
          "",
          "Open dashboard to add the club email or copy the WhatsApp Sheet: " + siteUrl
        ],
        settings
      );
      return { ok: false, recovered: false, reason: "no_club_email" };
    }

    checkLowEmailQuota_("Club teas watchdog", settings);
    try {
      var res = handleSendClubEmail_(nextDate, "watchdog");
      if (res && res.ok) {
        logAudit_("system", "clubTeasWatchdog", nextDate + ": backup send succeeded");
        notifyCoordinatorSystemAlert_(
          "SHC Teas \u2014 Backup watchdog sent club teas email (" + formatShortDate_(nextDate) + ")",
          [
            "The primary scheduled club teas email had not gone out, so the +1h watchdog sent it automatically to " + settings.CLUB_TEAS_EMAIL + ".",
            "",
            "Open dashboard: " + siteUrl
          ],
          settings
        );
        return { ok: true, recovered: true };
      }
      throw new Error((res && res.error) || "Unknown club email failure");
    } catch (err) {
      var msg = errMsg_(err);
      logAudit_("system", "clubTeasWatchdog", nextDate + ": BACKUP FAILED \u2014 " + msg);
      notifyCoordinatorSystemAlert_(
        "URGENT: SHC Club Teas email failed (" + formatShortDate_(nextDate) + ")",
        [
          "Both the scheduled send and the +1h backup watchdog failed to send the club teas email.",
          "",
          "Error: " + msg,
          "Remaining daily quota: " + getRemainingEmailQuota_(),
          "Open dashboard to send manually or copy WhatsApp Sheet: " + siteUrl
        ],
        settings
      );
      return { ok: false, recovered: false, error: msg };
    }
  } finally {
    if (lock && locked) {
      try { lock.releaseLock(); } catch (e) {}
    }
  }
}

function buildUninvitedOppAlertEmail_(date, missingFixtures, contacts, siteUrl) {
  var shortD = formatShortDate_(date);
  var label = formatMatchdayLabel_(date);
  var subject = "SHC Teas \u2014 " + missingFixtures.length + " opposition invite" + (missingFixtures.length === 1 ? "" : "s") + " still to send (" + shortD + ")";

  var rowsHtml = missingFixtures.map(function (fx) {
    var saved = fx.awayEmail || getExactOppositionEmail_(fx.awayTeam, contacts);
    var emailNote = saved
      ? '<span style="color:#047857;font-weight:600;">Email ready: ' + escapeHtml_(saved) + '</span>'
      : '<span style="color:#8a5e00;font-weight:600;">Needs opposition email</span>';
    return '<div style="padding:8px 0;border-bottom:1px solid #eae4e1;">' +
      '<div><strong>' + escapeHtml_(fx.time + ' ' + fx.homeTeam + ' v ' + fx.awayTeam) + '</strong> <span style="font-size:12px;color:#6e6265;">(' + escapeHtml_(fx.venueLabel) + ')</span></div>' +
      '<div style="font-size:12px;margin-top:2px;">' + emailNote + '</div>' +
    '</div>';
  }).join("");

  var bodyHtml =
    '<p style="margin:0 0 12px;">Hi,</p>' +
    '<p style="margin:0 0 14px;">Quick check ahead of <strong>' + escapeHtml_(label) + '</strong> &mdash; the following fixture' + (missingFixtures.length === 1 ? ' has' : 's have') + ' not had an opposition teas invite sent yet:</p>' +
    '<div style="background:#faf8f6;border:1px solid #eae4e1;border-radius:12px;padding:6px 14px;margin:0 0 18px;font-size:13px;">' + rowsHtml + '</div>' +
    '<div style="text-align:center;margin:18px 0 8px;">' +
      '<a href="' + escapeHtml_(siteUrl) + '" style="display:inline-block;background:#6f1a22;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 26px;border-radius:999px;">Open Dashboard to Send Invites &rarr;</a>' +
    '</div>' +
    '<p style="text-align:center;font-size:12px;color:#6e6265;margin:8px 0 0;">Tip: Open <strong>Manage &rarr; Email Opp</strong> on each game to send (up to 5 recipients).</p>';

  var plainLines = [
    "Hi,",
    "",
    "Quick check ahead of " + label + " — the following fixture" + (missingFixtures.length === 1 ? " has" : "s have") + " not had an opposition teas invite sent yet:",
    ""
  ];
  missingFixtures.forEach(function (fx) {
    var saved = fx.awayEmail || getExactOppositionEmail_(fx.awayTeam, contacts);
    plainLines.push("- " + fx.time + " " + fx.homeTeam + " v " + fx.awayTeam + " (" + fx.venueLabel + ") — " + (saved ? ("Email ready: " + saved) : "Needs opposition email"));
  });
  plainLines.push("", "Open dashboard: " + siteUrl);

  return {
    subject: subject,
    plain: plainLines.join("\n"),
    opts: {
      htmlBody: emailWrapper_("Salisbury Hockey Club", "Opposition Invites Needed", bodyHtml),
      name: "Salisbury Hockey Club \u2014 Matchday Teas"
    }
  };
}

function sendMondayUninvitedOppAlert() {
  var settings = getSettings_();
  if (!settingBoolDefault_(settings, "AUTO_ALERT_UNINVITED_OPP", true)) {
    return { ok: true, skipped: true, reason: "disabled" };
  }
  var nextDate = getThisWeeksMatchdayDate_(6);
  if (!nextDate) {
    return { ok: true, skipped: true, reason: "no_fixture_this_week" };
  }
  var coordEmail = String(settings.COORDINATOR_EMAIL || "").trim();
  if (!isValidEmail_(coordEmail)) {
    logAudit_("system", "sendMondayUninvitedOppAlert", "Skipped — COORDINATOR_EMAIL blank");
    return { ok: true, skipped: true, reason: "no_coordinator_email" };
  }

  var missing = readAllFixtures_()
    .map(function (e) { return e.fixture; })
    .filter(function (fx) {
      return fx.matchdayDate === nextDate &&
        !fx.locked &&
        !fx.isDerby &&
        fx.teasMode !== "no" &&
        !fx.awayConfirmed &&
        !fx.inviteSentAt;
    });
  missing.sort(function (a, b) { return a.time.localeCompare(b.time); });

  if (!missing.length) {
    logAudit_("system", "sendMondayUninvitedOppAlert", nextDate + ": 0 uninvited");
    return { ok: true, sent: 0 };
  }

  var siteUrl = String(settings.SITE_URL || "https://teas.dave-hillier.co.uk").replace(/\/+$/, "");
  var built = buildUninvitedOppAlertEmail_(nextDate, missing, readContacts_(), siteUrl);
  sendShcEmail_(coordEmail, built.subject, built.plain, built.opts);
  logAudit_("system", "sendMondayUninvitedOppAlert", nextDate + ": alerted " + missing.length + " uninvited");
  return { ok: true, sent: 1, count: missing.length };
}

/* -------------------------------------------------------------------------- */
/* Branded pure-claret email templates                                      */
/* -------------------------------------------------------------------------- */

function emailWrapper_(badge, title, innerHtml) {
  return '' +
    '<div style="background:#f6f4f2;padding:24px 12px;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Arial,sans-serif;color:#171314;">' +
      '<div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #eae4e1;border-radius:18px;overflow:hidden;">' +
        '<div style="background:#5c141c;background-image:linear-gradient(135deg,#3a0a10 0%,#6f1a22 58%,#8c222d 100%);padding:22px 24px;color:#ffffff;">' +
          '<div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#ffe8ba;">' + escapeHtml_(badge) + '</div>' +
          '<div style="font-size:22px;font-weight:800;letter-spacing:-0.02em;margin-top:4px;color:#ffffff;">' + escapeHtml_(title) + '</div>' +
        '</div>' +
        '<div style="padding:24px;font-size:14px;line-height:1.55;color:#171314;">' +
          innerHtml +
        '</div>' +
        '<div style="padding:14px 24px;border-top:1px solid #eae4e1;background:#faf8f6;font-size:12px;color:#6e6265;">' +
          'Salisbury Hockey Club &middot; Matchday Teas &amp; Umpires' +
        '</div>' +
      '</div>' +
    '</div>';
}

function buildBrandedOppositionEmail_(fx, email, rsvpUrl, personalNote, replyTo, isReminder, ccEmail) {
  var settings = getSettings_();
  var shortD = formatShortDate_(fx.matchdayDate);
  var commaDate = formatCommaDate_(fx.matchdayDate);
  var slashDate = formatSlashDate_(fx.matchdayDate);
  var matchWeekday = formatMatchWeekday_(fx.matchdayDate);
  var deadlineDate = formatTeasDeadlineDate_(fx.matchdayDate);
  var fullHome = formatFullSalisburyTeam_(fx.homeTeam);

  var prefix = isReminder ? "Quick reminder: " : "";
  var subject = prefix + "Match confirmation: " + fullHome + " v " + fx.awayTeam + " \u2014 " + shortD + " (" + fx.time + ")";

  var isTw = fx.venue === "tidworth";
  var venueRaw = isTw
    ? String(settings.INVITE_TIDWORTH_INFO !== undefined ? settings.INVITE_TIDWORTH_INFO : DEFAULT_TIDWORTH_INFO).trim()
    : String(settings.INVITE_SKEW_BRIDGE_INFO !== undefined ? settings.INVITE_SKEW_BRIDGE_INFO : DEFAULT_SKEW_BRIDGE_INFO).trim();
  var umpRaw = String(fx.umpSource === "sc"
    ? (settings.INVITE_UMPIRES_SC !== undefined ? settings.INVITE_UMPIRES_SC : DEFAULT_UMPIRES_SC)
    : (settings.INVITE_UMPIRES_SHC !== undefined ? settings.INVITE_UMPIRES_SHC : DEFAULT_UMPIRES_SHC)).trim();
  var kitRaw = String(settings.INVITE_KIT_INFO !== undefined ? settings.INVITE_KIT_INFO : DEFAULT_KIT_INFO).trim();
  var extraInfo = String(settings.INVITE_EXTRA_INFO || "").trim();
  var photoNotice = String(settings.INVITE_PHOTO_NOTICE !== undefined ? settings.INVITE_PHOTO_NOTICE : DEFAULT_PHOTO_NOTICE).trim();
  var signOff = String(settings.INVITE_SIGN_OFF !== undefined ? settings.INVITE_SIGN_OFF : DEFAULT_SIGN_OFF).trim() || DEFAULT_SIGN_OFF;

  var toParsed = parseEmailList_(email, MAX_OPP_EMAILS);
  var toHeader = toParsed.emails.length ? toParsed.formatted : cleanStr_(email, 400);
  var effectiveCc = "";
  var ccNorm = String(ccEmail || "").trim().toLowerCase();
  if (ccNorm && isValidEmail_(ccNorm) && toParsed.emails.indexOf(ccNorm) === -1) {
    effectiveCc = ccNorm;
  }
  var cap = getHomeCaptainContact_(fx.homeTeam);
  var capParts = buildCaptainContactParts_(fullHome, cap, effectiveCc);

  var detailsBoxBg = isTw ? "#fffaf0" : "#faf8f6";
  var detailsBoxBorder = isTw ? "#e7d4a5" : "#eae4e1";
  var detailsBoxColor = isTw ? "#5c4414" : "#4c4346";
  var detailsHtml =
    '<div style="background:' + detailsBoxBg + ';border:1px solid ' + detailsBoxBorder + ';border-radius:12px;padding:14px 16px;margin:16px 0;font-size:13.5px;color:' + detailsBoxColor + ';line-height:1.6;">' +
      '<div><strong>Fixture date:</strong> ' + escapeHtml_(slashDate) + '</div>' +
      '<div><strong>Start time:</strong> ' + escapeHtml_(fx.time) + '</div>' +
      (venueRaw ? '<div><strong>Venue:</strong> ' + escapeHtml_(venueRaw) + '</div>' : '') +
      (umpRaw ? '<div><strong>Umpires:</strong> ' + escapeHtml_(umpRaw) + '</div>' : '') +
    '</div>';

  var teasText;
  var teasHtml;
  if (fx.teasMode === "no") {
    teasText = "Teas: please note there are no post-match teas arranged for this fixture.";
    teasHtml = "<strong>Teas:</strong> please note there are no post-match teas arranged for this fixture.";
  } else {
    var teasLead = fx.teasMode === "picnic"
      ? "picnic teas will be provided for your team after the match at Clarendon Social Club (SP9 7QA)."
      : "teas will be provided for your team after the match.";
    teasText = "Teas: " + teasLead + " Please can you confirm numbers requiring teas, along with any details of dietary requirements or food allergies, by 5pm on " + deadlineDate + ". If you are not staying for teas, then please also confirm that by email or using the link below before that date and time.";
    teasHtml = "<strong>Teas:</strong> " + escapeHtml_(teasLead) + " Please can you confirm numbers requiring teas, along with any details of dietary requirements or food allergies, by <strong>5pm on " + escapeHtml_(deadlineDate) + "</strong>. If you are not staying for teas, then please also confirm that by email or using the link below before that date and time.";
  }

  var extraHtml = extraInfo
    ? '<div style="background:#faf8f6;border:1px solid #eae4e1;border-radius:12px;padding:14px 16px;margin:16px 0;font-size:13px;color:#4c4346;">' +
        '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#6f1a22;margin-bottom:4px;">Extra Matchday Information</div>' +
        formatMultilineHtml_(extraInfo) +
      '</div>'
    : '';

  var photoHtml = photoNotice
    ? '<div style="background:#faf8f6;border:1px solid #eae4e1;border-radius:12px;padding:12px 14px;margin:18px 0 0;font-size:12px;color:#4c4346;line-height:1.55;">' +
        '<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#6f1a22;margin-bottom:6px;">Photography and Video Notice</div>' +
        formatNoticeParagraphsHtml_(photoNotice) +
      '</div>'
    : '';

  var noteHtml = personalNote
    ? '<div style="border-left:3px solid #6f1a22;background:#faf8f6;padding:10px 14px;margin:12px 0;font-style:italic;color:#4c4346;">\u201C' + escapeHtml_(personalNote) + '\u201D</div>'
    : '';

  var openingText = (isReminder ? "Just a quick reminder ahead of the match \u2014 " : "") +
    "I am writing to confirm arrangements for the game against " + fullHome + " and " + fx.awayTeam + " on " + commaDate + ".";
  var openingHtml = (isReminder ? "Just a quick reminder ahead of the match &mdash; " : "") +
    "I am writing to confirm arrangements for the game against <strong>" + escapeHtml_(fullHome) + "</strong> and <strong>" + escapeHtml_(fx.awayTeam) + "</strong> on <strong>" + escapeHtml_(commaDate) + "</strong>.";

  var bodyHtml =
    '<p style="margin:0 0 12px;">' + openingHtml + '</p>' +
    noteHtml +
    detailsHtml +
    (capParts.html ? '<p style="margin:0 0 12px;">' + capParts.html + '</p>' : '') +
    (kitRaw ? '<p style="margin:0 0 12px;">' + escapeHtml_(kitRaw) + '</p>' : '') +
    '<p style="margin:0 0 12px;">' + teasHtml + '</p>' +
    extraHtml +
    '<div style="text-align:center;margin:20px 0 10px;">' +
      '<a href="' + escapeHtml_(rsvpUrl) + '" style="display:inline-block;background:#6f1a22;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 26px;border-radius:999px;">Confirm Your Teas (10 secs) &rarr;</a>' +
    '</div>' +
    '<p style="text-align:center;font-size:12px;color:#6e6265;margin:0 0 16px;">No login needed. You can re-open the same link anytime to update numbers.</p>' +
    '<p style="margin:0 0 12px;">Otherwise, we look forward to welcoming you on ' + escapeHtml_(matchWeekday) + '.</p>' +
    '<p style="margin:0;">Regards<br><strong>' + escapeHtml_(signOff) + '</strong></p>' +
    photoHtml;

  var detailLines = [
    "Fixture date: " + slashDate,
    "Start time: " + fx.time
  ];
  if (venueRaw) detailLines.push("Venue: " + venueRaw);
  if (umpRaw) detailLines.push("Umpires: " + umpRaw);

  var plainParts = [openingText];
  if (personalNote) plainParts.push("\"" + personalNote + "\"");
  plainParts.push(detailLines.join("\n"));
  if (capParts.text) plainParts.push(capParts.text);
  if (kitRaw) plainParts.push(kitRaw);
  plainParts.push(teasText);
  if (extraInfo) plainParts.push("Extra Matchday Information:\n" + extraInfo);
  plainParts.push("Confirm your teas (10 secs, no login): " + rsvpUrl);
  plainParts.push("Otherwise, we look forward to welcoming you on " + matchWeekday + ".");
  plainParts.push("Regards\n" + signOff);
  if (photoNotice) plainParts.push("Photography and Video Notice\n" + photoNotice);
  var plain = plainParts.join("\n\n") + "\n";

  var opts = {
    htmlBody: emailWrapper_("Salisbury Hockey Club", "Match Confirmation & Teas RSVP", bodyHtml),
    name: "Salisbury Hockey Club \u2014 Matchday Teas"
  };
  if (replyTo) opts.replyTo = replyTo;
  if (effectiveCc) opts.cc = effectiveCc;

  return { to: toHeader, subject: subject, plain: plain, opts: opts, effectiveCc: effectiveCc };
}

function sendBrandedOppositionEmail_(fx, email, rsvpUrl, personalNote, replyTo, isReminder, ccEmail) {
  var built = buildBrandedOppositionEmail_(fx, email, rsvpUrl, personalNote, replyTo, isReminder, ccEmail);
  sendShcEmail_(built.to, built.subject, built.plain, built.opts);
}

function buildAwayRsvpCaptainNotice_(fx, capEmail) {
  var settings = getSettings_();
  var siteUrl = String(settings.SITE_URL || "https://teas.dave-hillier.co.uk").replace(/\/+$/, "");
  var homeUrl = siteUrl + "/#rsvp=" + fx.homeToken;
  var awayTot = awayTotal_(fx);
  var awayLabel = awayTot === 0 ? "0 teas (not staying)" : (awayTot + " teas");
  var tot = homeTotal_(fx) + awayTot;
  var awayDiet = dietShortText_({
    veg: clampInt_(fx.awayVeg, 0, 30, 0),
    vegan: clampInt_(fx.awayVegan, 0, 30, 0),
    gf: clampInt_(fx.awayGf, 0, 30, 0),
    df: clampInt_(fx.awayDf, 0, 30, 0),
    notes: String(fx.awayNotes || "").trim()
  });
  var replyEmail = fx.isDerby ? getHomeCaptainEmail_(fx.awayTeam) : firstValidEmail_(fx.awayEmail);

  var subject = "Teas RSVP received: " + fx.awayTeam + " (" + awayLabel + ") \u2014 " + fx.homeTeam + ", " + formatShortDate_(fx.matchdayDate);
  var bodyHtml =
    '<p style="margin:0 0 12px;">Hi captain,</p>' +
    '<p style="margin:0 0 14px;"><strong>' + escapeHtml_(fx.awayTeam) + '</strong> have just confirmed their teas for <strong>' +
      escapeHtml_(fx.homeTeam + " v " + fx.awayTeam) + '</strong> on ' + escapeHtml_(fx.matchdayLabel) + ' (' + escapeHtml_(fx.time) + ').</p>' +
    '<div style="background:#faf8f6;border:1px solid #eae4e1;border-radius:12px;padding:14px 16px;margin:0 0 16px;font-size:13px;color:#4c4346;">' +
      '<div><strong>Opposition teas:</strong> ' + escapeHtml_(awayLabel) + '</div>' +
      '<div style="margin-top:4px;"><strong>Dietary / notes:</strong> ' + escapeHtml_(awayDiet) + '</div>' +
      '<div style="margin-top:4px;"><strong>Combined match total:</strong> ' + tot + ' teas</div>' +
    '</div>' +
    '<div style="text-align:center;margin:18px 0 8px;">' +
      '<a href="' + escapeHtml_(homeUrl) + '" style="display:inline-block;background:#6f1a22;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 26px;border-radius:999px;">Open Home Captain Link &rarr;</a>' +
    '</div>' +
    (replyEmail
      ? '<p style="text-align:center;font-size:12px;color:#6e6265;margin:8px 0 0;">Reply to this email to message ' + escapeHtml_(fx.awayTeam) + ' directly.</p>'
      : '');

  var plain = "Hi captain,\n\n" +
    fx.awayTeam + " have confirmed their teas for " + fx.homeTeam + " v " + fx.awayTeam +
    " on " + fx.matchdayLabel + " (" + fx.time + ").\n\n" +
    "Opposition teas: " + awayLabel + "\n" +
    "Dietary / notes: " + awayDiet + "\n" +
    "Combined match total: " + tot + " teas\n\n" +
    "Open Home Captain Link: " + homeUrl + "\n" +
    (replyEmail ? "\nReply to this email to message " + fx.awayTeam + " directly.\n" : "");

  var opts = {
    htmlBody: emailWrapper_("Salisbury Hockey Club", "Opposition Teas Confirmed", bodyHtml),
    name: "Salisbury Hockey Club \u2014 Matchday Teas"
  };
  if (replyEmail) {
    opts.replyTo = replyEmail;
  }
  return { to: capEmail, subject: subject, plain: plain, opts: opts };
}

function sendAwayRsvpCaptainNotice_(fx, capEmail) {
  var built = buildAwayRsvpCaptainNotice_(fx, capEmail);
  sendShcEmail_(built.to, built.subject, built.plain, built.opts);
}

function buildHomeCaptainRequestEmail_(fx, capEmail, capName, rsvpUrl, replyTo, reminderMode, side, teamUrl) {
  var isDerbyAway = side === "away";
  var targetTeam = isDerbyAway ? fx.awayTeam : fx.homeTeam;
  var cleanName = String(capName || "").trim();
  var firstName = cleanName ? cleanName.split(/\s+/)[0] : "";
  var greeting = firstName ? ("Hi " + firstName + ",") : "Hi captain,";
  var shortD = formatShortDate_(fx.matchdayDate);
  var commaDate = formatCommaDate_(fx.matchdayDate);
  var deadlineText = "5pm on " + formatTeasDeadlineDate_(fx.matchdayDate);
  var venueText = fx.venue === "tidworth"
    ? "Tidworth Oval (picnic teas collected from Clarendon Social Club, SP9 7QA)"
    : "Skew Bridge Clubhouse (SP2 9NY)";

  var mode = reminderMode === true ? "wednesday"
    : (reminderMode === "tuesday" || reminderMode === "wednesday") ? reminderMode
    : "monday";

  var subject;
  var heading;
  var introHtml;
  var introPlain;

  if (mode === "tuesday") {
    subject = "Reminder (5pm today): " + targetTeam + " teas (" + shortD + " " + fx.time + ")";
    heading = "Teas Deadline Today (5pm)";
    introHtml = isDerbyAway
      ? 'Today is the 5pm cut-off for matchday teas. Please take 10 seconds to confirm ' + escapeHtml_(targetTeam) + '\u2019s numbers and any dietary notes for this SHC club derby.'
      : 'Today is the 5pm cut-off for matchday teas. Please take 10 seconds to confirm your home tea numbers and any dietary requirements before the club order goes in.';
    introPlain = isDerbyAway
      ? 'Today is the 5pm cut-off for matchday teas. Please take 10 seconds to confirm ' + targetTeam + '\'s numbers and any dietary notes for this SHC club derby.'
      : 'Today is the 5pm cut-off for matchday teas. Please take 10 seconds to confirm your home tea numbers and any dietary requirements before the club order goes in.';
  } else if (mode === "wednesday") {
    subject = "Quick reminder: " + targetTeam + " teas (" + shortD + " " + fx.time + ")";
    heading = "Quick Teas Reminder";
    introHtml = isDerbyAway
      ? 'Just a quick reminder to confirm ' + escapeHtml_(targetTeam) + '\u2019s tea numbers and any dietary requirements for this SHC club derby before the club order goes in.'
      : 'Just a quick reminder to confirm home tea numbers and any dietary requirements for this week\u2019s fixture before the club order goes in.';
    introPlain = isDerbyAway
      ? 'Just a quick reminder to confirm ' + targetTeam + '\'s tea numbers and any dietary requirements for this SHC club derby before the club order goes in.'
      : 'Just a quick reminder to confirm home tea numbers and any dietary requirements for this week\'s fixture before the club order goes in.';
  } else if (isDerbyAway) {
    subject = "Derby teas needed: " + fx.awayTeam + " (v " + fx.homeTeam + ") (" + shortD + " " + fx.time + ")";
    heading = "SHC Derby Teas Request";
    introHtml = 'It\u2019s an SHC club derby this week! Please take 10 seconds to confirm <strong>' + escapeHtml_(fx.awayTeam) + '</strong>\u2019s tea numbers and any dietary requirements or allergies.';
    introPlain = 'It\'s an SHC club derby this week! Please take 10 seconds to confirm ' + fx.awayTeam + '\'s tea numbers and any dietary requirements or allergies.';
  } else {
    subject = "Home teas needed: " + fx.homeTeam + " v " + fx.awayTeam + " (" + shortD + " " + fx.time + ")";
    heading = "Home Team Teas Request";
    introHtml = 'Please take 10 seconds to confirm home tea numbers and any dietary requirements or allergies for this week\u2019s home fixture.';
    introPlain = 'Please take 10 seconds to confirm home tea numbers and any dietary requirements or allergies for this week\'s home fixture.';
  }

  var btnLabel = isDerbyAway ? ("Confirm " + fx.awayTeam + " Teas (10 secs) \u2192") : "Confirm Home Teas (10 secs) \u2192";
  var noteHtml = isDerbyAway
    ? '<p style="font-size:12.5px;color:#4c4346;margin:0 0 8px;">No login needed &mdash; this is an SHC club derby, so ' + escapeHtml_(fx.homeTeam) + ' are confirming their own numbers separately.</p>'
    : '<p style="font-size:12.5px;color:#4c4346;margin:0 0 8px;">No login needed &mdash; confirm your home player count (plus 2 umpires if included) and any dietary notes or allergies.</p>' +
      '<p style="font-size:12px;color:#6e6265;margin:0;">You can also send the opposition captain their invite straight from that same link.</p>';
  var notePlain = isDerbyAway
    ? 'No login needed - this is an SHC club derby, so ' + fx.homeTeam + ' are confirming their own numbers separately.'
    : 'You can confirm home player numbers (plus 2 umpires if included), add any dietary notes or allergies, and send the opposition captain their invite straight from that same link.';

  var cleanTeamUrl = String(teamUrl || "").trim();
  var bookmarkHtml = cleanTeamUrl
    ? '<p style="font-size:12px;color:#6e6265;margin:14px 0 0;padding-top:12px;border-top:1px solid #eae4e1;">Tip: Bookmark your permanent <a href="' + escapeHtml_(cleanTeamUrl) + '" style="color:#6f1a22;font-weight:700;text-decoration:none;">' + escapeHtml_(targetTeam) + ' captain hub</a> so you never need to hunt for emails.</p>'
    : '';
  var bookmarkPlain = cleanTeamUrl
    ? ("\nTip: Bookmark your permanent " + targetTeam + " captain hub so you never need to hunt for emails: " + cleanTeamUrl)
    : "";

  var detailsRows =
    '<tr><td style="padding:4px 10px 4px 0;font-weight:700;color:#4c4346;white-space:nowrap;">Match</td><td style="padding:4px 0;color:#171314;">' + escapeHtml_(fx.homeTeam + ' v ' + fx.awayTeam) + '</td></tr>' +
    '<tr><td style="padding:4px 10px 4px 0;font-weight:700;color:#4c4346;white-space:nowrap;">Date</td><td style="padding:4px 0;color:#171314;">' + escapeHtml_(commaDate) + '</td></tr>' +
    '<tr><td style="padding:4px 10px 4px 0;font-weight:700;color:#4c4346;white-space:nowrap;">Pushback</td><td style="padding:4px 0;color:#171314;">' + escapeHtml_(fx.time) + '</td></tr>' +
    '<tr><td style="padding:4px 10px 4px 0;font-weight:700;color:#4c4346;white-space:nowrap;vertical-align:top;">Venue</td><td style="padding:4px 0;color:#171314;">' + escapeHtml_(venueText) + '</td></tr>' +
    '<tr><td style="padding:4px 10px 4px 0;font-weight:700;color:#6f1a22;white-space:nowrap;">Deadline</td><td style="padding:4px 0;font-weight:700;color:#6f1a22;">' + escapeHtml_(deadlineText) + '</td></tr>';

  var bodyHtml =
    '<p style="margin:0 0 12px;">' + escapeHtml_(greeting) + '</p>' +
    '<p style="margin:0 0 14px;">' + introHtml + '</p>' +
    '<div style="background:#faf8f6;border:1px solid #eae4e1;border-radius:12px;padding:12px 14px;margin:0 0 16px;font-size:13.5px;">' +
      '<table style="width:100%;border-collapse:collapse;">' + detailsRows + '</table>' +
    '</div>' +
    '<div style="text-align:center;margin:20px 0;">' +
      '<a href="' + escapeHtml_(rsvpUrl) + '" style="display:inline-block;background:#6f1a22;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 26px;border-radius:999px;">' + escapeHtml_(btnLabel) + '</a>' +
    '</div>' +
    noteHtml +
    bookmarkHtml;

  var plain = [
    greeting,
    "",
    introPlain,
    "",
    "Match: " + fx.homeTeam + " v " + fx.awayTeam,
    "Date: " + commaDate,
    "Pushback: " + fx.time,
    "Venue: " + venueText,
    "Deadline: " + deadlineText,
    "",
    (isDerbyAway ? ("Confirm " + fx.awayTeam + " teas (no login, 10 secs): ") : "Confirm home teas (no login, 10 secs): ") + rsvpUrl,
    "",
    notePlain
  ].join("\n") + bookmarkPlain;

  var opts = {
    htmlBody: emailWrapper_("Salisbury Hockey Club", heading, bodyHtml),
    name: "Salisbury Hockey Club \u2014 Matchday Teas"
  };
  if (replyTo) opts.replyTo = replyTo;
  return { to: capEmail, subject: subject, plain: plain, opts: opts };
}

function sendHomeCaptainRequestEmail_(fx, capEmail, capName, rsvpUrl, replyTo, reminderMode, side, teamUrl) {
  var built = buildHomeCaptainRequestEmail_(fx, capEmail, capName, rsvpUrl, replyTo, reminderMode, side, teamUrl);
  sendShcEmail_(built.to, built.subject, built.plain, built.opts);
}

function buildClubTeasEmailHtml_(label, fixtures) {
  var club = { total: 0, veg: 0, vegan: 0, gf: 0, df: 0, games: 0 };
  var picnic = { total: 0, veg: 0, vegan: 0, gf: 0, df: 0, games: 0 };
  var allergies = [];
  var hasDefaults = false;

  var rowsHtml = fixtures.map(function (fx) {
    var h = homeTotal_(fx);
    var a = awayTotal_(fx);
    var tot = h + a;
    var d = combinedDiet_(fx);
    var hDef = Boolean(fx._homeDefaulted);
    var aDef = Boolean(fx._awayDefaulted);
    if (hDef || aDef) hasDefaults = true;
    var b = fx.venue === "tidworth" ? picnic : club;
    b.games++; b.total += tot; b.veg += d.veg; b.vegan += d.vegan; b.gf += d.gf; b.df += d.df;
    if (d.notes) {
      allergies.push('<div><strong>' + escapeHtml_(fx.time + ' ' + fx.homeTeam) + ':</strong> ' + escapeHtml_(d.notes) + '</div>');
    }
    var typeColor = fx.teasMode === "picnic" ? "#8a5e00" : (fx.teasMode === "no" ? "#6e6265" : "#047857");
    var typeLabel = fx.teasMode === "picnic" ? "PICNIC" : fx.teasMode.toUpperCase();
    var uCount = umpireTeasCount_(fx);
    return '' +
      '<tr>' +
        '<td style="padding:8px 8px 8px 0;border-bottom:1px solid #eae4e1;font-weight:700;">' + escapeHtml_(fx.time) + '</td>' +
        '<td style="padding:8px 8px 8px 0;border-bottom:1px solid #eae4e1;">' + escapeHtml_(fx.homeTeam + ' v ' + fx.awayTeam) + '</td>' +
        '<td style="padding:8px 8px 8px 0;border-bottom:1px solid #eae4e1;font-size:11px;font-weight:700;color:' + typeColor + ';">' + typeLabel + '</td>' +
        '<td style="padding:8px 8px 8px 0;border-bottom:1px solid #eae4e1;">' + h + (hDef ? '*' : '') + (uCount ? ' (+' + uCount + 'u)' : '') + '</td>' +
        '<td style="padding:8px 8px 8px 0;border-bottom:1px solid #eae4e1;">' + a + (aDef ? '*' : '') + '</td>' +
        '<td style="padding:8px 0;border-bottom:1px solid #eae4e1;"><strong>' + tot + '</strong> <span style="font-size:12px;color:#6e6265;">(' + escapeHtml_(dietShortText_(d)) + ')</span></td>' +
      '</tr>';
  }).join("");

  var clubStd = Math.max(0, club.total - (club.veg + club.vegan + club.gf + club.df));
  var picStd = Math.max(0, picnic.total - (picnic.veg + picnic.vegan + picnic.gf + picnic.df));

  var splitHtml =
    '<table style="width:100%;border-collapse:separate;border-spacing:0 0;margin-bottom:16px;">' +
      '<tr>' +
        '<td style="width:50%;padding-right:6px;vertical-align:top;">' +
          '<div style="background:#faf8f6;border:1px solid #eae4e1;border-radius:12px;padding:12px 14px;">' +
            '<div style="font-size:12px;font-weight:700;color:#171314;">Skew Bridge Clubhouse</div>' +
            '<div style="font-size:26px;font-weight:800;color:#6f1a22;line-height:1.2;">' + club.total + '</div>' +
            '<div style="font-size:11px;color:#4c4346;">' + clubStd + ' Std &middot; ' + club.veg + ' Veg &middot; ' + club.vegan + ' Vegan &middot; ' + club.gf + ' GF &middot; ' + club.df + ' DF</div>' +
          '</div>' +
        '</td>' +
        '<td style="width:50%;padding-left:6px;vertical-align:top;">' +
          '<div style="background:' + (picnic.total ? '#fffaf0' : '#faf8f6') + ';border:1px solid ' + (picnic.total ? '#e7d4a5' : '#eae4e1') + ';border-radius:12px;padding:12px 14px;">' +
            '<div style="font-size:12px;font-weight:700;color:#171314;">Tidworth Picnic Packs</div>' +
            '<div style="font-size:26px;font-weight:800;color:' + (picnic.total ? '#8a5e00' : '#a3979a') + ';line-height:1.2;">' + picnic.total + '</div>' +
            '<div style="font-size:11px;color:#4c4346;">' + picStd + ' Std &middot; ' + picnic.veg + ' Veg &middot; ' + picnic.vegan + ' Vegan &middot; ' + picnic.gf + ' GF &middot; ' + picnic.df + ' DF</div>' +
          '</div>' +
        '</td>' +
      '</tr>' +
    '</table>';

  var allergyHtml =
    '<div style="background:#fffaf0;border:1px solid #e7d4a5;border-radius:12px;padding:12px 14px;margin-bottom:18px;">' +
      '<div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#8a5e00;margin-bottom:4px;">Allergies &amp; Special Requests</div>' +
      '<div style="font-size:13px;color:#5c4414;">' + (allergies.length ? allergies.join("") : "No special allergy notes recorded for this Saturday.") + '</div>' +
    '</div>';

  var tableHtml =
    '<table style="width:100%;border-collapse:collapse;font-size:13px;text-align:left;">' +
      '<thead>' +
        '<tr style="border-bottom:2px solid #eae4e1;font-size:11px;text-transform:uppercase;color:#6e6265;">' +
          '<th style="padding:6px 8px 6px 0;">Time</th>' +
          '<th style="padding:6px 8px 6px 0;">Fixture</th>' +
          '<th style="padding:6px 8px 6px 0;">Type</th>' +
          '<th style="padding:6px 8px 6px 0;">Home</th>' +
          '<th style="padding:6px 8px 6px 0;">Away</th>' +
          '<th style="padding:6px 0;">Total &amp; Dietary</th>' +
        '</tr>' +
      '</thead>' +
      '<tbody>' + rowsHtml + '</tbody>' +
    '</table>';

  var noteHtml = hasDefaults
    ? '<p style="font-size:11.5px;color:#8a5e00;margin:12px 0 0;line-height:1.45;">* Unconfirmed by deadline &mdash; defaulted to 11 players + 1 veg per unconfirmed side (11 + 11 + 2 umpires &amp; 2 veg if neither side replied).</p>'
    : '';

  return emailWrapper_("Salisbury Hockey Club", label, splitHtml + allergyHtml + tableHtml + noteHtml);
}

function buildClubTeasEmailText_(label, fixtures) {
  var clubTot = 0;
  var picTot = 0;
  var hasDefaults = false;
  var lines = ["SALISBURY HC — MATCHDAY TEAS (" + label + ")", ""];
  fixtures.forEach(function (fx) {
    var h = homeTotal_(fx);
    var a = awayTotal_(fx);
    var tot = h + a;
    var hDef = Boolean(fx._homeDefaulted);
    var aDef = Boolean(fx._awayDefaulted);
    if (hDef || aDef) hasDefaults = true;
    if (fx.teasMode === "picnic") picTot += tot;
    else if (fx.teasMode === "yes") clubTot += tot;
    var tag = fx.venue === "tidworth" ? " [TIDWORTH PICNIC]" : "";
    lines.push(fx.time + " " + fx.homeTeam + " v " + fx.awayTeam + tag + ": " + tot + " teas (" + h + (hDef ? "*" : "") + " Home + " + a + (aDef ? "*" : "") + " Away) — " + dietShortText_(combinedDiet_(fx)));
  });
  lines.push("");
  lines.push("Skew Bridge Clubhouse Total: " + clubTot);
  lines.push("Tidworth Picnic Packs (Clarendon Social Club SP9 7QA): " + picTot);
  if (hasDefaults) {
    lines.push("");
    lines.push("* Unconfirmed by deadline — defaulted to 11 players + 1 veg per unconfirmed side (11 + 11 + 2 umpires & 2 veg if neither side replied).");
  }
  return lines.join("\n");
}

function buildTidworthPlainText_(fx) {
  return [
    "TIDWORTH OVAL — HOME GAME INFO (" + fx.homeTeam + " v " + fx.awayTeam + ", " + fx.time + ")",
    "",
    "1. Collect Keys",
    "Tidworth Leisure Centre, Nadder Road, SP9 7QN",
    "- Astroturf key (No. 3 or 4, blue tag)",
    "- Oval changing room keys (No. 12 bunch, blue tag)",
    "- 24h Helpdesk if missing: 01980 885103 (Oval AT A 011 / Astro TX S 013)",
    "",
    "2. Pitch & Parking",
    "Tidworth Oval, 3 Hampshire Cross, SP9 7SG",
    "Gate What3Words: https://w3w.co/caressing.aviators.badly",
    "Players-only Oval car park (lock gate after entry). Overflow parking outside Tidworth Barracks past the 3G Astro.",
    "",
    "3. Picnic Teas",
    "Clarendon Social Club, SP9 7QA (free use for SHC — please encourage players to buy drinks at the bar).",
    "",
    "4. On Arrival & Lock-Up",
    "- Open the Oval car park gate for players, then lock it once cars are in.",
    "- Unlock the pedestrian gate connecting the Oval to the Astro.",
    "- No alarm & hot water is automatic.",
    "- Paper towels only in indoor bins; all other rubbish goes in outside Biffa bins.",
    "- Lock up after play and return both key sets to Leisure Centre reception (or security if closed)."
  ].join("\n");
}

function buildTidworthEmailHtml_(fx) {
  var inner =
    '<p style="margin:0 0 14px;">Key details for <strong>' + escapeHtml_(fx.homeTeam + ' v ' + fx.awayTeam) + '</strong> (' + escapeHtml_(fx.time) + ' pushback):</p>' +
    '<div style="background:#faf8f6;border:1px solid #eae4e1;border-radius:12px;padding:12px 14px;margin-bottom:12px;font-size:13px;">' +
      '<div style="font-size:11px;font-weight:700;text-transform:uppercase;color:#6f1a22;">1. Collect Keys</div>' +
      '<div><strong>Tidworth Leisure Centre, Nadder Road (SP9 7QN)</strong></div>' +
      '<div>Astroturf key (No. 3 or 4, blue tag) &middot; Oval changing rooms (No. 12 bunch, blue tag)</div>' +
      '<div style="margin-top:4px;font-size:12px;">24h Helpdesk: <strong>01980 885103</strong> (Oval AT A 011 &middot; Astro TX S 013)</div>' +
    '</div>' +
    '<div style="background:#faf8f6;border:1px solid #eae4e1;border-radius:12px;padding:12px 14px;margin-bottom:12px;font-size:13px;">' +
      '<div style="font-size:11px;font-weight:700;text-transform:uppercase;color:#6f1a22;">2. Pitch &amp; Parking</div>' +
      '<div><strong>Tidworth Oval, 3 Hampshire Cross (SP9 7SG)</strong></div>' +
      '<div>Gate What3Words: <a href="https://w3w.co/caressing.aviators.badly" style="color:#6f1a22;font-weight:700;">///caressing.aviators.badly</a></div>' +
      '<div style="margin-top:4px;font-size:12px;">Players-only Oval car park (lock gate after entry). Overflow parking outside Tidworth Barracks past the 3G Astro.</div>' +
    '</div>' +
    '<div style="background:#fffaf0;border:1px solid #e7d4a5;border-radius:12px;padding:12px 14px;margin-bottom:12px;font-size:13px;color:#5c4414;">' +
      '<div style="font-size:11px;font-weight:700;text-transform:uppercase;color:#8a5e00;">3. Picnic Teas</div>' +
      '<div><strong>Clarendon Social Club (SP9 7QA)</strong></div>' +
      '<div style="font-size:12px;">Free use for SHC &mdash; please encourage players to buy drinks at the bar.</div>' +
    '</div>' +
    '<div style="background:#faf8f6;border:1px solid #eae4e1;border-radius:12px;padding:12px 14px;font-size:13px;">' +
      '<div style="font-size:11px;font-weight:700;text-transform:uppercase;color:#6f1a22;">4. On Arrival &amp; Lock-Up</div>' +
      '<ul style="margin:6px 0 0;padding-left:18px;font-size:12px;">' +
        '<li>Open the Oval car park gate for players, then lock it once cars are in.</li>' +
        '<li>Unlock the pedestrian gate connecting the Oval to the Astro.</li>' +
        '<li>No alarm &amp; hot water is automatic.</li>' +
        '<li>Paper towels only in indoor bins; all other rubbish goes in outside Biffa bins.</li>' +
        '<li>Lock up after play and return both key sets to Leisure Centre reception (or security if closed).</li>' +
      '</ul>' +
    '</div>';

  return emailWrapper_("Tidworth Oval Home Game", "Keys, Parking & Picnic Teas", inner);
}

/* -------------------------------------------------------------------------- */
/* Admin Test Lab (safe preview & test-send for all 10 email types)           */
/* -------------------------------------------------------------------------- */

function cloneObj_(obj, overrides) {
  var out = {};
  if (obj) {
    Object.keys(obj).forEach(function (k) { out[k] = obj[k]; });
  }
  if (overrides) {
    Object.keys(overrides).forEach(function (k) { out[k] = overrides[k]; });
  }
  return out;
}

function nextSaturdayIso_() {
  var today = Utilities.formatDate(new Date(), "Europe/London", "yyyy-MM-dd");
  var parts = today.split("-");
  var d = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]), 12, 0, 0));
  var dow = d.getUTCDay();
  var add = (6 - dow + 7) % 7 || 7;
  d.setUTCDate(d.getUTCDate() + add);
  return Utilities.formatDate(d, "UTC", "yyyy-MM-dd");
}

function buildTestEmailSpec_(testType, fixtureId, matchdayDate, testEmail) {
  var settings = getSettings_();
  var siteUrl = String(settings.SITE_URL || "https://teas.dave-hillier.co.uk").replace(/\/+$/, "");
  var coordEmail = String(settings.COORDINATOR_EMAIL || "").trim();
  var coordReply = isValidEmail_(coordEmail) ? coordEmail : undefined;
  var allFixtures = readAllFixtures_().map(function (e) { return e.fixture; });
  var contacts = readContacts_();

  var cleanFid = cleanStr_(fixtureId, 120);
  var cleanDate = cleanStr_(matchdayDate, 10);
  var fx = null;
  if (cleanFid) {
    for (var i = 0; i < allFixtures.length; i++) {
      if (allFixtures[i].fixtureId === cleanFid) { fx = allFixtures[i]; break; }
    }
  }
  if (!fx && cleanDate) {
    for (var j = 0; j < allFixtures.length; j++) {
      if (allFixtures[j].matchdayDate === cleanDate) { fx = allFixtures[j]; break; }
    }
  }
  if (!fx && allFixtures.length) {
    fx = allFixtures[0];
  }
  if (!fx) {
    var fallbackDate = cleanDate || nextSaturdayIso_();
    fx = {
      fixtureId: "sample-fixture",
      matchdayDate: fallbackDate,
      matchdayLabel: formatMatchdayLabel_(fallbackDate),
      time: "14:00",
      section: "men",
      homeTeam: "Men\u2019s 4s",
      awayTeam: "Visiting Club 2",
      isDerby: false,
      division: "Sample Division",
      venue: "skew_bridge",
      venueLabel: "Skew Bridge",
      teasMode: "yes",
      homePlayers: 12,
      includeUmpires: true,
      homeVeg: 0, homeVegan: 0, homeGf: 0, homeDf: 0, homeNotes: "",
      homeConfirmed: false,
      awayPlayers: 0,
      awayVeg: 0, awayVegan: 0, awayGf: 0, awayDf: 0, awayNotes: "",
      awayConfirmed: false,
      awayEmail: "",
      inviteSentAt: "",
      inviteCount: 0,
      autoRemind: true,
      reminderSentAt: "",
      umpSource: "shc",
      umpires: "TBC",
      keyHolder: "",
      homeToken: "0000000000000001",
      awayToken: "0000000000000002",
      locked: false,
      clubEmailSentAt: "",
      updatedAt: formatIsoNow_(),
      homeRequestSentAt: "",
      umpireTeas: 2,
      umpireNotes: ""
    };
  }

  var dayDate = cleanDate || fx.matchdayDate;
  var dayFixtures = allFixtures.filter(function (f) { return f.matchdayDate === dayDate; });
  dayFixtures.sort(function (a, b) { return a.time.localeCompare(b.time); });
  if (!dayFixtures.length) {
    dayFixtures = [fx];
  }

  var homeCap = getHomeCaptainContact_(fx.homeTeam);
  var homeCapEmail = (homeCap && homeCap.email) || "";
  var homeCapName = (homeCap && homeCap.contactName) || "Team Captain";
  var homeTeamUrl = (homeCap && homeCap.teamToken) ? (siteUrl + "/#team=" + homeCap.teamToken) : "";
  var fixtureLabel = fx.homeTeam + " v " + fx.awayTeam + " (" + fx.matchdayDate + ")";
  var built;

  if (testType === "home_mon") {
    built = buildHomeCaptainRequestEmail_(
      fx,
      testEmail || "captain@example.uk",
      homeCapName,
      siteUrl + "/#rsvp=" + fx.homeToken,
      coordReply,
      "monday",
      "home",
      homeTeamUrl
    );
    return {
      ok: true,
      fixtureLabel: fixtureLabel,
      subject: built.subject,
      plain: built.plain,
      opts: built.opts,
      wouldSendTo: homeCapEmail || ("(No captain email saved for " + fx.homeTeam + " yet)"),
      wouldCc: ""
    };
  }

  if (testType === "derby_mon") {
    var derbyAwayName = fx.section === "women"
      ? (fx.homeTeam === "Ladies 2s" ? "Ladies 3s" : "Ladies 2s")
      : (fx.homeTeam === "Men\u2019s 4s" ? "Men\u2019s 3s" : "Men\u2019s 4s");
    var derbyFx = fx.isDerby ? fx : cloneObj_(fx, { isDerby: true, awayTeam: derbyAwayName });
    var awayCap = getHomeCaptainContact_(derbyFx.awayTeam);
    var awayCapEmail = (awayCap && awayCap.email) || "";
    var awayTeamUrl = (awayCap && awayCap.teamToken) ? (siteUrl + "/#team=" + awayCap.teamToken) : "";
    built = buildHomeCaptainRequestEmail_(
      derbyFx,
      testEmail || "captain@example.uk",
      (awayCap && awayCap.contactName) || "Away Captain",
      siteUrl + "/#rsvp=" + derbyFx.awayToken,
      coordReply,
      "monday",
      "away",
      awayTeamUrl
    );
    return {
      ok: true,
      fixtureLabel: derbyFx.homeTeam + " v " + derbyFx.awayTeam + " (" + derbyFx.matchdayDate + ")",
      subject: built.subject,
      plain: built.plain,
      opts: built.opts,
      wouldSendTo: awayCapEmail || ("(No captain email saved for " + derbyFx.awayTeam + " yet)"),
      wouldCc: ""
    };
  }

  if (testType === "tue_nudge") {
    built = buildHomeCaptainRequestEmail_(
      fx,
      testEmail || "captain@example.uk",
      homeCapName,
      siteUrl + "/#rsvp=" + fx.homeToken,
      coordReply,
      "tuesday",
      "home",
      homeTeamUrl
    );
    return {
      ok: true,
      fixtureLabel: fixtureLabel,
      subject: built.subject,
      plain: built.plain,
      opts: built.opts,
      wouldSendTo: homeCapEmail || ("(No captain email saved for " + fx.homeTeam + " yet)"),
      wouldCc: ""
    };
  }

  if (testType === "wed_home_nudge") {
    built = buildHomeCaptainRequestEmail_(
      fx,
      testEmail || "captain@example.uk",
      homeCapName,
      siteUrl + "/#rsvp=" + fx.homeToken,
      coordReply,
      "wednesday",
      "home",
      homeTeamUrl
    );
    return {
      ok: true,
      fixtureLabel: fixtureLabel,
      subject: built.subject,
      plain: built.plain,
      opts: built.opts,
      wouldSendTo: homeCapEmail || ("(No captain email saved for " + fx.homeTeam + " yet)"),
      wouldCc: ""
    };
  }

  if (testType === "opp_invite" || testType === "opp_reminder") {
    var oppFx = fx.isDerby ? cloneObj_(fx, { isDerby: false, awayTeam: "Visiting Club 2" }) : fx;
    var exactOpp = oppFx.awayEmail || getExactOppositionEmail_(oppFx.awayTeam, contacts);
    var oppReply = homeCapEmail || coordReply;
    built = buildBrandedOppositionEmail_(
      oppFx,
      testEmail || "opposition@club.example.uk",
      siteUrl + "/#rsvp=" + oppFx.awayToken,
      "",
      oppReply,
      testType === "opp_reminder",
      homeCapEmail
    );
    return {
      ok: true,
      fixtureLabel: oppFx.homeTeam + " v " + oppFx.awayTeam + " (" + oppFx.matchdayDate + ")",
      subject: built.subject,
      plain: built.plain,
      opts: built.opts,
      wouldSendTo: exactOpp || "(Opposition email entered when sending)",
      wouldCc: homeCapEmail || "(None \u2014 no captain email assigned)"
    };
  }

  if (testType === "away_rsvp_notice") {
    var noticeFx = fx.awayConfirmed ? fx : cloneObj_(fx, {
      awayPlayers: 13,
      awayVeg: 1,
      awayVegan: 0,
      awayGf: 0,
      awayDf: 0,
      awayNotes: "1 nut allergy (sample)",
      awayConfirmed: true
    });
    built = buildAwayRsvpCaptainNotice_(noticeFx, testEmail || "captain@example.uk");
    return {
      ok: true,
      fixtureLabel: fixtureLabel,
      subject: built.subject,
      plain: built.plain,
      opts: built.opts,
      wouldSendTo: (homeCapEmail || ("(No captain email saved for " + fx.homeTeam + " yet)")) + (fx.awayConfirmed ? "" : " \u00b7 using sample away numbers"),
      wouldCc: ""
    };
  }

  if (testType === "wed_coord_summary") {
    var pending = [];
    dayFixtures.forEach(function (dfx) {
      if (dfx.locked) return;
      if (!dfx.homeConfirmed) pending.push(dfx.time + " " + dfx.homeTeam + " (home unconfirmed)");
      if (!dfx.awayConfirmed) {
        if (dfx.isDerby) {
          pending.push(dfx.time + " " + dfx.awayTeam + " (SHC derby away unconfirmed)");
        } else {
          pending.push(dfx.time + " " + dfx.awayTeam + (dfx.inviteSentAt ? " (away invited)" : (dfx.awayEmail ? " (away email saved, not invited yet)" : " (away not invited)")));
        }
      }
    });
    if (!pending.length) {
      pending.push(fx.time + " " + fx.homeTeam + " (sample — all fixtures currently confirmed)");
    }
    var sumSubject = "SHC Teas \u2014 Pending confirmations for " + formatShortDate_(dayDate);
    var sumPlain = "The following fixtures still need confirmation ahead of " + formatMatchdayLabel_(dayDate) + ":\n\n- " + pending.join("\n- ") + "\n\nOpen dashboard: " + siteUrl;
    return {
      ok: true,
      fixtureLabel: dayDate,
      subject: sumSubject,
      plain: sumPlain,
      opts: { name: "Salisbury Hockey Club \u2014 Matchday Teas" },
      wouldSendTo: coordEmail || "(COORDINATOR_EMAIL blank)",
      wouldCc: ""
    };
  }

  if (testType === "thu_tidworth") {
    var twFx = fx.venue === "tidworth" ? fx : cloneObj_(fx, {
      venue: "tidworth",
      venueLabel: "Tidworth Oval",
      teasMode: "picnic"
    });
    return {
      ok: true,
      fixtureLabel: twFx.homeTeam + " v " + twFx.awayTeam + " (" + twFx.matchdayDate + ")",
      subject: "Tidworth Oval Home Game Info \u2014 " + twFx.homeTeam + " (" + formatShortDate_(twFx.matchdayDate) + ")",
      plain: buildTidworthPlainText_(twFx),
      opts: {
        htmlBody: buildTidworthEmailHtml_(twFx),
        name: "Salisbury Hockey Club \u2014 Matchday Teas"
      },
      wouldSendTo: homeCapEmail || coordEmail || "(No captain or coordinator email set)",
      wouldCc: ""
    };
  }

  if (testType === "mon_uninvited_opp") {
    var missingOpp = dayFixtures.filter(function (dfx) {
      return !dfx.locked && !dfx.isDerby && dfx.teasMode !== "no" && !dfx.awayConfirmed && !dfx.inviteSentAt;
    });
    if (!missingOpp.length) {
      missingOpp = [fx.isDerby ? cloneObj_(fx, { isDerby: false, awayTeam: "Visiting Club 2", inviteSentAt: "", awayConfirmed: false }) : cloneObj_(fx, { inviteSentAt: "", awayConfirmed: false })];
    }
    var alertBuilt = buildUninvitedOppAlertEmail_(dayDate, missingOpp, contacts, siteUrl);
    return {
      ok: true,
      fixtureLabel: dayDate + " (" + missingOpp.length + " uninvited)",
      subject: alertBuilt.subject,
      plain: alertBuilt.plain,
      opts: alertBuilt.opts,
      wouldSendTo: coordEmail || "(COORDINATOR_EMAIL blank)",
      wouldCc: ""
    };
  }

  if (testType === "thu_club_teas") {
    var clubLabel = dayFixtures[0].matchdayLabel || formatMatchdayLabel_(dayDate);
    var useDef = settingBoolDefault_(settings, "AUTO_DEFAULT_UNCONFIRMED", true);
    var effClubFixtures = dayFixtures.map(function (dfx) { return applyDeadlineDefaults_(dfx, useDef); });
    var clubOpts = {
      htmlBody: buildClubTeasEmailHtml_(clubLabel, effClubFixtures),
      name: "Salisbury Hockey Club \u2014 Matchday Teas"
    };
    if (coordReply) clubOpts.replyTo = coordReply;
    var wouldBcc = (settingBoolDefault_(settings, "BCC_COORDINATOR_ON_CLUB_EMAIL", true) &&
      isValidEmail_(coordEmail) &&
      coordEmail.toLowerCase() !== String(settings.CLUB_TEAS_EMAIL || "").trim().toLowerCase())
      ? coordEmail : "";
    return {
      ok: true,
      fixtureLabel: dayDate + " (" + effClubFixtures.length + " fixtures)",
      subject: "SHC Matchday Teas \u2014 " + formatShortDate_(dayDate) + " (" + effClubFixtures.length + " home fixtures)",
      plain: buildClubTeasEmailText_(clubLabel, effClubFixtures),
      opts: clubOpts,
      wouldSendTo: settings.CLUB_TEAS_EMAIL || "(CLUB_TEAS_EMAIL not set yet)",
      wouldCc: "",
      wouldBcc: wouldBcc
    };
  }

  return { ok: false, error: "Unknown test email type." };
}

function handleTestEmail_(body, shouldSend) {
  var testType = cleanStr_(body.testType, 40);
  var testEmail = cleanStr_(body.testEmail, 120).toLowerCase();
  if (shouldSend && !isValidEmail_(testEmail)) {
    return { ok: false, error: "Enter a valid test email address first." };
  }

  var spec = buildTestEmailSpec_(testType, body.fixtureId, body.matchdayDate, shouldSend ? testEmail : "");
  if (!spec.ok) {
    return spec;
  }

  var senderSt = getSenderStatus_();
  var wouldFrom = senderSt.effectiveFrom
    ? ("Salisbury Hockey Club \u2014 Matchday Teas <" + senderSt.effectiveFrom + ">" + ((senderSt.configured && !senderSt.verified) ? " (alias not active yet)" : ""))
    : "Salisbury Hockey Club \u2014 Matchday Teas (script owner account)";

  if (shouldSend) {
    var sendOpts = cloneObj_(spec.opts);
    delete sendOpts.cc;
    delete sendOpts.bcc;
    sendShcEmail_(testEmail, "[TEST] " + spec.subject, spec.plain, sendOpts);
    logAudit_("admin", "sendTestEmail", testType + " -> " + testEmail + " (" + spec.fixtureLabel + ")");
  }

  return {
    ok: true,
    testType: testType,
    sent: Boolean(shouldSend),
    sentTo: shouldSend ? testEmail : "",
    subject: (shouldSend ? "[TEST] " : "") + spec.subject,
    wouldFrom: wouldFrom,
    wouldSendTo: spec.wouldSendTo || "",
    wouldCc: spec.wouldCc || "",
    wouldBcc: spec.wouldBcc || "",
    wouldReplyTo: (spec.opts && spec.opts.replyTo) || "",
    htmlBody: (spec.opts && spec.opts.htmlBody) || "",
    plainBody: spec.plain || "",
    remainingEmailQuota: getRemainingEmailQuota_(),
    message: shouldSend
      ? ("Test email sent to " + testEmail + " (safe mode \u2014 no CC/BCC, no sheet changes)")
      : "Preview loaded"
  };
}

