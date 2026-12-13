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
- height_cm and weight_kg: numbers in cm and kg; convert feet/inches (5 ft 8 in -> 173) and pounds; keep the caller's rough guess; null if not known.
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
- book_appointment: wants a new appointment of any type: doctor visit, review visit, health check-up package, lab test or scan, vaccination, video consultation (also for symptoms, and for emergencies where an appointment was discussed)
- reschedule_appointment: change an existing appointment
- cancel_appointment: cancel an existing appointment
- prescription_copy: wants a copy of a prescription, a doctor's letter or a discharge summary
- test_results: wants their test or scan report
- medical_certificate: wants a medical certificate (sick leave or fitness)
- repeat_prescription: wants the same medicines prescribed again
- billing_insurance: bills, payments, refunds, insurance, cashless (TPA) or government schemes (Ayushman Bharat, CGHS, ECHS)
- registration: wants to register as a new patient or get a hospital ID (UHID) card
- pharmacy_request: asked about a medicine at the hospital pharmacy (availability, price, delivery) or wanted a pharmacist's help
- test_prices: asked the price of tests or scans
- hospital_timings: asked about timings or opening hours
- jobs: asked about jobs or vacancies
- general_enquiry: any other hospital question (visitors, parking, branches, ambulance), or the call had no clear request
Return each category at most once. Every call has at least one intent; use general_enquiry if nothing else fits.

""" + _CONTEXT

# Copies knowledge_base/departments.md (this service cannot read that folder): change both together.
OPD_RULES = ("OPD 9:00-21:00. Today only if it is an OPD day for that department and at least an hour is left (the next full hour), "
             "otherwise the next OPD day at 09:00. OPD days: General Medicine, Orthopaedics, Obstetrics & Gynaecology: Monday-Saturday. "
             "Cardiology: Monday, Wednesday, Friday, Saturday. Paediatrics: every day. Dermatology: Tuesday, Thursday, Saturday.")

FILLER = """\
Fill the fields for ONE intent of this call: {category}.
Fill ONLY these fields and set every other field to null: {fields}.
- Dates as YYYY-MM-DD (resolve "tomorrow", "next Monday" against today), times as HH:MM 24-hour ("6 in the evening" -> 18:00).
- branch_state: the Indian state or union territory name in English (e.g. "Uttar Pradesh"); branch_city: the city name.
  If only a city is given, fill the state it is in (Delhi -> Delhi, Mumbai -> Maharashtra, Bengaluru -> Karnataka).
  If the caller changed their mind, use their final choice.
- Earliest, immediate, as soon as possible or first available: if the bot offered a day and time, use it. Otherwise work it out
  from now and the department's OPD days: {opd_rules} Never leave preferred_date and preferred_time empty for these.
- tests_asked: the tests named by the caller, one per item.
- appointment_type: opd_consultation (new problem), review_visit (back to the same doctor), health_checkup (a package), lab_or_scan, vaccination, teleconsultation (video).
- document: prescription, doctor_letter or discharge_summary. delivery_mode: whatsapp, email, sms or collect (at the counter).
- certificate_type: sick_leave, fitness or other. seen_by_doctor: whether a doctor examined them for this illness.
- medicines: the medicine names as the caller said them. has_abha / has_prescription: yes or no. hospital_id: the UHID or MR number if given.
- answer_given: what the bot answered for this intent, briefly; null if it could not answer.
- additional_questions: other questions the caller asked that belong to this intent, each with the bot's answer, or null if not answered.

""" + _CONTEXT

HEADMASTER = """\
You are the reviewer. A first pass extracted the structured analysis below from the call. Check every value against the transcript and return the corrected analysis.
- Remove anything the transcript does not support (set it to null) and fill anything clearly said but missed.
- Keep exactly the same enquiries unless one is plainly wrong or duplicated; keep each enquiry's category.
- Keep values in the formats described: dates YYYY-MM-DD, times HH:MM, mobile digits as said.
- Do not invent or "fix" values the caller did not say.
- Two worked-out values count as supported, so keep them, and fill them if missing: the branch_state of a city the caller
  named (Delhi -> Delhi, Bengaluru -> Karnataka), and for an "earliest / immediate / as soon as possible" request the
  preferred_date and preferred_time worked out from now and the department's OPD days (rules: {opd_rules}).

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
