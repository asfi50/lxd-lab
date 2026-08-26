const express = require('express');
const swaggerUi = require('swagger-ui-express');
const YAML = require('yamljs');
const path = require('path');
const jobsRouter = require('./routes/jobs');
const containersRouter = require('./routes/containers');
const imagesRouter = require('./routes/images');
const profilesRouter = require('./routes/profiles');

const app = express();
const PORT = process.env.PORT || 8081;
const API_KEY = process.env.API_KEY || '6sPPB3JIrZJuSg6qEkv4POiM8aqDPl8H';

app.use(express.json());

// Load Swagger document
const swaggerDocument = YAML.load(path.join(__dirname, 'swagger.yaml'));
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerDocument));

// Root Endpoint
app.get('/', (req, res) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ status: 'unauthenticated' });
  }
  const token = authHeader.split(' ')[1];
  if (token !== API_KEY) {
    return res.status(401).json({ status: 'unauthenticated' });
  }
  
  res.json({
    status: 'running',
    server_time: new Date().toISOString()
  });
});

// Authentication Middleware
function requireApiKey(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing or invalid Authorization header' });
  }
  const token = authHeader.split(' ')[1];
  if (token !== API_KEY) {
    return res.status(403).json({ error: 'Invalid API Key' });
  }
  next();
}

app.use('/api', requireApiKey);

// Mount routes
app.use('/api/containers', containersRouter);
app.use('/api/jobs', jobsRouter);
app.use('/api/images', imagesRouter);
app.use('/api/profiles', profilesRouter);

// Initialize jobs from database then start server
setTimeout(() => {
  jobsRouter.initJobs().then(() => {
    app.listen(PORT, () => {
      console.log(`LXD Headless API running at http://localhost:${PORT}`);
      console.log(`Swagger UI available at http://localhost:${PORT}/api-docs`);
    });
  }).catch(err => {
    console.error('Failed to initialize jobs', err);
    process.exit(1);
  });
}, 1000); // Small delay to let SQLite initialize properly
