# Medical Voice Bot MVP — Plan (living doc)

Status: **Built (2026-11-27).** R5.12 went with the default (T: ask branch state + city for appointments). See §9 for build notes.
Last updated: 2026-11-27 (build)

---

## 1. What we're building

- A **demo website** with a voice widget pinned **bottom-right**. The user clicks and talks: no login, no phone/IVR/SIP.
- Languages: **English and Hindi**, detected automatically, Hinglish included.
- Bot flow:
  - **Intake**: greet the caller, collect patient details (full name, DOB, gender, mobile, self or someone else + relationship), and work out the intent(s).
  - **Medical** (book a doctor appointment) and/or **Admin** (reschedule, cancel, test prices, timings, jobs).
  - **Close.**
  - An emergency check runs throughout. Red flags → **dial 108 / 112** message → flagged urgent → call ends.
- **Strict scope guardrails**, adapted from Emma's `CRITICAL_GUARDRAILS`:
  - Hospital questions are answered **only from the knowledge base**.
  - Anything off-topic ("chicken biryani recipe") is politely refused and the caller is steered back.
  - No diagnosis or medicine advice, and no made-up answers.
- **One enquiry per intent.** A call where someone books an appointment *and* asks about timings creates 2 enquiries, linked to the same call. Info-only intents also create enquiries.
- **Async post-call analysis.** The api just saves the call. A separate **background worker** polls Postgres using `SELECT … FOR UPDATE SKIP LOCKED`, then runs Google ADK (translate → analysis → headmaster). Scale by adding worker replicas.
- The **same demo page** shows the enquiry list, NHSCMS-style: **list on the left, detail on the right**.
  - The detail pane has the conversation, extracted Q&A, patient details, the recording, and **Edit** + **Submit enquiry** buttons.
  - **Staff can edit every field** (patient info, category fields, Q&A answers) after listening to the recording. The AI original is kept untouched.
  - **Every edit is validated in code** (mobile = 10-digit Indian number, real dates, length limits, fixed lists). See R6.4 and 6A.
- **Submit** builds a generic payload from the (edited) data with `consultation_tool: "default"`, saves it, and marks the enquiry *submitted*. No external call.
- A **hospital dashboard** (separate URL) lists submitted enquiries.
- A **Configuration** button lets you edit the greeting, submission, emergency, off-topic, closing and other messages.
- Recordings sit in a **public** Supabase bucket and play straight from their public URL.
- Bot **Veda**, hospital **Veda Medical Hospital** (a demo brand with a branch in every state, R5.12). **India only.** Dummy appointments.
- Runs **locally** with Postgres in docker-compose. **Hosting** uses Supabase Postgres + Supabase Storage. Where the app containers run is still open (R4.14).
- **No serverless functions** (no Azure Functions, no Supabase Edge Functions). Everything is a long-running Docker container.
- Code rules: no file over 1,000 lines (prompts are exempt), no comment clutter, controller/service/module layering, Python kept in its own folders.
- **Starts with no keys and no `.env`** (R6.1, R6.2). `docker compose up --build` shows the seeded inbox at `:3000`, and voice shows "keys not set" until keys are added.

## 2. What the reference repos give us (flow only)

| Repo | What we take | What we drop |
|---|---|---|
| EmmaLiveKit (Python, livekit-agents 1.6.6) | Flow: intake → route by intent → medical/admin agent → end. `CRITICAL_GUARDRAILS` (`Prompts/transfer_to_agents.py:195`) as the base for scope rules. `emma/runtime/session_builder.py` session setup. End-of-call webhook shape. | SIP/Twilio/Kamailio, PDS, validation, 20+ agents, Azure fallbacks, flags |
| LiveKitWidget (Next.js, React 19, Tailwind 4) | Token route, explicit agent dispatch, popup/visualizer/transcript components | Shadow-DOM bundle, patient form, maintenance mode |
| NHSCMS | Inbox layout (list left, detail right), overview/conversation tabs, audio player + transcript sync, configurables key/value editor, manual-edit flag | Redux, next-auth, socket.io |
| NHSApi (NestJS + Prisma) | `modules/<name>/{controller,service,module,dto}` layout, `enquiry` + `conversation` model shape, submit payload shape minus Accurx bits | All NHS-specific modules |
| NHSFunctions | Pipeline order: translate → analysis → headmaster | Azure queues/Functions (replaced by a DB-polling worker) |
| QuantumLoopADK (Python, Google ADK) | `ParallelAgent` analysis + headmaster verifier pattern, prompts + Pydantic schemas (trimmed) | Accurx/Anima/SystemConnect runners, KPI grading, FastAPI server, legacy EMMA folder |

## 3. Architecture

```
medical voice bot/
├── docker-compose.yml     # one file runs everything locally
├── .env.example
├── web/                   # Next.js: demo page (widget + enquiries), /hospital, /configuration
├── api/                   # NestJS + Prisma: modules/<name>/{controller,service,module,dto}; owns DB schema & migrations
├── live_analysis/         # Python: LiveKit agent worker + live-call prompts & guardrails
├── post_analysis/         # Python: DB-polling worker + Google ADK agents, prompts, schemas
├── knowledge_base/        # files you provide
├── configurations/        # default messages, seeded into DB, editable in UI
└── resources/
```

Flow:
```
Widget ──token──▶ web /api/token ──▶ LiveKit Cloud ──dispatch──▶ live_analysis agent
                                          │ egress (audio)              │ on end: POST transcript
                                          ▼                             ▼
                          Supabase Storage (PUBLIC bucket)       api /v1/calls/end
                                                                  └─ saves call + conversation, analysis_status='pending', returns 200 at once
                                                                        ┆ (no HTTP call onward)
                                    post_analysis worker ×N ── polls ──▶ Postgres
                                      claim 1 call (SKIP LOCKED) → translate → ADK analysis → ADK headmaster
                                      → write 1..N enquiries → analysis_status='done'
                                                                        ▲
                                     web: enquiries · edit · submit · /hospital · /configuration ──REST── api
```

**Worker claim pattern** (R3.10). The transaction lasts milliseconds; the LLM work runs outside it:
```sql
UPDATE call SET analysis_status = 'processing', locked_at = now(), attempts = attempts + 1
WHERE id = (
  SELECT id FROM call
  WHERE analysis_status = 'pending'
     OR (analysis_status = 'processing' AND locked_at < now() - interval '10 minutes')
  ORDER BY created_at
  FOR UPDATE SKIP LOCKED
  LIMIT 1)
RETURNING id;
```
- **On success:** insert enquiries and set `done`.
- **On error:** set `pending` again if attempts < 3, otherwise `failed` (shows a Retry button).
- **Stuck rows:** a worker that crashes leaves its row in `processing`; another worker reclaims it after 10 minutes.
- **Scaling:** `docker compose up --scale post_analysis=3` is safe, because each worker skips rows the others have locked.

**Data model (draft)**

| Table | Key columns |
|---|---|
| `call` | room_name, started_at, ended_at, duration, language, recording_url, ai_patient_details (json, never changed), patient_details (json, staff edits, shared by all its enquiries, R4.7), summary, is_urgent, red_flag_reason, unanswered_questions, analysis_status (pending/processing/done/failed), attempts, locked_at, analysis_error |
| `conversation` | call_id, seq, role, content, content_en, start_ms |
| `enquiry` | enquiry_ref, call_id, enquiry_type (medical/admin), category, ai_payload (json, never changed), final_payload (json, staff edits), is_edited, status (new/submitted), submission_payload (json snapshot taken at submit, so later edits to shared patient details never change a submitted enquiry), submitted_at |
| `configuration` | key, value |

**Local vs hosted DB:** the same Prisma code runs on both; only the env changes.
- **Local:** the `postgres` container in compose.
- **Hosted:** Supabase pooled `DATABASE_URL` + `DIRECT_URL`. Prisma needs the direct URL for migrations through Supabase's pooler.

docker-compose services and published ports (R6.5): `web` 3000, `api` 4000, `postgres` 5432 (with a healthcheck; `api` waits for `service_healthy`), `live_analysis` 8081, `post_analysis` (no port, scalable). No `env_file:`; vars use `${KEY:-}` defaults (R6.1). LF line endings and exec-form `CMD` (R6.6).

## 4. Env vars you'll need to give me

| Var | For | Status |
|---|---|---|
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | token route, agent, egress | needed |
| `OPENAI_API_KEY` | live agent LLM (`gpt-4.1`) + ADK post-analysis | needed |
| `DEEPGRAM_API_KEY` | STT (Nova-3 multilingual: English + Hindi/Hinglish) | needed |
| `ELEVEN_API_KEY`, `ELEVEN_VOICE_ID` | TTS (one multilingual voice for EN + HI) | needed |
| `SUPABASE_S3_ENDPOINT`, `SUPABASE_S3_REGION`, `SUPABASE_S3_ACCESS_KEY_ID`, `SUPABASE_S3_SECRET_ACCESS_KEY`, `SUPABASE_RECORDINGS_BUCKET` | LiveKit egress uploads recordings (S3-compatible) | needed |
| `SUPABASE_URL` | builds the public recording URL | needed |
| `DATABASE_URL`, `DIRECT_URL` | Supabase Postgres, **hosting only** | later |
| `DATABASE_URL` (local), `API_URL`, `NEXT_PUBLIC_API_URL` | internal wiring | I set these in compose |

`SUPABASE_SERVICE_ROLE_KEY` is no longer needed: with a public bucket there are no signed URLs.

**Every var is optional for startup** (R6.1, R6.2). A missing key turns off only the feature that needs it (6B). `.env.example` lists them all with placeholders. Real keys are never committed.

---

## 5. Questions

Reply with the number + **T/F** (or a short answer). My default is what I'll do if you don't override it.

### Round 1 — scope & architecture ✅

| # | Question | Answer |
|---|---|---|
| R1.1 | Demo page (widget + enquiries) + separate hospital dashboard | **T** |
| R1.2 | Detail pane on the left | **F**: same as NHSCMS (list left, detail right) |
| R1.3 | Live-call stuff goes in the "pre-analysis" folder | **T**, named *live analysis* |
| R1.4 | Submit = build payload + mark submitted, no external call | **T**, generic payload, Accurx-specific fields removed |
| R1.5 | Backend in Python | **F**: NestJS |
| R1.6 | Post-analysis without ADK | **F**: keep ADK, only the required agents |
| R1.7 | LiveKit Cloud | **T** |
| R1.8 | OpenAI direct, `gpt-4.1` | **T** |
| R1.9 | Deepgram STT + ElevenLabs TTS | **T** |
| R1.10 | Recording in v1 | **T**, Supabase as blob storage |
| R1.11 | Languages | **English, Hindi** (Punjabi dropped) |
| R1.12 | Single hospital | **T** |
| R1.13 | Every call creates an enquiry | **T** |
| R1.14 | Dummy appointments | **T** |
| R1.15 | KB straight into prompt, no RAG | **T** |

### Round 2 — live call, voice, storage ✅

| # | Question | Answer |
|---|---|---|
| R2.1 | `live_analysis/` = agent code + live prompts; `post_analysis/` = ADK + prompts | **T** |
| R2.2 | NestJS + Prisma + Postgres, NHSApi module layout | **T** |
| R2.3 | Database | **Both**: local Postgres container + Supabase Postgres for hosting |
| R2.4 | Private bucket + signed URL | ~~T~~ → **superseded by R3.12: public bucket** |
| R2.5 | Voice provider for Punjabi | **Resolved**: Punjabi dropped |
| R2.6 | Language toggle vs auto | **F**: auto-detect EN/HI/Hinglish |
| R2.7 | Extracted fields in English; transcript original + English | **T** |
| R2.8 | Patient fields | **Full name, DOB, gender, mobile (no validation during the call), self/other + relationship**. Staff edits *are* validated → R6.4 |
| R2.9 | Intake → Medical / Admin → close; emergency tool in every agent | **T** |
| R2.10 | Medical = book appointment fields | **T** |
| R2.11 | Admin = reschedule, cancel, prices, timings, jobs, other | **T** |
| R2.12 | Emergency → 108 / 112, flag urgent, end call | **T** |
| R2.13 | Unknown answers | **KB only, strict guardrails, never make up answers** |

### Round 3 — guardrails & post-analysis ✅

| # | Question | Answer |
|---|---|---|
| R3.1 | KB guardrails | **T**, plus Emma-style strict scope: never answer off-topic ("chicken biryani") → see R4.1 |
| R3.2 | Analysis = ParallelAgent: patient · call meta · category classifier → subfield filler | **T**; the classifier now returns **a list of intents**, and the filler runs per intent |
| R3.3 | Headmaster = 1 verifier | **T** |
| R3.4 | Categories (book / reschedule / cancel / prices / timings / jobs / general) | **T** |
| R3.5 | Fields per category (3A) | **T** |
| R3.6 | One category per enquiry | **F**: **one enquiry per intent**, all linked to the same call |
| R3.7 | Q&A + Unanswered questions list | **T** |
| R3.8 | `is_urgent` + red badge + sort to top | **T** |
| R3.9 | Translate HI → EN before analysis, keep both | **T** |
| R3.10 | Trigger | **No external queue**: DB rows + background worker polling with `SELECT FOR UPDATE SKIP LOCKED`, async, never blocks the api (see §3) |
| R3.11 | Staff edit | **T**: **everything is editable** (patient info, category fields, Q&A answers) |
| R3.12 | Recording in payload | **Public Supabase bucket**, public URL, no signed URL |

**3A — fields per category**

| Category | Fields |
|---|---|
| `book_appointment` | symptoms, duration, department_or_doctor, preferred_date, preferred_time |
| `reschedule_appointment` | existing_date, existing_time, department_or_doctor, new_preferred_date, new_preferred_time, reason |
| `cancel_appointment` | existing_date, existing_time, department_or_doctor, reason |
| *(all 3 appointment categories, if R5.12 = T)* | + branch_state, branch_city |
| `test_prices` | tests_asked[], answer_given |
| `hospital_timings` | asked_about, answer_given |
| `jobs` | role_interested, experience, answer_given |
| `general_enquiry` | question, answer_given |

**3B — generic submission payload** (one per enquiry, built from `final_payload`)
```json
{
  "submission_payload": {
    "enquiry_id": "ENQ-...",
    "call_id": "...",
    "consultation_tool": "default",
    "hospital_name": "...",
    "enquiry_type": "medical | admin",
    "enquiry_category": "book_appointment",
    "is_urgent": false,
    "red_flag_reason": null,
    "is_edited": true,
    "patient_details": {
      "full_name": "", "date_of_birth": "", "gender": "",
      "mobile_number": "", "is_self": true, "relationship": null
    },
    "category_details": { },
    "additional_questions": [{ "question": "", "answer": "" }],
    "unanswered_questions": [],
    "conversation_summary": "",
    "language": "en | hi | mixed",
    "recording_url": "https://<project>.supabase.co/storage/v1/object/public/<bucket>/<call_id>.ogg",
    "created_at": "ISO-8601"
  }
}
```

### Round 4 — scope wording, UI & configuration ✅

**Answers:** R4.12 and R4.13 answered explicitly (see the rows). **All others (R4.1–R4.11, R4.14) = my default.**

| # | Question | My default | Your answer |
|---|---|---|---|
| R4.1 | **Scope check.** You said "only medical-related questions", but prices, timings and jobs aren't medical. I read the scope as **this hospital's medical + admin services** (booking, reschedule, cancel, test prices, timings, jobs, general hospital info from the KB). Anything else (recipes, cricket, coding, news, other hospitals) gets the configured off-topic message and is steered back. T/F | T | |
| R4.2 | **Theme: dark only.** Near-black background `#0A0F0D`, surfaces `#111816`, emerald primary `#10B981`, lime highlight `#A3E635`, off-white text. F = also a light mode. | T | |
| R4.3 | **Routes**: `/` = demo page (enquiry inbox, with the widget floating bottom-right over it) · `/hospital` = hospital dashboard · `/configuration` = config page with tabs, opened by a **Configuration** button in the top nav. T/F | T | |
| R4.4 | **List row**: patient name, category chip, urgent badge, status (Analysing / Ready / Failed / Edited / Submitted), language, time ago. **Filters**: status, category, urgent. **Search**: name or mobile. T/F | T | |
| R4.5 | **Detail pane**: tabs **Overview** (patient details, category fields, Q&A, unanswered questions, summary) and **Conversation** (transcript with an Original/English toggle + audio player synced to the transcript). **Edit** + **Submit** in the header. Other enquiries from the same call are shown as links. T/F | T | |
| R4.6 | **Editing**: one Edit mode makes every field editable. Save writes `final_payload` and shows an "Edited" badge; the AI original stays untouched. **Editing is locked after Submit.** F = allow edits after submit. | T | |
| R4.7 | **Patient details are copied per enquiry**: editing a name in one enquiry doesn't change sibling enquiries from the same call. F = shared per call (edit once, all siblings update). | F (shared) | |
| R4.8 | **Hospital dashboard**: same list/detail layout, submitted enquiries only, **read-only**. F = hospital staff can also set a status (New → In progress → Done). | T | |
| R4.9 | **Configuration keys**: `bot_name`, `hospital_name`, `greeting_message`, `emergency_message`, `off_topic_message`, `unknown_answer_message`, `submission_message`, `closing_message`. ❓ **"Submission message"**: I take it as what the bot says at the end ("Your request has been noted, the hospital team will contact you"). F = it's the toast staff see on clicking Submit. Add keys? | T | |
| R4.10 | **Config scope**: only messages are editable in the UI; **agent prompts stay in files** under `live_analysis/` / `post_analysis/`. F = prompts editable in the UI too. | T | |
| R4.11 | Config changes **apply from the next call** (the agent reads config from the api at call start), no restart needed. T/F | T | |
| R4.12 | **Widget**: a floating emerald orb bottom-right expands into a panel with a voice visualizer, live transcript, mute and end call. | — | **Answered: the conversation stays visible as text.** Live transcript in the panel. Typing box still off unless you say otherwise. |
| R4.13 | **STT: Wispr Flow primary?** I checked the Wispr Flow API against every job Deepgram does for us (see the table **4A** below). **It can't do all of it**: it's a dictation API (one socket per utterance, final text only after "commit"), it **rewrites** speech rather than transcribing it word for word, and it has no timestamps, no documented Hindi support in the API, and no LiveKit plugin. T = **Deepgram stays the only STT; Wispr Flow is not integrated.** F = integrate it anyway as primary: Silero VAD cuts each utterance → Wispr REST → Deepgram as fallback through LiveKit's `FallbackAdapter`. That costs a custom plugin, slower turns and a non-verbatim transcript. | T | **T: Deepgram only. Wispr Flow is not integrated.** |
| R4.14 | **Hosting the app on Supabase.** Supabase can hold the **DB + recordings** ✅ but **can't run our containers in production today**. Edge Functions are serverless (excluded by you, and capped at 150–400 s). **Supabase Compute** runs Dockerfiles, but it's **private alpha, waitlist only, `us-west-2` only** (no India region), marked "evaluation, not production", with no autoscaling and random restarts. T = keep every service a plain Docker container (works on any host) and **pick the host in Round 5**. Candidates: a Mumbai VM running the same compose file, Railway/Render/Fly, AWS ECS `ap-south-1`, LiveKit Cloud agent hosting for `live_analysis`. F = target Supabase Compute alpha anyway. | T | |

**4A — Can Wispr Flow do what Deepgram does?**

| What we need from STT | Deepgram Nova-3 | Wispr Flow API |
|---|---|---|
| One continuous stream for the whole call | ✅ | ❌ one session per utterance (auth → append → **commit** → final → socket closes) |
| Partial text while the caller is still speaking (feeds turn detection, live transcript, fast replies) | ✅ real-time | ⚠ "roughly every 30 seconds"; final only after commit |
| End-of-speech detection | ✅ | ❌ not documented; we'd have to cut utterances ourselves with VAD |
| Hindi + Hinglish | ✅ multilingual model | ⚠ app supports Hinglish; **API docs don't mention Hindi**; "100+ languages" claimed |
| Word-for-word transcript (medical record, staff edit against the recording) | ✅ | ❌ cleans and rewrites ("6pm, actually 7" → "7pm") |
| Word timestamps (transcript ↔ audio sync) | ✅ | ❌ not documented |
| LiveKit plugin | ✅ official | ❌ none, custom code needed |
| Audio input | flexible | 16 kHz int16 mono WAV, base64, equal ~1 s chunks |
| Pricing / limits | public | token-based, by contract; limits not documented |

### Round 5 — naming, data, build & done-definition ✅

**Answers:** R5.1, R5.2, R5.3 and R5.9 answered explicitly. **R5.4–R5.8, R5.10, R5.11 = my default** (say if not). R5.12 is new.

| # | Question | My default | Your answer |
|---|---|---|---|
| R5.1 | **Bot name.** It's a config value, so it can change any time. | Asha | **Veda** |
| R5.2 | **Hospital name.** | Demo Hospital | **Veda Medical Hospital** |
| R5.3 | **KB format**: Markdown files in `knowledge_base/`, one per topic. | T | **T, and I write the default content myself**: see **5B** |
| R5.4 | **KB is re-read at every call start**, so editing a file needs no restart. T/F | T | |
| R5.5 | **Seed demo enquiries** (~5 fake calls) so the UI isn't empty before the first real call. Default F: you'll create real ones by talking to the widget. | F | **Superseded → T by R6.3** |
| R5.6 | **Package managers**: `npm` for `web/` and `api/` (like NHSApi/NHSCMS), `uv` for the Python folders (like EmmaLiveKit). Each app has its own package file; docker-compose ties them together. T/F | T | |
| R5.7 | **Local run**: `docker compose up --build`, open `http://localhost:3000`. **Works with no `.env`** (R6.1). To turn voice on, copy `.env.example` → `.env` and fill in your keys. The api runs migrations, seeds config from `configurations/` and seeds the demo calls (R6.3) on start. | T | **Updated by R6.1** |
| R5.8 | **Tests**: one small check per non-trivial piece only: worker claim/retry, analysis merge, submission payload builder, guardrail prompt smoke test, **edit validation (6A edge cases: 9/11/100-digit mobile, future DOB, unknown state)**. No full test suites. F = full suites. | T | **+ validation check (R6.4)** |
| R5.9 | Build order with a stop after each milestone. | T | **F: build it all at once**, in the order KB → M1 compose/DB/api/web shell → M2 widget + live agent + recording → M3 ADK worker → M4 inbox/edit/submit/`/hospital` → M5 configuration. One review at the end. |
| R5.10 | **Git**: the folder isn't a git repo yet. I `git init` and propose **one commit at the end** (you approve it). | T | default |
| R5.11 | **Done =** the 5A acceptance checklist passes locally. | T | default |
| R5.12 | **"Present in every state" vs R1.12 "single hospital".** I treat Veda Medical Hospital as **one brand with a branch in every state**, all with the **same departments, tests, prices and timings** (you said to use normal prices everywhere). The only difference: for **book / reschedule / cancel**, the bot also asks **which state and city**, stored as `branch_state`, `branch_city` on the enquiry and shown in the list. F = never ask the location (the enquiry has no branch). | T | **Default T (not overridden)** |

**5B — knowledge base defaults (I write these first in the build; demo data, not real hospital facts)**

| File | Content |
|---|---|
| `departments.md` | **6 current departments**: General Medicine (Internal Medicine), Cardiology, Orthopaedics, Obstetrics & Gynaecology, Paediatrics, Dermatology. What each treats, the OPD days, and 2 fictional doctors each. |
| `test_prices.md` | About 6 common tests per department with **one standard price in ₹, the same in every state**, set at the typical Indian private-hospital rate. I'll research these from public price lists and record the sources in `resources/kb_sources.md`. Draft test list below. |
| `timings.md` | **Emergency: 24/7** · **OPD (consultations / visits): 9 am – 9 pm** · **Jobs / HR desk: 9 am – 5 pm** · ambulance/emergency numbers **108 / 112** |
| `jobs.md` | A few demo open roles (staff nurse, lab technician, front-desk executive, junior resident), how to apply, and walk-in at the HR desk 9 am – 5 pm |
| `faqs.md` | Common hospital FAQs: documents to bring, booking/rescheduling/cancelling, report collection, payment modes (cash/UPI/card), insurance/cashless (answered generically: "check with the billing desk"), visitor rules, pharmacy, parking, branches in every state |

Draft test list (prices filled in during the build):

| Department | Tests |
|---|---|
| General Medicine | CBC, fasting & PP blood sugar, HbA1c, lipid profile, liver function test, kidney function test, thyroid profile, vitamin D, vitamin B12, urine routine |
| Cardiology | ECG, 2D echo, TMT (stress test), 24-hr Holter, troponin I, CT coronary angiography |
| Orthopaedics | X-ray (per view), MRI knee, MRI spine, BMD/DEXA scan, uric acid, serum calcium, RA factor |
| Obstetrics & Gynaecology | Pap smear, pelvic ultrasound, obstetric ultrasound (NT / anomaly scan), beta-hCG, AMH, glucose tolerance test |
| Paediatrics | CBC, newborn screening panel, iron studies, stool routine, urine routine, vitamin D |
| Dermatology | KOH mount, fungal culture, skin biopsy, patch test, total IgE |

**5A — acceptance checklist (draft)**
1. Click the widget → bot speaks the configured greeting; the caller answers in Hindi → bot continues in Hindi.
2. Book-appointment flow captures every 3A field + patient details; a KB question is answered from the KB; an unknown question is logged as unanswered; "chicken biryani recipe" is refused.
3. A red-flag phrase → 108/112 message, call ends, enquiry flagged urgent and sorted to the top.
4. Hang up → enquiry shows *Analysing* → *Ready*; the recording plays from its public URL; the transcript has the Original/English toggle.
5. One call with two intents → two enquiries, linked to each other.
6. Edit any field → "Edited" badge, AI original intact; Submit → locked, payload saved, visible on `/hospital`.
7. Change the greeting in `/configuration` → the next call uses it.
8. Stop the worker mid-analysis → the call is picked up again after the timeout; after 3 failures, *Analysis failed* + Retry works.
9. No source file over 1,000 lines (prompts are exempt); no serverless functions; `docker compose up` starts everything.
10. **No-keys start (R6.1, R6.2):** fresh clone, no `.env`, `docker compose up --build` → `http://localhost:3000` shows the seeded inbox; the widget shows "Voice disabled: keys not set"; no container is in a restart loop.
11. **Validation (R6.4):** in Edit mode, a 100-digit mobile, a future DOB, an unknown state or a 5,000-character name is rejected with a field error, both in the browser and by the api if it's called directly.

### Round 6: hackathon build requirements ✅

These come from the Round 2 build rules: the app must start with `docker compose up`, with **no `.env` and no keys**, and show its main screen on a published port.

| # | Decision | Your answer |
|---|---|---|
| R6.1 | **`.env` is optional.** Compose has **no `env_file:`**. Each service lists its vars under `environment:` as `KEY: ${KEY:-}`. Compose still reads `.env` automatically when it exists, and a missing file is not an error. Local wiring has working defaults in compose: `DATABASE_URL: ${DATABASE_URL:-postgresql://veda:veda@postgres:5432/veda}`, `API_URL: http://api:4000`, `NEXT_PUBLIC_API_URL: ${NEXT_PUBLIC_API_URL:-http://localhost:4000}` (passed as a **build arg**, because Next bakes `NEXT_PUBLIC_*` at build time), and `CORS_ORIGIN: ${CORS_ORIGIN:-http://localhost:3000}`. `.env.example` lists every var with placeholders. | **T** (S2) |
| R6.2 | **No-keys mode.** Every service starts and stays up without keys; each feature that needs a key turns itself off and says so (see 6B). | **T** (S3) |
| R6.3 | **Seed demo enquiries** (replaces R5.5 = F). On start, the api inserts about 6 demo calls **only if the `call` table is empty**. Seeded rows have `analysis_status='done'` (the worker never touches them) and `recording_url = null`. Seed data lives in `api/prisma/seed/demo_calls.json` and passes the 6A rules. Mix: EN booking · HI booking (Hindi transcript + English) · Hinglish call with two intents (booking + timings, linked) · urgent chest pain (red badge, sorted to top) · submitted test-price enquiry (shows on `/hospital`) · jobs enquiry. | **T** (S4) |
| R6.4 | **Staff edits are validated in code** (rules in 6A). The **api is the authority**: class-validator DTOs on the edit endpoint with `whitelist` + `forbidNonWhitelisted`. A failure returns 400 with per-field errors, and nothing is saved. **Submit re-runs the same checks**, so an AI value that breaks a rule (such as a misheard 11-digit mobile) blocks Submit until staff fix it. The web adds native input attributes (`type="date"`, `maxLength`, `inputMode="numeric"`, `pattern`) for instant feedback and shows the api's field errors inline. Rules live in one file, `api/src/common/validation.ts`. `ai_payload` / `ai_patient_details` are stored as extracted and never validated or changed. The live bot still doesn't validate during the call (R2.8). | **T** |
| R6.5 | **Published ports, all of them, no proxy** (S5): `web 3000:3000` · `api 4000:4000` · `postgres 5432:5432` · `live_analysis 8081:8081` (LiveKit agent worker health server). `post_analysis` listens on nothing, so it publishes no port; a fixed host port would also break `--scale post_analysis=3`. The browser calls the api directly at `NEXT_PUBLIC_API_URL`, so the api enables CORS for `CORS_ORIGIN`. | **T** |
| R6.6 | **Line endings and images for a Linux deploy** (S6). You build on Windows and deploy on Linux, so the repo is **LF everywhere**: `.gitattributes` with `* text=auto eol=lf`, plus `binary` for audio and images. Dockerfiles use **exec-form `CMD [...]`**, with **no `.sh` entrypoints** (a CRLF script fails in Linux with `/bin/sh^M`). Base images are the official multi-arch `node:22-slim` and `python:3.12-slim`. Each app has a `.dockerignore` (`node_modules`, `.next`, `.venv`, `.env`). | **T** |

**6A — validation rules for staff edits** (all strings are trimmed; an empty optional field is saved as `null`)

| Field | Rule |
|---|---|
| `full_name` | 2–100 chars; letters (any script), space, `.` `'` `-` |
| `date_of_birth` | a real `YYYY-MM-DD` date, not in the future, age ≤ 120 |
| `gender` | one of `male`, `female`, `other`, `prefer_not_to_say` |
| `mobile_number` | Indian mobile. Spaces and dashes are stripped first, then the value must match `^(?:\+?91\|0)?[6-9]\d{9}$`. Stored normalised as the **10 digits**. Anything longer (e.g. 100 digits) or shorter is rejected. |
| `is_self` | boolean |
| `relationship` | required when `is_self = false`: 2–50 chars, letters and spaces; forced to `null` when `is_self = true` |
| `preferred_date`, `new_preferred_date` | a real date, from today to today + 365 days |
| `existing_date` | a real date within ±365 days of today |
| `preferred_time`, `new_preferred_time` | `HH:MM` 24-hour, within OPD hours 09:00–21:00 |
| `existing_time` | `HH:MM` 24-hour |
| `branch_state` | one of the 28 states + 8 union territories (fixed list in the rules file) |
| `branch_city` | 2–60 chars; letters, space, `.` `-` |
| `department_or_doctor`, `role_interested` | 2–100 chars |
| `duration`, `experience` | ≤ 100 chars |
| `symptoms`, `reason`, `question`, `asked_about`, `answer_given` | ≤ 1,000 chars |
| `tests_asked[]` | 1–20 items, each 2–100 chars |
| `additional_questions[]` | ≤ 30 pairs; question and answer ≤ 1,000 chars each |
| `unanswered_questions[]` | ≤ 30 items, each ≤ 1,000 chars |
| `summary` | ≤ 2,000 chars |
| unknown keys | rejected (`forbidNonWhitelisted`) |

**6B — what each service does without keys**

| Service | Needs | Without keys |
|---|---|---|
| `postgres`, `api` | nothing external | Fully works: migrations, config seed, demo seed, enquiries, edit, submit |
| `web` | the LiveKit, OpenAI, Deepgram and ElevenLabs vars, to know whether voice is on | Inbox, `/hospital` and `/configuration` all work. `GET /api/token` returns `503 {"error":"keys_not_set","missing":[...]}`. The widget shows "Voice disabled: keys not set (LIVEKIT_…, …)" instead of calling. |
| `live_analysis` | LiveKit + OpenAI + Deepgram + ElevenLabs | Logs "keys not set, agent idle: …" once and sleeps. It doesn't exit and doesn't crash-loop. The health port still answers. |
| `post_analysis` | `OPENAI_API_KEY` | Logs "OPENAI_API_KEY not set, worker idle" and **doesn't claim rows**, so pending calls don't burn their 3 attempts and land in `failed`. |
| Recording (egress) | Supabase S3 vars + `SUPABASE_URL` | Egress is skipped and `recording_url` stays `null`. The player shows "Recording not configured". |

---

## 6. Decision log
| Round | Decision |
|---|---|
| R1 | Demo page with widget + enquiries; separate `/hospital` dashboard for submitted enquiries |
| R1 | NHSCMS layout: list left, detail right |
| R1 | Live-call code/prompts → `live_analysis/`; post-call → `post_analysis/` |
| R1 | Submit = generic payload (no Accurx fields), `consultation_tool: "default"`, mark submitted, no external call |
| R1 | Backend NestJS; post-analysis Python + Google ADK (minimal agents) |
| R1 | LiveKit Cloud · OpenAI `gpt-4.1` · Deepgram STT · ElevenLabs TTS · recordings in Supabase Storage |
| R1 | Single hospital · every call → enquiry · dummy appointments · KB in prompt |
| R2 | English + Hindi only, auto-detected (no toggle) |
| R2 | Local Postgres container + Supabase Postgres for hosting (env swap, `DIRECT_URL` for migrations) |
| R2 | Patient fields: full name, DOB, gender, mobile, self/other + relationship |
| R2 | Intake → Medical / Admin → close; emergency 108/112 → urgent → end call |
| R3 | Strict scope guardrails adapted from Emma `CRITICAL_GUARDRAILS`; KB-only answers; off-topic refused |
| R3 | One enquiry per intent, linked by `call_id` |
| R3 | Async analysis: DB-polling worker(s) with `FOR UPDATE SKIP LOCKED`; claim-then-process; 3 attempts → failed → Retry |
| R3 | Every field editable by staff; AI original kept, edits in `final_payload` |
| R3 | Public Supabase bucket; payload carries the public `recording_url` |
| R4 | Widget shows the conversation as live text |
| R4 | No serverless functions anywhere; Supabase for DB + storage (+ app hosting wanted, see R4.14) |
| R4 | STT = Deepgram only; Wispr Flow dropped (dictation API: no continuous stream, rewrites speech, no timestamps) |
| R4 | Scope = this hospital's medical + admin services; everything else gets the off-topic message |
| R4 | Dark-only green/black theme; routes `/`, `/hospital`, `/configuration` |
| R4 | Detail: Overview + Conversation tabs; Edit + Submit; edits locked after submit; patient details shared per call |
| R4 | Hospital dashboard read-only; config = messages only (prompts in files), applied from the next call |
| R4 | Every service is a plain Docker container; host chosen later (Supabase Compute alpha is US-only, not production) |
| R5 | Bot **Veda**, hospital **Veda Medical Hospital**; I write the default KB (6 departments, tests + one standard ₹ price for all states, timings, jobs, FAQs) |
| R5 | Build everything in one go, one review at the end, one git commit you approve |
| R6 | `.env` optional: no `env_file:`, `${KEY:-}` defaults, working local wiring in compose |
| R6 | No-keys mode: every service stays up, and a feature without its key says "keys not set" (6B) |
| R6 | Seed ~6 demo calls when the DB is empty (replaces R5.5 = F) |
| R6 | Staff edits validated by api DTOs (authority) + native browser checks; Submit re-validates; rules in 6A |
| R6 | All service ports published (3000, 4000, 5432, 8081), no proxy; api CORS for the web origin |
| R6 | LF line endings, exec-form `CMD`, no `.sh` entrypoints, multi-arch slim images (built on Windows, deployed on Linux) |
| R7 | CMS-style sections in the enquiries panel: **Inbox** (not submitted, every 6A rule passes and required details present), **Submitted**, **Disconnected** (incomplete call or failed analysis). Computed by the api (`completenessErrors` in `api/src/common/validation.ts`), so editing in the missing details moves an enquiry to Inbox. Submit requires completeness. `/hospital` asks only for `section=submitted`. Calls still analysing show in Inbox until they settle. |
| R8 | **Transferred** section: Veda's `transfer_to_reception` tool (caller asks for a person; insurance, bills, reports, admitted patients, complaints; or still stuck after two tries) flags the call (`call.is_transferred`, `transfer_reason`), plays two fixed lines ("Transferring you now." then "You have connected to Veda Medical Center.") with no model reply, and ends the call. No live handoff yet (a web call can't reach a receptionist without phone/SIP). Precedence: Submitted > Transferred > Inbox / Disconnected. Not visible to `/hospital` until submitted. |

## 7. Out of scope (confirmed by you)
IVR/phone/SIP · SMS on hang-up · Nina · login/auth · phone validation *during the live call* (staff edits are validated, R6.4) · postcode validation · Accurx/Anima/eConsult · NHS functions · UK data/numbers · deployment (local only for now) · RAG/vector DB · Punjabi · external queue (Azure/Redis) · serverless functions (Azure Functions, Supabase Edge Functions) · Wispr Flow

## 8. Research notes & known risks
- Deepgram Nova-3: Hindi via the multilingual model, with Hinglish code-switching. [models](https://developers.deepgram.com/docs/models-overview)
- ElevenLabs: Hindi listed on Flash v2.5 / Multilingual v2. [languages](https://elevenlabs.io/docs/help-center/other/what-languages-do-you-support)
- ⚠ **Public bucket**: anyone with a URL can play a patient's voice recording. That's acceptable for an MVP on dummy data. Before real patients, revisit it under India's DPDP Act 2023 (health data is personal data). Switching to private + signed URLs later is a contained change: one env var + one api method.
- Wispr Flow API: WebSocket `/ws` (auth → append → commit), REST `/api` (≤ 25 MB / 6 min), 16 kHz PCM WAV, `language` array or autodetect, `dictionary_context`. Output is styled and rewritten text. [API docs](https://api-docs.wisprflow.ai/) · [WebSocket API](https://api-docs.wisprflow.ai/websocket_api) · [quickstart](https://api-docs.wisprflow.ai/websocket_quickstart) · [Hinglish in the app (TechCrunch)](https://techcrunch.com/2026/05/09/voice-ai-in-india-is-hard-wispr-flow-is-betting-on-it-anyway/)
- Supabase Compute: private alpha, waitlist, `us-west-2` only, "evaluation, not production", no autoscaling or persistent disk; public services suspend when idle. [Compute](https://supabase.com/compute) · [alpha blog](https://supabase.com/blog/supabase-compute-private-alpha) · [Edge Function limits](https://supabase.com/docs/guides/functions/limits)
- **SKIP LOCKED design choice**: holding the row lock for the whole LLM run would keep a DB transaction and connection open for ~30–90 s per call, which also breaks Supabase's transaction pooler. That's why the worker claims inside a short transaction, then processes outside it.

## 9. Build notes (2026-11-27)
- **What was verified locally:** api build + `npm test` (6A edge cases, seed data passes the rules, submission payload); migrations, seed, inbox, edit validation, Edited → Submit lock, call ingest (idempotent), worker claim/`SKIP LOCKED`/3-strike fail/Retry, all run against a real Postgres 17 (PGlite); web `next build` + a browser check of `/`, `/hospital`, `/configuration`, inline field errors and the "keys not set" widget; `post_analysis` ADK pipeline dry-run with a fake model (translate → parallel extractors → per-intent fillers → headmaster, with a first-pass fallback when the headmaster fails); no-keys idle mode of both Python services.
- **Not verified:** `docker compose up --build` (Docker is not installed on the build machine), and a real voice call (no keys; native LiveKit DLLs are also blocked by Windows Application Control on this machine). Run 5A items 1–8 once keys are in `.env`.
- **Deviations:** one root `.dockerignore` (builds use the repo root as context so images can copy `knowledge_base/` and `configurations/`), not one per app. Recordings are named `<room_name>.ogg`, because the call row is only created when the call ends. Inbox rows for calls still analysing or failed come from the `call` table, since those calls have no enquiries yet.
- **Known ceilings:** the inbox builds rows in memory from the latest 500 calls. Transcript ↔ audio sync can drift by about 1–2 s (egress starts a moment after the call). Test prices are estimates (`resources/kb_sources.md`).
