# Phone line setup (Plivo + LiveKit SIP)

The agent code is the same for web and phone. These steps connect a Plivo number to it.
Follow the official guides for the exact screens: [LiveKit: Plivo](https://docs.livekit.io/telephony/start/providers/plivo/) ·
[Plivo: LiveKit](https://www.plivo.com/docs/voice-agents/sip-trunking/integration-guides/livekit).

## 1. Inbound: patients call Veda
1. Plivo console → SIP Trunking → create an **inbound trunk**. Primary URI = your LiveKit project's SIP URI
   (LiveKit Cloud → Settings → SIP URI), with the transport the guide shows.
2. Attach your Plivo phone number to that trunk.
3. LiveKit: create an **inbound trunk** for that number, and a **dispatch rule** (individual rooms) that dispatches the agent
   **`veda`**. No metadata is needed: phone calls run the normal intake flow, and the caller's number is read from the line.
4. Calls to India: keep the LiveKit project region in India (the worker registers in "India South").

## 2. Outbound: call-backs, follow-ups, warm transfer
1. Plivo → create an **outbound trunk** (username + password). Note its termination domain (`….zt.plivo.com`).
2. LiveKit → create an **outbound trunk** with that address, the credentials and your Plivo number as caller ID.
3. Put its id in `.env`: `SIP_OUTBOUND_TRUNK_ID=ST_…`. That turns on 📞 Follow-up call, missed-call call-back and warm transfer.
4. Warm transfer: `RECEPTION_PHONE=+91…`, a real person's phone. Veda dials it, says who is calling and why, then leaves the two talking.

## 3. Missed-call call-back
1. The api must be reachable from the internet (e.g. `ngrok http 4000` during the demo).
2. Plivo → Voice → Applications → new app. **Answer URL** = `https://<public-api>/v1/telephony/plivo/missed-call?key=<PLIVO_WEBHOOK_KEY>`, method POST.
3. Attach a **second** Plivo number to this app (the first one goes to the inbound trunk).
4. The api rejects the call (the patient pays nothing) and Veda calls them back in about 4 seconds (`CALLBACK_DELAY_MS`).

## Indian numbers
An Indian Plivo number needs KYC paperwork and can take time. Without it, everything still works in the browser:
the 🎙 widget, "Test follow-up" and the interpreter. The phone buttons then say the line is not configured.
