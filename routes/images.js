const express = require('express');
const db = require('../database');
const lxdService = require('../services/lxd');

const router = express.Router();

// List all images
router.get('/', (req, res) => {
  try {
    const images = lxdService.getAvailableImages();
    res.json(images);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Create image from stopped container
router.post('/', async (req, res) => {
  const { containerId, alias } = req.body;
  if (!containerId || !alias) {
    return res.status(400).json({ error: 'containerId and alias are required' });
  }

  try {
    const container = await db.get('SELECT * FROM containers WHERE id = ?', [containerId]);
    if (!container) return res.status(404).json({ error: 'Container not found' });

    // Note: The container should be stopped in LXD before publishing. 
    // For simplicity, we just trigger publish here, assuming it's stopped, 
    // or we let lxc publish fail if it's running.
    lxdService.publishImage(container.lxd_name, alias);

    res.status(201).json({ success: true, message: `Image ${alias} published from ${container.lxd_name}` });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Delete image
router.delete('/:alias', (req, res) => {
  const { alias } = req.params;
  try {
    lxdService.deleteImage(alias);
    res.json({ success: true, message: `Image ${alias} deleted` });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
