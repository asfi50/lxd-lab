const express = require('express');
const { v4: uuidv4 } = require('uuid');
const cron = require('node-cron');
const db = require('../database');
const lxdService = require('../services/lxd');

const router = express.Router();
const BASE_PORT = 3389;

// In-memory store for active cron tasks
const activeCronTasks = {};

async function getNextAvailablePort() {
  const rows = await db.all('SELECT rdp_port FROM containers');
  const usedPorts = new Set(rows.map(r => r.rdp_port));
  let port = BASE_PORT;
  while (usedPorts.has(port)) port++;
  return port;
}

// Handler functions for cron execution
async function executeCreateContainer(payload) {
  const { image, baseName, username: customUsername, password: customPassword, profile } = payload;
  if (!image || !baseName) return;

  const id = uuidv4();
  const lxdName = `${baseName}-${id.split('-')[0]}`;
  
  try {
    const port = await getNextAvailablePort();
    const { username, password } = lxdService.launchContainer(image, lxdName, port, customUsername, customPassword, profile);
    
    await db.run(
      'INSERT INTO containers (id, lxd_name, rdp_port, username, password) VALUES (?, ?, ?, ?, ?)',
      [id, lxdName, port, username, password]
    );
    console.log(`Cron: Created container ${lxdName}`);
  } catch (err) {
    console.error(`Cron: Failed to create container - ${err.message}`);
  }
}

async function executeDeleteContainer(containerId, jobId) {
  if (!containerId) return;
  try {
    const container = await db.get('SELECT * FROM containers WHERE id = ?', [containerId]);
    if (!container) {
      console.warn(`Cron: Container ${containerId} not found, it may have already been deleted.`);
      return;
    }
    
    try {
      lxdService.deleteContainer(container.lxd_name);
    } catch (e) {
      console.warn(`Cron: LXD delete error: ${e.message}`);
    }
    
    await db.run('DELETE FROM containers WHERE id = ?', [containerId]);
    console.log(`Cron: Deleted container ${container.lxd_name}`);

    // Self-destruct the job if it's a one-time deletion task
    if (jobId) {
      if (activeCronTasks[jobId]) {
        activeCronTasks[jobId].stop();
        delete activeCronTasks[jobId];
      }
      await db.run('DELETE FROM jobs WHERE id = ?', [jobId]);
      console.log(`Cron: Auto-deleted one-time job ${jobId}`);
    }
  } catch (err) {
    console.error(`Cron: Failed to delete container - ${err.message}`);
  }
}

// Function to schedule a task in node-cron
function scheduleJob(job) {
  if (activeCronTasks[job.id]) {
    activeCronTasks[job.id].stop();
  }

  const payload = JSON.parse(job.payload);
  
  const task = cron.schedule(job.cron_expression, async () => {
    console.log(`Executing cron job ${job.id} (${job.type})`);
    if (job.type === 'create_container') {
      await executeCreateContainer(payload);
    } else if (job.type === 'delete_container') {
      await executeDeleteContainer(job.container_id, job.id);
    }
  });

  activeCronTasks[job.id] = task;
}

// Initialize all jobs from DB on startup
async function initJobs() {
  const jobs = await db.all('SELECT * FROM jobs');
  jobs.forEach(job => scheduleJob(job));
  console.log(`Loaded ${jobs.length} cron jobs`);
}

// Expose initialization function for app.js
router.initJobs = initJobs;

// Endpoints
router.get('/', async (req, res) => {
  try {
    let query = 'SELECT * FROM jobs ORDER BY created_at DESC';
    let params = [];
    if (req.query.containerId) {
      query = 'SELECT * FROM jobs WHERE container_id = ? ORDER BY created_at DESC';
      params = [req.query.containerId];
    }
    const jobs = await db.all(query, params);
    res.json(jobs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const job = await db.get('SELECT * FROM jobs WHERE id = ?', [req.params.id]);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    res.json(job);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/', async (req, res) => {
  const { cron: cron_expression, type, payload, container_id } = req.body;
  if (!cron_expression || !type || (type === 'create_container' && !payload) || (type === 'delete_container' && !container_id)) {
    return res.status(400).json({ error: 'Invalid parameters' });
  }

  if (!cron.validate(cron_expression)) {
    return res.status(400).json({ error: 'Invalid cron expression' });
  }

  const id = uuidv4();
  const payloadStr = payload ? JSON.stringify(payload) : '{}';

  try {
    await db.run(
      'INSERT INTO jobs (id, cron_expression, type, payload, container_id) VALUES (?, ?, ?, ?, ?)',
      [id, cron_expression, type, payloadStr, container_id || null]
    );

    if (container_id && type === 'delete_container') {
      // Optional: link it back to the container
      await db.run('UPDATE containers SET deletion_cron_job = ? WHERE id = ?', [id, container_id]);
    }

    const newJob = await db.get('SELECT * FROM jobs WHERE id = ?', [id]);
    scheduleJob(newJob);

    res.status(201).json(newJob);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/:id', async (req, res) => {
  const { cron: cron_expression } = req.body;
  
  if (!cron_expression || !cron.validate(cron_expression)) {
    return res.status(400).json({ error: 'Invalid cron expression' });
  }

  try {
    const job = await db.get('SELECT * FROM jobs WHERE id = ?', [req.params.id]);
    if (!job) return res.status(404).json({ error: 'Job not found' });

    await db.run('UPDATE jobs SET cron_expression = ? WHERE id = ?', [cron_expression, req.params.id]);
    
    const updatedJob = await db.get('SELECT * FROM jobs WHERE id = ?', [req.params.id]);
    scheduleJob(updatedJob);
    
    res.json(updatedJob);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const job = await db.get('SELECT * FROM jobs WHERE id = ?', [req.params.id]);
    if (!job) return res.status(404).json({ error: 'Job not found' });

    if (activeCronTasks[req.params.id]) {
      activeCronTasks[req.params.id].stop();
      delete activeCronTasks[req.params.id];
    }

    await db.run('DELETE FROM jobs WHERE id = ?', [req.params.id]);
    
    // Clear back-reference if it exists
    if (job.container_id) {
      await db.run('UPDATE containers SET deletion_cron_job = NULL WHERE deletion_cron_job = ?', [req.params.id]);
    }

    res.json({ success: true, message: 'Job deleted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
