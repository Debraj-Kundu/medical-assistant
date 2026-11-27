# Veda Medical Hospital: voice bot MVP

A web voice widget (English, Hindi, Hinglish) that books doctor appointments and answers hospital questions from a knowledge base. It also includes a staff inbox, a hospital dashboard and a configuration page. `PLAN.md` holds every design decision.

## Run

```
docker compose up --build
```

Open http://localhost:3000. It needs no `.env` and no keys: the inbox shows 6 seeded demo calls. Until keys are added, the widget shows "Voice disabled: keys not set".

To turn voice on, copy `.env.example` to `.env`, fill in the LiveKit, OpenAI, Deepgram and ElevenLabs keys, and run the command again. Recordings also need the Supabase S3 variables and a **public** bucket.

To run 3 analysis workers: `docker compose up --scale post_analysis=3`.

| Service | Port | What it is |
|---|---|---|
| web | 3000 | Next.js: `/` inbox + widget, `/hospital`, `/configuration`, `/api/token` |
| api | 4000 | NestJS + Prisma: runs migrations, seeds config + demo calls on start |
| postgres | 5432 | Local database (Supabase Postgres when hosted: set `DATABASE_URL` + `DIRECT_URL`) |
| live_analysis | 8081 | LiveKit agent worker (health); agent name `veda` |
| post_analysis | none | DB-polling worker (`FOR UPDATE SKIP LOCKED`) running the Google ADK analysis |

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
