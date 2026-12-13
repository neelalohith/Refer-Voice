# ReferVoice — Voice-First Clinical Referral & SBAR Hospital Handoff

ReferVoice is a **Next.js 15 App Router + TypeScript + Tailwind CSS + Radix UI + Prisma + PostgreSQL** web application for emergency obstetric and maternal hospital referrals.

Clinicians dictate a patient referral in **Hindi, Hinglish, Kannada, Tamil, Telugu, or English** using the browser's Web Speech API, review a deterministically extracted **SBAR** (Situation, Background, Assessment, Recommendation) card, route from **Live Browser GPS or a synced clinic** to real nearby hospitals synced from **OpenStreetMap** (optionally enriched via India's **data.gov.in National Hospital Directory**), confirm all vitals via a **closed-loop voice read-back** before dispatch, send a **zero-login triage link** to the receiving casualty desk, and receive voice-dictated clinical outcomes back.

---

## Core Design Principles

- **Zero Secret Keys Required to Run:** Starts out of the box with `docker compose up --build` and **no `.env` file**. Clinical extraction runs on a deterministic 6-language parser (no LLM keys required), and runtime UI/clinical translation uses zero-key translation endpoints with caching.
- **Zero Static / Dummy Data:** No hardcoded hospital lists, fake patient referrals, invented phone numbers, or invented bed counts exist anywhere in the codebase or database. Every hospital is synced live from OpenStreetMap (or registered by staff in `/dashboard`).
- **Closed-Loop Safety:** ReferVoice never auto-sends a referral. Step 6 displays and reads aloud the exact same patient demographics, vitals, stabilization, services needed, acuity, destination, and transport details for explicit voice or button confirmation.
- **Tiered, Honest Hospital Matching:** Ranks receiving hospitals in three transparent tiers — **Exact Match** → **Partial Match** → **Nearby Open Hospital** — explicitly labeling verified vs. unverified OpenStreetMap capabilities instead of fabricating tags.

---

## High-Level Architecture

```mermaid
flowchart TB
  subgraph Client["Browser Client (Chrome / Web Speech API + GPS)"]
    Home["/ Referral Intake<br/>(ReferrerHomeClient)"]
    Capture["/new 6-Step SBAR Flow<br/>(CaptureFlow + Speech API)"]
    Status["/status/[id] Live Tracker<br/>(StatusTrackerClient)"]
    Receiver["/r/[id] Zero-Login Triage<br/>(ReceiverViewClient)"]
    Dash["/dashboard Command Center<br/>(DashboardClient)"]
    Offline["localStorage Offline Queue<br/>(lib/offline.ts)"]
  end

  subgraph Server["Next.js 15 Standalone Server (Port 3000)"]
    API_Extract["/api/extract<br/>Deterministic 6-Lang SBAR"]
    API_Match["/api/match<br/>Tiered Haversine Matcher"]
    API_Sync["/api/facilities/sync-osm<br/>Live OSM + Gov Enrichment"]
    API_Fac["/api/facilities/*<br/>CRUD, Verification & Capacity"]
    API_Ref["/api/referrals/*<br/>Lifecycle, Audio & Outcomes"]
    API_Trans["/api/translate<br/>Runtime Translation Cache"]
    API_Health["/api/health<br/>DB & Service Health"]
  end

  subgraph Data["Persistence & External Live APIs"]
    PG[("PostgreSQL 16/18<br/>(Prisma ORM)")]
    OSM["OpenStreetMap<br/>(Overpass QL + Nominatim)"]
    Gov["data.gov.in API<br/>(Optional Hospital Directory)"]
    Trans["Zero-Key Translation<br/>(Google GTX / MyMemory)"]
  end

  Client --> Server
  Capture <--> Offline
  API_Extract --> API_Trans
  API_Sync --> OSM
  API_Sync -. optional .-> Gov
  API_Trans --> Trans
  API_Match --> PG
  API_Sync --> PG
  API_Fac --> PG
  API_Ref --> PG
  API_Health --> PG
```

---

## Repository & Component Breakdown

### 1. Application Pages (`app/`)
| Route | File | Responsibility |
| --- | --- | --- |
| `/` | `app/page.tsx` | Server-rendered intake entry point. Checks PostgreSQL health, loads synced referring PHCs/clinics, and renders `ReferrerHomeClient`. |
| `/new` | `app/new/page.tsx` | Hosts the 6-step clinical voice capture, SBAR verification, acuity confirmation, hospital matching, and closed-loop dispatch flow (`CaptureFlow`). |
| `/status/[id]` | `app/status/[id]/page.tsx` | Referrer live status tracker with 5-second polling, zero-login receiving desk link sharing, family travel slip, and voice playback of post-arrival outcomes. |
| `/r/[id]` | `app/r/[id]/page.tsx` | Zero-login casualty officer console. Automatically marks the referral `seen`, plays attached patient audio, records `Accept` / `Need Info` / `Decline`, and captures voice-dictated clinical outcomes. |
| `/dashboard` | `app/dashboard/page.tsx` | Command Center for live KPI metrics, referral log, OpenStreetMap sync modal, manual facility registration, staff capability verification, and live bed/capacity toggles. |

### 2. UI Components (`components/`)
| Component | What It Represents |
| --- | --- |
| `components/AppHeader.tsx` | Persistent top navigation bar across Intake (`/`), New Referral (`/new`), and Command Center (`/dashboard`). |
| `components/HealthBadge.tsx` | Live status pills displaying PostgreSQL connection state and active extraction mode (`Deterministic Rules`). |
| `components/ReferrerHomeClient.tsx` | Home intake screen: 6-language selector, **Use My Live GPS & Sync Nearby** (auto-selects nearest synced PHC/clinic), live OpenStreetMap city/PIN search, and **Speak Referral** launcher. |
| `components/CaptureFlow.tsx` | Core 6-step referral workflow: (1) Voice/text capture with personal clinical dictionary, (2) SBAR card review, (3) Guided follow-ups for missing critical fields, (4) Clinician-confirmed acuity (`RED`/`AMBER`/`GREEN`), (5) Tiered hospital matching, (6) Closed-loop read-back & voice/button confirmation. |
| `components/StatusTrackerClient.tsx` | Referrer-side live status timeline, WhatsApp/copyable family guidance slip (dynamically translated), and audio playback of incoming doctor outcomes. |
| `components/ReceiverViewClient.tsx` | Receiving hospital doctor view: displays full SBAR vitals, plays original referral audio clip, logs acceptance/info requests, and provides voice dictation for clinical outcome closure. |
| `components/DashboardClient.tsx` | District/command center view: KPI summary cards, active referrals table, **Sync OpenStreetMap** dialog, **Register Facility** dialog (with live GPS fill), **Verify / Edit Capabilities** dialog, and instant capacity toggles (`available` / `limited` / `unavailable`). |
| `components/OfflineSyncBanner.tsx` | Monitors browser connectivity and replays queued `localStorage` referrals when the device comes back online. |
| `components/Waveform.tsx` | Live microphone audio visualizer during voice dictation. |
| `components/ui/*` | Reusable Radix UI + Tailwind CSS design system primitives (`Alert`, `Badge`, `Button`, `Card`, `Dialog`, `Input`, `Label`, `Progress`, `Select`, `Separator`, `Skeleton`, `Table`, `Tabs`, `Textarea`). |

### 3. Core Libraries (`lib/`)
| Module | Responsibility |
| --- | --- |
| `lib/extract.ts` | Deterministic 6-language clinical SBAR extractor: normalizes Indic digits (`०-९`, `೦-೯`, `௦-௯`, `౦-౯`), spoken number words, phonetic ASR drug/vital terms (`nifedipine`, `MgSO4`, `IV fluids`, `BP`, `SpO2`), spaced Indian phone numbers, and negation handling. |
| `lib/urgency.ts` | Rule-based obstetric triage acuity classifier (`RED` / `AMBER` / `GREEN`) with clinical rationale strings. |
| `lib/match.ts` | Haversine distance calculator and 3-tier hospital matcher (`exact` → `partial` → `nearby`) with transparent verified/unverified service reporting and emergency fallback directions. |
| `lib/osm-sync.ts` | Live OpenStreetMap sync engine using IPv4 HTTPS Overpass QL queries with automatic Nominatim bounded spatial fallback, non-EmOC specialty filtering (excludes dental/eye/vet/pharmacy), and PostgreSQL upserts that preserve staff-verified fields. |
| `lib/gov-directory.ts` | Optional `data.gov.in` National Hospital Directory client that matches OSM hospitals by name similarity and proximity (`≤ 2.5 km`) to fill missing phone numbers, bed counts, and specialties without overwriting existing OSM or staff-verified values. |
| `lib/speech.ts` | Browser Web Speech API (`SpeechRecognition` + `speechSynthesis`) wrapper with continuous auto-restart across pauses, trailing interim flush on stop, and Unicode-safe personal dictionary replacement. |
| `lib/translate.ts` & `lib/useTranslate.ts` | Runtime dynamic translation service (zero static translation dictionaries) with in-memory server cache and `sessionStorage` client cache. |
| `lib/offline.ts` | Offline referral queue stored in `localStorage` with automatic replay on reconnect. |
| `lib/prisma.ts`, `lib/serializers.ts`, `lib/api.ts`, `lib/types.ts`, `lib/constants.ts` | Prisma client singleton, DTO serializers & dashboard KPI computation, typed client API helpers, shared TypeScript interfaces, and service/language constants. |

### 4. REST API Endpoints (`app/api/`)
- `GET /api/health` — Database connectivity, extraction mode, and facility/referral counts.
- `POST /api/extract` — Runs deterministic SBAR extraction (with automatic runtime English assist for regional scripts) and urgency classification.
- `POST /api/match` — Computes tiered receiving hospital recommendations from a facility ID or live GPS coordinates.
- `GET / POST /api/facilities` — Lists synced/registered facilities or registers a new facility.
- `PATCH / DELETE /api/facilities/[id]` — Staff capability/phone/bed/scheme verification or facility removal.
- `PATCH /api/facilities/[id]/capacity` — Updates live capacity status (`available` / `limited` / `unavailable`) and optional verified bed count.
- `POST /api/facilities/sync-osm` — Syncs live hospitals and clinics from OpenStreetMap around GPS coordinates or a geocoded city/locality/PIN (plus optional `data.gov.in` enrichment).
- `GET / POST /api/referrals` & `GET /api/referrals/[id]` — Creates draft referrals and lists/fetches referral records.
- `POST /api/referrals/[id]/send`, `/seen`, `/respond`, `/outcome`, `GET / POST /api/referrals/[id]/audio` — Full referral lifecycle, audio clip storage/playback, receiving disposition, and clinical outcome closure.
- `POST /api/translate` — Runtime translation endpoint for UI strings and patient family slips.

### 5. Database Schema (`prisma/schema.prisma`)
- **`Facility`:** Stores real hospitals/clinics (`id`, `source`, `osmId`, `name`, `level`, `role`, `lat`, `lon`, `services[]`, `schemes[]`, `capacity`, `beds`, `phone`, `address`, `operator`, `capabilitiesVerified`).
- **`Referral`:** Stores referral handoffs (`id`, `referrerFacilityId`, `originLat`, `originLon`, `originLabel`, `language`, `transcript`, `fields` JSON, `missingCritical[]`, `chosenFacilityId`, `status`, `timeline` JSON, `noteSeconds`, `outcomeText`, `audioData` Bytes, `audioMimeType`).

---

## First-Time Setup Guide (Docker — Recommended)

You do **not** need a `.env` file, local PostgreSQL installation, or any API keys to run ReferVoice with Docker.

### Prerequisites
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (macOS/Windows) or Docker Engine with Compose plugin (Linux).
- **Google Chrome** (recommended for Web Speech API microphone dictation and voice read-back).
- Ensure port `3000` is free on your machine.

### Step 1: Clone the Repository
```bash
git clone <your-github-repo-url>
cd Referral_System
```

### Step 2: Start the Entire Stack (One Command)
```bash
docker compose up --build
```

What this automatically does:
1. **`db` (`postgres:16-alpine`):** Starts PostgreSQL with a persistent Docker volume (`refervoice_pgdata`) on the internal Compose network.
2. **`db-init`:** Runs `npx prisma db push --skip-generate && npx tsx prisma/seed.ts` once `db` is healthy to create all tables and idempotently load the deterministic OpenStreetMap baseline snapshot (`prisma/osm-baseline.json`, 313 real facilities) so every machine starts with the exact same facility directory without overwriting future edits.
3. **`web`:** Builds and starts the Next.js 15 standalone production server on **http://localhost:3000**.

*(Optional)* Pre-sync a city's hospitals during startup:
```bash
OSM_SYNC_QUERY="Bengaluru, Karnataka" docker compose up --build
```

### Step 3: First-Time Walkthrough in the Browser
1. Open **http://localhost:3000** in Google Chrome.
2. **Sync Nearby Real Hospitals:** Click **Use My Live GPS & Sync Nearby** (allow location access), or enter any city/locality (e.g., `Bengaluru`, `Mysuru`, `Pune`) and click **Sync OpenStreetMap**.
3. **Create a Voice Referral:** Select your language, confirm the auto-selected referring PHC/facility, and click **Speak Referral**.
4. **Dictate or Type a Case (Step 1):** Allow microphone access and speak (or paste into the transcript box):
   > *"Patient Lakshmi Devi, age 26 years, 36 weeks pregnant, severe headache with blurred vision and convulsions, heavy bleeding, BP 170 over 114, pulse 118, SpO2 94 percent, magnesium sulfate and IV fluids given, needs obstetrician, emergency C-section, blood bank, and NICU, 108 ambulance, PMJAY, family phone 9876543210."*
5. **Verify SBAR → Acuity → Hospital Match → Closed-Loop Read-Back:** Review extracted vitals, confirm `RED` acuity, select a matched receiving hospital, and say **`Yes`** or click **Confirm & Send** on Step 6.
6. **Test Receiving Doctor Triage:** On the status page (`/status/[id]`), open the **Zero-Login Casualty Link** (`/r/[id]`), click **Accept Referral**, and dictate/submit a clinical outcome.
7. **Explore the Command Center:** Open **http://localhost:3000/dashboard** to view live KPIs, verify hospital capabilities/phones/beds, or toggle bed availability.

### Useful Docker Commands
```bash
# Run in background (detached)
docker compose up --build -d

# View web server logs
docker compose logs -f web

# Stop containers (preserves database data)
docker compose down

# Stop and reset the database completely
docker compose down -v
```

---

## Optional: `data.gov.in` Hospital Directory Enrichment

OpenStreetMap records sometimes omit hospital phone numbers, bed counts, or specialty tags. You can optionally enrich OSM syncs with official Indian government data:

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Sign in at https://data.gov.in → **My Account → API Key** and set `DATA_GOV_API_KEY`.
3. Search https://data.gov.in for **"National Hospital Directory with Geo Code"**, open its **API** tab, and set `DATA_GOV_HOSPITAL_RESOURCE_ID` to the 36-character resource UUID.
4. Restart Docker (`docker compose up`) or `npm run dev` and re-run OpenStreetMap sync.

If left blank, the app runs normally using OpenStreetMap + manual staff verification in `/dashboard`.

---

## Local Development Setup (Without Docker)

Requires **Node.js 20+** and **PostgreSQL 16+**.

1. Create the local database:
   ```sql
   CREATE DATABASE your_database_name;
   ```
2. Copy `.env.example` to `.env` and update `DATABASE_URL` with your local PostgreSQL credentials.
3. Install dependencies and push the Prisma schema:
   ```bash
   npm install
   npx prisma generate
   npx prisma db push
   ```
4. Start the development server:
   ```bash
   npm run dev
   ```
5. Open **http://localhost:3000** in Google Chrome.

---

## Verification & Testing

```bash
npm run typecheck   # TypeScript strict check (tsc --noEmit)
npm test            # 29 unit tests (6-language extraction, urgency, OSM parser, tiered matcher, data.gov.in enrichment)
npm run build       # Prisma generate + Next.js standalone production build
```
