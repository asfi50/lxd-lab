const express = require('express');
const { v4: uuidv4 } = require('uuid');
const db = require('../database');
const lxdService = require('../services/lxd');

const router = express.Router();
const BASE_PORT = 3389;

async function getNextAvailablePort() {
  const rows = await db.all('SELECT rdp_port FROM containers');
  const usedPorts = new Set(rows.map(r => r.rdp_port));
  let port = BASE_PORT;
  while (usedPorts.has(port)) {
    port++;
  }
  return port;
}

// List all containers
router.get('/', async (req, res) => {
  try {
    const containers = await db.all('SELECT * FROM containers ORDER BY created_at DESC');
    res.json(containers);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get single container by ID
router.get('/:id', async (req, res) => {
  try {
    const container = await db.get('SELECT * FROM containers WHERE id = ?', [req.params.id]);
    if (!container) return res.status(404).json({ error: 'Container not found' });
    res.json(container);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Create a new container
router.post('/', async (req, res) => {
  const { image, baseName, username: reqUsername, password: reqPassword, profile } = req.body;
  
  if (!image || !baseName) {
    return res.status(400).json({ error: 'image and baseName are required' });
  }

  const id = uuidv4();
  const lxdName = `${baseName}-${id.split('-')[0]}`; // Shortened UUID for cleaner names in LXD

  try {
    const port = await getNextAvailablePort();
    
    // Provision in LXD
    const { username, password } = lxdService.launchContainer(image, lxdName, port, reqUsername, reqPassword, profile);

    // Save to database
    await db.run(
      'INSERT INTO containers (id, lxd_name, rdp_port, username, password) VALUES (?, ?, ?, ?, ?)',
      [id, lxdName, port, username, password]
    );

    const newContainer = await db.get('SELECT * FROM containers WHERE id = ?', [id]);
    res.status(201).json(newContainer);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Delete a container
router.delete('/:id', async (req, res) => {
  try {
    const container = await db.get('SELECT * FROM containers WHERE id = ?', [req.params.id]);
    if (!container) return res.status(404).json({ error: 'Container not found' });

    // Delete in LXD
    try {
      lxdService.deleteContainer(container.lxd_name);
    } catch (lxdError) {
      console.warn(`Failed to delete LXD container ${container.lxd_name}, it might already be gone. Error: ${lxdError.message}`);
    }

    // Delete related cron jobs from database (cascade handles foreign keys, but we want to actually stop the cron tasks, handled in jobs.js ideally or here if we have a job manager)
    // For now, just delete from DB
    await db.run('DELETE FROM containers WHERE id = ?', [req.params.id]);
    
    res.json({ success: true, message: 'Container deleted' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
