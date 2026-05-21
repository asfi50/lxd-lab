const express = require('express');
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const session = require('express-session');

const app = express();
const PORT = 8080;

// ── Config ────────────────────────────────────────────────────────────────────
const ADMIN_PASSWORD = '123456'; // change this
const SESSIONS_FILE = path.join(__dirname, 'sessions.json');
const BASE_PORT = 3389;

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(session({
  secret: 'lxd-lab-secret-key',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 8 * 60 * 60 * 1000 } // 8 hours
}));

function requireAuth(req, res, next) {
  if (req.session.authenticated) return next();
  res.redirect('/login.html');
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function randomPassword(length = 8) {
  const chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

function run(cmd) {
  return execSync(cmd, { encoding: 'utf8' }).trim();
}

function loadSessions() {
  if (!fs.existsSync(SESSIONS_FILE)) return [];
  return JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
}

function saveSessions(sessions) {
  fs.writeFileSync(SESSIONS_FILE, JSON.stringify(sessions, null, 2));
}

function getUsedPorts(sessions) {
  return new Set(sessions.map(s => s.port));
}

function nextAvailablePort(usedPorts) {
  let port = BASE_PORT;
  while (usedPorts.has(port)) port++;
  return port;
}

function getAvailableImages() {
  try {
    const output = run('lxc image list --format json');
    const images = JSON.parse(output);
    return images.map(img => ({
      fingerprint: img.fingerprint.slice(0, 12),
      aliases: img.aliases.map(a => a.name).join(', ') || img.fingerprint.slice(0, 12),
      size: (img.size / 1024 / 1024).toFixed(0) + ' MB',
      type: img.type
    }));
  } catch (e) {
    return [];
  }
}

// ── Auth Routes ───────────────────────────────────────────────────────────────
app.post('/api/login', (req, res) => {
  const { password } = req.body;
  if (password === ADMIN_PASSWORD) {
    req.session.authenticated = true;
    res.json({ success: true });
  } else {
    res.status(401).json({ success: false, message: 'Wrong password' });
  }
});

app.post('/api/logout', (req, res) => {
  req.session.destroy();
  res.json({ success: true });
});

// ── API Routes ────────────────────────────────────────────────────────────────
app.get('/api/sessions', requireAuth, (req, res) => {
  const sessions = loadSessions();
  res.json(sessions);
});

app.get('/api/images', requireAuth, (req, res) => {
  res.json(getAvailableImages());
});

app.post('/api/provision', requireAuth, (req, res) => {
  const { image, lab, students, duration } = req.body;

  if (!image || !lab || !students || !duration) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  const studentCount = parseInt(students);
  const durationHours = parseFloat(duration);
  const sessions = loadSessions();
  const usedPorts = getUsedPorts(sessions);
  const newSessions = [];
  const expiry = new Date(Date.now() + durationHours * 60 * 60 * 1000).toISOString();
  const errors = [];

  for (let i = 1; i <= studentCount; i++) {
    const containerName = `${lab}-${Date.now()}-${i}`;
    const port = nextAvailablePort(usedPorts);
    usedPorts.add(port);
    const username = `student${i}`;
    const password = randomPassword();

    try {
      run(`lxc launch ${image} ${containerName}`);
      execSync('sleep 3');
      run(`lxc exec ${containerName} -- bash -c "id ${username} &>/dev/null || adduser --disabled-password --gecos '' ${username}"`);
      run(`lxc exec ${containerName} -- bash -c "echo '${username}:${password}' | chpasswd"`);
      run(`lxc exec ${containerName} -- bash -c "usermod -aG sudo ${username}"`);
      run(`lxc exec ${containerName} -- bash -c "echo 'startxfce4' > /home/${username}/.xsession && chown ${username}:${username} /home/${username}/.xsession"`);
      run(`lxc config device add ${containerName} rdp proxy listen=tcp:0.0.0.0:${port} connect=tcp:127.0.0.1:3389`);
      run(`echo "lxc delete --force ${containerName}" | at now + ${Math.round(durationHours * 60)} minutes`);

      const session = { containerName, port, username, password, expiry, lab, image };
      newSessions.push(session);
      sessions.push(session);
    } catch (err) {
      errors.push(`${containerName}: ${err.message}`);
    }
  }

  saveSessions(sessions);
  res.json({ created: newSessions, errors });
});

app.delete('/api/sessions/:name', requireAuth, (req, res) => {
  const { name } = req.params;
  try {
    run(`lxc delete --force ${name}`);
    const sessions = loadSessions().filter(s => s.containerName !== name);
    saveSessions(sessions);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/cleanup', requireAuth, (req, res) => {
  const sessions = loadSessions();
  const now = new Date();
  const expired = sessions.filter(s => new Date(s.expiry) < now);
  const active = sessions.filter(s => new Date(s.expiry) >= now);

  const removed = [];
  expired.forEach(s => {
    try {
      run(`lxc delete --force ${s.containerName}`);
      removed.push(s.containerName);
    } catch (e) {}
  });

  saveSessions(active);
  res.json({ removed });
});

// ── Start ─────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`Lab Admin UI running at http://localhost:${PORT}`);
});
