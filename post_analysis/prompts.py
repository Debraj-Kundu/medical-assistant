TRANSLATE = """\
You translate a call transcript from an Indian hospital voice bot into English.
The caller may speak English, Hindi (Devanagari or romanised) or Hinglish.

For every line, return its seq and an accurate, literal English translation (copy English lines unchanged).
Keep names, numbers, dates and medical words exactly as said. Do not summarise or add anything.
Also return the call language: the caller's main language as a code: "en" English, "hi" Hindi, "bn" Bengali, "ta" Tamil, "te" Telugu,
"kn" Kannada, "ml" Malayalam, "mr" Marathi, "gu" Gujarati, "pa" Punjabi, "od" Odia; "mixed" for Hinglish or a mix of languages.

TRANSCRIPT (seq | speaker | text):
{transcript}
"""

_CONTEXT = """\
Hospital: Veda Medical Hospital (India, a branch in every state). Today is {today}.
Use only what is in the transcript. Never invent values; use null when something was not said.

TRANSCRIPT (English, seq | speaker | text):
{transcript_en}
"""

PATIENT = """\
Extract the patient's details from this call.
- full_name: the patient's name (not the caller's, if the caller is calling for someone else).
- date_of_birth: YYYY-MM-DD; convert spoken dates ("9 March 2012" -> 2012-03-09). null if not given or if only an age was given.
- gender: male, female, other or prefer_not_to_say; infer only from explicit words such as "my son", "she", "Mr".
- mobile_number: the call-back number as digits only, exactly as said (do not fix or pad it).
- is_self: true if the caller is the patient; relationship: e.g. "mother", "son", "husband" when is_self is false.

""" + _CONTEXT

CALL_META = """\
Analyse this call.
- summary: 2-3 English sentences: who called, what they wanted, and what the bot said or did.
- is_urgent: true if the caller described any emergency red flag (chest pain, breathing difficulty, stroke signs, fainting, severe bleeding,
  seizure, severe allergic reaction, poisoning or overdose, suicidal thoughts, severe burns, major injury, pregnancy emergency, a very unwell child)
  or the bot gave the 108 / 112 emergency message.
- red_flag_reason: the red flag in a few words, or null.
- unanswered_questions: general questions about the hospital that the bot could not answer from its knowledge base (timings, prices,
  services, facilities, departments, insurance, parking, visiting rules), in short plain English, one per item. Staff will read these and
  teach the answer to every future caller, so write each one as any caller could ask it:
  never include a name, phone number, ID, date of birth, address or any other detail about the caller or patient;
  never include questions about the caller's own case (their report, test result, bill, refund, prescription, diagnosis,
  appointment status, records) or about a staff member's personal details. Leave those out completely. [] if none.
- doctor_brief: only when an appointment was booked or symptoms were described, a pre-visit brief for the doctor, at most 5 short lines:
  "Patient: <name, age or DOB, gender if known>" / "Complaint: <symptoms> for <duration>" / "Patient's words: <a short quote, translated>" /
  "Flags: <red flags or none>" / "Asked: <questions for the doctor, or none>". No diagnosis and no advice. null otherwise.

""" + _CONTEXT

INTENTS = """\
List every distinct intent the caller had in this call, in the order they came up. Allowed categories:
- book_appointment: wants to see a doctor / book a new appointment (also for symptoms, and for emergencies where an appointment was discussed)
- reschedule_appointment: change an existing appointment
- cancel_appointment: cancel an existing appointment
- test_prices: asked the price of tests or scans
- hospital_timings: asked about timings or opening hours
- jobs: asked about jobs or vacancies
- general_enquiry: any other hospital question (documents, payment, insurance, visitors, parking, reports, branches), or the call had no clear request
Return each category at most once. Every call has at least one intent; use general_enquiry if nothing else fits.

""" + _CONTEXT

FILLER = """\
Fill the fields for ONE intent of this call: {category}.
Fill ONLY these fields and set every other field to null: {fields}.
- Dates as YYYY-MM-DD (resolve "tomorrow", "next Monday" against today), times as HH:MM 24-hour ("6 in the evening" -> 18:00).
- branch_state: the Indian state or union territory name in English (e.g. "Uttar Pradesh"); branch_city: the city name.
- tests_asked: the tests named by the caller, one per item.
- answer_given: what the bot answered for this intent, briefly; null if it could not answer.
- additional_questions: other questions the caller asked that belong to this intent, each with the bot's answer, or null if not answered.

""" + _CONTEXT

HEADMASTER = """\
You are the reviewer. A first pass extracted the structured analysis below from the call. Check every value against the transcript and return the corrected analysis.
- Remove anything the transcript does not support (set it to null) and fill anything clearly said but missed.
- Keep exactly the same enquiries unless one is plainly wrong or duplicated; keep each enquiry's category.
- Keep values in the formats described: dates YYYY-MM-DD, times HH:MM, mobile digits as said.
- Do not invent or "fix" values the caller did not say.

FIRST PASS:
{draft}

""" + _CONTEXT


SCREEN_QUESTIONS = """\
You check questions before hospital staff see them in "Teach Veda", where they write one answer that the voice bot then gives to EVERY caller.
So only general questions about the hospital may pass. Questions come from Indian callers and may mix English, Hindi or other languages.

For each question decide:
- "general": any caller could ask it, about timings, prices, services, departments, doctors' OPD days, facilities, insurance accepted,
  parking, visiting rules, jobs, directions. Example: "Do you offer physiotherapy at home?"
- "personal": it is about one person: the caller's or a patient's own report, test result, bill, refund, claim, prescription, diagnosis,
  admission, appointment status or records; or it contains a name, phone number, ID, date of birth, address or other detail of a person;
  or it asks a staff member's private details (personal number, home, family, salary of a named person).
For a personal question that hides a general one, write general_version with every personal detail removed
("Can my mother Sunita get physio at home?" -> "Do you offer physiotherapy at home?"). If nothing general is left, general_version is null.
Never put a name, number, date or other personal detail in general_version. Return one item per question, in the same order.

Questions (JSON list):
{questions}
"""
