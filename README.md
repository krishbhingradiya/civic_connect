# CitySync — Multimodal AI Civic Grievance & Municipal Resolution Platform

[![Node.js](https://img.shields.io/badge/Node.js-18%2B%20(v22%20LTS%20recommended)-339933.svg)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7.3-3178C6.svg)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-18.3.1-61DAFB.svg)](https://react.dev/)
[![Express](https://img.shields.io/badge/Express-4.21.2-000000.svg)](https://expressjs.com/)
[![MongoDB](https://img.shields.io/badge/MongoDB-Mongoose%208.10-47A248.svg)](https://www.mongodb.com/)
[![Gemini AI](https://img.shields.io/badge/Primary%20AI-Google%20Gemini%203.5%20Flash-4285F4.svg)](https://ai.google.dev/)
[![Groq AI](https://img.shields.io/badge/Failover%20AI-Groq%20Vision%20%26%20Whisper-F55036.svg)](https://groq.com/)
[![Socket.IO](https://img.shields.io/badge/Socket.IO-4.8.1-010101.svg)](https://socket.io/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

> **CitySync** *(codebase package `civicconnect`, SIH-195)* is a full-stack municipal grievance redressal, multimodal AI verification, geospatial ward-routing, and real-time SLA enforcement platform built with React 18, TypeScript, Express, MongoDB Atlas (`2dsphere`), Socket.IO, Cloudinary, Google Gemini 3.5 Flash, and Groq failover.

---

## Table of Contents

1. [Project Introduction & Description](#1-project-introduction--description)
2. [Problem Statement & Proposed Solution](#2-problem-statement--proposed-solution)
3. [Key Features](#3-key-features)
4. [Role-Based User Functionality](#4-role-based-user-functionality)
5. [Multimodal AI & Deterministic GIS Capabilities](#5-multimodal-ai--deterministic-gis-capabilities)
6. [System Architecture](#6-system-architecture)
7. [Technology Stack](#7-technology-stack)
8. [Project Directory Structure](#8-project-directory-structure)
9. [Installation & Local Setup](#9-installation--local-setup)
10. [MongoDB & Non-Destructive Seed Configuration](#10-mongodb--non-destructive-seed-configuration)
11. [Environment Variables](#11-environment-variables)
12. [Local Development & Demo Configuration](#12-local-development--demo-configuration)
13. [Testing & Production Build Verification](#13-testing--production-build-verification)
14. [Deployment Guide](#14-deployment-guide)
15. [Security Considerations](#15-security-considerations)
16. [License](#16-license)

---

## 1. Project Introduction & Description

CitySync bridges urban citizens and municipal authorities through a single authoritative, auditable grievance record stored in MongoDB. Instead of siloed helplines or manual paper registers, every grievance undergoes independent multimodal verification, deterministic GIS ward detection, structured department dispatch, field-officer before/after remediation proof, and citizen-confirmed closure.

---

## 2. Problem Statement & Proposed Solution

### Core Civic Gaps Addressed
- **False or Unrelated Submissions**: Standard complaint portals accept unverified uploads or mismatched categories without cross-checking visual evidence against title, description, and location.
- **Slow Manual Triage**: Staff manually route free-form citizen complaints across public works, sanitation, street lighting, water supply, sewerage, parks, and traffic departments.
- **No Proof of Physical Remediation**: Citizens rarely receive objective photo/video evidence before a complaint is marked closed, and overdue SLAs stall silently.
- **Language Barriers**: Regional citizens need native reporting and UI access across English, Hindi, and Gujarati.

### Proposed End-to-End Solution

```mermaid
flowchart TD
    A["1. Citizen Opens Report Wizard (/report)"] --> B["2. Uploads Photo / Video / Voice + GPS Pin"]
    B --> C["3. POST /api/evidence/verify (EXIF + dHash + Forensic Check)"]
    B --> D["4. POST /api/ai/classify-complaint (Gemini 3.5 Flash Primary -> Groq Failover)"]
    D --> E["5. Central Cross-Validation & Targeted Counter-Questions"]
    E -->|All Factors Pass + Signed ValidationToken| F["6. POST /api/complaints (Multipart Upload + Replay-Protected Token)"]
    F --> G["7. Deterministic GIS Ward Lookup + Weighted Priority + SLA Calculation"]
    G --> H["8. Municipal Admin Triage (/municipality-admin/challenges)"]
    H -->|Dispatches Dept & Field Officer| I["9. Status: assigned -> in_progress -> resolution_submitted"]
    I --> J["10. Advisory AI Before/After Check + Citizen Confirmation (/verify)"]
    J -->|Citizen Approves| K["11. Status: resolved / closed"]
    J -->|Citizen Rejects| L["11. Status: reopened"]
```

---

## 3. Key Features

- **Email OTP Verified Citizen Registration & Isolated Role Logins**: Brevo HTTP API + Nodemailer SMTP OTP verification (`6`-digit code, `10m` expiry, attempt cap, safe resend cooldown rollback), `bcryptjs` salted passwords, JWT sessions, and dedicated isolated `/api/auth/demo-login` flows.
- **Profile Picture Upload & Live Name Transliteration**: Validated image DP upload (binary magic-byte checks via `mediaValidator.ts` + Cloudinary/local storage) and multilingual profile name transliteration (`nameTransliterator.ts`).
- **Gemini 3.5 Flash Primary + Groq Automatic Failover**: Backend-only orchestration ([providerOrchestrator.ts](backend/src/ai/providerOrchestrator.ts)) failing over to Groq Vision/Text/Whisper only on genuine upstream failures (timeouts, 429s, 5xx, network errors, malformed JSON) — never switching providers simply to override a valid negative mismatch.
- **Independent Evidence Cross-Validation & Targeted Clarification**: Checks image relevance, image authenticity indicators (without falsely rejecting genuine photos lacking EXIF), description (`en`/`hi`/`gu`), title alignment, category match, deterministic GPS/ward boundaries, and severity; asks questions **only** for failed factors.
- **Real-Time Socket.IO Event Bus**: Room-scoped notifications (`user:<id>`, `role:<role>`, `department:<id>`, `public:city_feed`) for new grievances, dispatches, status transitions, resolutions, and SLA alerts.
- **Automated SLA Monitoring Engine**: Configurable response/resolution targets across 11 civic categories and 4 priority levels (`44` seeded rules), automatically flagging `due_soon`, `breached`, and `escalated` tickets.
- **Full Multilingual Citizen Accessibility**: Synchronized `i18next` bundles (`627` verified keys in `en`, `hi`, and `gu`) plus Gujarati/Hindi/English voice transcription and text translation.

---

## 4. Role-Based User Functionality

Enforced server-side via `authenticate`, `authorize(...)`, and `requireRole(...)` (`super_admin` has root administrative access):

| Role Key | Portal Routes | Core Capabilities |
| :--- | :--- | :--- |
| `citizen` | `/`, `/report`, `/track`, `/map`, `/my-reports`, `/verify`, `/profile` | Register with email OTP, submit verified geotagged complaints with media/voice, upvote/comment, confirm or reopen resolved tickets, upload profile DP, switch `en`/`hi`/`gu` UI language. |
| `field_officer` / `field_worker` | `/field-worker/*`, `/admin` | View strictly own assigned tasks (`403` on unassigned complaints), start work, submit live geotagged before/after photos/videos (`resolution_submitted`), inspect field maps and activity logs. |
| `department_officer` | `/admin/*` | Monitor departmental complaint queues, update operational status, assign officers within department, review flagged evidence (`human-review`). |
| `municipal_admin` | `/municipality-admin/*`, `/admin/*` | City-wide triage & validation, allocate departments and dispatch field officers, manage departments & SLA thresholds, inspect `/api/metrics` and `AuditLog`s. |
| `super_admin` | `/admin/*`, `/municipality-admin/*`, `/field-worker/*` | Full administrative access plus exclusive `/api/admin/credentials/*` lifecycle provisioning and reset controls. |

*(Legacy collaboration roles — `university_admin`, `faculty_mentor`, `student_lead`, `industry_admin`, `csr_lead`, `corporate_partner` — remain cleanly guarded in backend routers while frontend navigation routes them to `/portal-deprecated`.)*

---

## 5. Multimodal AI & Deterministic GIS Capabilities

### Multimodal AI Pipeline (`backend/src/ai/`)
- **Primary Engine**: Google Gemini (`gemini-3.5-flash` via `@google/genai ^3.7.0`) in [GeminiProvider.ts](backend/src/ai/GeminiProvider.ts).
- **Failover Engine**: Groq (`qwen/qwen3.8-27b` vision, `openai/gpt-oss-20b` text, `whisper-large-v3` audio via `groq-sdk ^1.6.0`) in [GroqProvider.ts](backend/src/ai/GroqProvider.ts).
- **Independent Verification Modules**:
  - [crossValidationEngine.ts](backend/src/ai/crossValidationEngine.ts): Ensures one strong factor (e.g., valid GPS) never compensates for a failed factor (e.g., unrelated photo or wrong category).
  - [imageAuthenticity.ts](backend/src/ai/imageAuthenticity.ts): Assesses visual artifacts, EXIF tags, and metadata availability (`likely_original` / `suspicious` / `inconclusive`), never claiming guaranteed cryptographic proof unless verified credentials exist.
  - [clarificationEngine.ts](backend/src/ai/clarificationEngine.ts): Zero unnecessary questions when all factors pass; targeted prompts only for failed factors without repeating answered questions.
  - **Advisory Field Resolution Check**: [resolutionWorkflowService.ts](backend/src/services/resolutionWorkflowService.ts) compares before/after evidence (`likely_resolved`, `likely_not_resolved`, `uncertain`) while preserving the citizen's final authority to confirm or reopen.
  - **Fail-Closed Guarantees**: When both Gemini and Groq are unavailable during validation, the pipeline returns `AI_UNAVAILABLE` / `MANUAL_REVIEW` rather than silently auto-approving invalid submissions. Single-use signed [ValidationToken](backend/src/models/ValidationToken.ts) prevents replay or tampering between pre-check and final submission.

### Deterministic GIS Engine (`backend/src/services/wardService.ts`, `gisValidator.ts`)
- GPS coordinates, boundary accuracy, and Ward membership (`Polygon` / `MultiPolygon` point-in-polygon via MongoDB `$geoIntersects` and ray-casting in [wardService.ts](backend/src/services/wardService.ts)) are computed **deterministically**—AI models never fabricate or override coordinates or ward boundaries.
- Spatial `2dsphere` indexes support `150m` duplicate complaint clustering (`duplicateService.ts`), viewport `bbox` map queries (`$geoWithin: { $box }`), and `200m` grid hotspots.

---

## 6. System Architecture

```mermaid
flowchart LR
    subgraph Client["React 18 + Vite SPA (Vercel)"]
        SPA["Citizen, Municipality, Field Worker & Admin Portals"]
    end

    subgraph API["Node.js + Express + Socket.IO Backend (Render / Docker)"]
        Sec["Trust Proxy + Helmet + CORS + RateLimit + mongoSanitize + JWT RBAC"]
        Ctrl["REST Controllers + Multer Media Validation"]
        Orch["AI Orchestrator (Gemini 3.5 Flash -> Groq Failover -> Deterministic Fallback)"]
        GIS["GIS Ward/Duplicate Services + SLA Monitor + Email Service + StorageService"]
        WS["Socket.IO Hub (user / role / department / public rooms)"]
    end

    subgraph Cloud["Persistence & External Providers"]
        Mongo[("MongoDB Atlas (2dsphere + Compound + TTL Indexes)")]
        Cloud["Cloudinary CDN / Local /uploads"]
        Gemini["Google Gemini API"]
        Groq["Groq Cloud API (Vision & Whisper STT)"]
        Mail["Brevo REST API / SMTP"]
    end

    Client -->|HTTPS / WSS| Sec --> Ctrl
    Ctrl --> Orch --> Gemini & Groq
    Ctrl --> GIS --> Mongo & Cloud
    Ctrl --> Mail
    Ctrl --> WS -->|Live Events| Client
```

---

## 7. Technology Stack

Verified from [package.json](package.json), [frontend/package.json](frontend/package.json), and [backend/package.json](backend/package.json):

- **Frontend (`civicconnect-frontend`)**: React `^18.3.1`, TypeScript `^5.7.3`, Vite `^6.1.0`, Tailwind CSS `^4.0.6`, React Router DOM `^6.29.0`, Axios `^1.7.9`, Leaflet `^1.9.4` + React-Leaflet `^4.2.1`, Recharts `^2.15.1`, Socket.IO Client `^4.8.1`, `i18next ^24.2.2` + `react-i18next ^15.4.0`, `idb ^8.0.2`, `jsPDF ^4.2.1`.
- **Backend (`civicconnect-backend`)**: Node.js `v18+` (`v22 LTS` recommended), Express `^4.21.2`, TypeScript `^5.7.3`, Mongoose `^8.10.1`, `@google/genai ^3.7.0`, `groq-sdk ^1.6.0`, Socket.IO `^4.8.1`, Multer `^1.4.5-lts.1`, Cloudinary `^2.10.0`, Nodemailer `^10.6.4`, `bcryptjs ^2.4.3`, `jsonwebtoken ^9.0.2`, `helmet ^8.0.0`, `cors ^2.8.5`, `express-rate-limit ^7.5.0`, `express-mongo-sanitize ^2.2.0`, `zod ^3.24.2`.
- **Testing & Tooling**: Jest `^29.7.0`, `ts-jest ^29.2.5`, Supertest `^7.2.2`, `tsx ^4.19.3`, `concurrently ^9.1.2`.

---

## 8. Project Directory Structure

```text
civic_connect/
├── backend/
│   ├── src/
│   │   ├── __tests__/              # 17 Jest test suites (AI upgrade, OTP, auth isolation, RBAC, GIS, seed safety)
│   │   ├── ai/                     # GeminiProvider, GroqProvider, providerOrchestrator, crossValidation, clarification
│   │   ├── config/                 # env.ts (CORS/validation), database.ts (SRV + public DNS + DoH fallback), socket.ts
│   │   ├── controllers/            # Auth, Complaints, Municipality, FieldWorker, Map, Evidence, AI, Credentials
│   │   ├── middleware/             # JWT auth, RBAC roles, multer upload, audit logging, observability telemetry
│   │   ├── models/                 # Mongoose schemas (Complaint, User, Ward, Department, ValidationToken, etc.)
│   │   ├── routes/                 # /api/* Express routers
│   │   ├── scripts/                # syncIndexes.ts (non-destructive production index creation)
│   │   ├── seed/                   # seed.ts (non-destructive, idempotent, production-safe reference + dev seeder)
│   │   ├── services/               # Routing, ward GIS, SLA monitor, duplicate cluster, email OTP, Cloudinary/local storage
│   │   ├── types/                  # Domain types
│   │   ├── utils/                  # mediaValidator, refCache, sla, complaintIdGenerator
│   │   ├── app.ts                  # Express app, /health, /ready, /api/metrics
│   │   └── index.ts                # Server startup, DB connect, refCache pre-warm, SLA scheduler
│   ├── Dockerfile                  # Production multi-stage backend image
│   ├── .env.example                # Backend env template
│   ├── jest.config.js
│   ├── package.json
│   └── tsconfig.json
├── frontend/
│   ├── public/                     # Static assets & SPA fallback _redirects
│   ├── scripts/validate-i18n.js    # Ensures 100% key parity across en/hi/gu locales
│   ├── src/
│   │   ├── api/client.ts           # Normalized VITE_API_URL Axios client & JWT interceptors
│   │   ├── components/             # Shared UI, maps, uploaders, capture modals, role layouts
│   │   ├── context/                # AuthContext, SocketContext, OfflineContext, ToastContext
│   │   ├── i18n/locales/           # en.json, hi.json, gu.json (627 keys each)
│   │   ├── pages/                  # Auth, Citizen, Municipality, FieldWorker, Admin portals
│   │   ├── utils/                  # Translators, nameTransliterator, EXIF parser, PDF generators
│   │   └── App.tsx                 # Route definitions & role-based ProtectedRoute guards
│   ├── .env.example                # Frontend public env template (VITE_* only)
│   ├── vercel.json                 # Vercel SPA rewrite rules
│   └── vite.config.ts              # Vite build chunks & local dev proxies
├── .env.example                    # Root workspace env template
├── .dockerignore
├── render.yaml                     # Render Blueprint for backend web service
├── docker-compose.yml              # Optional local/self-hosted backend + frontend container orchestration
├── DEPLOYMENT_GUIDE.md             # Cloud deployment, Atlas, Cloudinary & rollback runbook
├── LICENSE                         # MIT License (Copyright (c) 2026 Krish Bhingradiya)
└── package.json                    # npm workspaces & orchestration scripts
```

---

## 9. Installation & Local Setup

### Prerequisites
- **Node.js** v18+ (`v22 LTS` recommended) & **npm** v9+
- **MongoDB** (Local MongoDB or MongoDB Atlas cluster URI)

### Install Workspaces

```bash
git clone https://github.com/krishbhingradiya/civic_connect.git
cd civic_connect
npm install
```

### Frontend & Backend Environment Files

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

Never commit `backend/.env`, `frontend/.env`, or `.env` to Git. Keep `GEMINI_API_KEY`, `GROQ_API_KEY`, `MONGODB_URI`, `JWT_SECRET`, `BREVO_API_KEY`, `SMTP_PASS`, and `CLOUDINARY_API_SECRET` strictly in backend environment settings.

---

## 10. MongoDB & Non-Destructive Seed Configuration

- **DNS / Hotspot Resilience**: [database.ts](backend/src/config/database.ts) validates `mongodb+srv://` records upfront with bounded timeouts, automatically switches to public resolvers (`8.8.8.8`, `1.1.1.1`) if local router DNS rejects `querySrv`, and includes a DNS-over-HTTPS seed-list fallback if UDP DNS is blocked.
- **Schema & Spatial Indexes**: In production (`NODE_ENV=production`), `autoIndex` is disabled. Run non-destructive index synchronization before starting production instances:
  ```bash
  cd backend && npm run sync-indexes
  ```
- **Non-Destructive, Idempotent Seeding**: [seed.ts](backend/src/seed/seed.ts) **never** deletes, drops, or overwrites existing records:
  - In all environments, it uses `$setOnInsert` upserts to ensure canonical reference data (`8` Municipal Departments, `10` GeoJSON `Ward` polygons, and `44` `SLAConfiguration` rules).
  - Demo users and sample complaints (`CC-2026-000101`–`000106`) are **strictly skipped** when `NODE_ENV=production` or `ENABLE_DEMO_DATA=false`.
  ```bash
  npm run seed
  ```

---

## 11. Environment Variables

Full annotated templates live in [.env.example](.env.example), [backend/.env.example](backend/.env.example), and [frontend/.env.example](frontend/.env.example).

### Essential Backend Variables (`backend/.env`)

| Variable | Description | Production Requirement |
| :--- | :--- | :--- |
| `PORT`, `NODE_ENV` | HTTP/Socket.IO port (`5001`) and runtime mode | Set `NODE_ENV=production` |
| `MONGODB_URI` | MongoDB Atlas or local URI | **Required** |
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | Random `>=32`-char signing secrets (`validateProductionConfig` aborts if default/short) | **Required** |
| `AI_PROVIDER`, `GEMINI_MODEL`, `GEMINI_API_KEY` | Primary AI (`gemini` / `gemini-3.5-flash`) | Required for Gemini |
| `GROQ_API_KEY`, `GROQ_VISION_MODEL`, `GROQ_TRANSCRIPTION_MODEL`, `AI_FALLBACK_ENABLED` | Groq failover (`qwen/qwen3.8-27b`, `whisper-large-v3`) | Required for failover & STT |
| `AI_TIMEOUT_MS`, `AI_MAX_RETRIES`, `AI_CONCURRENCY_LIMIT`, `AI_CACHE_TTL_MS` | Timeout (`30000`), retries (`2`), concurrency (`4`), TTL cache (`900000`) | Optional tuning |
| `STORAGE_PROVIDER`, `CLOUDINARY_*` | Media backend (`cloudinary` in prod, `local` in dev) | **Required** (`cloudinary` on ephemeral hosts) |
| `FRONTEND_URL`, `ALLOWED_ORIGINS` | Exact frontend origins allowed for REST CORS & Socket.IO | **Required** |
| `BREVO_API_KEY` / `SMTP_*`, `EMAIL_PROVIDER` | Transactional OTP email delivery (`auto` / `brevo` / `smtp`) | **Required** for Citizen signup |
| `ENABLE_DEMO_DATA` | Enables dev/demo datasets when `true` | Keep `false` in production |
| `DEMO_CITIZEN_*`, `DEMO_GOV_*` | Isolated role-wise demo account config for `/api/auth/demo-login` | Optional (`false` to disable) |

### Frontend Public Variables (`frontend/.env`)

| Variable | Description | Example |
| :--- | :--- | :--- |
| `VITE_API_URL` | Backend REST API URL (`/api` normalized automatically) | `https://citysync-api.onrender.com/api` |
| `VITE_SOCKET_URL` | Socket.IO server origin | `https://citysync-api.onrender.com` |

---

## 12. Local Development & Demo Configuration

Start both backend (`http://localhost:5001`) and frontend (`http://localhost:5173`) together:

```bash
npm run dev
```

Or individually:

```bash
npm run dev:backend
npm run dev:frontend
```

### Demo Accounts & Isolation
- Isolated demo buttons on the login page trigger `POST /api/auth/demo-login` for `Citizen`, `Field Worker`, `Municipality`, and `Super Admin` when enabled via `DEMO_CITIZEN_ENABLED` / `DEMO_GOV_ENABLED`.
- Demo credentials and passwords stay exclusively on the backend (`.env` / `env.ts`) and are never embedded in frontend source code.
- Real citizen registration (`/register`) creates independent user accounts in MongoDB with email OTP verification and never shares demo sessions.

---

## 13. Testing & Production Build Verification

```bash
# 1. Verify frontend locale parity (627 keys across en/hi/gu)
node frontend/scripts/validate-i18n.js

# 2. Build both backend (dist/) and frontend (dist/) for production
npm run build

# 3. Run unit & mocked backend tests (no external DB needed)
cd backend && npx jest seedSafety.test.ts multimodalUpgrade.test.ts emailOtp.test.ts profileUpdate.test.ts

# 4. Run full Jest suite sequentially (requires network access to MongoDB if running DB integration tests)
cd backend && npm test -- --runInBand
```

---

## 14. Deployment Guide

See [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md) for the complete operational runbook. Supported architectures included in the repo:

1. **Vercel (Frontend) + Render (Backend)** *(Recommended)*:
   - **Frontend (Vercel)**: Root directory `frontend`, build command `npm run build`, output directory `dist`, SPA rewrites pre-configured in [frontend/vercel.json](frontend/vercel.json) & [frontend/public/_redirects](frontend/public/_redirects). Set `VITE_API_URL` and `VITE_SOCKET_URL`.
   - **Backend (Render)**: Blueprint provided in [render.yaml](render.yaml) — Root directory `backend`, build command `npm ci && npm run build`, pre-deploy `npm run sync-indexes`, start command `npm start`, health check path `/ready`.
2. **Containerized Docker / Docker Compose**:
   - Production [backend/Dockerfile](backend/Dockerfile), [frontend/Dockerfile](frontend/Dockerfile) (Nginx SPA + `/healthz`), and [docker-compose.yml](docker-compose.yml) are included for self-hosted or container cloud deployments.

---

## 15. Security Considerations

- **Secret Hygiene**: Never commit `.env` files, private keys, or database credentials. Backend AI keys (`GEMINI_API_KEY`, `GROQ_API_KEY`), JWT secrets, SMTP/Brevo keys, and Cloudinary secrets stay strictly server-side.
- **Production Boot Guard**: `validateProductionConfig()` in [env.ts](backend/src/config/env.ts) aborts startup in `NODE_ENV=production` if `JWT_SECRET` or `JWT_REFRESH_SECRET` uses a default dev string or is under 32 characters.
- **Reverse Proxy & CORS Alignment**: `app.set('trust proxy', 1)` ensures accurate client IPs for rate limiting behind Render/Vercel/Nginx, while `isAllowedCorsOrigin()` applies identical origin rules to REST API routes and Socket.IO WebSockets.
- **Upload & Query Protection**: Binary magic-byte validation on image/DP uploads, extension/MIME whitelisting, `express-mongo-sanitize`, `helmet`, ReDoS regex escaping, prompt-injection delimiter stripping, and single-use hashed `ValidationToken` checks.

---

## 16. License

This project is licensed under the **MIT License** — see [LICENSE](LICENSE) (`Copyright (c) 2026 Krish Bhingradiya`).
