# ReferVoice — Voice-First Clinical Referral & SBAR Hospital Handoff Platform

ReferVoice is a **Next.js 15 App Router + TypeScript + Tailwind CSS + Radix UI + Prisma + PostgreSQL** web application for emergency and specialist hospital referrals across all clinical specialties (general medicine, trauma, cardiac, surgical, pediatric, and obstetric).

Clinicians dictate a patient referral in **Hindi, Hinglish, Kannada, Tamil, Telugu, or English**, review a structured **SBAR** (Situation, Background, Assessment, Recommendation) card with AI-assisted severity triage (**`RED` / `AMBER` / `GREEN`**), route from **Live Browser GPS or a synced clinic** to real nearby hospitals synced from **OpenStreetMap** (optionally enriched via India's **data.gov.in National Hospital Directory**), confirm all vitals via a **closed-loop voice read-back**, dispatch into the receiving hospital's isolated inbox, and receive voice-dictated clinical outcomes back.

---

## Core Design Principles

- **Zero Secret Keys Required to Start:** Runs out of the box with `docker compose up --build` and **no `.env` file**. Optional external keys (`GROQ_API_KEY` for Whisper Large v3 Turbo STT + Llama/GPT-OSS AI SBAR/Acuity triage, `DATA_GOV_API_KEY` for `data.gov.in` hospital directory enrichment) are cleanly optional — when unset, ReferVoice automatically falls back to browser Web Speech API, local extraction, and OpenStreetMap live sync.
- **Zero Static Dummy Data:** No hardcoded fake hospitals, fake patient referrals, invented phone numbers, or invented bed counts exist anywhere in the codebase. A deterministic baseline snapshot of **313 real OpenStreetMap facilities** (`prisma/osm-baseline.json`) is idempotently bootstrapped on startup so every Docker instance starts with the exact same authentic hospital directory.
- **Role-Based Access Control (RBAC) & Strict Isolation:** Self-contained PostgreSQL accounts (`scrypt` password hashing + `HMAC-SHA256` `HttpOnly` session cookies) enforce strict separation between **Referring Clinicians (`REFERRER`)**, **Receiving Hospital Doctors (`RECEIVER`)**, and **District Health Admins (`ADMIN`)**.
- **Patient Privacy & Closed-Loop Safety:** Never auto-sends referrals (explicit Step 6 voice/button read-back confirmation), enforces 24-hour signed casualty links with access audit & instant revocation, tracks transfer attempts with automatic decline rerouting and acknowledgement timeout escalation, masks patient PII (`L***** D***`, `******3210`) on the District Command Center, and applies `Referrer-Policy: no-referrer` + `Cache-Control: no-store` headers on PHI routes.
- **PostGIS Spatial Routing & Paginated Command Center:** Uses PostGIS `geography(Point, 4326)` with expandable search radii (`25 / 50 / 100 km`) and safe Haversine fallback, plus paginated facility directory and referral tables in `/dashboard`.

---

## High-Level Architecture

```mermaid
flowchart TB
  subgraph Client["Browser Client (Role-Separated UI)"]
    Landing["/ Minimal Public Landing<br/>(RoleLandingClient)"]
    Login["/login Clinical Auth<br/>(Sign In / Register by Role)"]
    RefHome["/ Referrer Workbench<br/>(GPS + Language + My Referrals)"]
    Capture["/new 6-Step Voice SBAR Flow<br/>(CaptureFlow + Offline Queue)"]
    Status["/status/[id] Referrer Tracker<br/>(Live Timeline + Revoke + Family Slip)"]
    RecInbox["/receiver Hospital Inbox<br/>(Live 5s Polling + 1-Tap Capacity)"]
    Casualty["/r/[id] Casualty Console<br/>(Voice Playback + Triage + Outcome)"]
    Dash["/dashboard District Command<br/>(PII-Masked KPIs + Facility Directory)"]
  end

  subgraph Server["Next.js 15 Standalone Server (Port 3000)"]
    API_Auth["/api/auth/*<br/>scrypt + HMAC HttpOnly Sessions"]
    API_STT["/api/transcribe<br/>Groq Whisper Large v3 / Fallback"]
    API_Extract["/api/extract<br/>AI SBAR & Acuity Triage / Fallback"]
    API_Match["/api/match<br/>PostGIS Spatial + 3-Tier Hospital Matcher"]
    API_Sync["/api/facilities/sync-osm<br/>Live OSM + data.gov.in Enrichment"]
    API_Fac["/api/facilities/*<br/>RBAC Verification & Capacity"]
    API_Ref["/api/referrals/*<br/>Ownership, Signed Tokens & Audit"]
    API_Trans["/api/translate<br/>Zero-Key Runtime Translation"]
  end

  subgraph Data["Persistence & External Live APIs"]
    PG[("PostgreSQL 16 + PostGIS<br/>(Prisma ORM + 313-Facility OSM Baseline)")]
    OSM["OpenStreetMap<br/>(Overpass QL + Nominatim)"]
    Gov["data.gov.in API<br/>(Optional Hospital Directory)"]
    Groq["Groq Open-Weight API<br/>(Optional Whisper v3 + GPT-OSS-120B)"]
  end

  Client --> Server
  API_STT -. optional .-> Groq
  API_Extract -. optional .-> Groq
  API_Sync --> OSM
  API_Sync -. optional .-> Gov
  API_Auth --> PG
  API_Match --> PG
  API_Sync --> PG
  API_Fac --> PG
  API_Ref --> PG
```

---

## Role-Based Access Control & View Separation

| Role | Authorized Routes | Scope & Permissions |
| --- | --- | --- |
| **`REFERRER`** *(PHC / Field Clinician)* | `/`, `/new`, `/status/[id]` | Creates voice SBAR referrals, tracks **only their own referrals** (or their assigned PHC's), revokes/restores receiving hospital access, and shares the 5-language patient family travel slip. Blocked from `/receiver`, `/r/[id]`, and `/dashboard`. |
| **`RECEIVER`** *(Receiving Hospital Casualty Officer)* | `/receiver`, `/r/[id]` | Views a live 5-second auto-updating inbox of **only referrals routed to their assigned hospital** (sorted `RED` → `AMBER` → `GREEN`), toggles their own hospital's shift capacity (`Open` / `Limited` / `Full`), plays original audio, records `Accept / Need Info / Cannot Accept`, and dictates clinical outcomes. |
| **`ADMIN`** *(District Health Admin)* | `/dashboard` | Monitors district-wide referral KPIs with **automatic PII masking** (`patientName`, `callback`, raw `transcript` redacted), syncs OpenStreetMap + `data.gov.in` facilities, registers facilities, and verifies hospital capabilities. |

---

## Repository & Component Breakdown

### 1. Application Pages (`app/`)
- `/` (`app/page.tsx`) — Minimal public landing page when signed out; routes `REFERRER` to their intake + recent referrals workbench, `RECEIVER` to `/receiver`, and `ADMIN` to `/dashboard`.
- `/login` (`app/login/page.tsx`) — Dedicated Sign In & Create Clinical Account page with role and facility assignment.
- `/new` (`app/new/page.tsx`) — 6-step voice/text SBAR capture, AI extraction & severity triage, guided follow-ups, tiered hospital matching, closed-loop voice read-back, and offline `localStorage` queue.
- `/status/[id]` (`app/status/[id]/page.tsx`) — Referrer's live 5s status tracker, hospital delivery audit & access revoke/restore controls, voice outcome playback, and 5-language family travel slip.
- `/receiver` (`app/receiver/page.tsx`) — Hospital-scoped incoming referrals inbox with live 5s polling, `RED`-first ordering, and a 1-tap shift capacity bar.
- `/r/[id]` (`app/r/[id]/page.tsx`) — Receiving hospital casualty SBAR console with original voice playback, disposition actions, and voice outcome dictation (enforces role/hospital ownership or valid 24h signed token).
- `/dashboard` (`app/dashboard/page.tsx`) — Admin Command Center with PII-masked referrals log, KPI telemetry, OpenStreetMap sync, facility registration, and capability verification.

### 2. Core Libraries (`lib/`)
- `lib/auth.ts` — `scryptSync` password hashing, `HMAC-SHA256` `HttpOnly` session cookies (`rv_session`), `getServerSession()`, `canUserAccessReferral()`, and `canUserModifyFacility()`.
- `lib/privacy.ts` — 24-hour HMAC-SHA256 signed capability tokens (`timingSafeEqual`), `maskPatientName()`, `maskPhoneNumber()`, and `PHI_SECURITY_HEADERS`.
- `lib/stt.ts` — External multilingual STT client for Groq open-source `whisper-large-v3-turbo` (or any self-hosted OpenAI-compatible Whisper endpoint via `STT_API_URL`) with browser Web Speech API fallback.
- `lib/ai-triage.ts` — Single-pass structured JSON SBAR extraction & holistic `RED`/`AMBER`/`GREEN` severity triage via Groq `openai/gpt-oss-120b` (with automatic fallback across `openai/gpt-oss-20b` and `qwen/qwen3.8-27b`, or custom `LLM_API_URL`).
- `lib/extract.ts` & `lib/urgency.ts` — Local multilingual fallback extractor (6 languages, Indic digits, phonetic clinical terms, negation guards) and fallback urgency rules.
- `lib/match.ts` — Haversine distance calculator and 3-tier hospital matcher (`exact` → `partial` → `nearby`) with transparent verified vs. unverified service badges.
- `lib/osm-sync.ts` & `lib/gov-directory.ts` — Live OpenStreetMap Overpass/Nominatim sync and paginated `data.gov.in` National Hospital Directory enrichment (preserving staff-verified values).
- `lib/speech.ts`, `lib/translate.ts`, `lib/useTranslate.ts`, `lib/offline.ts`, `lib/prisma.ts`, `lib/serializers.ts` — Browser speech/audio capture, zero-key runtime translation with caching, offline queue, Prisma client, and DTO serializers.

### 3. Database Schema (`prisma/schema.prisma`)
- **`User`:** Clinical accounts (`id`, `email`, `name`, `passwordHash`, `role`, `facilityId`).
- **`Facility`:** Real hospitals/clinics (`id`, `source`, `osmId`, `name`, `level`, `role`, `lat`, `lon`, `services[]`, `schemes[]`, `capacity`, `beds`, `phone`, `address`, `operator`, `capabilitiesVerified`).
- **`Referral` & `ReferralTimeline`:** Clinical handoffs with ownership (`createdByUserId`), SBAR fields, audio bytes, 24h signed token metadata (`accessTokenNonce`, `accessTokenExpiresAt`, `accessRevokedAt`, `accessCount`, `lastAccessedAt`), and timestamped audit timeline.

---

## First-Time Setup Guide (Docker — Recommended)

You do **not** need a `.env` file, local PostgreSQL installation, or any API keys to run ReferVoice with Docker.

### Prerequisites
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (macOS/Windows) or Docker Engine with Compose plugin (Linux).
- **Google Chrome** (recommended for microphone dictation and voice read-back).
- Ensure port `3000` is available.

### Step 1: Clone & Start (One Command)
```bash
git clone https://github.com/neelalohith/Refer-Voice.git
cd Refer-Voice
docker compose up --build
```

What runs automatically:
1. **`db` (`postgres:16-alpine`):** Starts PostgreSQL with persistent volume `refervoice_pgdata` on Docker's internal network (no host port `5432` conflict).
2. **`db-init` (slim `migrator` stage):** Runs `npx prisma db push --skip-generate && npx tsx prisma/seed.ts` to create all tables and idempotently load the deterministic **313-facility OpenStreetMap baseline** (`prisma/osm-baseline.json`) so every machine starts with the exact same hospital directory.
3. **`web` (`runner` stage):** Serves the Next.js 15 standalone production app at **http://localhost:3000**.

### Step 2: Test All 3 Roles in the Browser
1. Open **http://localhost:3000** and click **Get Started** (or **Sign In**).
2. **Create a `REFERRER` account** → dictate or enter a referral on `/new` → select a matched hospital → confirm on Step 6 → track on `/status/[id]`.
3. **Sign Out & Create a `RECEIVER` account** assigned to that same hospital → `/receiver` automatically displays the incoming referral (live 5s polling) → click **Open Casualty Console** → accept & dictate a clinical outcome.
4. **Sign Out & Create an `ADMIN` account** → `/dashboard` displays district KPIs, PII-masked referral logs, and the full 313-facility directory.

### Useful Docker Commands
```bash
docker compose up --build -d   # Start in background
docker compose logs -f web     # Follow server logs
docker compose down            # Stop containers (keeps database data)
docker compose down -v         # Stop and reset database volume cleanly
```

---

## Optional Environment Configuration

Copy `.env.example` to `.env` only if you want to enable optional external integrations (all values in `.env.example` are placeholders — **never commit `.env`**):

- **`GROQ_API_KEY`** *(free at https://console.groq.com/keys)*: Enables **Whisper Large v3 Turbo** multilingual STT (`STT_MODEL`) and **GPT-OSS-120B** AI SBAR extraction + severity triage (`LLM_MODEL`). Leave unset to use browser Web Speech API + local fallback.
- **`DATA_GOV_API_KEY` & `DATA_GOV_HOSPITAL_RESOURCE_ID`** *(free at https://data.gov.in)*: Enriches OpenStreetMap syncs with official National Hospital Directory phones, bed counts, and specialties.

---

## Local Development Setup (Without Docker)

Requires **Node.js 20+** and **PostgreSQL 16+**.

1. Create a local PostgreSQL database:
   ```sql
   CREATE DATABASE your_database_name;
   ```
2. Copy `.env.example` to `.env` and fill in `DATABASE_URL` (and any optional keys).
3. Install dependencies, push schema, and load the OpenStreetMap baseline:
   ```bash
   npm install
   npx prisma generate
   npx prisma db push
   npm run db:seed
   ```
4. Start the development server:
   ```bash
   npm run dev
   ```

---

## Verification & Testing

```bash
npm run typecheck   # TypeScript strict check (tsc --noEmit)
npm test            # 33 unit tests (extraction, urgency, OSM parser, tiered matcher, data.gov.in, STT, AI triage, privacy & RBAC)
npm run build       # Prisma generate + Next.js standalone production build
```
