require('dotenv').config();

const express = require('express');
const helmet  = require('helmet');
const path    = require('path');
const fs      = require('fs');

const db = require('./database');
const {
  upload,
  buildCors,
  requireApiKey,
  requireDashboardAuth,
  rateLimit
} = require('./middleware');

const app  = express();
const PORT = process.env.PORT || 3000;

// ── Security & parsing ─────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: false  // dashboard uses inline scripts
}));
app.use(buildCors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Trust Railway's proxy for correct IP forwarding
app.set('trust proxy', 1);

// ── Health check (public) ──────────────────────────────────
app.get('/', (req, res) => {
  res.json({
    service: 'RoadSense API',
    version: '1.0.0',
    status: 'ok',
    time: new Date().toISOString()
  });
});

// ══════════════════════════════════════════════════════════
//  POST /api/upload
//  Public — receives ride CSV + metadata from the phone
// ══════════════════════════════════════════════════════════
app.post(
  '/api/upload',
  rateLimit,
  upload.single('csvFile'),
  (req, res) => {
    try {
      const {
        riderId, timestamp, deviceModel, os,
        sampleCount, windowCount, rideDuration, labelCounts
      } = req.body;

      if (!riderId || !timestamp) {
        return res.status(400).json({ error: 'riderId and timestamp are required' });
      }

      if (!req.file) {
        return res.status(400).json({ error: 'csvFile is required' });
      }

      const rideId = db.insertRide({
        rider_id:      riderId,
        timestamp:     timestamp,
        device_model:  deviceModel  || null,
        os:            os           || null,
        sample_count:  parseInt(sampleCount)  || 0,
        window_count:  parseInt(windowCount)  || 0,
        ride_duration: parseInt(rideDuration) || 0,
        label_counts:  labelCounts  || null,
        csv_filename:  req.file.filename
      });

      console.log(`[UPLOAD] ride #${rideId} from ${riderId.substring(0,8)} — ${sampleCount} samples`);

      res.json({ success: true, rideId });

    } catch (err) {
      console.error('[UPLOAD ERROR]', err);
      res.status(500).json({ error: 'Server error during upload' });
    }
  }
);

// ══════════════════════════════════════════════════════════
//  GET /api/rides
//  Protected — returns all rides as JSON for the dashboard
// ══════════════════════════════════════════════════════════
app.get('/api/rides', requireApiKey, (req, res) => {
  try {
    const limit  = parseInt(req.query.limit)  || 100;
    const offset = parseInt(req.query.offset) || 0;
    const rides  = db.getRidesPaginated(limit, offset);
    res.json({ rides, count: rides.length, limit, offset });
  } catch (err) {
    console.error('[RIDES ERROR]', err);
    res.status(500).json({ error: 'Failed to fetch rides' });
  }
});

// ══════════════════════════════════════════════════════════
//  GET /api/rides/:id/csv
//  Protected — streams CSV file for a specific ride
// ══════════════════════════════════════════════════════════
app.get('/api/rides/:id/csv', requireApiKey, (req, res) => {
  try {
    const ride = db.getRideById(parseInt(req.params.id));
    if (!ride) return res.status(404).json({ error: 'Ride not found' });

    const filePath = path.join(__dirname, 'uploads', ride.csv_filename);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'CSV file not found on disk' });
    }

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${ride.csv_filename}"`);
    fs.createReadStream(filePath).pipe(res);

  } catch (err) {
    console.error('[CSV ERROR]', err);
    res.status(500).json({ error: 'Failed to stream CSV' });
  }
});

// ══════════════════════════════════════════════════════════
//  GET /api/stats
//  Protected — aggregate stats for the dashboard
// ══════════════════════════════════════════════════════════
app.get('/api/stats', requireApiKey, (req, res) => {
  try {
    const stats = db.getStats();
    res.json(stats);
  } catch (err) {
    console.error('[STATS ERROR]', err);
    res.status(500).json({ error: 'Failed to fetch stats' });
  }
});

// ══════════════════════════════════════════════════════════
//  GET /api/mapdata
//  Protected — returns GPS + label data from all rides for
//  the global road condition map on the dashboard
// ══════════════════════════════════════════════════════════
app.get('/api/mapdata', requireApiKey, (req, res) => {
  try {
    const rides     = db.getAllRides();
    const uploadsDir = path.join(__dirname, 'uploads');
    const points    = [];

    // Limit to last 200 rides to keep response fast
    const recent = rides.slice(0, 200);

    for (const ride of recent) {
      const filePath = path.join(uploadsDir, ride.csv_filename);
      if (!fs.existsSync(filePath)) continue;

      try {
        const content = fs.readFileSync(filePath, 'utf8');
        const lines   = content.split('\n').slice(1); // skip header

        // Sample every 10th row to keep payload manageable
        lines.forEach((line, i) => {
          if (i % 10 !== 0) return;
          const cols = line.split(',');
          if (cols.length < 14) return;
          const lat   = parseFloat(cols[11]);
          const lng   = parseFloat(cols[12]);
          const label = cols[13]?.trim();
          if (!lat || !lng || !label || label === 'none') return;
          points.push({ lat, lng, label, rideId: ride.id });
        });
      } catch(e) {
        // Skip unreadable files
      }
    }

    res.json({ points, count: points.length });
  } catch (err) {
    console.error('[MAPDATA ERROR]', err);
    res.status(500).json({ error: 'Failed to build map data' });
  }
});

// ══════════════════════════════════════════════════════════
//  GET /dashboard
//  Password protected — serves the admin dashboard HTML
// ══════════════════════════════════════════════════════════
app.get('/dashboard', requireDashboardAuth, (req, res) => {
  res.sendFile(path.join(__dirname, 'dashboard.html'));
});

// ── 404 ───────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// ── Error handler ─────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error('[UNHANDLED]', err);
  res.status(500).json({ error: err.message || 'Internal server error' });
});

// ── Start ─────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`
  ██████╗  ██████╗  █████╗ ██████╗ ███████╗███████╗███╗   ██╗███████╗███████╗
  ██╔══██╗██╔═══██╗██╔══██╗██╔══██╗██╔════╝██╔════╝████╗  ██║██╔════╝██╔════╝
  ██████╔╝██║   ██║███████║██║  ██║███████╗█████╗  ██╔██╗ ██║███████╗█████╗  
  ██╔══██╗██║   ██║██╔══██║██║  ██║╚════██║██╔══╝  ██║╚██╗██║╚════██║██╔══╝  
  ██║  ██║╚██████╔╝██║  ██║██████╔╝███████║███████╗██║ ╚████║███████║███████╗
  ╚═╝  ╚═╝ ╚═════╝ ╚═╝  ╚═╝╚═════╝ ╚══════╝╚══════╝╚═╝  ╚═══╝╚══════╝╚══════╝

  API running on port ${PORT}
  Dashboard: http://localhost:${PORT}/dashboard
  API Key auth: ${process.env.API_KEY ? 'ENABLED' : 'DISABLED (set API_KEY in .env)'}
  Dashboard auth: ${process.env.DASHBOARD_PASSWORD ? 'ENABLED' : 'DISABLED (set DASHBOARD_PASSWORD in .env)'}
  `);
});

module.exports = app;
