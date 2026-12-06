'use strict';
const express = require('express');
const { Pool } = require('pg');
const crypto = require('crypto');
const path = require('path');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
if (!ADMIN_PASSWORD) { console.error('Set ADMIN_PASSWORD'); process.exit(1); }
if (process.env.NODE_ENV === 'production' && (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32)) {
  console.error('Set SESSION_SECRET to a random value of at least 32 characters'); process.exit(1);
}
if (!process.env.DATABASE_URL) { console.error('Set DATABASE_URL'); process.exit(1); }
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const [Y1, Y2] = (process.env.CLASS_YEARS || '2008-2026').split('-').map(Number);
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : undefined,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});
pool.on('error', (e) => console.error('Unexpected database pool error:', e.message));

const hashPin = (pin) => { const s = crypto.randomBytes(16).toString('hex'); return s + ':' + crypto.scryptSync(pin, s, 32).toString('hex'); };
const checkPin = (pin, stored) => {
  try {
    const [s, h] = stored.split(':');
    const a = Buffer.from(h, 'hex'), b = crypto.scryptSync(pin, s, 32);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch { return false; }
};
const sign = (obj) => { const p = Buffer.from(JSON.stringify(obj)).toString('base64url'); return p + '.' + crypto.createHmac('sha256', SECRET).update(p).digest('base64url'); };
const verify = (tok) => {
  if (!tok) return null;
  const [p, sig] = tok.split('.');
  if (!p || !sig) return null;
  const good = crypto.createHmac('sha256', SECRET).update(p).digest('base64url');
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  try { const o = JSON.parse(Buffer.from(p, 'base64url').toString()); return o.exp > Date.now() ? o : null; } catch { return null; }
};
const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((x) => x[0]));
const setCookie = (res, name, val, maxAge) =>
  res.append('Set-Cookie', name + '=' + val + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + maxAge + (process.env.NODE_ENV === 'production' ? '; Secure' : ''));
const normPhone = (p) => {
  let d = String(p || '').replace(/[^\d+]/g, '');
  if (/^0\d{9}$/.test(d)) d = '+256' + d.slice(1);
  else if (/^256\d{9}$/.test(d)) d = '+' + d;
  return /^\+\d{10,15}$/.test(d) ? d : null;
};
const clean = (s) => String(s || '').trim().replace(/\s+/g, ' ');
const attempts = new Map();
const limited = (req) => {
  const k = req.ip, now = Date.now();
  const a = (attempts.get(k) || []).filter((t) => now - t < 600000);
  a.push(now); attempts.set(k, a);
  return a.length > 15;
};
const err = (res, code, msg) => res.status(code).json({ error: msg });
async function sendApprovalSms(member) {
  const username = process.env.AT_USERNAME;
  const apiKey = process.env.AT_API_KEY;
  if (!username || !apiKey) return { sent: false, reason: 'SMS is not configured' };
  const message = 'Hello ' + member.full_name + ', your registration for Batanda Junior School Alumni Class of ' +
    member.class_year + ' has been approved. You can now log in and participate in nominations and voting.';
  const body = new URLSearchParams({ username, to: member.phone, message });
  if (process.env.AT_SENDER_ID) body.set('from', process.env.AT_SENDER_ID);
  try {
    const response = await fetch('https://api.africastalking.com/version1/messaging', {
      method: 'POST',
      headers: { apiKey, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(10000)
    });
    const data = await response.json().catch(() => ({}));
    const recipient = data.SMSMessageData?.Recipients?.[0];
    const statusCode = Number(recipient?.statusCode);
    if (!response.ok || !recipient || ![100, 101, 102].includes(statusCode)) {
      console.error('Approval SMS was not accepted:', data.SMSMessageData?.Message || response.status);
      return { sent: false, reason: 'SMS provider did not accept the message' };
    }
    return { sent: true };
  } catch (e) {
    console.error('Approval SMS failed:', e.message);
    return { sent: false, reason: 'SMS provider could not be reached' };
  }
}
const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((e) => {
  console.error('Request failed:', e.message);
  if (!res.headersSent) err(res, 500, 'Something went wrong. Please try again.');
});

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS class_year (year INTEGER PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS member (
      id SERIAL PRIMARY KEY, full_name TEXT NOT NULL, phone TEXT NOT NULL UNIQUE,
      pin_hash TEXT NOT NULL, class_year INTEGER NOT NULL REFERENCES class_year(year),
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS nomination (
      id SERIAL PRIMARY KEY, class_year INTEGER NOT NULL REFERENCES class_year(year),
      nominee_id INTEGER NOT NULL REFERENCES member(id) ON DELETE CASCADE,
      nominated_by INTEGER NOT NULL REFERENCES member(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (class_year, nominee_id)
    );
    CREATE TABLE IF NOT EXISTS vote (
      member_id INTEGER NOT NULL REFERENCES member(id) ON DELETE CASCADE,
      class_year INTEGER NOT NULL REFERENCES class_year(year),
      nomination_id INTEGER NOT NULL REFERENCES nomination(id) ON DELETE CASCADE,
      PRIMARY KEY (member_id, class_year)
    );
    CREATE TABLE IF NOT EXISTS leader (
      class_year INTEGER PRIMARY KEY REFERENCES class_year(year),
      nomination_id INTEGER NOT NULL REFERENCES nomination(id) ON DELETE CASCADE,
      confirmed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  for (let y = Y1; y <= Y2; y++) await pool.query('INSERT INTO class_year(year) VALUES ($1) ON CONFLICT DO NOTHING', [y]);
}

const app = express();
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'" });
  if (req.method !== 'GET' && req.get('X-Requested-With') !== 'fetch') return err(res, 403, 'Bad request');
  next();
});
app.use(express.json({ limit: '10kb' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
app.get('/healthz', asyncRoute(async (q, r) => { await pool.query('SELECT 1'); r.status(200).json({ ok: true }); }));
app.get('/admin', (q, r) => r.sendFile(path.join(__dirname, 'public', 'admin.html')));

const memberAuth = asyncRoute(async (req, res, next) => {
  const s = verify(cookies(req).member);
  if (!s) return err(res, 401, 'Please log in');
  const result = await pool.query('SELECT id, full_name, phone, class_year, status FROM member WHERE id = $1', [s.id]);
  const m = result.rows[0];
  if (!m) return err(res, 401, 'Please log in');
  req.member = m; next();
});
const activeOnly = (req, res, next) => req.member.status === 'active' ? next() : err(res, 403, 'Your registration is awaiting admin approval');
const adminAuth = (req, res, next) => verify(cookies(req).admin)?.role === 'admin' ? next() : err(res, 401, 'Admin login required');

app.get('/api/years', asyncRoute(async (q, r) => r.json((await pool.query('SELECT year FROM class_year ORDER BY year')).rows.map(x => x.year))));

app.post('/api/register', asyncRoute(async (req, res) => {
  if (limited(req)) return err(res, 429, 'Too many attempts, try later');
  const name = clean(req.body.full_name), phone = normPhone(req.body.phone), pin = String(req.body.pin || '');
  const year = Number(req.body.class_year);
  if (name.split(' ').length < 2 || name.length > 80) return err(res, 400, 'Enter your full name');
  if (!phone) return err(res, 400, 'Enter a valid phone number');
  if (!/^\d{4,8}$/.test(pin)) return err(res, 400, 'PIN must be 4 to 8 digits');
  if (!(await pool.query('SELECT 1 FROM class_year WHERE year = $1', [year])).rowCount) return err(res, 400, 'Choose your class year');
  try {
    const result = await pool.query('INSERT INTO member(full_name, phone, pin_hash, class_year) VALUES ($1,$2,$3,$4) RETURNING id',
      [name, phone, hashPin(pin), year]);
    setCookie(res, 'member', sign({ id: result.rows[0].id, exp: Date.now() + 30 * 864e5 }), 30 * 86400);
    res.json({ ok: true });
  } catch (e) {
    if (e.code === '23505') return err(res, 409, 'That phone number is already registered');
    throw e;
  }
}));

app.post('/api/login', asyncRoute(async (req, res) => {
  if (limited(req)) return err(res, 429, 'Too many attempts, try later');
  const result = await pool.query('SELECT * FROM member WHERE phone = $1', [normPhone(req.body.phone) || '']);
  const m = result.rows[0];
  if (!m || !checkPin(String(req.body.pin || ''), m.pin_hash)) return err(res, 401, 'Wrong phone number or PIN');
  setCookie(res, 'member', sign({ id: m.id, exp: Date.now() + 30 * 864e5 }), 30 * 86400);
  res.json({ ok: true });
}));
app.post('/api/logout', (q, res) => { setCookie(res, 'member', '', 0); res.json({ ok: true }); });
app.get('/api/me', memberAuth, (req, res) => res.json(req.member));

app.get('/api/classmates', memberAuth, activeOnly, asyncRoute(async (req, res) => {
  res.json((await pool.query("SELECT id, full_name FROM member WHERE class_year = $1 AND status = 'active' ORDER BY full_name", [req.member.class_year])).rows);
}));

app.get('/api/board', memberAuth, activeOnly, asyncRoute(async (req, res) => {
  const y = req.member.class_year;
  const [noms, mine, leader] = await Promise.all([
    pool.query(`SELECT n.id, m.full_name AS nominee, b.full_name AS nominated_by,
      (SELECT COUNT(*)::int FROM vote v WHERE v.nomination_id = n.id) AS votes
      FROM nomination n JOIN member m ON m.id = n.nominee_id JOIN member b ON b.id = n.nominated_by
      WHERE n.class_year = $1 ORDER BY votes DESC, n.id`, [y]),
    pool.query('SELECT nomination_id FROM vote WHERE member_id = $1 AND class_year = $2', [req.member.id, y]),
    pool.query('SELECT m.full_name FROM leader l JOIN nomination n ON n.id = l.nomination_id JOIN member m ON m.id = n.nominee_id WHERE l.class_year = $1', [y])
  ]);
  res.json({ class_year: y, leader: leader.rows[0]?.full_name || null, my_vote: mine.rows[0]?.nomination_id || null, nominations: noms.rows });
}));

app.post('/api/nominations', memberAuth, activeOnly, asyncRoute(async (req, res) => {
  const nominee = (await pool.query("SELECT id FROM member WHERE id = $1 AND class_year = $2 AND status = 'active'", [Number(req.body.nominee_id), req.member.class_year])).rows[0];
  if (!nominee) return err(res, 400, 'Choose a classmate from your class');
  try {
    await pool.query('INSERT INTO nomination(class_year, nominee_id, nominated_by) VALUES ($1,$2,$3)', [req.member.class_year, nominee.id, req.member.id]);
    res.json({ ok: true });
  } catch (e) {
    if (e.code === '23505') return err(res, 409, 'Already nominated');
    throw e;
  }
}));

app.post('/api/votes', memberAuth, activeOnly, asyncRoute(async (req, res) => {
  const n = (await pool.query('SELECT id FROM nomination WHERE id = $1 AND class_year = $2', [Number(req.body.nomination_id), req.member.class_year])).rows[0];
  if (!n) return err(res, 400, 'Invalid nomination');
  await pool.query('INSERT INTO vote(member_id, class_year, nomination_id) VALUES ($1,$2,$3) ON CONFLICT(member_id, class_year) DO UPDATE SET nomination_id = EXCLUDED.nomination_id',
    [req.member.id, req.member.class_year, n.id]);
  res.json({ ok: true });
}));
app.delete('/api/votes', memberAuth, activeOnly, asyncRoute(async (req, res) => {
  await pool.query('DELETE FROM vote WHERE member_id = $1 AND class_year = $2', [req.member.id, req.member.class_year]);
  res.json({ ok: true });
}));

app.post('/api/admin/login', asyncRoute(async (req, res) => {
  if (limited(req)) return err(res, 429, 'Too many attempts, try later');
  const a = crypto.createHash('sha256').update(String(req.body.password || '')).digest();
  const b = crypto.createHash('sha256').update(ADMIN_PASSWORD).digest();
  if (!crypto.timingSafeEqual(a, b)) return err(res, 401, 'Wrong password');
  setCookie(res, 'admin', sign({ role: 'admin', exp: Date.now() + 12 * 3600e3 }), 12 * 3600);
  res.json({ ok: true });
}));
app.post('/api/admin/logout', (q, res) => { setCookie(res, 'admin', '', 0); res.json({ ok: true }); });
app.get('/api/admin/session', adminAuth, (q, r) => r.json({ ok: true }));

app.get('/api/admin/summary', adminAuth, asyncRoute(async (q, res) => {
  const years = (await pool.query('SELECT year FROM class_year ORDER BY year')).rows.map(x => x.year);
  const summary = await Promise.all(years.map(async y => {
    const [active, pending, leader, nominations] = await Promise.all([
      pool.query("SELECT COUNT(*)::int AS c FROM member WHERE class_year = $1 AND status = 'active'", [y]),
      pool.query("SELECT COUNT(*)::int AS c FROM member WHERE class_year = $1 AND status = 'pending'", [y]),
      pool.query('SELECT nomination_id FROM leader WHERE class_year = $1', [y]),
      pool.query(`SELECT n.id, m.full_name AS nominee, b.full_name AS nominated_by,
        (SELECT COUNT(*)::int FROM vote v WHERE v.nomination_id = n.id) AS votes
        FROM nomination n JOIN member m ON m.id = n.nominee_id JOIN member b ON b.id = n.nominated_by
        WHERE n.class_year = $1 ORDER BY votes DESC, n.id`, [y])
    ]);
    return { year: y, active: active.rows[0].c, pending: pending.rows[0].c,
      leader_nomination: leader.rows[0]?.nomination_id || null, nominations: nominations.rows };
  }));
  res.json(summary);
}));
app.get('/api/admin/members', adminAuth, asyncRoute(async (q, res) =>
  res.json((await pool.query("SELECT id, full_name, phone, class_year, status, created_at FROM member ORDER BY CASE WHEN status = 'active' THEN 1 ELSE 0 END, class_year, full_name")).rows)));
app.post('/api/admin/members/:id/approve', adminAuth, asyncRoute(async (req, res) => {
  const result = await pool.query(
    "UPDATE member SET status = 'active' WHERE id = $1 RETURNING full_name, phone, class_year",
    [Number(req.params.id)]
  );
  if (!result.rowCount) return err(res, 404, 'Member not found');
  const sms = await sendApprovalSms(result.rows[0]);
  res.json({ ok: true, smsSent: sms.sent, smsMessage: sms.reason || 'SMS accepted by provider' });
}));
app.delete('/api/admin/members/:id', adminAuth, asyncRoute(async (req, res) => {
  await pool.query('DELETE FROM member WHERE id = $1', [Number(req.params.id)]); res.json({ ok: true });
}));
app.post('/api/admin/leader', adminAuth, asyncRoute(async (req, res) => {
  const n = (await pool.query('SELECT id, class_year FROM nomination WHERE id = $1', [Number(req.body.nomination_id)])).rows[0];
  if (!n) return err(res, 400, 'Invalid nomination');
  await pool.query('INSERT INTO leader(class_year, nomination_id) VALUES ($1,$2) ON CONFLICT(class_year) DO UPDATE SET nomination_id = EXCLUDED.nomination_id, confirmed_at = CURRENT_TIMESTAMP', [n.class_year, n.id]);
  res.json({ ok: true });
}));
app.delete('/api/admin/leader/:year', adminAuth, asyncRoute(async (req, res) => {
  await pool.query('DELETE FROM leader WHERE class_year = $1', [Number(req.params.year)]); res.json({ ok: true });
}));
app.delete('/api/admin/nominations/:id', adminAuth, asyncRoute(async (req, res) => {
  await pool.query('DELETE FROM nomination WHERE id = $1', [Number(req.params.id)]); res.json({ ok: true });
}));
app.get('/api/admin/export.csv', adminAuth, asyncRoute(async (q, res) => {
  const rows = (await pool.query(`SELECT l.class_year, m.full_name, m.phone FROM leader l
    JOIN nomination n ON n.id = l.nomination_id JOIN member m ON m.id = n.nominee_id ORDER BY l.class_year`)).rows;
  const esc = (v) => '"' + String(v).replace(/"/g, '""') + '"';
  res.type('text/csv').attachment('class-leaders.csv')
    .send(['class_year,full_name,phone', ...rows.map((r) => [r.class_year, esc(r.full_name), esc(r.phone)].join(','))].join('\n'));
}));

async function start() {
  await initDb();
  app.listen(PORT, () => console.log('Running on port ' + PORT + ' (admin: /admin)'));
}
start().catch(e => { console.error('Startup failed:', e.message); process.exit(1); });
