const express = require('express');
const Database = require('better-sqlite3');
const path = require('path');
const crypto = require('crypto');

const app = express();
const db = new Database('attendance.db');

app.use(express.json());
app.use('/static', express.static(path.join(__dirname, 'static')));

// ── In-memory sessions ────────────────────────────────────────────────────────
const sessions = new Map();

function generateToken() {
  return crypto.randomBytes(24).toString('hex');
}

// ── Schema ────────────────────────────────────────────────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id TEXT UNIQUE NOT NULL,
    name        TEXT NOT NULL,
    email       TEXT UNIQUE NOT NULL,
    password    TEXT NOT NULL,
    role        TEXT DEFAULT 'employee',
    department  TEXT,
    position    TEXT,
    phone       TEXT,
    join_date   TEXT,
    is_active   INTEGER DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS attendance (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id   INTEGER NOT NULL,
    date      TEXT NOT NULL,
    clock_in  TEXT,
    clock_out TEXT,
    status    TEXT DEFAULT 'present',
    UNIQUE(user_id, date)
  );

  CREATE TABLE IF NOT EXISTS leave_requests (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL,
    type        TEXT NOT NULL,
    start_date  TEXT NOT NULL,
    end_date    TEXT NOT NULL,
    reason      TEXT,
    status      TEXT DEFAULT 'pending',
    reviewed_by INTEGER,
    reviewed_at TEXT,
    created_at  TEXT DEFAULT CURRENT_TIMESTAMP
  );
`);

// ── Auth Middleware ───────────────────────────────────────────────────────────
function auth(req, res, next) {
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token || !sessions.has(token)) return res.status(401).json({ error: 'Unauthorized' });
  req.user = sessions.get(token);
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'Forbidden' });
    next();
  };
}

// ── Root ──────────────────────────────────────────────────────────────────────
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'static', 'index.html')));

// ── Auth ──────────────────────────────────────────────────────────────────────
app.post('/api/login', (req, res) => {
  const { email, password } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE email = ? AND is_active = 1').get(email);
  if (!user || user.password !== password)
    return res.status(401).json({ error: 'Email or password is incorrect.' });
  const token = generateToken();
  const session = { id: user.id, name: user.name, role: user.role, department: user.department, employee_id: user.employee_id };
  sessions.set(token, session);
  res.json({ token, user: session });
});

app.post('/api/logout', auth, (req, res) => {
  sessions.delete(req.headers.authorization?.replace('Bearer ', ''));
  res.json({ ok: true });
});

app.get('/api/me', auth, (req, res) => {
  res.json(db.prepare('SELECT id,employee_id,name,email,role,department,position,phone,join_date FROM users WHERE id=?').get(req.user.id));
});

// ── Dashboard ─────────────────────────────────────────────────────────────────
app.get('/api/dashboard', auth, (req, res) => {
  const today = new Date().toISOString().slice(0, 10);

  if (req.user.role === 'employee') {
    const todayAtt = db.prepare('SELECT * FROM attendance WHERE user_id=? AND date=?').get(req.user.id, today);
    const weekStart = (() => {
      const d = new Date(today); d.setDate(d.getDate() - d.getDay() + 1); return d.toISOString().slice(0, 10);
    })();
    const week = db.prepare(`
      SELECT
        COUNT(*) as days,
        COUNT(CASE WHEN status='present' THEN 1 END) as on_time,
        COUNT(CASE WHEN status='late' THEN 1 END) as late
      FROM attendance WHERE user_id=? AND date>=?
    `).get(req.user.id, weekStart);
    const year = today.slice(0, 4);
    const usedDays = db.prepare(`
      SELECT COALESCE(SUM(julianday(end_date)-julianday(start_date)+1),0) as d
      FROM leave_requests WHERE user_id=? AND type='annual' AND status='approved' AND start_date>=?
    `).get(req.user.id, `${year}-01-01`).d;
    const pendingLeave = db.prepare("SELECT COUNT(*) as c FROM leave_requests WHERE user_id=? AND status='pending'").get(req.user.id).c;
    return res.json({ role: 'employee', today_att: todayAtt || null, week, leave_balance: 14 - Math.round(usedDays), pending_leave: pendingLeave });
  }

  if (req.user.role === 'manager') {
    const dept = req.user.department;
    const empIds = db.prepare("SELECT id FROM users WHERE department=? AND role='employee' AND is_active=1").all(dept).map(e => e.id);
    if (!empIds.length) return res.json({ role: 'manager', today: { total: 0, present: 0, late: 0, on_leave: 0, absent: 0 }, pending_leave: 0 });
    const ph = empIds.map(() => '?').join(',');
    const present  = db.prepare(`SELECT COUNT(*) as c FROM attendance WHERE user_id IN (${ph}) AND date=?`).get(...empIds, today).c;
    const late     = db.prepare(`SELECT COUNT(*) as c FROM attendance WHERE user_id IN (${ph}) AND date=? AND status='late'`).get(...empIds, today).c;
    const onLeave  = db.prepare(`SELECT COUNT(DISTINCT user_id) as c FROM leave_requests WHERE user_id IN (${ph}) AND status='approved' AND start_date<=? AND end_date>=?`).get(...empIds, today, today).c;
    const pending  = db.prepare(`SELECT COUNT(*) as c FROM leave_requests l JOIN users u ON l.user_id=u.id WHERE u.department=? AND l.status='pending'`).get(dept).c;
    return res.json({ role: 'manager', department: dept, today: { total: empIds.length, present, late, on_leave: onLeave, absent: empIds.length - present - onLeave }, pending_leave: pending });
  }

  // HR
  const total   = db.prepare("SELECT COUNT(*) as c FROM users WHERE is_active=1 AND role='employee'").get().c;
  const present = db.prepare("SELECT COUNT(*) as c FROM attendance WHERE date=?").get(today).c;
  const late    = db.prepare("SELECT COUNT(*) as c FROM attendance WHERE date=? AND status='late'").get(today).c;
  const onLeave = db.prepare("SELECT COUNT(DISTINCT user_id) as c FROM leave_requests WHERE status='approved' AND start_date<=? AND end_date>=?").get(today, today).c;
  const pending = db.prepare("SELECT COUNT(*) as c FROM leave_requests WHERE status='pending'").get().c;
  const recent  = db.prepare(`
    SELECT a.*, u.name, u.department, u.employee_id
    FROM attendance a JOIN users u ON a.user_id=u.id
    WHERE a.date=? ORDER BY a.clock_in DESC LIMIT 10
  `).all(today);
  res.json({ role: 'hr', today: { total, present, late, on_leave: onLeave, absent: total - present - onLeave }, pending_leave: pending, recent });
});

// ── Employees ─────────────────────────────────────────────────────────────────
app.get('/api/employees', auth, requireRole('hr', 'manager'), (req, res) => {
  const { department } = req.query;
  const base = 'SELECT id,employee_id,name,email,role,department,position,phone,join_date,is_active FROM users';
  if (department) return res.json(db.prepare(`${base} WHERE department=? ORDER BY name`).all(department));
  res.json(db.prepare(`${base} ORDER BY name`).all());
});

app.post('/api/employees', auth, requireRole('hr'), (req, res) => {
  const { employee_id, name, email, password, role, department, position, phone, join_date } = req.body;
  try {
    const info = db.prepare('INSERT INTO users (employee_id,name,email,password,role,department,position,phone,join_date) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(employee_id, name, email, password || 'pass123', role || 'employee', department, position, phone, join_date);
    res.status(201).json(db.prepare('SELECT id,employee_id,name,email,role,department,position,phone,join_date,is_active FROM users WHERE id=?').get(info.lastInsertRowid));
  } catch (e) { res.status(400).json({ error: e.message }); }
});

app.put('/api/employees/:id', auth, requireRole('hr'), (req, res) => {
  const { name, email, role, department, position, phone, join_date, is_active } = req.body;
  db.prepare('UPDATE users SET name=?,email=?,role=?,department=?,position=?,phone=?,join_date=?,is_active=? WHERE id=?')
    .run(name, email, role, department, position, phone, join_date, is_active ?? 1, req.params.id);
  res.json(db.prepare('SELECT id,employee_id,name,email,role,department,position,phone,join_date,is_active FROM users WHERE id=?').get(req.params.id));
});

app.delete('/api/employees/:id', auth, requireRole('hr'), (req, res) => {
  if (parseInt(req.params.id) === req.user.id) return res.status(400).json({ error: 'Cannot deactivate yourself.' });
  db.prepare('UPDATE users SET is_active=0 WHERE id=?').run(req.params.id);
  res.json({ message: 'Deactivated' });
});

// ── Attendance ────────────────────────────────────────────────────────────────
app.get('/api/attendance', auth, (req, res) => {
  const { date, department, month, year } = req.query;
  let q = 'SELECT a.*,u.name,u.department,u.employee_id,u.position FROM attendance a JOIN users u ON a.user_id=u.id WHERE 1=1';
  const p = [];
  if (req.user.role === 'employee') { q += ' AND a.user_id=?'; p.push(req.user.id); }
  else if (req.user.role === 'manager') { q += ' AND u.department=?'; p.push(req.user.department); }
  else if (department) { q += ' AND u.department=?'; p.push(department); }
  if (date) { q += ' AND a.date=?'; p.push(date); }
  if (month && year) { q += ' AND a.date LIKE ?'; p.push(`${year}-${String(month).padStart(2,'0')}%`); }
  q += ' ORDER BY a.date DESC, a.clock_in DESC';
  res.json(db.prepare(q).all(...p));
});

app.post('/api/attendance/clockin', auth, (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const now = new Date().toTimeString().slice(0, 8);
  if (db.prepare('SELECT id FROM attendance WHERE user_id=? AND date=?').get(req.user.id, today))
    return res.status(400).json({ error: 'Already clocked in today.' });
  const [h, m] = now.split(':').map(Number);
  const status = (h * 60 + m) > (9 * 60 + 15) ? 'late' : 'present';
  const info = db.prepare('INSERT INTO attendance (user_id,date,clock_in,status) VALUES (?,?,?,?)').run(req.user.id, today, now, status);
  res.status(201).json(db.prepare('SELECT * FROM attendance WHERE id=?').get(info.lastInsertRowid));
});

app.post('/api/attendance/clockout', auth, (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const now = new Date().toTimeString().slice(0, 8);
  const rec = db.prepare('SELECT * FROM attendance WHERE user_id=? AND date=?').get(req.user.id, today);
  if (!rec) return res.status(400).json({ error: 'You have not clocked in today.' });
  if (rec.clock_out) return res.status(400).json({ error: 'Already clocked out.' });
  db.prepare('UPDATE attendance SET clock_out=? WHERE id=?').run(now, rec.id);
  res.json(db.prepare('SELECT * FROM attendance WHERE id=?').get(rec.id));
});

// ── Leave ─────────────────────────────────────────────────────────────────────
app.get('/api/leave', auth, (req, res) => {
  const { status } = req.query;
  if (req.user.role === 'employee')
    return res.json(db.prepare('SELECT * FROM leave_requests WHERE user_id=? ORDER BY created_at DESC').all(req.user.id));
  let q = 'SELECT l.*,u.name,u.employee_id,u.department FROM leave_requests l JOIN users u ON l.user_id=u.id WHERE 1=1';
  const p = [];
  if (req.user.role === 'manager') { q += ' AND u.department=?'; p.push(req.user.department); }
  if (status) { q += ' AND l.status=?'; p.push(status); }
  q += ' ORDER BY l.created_at DESC';
  res.json(db.prepare(q).all(...p));
});

app.post('/api/leave', auth, (req, res) => {
  const { type, start_date, end_date, reason } = req.body;
  const info = db.prepare('INSERT INTO leave_requests (user_id,type,start_date,end_date,reason) VALUES (?,?,?,?,?)').run(req.user.id, type, start_date, end_date, reason);
  res.status(201).json(db.prepare('SELECT * FROM leave_requests WHERE id=?').get(info.lastInsertRowid));
});

app.put('/api/leave/:id', auth, requireRole('hr', 'manager'), (req, res) => {
  const { status } = req.body;
  db.prepare('UPDATE leave_requests SET status=?,reviewed_by=?,reviewed_at=? WHERE id=?').run(status, req.user.id, new Date().toISOString(), req.params.id);
  res.json(db.prepare('SELECT l.*,u.name,u.employee_id,u.department FROM leave_requests l JOIN users u ON l.user_id=u.id WHERE l.id=?').get(req.params.id));
});

// ── Seed ──────────────────────────────────────────────────────────────────────
app.post('/api/seed', (req, res) => {
  db.prepare('DELETE FROM leave_requests').run();
  db.prepare('DELETE FROM attendance').run();
  db.prepare('DELETE FROM users').run();

  const usersData = [
    ['EMP-000', 'Admin HR',          'admin@company.com',   'admin123', 'hr',       'HR',         'HR Manager',           '011-1000000', '2020-01-15'],
    ['EMP-001', 'Sarah Abdullah',    'sarah@company.com',   'pass123',  'manager',  'IT',         'IT Manager',           '011-2000001', '2020-03-10'],
    ['EMP-002', 'Budi Santoso',      'budi@company.com',    'pass123',  'manager',  'Operations', 'Operations Manager',   '011-3000002', '2020-06-01'],
    ['EMP-003', 'Ahmad Zulkifli',    'ahmad@company.com',   'pass123',  'employee', 'IT',         'Software Developer',   '011-4000003', '2021-01-10'],
    ['EMP-004', 'Nurul Ain Yusof',   'nurul@company.com',   'pass123',  'employee', 'IT',         'UI/UX Designer',       '011-5000004', '2021-04-20'],
    ['EMP-005', 'Tan Wei Ming',      'weiming@company.com', 'pass123',  'employee', 'IT',         'Backend Developer',    '011-6000005', '2022-02-14'],
    ['EMP-006', 'Rajesh Kumar',      'rajesh@company.com',  'pass123',  'employee', 'Operations', 'Field Engineer',       '011-7000006', '2021-07-05'],
    ['EMP-007', 'Fatimah Hassan',    'fatimah@company.com', 'pass123',  'employee', 'Operations', 'Operations Analyst',   '011-8000007', '2022-09-01'],
    ['EMP-008', 'Lim Siew Ling',     'lim@company.com',     'pass123',  'employee', 'Finance',    'Financial Analyst',    '011-9000008', '2020-11-20'],
    ['EMP-009', 'Abdul Hakim Malik', 'hakim@company.com',   'pass123',  'employee', 'Finance',    'Accountant',           '011-0000009', '2023-03-01'],
    ['EMP-010', 'Diana Putri',       'diana@company.com',   'pass123',  'employee', 'HR',         'HR Executive',         '011-1100010', '2022-05-15'],
  ];

  const insUser = db.prepare('INSERT INTO users (employee_id,name,email,password,role,department,position,phone,join_date) VALUES (?,?,?,?,?,?,?,?,?)');
  usersData.forEach(u => insUser.run(...u));

  // Past 12 working days
  const workdays = [];
  const d = new Date(); d.setDate(d.getDate() - 1);
  while (workdays.length < 12) {
    if (d.getDay() !== 0 && d.getDay() !== 6) workdays.push(d.toISOString().slice(0, 10));
    d.setDate(d.getDate() - 1);
  }

  const employees = db.prepare("SELECT id FROM users WHERE role='employee' ORDER BY id").all();
  const insAtt = db.prepare('INSERT OR IGNORE INTO attendance (user_id,date,clock_in,clock_out,status) VALUES (?,?,?,?,?)');

  // Deterministic patterns per employee
  const patterns = [
    { ci: '08:52', co: '17:30', s: 'present' },
    { ci: '09:01', co: '18:05', s: 'present' },
    { ci: '08:45', co: '17:15', s: 'present' },
    { ci: '09:22', co: '17:50', s: 'late' },
    { ci: '09:35', co: '18:10', s: 'late' },
    { ci: '08:58', co: '17:00', s: 'present' },
    { ci: '09:10', co: '17:45', s: 'present' },
  ];

  employees.forEach((emp, ei) => {
    workdays.forEach((date, di) => {
      // ~88% attendance, deterministic: absent if (ei*7 + di*3) % 10 === 0
      if ((ei * 7 + di * 3) % 10 !== 0) {
        const p = patterns[(ei + di) % patterns.length];
        insAtt.run(emp.id, date, p.ci, p.co, p.s);
      }
    });
  });

  // Leave requests
  const leaveData = [
    [0, 'annual',    '2026-04-15', '2026-04-17', 'Family vacation to Langkawi',    'pending'],
    [1, 'sick',      '2026-04-08', '2026-04-08', 'Fever and flu — saw a doctor',   'approved'],
    [2, 'emergency', '2026-04-07', '2026-04-07', 'Family emergency',               'approved'],
    [3, 'annual',    '2026-04-20', '2026-04-24', 'Annual leave — travel abroad',   'pending'],
    [4, 'sick',      '2026-04-09', '2026-04-09', 'Medical appointment',            'pending'],
    [5, 'annual',    '2026-03-24', '2026-03-25', 'Personal matters',               'approved'],
    [6, 'annual',    '2026-04-22', '2026-04-22', 'Personal day off',               'pending'],
    [7, 'sick',      '2026-04-06', '2026-04-06', 'Not feeling well',               'approved'],
  ];

  const insLeave = db.prepare('INSERT INTO leave_requests (user_id,type,start_date,end_date,reason,status) VALUES (?,?,?,?,?,?)');
  leaveData.forEach(([ei, type, s, e, reason, status]) => {
    if (ei < employees.length) insLeave.run(employees[ei].id, type, s, e, reason, status);
  });

  res.json({ message: 'Sample data loaded', users: usersData.length, workdays: workdays.length, leave: leaveData.length });
});

// ── Start ─────────────────────────────────────────────────────────────────────
const PORT = 3001;
app.listen(PORT, () => {
  console.log(`\n  Employee Attendance System`);
  console.log(`  Running at: http://localhost:${PORT}\n`);
  console.log(`  Login accounts (after loading sample data):`);
  console.log(`  HR Admin  : admin@company.com  / admin123`);
  console.log(`  Manager   : sarah@company.com  / pass123`);
  console.log(`  Employee  : ahmad@company.com  / pass123\n`);
});
