'use strict';
const express = require('express');
const Database = require('better-sqlite3');
const crypto = require('crypto');
const path = require('path');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
if (!ADMIN_PASSWORD) { console.error('Set ADMIN_PASSWORD (see .env.example)'); process.exit(1); }
if (process.env.NODE_ENV === 'production' && (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32)) {
  console.error('Set SESSION_SECRET to a random value of at least 32 characters in production'); process.exit(1);
}
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const [Y1, Y2] = (process.env.CLASS_YEARS || '2008-2026').split('-').map(Number);

const db = new Database(process.env.DB_FILE || 'data.db');
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS class_year (year INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS member (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  pin_hash TEXT NOT NULL,
  class_year INTEGER NOT NULL REFERENCES class_year(year),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS nomination (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_year INTEGER NOT NULL REFERENCES class_year(year),
  nominee_id INTEGER NOT NULL REFERENCES member(id) ON DELETE CASCADE,
  nominated_by INTEGER NOT NULL REFERENCES member(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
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
  confirmed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);`);
for (let y = Y1; y <= Y2; y++) db.prepare('INSERT OR IGNORE INTO class_year(year) VALUES (?)').run(y);

// ---------- helpers ----------
const hashPin = (pin) => { const s = crypto.randomBytes(16).toString('hex'); return s + ':' + crypto.scryptSync(pin, s, 32).toString('hex'); };
const checkPin = (pin, stored) => {
  const [s, h] = stored.split(':');
  const a = Buffer.from(h, 'hex'), b = crypto.scryptSync(pin, s, 32);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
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
  res.append('Set-Cookie', `${name}=${val}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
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

// ---------- app ----------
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
app.get('/healthz', (q, r) => r.status(200).json({ ok: true }));
app.get('/admin', (q, r) => r.sendFile(path.join(__dirname, 'public', 'admin.html')));

const memberAuth = (req, res, next) => {
  const s = verify(cookies(req).member);
  if (!s) return err(res, 401, 'Please log in');
  const m = db.prepare('SELECT id, full_name, phone, class_year, status FROM member WHERE id = ?').get(s.id);
  if (!m) return err(res, 401, 'Please log in');
  req.member = m; next();
};
const activeOnly = (req, res, next) => req.member.status === 'active' ? next() : err(res, 403, 'Your registration is awaiting admin approval');
const adminAuth = (req, res, next) => verify(cookies(req).admin)?.role === 'admin' ? next() : err(res, 401, 'Admin login required');

// ---------- member API ----------
app.get('/api/years', (q, r) => r.json(db.prepare('SELECT year FROM class_year ORDER BY year').all().map((x) => x.year)));

app.post('/api/register', (req, res) => {
  if (limited(req)) return err(res, 429, 'Too many attempts, try later');
  const name = clean(req.body.full_name), phone = normPhone(req.body.phone), pin = String(req.body.pin || '');
  const year = Number(req.body.class_year);
  if (name.split(' ').length < 2 || name.length > 80) return err(res, 400, 'Enter your full name');
  if (!phone) return err(res, 400, 'Enter a valid phone number');
  if (!/^\d{4,8}$/.test(pin)) return err(res, 400, 'PIN must be 4 to 8 digits');
  if (!db.prepare('SELECT 1 FROM class_year WHERE year = ?').get(year)) return err(res, 400, 'Choose your class year');
  try {
    const r = db.prepare('INSERT INTO member(full_name, phone, pin_hash, class_year) VALUES (?,?,?,?)').run(name, phone, hashPin(pin), year);
    setCookie(res, 'member', sign({ id: r.lastInsertRowid, exp: Date.now() + 30 * 864e5 }), 30 * 86400);
    res.json({ ok: true });
  } catch (e) { err(res, 409, 'That phone number is already registered'); }
});

app.post('/api/login', (req, res) => {
  if (limited(req)) return err(res, 429, 'Too many attempts, try later');
  const m = db.prepare('SELECT * FROM member WHERE phone = ?').get(normPhone(req.body.phone) || '');
  if (!m || !checkPin(String(req.body.pin || ''), m.pin_hash)) return err(res, 401, 'Wrong phone number or PIN');
  setCookie(res, 'member', sign({ id: m.id, exp: Date.now() + 30 * 864e5 }), 30 * 86400);
  res.json({ ok: true });
});
app.post('/api/logout', (q, res) => { setCookie(res, 'member', '', 0); res.json({ ok: true }); });
app.get('/api/me', memberAuth, (req, res) => res.json(req.member));

app.get('/api/classmates', memberAuth, activeOnly, (req, res) =>
  res.json(db.prepare("SELECT id, full_name FROM member WHERE class_year = ? AND status = 'active' ORDER BY full_name").all(req.member.class_year)));

app.get('/api/board', memberAuth, activeOnly, (req, res) => {
  const y = req.member.class_year;
  const noms = db.prepare(`
    SELECT n.id, m.full_name AS nominee, b.full_name AS nominated_by,
      (SELECT COUNT(*) FROM vote v WHERE v.nomination_id = n.id) AS votes
    FROM nomination n JOIN member m ON m.id = n.nominee_id JOIN member b ON b.id = n.nominated_by
    WHERE n.class_year = ? ORDER BY votes DESC, n.id`).all(y);
  const mine = db.prepare('SELECT nomination_id FROM vote WHERE member_id = ? AND class_year = ?').get(req.member.id, y);
  const leader = db.prepare('SELECT m.full_name FROM leader l JOIN nomination n ON n.id = l.nomination_id JOIN member m ON m.id = n.nominee_id WHERE l.class_year = ?').get(y);
  res.json({ class_year: y, leader: leader?.full_name || null, my_vote: mine?.nomination_id || null, nominations: noms });
});

app.post('/api/nominations', memberAuth, activeOnly, (req, res) => {
  const nominee = db.prepare("SELECT id FROM member WHERE id = ? AND class_year = ? AND status = 'active'").get(Number(req.body.nominee_id), req.member.class_year);
  if (!nominee) return err(res, 400, 'Choose a classmate from your class');
  try {
    db.prepare('INSERT INTO nomination(class_year, nominee_id, nominated_by) VALUES (?,?,?)').run(req.member.class_year, nominee.id, req.member.id);
    res.json({ ok: true });
  } catch (e) { err(res, 409, 'Already nominated'); }
});

app.post('/api/votes', memberAuth, activeOnly, (req, res) => {
  const n = db.prepare('SELECT id FROM nomination WHERE id = ? AND class_year = ?').get(Number(req.body.nomination_id), req.member.class_year);
  if (!n) return err(res, 400, 'Invalid nomination');
  db.prepare('INSERT INTO vote(member_id, class_year, nomination_id) VALUES (?,?,?) ON CONFLICT(member_id, class_year) DO UPDATE SET nomination_id = excluded.nomination_id')
    .run(req.member.id, req.member.class_year, n.id);
  res.json({ ok: true });
});
app.delete('/api/votes', memberAuth, activeOnly, (req, res) => {
  db.prepare('DELETE FROM vote WHERE member_id = ? AND class_year = ?').run(req.member.id, req.member.class_year);
  res.json({ ok: true });
});

// ---------- admin API ----------
app.post('/api/admin/login', (req, res) => {
  if (limited(req)) return err(res, 429, 'Too many attempts, try later');
  const a = crypto.createHash('sha256').update(String(req.body.password || '')).digest();
  const b = crypto.createHash('sha256').update(ADMIN_PASSWORD).digest();
  if (!crypto.timingSafeEqual(a, b)) return err(res, 401, 'Wrong password');
  setCookie(res, 'admin', sign({ role: 'admin', exp: Date.now() + 12 * 3600e3 }), 12 * 3600);
  res.json({ ok: true });
});
app.post('/api/admin/logout', (q, res) => { setCookie(res, 'admin', '', 0); res.json({ ok: true }); });
app.get('/api/admin/session', adminAuth, (q, r) => r.json({ ok: true }));

app.get('/api/admin/summary', adminAuth, (q, res) => {
  const years = db.prepare('SELECT year FROM class_year ORDER BY year').all().map((x) => x.year);
  res.json(years.map((y) => ({
    year: y,
    active: db.prepare("SELECT COUNT(*) c FROM member WHERE class_year = ? AND status = 'active'").get(y).c,
    pending: db.prepare("SELECT COUNT(*) c FROM member WHERE class_year = ? AND status = 'pending'").get(y).c,
    leader_nomination: db.prepare('SELECT nomination_id FROM leader WHERE class_year = ?').get(y)?.nomination_id || null,
    nominations: db.prepare(`SELECT n.id, m.full_name AS nominee, b.full_name AS nominated_by,
        (SELECT COUNT(*) FROM vote v WHERE v.nomination_id = n.id) AS votes
      FROM nomination n JOIN member m ON m.id = n.nominee_id JOIN member b ON b.id = n.nominated_by
      WHERE n.class_year = ? ORDER BY votes DESC, n.id`).all(y),
  })));
});
app.get('/api/admin/members', adminAuth, (q, res) =>
  res.json(db.prepare('SELECT id, full_name, phone, class_year, status, created_at FROM member ORDER BY status = \'active\', class_year, full_name').all()));
app.post('/api/admin/members/:id/approve', adminAuth, (req, res) => {
  db.prepare("UPDATE member SET status = 'active' WHERE id = ?").run(Number(req.params.id)); res.json({ ok: true });
});
app.delete('/api/admin/members/:id', adminAuth, (req, res) => {
  db.prepare('DELETE FROM member WHERE id = ?').run(Number(req.params.id)); res.json({ ok: true });
});
app.post('/api/admin/leader', adminAuth, (req, res) => {
  const n = db.prepare('SELECT id, class_year FROM nomination WHERE id = ?').get(Number(req.body.nomination_id));
  if (!n) return err(res, 400, 'Invalid nomination');
  db.prepare('INSERT INTO leader(class_year, nomination_id) VALUES (?,?) ON CONFLICT(class_year) DO UPDATE SET nomination_id = excluded.nomination_id, confirmed_at = CURRENT_TIMESTAMP').run(n.class_year, n.id);
  res.json({ ok: true });
});
app.delete('/api/admin/leader/:year', adminAuth, (req, res) => {
  db.prepare('DELETE FROM leader WHERE class_year = ?').run(Number(req.params.year)); res.json({ ok: true });
});
app.delete('/api/admin/nominations/:id', adminAuth, (req, res) => {
  db.prepare('DELETE FROM nomination WHERE id = ?').run(Number(req.params.id)); res.json({ ok: true });
});
app.get('/api/admin/export.csv', adminAuth, (q, res) => {
  const rows = db.prepare(`SELECT l.class_year, m.full_name, m.phone FROM leader l
    JOIN nomination n ON n.id = l.nomination_id JOIN member m ON m.id = n.nominee_id ORDER BY l.class_year`).all();
  const esc = (v) => '"' + String(v).replace(/"/g, '""') + '"';
  res.type('text/csv').attachment('class-leaders.csv')
    .send(['class_year,full_name,phone', ...rows.map((r) => [r.class_year, esc(r.full_name), esc(r.phone)].join(','))].join('\n'));
});

app.listen(PORT, () => console.log('Running on http://localhost:' + PORT + '  (admin: /admin)'));
