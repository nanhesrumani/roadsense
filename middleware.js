const multer = require('multer');
const cors   = require('cors');
const path   = require('path');
const fs     = require('fs');

// ── Upload directory ───────────────────────────────────────
const UPLOADS_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// ── Multer — CSV file storage ──────────────────────────────
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  filename: (req, file, cb) => {
    // Sanitize rider ID for filename safety
    const riderId   = (req.body.riderId || 'unknown').replace(/[^a-zA-Z0-9\-]/g, '').substring(0, 16);
    const timestamp = (req.body.timestamp || new Date().toISOString()).replace(/[^a-zA-Z0-9\-T]/g, '-');
    cb(null, `ride_${riderId}_${timestamp}.csv`);
  }
});

const fileFilter = (req, file, cb) => {
  if (file.mimetype === 'text/csv' || file.originalname.endsWith('.csv')) {
    cb(null, true);
  } else {
    cb(new Error('Only CSV files are accepted'), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 100 * 1024 * 1024 } // 100MB max per file
});

// ── CORS ───────────────────────────────────────────────────
function buildCors() {
  return cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (mobile apps, curl, Postman)
      if (!origin) return callback(null, true);

      // Always allow localhost for development
      if (origin.startsWith('http://localhost') ||
          origin.startsWith('http://127.0.0.1')) {
        return callback(null, true);
      }

      // Allow all *.netlify.app subdomains (covers any Netlify deploy URL)
      if (origin.endsWith('.netlify.app')) return callback(null, true);

      // Allow a specific custom domain if set in env
      if (process.env.NETLIFY_URL && origin === process.env.NETLIFY_URL) {
        return callback(null, true);
      }

      // In development, allow everything
      if (process.env.NODE_ENV !== 'production') return callback(null, true);

      // Block everything else in production
      callback(new Error('Not allowed by CORS: ' + origin));
    },
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'x-api-key'],
    credentials: false
  });
}

// ── API Key Auth ───────────────────────────────────────────
function requireApiKey(req, res, next) {
  const key = req.headers['x-api-key'] || req.query.key;
  if (!process.env.API_KEY) {
    // No key configured — skip auth (development mode)
    console.warn('⚠  API_KEY not set — auth disabled');
    return next();
  }
  if (key && key === process.env.API_KEY) return next();
  return res.status(401).json({ error: 'Unauthorized — invalid or missing API key' });
}

// ── Basic Auth for Dashboard ───────────────────────────────
function requireDashboardAuth(req, res, next) {
  const pwd = process.env.DASHBOARD_PASSWORD;
  if (!pwd) return next(); // no password set, open in dev

  const authHeader = req.headers.authorization || '';
  const b64 = authHeader.replace('Basic ', '');
  let decoded = '';
  try { decoded = Buffer.from(b64, 'base64').toString(); } catch(e) {}
  const [, pass] = decoded.split(':');

  if (pass === pwd) return next();

  res.setHeader('WWW-Authenticate', 'Basic realm="RoadSense Dashboard"');
  return res.status(401).send('Unauthorized');
}

// ── Simple in-memory rate limiter ─────────────────────────
// Limits POST /api/upload to 30 requests per IP per hour
const uploadCounts = new Map();

function rateLimit(req, res, next) {
  const ip  = req.ip || req.connection.remoteAddress || 'unknown';
  const now = Date.now();
  const entry = uploadCounts.get(ip) || { count: 0, resetAt: now + 3600000 };

  if (now > entry.resetAt) {
    entry.count   = 0;
    entry.resetAt = now + 3600000;
  }

  entry.count++;
  uploadCounts.set(ip, entry);

  if (entry.count > 30) {
    return res.status(429).json({ error: 'Too many uploads — try again later' });
  }
  next();
}

module.exports = { upload, buildCors, requireApiKey, requireDashboardAuth, rateLimit };
