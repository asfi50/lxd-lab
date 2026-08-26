const express = require('express');
const lxdService = require('../services/lxd');
const YAML = require('yamljs');

const router = express.Router();

// List all profiles
router.get('/', (req, res) => {
  try {
    const profiles = lxdService.getProfiles();
    res.json(profiles);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get a specific profile
router.get('/:name', (req, res) => {
  const { name } = req.params;
  try {
    const profileRaw = lxdService.getProfile(name);
    // Parse YAML to JSON for the API response
    const profileJson = YAML.parse(profileRaw);
    res.json(profileJson);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Create a new profile
router.post('/', (req, res) => {
  const { name, description } = req.body;
  if (!name) {
    return res.status(400).json({ error: 'name is required' });
  }

  try {
    lxdService.createProfile(name, description);
    res.status(201).json({ success: true, message: `Profile ${name} created` });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Update an existing profile
router.put('/:name', (req, res) => {
  const { name } = req.params;
  const configObj = req.body; // Expects a full profile JSON object

  if (!configObj || typeof configObj !== 'object') {
    return res.status(400).json({ error: 'Invalid profile configuration body' });
  }

  try {
    lxdService.updateProfile(name, configObj);
    res.json({ success: true, message: `Profile ${name} updated` });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Delete a profile
router.delete('/:name', (req, res) => {
  const { name } = req.params;
  try {
    lxdService.deleteProfile(name);
    res.json({ success: true, message: `Profile ${name} deleted` });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
