# CivicConnect — Production Architecture & Deployment Guide

> **Platform:** CitySync (*CivicConnect*) — AI-Powered Civic Issue Reporting & Municipal Resolution Platform  
> **Stack:** React 18 + Vite + TypeScript (Frontend) • Node.js + Express + Socket.IO + TypeScript (Backend) • MongoDB Atlas (Database) • Cloudinary (Persistent Media Storage) • Google Gemini 3.5 Flash Primary + Groq Automatic Failover • Brevo API / SMTP (Transactional OTP Email)

---

## 1. Architecture Overview & Hosting Strategy

### Recommended Cost-Effective Production Stack

| Component | Recommended Provider | Justification & Capabilities | Estimated Tier |
| :--- | :--- | :--- | :--- |
| **Frontend Web Client** | **Vercel** | Native Vite SPA builds (`dist/`), global Edge CDN, automatic HTTPS/TLS, instant immutable rollbacks, SPA rewrite routing. | Free Hobby / Pro |
| **Backend API & Socket.IO** | **Render** (Web Service) or **Railway** | Persistent Node.js 22 runtime required for long-lived WebSocket (`Socket.IO`), background SLA timer (`setInterval`), and Groq API proxying. | Render Starter (\$7/mo) or Railway Hobby (~(\$5/mo)) |
| **Primary Database** | **MongoDB Atlas** | Managed replica set, automated snapshots, `2dsphere` geospatial indexes for ward routing & duplicate detection, native TLS. | M0 Free (Pilot) → M10 Dedicated (Production) |
| **Media & Evidence Storage** | **Cloudinary** | Persistent CDN storage for citizen photos, live videos (`resource_type: 'video'`), voice notes, and field officer resolution proof. Solves ephemeral container disk loss on Render/Railway. | Free (25GB/25 credits) → Plus |
| **AI Multimodal Inference** | **Groq Cloud API** | Low-latency REST inference (`openai/gpt-oss-20b` text, `qwen/qwen3.8-27b` vision, `whisper-large-v3-turbo` audio) strictly proxied through backend with concurrency queue, caching, and rule-based fallbacks. | Pay-as-you-go / Developer |
| **Transactional Email** | **Brevo API** | Verified SMTP/HTTP API delivery for citizen registration & OTP emails (`BREVO_API_KEY`). | Free (300 emails/day) |

```
[Citizen / Officer Browser (HTTPS)]
        │
        ├──▶ [Vercel Global Edge CDN]  ── Static React/Vite SPA (dist/)
        │
        └──▶ [Render / Railway Node.js Service (TLS)]
                ├── REST API (/api/*) + Helmet + CORS + Rate Limits
                ├── Socket.IO (/socket.io/) real-time grievance updates
                ├── Bounded AI Queue & Cache ──▶ [Groq Cloud API]
                ├── StorageService ───────────▶ [Cloudinary CDN]
                ├── EmailService ─────────────▶ [Brevo Transactional API]
                └── Mongoose Pool (min:5/max:50) ──▶ [MongoDB Atlas (M0/M10)]
```

> **Infrastructure Note:** Render Free tier spins down after 15 minutes of inactivity and loses ephemeral local `/uploads/` files on every deploy/restart. Use `STORAGE_PROVIDER=cloudinary` for all non-local environments, and use an always-on instance (e.g., Render Starter) in production so WebSockets and SLA monitoring stay responsive.

---

## 2. Environment Variables Setup

Never commit `.env` files containing real credentials to source control. Configure secrets exclusively via your hosting provider's encrypted Environment Variable dashboards.

### Backend Service Environment Variables (`backend`)

```env
# Runtime
NODE_ENV=production
PORT=5001

# Database (MongoDB Atlas SRV string with retryWrites & w=majority)
MONGODB_URI=mongodb+srv://<db_user>:<db_password>@<cluster>.mongodb.net/civicconnect?retryWrites=true&w=majority

# Authentication Secrets (Minimum 32-character cryptographically random strings)
# Generate with: node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
JWT_SECRET=<64_HEX_CHARACTER_SECRET>
JWT_REFRESH_SECRET=<64_HEX_CHARACTER_REFRESH_SECRET>
JWT_EXPIRY=1h
JWT_REFRESH_EXPIRY=7d

# Multimodal AI (Gemini 3.5 Flash Primary + Groq Failover — Backend only)
AI_PROVIDER=gemini
GEMINI_MODEL=gemini-3.5-flash
GEMINI_API_KEY=<YOUR_GEMINI_API_KEY>
GROQ_API_KEY=<YOUR_GROQ_API_KEY>
GROQ_MODEL=openai/gpt-oss-20b
GROQ_VISION_MODEL=qwen/qwen3.8-27b
GROQ_TRANSCRIPTION_MODEL=whisper-large-v3
AI_FALLBACK_ENABLED=true
AI_TIMEOUT_MS=30000
AI_MAX_RETRIES=2
AI_CONCURRENCY_LIMIT=4
AI_CACHE_TTL_MS=900000

# Persistent Object Storage (Cloudinary)
STORAGE_PROVIDER=cloudinary
CLOUDINARY_CLOUD_NAME=<YOUR_CLOUD_NAME>
CLOUDINARY_API_KEY=<YOUR_CLOUDINARY_API_KEY>
CLOUDINARY_API_SECRET=<YOUR_CLOUDINARY_API_SECRET>

# Upload Constraints
MAX_IMAGE_SIZE_MB=10
MAX_AUDIO_SIZE_MB=25
MAX_VIDEO_SIZE_MB=50

# CORS & Frontend Origins (Comma-separated exact HTTPS origins)
FRONTEND_URL=https://app.civicconnect.example.com
ALLOWED_ORIGINS=https://app.civicconnect.example.com,https://civicconnect.vercel.app

# Demo Data Isolation (Strictly false in production so only MongoDB data renders)
ENABLE_DEMO_DATA=false

# SLA Monitoring Engine
SLA_MONITOR_ENABLED=true
SLA_MONITOR_INTERVAL_MINUTES=60
SLA_DUE_SOON_HOURS=6

# Brevo Transactional Email
BREVO_API_KEY=<YOUR_BREVO_API_KEY>
BREVO_SENDER_EMAIL=noreply@civicconnect.example.com
BREVO_SENDER_NAME=CivicConnect Citizen Services
```

### Frontend Client Environment Variables (`frontend`)

> ⚠️ **Security Rule:** Variables prefixed with `VITE_` are compiled into the public browser bundle. **NEVER** set `GROQ_API_KEY`, `JWT_SECRET`, `MONGODB_URI`, `CLOUDINARY_API_SECRET`, or `BREVO_API_KEY` inside `frontend/.env` or Vercel environment variables.

```env
VITE_API_URL=https://api.civicconnect.example.com/api
VITE_SOCKET_URL=https://api.civicconnect.example.com
```

---

## 3. Frontend Deployment Commands (Vercel)

Create a SPA rewrite rule in `frontend/vercel.json` (if deploying via Git/CLI):

```json
{
  "rewrites": [
    { "source": "/(.*)", "destination": "/index.html" }
  ]
}
```

### Build & Deploy Commands

```bash
# Install dependencies & create verified production bundle
cd frontend
npm ci
npm run build

# Verify zero leaked backend secret identifiers in dist/
# (PowerShell / Bash check)
grep -rn "GROQ_API_KEY\|CLOUDINARY_API_SECRET\|JWT_SECRET" dist/ || echo "Clean bundle"

# Deploy via Vercel CLI (after setting VITE_API_URL & VITE_SOCKET_URL in Vercel)
npx vercel --prod
```

*Vercel Project Settings:*
- **Root Directory:** `frontend`
- **Framework Preset:** Vite
- **Build Command:** `npm run build`
- **Output Directory:** `dist`

---

## 4. Backend Deployment Commands (Render / Railway)

### Build, Typecheck & Start Commands

```bash
cd backend
npm ci
npm run build

# Synchronize MongoDB indexes before boot (required when autoIndex is disabled in production)
NODE_ENV=production npm run sync-indexes

# Start production API server
NODE_ENV=production npm start
```

*Render Web Service Settings:*
- **Root Directory:** `backend`
- **Build Command:** `npm ci && npm run build`
- **Pre-Deploy / Release Command:** `npm run sync-indexes`
- **Start Command:** `npm start`
- **Health Check Path:** `/ready`

---

## 5. MongoDB Atlas Setup

1. **Cluster & Network Security:**
   - Provision a MongoDB Atlas cluster (`M0` for pilot, `M10+` with continuous backups for production).
   - Restrict Network Access to your Render/Railway outbound static IP addresses (only use `0.0.0.0/0` temporarily if your PaaS uses dynamic egress IPs, paired with strong SCRAM-SHA-256 credentials and TLS).
2. **Least-Privilege Database User:**
   - Create an application user scoped strictly to `readWrite` on the `civicconnect` database only (do **not** use the Atlas Organization Admin or `atlasAdmin` role in `MONGODB_URI`).
3. **Connection Pooling & Production Safety:**
   - `backend/src/config/database.ts` enforces `autoIndex: false` when `NODE_ENV=production`, `maxPoolSize: 50`, `minPoolSize: 5`, `serverSelectionTimeoutMS: 10000`, `socketTimeoutMS: 45000`, `strictQuery: true`, plus bounded public-DNS & DNS-over-HTTPS SRV failover.
4. **Non-Destructive Reference Seed (`backend/src/seed/seed.ts`):**
   - `seed.ts` uses idempotent `$setOnInsert` upserts for reference Departments (`8`), GeoJSON Wards (`10`), and SLA rules (`44`), and skips demo users/complaints when `NODE_ENV=production` or `ENABLE_DEMO_DATA=false` without deleting existing data.
   - Use `npm run sync-indexes` on production databases to apply schema/geospatial `2dsphere` indexes without touching existing records.

---

## 6. Cloudinary Setup

1. Sign in to [Cloudinary Console](https://cloudinary.com/console) and retrieve your **Cloud Name**, **API Key**, and **API Secret**.
2. Set `STORAGE_PROVIDER=cloudinary` along with those three credentials in your backend environment.
3. **Media Support & Resource Types (`CloudinaryProvider.ts`):**
   - **Images (`image/*`):** Max `10 MB` (`MAX_IMAGE_SIZE_MB`), uploaded with `resource_type: 'image'`.
   - **Videos (`video/*`):** Max `50 MB` (`MAX_VIDEO_SIZE_MB`), uploaded with `resource_type: 'video'`.
   - **Voice Notes (`audio/*`):** Max `25 MB` (`MAX_AUDIO_SIZE_MB`), uploaded with `resource_type: 'video'` per Cloudinary API specification.
4. **Historical Data Compatibility:** Any pre-existing `/uploads/<filename>` database records remain cleanly routed and deletable if local storage files exist on disk, while all new evidence uploads return HTTPS `https://res.cloudinary.com/...` URLs.

---

## 7. Domain & HTTPS Configuration

1. **Frontend Custom Domain:** Map `app.<your-domain>` via `CNAME` to Vercel (`cname.vercel-dns.com`). Vercel provisions Let's Encrypt TLS automatically.
2. **Backend API Subdomain:** Map `api.<your-domain>` via `CNAME` to your Render/Railway service domain. Force HTTPS redirect (`X-Forwarded-Proto` is respected cleanly by Express/Helmet).
3. **WebSocket Compatibility:** Render, Railway, and Cloudflare (with WebSockets enabled) natively terminate TLS (`wss://`) in front of Socket.IO. Ensure `VITE_SOCKET_URL=https://api.<your-domain>`.

---

## 8. CORS Configuration

- Backend CORS (`backend/src/app.ts`) reads both `FRONTEND_URL` and comma-separated `ALLOWED_ORIGINS` (along with explicit `localhost` origins in dev/test).
- Set exact production origins with no trailing slashes:
  ```env
  FRONTEND_URL=https://app.civicconnect.example.com
  ALLOWED_ORIGINS=https://app.civicconnect.example.com
  ```
- Verify Socket.IO origins match the same frontend origin so browser clients receive real-time grievance assignment, verification, and SLA updates without CORS errors.

---

## 9. Health Check Verification

After deploying the backend, verify readiness, security boundaries, and Groq telemetry:

```bash
# 1. Liveness probe (process running)
curl -i https://api.civicconnect.example.com/health
# Expected: HTTP/2 200  { "status": "UP", "uptime": ... }

# 2. Readiness probe (MongoDB connected)
curl -i https://api.civicconnect.example.com/ready
# Expected: HTTP/2 200  { "status": "READY", "database": "CONNECTED" }

# 3. Verify unauthenticated metrics endpoint is protected
curl -i https://api.civicconnect.example.com/api/metrics
# Expected: HTTP/2 401

# 4. Inspect authenticated metrics as Admin / Super Admin
curl -H "Authorization: Bearer <ADMIN_JWT>" https://api.civicconnect.example.com/api/metrics
# Expected: HTTP/2 200 with request percentiles, memory, db READY, groqAi telemetry (calls, cacheHits, fallbacks, queue)
```

---

## 10. Rollback Instructions

### Frontend Rollback (Vercel)
1. Open **Vercel Dashboard → Project → Deployments**.
2. Locate the previous verified healthy deployment and click **Promote to Production** (or run `npx vercel rollback <deployment-url>`).
3. Instantaneous edge cache switch (< 10 seconds) with zero downtime.

### Backend Rollback (Render / Railway)
1. **Render:** Open **Service → Events / Deploys** → select the last known-good commit build → click **Rollback to this deploy**.
2. **Railway:** Open **Deployments** → select previous snapshot → **Redeploy**.
3. If an incident involves Groq API outages, toggle `AI_PROVIDER=fallback` and redeploy/restart; CivicConnect will immediately serve deterministic classification, priority scoring, and rule-based Gujarati/Hindi/English translation without failing user submissions.

---

## 11. Backup & Recovery

1. **Automated Database Snapshots:**
   - Enable **Continuous Cloud Backups** on MongoDB Atlas (`M10+`) or schedule `mongodump` nightly backups to encrypted S3/GCS storage (`mongodump --uri="$MONGODB_URI" --archive=backup-$(date +%F).gz --gzip`).
2. **Pre-Migration Safety:**
   - Never run destructive reset scripts against production clusters. Test schema/index migrations on a staging snapshot first using `npm run sync-indexes`.
3. **Media Retention:**
   - Enable Cloudinary asset backup / auto-backup add-on or retention policy so citizen and resolution evidence photographs remain immutable for municipal audit trails (`EvidenceVerification` & `Complaint.resolutionEvidence`).

---

## Appendix A — Browser Verification Status & Production QA Checklist

### Automated Headless Browser Limitation Notice
During Phase 4 QA verification in the local Windows build workspace:
- Automated Playwright/Chrome headless DOM interaction could **not** execute in this workspace (`playwright` is not installed in project dependencies and Chrome DevTools remote debugging `DevToolsActivePort` is disabled on the host).
- Therefore, **no synthetic browser claims are made**; instead, end-to-end API routes, RBAC enforcement, Groq live text/vision/audio inference, Cloudinary storage validation, demo isolation, and TypeScript/Vite production bundles were verified programmatically via Jest, Express/Supertest, `tsc`, and `vite build`.

### Required Manual Browser Verification Checklist (Run Before Opening Public Traffic)

| # | Portal / Role | Flow to Verify in Browser (Production Staging URL) | Expected Result |
| :--- | :--- | :--- | :--- |
| 1 | **Public / Citizen** | Register email OTP → Login → Submit complaint with photo + optional 10s video + voice recording + En↔Gu↔Hi translate | Cloudinary URLs returned; Groq classification & Gujarati translation populate cleanly; zero `GROQ_API_KEY` in DevTools Network/Sources. |
| 2 | **Citizen Verification** | View assigned/resolved complaint → Approve or reopen resolution | Status updates cleanly and real-time notification badge increments via Socket.IO. |
| 3 | **Municipal Admin** | Open Dashboard, Challenges, GIS Map, Analytics, Notifications | With `ENABLE_DEMO_DATA=false`, zero mock `CH-2026-*` / `PRJ-ANAND-*` items appear; empty states or live MongoDB counts render cleanly; dispatch persists across reload. |
| 4 | **Field Officer** | Open assigned task → Upload resolution photo/live video (`webm`) → Submit completion | Media persists to Cloudinary; complaint transitions to `resolution_submitted`; base64 `;codecs=` data URIs upload without error. |
| 5 | **Super Admin** | Inspect Credentials Summary (`/admin/credentials`) & Officers directory | No duplicate React key warnings; non-`super_admin` accounts receive `403`. |
| 6 | **University / Industry Portals** | Navigate directly to `/university/*` and `/industry/*` URLs | Displays clear deprecated/consolidation notice without silent loop or console crash. |
