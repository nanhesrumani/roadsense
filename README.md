# RoadSense Server

Node.js + Express backend for the RoadSense adaptive road condition detection system.

## Files

| File | Purpose |
|---|---|
| `server.js` | Express app, all API routes |
| `database.js` | SQLite setup and query functions |
| `middleware.js` | CORS, API key auth, rate limiting, multer |
| `dashboard.html` | Admin dashboard served at `/dashboard` |
| `.env.example` | Copy to `.env` for local dev |

## API Endpoints

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/` | None | Health check |
| POST | `/api/upload` | None | Upload ride CSV + metadata |
| GET | `/api/rides` | API Key | List all rides (paginated) |
| GET | `/api/rides/:id/csv` | API Key | Download CSV for a ride |
| GET | `/api/stats` | API Key | Aggregate stats |
| GET | `/api/mapdata` | API Key | GPS points for global map |
| GET | `/dashboard` | Password | Admin dashboard UI |

## Local Development

```bash
npm install
cp .env.example .env
# Edit .env with your values
node server.js
# or: npm run dev   (uses --watch for auto-reload)
```

Open http://localhost:3000/dashboard in your browser.

## Deploy to Railway

1. Push this folder to a GitHub repository
2. Go to railway.app → New Project → Deploy from GitHub
3. Select your repo — Railway auto-detects Node.js
4. Go to **Variables** tab and add:
   - `API_KEY` — a strong random string
   - `DASHBOARD_PASSWORD` — your dashboard password
   - `NETLIFY_URL` — your Netlify frontend URL
   - `NODE_ENV` — `production`
5. Go to **Volumes** → Add Volume → mount at `/app/uploads`
   (this keeps your SQLite DB and CSVs across restarts)
6. Go to **Settings → Networking → Generate Domain**
7. Copy your Railway URL and paste it into `roadsense.html`:
   ```js
   const SERVER_URL = 'https://your-app.railway.app';
   ```
8. Redeploy your frontend on Netlify.

## Verify

```bash
# Health check
curl https://your-app.railway.app/

# Stats (replace YOUR_KEY)
curl https://your-app.railway.app/api/stats?key=YOUR_KEY
```
