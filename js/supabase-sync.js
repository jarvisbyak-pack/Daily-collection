import { supabase } from './supabase-auth.js';

const SNAP_KEY = 'akpf_supabase_snapshot_v1';
const MIGRATION_KEY = 'akpf_supabase_local_import_v1';
const LOCAL_DB_KEY = 'akpf_fresh_v1';
function persistLocalDb(db) { try { localStorage.setItem(LOCAL_DB_KEY, JSON.stringify(db)); } catch (error) { console.warn('Could not persist Supabase cache', error); } }
let syncTimer = null;
let syncBusy = false;
let syncQueued = false;
let syncState = { text: 'Connected', kind: 'ok' };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isUuid = value => uuidPattern.test(String(value || ''));
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const norm = value => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
const moneyNumber = value => Math.max(0, Number(value) || 0);

async function stableUuid(value) {
  if (!crypto.subtle) return crypto.randomUUID();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('akpf-daily-collection:' + value));
  const bytes = Array.from(new Uint8Array(digest).slice(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.map(v => v.toString(16).padStart(2, '0')).join('');
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
}

function toIsoDateTime(date, time = '12:00') {
  const m = String(time || '12:00').trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i);
  let hour = m ? Number(m[1]) : 12;
  const minute = m ? Number(m[2]) : 0;
  const suffix = m?.[3]?.toLowerCase();
  if (suffix === 'pm' && hour < 12) hour += 12;
  if (suffix === 'am' && hour === 12) hour = 0;
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? date : today();
  return new Date(safeDate + 'T' + String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0') + ':00+05:30').toISOString();
}

function localParts(iso) {
  const d = new Date(iso);
  return {
    Date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d),
    Time: new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(d)
  };
}

function membershipSignature(m) {
  return [norm(m.MembershipID), norm(m.ClientName), norm(m.Mobile), String(m.ExpiryDate || '').slice(0, 10)].join('|');
}
function hasLocalData(db) {
  return ['members','payments','advances','handovers','trainers','ptclients','activity'].some(k => Array.isArray(db[k]) && db[k].length) ||
    Object.keys(db.closings || {}).length > 0 ||
    Object.keys(db.settings || {}).some(k => !['GymName','Currency'].includes(k));
}
function downloadBackup(db) {
  const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'ak-pack-fitness-local-backup-' + today() + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function askMigrationChoice(localDb, remoteDb) {
  return new Promise(resolve => {
    const root = document.getElementById('modal-root');
    const counts = ['members','payments','advances','handovers','trainers','ptclients'].map(k => (localDb[k] || []).length);
    root.innerHTML = `
      <div class="modal-backdrop migration-backdrop">
        <section class="modal migration-modal" role="dialog" aria-modal="true">
          <h2>Move this device's data to Supabase?</h2>
          <p class="row-sub">This browser contains local records. The Supabase workspace already has ${remoteDb.members.length} imported membership rows. Matching rows will be linked one-to-one; repeated membership IDs will remain separate records.</p>
          <div class="migration-counts">
            <div>Members <strong>${counts[0]}</strong></div>
            <div>Collections <strong>${counts[1]}</strong></div>
            <div>Advances <strong>${counts[2]}</strong></div>
            <div>Handovers <strong>${counts[3]}</strong></div>
            <div>Trainers <strong>${counts[4]}</strong></div>
            <div>PT clients <strong>${counts[5]}</strong></div>
          </div>
          <button class="btn" id="migration-merge">Merge local data into Supabase</button>
          <button class="btn secondary" id="migration-cloud">Use Supabase data and download a local backup</button>
          <button class="btn ghost" id="migration-backup">Download local backup only</button>
          <p class="auth-footnote">Nothing is deleted from Supabase. Choose merge only if you want this device's local records included.</p>
        </section>
      </div>`;
    document.getElementById('migration-merge').onclick = () => { root.innerHTML = ''; resolve('merge'); };
    document.getElementById('migration-cloud').onclick = () => { downloadBackup(localDb); root.innerHTML = ''; resolve('cloud'); };
    document.getElementById('migration-backup').onclick = () => downloadBackup(localDb);
  });
}

async function fetchAll(table, buildQuery) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await buildQuery(supabase.from(table).select('*')).range(from, from + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

async function loadWorkspace(context) {
  const gymId = context.profile.gym_id;
  const [gym, clients, memberships, payments, trainers, ptClients, advances, handovers, closings, settings, activity] = await Promise.all([
    supabase.from('gyms').select('name,currency_code').eq('id', gymId).single(),
    fetchAll('clients', q => q.eq('gym_id', gymId)),
    fetchAll('memberships', q => q.eq('gym_id', gymId).is('deleted_at', null)),
    fetchAll('payments', q => q.eq('gym_id', gymId).is('deleted_at', null)),
    fetchAll('trainers', q => q.eq('gym_id', gymId).eq('is_active', true).is('deleted_at', null)),
    fetchAll('pt_clients', q => q.eq('gym_id', gymId).eq('is_active', true).is('deleted_at', null)),
    fetchAll('trainer_advances', q => q.eq('gym_id', gymId).is('deleted_at', null)),
    fetchAll('cash_handovers', q => q.eq('gym_id', gymId)),
    fetchAll('daily_closings', q => q.eq('gym_id', gymId)),
    fetchAll('gym_settings', q => q.eq('gym_id', gymId)),
    supabase.from('activity_logs').select('*').eq('gym_id', gymId).order('created_at', { ascending: false }).limit(100)
  ]);
  if (gym.error) throw gym.error;
  if (activity.error) throw activity.error;
  const clientsById = new Map(clients.map(x => [x.id, x]));
  const trainersById = new Map(trainers.map(x => [x.id, x]));
  const membershipsById = new Map(memberships.map(x => [x.id, x]));
  const settingsMap = { GymName: gym.data?.name || 'AK PACK Fitness', Currency: gym.data?.currency_code || 'INR' };
  (settings || []).forEach(x => { settingsMap[x.setting_key] = typeof x.setting_value === 'string' ? x.setting_value : JSON.stringify(x.setting_value); });

  const members = memberships.map(m => {
    const c = clientsById.get(m.client_id) || {};
    return { ID: m.id, MembershipRowId: m.id, ClientId: m.client_id, MembershipID: String(m.source_membership_id || ''), ClientName: c.full_name || '', Mobile: c.contact_no || '', ExpiryDate: m.valid_until || '', Status: m.status, PackageDetails: m.package_details || '' };
  });
  const trainerList = trainers.map(t => ({ ID: t.id, Name: t.full_name, Mobile: t.contact_no || '' }));
  const trainerName = id => trainersById.get(id)?.full_name || '';
  const memberFor = id => {
    const m = membershipsById.get(id);
    if (!m) return null;
    const c = clientsById.get(m.client_id) || {};
    return { ID: m.id, MembershipRowId: m.id, ClientId: m.client_id, MembershipID: String(m.source_membership_id || ''), ClientName: c.full_name || '', Mobile: c.contact_no || '', ExpiryDate: m.valid_until || '' };
  };
  const paymentRows = payments.map(p => {
    const parts = localParts(p.paid_at);
    const member = memberFor(p.membership_id);
    return { ID: p.id, ClientId: p.client_id, MembershipRowId: p.membership_id, TrainerID: p.trainer_id || '', Date: parts.Date, Time: parts.Time, ClientName: p.client_name_snapshot || clientsById.get(p.client_id)?.full_name || member?.ClientName || '', MembershipID: p.membership_id_snapshot || member?.MembershipID || '', Cash: Number(p.cash_amount || 0), UPI: Number(p.upi_amount || 0), Method: p.payment_method === 'both' ? 'Both' : p.payment_method === 'cash' ? 'Cash' : p.payment_method === 'upi' ? 'UPI' : p.payment_method, Purpose: p.purpose || '', Note: p.note || '', EnteredBy: p.received_by === context.user.id ? 'You' : 'Staff' };
  });
  const ptRows = ptClients.map(p => {
    const m = memberFor(p.membership_id);
    return { ID: p.id, TrainerID: p.trainer_id || '', ClientId: p.client_id, MembershipRowId: p.membership_id, ClientName: clientsById.get(p.client_id)?.full_name || m?.ClientName || '', MembershipID: p.membership_id_snapshot || m?.MembershipID || '', Mobile: clientsById.get(p.client_id)?.contact_no || '', Fee: Number(p.fee || 0), StartDate: p.start_date, Note: p.notes || '', PaymentID: p.payment_id || '' };
  });
  const closingMap = {};
  closings.forEach(c => { closingMap[c.business_date] = { Expected: Number(c.expected_cash || 0), Actual: Number(c.actual_cash || 0), ClosedAt: c.closed_at }; });
  return {
    version: 1,
    members,
    payments: paymentRows,
    advances: advances.map(a => ({ ID: a.id, TrainerID: a.trainer_id, TrainerName: trainerName(a.trainer_id), Amount: Number(a.amount || 0), Date: localParts(a.given_at).Date, Note: a.note || '' })),
    handovers: handovers.map(h => { const p = localParts(h.handed_over_at); return { ID: h.id, Date: p.Date, Time: p.Time, Direction: h.direction || 'OUT', PersonName: h.person_name || '', Amount: Number(h.amount || 0), HandedBy: h.handled_by_label || '', Note: h.note || '' }; }),
    trainers: trainerList,
    ptclients: ptRows,
    closings: closingMap,
    settings: settingsMap,
    activity: (activity.data || []).map(a => ({ ID: a.source_record_id || String(a.id), Action: a.action, User: a.actor_id === context.user.id ? 'You' : 'Staff', Timestamp: a.created_at }))
  };
}

function findMember(db, name, membershipId) {
  const matches = db.members.filter(m => (!membershipId || String(m.MembershipID) === String(membershipId)) && (!name || norm(m.ClientName) === norm(name)));
  return matches.sort((a, b) => String(b.ExpiryDate || '').localeCompare(String(a.ExpiryDate || '')))[0] || null;
}
function ensureMember(db, name, membershipId, mobile = '') {
  const found = findMember(db, name, membershipId);
  if (found) return found;
  const id = crypto.randomUUID();
  const clientId = crypto.randomUUID();
  const nextId = String(Math.max(0, ...db.members.map(x => Number(x.MembershipID) || 0)) + 1);
  const member = { ID: id, MembershipRowId: id, ClientId: clientId, MembershipID: String(membershipId || nextId), ClientName: String(name || ''), Mobile: mobile, ExpiryDate: '' };
  db.members.push(member);
  return member;
}

async function mergeLocalData(localDb, remoteDb) {
  const merged = JSON.parse(JSON.stringify(remoteDb));
  const remoteBySignature = new Map();
  merged.members.forEach(m => {
    const key = membershipSignature(m);
    const list = remoteBySignature.get(key) || [];
    list.push(m);
    remoteBySignature.set(key, list);
  });
  const used = new Set();
  const clientByKey = new Map();
  merged.members.forEach(m => clientByKey.set(norm(m.ClientName) + '|' + norm(m.Mobile), m.ClientId));
  for (let i = 0; i < (localDb.members || []).length; i++) {
    const local = { ...localDb.members[i] };
    const key = membershipSignature(local);
    const candidate = (remoteBySignature.get(key) || []).find(x => !used.has(x.ID));
    if (candidate) {
      used.add(candidate.ID);
      continue;
    }
    local.ID = isUuid(local.ID) ? local.ID : await stableUuid('membership:' + (local.ID || '') + ':' + key + ':' + i);
    local.MembershipRowId = local.ID;
    const clientKey = norm(local.ClientName) + '|' + norm(local.Mobile);
    local.ClientId = isUuid(local.ClientId) ? local.ClientId : (clientByKey.get(clientKey) || await stableUuid('client:' + clientKey));
    clientByKey.set(clientKey, local.ClientId);
    merged.members.push(local);
  }

  const trainerByName = new Map(merged.trainers.map(t => [norm(t.Name), t]));
  const trainerIdMap = new Map();
  for (let i = 0; i < (localDb.trainers || []).length; i++) {
    const local = { ...localDb.trainers[i] };
    const existing = trainerByName.get(norm(local.Name));
    if (existing) { trainerIdMap.set(local.ID, existing.ID); continue; }
    local.ID = isUuid(local.ID) ? local.ID : await stableUuid('trainer:' + (local.ID || local.Name));
    merged.trainers.push(local);
    trainerByName.set(norm(local.Name), local);
    trainerIdMap.set(localDb.trainers[i].ID, local.ID);
  }
  const memberMap = (name, mid) => findMember(merged, name, mid) || ensureMember(merged, name, mid);
  const paymentIdMap = new Map();
  for (let i = 0; i < (localDb.payments || []).length; i++) {
    const p = { ...localDb.payments[i] };
    const oldId = p.ID;
    p.ID = isUuid(p.ID) ? p.ID : await stableUuid('payment:' + p.ID);
    paymentIdMap.set(oldId, p.ID);
    const m = memberMap(p.ClientName, p.MembershipID);
    p.ClientId = m.ClientId;
    p.MembershipRowId = m.ID;
    if (!merged.payments.some(x => x.ID === p.ID)) merged.payments.push(p);
  }
  for (let i = 0; i < (localDb.ptclients || []).length; i++) {
    const p = { ...localDb.ptclients[i] };
    p.ID = isUuid(p.ID) ? p.ID : await stableUuid('pt-client:' + p.ID);
    p.TrainerID = trainerIdMap.get(p.TrainerID) || p.TrainerID;
    const m = memberMap(p.ClientName, p.MembershipID);
    p.ClientId = m.ClientId;
    p.MembershipRowId = m.ID;
    if (paymentIdMap.has(p.PaymentID)) p.PaymentID = paymentIdMap.get(p.PaymentID);
    if (!merged.ptclients.some(x => x.ID === p.ID)) merged.ptclients.push(p);
  }
  for (let i = 0; i < (localDb.advances || []).length; i++) {
    const a = { ...localDb.advances[i] };
    a.ID = isUuid(a.ID) ? a.ID : await stableUuid('advance:' + a.ID);
    let trainer = trainerByName.get(norm(a.TrainerName));
    if (!trainer) {
      trainer = { ID: await stableUuid('trainer-name:' + norm(a.TrainerName)), Name: a.TrainerName, Mobile: '' };
      merged.trainers.push(trainer);
      trainerByName.set(norm(a.TrainerName), trainer);
    }
    a.TrainerID = trainer.ID;
    if (!merged.advances.some(x => x.ID === a.ID)) merged.advances.push(a);
  }
  for (let i = 0; i < (localDb.handovers || []).length; i++) {
    const h = { ...localDb.handovers[i] };
    h.ID = isUuid(h.ID) ? h.ID : await stableUuid('handover:' + h.ID);
    if (!merged.handovers.some(x => x.ID === h.ID)) merged.handovers.push(h);
  }
  Object.entries(localDb.closings || {}).forEach(([date, value]) => {
    const old = merged.closings[date];
    if (!old || String(value.ClosedAt || '') > String(old.ClosedAt || '')) merged.closings[date] = value;
  });
  Object.entries(localDb.settings || {}).forEach(([key, value]) => {
    if (merged.settings[key] === undefined || (key !== 'GymName' && key !== 'Currency')) merged.settings[key] = value;
  });
  for (let i = 0; i < (localDb.activity || []).length; i++) {
    const a = { ...localDb.activity[i] };
    a.ID = isUuid(a.ID) ? a.ID : await stableUuid('activity:' + a.Timestamp + ':' + a.Action + ':' + i);
    if (!merged.activity.some(x => x.ID === a.ID)) merged.activity.push(a);
  }
  merged.activity = merged.activity.slice(0, 100);
  return merged;
}

function setSyncStatus(text, kind = 'ok') {
  syncState = { text, kind };
  const t = document.getElementById('sync-text');
  const d = document.getElementById('sync-dot');
  if (t) t.textContent = text;
  if (d) d.className = 'dot ' + kind;
  const status = document.getElementById('supabase-status');
  if (status) status.textContent = text === 'Synced' ? 'Connected · all changes synced' : text === 'Offline' ? 'Offline · changes are saved on this device' : text;
}
export function getSyncState() { return syncState; }

export async function mergeBackupIntoWorkspace(backupDb, currentDb) {
  return mergeLocalData(backupDb, currentDb);
}

export async function initializeWorkspace(localDb, context) {
  setSyncStatus('Loading…', 'wn');
  if (!hasLocalData(localDb)) {
    const remoteDb = await loadWorkspace(context);
    localStorage.setItem(MIGRATION_KEY, '1');
    storeSnapshot(tableMaps(remoteDb));
    persistLocalDb(remoteDb);
    setSyncStatus('Synced', 'ok');
    return remoteDb;
  }
  if (localStorage.getItem(MIGRATION_KEY) === '1' && Object.keys(readSnapshot()).length) {
    try {
      await syncWorkspace(localDb, context);
      const refreshed = await loadWorkspace(context);
      storeSnapshot(tableMaps(refreshed));
      persistLocalDb(refreshed);
      setSyncStatus('Synced', 'ok');
      return refreshed;
    } catch (error) {
      console.warn('Keeping local workspace while cloud sync is unavailable', error);
      setSyncStatus('Offline', 'err');
      return localDb;
    }
  }
  const remoteDb = await loadWorkspace(context);
  const choice = await askMigrationChoice(localDb, remoteDb);
  if (choice === 'merge') {
    setSyncStatus('Importing…', 'wn');
    const merged = await mergeLocalData(localDb, remoteDb);
    await syncWorkspace(merged, context, true);
    localStorage.setItem(MIGRATION_KEY, '1');
    const refreshed = await loadWorkspace(context);
    storeSnapshot(tableMaps(refreshed));
    persistLocalDb(refreshed);
    return refreshed;
  }
  localStorage.setItem(MIGRATION_KEY, '1');
  storeSnapshot(tableMaps(remoteDb));
  persistLocalDb(remoteDb);
  setSyncStatus('Synced', 'ok');
  return remoteDb;
}

function tableMaps(db) {
  const out = { clients:{}, members:{}, payments:{}, trainers:{}, ptclients:{}, advances:{}, handovers:{}, closings:{}, settings:{}, activity:{} };
  for (const m of (db.members || [])) { if (m.ClientId) out.clients[m.ClientId] = JSON.stringify({ ClientName:m.ClientName, Mobile:m.Mobile || '' }); }
  for (const key of ['members','payments','trainers','ptclients','advances','handovers','activity']) {
    (db[key] || []).forEach(row => { if (row.ID) out[key][row.ID] = JSON.stringify(row); });
  }
  Object.entries(db.closings || {}).forEach(([k,v]) => out.closings[k] = JSON.stringify(v));
  Object.entries(db.settings || {}).forEach(([k,v]) => out.settings[k] = JSON.stringify(v));
  return out;
}
function readSnapshot() { try { return JSON.parse(localStorage.getItem(SNAP_KEY) || '{}'); } catch { return {}; } }
function storeSnapshot(value) { localStorage.setItem(SNAP_KEY, JSON.stringify(value)); }

function isoDate(date) { return /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? date : today(); }

async function buildPayload(db, context) {
  const gymId = context.profile.gym_id;
  const userId = context.user.id;
  const clients = new Map();
  const memberships = [];
  const trainers = [];
  const trainerById = new Map();
  const membersById = new Map();
  const findMemberFor = (name, mid, rowId) => {
    if (rowId) return db.members.find(m => m.ID === rowId || m.MembershipRowId === rowId) || null;
    return findMember(db, name, mid);
  };

  for (const p of db.payments) if (!findMemberFor(p.ClientName, p.MembershipID, p.MembershipRowId)) ensureMember(db, p.ClientName, p.MembershipID);
  for (const p of db.ptclients) if (!findMemberFor(p.ClientName, p.MembershipID, p.MembershipRowId)) ensureMember(db, p.ClientName, p.MembershipID, p.Mobile);

  for (const m of db.members) {
    if (!isUuid(m.ID)) m.ID = await stableUuid('membership:' + (m.ID || '') + ':' + membershipSignature(m));
    m.MembershipRowId = m.ID;
    if (!isUuid(m.ClientId)) m.ClientId = await stableUuid('client:' + norm(m.ClientName) + '|' + norm(m.Mobile));
    const c = clients.get(m.ClientId) || { id: m.ClientId, gym_id: gymId, full_name: m.ClientName || 'Unknown', contact_no: m.Mobile || null, source: 'daily-collection' };
    clients.set(m.ClientId, c);
    membersById.set(m.ID, m);
    const status = m.Status || (m.ExpiryDate && m.ExpiryDate < today() ? 'expired' : 'active');
    memberships.push({ id: m.ID, gym_id: gymId, client_id: m.ClientId, source_membership_id: String(m.MembershipID || '') || null, valid_until: m.ExpiryDate || null, status, deleted_at: null });
  }

  for (const t of db.trainers) {
    if (!isUuid(t.ID)) t.ID = await stableUuid('trainer:' + (t.ID || t.Name));
    const row = { id: t.ID, gym_id: gymId, full_name: t.Name || 'Trainer', contact_no: t.Mobile || null, is_active: true, deleted_at: null };
    trainers.push(row); trainerById.set(t.ID, row);
  }
  const ensureTrainer = async name => {
    let t = db.trainers.find(x => norm(x.Name) === norm(name));
    if (!t) { t = { ID: await stableUuid('trainer-name:' + norm(name)), Name: name || 'Trainer', Mobile: '' }; db.trainers.push(t); }
    if (!isUuid(t.ID)) t.ID = await stableUuid('trainer:' + t.ID);
    if (!trainerById.has(t.ID)) {
      const row = { id: t.ID, gym_id: gymId, full_name: t.Name || 'Trainer', contact_no: t.Mobile || null, is_active: true, deleted_at: null };
      trainers.push(row); trainerById.set(t.ID, row);
    }
    return t.ID;
  };

  const payments = [];
  for (const p of db.payments) {
    if (!isUuid(p.ID)) p.ID = await stableUuid('payment:' + p.ID);
    const m = findMemberFor(p.ClientName, p.MembershipID, p.MembershipRowId) || ensureMember(db, p.ClientName, p.MembershipID);
    p.ClientId = m.ClientId;
    p.MembershipRowId = m.ID;
    const cash = moneyNumber(p.Cash), upi = moneyNumber(p.UPI);
    const method = cash && upi ? 'both' : cash ? 'cash' : upi ? 'upi' : 'other';
    payments.push({ id: p.ID, gym_id: gymId, client_id: p.ClientId, membership_id: p.MembershipRowId, trainer_id: isUuid(p.TrainerID) ? p.TrainerID : null, amount: cash + upi, cash_amount: cash, upi_amount: upi, payment_method: method, purpose: p.Purpose || 'Other', paid_at: toIsoDateTime(p.Date, p.Time), client_name_snapshot: p.ClientName || '', membership_id_snapshot: String(p.MembershipID || ''), note: p.Note || null, received_by: userId, deleted_at: null });
  }

  const ptclients = [];
  for (const p of db.ptclients) {
    if (!isUuid(p.ID)) p.ID = await stableUuid('pt-client:' + p.ID);
    const trainerId = isUuid(p.TrainerID) ? p.TrainerID : await ensureTrainer(db.trainers.find(t => t.ID === p.TrainerID)?.Name || p.TrainerName || '');
    const m = findMemberFor(p.ClientName, p.MembershipID, p.MembershipRowId) || ensureMember(db, p.ClientName, p.MembershipID, p.Mobile);
    p.ClientId = m.ClientId; p.MembershipRowId = m.ID;
    ptclients.push({ id: p.ID, gym_id: gymId, client_id: p.ClientId, trainer_id: trainerId, membership_id: p.MembershipRowId, membership_id_snapshot: String(p.MembershipID || ''), start_date: isoDate(p.StartDate), fee: moneyNumber(p.Fee), notes: p.Note || null, payment_id: isUuid(p.PaymentID) ? p.PaymentID : null, is_active: true, deleted_at: null });
  }

  const advances = [];
  for (const a of db.advances) {
    if (!isUuid(a.ID)) a.ID = await stableUuid('advance:' + a.ID);
    const trainerId = isUuid(a.TrainerID) ? a.TrainerID : await ensureTrainer(a.TrainerName || '');
    advances.push({ id: a.ID, gym_id: gymId, trainer_id: trainerId, amount: moneyNumber(a.Amount), given_at: toIsoDateTime(a.Date, '12:00'), note: a.Note || null, recorded_by: userId, deleted_at: null });
  }

  const handovers = [];
  for (const h of db.handovers) {
    if (!isUuid(h.ID)) h.ID = await stableUuid('handover:' + h.ID);
    const direction = h.Direction === 'IN' ? 'IN' : 'OUT';
    const person = h.PersonName || '';
    const handledBy = h.HandedBy || '';
    handovers.push({ id: h.ID, gym_id: gymId, amount: moneyNumber(h.Amount), handed_over_at: toIsoDateTime(h.Date, h.Time), handed_from: direction === 'IN' ? person : handledBy, handed_to: direction === 'IN' ? handledBy : person, direction, person_name: person, handled_by_label: handledBy, note: h.Note || null, recorded_by: userId });
  }

  const closingRows = Object.entries(db.closings || {}).map(([date, c]) => ({ gym_id: gymId, business_date: date, expected_cash: moneyNumber(c.Expected), actual_cash: moneyNumber(c.Actual), variance: moneyNumber(c.Actual) - moneyNumber(c.Expected), closed_by: userId, closed_at: c.ClosedAt || new Date().toISOString() }));
  const settingRows = Object.entries(db.settings || {}).map(([key,value]) => ({ gym_id: gymId, setting_key: key, setting_value: value, updated_by: userId }));
  const activityRows = [];
  for (let i = 0; i < (db.activity || []).length; i++) {
    const a = db.activity[i];
    if (!isUuid(a.ID)) a.ID = await stableUuid('activity:' + a.Timestamp + ':' + a.Action + ':' + i);
    activityRows.push({ gym_id: gymId, source_record_id: a.ID, actor_id: userId, action: a.Action || 'Workspace activity', entity_type: 'daily_collection', details: { userLabel: a.User || '' }, created_at: a.Timestamp || new Date().toISOString() });
  }
  return { clients:[...clients.values()], memberships, trainers, payments, ptclients, advances, handovers, closingRows, settingRows, activityRows };
}

async function upsertChanged(table, rows, onConflict = 'id') {
  if (!rows.length) return;
  const { error } = await supabase.from(table).upsert(rows, { onConflict });
  if (error) throw error;
}
async function insertChanged(table, rows, onConflict = 'id') {
  if (!rows.length) return;
  const { error } = await supabase.from(table).upsert(rows, { onConflict, ignoreDuplicates: true });
  if (error) throw error;
}

async function syncWorkspace(db, context, force = false) {
  if (!navigator.onLine) { setSyncStatus('Offline', 'err'); return; }
  if (syncBusy) { syncQueued = true; return; }
  syncBusy = true;
  setSyncStatus('Syncing…', 'wn');
  try {
    const payload = await buildPayload(db, context);
    persistLocalDb(db);
    const current = tableMaps(db);
    const previous = readSnapshot();
    const changed = (key, rows, idField = 'id') => {
      const map = new Map(rows.map(row => [String(row[idField]), row]));
      return rows.filter(row => force || previous[key]?.[String(row[idField])] !== current[key]?.[String(row[idField])]);
    };
    await upsertChanged('clients', changed('clients', payload.clients));
    await upsertChanged('trainers', changed('trainers', payload.trainers));
    await upsertChanged('memberships', changed('members', payload.memberships));
    await upsertChanged('payments', changed('payments', payload.payments));
    await upsertChanged('pt_clients', changed('ptclients', payload.ptclients));
    await upsertChanged('trainer_advances', changed('advances', payload.advances));
    await insertChanged('cash_handovers', changed('handovers', payload.handovers));
    await upsertChanged('daily_closings', changed('closings', payload.closingRows, 'business_date'), 'gym_id,business_date');
    await upsertChanged('gym_settings', changed('settings', payload.settingRows, 'setting_key'), 'gym_id,setting_key');
    await insertChanged('activity_logs', changed('activity', payload.activityRows, 'source_record_id'), 'gym_id,source_record_id');

    if (!force) {
      const removed = (key, table, values) => Object.keys(previous[key] || {}).filter(id => !current[key]?.[id]).map(id => ({ id, table }));
      const now = new Date().toISOString();
      const deletes = [
        ...removed('members','memberships',[]),
        ...removed('payments','payments',[]),
        ...removed('trainers','trainers',[]),
        ...removed('ptclients','pt_clients',[]),
        ...removed('advances','trainer_advances',[])
      ];
      for (const d of deletes) {
        let patch = { deleted_at: now };
        if (d.table === 'memberships') patch.status = 'cancelled';
        if (d.table === 'trainers' || d.table === 'pt_clients') patch.is_active = false;
        const { error } = await supabase.from(d.table).update(patch).eq('id', d.id).eq('gym_id', context.profile.gym_id);
        if (error) throw error;
      }
    }
    storeSnapshot(current);
    setSyncStatus('Synced', 'ok');
  } catch (error) {
    console.error('Supabase sync failed', error);
    setSyncStatus('Sync failed', 'err');
    throw error;
  } finally {
    syncBusy = false;
    if (syncQueued) { syncQueued = false; scheduleSupabaseSync(db, context); }
  }
}

export function scheduleSupabaseSync(db, context) {
  if (!context) return;
  clearTimeout(syncTimer);
  setSyncStatus('Pending', 'wn');
  syncTimer = setTimeout(() => syncWorkspace(db, context).catch(() => {}), 1200);
}
export async function syncNow(db, context) {
  try { await syncWorkspace(db, context); return true; }
  catch (error) { return false; }
}

export function initializeSupabaseListeners(db, context) {
  document.getElementById('sync-pill')?.addEventListener('click', () => syncNow(db, context));
  document.getElementById('supabase-sync-now')?.addEventListener('click', async () => {
    const ok = await syncNow(db, context);
    if (!ok) alert('Sync failed. Your changes are still saved on this device.');
  });
  window.addEventListener('online', () => scheduleSupabaseSync(db, context));
  window.addEventListener('offline', () => setSyncStatus('Offline', 'err'));
}

