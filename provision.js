#!/usr/bin/env node

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// ── Config ────────────────────────────────────────────────────────────────────
const SESSIONS_FILE = path.join(__dirname, 'sessions.json');
const BASE_PORT = 3389;

// ── Helpers ───────────────────────────────────────────────────────────────────

function randomPassword(length = 4) {
  const chars = 'abcdefghijkmnpqrstuvwxyz0123456789';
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

function getArgs() {
  const args = process.argv.slice(2);
  const parsed = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--')) {
      parsed[args[i].slice(2)] = args[i + 1];
      i++;
    }
  }
  return parsed;
}

// ── Commands ──────────────────────────────────────────────────────────────────

function provision(args) {
  const { image, lab, students, duration } = args;

  if (!image || !lab || !students || !duration) {
    console.error('Usage: node provision.js provision --image <image> --lab <name> --students <count> --duration <hours>');
    process.exit(1);
  }

  const studentCount = parseInt(students);
  const durationHours = parseFloat(duration);
  const sessions = loadSessions();
  const usedPorts = getUsedPorts(sessions);
  const newSessions = [];
  const expiry = new Date(Date.now() + durationHours * 60 * 60 * 1000).toISOString();

  console.log(`\nProvisioning ${studentCount} container(s) from image [${image}]...\n`);

  for (let i = 1; i <= studentCount; i++) {
    const containerName = `${lab}-${Date.now()}-${i}`;
    const port = nextAvailablePort(usedPorts);
    usedPorts.add(port);
    const username = `student${i}`;
    const password = randomPassword();

    try {
      // Launch container
      console.log(`[${i}] Launching ${containerName}...`);
      run(`lxc launch ${image} ${containerName}`);

      // Wait for container to be ready
      execSync('sleep 3');

      // Create user with password
      run(`lxc exec ${containerName} -- bash -c "id ${username} &>/dev/null || adduser --disabled-password --gecos '' ${username}"`);
      run(`lxc exec ${containerName} -- bash -c "echo '${username}:${password}' | chpasswd"`);
      run(`lxc exec ${containerName} -- bash -c "usermod -aG sudo ${username}"`);

      // Set xsession for the user
      run(`lxc exec ${containerName} -- bash -c "echo 'startxfce4' > /home/${username}/.xsession && chown ${username}:${username} /home/${username}/.xsession"`);

      // Add RDP proxy
      run(`lxc config device add ${containerName} rdp proxy listen=tcp:0.0.0.0:${port} connect=tcp:127.0.0.1:3389`);

      // Schedule auto-delete
      const deleteAt = Math.floor(Date.now() / 1000) + durationHours * 3600;
      run(`echo "lxc delete --force ${containerName}" | at now + ${Math.round(durationHours * 60)} minutes`);

      const session = { containerName, port, username, password, expiry, lab, image };
      newSessions.push(session);
      sessions.push(session);

      console.log(`[${i}] ✓ ${containerName} ready`);
    } catch (err) {
      console.error(`[${i}] ✗ Failed: ${err.message}`);
    }
  }

  saveSessions(sessions);

  // Print summary table
  console.log('\n' + '─'.repeat(70));
  console.log('LAB SESSION CREATED');
  console.log('─'.repeat(70));
  console.log(`${'#'.padEnd(4)} ${'Container'.padEnd(30)} ${'Port'.padEnd(8)} ${'User'.padEnd(12)} Password`);
  console.log('─'.repeat(70));
  newSessions.forEach((s, idx) => {
    console.log(`${String(idx + 1).padEnd(4)} ${s.containerName.padEnd(30)} ${String(s.port).padEnd(8)} ${s.username.padEnd(12)} ${s.password}`);
  });
  console.log('─'.repeat(70));
  console.log(`Auto-delete in ${durationHours} hour(s) at ${new Date(expiry).toLocaleString()}`);
  console.log('─'.repeat(70) + '\n');
}

function list() {
  const sessions = loadSessions();
  if (sessions.length === 0) {
    console.log('No active sessions.');
    return;
  }
  console.log('\n' + '─'.repeat(80));
  console.log('ACTIVE SESSIONS');
  console.log('─'.repeat(80));
  console.log(`${'Container'.padEnd(32)} ${'Port'.padEnd(8)} ${'User'.padEnd(12)} ${'Expires'.padEnd(25)} Password`);
  console.log('─'.repeat(80));
  sessions.forEach(s => {
    console.log(`${s.containerName.padEnd(32)} ${String(s.port).padEnd(8)} ${s.username.padEnd(12)} ${new Date(s.expiry).toLocaleString().padEnd(25)} ${s.password}`);
  });
  console.log('─'.repeat(80) + '\n');
}

function deleteSession(args) {
  const { name } = args;
  if (!name) {
    console.error('Usage: node provision.js delete --name <container-name>');
    process.exit(1);
  }
  try {
    run(`lxc delete --force ${name}`);
    const sessions = loadSessions().filter(s => s.containerName !== name);
    saveSessions(sessions);
    console.log(`✓ Deleted ${name}`);
  } catch (err) {
    console.error(`Failed to delete: ${err.message}`);
  }
}

function cleanup() {
  const sessions = loadSessions();
  const now = new Date();
  const expired = sessions.filter(s => new Date(s.expiry) < now);
  const active = sessions.filter(s => new Date(s.expiry) >= now);

  expired.forEach(s => {
    try {
      run(`lxc delete --force ${s.containerName}`);
      console.log(`✓ Cleaned up expired: ${s.containerName}`);
    } catch (e) {
      console.error(`✗ Failed to clean ${s.containerName}: ${e.message}`);
    }
  });

  saveSessions(active);
  console.log(`Cleanup done. Removed ${expired.length} expired session(s).`);
}

// ── Main ──────────────────────────────────────────────────────────────────────

const command = process.argv[2];
const args = getArgs();

switch (command) {
  case 'provision': provision(args); break;
  case 'list':      list(); break;
  case 'delete':    deleteSession(args); break;
  case 'cleanup':   cleanup(); break;
  default:
    console.log(`
Usage:
  node provision.js provision --image <image> --lab <name> --students <count> --duration <hours>
  node provision.js list
  node provision.js delete --name <container-name>
  node provision.js cleanup
    `);
}
