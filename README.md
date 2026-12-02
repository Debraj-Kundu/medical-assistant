# Veda Medical Hospital: voice bot MVP

A web voice widget (English, Hindi, Hinglish) that books doctor appointments and answers hospital questions from a knowledge base. It also includes a staff inbox, a hospital dashboard and a configuration page. `PLAN.md` holds every design decision.

## Run

```
docker compose up --build
```

Open http://localhost:3000. It needs no `.env` and no keys: the inbox shows 6 seeded demo calls. Until keys are added, the widget shows "Voice disabled: keys not set".

To turn voice on, copy `.env.example` to `.env`, fill in the LiveKit, OpenAI and Sarvam keys, and run the command again. Recordings also need the Supabase S3 variables and a **public** bucket.

To run 3 analysis workers: `docker compose up --scale post_analysis=3`.

| Service | Port | What it is |
|---|---|---|
| web | 3000 | Next.js: `/` inbox + widget, `/hospital`, `/configuration`, `/api/token` |
| api | 4000 | NestJS + Prisma: `npm run start:prod` runs migrations, seeds config + demo calls, then starts |
| postgres | 5432 | Local database (Supabase Postgres when hosted: set `DATABASE_URL` + `DIRECT_URL`) |
| live_analysis | 8081 | LiveKit agent worker (health); agent name `veda` |
| post_analysis | none | DB-polling worker (`FOR UPDATE SKIP LOCKED`) running the Google ADK analysis |

## Deploy on Render (free plan) with Supabase

Everything runs as four Render web services defined in `render.yaml`. Supabase is the database and recordings store.

```
Browser -> veda-web   (Next.js)       -> LiveKit Cloud -> veda-agent (voice, Docker)
Browser -> veda-api   (NestJS)        <- veda-agent posts the finished call
veda-api -> veda-analysis (Docker)    POST /run after every call, which also wakes it
veda-api, veda-analysis -> Supabase Postgres
```

### What "free" means here (read once)

- Free web services sleep after 15 minutes without HTTP traffic and take about a minute to wake. Background workers and cron jobs are paid on Render, which is why `post_analysis` is a small HTTP service (`post_analysis/server.py`) that the API wakes after each call.
- A sleeping **agent cannot take calls** (it only makes an outbound connection to LiveKit, which does not count as traffic). Opening the web app pings the agent (`AGENT_URL`), and the **KEEP_ALIVE** workflow keeps it awake while you need it.
- Render gives each workspace **750 free instance hours a month**. One service awake 24/7 is about 720. Keep the agent awake only when needed (judging, demos), and the rest of the month leave KEEP_ALIVE off. If the hours run out, Render suspends all free services until the 1st.
- Free instances have 512 MB RAM and can restart at any time. If the agent runs out of memory under load, move only `veda-agent` to the $7/month Starter plan (always on, no KEEP_ALIVE needed).

### 1. Supabase

1. Create a project. Pick the region closest to your Render region (`render.yaml` uses Singapore, so `ap-southeast-1`; Mumbai is `ap-south-1`).
2. **Connect** button -> copy two strings and put your database password in both:
   - `DATABASE_URL`: **Transaction pooler** (port 6543). Append `?pgbouncer=true`.
   - `DIRECT_URL`: **Session pooler** (port 5432). Use this, not the `db.<ref>.supabase.co` host, which is IPv6 only.
3. Recordings (optional): Storage -> new **public** bucket `recordings`. Project Settings -> Storage -> S3 connection: copy the endpoint, region and create an access key.

The database is migrated and seeded (config defaults, 6 demo calls, 180 days of analytics history) by the API's build step. It is safe to run again.

### 2. Render

1. Push this repo to GitHub (Render needs access to it).
2. Render dashboard -> **New -> Blueprint** -> pick the repo. It reads `render.yaml` and lists the four services.
3. Fill in the variables it asks for. The URLs reference each other, so on the first pass enter placeholders and fix them after the services exist:

| Service | Variable | Value |
|---|---|---|
| veda-api | `DATABASE_URL`, `DIRECT_URL` | Supabase strings from step 1 |
| veda-api | `CORS_ORIGIN` | `https://<veda-web>.onrender.com` (no trailing slash) |
| veda-api | `ANALYSIS_URL` | `https://<veda-analysis>.onrender.com` |
| veda-web | `NEXT_PUBLIC_API_URL` | `https://<veda-api>.onrender.com` (read at **build** time) |
| veda-web | `AGENT_URL` | `https://<veda-agent>.onrender.com` |
| veda-web | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `OPENAI_API_KEY`, `SARVAM_API_KEY` | your keys |
| veda-agent | `API_URL` | `https://<veda-api>.onrender.com` |
| veda-agent | same five keys as veda-web, plus `SUPABASE_*` for recordings | your keys |
| veda-analysis | `DATABASE_URL` | same as veda-api's `DATABASE_URL` (the `?pgbouncer=true` is stripped automatically) |
| veda-analysis | `OPENAI_API_KEY` | your key |

`ANALYSIS_TOKEN` is generated on `veda-analysis` and shared with `veda-api` by the Blueprint. Service URLs are shown at the top of each service page. Render may add a suffix to a name that is taken, so copy the real URL.

4. After editing a URL variable, redeploy that service. `NEXT_PUBLIC_API_URL` needs a **rebuild** (Manual Deploy -> Clear build cache & deploy).
5. Deploy order does not matter, but the first `veda-api` build is the slowest because it seeds the database.

### 3. Keep the agent awake: the KEEP_ALIVE toggle

In the GitHub repo: **Settings -> Secrets and variables -> Actions -> Variables**.

| Variable | Value |
|---|---|
| `AGENT_URL` | `https://<veda-agent>.onrender.com` |
| `KEEP_ALIVE` | `true` while judging or demoing, `false` (or delete it) the rest of the time |

`.github/workflows/keep-alive.yml` pings the agent every 5 minutes while `KEEP_ALIVE` is `true`. GitHub can delay scheduled runs, so switch it on 15 minutes before judging and open the web app once (that also wakes everything). If you prefer, an UptimeRobot monitor on the agent URL (paused or resumed from its dashboard) does the same job more punctually.

### 4. Smoke test

1. `https://<veda-api>.onrender.com/health` returns `{"ok":true}` (the first request after sleep takes about a minute).
2. The web app shows the 6 seeded calls in the inbox and charts on `/analytics`.
3. Open the web app, wait about a minute, press the mic, say hello. The agent greets you.
4. End the call. Within a minute the inbox shows the new call as "analysing", then ready. If it stays pending, run:
   `curl -X POST -H "Authorization: Bearer $ANALYSIS_TOKEN" https://<veda-api>.onrender.com/v1/internal/analysis/kick`
   or press Retry on the call.

### Notes

- The API has no login. Anyone with its URL can edit enquiries and the configuration. Add authentication before real patient data goes through it.
- Render's `NODE_VERSION` is pinned to 22 in `render.yaml`.

## Checks

```
cd api && npm test                                  # edit validation (6A), seed data, submission payload
cd post_analysis && uv run python test_worker.py    # analysis merge; + claim/retry when DATABASE_URL is set
```

## Where things live

- `knowledge_base/*.md`: hospital facts (demo data). Re-read at every call start, and mounted into the agent container, so edits apply from the next call.
- `configurations/messages.json`: default bot messages, seeded into the DB and edited at `/configuration`.
- `live_analysis/prompts.py`, `post_analysis/prompts.py`: agent prompts.
- `api/src/common/validation.ts`: every staff-edit validation rule.
