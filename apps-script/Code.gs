/**
 * SORT Inventory — Google Apps Script backend (JSON API)
 *
 * Install: open your Google Sheet → Extensions → Apps Script → paste this whole
 * file into Code.gs → Save → run `setup` once → Deploy as a Web app
 * (Execute as: Me, Who has access: Anyone). See README.md for full steps.
 *
 * All data lives in tabs of the bound spreadsheet. The `setup` function
 * creates every tab and header for you.
 */

const APP_VERSION = '1.9.0';
const TOKEN_DAYS = 30;          // how long a sign-in lasts
const HASH_ROUNDS = 250;        // password hashing rounds
const MAX_LOGIN_FAILS = 8;      // lockout after this many bad passwords (15 min)
const RESET_MINUTES = 30;       // how long an emailed password reset code works
const RESET_MAX_TRIES = 5;      // wrong codes allowed before the code is cancelled
const RESET_MAX_PER_HOUR = 3;   // reset emails a member can request per hour

const ROPE_STATUSES = ['In Service', 'Damaged - Review', 'Out of Service', 'Retired'];
const ITEM_STATUSES = ['Present', 'Missing', 'Damaged'];
const RIG_TYPE = 'Full Rig';

const SHEETS = {
  Settings: ['Key', 'Value', 'Description'],
  Admins: ['Email', 'Name', 'Role', 'Agency', 'Added'],   // Role: Lead or Admin · Agency: agency name (Leads get alert emails)
  Users: ['Email', 'FirstName', 'LastName', 'Name', 'PasswordHash', 'Salt', 'Created', 'Active', 'LastLogin'],
  Sessions: ['Token', 'Email', 'Created', 'Expires'],
  Agencies: ['AgencyID', 'Name', 'Active', 'Created'],
  Vehicles: ['VehicleID', 'AgencyID', 'Name', 'Unit', 'Notes', 'Active', 'Created'],
  Compartments: ['CompartmentID', 'VehicleID', 'Name', 'SortOrder', 'Notes', 'Active', 'Created'],
  Bags: ['BagID', 'VehicleID', 'Name', 'Compartment', 'Notes', 'Active', 'Created', 'CompartmentID'],
  LargeEquipment: ['EquipmentID', 'VehicleID', 'CompartmentID', 'Compartment', 'Name', 'Qty', 'Notes', 'Active', 'Created'],
  Items: ['ItemID', 'BagID', 'Name', 'Qty', 'Notes', 'Active', 'Created'],
  Ropes: ['RopeID', 'BagID', 'Label', 'Type', 'Length', 'Color', 'Manufacturer', 'MfgDate',
          'InServiceDate', 'Status', 'RetiredDate', 'RetiredReason', 'ReplacedBy', 'Created'],
  RopeLog: ['LogID', 'RopeID', 'RopeLabel', 'BagName', 'VehicleName', 'Used', 'DateUsed', 'UseType',
            'Damage', 'DamageNotes', 'InspectedAt', 'InspectedBy', 'InventoryID'],
  Inventories: ['InventoryID', 'PerformedAt', 'PerformedBy', 'UserName', 'AgencyID', 'AgencyName',
                'VehicleID', 'VehicleName', 'BagID', 'BagName', 'ItemsTotal', 'ItemsPresent',
                'ItemsMissing', 'ItemsDamaged', 'RopesInspected', 'RopesDamaged', 'Notes', 'SyncedAt', 'AlertSentTo', 'Type'],
  TrainingTypes: ['Type', 'Group', 'Color', 'Short', 'Active', 'Specialty'],
  TrainingLeads: ['Email', 'Name', 'Specialty', 'Added', 'AddedBy'],
  TrainingMessages: ['SentAt', 'EventID', 'Training', 'TrainingDate', 'FromEmail', 'FromName', 'Recipients', 'Subject', 'Message'],
  TrainingRules: ['Group', 'Required', 'Distinct', 'Notes'],
  TrainingEvents: ['EventID', 'Type', 'Date', 'StartTime', 'EndTime', 'Location', 'Capacity', 'Notes', 'Active', 'Created'],
  TrainingSignups: ['SignupID', 'EventID', 'Email', 'Name', 'Type', 'EventDate', 'Status', 'SignedUpAt', 'ChangedAt', 'ChangedBy'],
  InventoryItems: ['InventoryID', 'PerformedAt', 'PerformedBy', 'VehicleName', 'BagName',
                   'ItemID', 'ItemName', 'ExpectedQty', 'Status', 'Notes', 'Kind', 'Compartment']
};

const SETTING_DEFAULTS = {
  APP_NAME: ['SORT Inventory', 'Name shown in the app header'],
  SIGNUP_CODE: ['', 'Security code required to create a new account'],
  ROPE_TYPES: ['Static Kernmantle, Low-Stretch, Dynamic, Accessory Cord, Webbing, Escape / Bailout',
               'Comma-separated rope types offered when adding a rope'],
  ROPE_USE_TYPES: ['Training, Rescue / Operational, Rigging Practice, Other',
                   'Comma-separated "type of use" choices on rope inspections'],
  ALERT_EMAILS: ['ON', 'ON = email the inspector and the agency Lead(s) when an inventory is off (missing/damaged items or rope damage). OFF = no emails.']
};

// Entities an admin can create / edit. Field names match sheet headers.
const ENTITY = {
  agency:  { sheet: 'Agencies', id: 'AgencyID', prefix: 'A', label: 'Agency',
             fields: ['Name'], required: ['Name'] },
  vehicle: { sheet: 'Vehicles', id: 'VehicleID', prefix: 'V', label: 'Vehicle',
             fields: ['AgencyID', 'Name', 'Unit', 'Notes'], required: ['AgencyID', 'Name'] },
  bag:     { sheet: 'Bags', id: 'BagID', prefix: 'B', label: 'Bag',
             fields: ['VehicleID', 'Name', 'CompartmentID', 'Notes'], required: ['VehicleID', 'Name'] },
  compartment: { sheet: 'Compartments', id: 'CompartmentID', prefix: 'C', label: 'Compartment',
             fields: ['VehicleID', 'Name', 'SortOrder', 'Notes'], required: ['VehicleID', 'Name'] },
  training: { sheet: 'TrainingEvents', id: 'EventID', prefix: 'T', label: 'Training',
             fields: ['Type', 'Date', 'StartTime', 'EndTime', 'Location', 'Capacity', 'Notes'], required: ['Type', 'Date'] },
  large:   { sheet: 'LargeEquipment', id: 'EquipmentID', prefix: 'E', label: 'Large equipment',
             fields: ['VehicleID', 'CompartmentID', 'Name', 'Qty', 'Notes'], required: ['VehicleID', 'Name'] },
  item:    { sheet: 'Items', id: 'ItemID', prefix: 'I', label: 'Equipment item',
             fields: ['BagID', 'Name', 'Qty', 'Notes'], required: ['BagID', 'Name'] },
  rope:    { sheet: 'Ropes', id: 'RopeID', prefix: 'R', label: 'Rope',
             fields: ['BagID', 'Label', 'Type', 'Length', 'Color', 'Manufacturer', 'MfgDate',
                      'InServiceDate', 'Status'], required: ['BagID', 'Label'] }
};

/* ============================ Spreadsheet menu / setup ============================ */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Inventory App')
    .addItem('Run setup (create tabs)', 'setup')
    .addItem('Show signup security code', 'showSignupCode')
    .addToUi();
}

/** Run once. Safe to run again — it only adds what is missing. */
function setup() {
  const ss = SpreadsheetApp.getActive();
  Object.keys(SHEETS).forEach(function (name) {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    const headers = SHEETS[name];
    const lastCol = sh.getLastColumn();
    const existing = lastCol ? sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String) : [];
    if (existing.filter(String).length === 0) {
      sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    } else {
      headers.forEach(function (h) {
        if (existing.indexOf(h) < 0) sh.getRange(1, sh.getLastColumn() + 1).setValue(h);
      });
    }
    sh.getRange(1, 1, 1, sh.getLastColumn()).setFontWeight('bold').setBackground('#f3f3f3');
    sh.setFrozenRows(1);
  });
  // Keep settings / IDs as plain text so codes like 00123 survive.
  ss.getSheetByName('Settings').getRange('B:B').setNumberFormat('@');
  ss.getSheetByName('Sessions').getRange('A:A').setNumberFormat('@');
  ss.getSheetByName('Sessions').hideSheet();

  Object.keys(SETTING_DEFAULTS).forEach(function (k) {
    if (getSetting_(k) === null) {
      let v = SETTING_DEFAULTS[k][0];
      if (k === 'SIGNUP_CODE') v = randomCode_();
      setSetting_(k, v, SETTING_DEFAULTS[k][1]);
    }
  });

  const me = normEmail_(Session.getEffectiveUser().getEmail());
  if (me && !isAdminEmail_(me)) appendObj_('Admins', { Email: me, Name: 'Owner', Role: 'Admin', Added: new Date() });
  setupAdminValidation_();
  const migrated = migrateCompartments_();
  seedTraining_();

  const s1 = ss.getSheetByName('Sheet1');
  if (s1 && s1.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(s1);

  const msg = 'Setup complete.\n\nSignup security code: ' + getSetting_('SIGNUP_CODE') +
    '\n\nAdmin emails live in the "Admins" tab' + (me ? ' (you were added: ' + me + ')' : '') + '.' +
    (migrated ? '\n\n' + migrated + ' compartment(s) created from existing bag "Compartment" text.' : '');
  Logger.log(msg);
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { /* run from editor — see Logs */ }
}

/** One-time: turns the old free-text bag "Compartment" into real compartments on each vehicle. */
function migrateCompartments_() {
  let created = 0;
  const comps = rows_('Compartments').filter(activeRow_);
  rows_('Bags').filter(activeRow_).forEach(function (b) {
    const text = str_(b.Compartment).trim();
    if (!text || str_(b.CompartmentID)) return;
    const vid = str_(b.VehicleID);
    let c = comps.filter(function (x) { return str_(x.VehicleID) === vid && str_(x.Name).trim().toLowerCase() === text.toLowerCase(); })[0];
    if (!c) {
      c = { CompartmentID: newId_('C'), VehicleID: vid, Name: text, SortOrder: '', Notes: '', Active: true, Created: new Date() };
      appendObj_('Compartments', c);
      comps.push(c);
      created++;
    }
    updateObj_('Bags', b._row, { CompartmentID: c.CompartmentID });
  });
  return created;
}

/** Dropdowns on the Admins tab: Role = Lead/Admin, Agency = names from the Agencies tab. */
function setupAdminValidation_() {
  const sh = sheet_('Admins');
  const h = headers_(sh);
  const roleCol = h.indexOf('Role') + 1, agCol = h.indexOf('Agency') + 1;
  if (roleCol) sh.getRange(2, roleCol, 999, 1).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(['Lead', 'Admin'], true).setAllowInvalid(false)
    .setHelpText('Lead = gets alert emails for their agency. Admin = admin access only.').build());
  if (agCol) sh.getRange(2, agCol, 999, 1).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInRange(sheet_('Agencies').getRange('B2:B'), true).setAllowInvalid(true)
    .setHelpText('Pick the agency this Lead is responsible for. One agency per row — add another row to lead a second agency.').build());
}

/** Run from the editor (or Admin → Settings in the app) to authorize and test email. */
function sendTestEmail() {
  const me = Session.getEffectiveUser().getEmail();
  MailApp.sendEmail({ to: me, subject: '[' + (getSetting_('APP_NAME') || 'SORT Inventory') + '] Test alert email',
                      htmlBody: '<p>Alert emails are working. Leads listed in the Admins tab will receive inventory discrepancy alerts.</p>' });
  return me;
}

function showSignupCode() {
  SpreadsheetApp.getUi().alert('Current signup security code: ' + getSetting_('SIGNUP_CODE') +
    '\n\nChange it in the Settings tab or in the app under Admin → Settings.');
}

/* ================================== HTTP entry ================================== */

function doGet() {
  return json_({ ok: true, service: 'SORT Inventory API', version: APP_VERSION, time: new Date() });
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'Bad request.' });
  }
  try {
    const res = route_(req) || {};
    return json_(Object.assign({ ok: true }, res));
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err), auth: !!(err && err.auth) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function route_(req) {
  const a = String(req.action || '');
  const pub = {
    ping: function () { return { time: new Date(), version: APP_VERSION, appName: getSetting_('APP_NAME') }; },
    login: login_,
    signup: signup_,
    requestReset: requestReset_,
    resetPassword: resetPassword_
  };
  if (pub[a]) return pub[a](req);

  const user = authUser_(String(req.token || ''));
  const usr = {
    me: function () { return { user: publicUser_(user) }; },
    logout: logout_,
    getData: function () { return { data: getData_(user) }; },
    submitInventory: submitInventory_,
    trainingSignup: trainingSignup_,
    trainingDrop: trainingDrop_,
    trainingEmail: trainingEmail_,
    changePassword: changePassword_
  };
  if (usr[a]) return usr[a](req, user);

  if (!user.isAdmin) throw new Error('Admin access required.');
  const adm = {
    saveEntity: saveEntity_,
    removeEntity: removeEntity_,
    bulkAddItems: bulkAddItems_,
    bulkAdd: bulkAdd_,
    bulkAddTraining: bulkAddTraining_,
    trainingAdminAdd: trainingAdminAdd_,
    trainingAdminDrop: trainingAdminDrop_,
    trainingSetLead: trainingSetLead_,
    trainingRemoveLead: trainingRemoveLead_,
    replaceRope: replaceRope_,
    history: history_,
    report: report_,
    listUsers: listUsers_,
    setUserActive: setUserActive_,
    setUserPassword: setUserPassword_,
    sendResetEmail: function (req, user) {
      const u = findUser_(req.email);
      if (!u) throw new Error('User not found.');
      if (!isActive_(u.Active)) throw new Error('This account is disabled. Re-enable it first.');
      sendResetCode_(u, user);
      return { sentTo: normEmail_(u.Email) };
    },
    sendTestEmail: function (req, user) {
      MailApp.sendEmail({ to: user.email, subject: '[' + (getSetting_('APP_NAME') || 'SORT Inventory') + '] Test alert email',
        htmlBody: '<p>Alert emails are working. This is what Leads receive when an inventory is off.</p>' });
      return { sentTo: user.email, remaining: MailApp.getRemainingDailyQuota() };
    },
    getSettings: getSettings_,
    saveSettings: saveSettings_
  };
  if (adm[a]) return adm[a](req, user);
  throw new Error('Unknown action: ' + a);
}

/* ===================================== Auth ===================================== */

function authErr_(msg) { const e = new Error(msg); e.auth = true; return e; }

function authUser_(token) {
  if (!token) throw authErr_('Please sign in.');
  const cache = CacheService.getScriptCache();
  let email = cache.get('tok_' + token);
  if (!email) {
    const s = rows_('Sessions').filter(function (r) { return str_(r.Token) === token; })[0];
    if (!s || new Date(s.Expires) < new Date()) throw authErr_('Your sign-in expired. Please sign in again.');
    email = normEmail_(s.Email);
    cache.put('tok_' + token, email, 600);
  }
  const u = findUser_(email);
  if (!u || !isActive_(u.Active)) throw authErr_('This account is disabled. Contact an admin.');
  return { email: email, name: str_(u.Name), isAdmin: isAdminEmail_(email), token: token };
}

function publicUser_(u) { return { email: u.email, name: u.name, isAdmin: u.isAdmin }; }

function login_(req) {
  const email = normEmail_(req.email);
  const pw = String(req.password || '');
  if (!email || !pw) throw new Error('Enter your email and password.');
  const cache = CacheService.getScriptCache();
  const fk = 'fail_' + email;
  const fails = Number(cache.get(fk) || 0);
  if (fails >= MAX_LOGIN_FAILS) throw new Error('Too many failed attempts. Try again in 15 minutes.');
  const u = findUser_(email);
  if (!u || hash_(pw, str_(u.Salt)) !== str_(u.PasswordHash)) {
    cache.put(fk, String(fails + 1), 900);
    throw new Error('Incorrect email or password.');
  }
  if (!isActive_(u.Active)) throw new Error('This account is disabled. Contact an admin.');
  cache.remove(fk);
  return withLock_(function () {
    pruneSessions_();
    const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    appendObj_('Sessions', { Token: token, Email: email, Created: new Date(),
                             Expires: new Date(Date.now() + TOKEN_DAYS * 864e5) });
    updateObj_('Users', u._row, { LastLogin: new Date() });
    return { token: token, user: { email: email, name: str_(u.Name), isAdmin: isAdminEmail_(email) } };
  });
}

function signup_(req) {
  const email = normEmail_(req.email);
  const first = cleanText_(req.firstName, 40);
  const last = cleanText_(req.lastName, 40);
  const name = (first + ' ' + last).trim();
  const pw = String(req.password || '');
  const code = String(req.code || '').trim();
  const realCode = String(getSetting_('SIGNUP_CODE') || '').trim();
  if (!realCode) throw new Error('New accounts are not open yet. Ask an admin.');
  if (code.toUpperCase() !== realCode.toUpperCase()) throw new Error('That security code is not valid.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
  if (!first || !last) throw new Error('Enter your first and last name.');
  if (pw.length < 8) throw new Error('Password must be at least 8 characters.');
  withLock_(function () {
    if (findUser_(email)) throw new Error('An account with that email already exists. Sign in instead.');
    const salt = Utilities.getUuid();
    appendObj_('Users', { Email: email, FirstName: first, LastName: last, Name: name, PasswordHash: hash_(pw, salt), Salt: salt,
                          Created: new Date(), Active: true, LastLogin: '' });
  });
  return login_({ email: email, password: pw });
}

function logout_(req, user) {
  withLock_(function () {
    const s = rows_('Sessions').filter(function (r) { return str_(r.Token) === user.token; })[0];
    if (s) deleteRow_('Sessions', s._row);
  });
  CacheService.getScriptCache().remove('tok_' + user.token);
  return {};
}

function changePassword_(req, user) {
  const u = findUser_(user.email);
  if (hash_(String(req.oldPassword || ''), str_(u.Salt)) !== str_(u.PasswordHash))
    throw new Error('Current password is incorrect.');
  setPassword_(user.email, String(req.newPassword || ''));
  return {};
}

function setPassword_(email, pw) {
  if (pw.length < 8) throw new Error('Password must be at least 8 characters.');
  withLock_(function () {
    const u = findUser_(email);
    if (!u) throw new Error('User not found.');
    const salt = Utilities.getUuid();
    updateObj_('Users', u._row, { PasswordHash: hash_(pw, salt), Salt: salt });
  });
}

/* ------------------------------ Password reset ------------------------------ */

/** Member asks for a reset code. Same answer whether or not the email has an account. */
function requestReset_(req) {
  const email = normEmail_(req.email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
  const cache = CacheService.getScriptCache();
  const rk = 'resetreq_' + email, n = Number(cache.get(rk) || 0);
  if (n >= RESET_MAX_PER_HOUR) throw new Error('Too many reset emails requested. Try again in an hour, or ask an admin.');
  cache.put(rk, String(n + 1), 3600);
  const u = findUser_(email);
  if (u && isActive_(u.Active)) sendResetCode_(u, null);
  return { sent: true, minutes: RESET_MINUTES };
}

function sendResetCode_(u, admin) {
  const email = normEmail_(u.Email);
  const code = ('000000' + (parseInt(Utilities.getUuid().replace(/-/g, '').slice(0, 12), 16) % 1000000)).slice(-6);
  CacheService.getScriptCache().put('reset_' + email, JSON.stringify({ h: hash_(code, 'reset|' + email), tries: 0 }), RESET_MINUTES * 60);
  const app = getSetting_('APP_NAME') || 'SORT';
  const first = str_(u.FirstName) || str_(u.Name).split(' ')[0] || '';
  const why = admin ? (admin.name || admin.email) + ' (admin) started a password reset for your account.' : 'Someone (hopefully you) asked to reset the password for this account.';
  const html = '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#17191d;max-width:520px">' +
    '<div style="background:#b3121f;color:#fff;padding:12px 16px;border-radius:8px 8px 0 0;font-weight:bold;font-size:17px">' + h_(app) + ' password reset</div>' +
    '<div style="border:1px solid #e5e5e5;border-top:0;padding:16px;border-radius:0 0 8px 8px">' +
    '<p style="margin:0 0 12px">Hi ' + h_(first) + ',</p><p style="margin:0 0 12px">' + h_(why) + ' Your reset code is:</p>' +
    '<div style="font:bold 34px/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:8px;background:#f3f3f3;border-radius:8px;padding:14px;text-align:center;margin:0 0 12px">' + code + '</div>' +
    '<p style="margin:0 0 6px">In the app, tap <b>Forgot password?</b> on the sign-in screen, then <b>I have a code</b>, and enter this code with your new password.</p>' +
    '<p style="margin:0 0 6px;color:#555">Your sign-in email is <b>' + h_(email) + '</b>. The code works for ' + RESET_MINUTES + ' minutes.</p>' +
    '<p style="margin:14px 0 0;color:#888;font-size:13px">Didn\'t ask for this? Ignore this email — your password hasn\'t changed.</p></div></div>';
  MailApp.sendEmail({ to: email, subject: app + ' password reset code: ' + code, name: app, htmlBody: html,
    body: 'Hi ' + first + ',\n\n' + why + '\n\nYour reset code: ' + code + '\n\nIn the app tap "Forgot password?" on the sign-in screen, then "I have a code". ' +
          'Your sign-in email is ' + email + '. The code works for ' + RESET_MINUTES + ' minutes.\n\nDidn\'t ask for this? Ignore this email — your password hasn\'t changed.' });
}

/** Member enters the emailed code + new password. Signs out every other device, then signs in here. */
function resetPassword_(req) {
  const email = normEmail_(req.email), code = String(req.code || '').replace(/\D/g, ''), pw = String(req.password || '');
  if (pw.length < 8) throw new Error('Password must be at least 8 characters.');
  const cache = CacheService.getScriptCache(), key = 'reset_' + email;
  const raw = cache.get(key);
  if (!raw) throw new Error('That code has expired or was never sent. Request a new one.');
  const st = JSON.parse(raw);
  if (hash_(code, 'reset|' + email) !== st.h) {
    st.tries = (st.tries || 0) + 1;
    if (st.tries >= RESET_MAX_TRIES) { cache.remove(key); throw new Error('Too many wrong codes. Request a new one.'); }
    cache.put(key, JSON.stringify(st), RESET_MINUTES * 60);
    throw new Error('That code isn\'t right. ' + (RESET_MAX_TRIES - st.tries) + ' tries left.');
  }
  const u = findUser_(email);
  if (!u || !isActive_(u.Active)) { cache.remove(key); throw new Error('This account is disabled. Contact an admin.'); }
  cache.remove(key);
  setPassword_(email, pw);
  withLock_(function () {   // sign out everywhere: an old session shouldn't outlive a reset
    rows_('Sessions').filter(function (r) { return normEmail_(r.Email) === email; }).reverse().forEach(function (r) {
      cache.remove('tok_' + str_(r.Token));
      deleteRow_('Sessions', r._row);
    });
  });
  cache.remove('fail_' + email);
  return login_({ email: email, password: pw });
}

function hash_(pw, salt) {
  let data = salt + '|' + pw;
  let bytes = null;
  for (let i = 0; i < HASH_ROUNDS; i++) {
    bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, data, Utilities.Charset.UTF_8);
    data = Utilities.base64Encode(bytes) + salt;
  }
  return Utilities.base64Encode(bytes);
}

function pruneSessions_() {
  const now = new Date();
  const expired = rows_('Sessions').filter(function (r) { return new Date(r.Expires) < now; });
  expired.reverse().forEach(function (r) { deleteRow_('Sessions', r._row); });
}

function findUser_(email) {
  email = normEmail_(email);
  return rows_('Users').filter(function (r) { return normEmail_(r.Email) === email; })[0] || null;
}

function isAdminEmail_(email) {
  email = normEmail_(email);
  return !!email && rows_('Admins').some(function (r) { return normEmail_(r.Email) === email; });
}

/* ================================== Read model ================================== */

function getData_(user) {
  const tz = Session.getScriptTimeZone();
  const agencies = rows_('Agencies').filter(activeRow_).map(function (r) {
    return { id: str_(r.AgencyID), name: str_(r.Name) };
  });
  const vehicles = rows_('Vehicles').filter(activeRow_).map(function (r) {
    return { id: str_(r.VehicleID), agencyId: str_(r.AgencyID), name: str_(r.Name),
             unit: str_(r.Unit), notes: str_(r.Notes) };
  });
  const compRows = rows_('Compartments').filter(activeRow_);
  const compById = index_(compRows, 'CompartmentID');
  const compartments = compRows.map(function (r) {
    return { id: str_(r.CompartmentID), vehicleId: str_(r.VehicleID), name: str_(r.Name),
             sort: sortNum_(r.SortOrder), notes: str_(r.Notes) };
  }).sort(function (a, b) { return a.sort - b.sort || a.name.localeCompare(b.name, undefined, { numeric: true }); });
  const compName = function (r) {
    const c = compById[str_(r.CompartmentID)];
    return c ? str_(c.Name) : (str_(r.CompartmentID) ? '' : str_(r.Compartment));
  };
  const bags = rows_('Bags').filter(activeRow_).map(function (r) {
    return { id: str_(r.BagID), vehicleId: str_(r.VehicleID), name: str_(r.Name),
             compartmentId: compById[str_(r.CompartmentID)] ? str_(r.CompartmentID) : '',
             compartment: compName(r), notes: str_(r.Notes) };
  });
  const large = rows_('LargeEquipment').filter(activeRow_).map(function (r) {
    return { id: str_(r.EquipmentID), vehicleId: str_(r.VehicleID),
             compartmentId: compById[str_(r.CompartmentID)] ? str_(r.CompartmentID) : '',
             compartment: compName(r), name: str_(r.Name), qty: qty_(r.Qty), notes: str_(r.Notes) };
  });
  const items = rows_('Items').filter(activeRow_).map(function (r) {
    return { id: str_(r.ItemID), bagId: str_(r.BagID), name: str_(r.Name),
             qty: qty_(r.Qty), notes: str_(r.Notes) };
  });

  // Rope usage summary from the log
  const ropeStats = {};
  rows_('RopeLog').forEach(function (r) {
    const id = str_(r.RopeID);
    const st = ropeStats[id] || (ropeStats[id] = { uses: 0, lastUsed: '', lastInspected: '', lastInspectedBy: '', lastDamage: '',
                                                   dmgAt: '', dmgNotes: '', dmgBy: '' });
    if (r.DateUsed) {
      st.uses++;
      const du = dateOnly_(r.DateUsed, tz);
      if (du > st.lastUsed) st.lastUsed = du;
    }
    const at = iso_(r.InspectedAt);
    if (at && at > st.lastInspected) {
      st.lastInspected = at; st.lastInspectedBy = str_(r.InspectedBy); st.lastDamage = str_(r.Damage);
    }
    if (str_(r.Damage) === 'Yes' && at && at > st.dmgAt) {
      st.dmgAt = at; st.dmgNotes = str_(r.DamageNotes); st.dmgBy = str_(r.InspectedBy);
    }
  });

  const ropes = rows_('Ropes').filter(function (r) { return str_(r.RopeID) && str_(r.Status) !== 'Retired'; })
    .map(function (r) {
      const id = str_(r.RopeID);
      const st = ropeStats[id] || {};
      return { id: id, bagId: str_(r.BagID), label: str_(r.Label), type: str_(r.Type),
               length: str_(r.Length), color: str_(r.Color), manufacturer: str_(r.Manufacturer),
               mfgDate: dateOnly_(r.MfgDate, tz), inServiceDate: dateOnly_(r.InServiceDate, tz),
               status: str_(r.Status) || 'In Service', uses: st.uses || 0, lastUsed: st.lastUsed || '',
               lastInspected: st.lastInspected || '', lastInspectedBy: st.lastInspectedBy || '',
               lastInspectionDamage: st.lastDamage === 'Yes',
               lastDamage: st.dmgAt ? { at: st.dmgAt, notes: st.dmgNotes, by: st.dmgBy } : null };
    });

  // Most recent inventory per bag, and most recent full rig check per vehicle
  const lastChecks = {}, lastRigChecks = {};
  rows_('Inventories').forEach(function (r) {
    const bagId = str_(r.BagID);
    const at = iso_(r.PerformedAt);
    if (str_(r.Type) === RIG_TYPE) {
      const vid = str_(r.VehicleID);
      if (vid && at && (!lastRigChecks[vid] || at > lastRigChecks[vid].at))
        lastRigChecks[vid] = { id: str_(r.InventoryID), at: at, by: str_(r.UserName) || str_(r.PerformedBy),
                               missing: Number(r.ItemsMissing) || 0, damaged: Number(r.ItemsDamaged) || 0, problems: [] };
      return;
    }
    if (!bagId || !at) return;
    if (!lastChecks[bagId] || at > lastChecks[bagId].at) {
      lastChecks[bagId] = { id: str_(r.InventoryID), at: at, by: str_(r.UserName) || str_(r.PerformedBy),
                            missing: Number(r.ItemsMissing) || 0, damaged: Number(r.ItemsDamaged) || 0, problems: [] };
    }
  });
  // What the latest check of each bag / rig found missing or damaged (shown when the next check is opened)
  const latestById = {};
  Object.keys(lastChecks).forEach(function (k) { latestById[lastChecks[k].id] = lastChecks[k]; });
  Object.keys(lastRigChecks).forEach(function (k) { latestById[lastRigChecks[k].id] = lastRigChecks[k]; });
  rows_('InventoryItems').forEach(function (r) {
    const lc = latestById[str_(r.InventoryID)];
    if (lc && str_(r.Status) !== 'Present')
      lc.problems.push({ itemId: str_(r.ItemID), name: str_(r.ItemName), status: str_(r.Status), notes: str_(r.Notes) });
  });

  return {
    agencies: agencies, vehicles: vehicles, compartments: compartments, bags: bags, items: items,
    large: large, ropes: ropes, lastChecks: lastChecks, lastRigChecks: lastRigChecks,
    settings: {
      appName: str_(getSetting_('APP_NAME')) || 'SORT Inventory',
      ropeTypes: list_(getSetting_('ROPE_TYPES')),
      useTypes: list_(getSetting_('ROPE_USE_TYPES')),
      ropeStatuses: ROPE_STATUSES
    },
    user: publicUser_(user),
    training: getTraining_(),
    leads: user.isAdmin ? agencies.reduce(function (m, ag) { m[ag.id] = leadsFor_(ag.id, ag.name); return m; }, {}) : {},
    serverTime: new Date().toISOString()
  };
}

/* ============================== Inventory submission ============================== */

function submitInventory_(req, user) {
  const list = Array.isArray(req.inventories) ? req.inventories : [];
  if (list.length > 100) throw new Error('Too many inventories in one sync.');
  const synced = [];
  const alerts = [];
  withLock_(function () {
    const existing = {};
    rows_('Inventories').forEach(function (r) { existing[str_(r.InventoryID)] = true; });
    const agencies = index_(rows_('Agencies'), 'AgencyID');
    const vehicles = index_(rows_('Vehicles'), 'VehicleID');
    const bags = index_(rows_('Bags'), 'BagID');
    const ropes = index_(rows_('Ropes'), 'RopeID');
    const invRows = [], itemRows = [], logRows = [], flagRopes = {};
    const now = new Date();

    list.forEach(function (inv) {
      const id = cleanText_(inv.id, 60);
      if (!id) return;
      if (existing[id]) { synced.push(id); return; }   // already received (retry)
      let at = new Date(inv.performedAt);
      if (isNaN(at.getTime()) || at > new Date(now.getTime() + 864e5)) at = now;
      const bag = bags[str_(inv.bagId)] || {};
      const veh = vehicles[str_(inv.vehicleId || bag.VehicleID)] || {};
      const ag = agencies[str_(inv.agencyId || veh.AgencyID)] || {};
      const isRig = inv.type === 'rig';
      const vehName = str_(veh.Name) || cleanText_(inv.vehicleName, 120);
      const bagName = isRig ? 'Full rig check' : (str_(bag.Name) || cleanText_(inv.bagName, 120));

      let present = 0, missing = 0, damaged = 0, ropesDamaged = 0;
      const probItems = [], probRopes = [];
      const items = Array.isArray(inv.items) ? inv.items : [];
      items.forEach(function (it) {
        let status = ITEM_STATUSES.indexOf(it.status) >= 0 ? it.status : 'Missing';
        if (status === 'Present') present++; else if (status === 'Damaged') damaged++; else missing++;
        const kind = isRig ? (it.kind === 'Bag' ? 'Bag' : 'Large equipment') : 'Item';
        const comp = isRig ? cleanText_(it.compartment, 120) : '';
        if (status !== 'Present') probItems.push({ name: str_(it.name), qty: qty_(it.qty), status: status, notes: str_(it.notes),
                                                   kind: isRig ? kind : '', compartment: comp });
        itemRows.push({ InventoryID: id, PerformedAt: at, PerformedBy: user.email, VehicleName: vehName,
                        BagName: bagName, ItemID: cleanText_(it.itemId, 60), ItemName: cleanText_(it.name, 200),
                        ExpectedQty: qty_(it.qty), Status: status, Notes: cleanText_(it.notes, 500), Kind: kind, Compartment: comp });
      });

      const ropeList = Array.isArray(inv.ropes) ? inv.ropes : [];
      ropeList.forEach(function (rp) {
        const rope = ropes[str_(rp.ropeId)] || {};
        const used = rp.used === 'Yes';
        const dmg = rp.damage === 'Yes' ? 'Yes' : 'No';
        if (dmg === 'Yes') {
          ropesDamaged++; if (rope._row) flagRopes[rope._row] = true;
          probRopes.push({ label: str_(rope.Label) || str_(rp.label), notes: str_(rp.damageNotes) });
        }
        logRows.push({ LogID: newId_('L'), RopeID: cleanText_(rp.ropeId, 60),
                       RopeLabel: str_(rope.Label) || cleanText_(rp.label, 120),
                       BagName: bagName, VehicleName: vehName, Used: used ? 'Yes' : 'No',
                       DateUsed: used && rp.dateUsed ? cleanText_(rp.dateUsed, 20) : '',
                       UseType: used ? cleanText_(rp.useType, 80) : '',
                       Damage: dmg, DamageNotes: cleanText_(rp.damageNotes, 500),
                       InspectedAt: at, InspectedBy: user.name || user.email, InventoryID: id });
      });

      invRows.push({ InventoryID: id, PerformedAt: at, PerformedBy: user.email, UserName: user.name,
                     AgencyID: str_(ag.AgencyID), AgencyName: str_(ag.Name), VehicleID: str_(veh.VehicleID),
                     VehicleName: vehName, BagID: isRig ? '' : (str_(bag.BagID) || cleanText_(inv.bagId, 60)), BagName: bagName,
                     Type: isRig ? RIG_TYPE : 'Bag',
                     ItemsTotal: items.length, ItemsPresent: present, ItemsMissing: missing, ItemsDamaged: damaged,
                     RopesInspected: ropeList.length, RopesDamaged: ropesDamaged,
                     Notes: cleanText_(inv.notes, 1000), SyncedAt: now });
      existing[id] = true;
      synced.push(id);
      if (probItems.length || probRopes.length) {
        alerts.push({ id: id, at: at, by: user, agencyId: str_(ag.AgencyID), agency: str_(ag.Name), vehicle: vehName,
                      unit: str_(veh.Unit), bag: bagName, isRig: isRig, total: items.length, present: present, missing: missing,
                      damaged: damaged, items: probItems, ropes: probRopes, notes: str_(inv.notes) });
      }
    });

    appendRows_('Inventories', invRows);
    appendRows_('InventoryItems', itemRows);
    appendRows_('RopeLog', logRows);
    Object.keys(flagRopes).forEach(function (row) {
      updateObj_('Ropes', Number(row), { Status: 'Damaged - Review' });
    });
  });
  sendAlerts_(alerts);
  return { synced: synced, alerts: alerts.length, data: getData_(user) };
}

/* ================================ Alert emails ================================ */

/** Lead emails for an agency (Admins tab rows with Role = Lead and a matching Agency name or ID). */
function leadsFor_(agencyId, agencyName) {
  const id = String(agencyId || '').trim().toLowerCase(), name = String(agencyName || '').trim().toLowerCase();
  const out = [];
  rows_('Admins').forEach(function (r) {
    const email = normEmail_(r.Email);
    if (!email || str_(r.Role).trim().toLowerCase() !== 'lead') return;
    const ag = str_(r.Agency).trim().toLowerCase();
    if (ag && (ag === name || ag === id) && out.indexOf(email) < 0) out.push(email);
  });
  return out;
}

/** Emails the inspector + agency Lead(s) for every inventory that came back off. Never blocks the sync. */
function sendAlerts_(alerts) {
  if (!alerts.length) return;
  if (str_(getSetting_('ALERT_EMAILS')).toUpperCase() === 'OFF') return;
  const tz = Session.getScriptTimeZone();
  const app = getSetting_('APP_NAME') || 'SORT Inventory';
  const results = {};
  alerts.forEach(function (a) {
    let leads = leadsFor_(a.agencyId, a.agency);
    let noLead = false;
    if (!leads.length) {   // no Lead set for this agency: fall back to every admin so the alert isn't lost
      noLead = true;
      leads = rows_('Admins').map(function (r) { return normEmail_(r.Email); }).filter(String);
    }
    const to = [a.by.email].concat(leads.filter(function (e) { return e !== a.by.email; }));
    const counts = [];
    if (a.missing) counts.push(a.missing + ' missing');
    if (a.damaged) counts.push(a.damaged + ' damaged');
    if (a.ropes.length) counts.push(a.ropes.length + ' rope' + (a.ropes.length === 1 ? '' : 's') + ' damaged');
    const subject = '[' + app + '] Inventory off: ' + a.vehicle + ' › ' + a.bag + ' (' + counts.join(', ') + ')';
    const when = Utilities.formatDate(a.at, tz, "EEE MMM d, yyyy 'at' h:mm a");
    try {
      MailApp.sendEmail({ to: to.join(','), subject: subject, name: app, replyTo: a.by.email,
                          htmlBody: alertHtml_(a, app, when, noLead), body: alertText_(a, when) });
      results[a.id] = to.join(', ');
    } catch (e) {
      results[a.id] = 'FAILED: ' + String(e.message || e).slice(0, 200);
    }
  });
  withLock_(function () {
    rows_('Inventories').forEach(function (r) {
      const res = results[str_(r.InventoryID)];
      if (res) updateObj_('Inventories', r._row, { AlertSentTo: res });
    });
  });
}

function h_(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function alertHtml_(a, app, when, noLead) {
  const cell = 'padding:8px 10px;border-bottom:1px solid #e5e5e5;vertical-align:top;';
  const color = { Missing: '#b3121f', Damaged: '#9a5b00' };
  let rows = a.items.map(function (i) {
    return '<tr><td style="' + cell + 'color:' + (color[i.status] || '#333') + ';font-weight:bold;white-space:nowrap">' + h_(i.status) + '</td>' +
           '<td style="' + cell + '">' + (i.kind ? '<span style="color:#666">' + h_(i.kind) + ':</span> ' : '') + h_(i.name) + (i.qty > 1 ? ' (×' + i.qty + ')' : '') +
           (i.compartment ? '<br><span style="color:#666;font-size:13px">Compartment: ' + h_(i.compartment) + '</span>' : '') + '</td>' +
           '<td style="' + cell + 'color:#555">' + h_(i.notes) + '</td></tr>';
  }).join('');
  rows += a.ropes.map(function (r) {
    return '<tr><td style="' + cell + 'color:#b3121f;font-weight:bold;white-space:nowrap">Rope damage</td>' +
           '<td style="' + cell + '">' + h_(r.label) + '</td><td style="' + cell + 'color:#555">' + h_(r.notes) +
           '<br><i>Rope flagged "Damaged - Review"</i></td></tr>';
  }).join('');
  return '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#17191d;max-width:640px">' +
    '<div style="background:#b3121f;color:#fff;padding:14px 16px;border-radius:8px 8px 0 0;font-size:18px;font-weight:bold">Inventory discrepancy</div>' +
    '<div style="border:1px solid #e5e5e5;border-top:0;padding:14px 16px;border-radius:0 0 8px 8px">' +
    '<table style="border-collapse:collapse;margin-bottom:12px">' +
    '<tr><td style="color:#666;padding:2px 14px 2px 0">Agency</td><td><b>' + h_(a.agency) + '</b></td></tr>' +
    '<tr><td style="color:#666;padding:2px 14px 2px 0">Vehicle</td><td><b>' + h_(a.vehicle) + (a.unit ? ' (' + h_(a.unit) + ')' : '') + '</b></td></tr>' +
    '<tr><td style="color:#666;padding:2px 14px 2px 0">' + (a.isRig ? 'Check' : 'Bag') + '</td><td><b>' + h_(a.bag) + '</b></td></tr>' +
    '<tr><td style="color:#666;padding:2px 14px 2px 0">Inspected</td><td>' + h_(when) + '</td></tr>' +
    '<tr><td style="color:#666;padding:2px 14px 2px 0">By</td><td>' + h_(a.by.name || a.by.email) + ' &lt;' + h_(a.by.email) + '&gt;</td></tr>' +
    '<tr><td style="color:#666;padding:2px 14px 2px 0">Result</td><td>' + a.present + ' of ' + a.total + (a.isRig ? ' bags / large items present' : ' items present') + '</td></tr></table>' +
    '<table style="border-collapse:collapse;width:100%;border-top:2px solid #17191d">' + rows + '</table>' +
    (a.notes ? '<p style="margin:14px 0 0"><b>Notes:</b> ' + h_(a.notes) + '</p>' : '') +
    (noLead ? '<p style="margin:14px 0 0;color:#9a5b00;font-size:13px">No Lead is assigned to this agency in the Admins tab, so all admins received this alert.</p>' : '') +
    '<p style="margin:16px 0 0;color:#888;font-size:12px">Sent automatically by ' + h_(app) + '. Inventory ID ' + h_(a.id) + '.</p>' +
    '</div></div>';
}

function alertText_(a, when) {
  const lines = ['INVENTORY DISCREPANCY', '',
    'Agency: ' + a.agency, 'Vehicle: ' + a.vehicle + (a.unit ? ' (' + a.unit + ')' : ''), (a.isRig ? 'Check: ' : 'Bag: ') + a.bag,
    'Inspected: ' + when, 'By: ' + (a.by.name || '') + ' <' + a.by.email + '>',
    'Result: ' + a.present + ' of ' + a.total + ' items present', ''];
  a.items.forEach(function (i) { lines.push('- ' + i.status.toUpperCase() + ': ' + (i.kind ? i.kind + ': ' : '') + i.name + (i.qty > 1 ? ' (x' + i.qty + ')' : '') +
    (i.compartment ? ' [' + i.compartment + ']' : '') + (i.notes ? ' — ' + i.notes : '')); });
  a.ropes.forEach(function (r) { lines.push('- ROPE DAMAGE: ' + r.label + ' — ' + r.notes + ' (flagged Damaged - Review)'); });
  if (a.notes) lines.push('', 'Notes: ' + a.notes);
  return lines.join('\n');
}

/* ================================ Training events ================================ */

const TRAINING_DEFAULT_TYPES = [
  // Type, Group (requirement group, blank = optional), Color, Short label
  ['USAR', 'USAR', '#c62828', 'USAR'],
  ['Rope A', 'Rope days', '#1565c0', 'RA'],
  ['Rope B', 'Rope days', '#1e88e5', 'RB'],
  ['Rope Specialist', 'Rope days', '#3949ab', 'RS'],
  ['Deschutes', 'Rope days', '#00838f', 'DES'],
  ['Tree', '', '#2e7d32', 'TREE'],
  ['CSR', 'Confined Space', '#6a1b9a', 'CSR'],
  ['Trench', 'Trench', '#8d6e63', 'TRN'],
  ['REMS', '', '#ef6c00', 'REMS'],
  ['Skills Eval', 'Skills Eval', '#ad1457', 'EVAL'],
  ['Team Meeting', '', '#546e7a', 'MTG']
];
const TRAINING_DEFAULT_RULES = [
  // Group, Required (also the most a member can pick), Distinct (no two of the same type), Notes
  ['USAR', 1, false, 'Each member selects 1 USAR training per year'],
  ['Trench', 1, false, 'Each member selects 1 Trench training per year'],
  ['Confined Space', 1, false, 'Each member selects 1 CSR (Confined Space) training per year'],
  ['Skills Eval', 1, false, 'Each member selects 1 Skills Eval per year'],
  ['Rope days', 2, true, '2 rope days from Rope A, Rope B, Rope Specialist, Deschutes — no repeats of the same type']
];

const TRAINING_DEFAULT_SPECIALTY = { 'Rope A': 'Rope', 'Rope B': 'Rope', 'Rope Specialist': 'Rope', 'Deschutes': 'Rope', 'CSR': 'Confined Space' };
function defaultSpecialty_(type) { return TRAINING_DEFAULT_SPECIALTY[type] || type; }

function seedTraining_() {
  if (!rows_('TrainingTypes').length) {
    appendRows_('TrainingTypes', TRAINING_DEFAULT_TYPES.map(function (t) {
      return { Type: t[0], Group: t[1], Color: t[2], Short: t[3], Active: true, Specialty: defaultSpecialty_(t[0]) };
    }));
  }
  rows_('TrainingTypes').forEach(function (r) {   // fill Specialty for sheets created before it existed
    if (str_(r.Type).trim() && !str_(r.Specialty).trim()) updateObj_('TrainingTypes', r._row, { Specialty: defaultSpecialty_(str_(r.Type).trim()) });
  });
  if (!rows_('TrainingRules').length) {
    appendRows_('TrainingRules', TRAINING_DEFAULT_RULES.map(function (r) {
      return { Group: r[0], Required: r[1], Distinct: r[2], Notes: r[3] };
    }));
  }
  ['TrainingEvents', 'TrainingSignups'].forEach(function (name) {
    const sh = sheet_(name), h = headers_(sh);
    ['Date', 'StartTime', 'EndTime', 'EventDate'].forEach(function (col) {
      const c = h.indexOf(col) + 1;
      if (c) sh.getRange(1, c, sh.getMaxRows ? sh.getMaxRows() : 1000, 1).setNumberFormat('@');
    });
  });
}

function timeStr_(v) {
  if (isDate_(v)) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'HH:mm');
  return str_(v).trim();
}
function isTrue_(v) { return v === true || /^(true|yes|y|1)$/i.test(String(v).trim()); }

function trainingConfig_() {
  const types = rows_('TrainingTypes').filter(function (r) { return str_(r.Type).trim() && isActive_(r.Active); }).map(function (r) {
    return { type: str_(r.Type).trim(), group: str_(r.Group).trim(), color: str_(r.Color).trim() || '#546e7a',
             short: str_(r.Short).trim() || str_(r.Type).trim().slice(0, 4).toUpperCase(),
             specialty: str_(r.Specialty).trim() || defaultSpecialty_(str_(r.Type).trim()) };
  });
  const rules = rows_('TrainingRules').filter(function (r) { return str_(r.Group).trim(); }).map(function (r) {
    const n = parseInt(r.Required, 10);
    return { group: str_(r.Group).trim(), required: isNaN(n) ? 1 : Math.max(0, n), distinct: isTrue_(r.Distinct), notes: str_(r.Notes) };
  });
  return { types: types, rules: rules };
}

/** Events from Jan 1 of last year on, each with its attendee list. */
function getTraining_() {
  const tz = Session.getScriptTimeZone();
  const cfg = trainingConfig_();
  const from = (new Date().getFullYear() - 1) + '-01-01';
  const events = rows_('TrainingEvents').filter(activeRow_).map(function (r) {
    const cap = parseInt(r.Capacity, 10);
    return { id: str_(r.EventID), type: str_(r.Type).trim(), date: dateOnly_(r.Date, tz), start: timeStr_(r.StartTime), end: timeStr_(r.EndTime),
             location: str_(r.Location), capacity: isNaN(cap) || cap <= 0 ? 0 : cap, notes: str_(r.Notes), attendees: [] };
  }).filter(function (e) { return e.id && e.date >= from; })
    .sort(function (a, b) { return (a.date + a.start).localeCompare(b.date + b.start); });
  const byId = {};
  events.forEach(function (e) { byId[e.id] = e; });
  rows_('TrainingSignups').forEach(function (s) {
    const e = byId[str_(s.EventID)];
    if (e && str_(s.Status) === 'Active') e.attendees.push({ email: normEmail_(s.Email), name: str_(s.Name) });
  });
  events.forEach(function (e) { e.attendees.sort(function (a, b) { return a.name.localeCompare(b.name); }); });
  const specialties = [];
  cfg.types.forEach(function (t) { if (specialties.indexOf(t.specialty) < 0) specialties.push(t.specialty); });
  return { types: cfg.types, rules: cfg.rules, events: events, today: today_(), specialties: specialties, leads: trainingLeads_() };
}

/** Returns '' if the member may take this event, otherwise the reason they can't. */
function trainingRuleCheck_(email, ev, cfg, events, signups) {
  const year = ev.date.slice(0, 4);
  const evById = {};
  events.forEach(function (e) { evById[e.id] = e; });
  const mine = signups.filter(function (s) { return normEmail_(s.Email) === email && str_(s.Status) === 'Active'; })
    .map(function (s) { return evById[str_(s.EventID)]; }).filter(Boolean);
  if (mine.some(function (e) { return e.id === ev.id; })) return 'You are already signed up for this training.';
  const sameDay = mine.filter(function (e) { return e.date === ev.date; })[0];
  if (sameDay) return 'You are already signed up for ' + sameDay.type + ' on that day.';
  const t = cfg.types.filter(function (x) { return x.type === ev.type; })[0];
  const rule = t && t.group ? cfg.rules.filter(function (r) { return r.group === t.group; })[0] : null;
  if (!rule) return '';
  const groupTypes = cfg.types.filter(function (x) { return x.group === rule.group; }).map(function (x) { return x.type; });
  const inGroup = mine.filter(function (e) { return e.date.slice(0, 4) === year && groupTypes.indexOf(e.type) >= 0; });
  if (rule.distinct && inGroup.some(function (e) { return e.type === ev.type; }))
    return 'You already have a ' + ev.type + ' day in ' + year + '. Your ' + rule.group.toLowerCase() + ' must be different types.';
  if (rule.required && inGroup.length >= rule.required)
    return 'You already have ' + inGroup.length + ' ' + rule.group + ' selected for ' + year + ' (' + inGroup.map(function (e) { return e.type + ' ' + e.date; }).join(', ') + '). Drop one to pick a different date.';
  return '';
}

function trainingEventsRaw_() {
  const tz = Session.getScriptTimeZone();
  return rows_('TrainingEvents').filter(activeRow_).map(function (r) {
    const cap = parseInt(r.Capacity, 10);
    return { id: str_(r.EventID), type: str_(r.Type).trim(), date: dateOnly_(r.Date, tz), capacity: isNaN(cap) || cap <= 0 ? 0 : cap, _row: r._row };
  });
}

function trainingSignup_(req, user) {
  withLock_(function () {
    const events = trainingEventsRaw_(), signups = rows_('TrainingSignups');
    const ev = events.filter(function (e) { return e.id === str_(req.eventId); })[0];
    if (!ev) throw new Error('That training was removed or does not exist.');
    if (ev.date < today_()) throw new Error('That training has already happened.');
    const taken = signups.filter(function (s) { return str_(s.EventID) === ev.id && str_(s.Status) === 'Active'; }).length;
    if (ev.capacity && taken >= ev.capacity) throw new Error('That training is full (' + ev.capacity + ' spot' + (ev.capacity === 1 ? '' : 's') + ').');
    const why = trainingRuleCheck_(user.email, ev, trainingConfig_(), events, signups);
    if (why) throw new Error(why);
    appendObj_('TrainingSignups', { SignupID: newId_('S'), EventID: ev.id, Email: user.email, Name: user.name, Type: ev.type,
                                    EventDate: ev.date, Status: 'Active', SignedUpAt: new Date(), ChangedAt: '', ChangedBy: '' });
  });
  return { data: getData_(user) };
}

function cancelSignup_(eventId, email, by) {
  const s = rows_('TrainingSignups').filter(function (x) {
    return str_(x.EventID) === eventId && normEmail_(x.Email) === email && str_(x.Status) === 'Active';
  })[0];
  if (!s) throw new Error('Not signed up for that training.');
  updateObj_('TrainingSignups', s._row, { Status: 'Cancelled', ChangedAt: new Date(), ChangedBy: by });
}

function trainingDrop_(req, user) {
  withLock_(function () {
    const ev = trainingEventsRaw_().filter(function (e) { return e.id === str_(req.eventId); })[0];
    if (ev && ev.date < today_()) throw new Error('Past trainings can\'t be changed. Ask an admin.');
    cancelSignup_(str_(req.eventId), user.email, user.email);
  });
  return { data: getData_(user) };
}

/** Admin: add a member to a training (rules are reported, not enforced, so admins can make exceptions). */
function trainingAdminAdd_(req, user) {
  const email = normEmail_(req.email);
  let warning = '';
  withLock_(function () {
    const u = findUser_(email);
    if (!u) throw new Error('User not found.');
    const events = trainingEventsRaw_(), signups = rows_('TrainingSignups');
    const ev = events.filter(function (e) { return e.id === str_(req.eventId); })[0];
    if (!ev) throw new Error('Training not found.');
    if (signups.some(function (s) { return str_(s.EventID) === ev.id && normEmail_(s.Email) === email && str_(s.Status) === 'Active'; }))
      throw new Error('Already signed up.');
    warning = trainingRuleCheck_(email, ev, trainingConfig_(), events, signups);
    const taken = signups.filter(function (s) { return str_(s.EventID) === ev.id && str_(s.Status) === 'Active'; }).length;
    if (ev.capacity && taken >= ev.capacity) warning = (warning ? warning + ' ' : '') + 'Training is over capacity.';
    appendObj_('TrainingSignups', { SignupID: newId_('S'), EventID: ev.id, Email: email, Name: str_(u.Name), Type: ev.type,
                                    EventDate: ev.date, Status: 'Active', SignedUpAt: new Date(), ChangedAt: new Date(), ChangedBy: user.email });
  });
  return { warning: warning, data: getData_(user) };
}

function trainingAdminDrop_(req, user) {
  withLock_(function () { cancelSignup_(str_(req.eventId), normEmail_(req.email), user.email); });
  return { data: getData_(user) };
}

function bulkAddTraining_(req, user) {
  const type = cleanText_(req.type, 80);
  const dates = (Array.isArray(req.dates) ? req.dates : []).map(function (d) { return String(d).trim(); })
    .filter(function (d) { return /^\d{4}-\d{2}-\d{2}$/.test(d); }).slice(0, 100);
  if (!type) throw new Error('Choose a training type.');
  if (!dates.length) throw new Error('Enter at least one date.');
  const cap = parseInt(req.capacity, 10);
  withLock_(function () {
    appendRows_('TrainingEvents', dates.map(function (d) {
      return { EventID: newId_('T'), Type: type, Date: d, StartTime: cleanText_(req.start, 10), EndTime: cleanText_(req.end, 10),
               Location: cleanText_(req.location, 200), Capacity: isNaN(cap) || cap <= 0 ? '' : cap, Notes: cleanText_(req.notes, 500),
               Active: true, Created: new Date() };
    }));
  });
  return { data: getData_(user) };
}

/* ------------------------------ Specialty leads ------------------------------ */

function trainingLeads_() {
  return rows_('TrainingLeads').filter(function (r) { return normEmail_(r.Email) && str_(r.Specialty).trim(); }).map(function (r) {
    const u = findUser_(r.Email);
    return { email: normEmail_(r.Email), name: (u && str_(u.Name)) || str_(r.Name) || normEmail_(r.Email), specialty: str_(r.Specialty).trim() };
  }).sort(function (a, b) { return a.specialty.localeCompare(b.specialty) || a.name.localeCompare(b.name); });
}

function trainingSetLead_(req, user) {
  const email = normEmail_(req.email), specialty = cleanText_(req.specialty, 80);
  if (!specialty) throw new Error('Choose a specialty.');
  withLock_(function () {
    const u = findUser_(email);
    if (!u) throw new Error('User not found.');
    if (rows_('TrainingLeads').some(function (r) { return normEmail_(r.Email) === email && str_(r.Specialty).trim() === specialty; }))
      throw new Error(str_(u.Name) + ' is already a ' + specialty + ' lead.');
    appendObj_('TrainingLeads', { Email: email, Name: str_(u.Name), Specialty: specialty, Added: new Date(), AddedBy: user.email });
  });
  return { data: getData_(user) };
}

function trainingRemoveLead_(req, user) {
  const email = normEmail_(req.email), specialty = str_(req.specialty).trim();
  withLock_(function () {
    const r = rows_('TrainingLeads').filter(function (x) { return normEmail_(x.Email) === email && str_(x.Specialty).trim() === specialty; })[0];
    if (!r) throw new Error('Lead not found.');
    deleteRow_('TrainingLeads', r._row);
  });
  return { data: getData_(user) };
}

/** Lead (or admin) emails everyone signed up for a training date plus every lead for that specialty. */
function trainingEmail_(req, user) {
  const tz = Session.getScriptTimeZone();
  const subject = cleanText_(req.subject, 150).replace(/^'/, '');
  const message = String(req.message || '').trim().slice(0, 5000);
  if (!message) throw new Error('Type a message first.');
  const cfg = trainingConfig_();
  const evRow = rows_('TrainingEvents').filter(function (r) { return activeRow_(r) && str_(r.EventID) === str_(req.eventId); })[0];
  if (!evRow) throw new Error('Training not found.');
  const type = str_(evRow.Type).trim();
  const t = cfg.types.filter(function (x) { return x.type === type; })[0];
  const specialty = t ? t.specialty : defaultSpecialty_(type);
  const leads = trainingLeads_().filter(function (l) { return l.specialty === specialty; });
  if (!user.isAdmin && !leads.some(function (l) { return l.email === user.email; }))
    throw new Error('Only ' + specialty + ' leads can email this training.');
  const going = rows_('TrainingSignups').filter(function (s) { return str_(s.EventID) === str_(evRow.EventID) && str_(s.Status) === 'Active'; })
    .map(function (s) { return normEmail_(s.Email); });
  const to = [];
  leads.map(function (l) { return l.email; }).concat(going, [user.email]).forEach(function (e) { if (e && to.indexOf(e) < 0) to.push(e); });
  const date = dateOnly_(evRow.Date, tz);
  const p = date.split('-');
  const nice = Utilities.formatDate(new Date(+p[0], +p[1] - 1, +p[2]), tz, 'EEEE, MMMM d, yyyy');
  const time = [timeStr_(evRow.StartTime), timeStr_(evRow.EndTime)].filter(String).join('–');
  const app = getSetting_('APP_NAME') || 'SORT';
  const subj = subject || type + ' training — ' + nice;
  const html = '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#17191d;max-width:640px">' +
    '<div style="background:#b3121f;color:#fff;padding:12px 16px;border-radius:8px 8px 0 0;font-weight:bold;font-size:17px">' + h_(type) + ' training · ' + h_(nice) + '</div>' +
    '<div style="border:1px solid #e5e5e5;border-top:0;padding:14px 16px;border-radius:0 0 8px 8px">' +
    '<div style="white-space:pre-wrap;line-height:1.45">' + h_(message) + '</div>' +
    '<hr style="border:0;border-top:1px solid #e5e5e5;margin:16px 0">' +
    '<table style="font-size:14px;color:#444">' +
    '<tr><td style="padding:2px 14px 2px 0;color:#777">Training</td><td><b>' + h_(type) + '</b></td></tr>' +
    '<tr><td style="padding:2px 14px 2px 0;color:#777">Date</td><td>' + h_(nice) + (time ? ' · ' + h_(time) : '') + '</td></tr>' +
    (str_(evRow.Location) ? '<tr><td style="padding:2px 14px 2px 0;color:#777">Location</td><td>' + h_(str_(evRow.Location)) + '</td></tr>' : '') +
    '<tr><td style="padding:2px 14px 2px 0;color:#777">From</td><td>' + h_(user.name || user.email) + ' (' + h_(specialty) + ' lead)</td></tr></table>' +
    '<p style="color:#888;font-size:12px;margin:14px 0 0">Sent to the ' + going.length + ' member(s) signed up for this date and the ' + h_(specialty) + ' leads. Reply to reach ' + h_(user.name || user.email) + '.</p>' +
    '</div></div>';
  MailApp.sendEmail({ to: to.join(','), subject: subj, htmlBody: html, replyTo: user.email, name: (user.name || app) + ' via ' + app,
                      body: message + '\n\n— ' + type + ' training, ' + nice + (time ? ' ' + time : '') + (str_(evRow.Location) ? ', ' + str_(evRow.Location) : '') + '\nFrom ' + (user.name || user.email) });
  withLock_(function () {
    appendObj_('TrainingMessages', { SentAt: new Date(), EventID: str_(evRow.EventID), Training: type, TrainingDate: date, FromEmail: user.email,
                                     FromName: user.name, Recipients: to.join(', '), Subject: subj, Message: cleanText_(message, 5000) });
  });
  return { sent: to.length, members: going.length, leads: leads.length };
}

/* ==================================== Admin ==================================== */

function saveEntity_(req, user) {
  const cfg = ENTITY[req.type];
  if (!cfg) throw new Error('Unknown type.');
  const d = req.data || {};
  cfg.required.forEach(function (f) {
    // New records need every required field; edits only need the ones they send.
    if ((!d.id || d[f] !== undefined) && !str_(d[f]).trim()) throw new Error(cfg.label + ': ' + f + ' is required.');
  });
  withLock_(function () {
    const patch = {};
    cfg.fields.forEach(function (f) { if (d[f] !== undefined) patch[f] = cleanText_(d[f], 500); });
    if ((req.type === 'item' || req.type === 'large') && d.Qty !== undefined) patch.Qty = qty_(d.Qty);
    if (req.type === 'training') {
      if (d.Capacity !== undefined) { const c = parseInt(d.Capacity, 10); patch.Capacity = isNaN(c) || c <= 0 ? '' : c; }
      if (patch.Date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(patch.Date)) throw new Error('Date must be a valid date.');
    }
    if (req.type === 'compartment' && d.SortOrder !== undefined) patch.SortOrder = str_(d.SortOrder).trim() === '' ? '' : sortNum_(d.SortOrder);
    if ((req.type === 'bag' || req.type === 'large') && (d.CompartmentID !== undefined || d.VehicleID !== undefined)) {
      // Keep the compartment on the same vehicle; mirror its name into the readable "Compartment" column.
      const existingRow = d.id ? rows_(cfg.sheet).filter(function (r) { return str_(r[cfg.id]) === str_(d.id); })[0] : null;
      const vid = str_(patch.VehicleID !== undefined ? patch.VehicleID : (existingRow ? existingRow.VehicleID : ''));
      const cid = str_(patch.CompartmentID !== undefined ? patch.CompartmentID : (existingRow ? existingRow.CompartmentID : ''));
      const comp = rows_('Compartments').filter(function (c) { return str_(c.CompartmentID) === cid && activeRow_(c); })[0];
      if (comp && str_(comp.VehicleID) === vid) { patch.CompartmentID = cid; patch.Compartment = str_(comp.Name); }
      else { patch.CompartmentID = ''; patch.Compartment = ''; }
    }
    if (req.type === 'rope' && patch.Status && ROPE_STATUSES.indexOf(patch.Status) < 0) patch.Status = 'In Service';
    if (d.id) {
      const row = rows_(cfg.sheet).filter(function (r) { return str_(r[cfg.id]) === str_(d.id); })[0];
      if (!row) throw new Error(cfg.label + ' not found.');
      updateObj_(cfg.sheet, row._row, patch);
    } else {
      patch[cfg.id] = newId_(cfg.prefix);
      patch.Created = new Date();
      if (req.type === 'rope') patch.Status = patch.Status || 'In Service';
      else patch.Active = true;
      if ((req.type === 'item' || req.type === 'large') && patch.Qty === undefined) patch.Qty = 1;
      appendObj_(cfg.sheet, patch);
    }
    if (req.type === 'compartment' && d.id && patch.Name !== undefined) {   // renamed: refresh readable names
      ['Bags', 'LargeEquipment'].forEach(function (sh) {
        rows_(sh).filter(function (r) { return str_(r.CompartmentID) === str_(d.id); })
          .forEach(function (r) { updateObj_(sh, r._row, { Compartment: patch.Name }); });
      });
    }
  });
  return { data: getData_(user) };
}

function removeEntity_(req, user) {
  const cfg = ENTITY[req.type];
  if (!cfg) throw new Error('Unknown type.');
  withLock_(function () {
    const row = rows_(cfg.sheet).filter(function (r) { return str_(r[cfg.id]) === str_(req.id); })[0];
    if (!row) throw new Error(cfg.label + ' not found.');
    if (req.type === 'rope') {
      updateObj_('Ropes', row._row, { Status: 'Retired', RetiredDate: new Date(),
                                      RetiredReason: cleanText_(req.reason, 300) || 'Retired by ' + user.email });
    } else {
      updateObj_(cfg.sheet, row._row, { Active: false });   // soft delete keeps history intact
    }
  });
  return { data: getData_(user) };
}

function bulkAddItems_(req, user) {
  const bagId = str_(req.bagId);
  const lines = Array.isArray(req.items) ? req.items : [];
  if (!bagId) throw new Error('Bag is required.');
  withLock_(function () {
    const rows = lines.filter(function (l) { return str_(l.Name).trim(); }).slice(0, 200).map(function (l) {
      return { ItemID: newId_('I'), BagID: bagId, Name: cleanText_(l.Name, 200), Qty: qty_(l.Qty),
               Notes: cleanText_(l.Notes, 500), Active: true, Created: new Date() };
    });
    appendRows_('Items', rows);
  });
  return { data: getData_(user) };
}

/** Bulk add: kind = item (bagId) | large (vehicleId, compartmentId) | compartment (vehicleId). */
function bulkAdd_(req, user) {
  const kind = String(req.kind || '');
  const lines = (Array.isArray(req.items) ? req.items : []).filter(function (l) { return str_(l.Name).trim(); }).slice(0, 200);
  if (kind === 'item') return bulkAddItems_({ bagId: req.bagId, items: lines }, user);
  const vid = str_(req.vehicleId);
  if (!vid) throw new Error('Vehicle is required.');
  withLock_(function () {
    if (kind === 'compartment') {
      const start = parseInt(req.startOrder, 10);
      appendRows_('Compartments', lines.map(function (l, i) {
        return { CompartmentID: newId_('C'), VehicleID: vid, Name: cleanText_(l.Name, 120), SortOrder: isNaN(start) ? '' : start + i,
                 Notes: '', Active: true, Created: new Date() };
      }));
    } else if (kind === 'large') {
      const cid = str_(req.compartmentId);
      const comp = rows_('Compartments').filter(function (c) { return str_(c.CompartmentID) === cid && str_(c.VehicleID) === vid; })[0];
      appendRows_('LargeEquipment', lines.map(function (l) {
        return { EquipmentID: newId_('E'), VehicleID: vid, CompartmentID: comp ? cid : '', Compartment: comp ? str_(comp.Name) : '',
                 Name: cleanText_(l.Name, 200), Qty: qty_(l.Qty), Notes: cleanText_(l.Notes, 500), Active: true, Created: new Date() };
      }));
    } else throw new Error('Unknown kind.');
  });
  return { data: getData_(user) };
}

function replaceRope_(req, user) {
  const oldId = str_(req.ropeId);
  const n = req.rope || {};
  if (!str_(n.Label).trim()) throw new Error('New rope label is required.');
  withLock_(function () {
    const old = rows_('Ropes').filter(function (r) { return str_(r.RopeID) === oldId; })[0];
    if (!old) throw new Error('Rope not found.');
    const newId = newId_('R');
    appendObj_('Ropes', {
      RopeID: newId, BagID: str_(old.BagID), Label: cleanText_(n.Label, 120),
      Type: cleanText_(n.Type || old.Type, 80), Length: cleanText_(n.Length || old.Length, 40),
      Color: cleanText_(n.Color || old.Color, 40), Manufacturer: cleanText_(n.Manufacturer, 80),
      MfgDate: cleanText_(n.MfgDate, 20), InServiceDate: cleanText_(n.InServiceDate, 20) || today_(),
      Status: 'In Service', Created: new Date()
    });
    updateObj_('Ropes', old._row, { Status: 'Retired', RetiredDate: new Date(), ReplacedBy: newId,
      RetiredReason: cleanText_(req.reason, 300) || 'Replaced' });
  });
  return { data: getData_(user) };
}

function history_(req) {
  const limit = Math.min(Number(req.limit) || 75, 300);
  const byTimeDesc = function (k) { return function (a, b) { return iso_(b[k]) < iso_(a[k]) ? -1 : 1; }; };
  const invs = rows_('Inventories').slice().sort(byTimeDesc('PerformedAt')).slice(0, limit);
  const ids = {};
  invs.forEach(function (r) { ids[str_(r.InventoryID)] = []; });
  rows_('InventoryItems').forEach(function (r) {
    const id = str_(r.InventoryID);
    if (ids[id] && str_(r.Status) !== 'Present')
      ids[id].push({ name: str_(r.ItemName), status: str_(r.Status), notes: str_(r.Notes),
                     kind: str_(r.Kind) === 'Item' ? '' : str_(r.Kind), compartment: str_(r.Compartment) });
  });
  const tz = Session.getScriptTimeZone();
  const logs = rows_('RopeLog').slice().sort(byTimeDesc('InspectedAt')).slice(0, limit).map(function (r) {
    return { rope: str_(r.RopeLabel), ropeId: str_(r.RopeID), bag: str_(r.BagName), vehicle: str_(r.VehicleName),
             used: str_(r.Used), dateUsed: dateOnly_(r.DateUsed, tz), useType: str_(r.UseType),
             damage: str_(r.Damage), damageNotes: str_(r.DamageNotes), at: iso_(r.InspectedAt), by: str_(r.InspectedBy) };
  });
  return {
    inventories: invs.map(function (r) {
      return { id: str_(r.InventoryID), at: iso_(r.PerformedAt), by: str_(r.UserName) || str_(r.PerformedBy),
               agency: str_(r.AgencyName), vehicle: str_(r.VehicleName), bag: str_(r.BagName),
               type: str_(r.Type) === RIG_TYPE ? 'rig' : 'bag',
               total: Number(r.ItemsTotal) || 0, present: Number(r.ItemsPresent) || 0,
               missing: Number(r.ItemsMissing) || 0, damaged: Number(r.ItemsDamaged) || 0,
               ropes: Number(r.RopesInspected) || 0, ropesDamaged: Number(r.RopesDamaged) || 0,
               notes: str_(r.Notes), problems: ids[str_(r.InventoryID)] || [] };
    }),
    ropeLogs: logs,
    sheetUrl: SpreadsheetApp.getActive().getUrl()
  };
}

/**
 * Admin report. scope = agency | vehicle | bag, id = that record's ID.
 * Every bag: status from its latest inventory (Good / deficiencies / never checked).
 * Bags with ropes: each in-service rope's history from its in-service date.
 */
function report_(req) {
  const tz = Session.getScriptTimeZone();
  const scope = String(req.scope || '');
  const id = str_(req.id);
  const agencies = rows_('Agencies').filter(activeRow_);
  const vehicles = rows_('Vehicles').filter(activeRow_);
  const bagsAll = rows_('Bags').filter(activeRow_);
  const agById = index_(agencies, 'AgencyID'), vehById = index_(vehicles, 'VehicleID');

  let bags, title, subtitle = '', rigVehicles = [];
  if (scope === 'agency') {
    const ag = agById[id]; if (!ag) throw new Error('Agency not found.');
    const vIds = vehicles.filter(function (v) { return str_(v.AgencyID) === id; }).map(function (v) { return str_(v.VehicleID); });
    bags = bagsAll.filter(function (b) { return vIds.indexOf(str_(b.VehicleID)) >= 0; });
    rigVehicles = vehicles.filter(function (v) { return str_(v.AgencyID) === id; });
    title = str_(ag.Name); subtitle = 'Agency report · ' + vIds.length + ' vehicle' + (vIds.length === 1 ? '' : 's');
  } else if (scope === 'vehicle') {
    const v = vehById[id]; if (!v) throw new Error('Vehicle not found.');
    bags = bagsAll.filter(function (b) { return str_(b.VehicleID) === id; });
    rigVehicles = [v];
    const ag = agById[str_(v.AgencyID)] || {};
    title = str_(v.Name) + (v.Unit ? ' (' + str_(v.Unit) + ')' : ''); subtitle = 'Vehicle report · ' + str_(ag.Name);
  } else if (scope === 'bag') {
    bags = bagsAll.filter(function (b) { return str_(b.BagID) === id; });
    if (!bags.length) throw new Error('Bag not found.');
    const v = vehById[str_(bags[0].VehicleID)] || {};
    title = str_(bags[0].Name); subtitle = 'Bag report · ' + str_(v.Name);
  } else throw new Error('Choose agency, vehicle or bag.');

  const bagIds = {};
  bags.forEach(function (b) { bagIds[str_(b.BagID)] = true; });
  const comps = rows_('Compartments').filter(activeRow_);
  const compById = index_(comps, 'CompartmentID');
  const compOf = function (r) { const c = compById[str_(r.CompartmentID)]; return c ? str_(c.Name) : (str_(r.CompartmentID) ? '' : str_(r.Compartment)); };

  // Latest full rig check per vehicle in scope
  const rigIds = {}, rigLatest = {};
  rigVehicles.forEach(function (v) { rigIds[str_(v.VehicleID)] = true; });
  rows_('Inventories').forEach(function (r) {
    const vid = str_(r.VehicleID);
    if (str_(r.Type) !== RIG_TYPE || !rigIds[vid]) return;
    const at = iso_(r.PerformedAt);
    if (!rigLatest[vid] || at > rigLatest[vid].at) rigLatest[vid] = { id: str_(r.InventoryID), at: at, by: str_(r.UserName) || str_(r.PerformedBy), notes: str_(r.Notes), total: Number(r.ItemsTotal) || 0, present: Number(r.ItemsPresent) || 0 };
  });
  const rigInv = {}, rigDefs = {};
  Object.keys(rigLatest).forEach(function (vid) { rigInv[rigLatest[vid].id] = vid; });

  // Latest inventory per bag
  const latest = {};
  rows_('Inventories').forEach(function (r) {
    if (str_(r.Type) === RIG_TYPE) return;
    const b = str_(r.BagID); if (!bagIds[b]) return;
    const at = iso_(r.PerformedAt);
    if (!latest[b] || at > latest[b].at) latest[b] = { id: str_(r.InventoryID), at: at, by: str_(r.UserName) || str_(r.PerformedBy), notes: str_(r.Notes), total: Number(r.ItemsTotal) || 0, present: Number(r.ItemsPresent) || 0 };
  });
  const latestIds = {};
  Object.keys(latest).forEach(function (b) { latestIds[latest[b].id] = b; });
  const defs = {};
  rows_('InventoryItems').forEach(function (r) {
    const rv = rigInv[str_(r.InventoryID)];
    if (rv) {
      if (str_(r.Status) !== 'Present') (rigDefs[rv] = rigDefs[rv] || []).push({ kind: str_(r.Kind), name: str_(r.ItemName), qty: qty_(r.ExpectedQty), compartment: str_(r.Compartment), status: str_(r.Status), notes: str_(r.Notes) });
      return;
    }
    const b = latestIds[str_(r.InventoryID)];
    if (b && str_(r.Status) !== 'Present') (defs[b] = defs[b] || []).push({ name: str_(r.ItemName), qty: qty_(r.ExpectedQty), status: str_(r.Status), notes: str_(r.Notes) });
  });

  // Ropes in scope and their logs
  const ropes = rows_('Ropes').filter(function (r) { return bagIds[str_(r.BagID)] && str_(r.Status) !== 'Retired'; });
  const ropeIds = {};
  ropes.forEach(function (r) { ropeIds[str_(r.RopeID)] = []; });
  rows_('RopeLog').forEach(function (l) { const k = str_(l.RopeID); if (ropeIds[k]) ropeIds[k].push(l); });
  const today = new Date();

  function ropeReport(r) {
    const inSvc = dateOnly_(r.InServiceDate, tz) || dateOnly_(r.Created, tz);
    const logs = ropeIds[str_(r.RopeID)].filter(function (l) {
      const d = dateOnly_(l.InspectedAt, tz);
      return !inSvc || !d || d >= inSvc;
    }).sort(function (a, b) { return iso_(a.InspectedAt) < iso_(b.InspectedAt) ? -1 : 1; });
    const uses = [], damage = [], byType = {};
    logs.forEach(function (l) {
      if (str_(l.Used) === 'Yes' || l.DateUsed) {
        const t = str_(l.UseType) || 'Unspecified';
        byType[t] = (byType[t] || 0) + 1;
        uses.push({ date: dateOnly_(l.DateUsed, tz), type: t, by: str_(l.InspectedBy), damage: str_(l.Damage) === 'Yes' });
      }
      if (str_(l.Damage) === 'Yes') damage.push({ at: iso_(l.InspectedAt), by: str_(l.InspectedBy), notes: str_(l.DamageNotes) });
    });
    const last = logs.length ? logs[logs.length - 1] : null;
    let days = null;
    if (inSvc) { const p = inSvc.split('-'); days = Math.floor((today - new Date(+p[0], +p[1] - 1, +p[2])) / 864e5); }
    return { id: str_(r.RopeID), label: str_(r.Label), type: str_(r.Type), length: str_(r.Length), color: str_(r.Color),
             manufacturer: str_(r.Manufacturer), mfgDate: dateOnly_(r.MfgDate, tz), inServiceDate: inSvc, daysInService: days,
             status: str_(r.Status) || 'In Service', inspections: logs.length,
             lastInspected: last ? iso_(last.InspectedAt) : '', lastInspectedBy: last ? str_(last.InspectedBy) : '',
             useCount: uses.length, useByType: byType, uses: uses, damage: damage };
  }

  const out = bags.map(function (b) {
    const bid = str_(b.BagID), v = vehById[str_(b.VehicleID)] || {}, ag = agById[str_(v.AgencyID)] || {};
    const last = latest[bid] || null;
    const d = defs[bid] || [];
    const rp = ropes.filter(function (r) { return str_(r.BagID) === bid; }).map(ropeReport);
    const ropeFlags = rp.filter(function (r) { return r.status === 'Damaged - Review' || r.status === 'Out of Service'; }).length;
    let status = 'Good';
    if (!last) status = 'Never checked';
    else if (d.length || ropeFlags) status = 'Deficient';
    return { id: bid, name: str_(b.Name), compartment: compOf(b), vehicleId: str_(v.VehicleID), vehicle: str_(v.Name),
             unit: str_(v.Unit), agency: str_(ag.Name), status: status, isRopeBag: rp.length > 0,
             lastCheck: last ? { at: last.at, by: last.by, notes: last.notes, present: last.present, total: last.total } : null,
             deficiencies: d, ropeFlags: ropeFlags, ropes: rp };
  });

  const largeAll = rows_('LargeEquipment').filter(activeRow_);
  const rigs = rigVehicles.map(function (v) {
    const vid = str_(v.VehicleID), last = rigLatest[vid] || null, d = rigDefs[vid] || [];
    const vComps = comps.filter(function (c) { return str_(c.VehicleID) === vid; });
    const vLarge = largeAll.filter(function (e) { return str_(e.VehicleID) === vid; });
    return { vehicleId: vid, vehicle: str_(v.Name), unit: str_(v.Unit),
             status: !last ? 'Never checked' : d.length ? 'Deficient' : 'Good',
             lastCheck: last ? { at: last.at, by: last.by, notes: last.notes, present: last.present, total: last.total } : null,
             deficiencies: d, compartments: vComps.length,
             bags: bagsAll.filter(function (b) { return str_(b.VehicleID) === vid; }).length,
             large: vLarge.map(function (e) { return { name: str_(e.Name), qty: qty_(e.Qty), compartment: compOf(e) }; }) };
  });

  const count = function (st) { return out.filter(function (b) { return b.status === st; }).length; };
  const rigCount = function (st) { return rigs.filter(function (r) { return r.status === st; }).length; };
  return { report: {
    scope: scope, title: title, subtitle: subtitle, generatedAt: new Date().toISOString(),
    summary: { bags: out.length, good: count('Good'), deficient: count('Deficient'), never: count('Never checked'),
               ropes: ropes.length, ropesFlagged: out.reduce(function (n, b) { return n + b.ropeFlags; }, 0),
               rigs: rigs.length, rigGood: rigCount('Good'), rigDeficient: rigCount('Deficient'), rigNever: rigCount('Never checked') },
    bags: out, rigs: rigs
  } };
}

function listUsers_() {
  return { users: rows_('Users').map(function (r) {
    const email = normEmail_(r.Email);
    return { email: email, name: str_(r.Name), firstName: str_(r.FirstName), lastName: str_(r.LastName), created: iso_(r.Created), lastLogin: iso_(r.LastLogin),
             active: isActive_(r.Active), isAdmin: isAdminEmail_(email) };
  }) };
}

function setUserActive_(req, user) {
  const email = normEmail_(req.email);
  if (email === user.email && !req.active) throw new Error("You can't disable your own account.");
  withLock_(function () {
    const u = findUser_(email);
    if (!u) throw new Error('User not found.');
    updateObj_('Users', u._row, { Active: !!req.active });
    if (!req.active) {
      rows_('Sessions').filter(function (r) { return normEmail_(r.Email) === email; })
        .reverse().forEach(function (r) { deleteRow_('Sessions', r._row); });
    }
  });
  return listUsers_();
}

function setUserPassword_(req) {
  setPassword_(normEmail_(req.email), String(req.password || ''));
  return {};
}

function getSettings_() {
  return {
    settings: {
      signupCode: str_(getSetting_('SIGNUP_CODE')), appName: str_(getSetting_('APP_NAME')),
      ropeTypes: str_(getSetting_('ROPE_TYPES')), useTypes: str_(getSetting_('ROPE_USE_TYPES')),
      admins: rows_('Admins').filter(function (r) { return normEmail_(r.Email); }).map(function (r) {
        return { email: normEmail_(r.Email), name: str_(r.Name), role: str_(r.Role) || 'Admin', agency: str_(r.Agency) };
      }),
      alertEmails: str_(getSetting_('ALERT_EMAILS')).toUpperCase() !== 'OFF',
      sheetUrl: SpreadsheetApp.getActive().getUrl()
    }
  };
}

function saveSettings_(req, user) {
  const s = req.settings || {};
  withLock_(function () {
    if (s.signupCode !== undefined) {
      const c = String(s.signupCode).trim();
      if (c.length < 4) throw new Error('Security code must be at least 4 characters.');
      setSetting_('SIGNUP_CODE', c);
    }
    if (s.appName !== undefined) setSetting_('APP_NAME', cleanText_(s.appName, 60) || 'SORT Inventory');
    if (s.ropeTypes !== undefined) setSetting_('ROPE_TYPES', cleanText_(s.ropeTypes, 1000));
    if (s.useTypes !== undefined) setSetting_('ROPE_USE_TYPES', cleanText_(s.useTypes, 1000));
    if (s.alertEmails !== undefined) setSetting_('ALERT_EMAILS', s.alertEmails ? 'ON' : 'OFF');
  });
  return Object.assign(getSettings_(), { data: getData_(user) });
}

/* ================================ Sheet helpers ================================ */

var _rowsCache = {};

function sheet_(name) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh) throw new Error('Missing tab "' + name + '". Run setup from the Inventory App menu.');
  return sh;
}

function headers_(sh) {
  return sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
}

function rows_(name) {
  if (_rowsCache[name]) return _rowsCache[name];
  const sh = sheet_(name);
  const lr = sh.getLastRow(), lc = sh.getLastColumn();
  if (lr < 2 || lc < 1) return (_rowsCache[name] = []);
  const vals = sh.getRange(1, 1, lr, lc).getValues();
  const h = vals[0].map(String);
  const out = [];
  for (let i = 1; i < vals.length; i++) {
    const r = vals[i];
    if (r.every(function (v) { return v === '' || v === null; })) continue;
    const o = { _row: i + 1 };
    h.forEach(function (k, j) { if (k) o[k] = r[j]; });
    out.push(o);
  }
  return (_rowsCache[name] = out);
}

function appendObj_(name, obj) { appendRows_(name, [obj]); }

function appendRows_(name, objs) {
  if (!objs.length) return;
  const sh = sheet_(name);
  const h = headers_(sh);
  const values = objs.map(function (o) { return h.map(function (k) { return o[k] === undefined ? '' : o[k]; }); });
  sh.getRange(sh.getLastRow() + 1, 1, values.length, h.length).setValues(values);
  delete _rowsCache[name];
}

function updateObj_(name, row, patch) {
  const sh = sheet_(name);
  const h = headers_(sh);
  Object.keys(patch).forEach(function (k) {
    const c = h.indexOf(k);
    if (c >= 0) sh.getRange(row, c + 1).setValue(patch[k]);
  });
  delete _rowsCache[name];
}

function deleteRow_(name, row) { sheet_(name).deleteRow(row); delete _rowsCache[name]; }

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) throw new Error('Server is busy. Please try again.');
  try { return fn(); } finally { lock.releaseLock(); }
}

function getSetting_(key) {
  const r = rows_('Settings').filter(function (x) { return str_(x.Key) === key; })[0];
  return r ? str_(r.Value) : null;
}

function setSetting_(key, value, description) {
  const r = rows_('Settings').filter(function (x) { return str_(x.Key) === key; })[0];
  if (r) updateObj_('Settings', r._row, { Value: String(value) });
  else appendObj_('Settings', { Key: key, Value: String(value), Description: description || '' });
}

/* ================================= Small utils ================================= */

function isDate_(v) { return Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime()); }
function str_(v) {
  if (v === null || v === undefined) return '';
  if (isDate_(v)) return v.toISOString();
  return String(v);
}
function iso_(v) {
  if (!v) return '';
  const d = isDate_(v) ? v : new Date(v);
  return isNaN(d.getTime()) ? '' : d.toISOString();
}
function dateOnly_(v, tz) {
  if (!v) return '';
  if (isDate_(v)) return Utilities.formatDate(v, tz || Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return String(v).slice(0, 10);
}
function today_() { return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd'); }
function normEmail_(v) { return String(v || '').trim().toLowerCase(); }
function isActive_(v) { return !(v === false || String(v).toUpperCase() === 'FALSE'); }
function activeRow_(r) { return isActive_(r.Active) && Object.keys(r).length > 1; }
function sortNum_(v) { const n = parseFloat(v); return isNaN(n) ? 9999 : n; }
function qty_(v) { const n = parseInt(v, 10); return isNaN(n) || n < 0 ? 1 : Math.min(n, 9999); }
function list_(v) { return String(v || '').split(',').map(function (s) { return s.trim(); }).filter(String); }
function index_(rows, key) { const m = {}; rows.forEach(function (r) { m[str_(r[key])] = r; }); return m; }
function newId_(prefix) { return prefix + '-' + Utilities.getUuid().replace(/-/g, '').slice(0, 10).toUpperCase(); }
function randomCode_() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
  return s;
}
/** Trims, limits length, and blocks spreadsheet formula injection. */
function cleanText_(v, max) {
  let s = (v === null || v === undefined) ? '' : String(v).trim();
  if (max) s = s.slice(0, max);
  if (/^[=+@]/.test(s) || /^-[^\d]/.test(s)) s = "'" + s;
  return s;
}
