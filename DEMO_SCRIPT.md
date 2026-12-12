# Demo Script: Booking an Appointment with Veda

**Length:** about 2.5 minutes of call, plus 30 seconds on the dashboard
**Story:** A son books an orthopaedics appointment for his mother's knee pain, then asks for an X-ray price.
**Recording date:** Monday 30 Nov 2026. If you record on another day, change the dates in lines 11–13 so that "Sunday" is the coming Sunday and "Monday" is the day after it.

## What this flow shows (in order)
| # | Capability | Where it happens |
|---|---|---|
| 1 | Greeting and the list of services | Bot opens the call |
| 2 | Handles a call for a relative without asking "Is this for yourself?" | Line 2 |
| 3 | Takes the caller's details first, then the patient's | Lines 3–6 |
| 4 | Reads the date of birth back to confirm it | Line 7 |
| 5 | Suggests a department from the symptom without giving a diagnosis | Line 9 |
| 6 | Checks the department's OPD days ("Ortho is closed on Sunday") | Line 12 |
| 7 | Silent handoffs: Intake → Medical → Admin | After lines 7 and 14 |
| 8 | Answers a price question from the knowledge base | Line 15 |
| 9 | Reads back a summary, then ends the call | Lines 16–17 |
| 10 | The request appears on the hospital dashboard | After the call |

## Before you record
- Use a quiet room and a headset mic. Leave about half a second of silence after the bot finishes before you speak.
- Clear old test enquiries so the new request is at the top of the hospital inbox.
- Open two tabs: the voice widget (`/`) and the hospital inbox (`/hospital`).
- Give **one answer per turn**. The bot asks one question at a time, so the demo feels natural when you answer only what it asked.
- Don't say "chest pain", "breathing" or "fainted". Those words trigger the emergency flow.

## The call
Bot lines are approximate because the model words them itself. Wait for the bot's question, then say your line.

| # | Speaker | Line |
|---|---|---|
| 0 | **Veda** | *Namaste! I am Veda, the virtual assistant of Veda Medical Hospital... How can I help you today?* |
| 1 | **You** | Hi, I'd like to book a doctor's appointment for my mother. |
| 2 | Veda | *Sure. May I have your name first?* |
| 3 | **You** | Rahul Verma. |
| 4 | Veda | *And your mobile number?* |
| 5 | **You** | 98765 43210. |
| | Veda | *That's 9-8-7-6-5-4-3-2-1-0, correct?* → **You:** Yes. |
| 6 | Veda | *What is your mother's full name?* → **You:** Sunita Verma. |
| 7 | Veda | *Her date of birth?* → **You:** 12th August 1962. |
| | Veda | *So that's the 12th of August 1962, is that correct?* → **You:** Yes. |
| | | *(silent handoff to the medical agent)* |
| 8 | Veda | *What is the reason for the visit?* |
| 9 | **You** | She's had pain in her right knee, it gets worse on the stairs. |
| | Veda | *How long has she had it?* → **You:** About three weeks. |
| 10 | Veda | *Orthopaedics would be the right department... Any preferred doctor?* → **You:** No, anyone is fine. |
| 11 | Veda | *Which state and city would you like to visit?* → **You:** Pune, Maharashtra. |
| 12 | Veda | *Preferred date and time?* → **You:** This Sunday morning. |
| | Veda | *Orthopaedics OPD runs Monday to Saturday. Would another day work?* ⭐ |
| 13 | **You** | Then Monday, the 7th, around 11 am. |
| 14 | Veda | *Anything else I can help with?* → **You:** Yes, how much does a knee X-ray cost? |
| | | *(silent handoff to the admin agent)* |
| 15 | Veda | *An X-ray is ₹400 per view.* → **You:** Okay, that's all. |
| 16 | Veda | *Summary: appointment request for Sunita Verma, Orthopaedics, Pune, Monday 7th December at 11 am; call-back on 98765 43210; X-ray price query. Is that correct?* |
| 17 | **You** | Yes, that's right. |
| | Veda | *Your request has been noted... Thank you for calling Veda Medical Hospital. Take care, goodbye!* *(the call ends)* |

## After the call (30 seconds)
1. Switch to the `/hospital` tab and refresh it. Show the new enquiry with patient, department, branch, date and time all filled in.
2. Open `/analytics` and show the call counted there.
3. Closing line for the voiceover: *"An appointment request taken in under three minutes, with no staff involved, and ready for the team to confirm."*

## Optional 20-second extras (record separately and cut in)
- **Hindi switch:** at line 9, answer in Hindi: *"Unke right ghutne mein teen hafte se dard hai."* The bot replies in Hindi.
- **Guardrail:** at the end, ask *"What medicine should she take?"* The bot says the doctor will advise at the appointment.
- **Off-topic:** *"Who won the cricket match yesterday?"* The bot politely steers back to hospital services.
