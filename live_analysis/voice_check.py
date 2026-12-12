"""Voice clarity check, by round trip: Cartesia speaks a typical hospital sentence, OpenAI transcribes it, and the score is how
close the transcript is to what was meant (1.0 = every word came through). The current voice for each language is compared
with Cartesia's other female voices for that language. Prints voice names and scores only, never keys.

Run inside the agent container:  docker compose exec live_analysis .venv/bin/python voice_check.py [lang ...]"""
import asyncio
import io
import os
import re
import sys
import unicodedata
from difflib import SequenceMatcher

import httpx
from openai import AsyncOpenAI

from main import CARTESIA_CODES, CARTESIA_VOICES

SAMPLES = {
    "en": "Namaste, I have noted your appointment request for Monday morning. The hospital team will call you back to confirm.",
    "hi": "नमस्ते, मैंने सोमवार सुबह के लिए आपका अपॉइंटमेंट नोट कर लिया है। अस्पताल की टीम आपको कॉल करके पुष्टि करेगी।",
    "bn": "নমস্কার, আমি সোমবার সকালের জন্য আপনার অ্যাপয়েন্টমেন্টের অনুরোধ নোট করেছি। হাসপাতালের টিম আপনাকে ফোন করে নিশ্চিত করবে।",
    "gu": "નમસ્તે, મેં સોમવાર સવાર માટે તમારી એપોઇન્ટમેન્ટની વિનંતી નોંધી છે. હોસ્પિટલની ટીમ તમને ફોન કરીને પુષ્ટિ કરશે.",
    "kn": "ನಮಸ್ಕಾರ, ಸೋಮವಾರ ಬೆಳಿಗ್ಗೆಗೆ ನಿಮ್ಮ ಅಪಾಯಿಂಟ್ಮೆಂಟ್ ವಿನಂತಿಯನ್ನು ನಾನು ಬರೆದುಕೊಂಡಿದ್ದೇನೆ. ಆಸ್ಪತ್ರೆಯ ತಂಡ ನಿಮಗೆ ಕರೆ ಮಾಡಿ ಖಚಿತಪಡಿಸುತ್ತದೆ.",
    "ml": "നമസ്കാരം, തിങ്കളാഴ്ച രാവിലത്തേക്കുള്ള നിങ്ങളുടെ അപ്പോയിന്റ്മെന്റ് അഭ്യർത്ഥന ഞാൻ രേഖപ്പെടുത്തി. ആശുപത്രി ടീം നിങ്ങളെ വിളിച്ച് ഉറപ്പാക്കും.",
    "mr": "नमस्कार, मी सोमवार सकाळसाठी तुमची अपॉइंटमेंटची विनंती नोंदवली आहे. हॉस्पिटलची टीम तुम्हाला फोन करून खात्री करेल.",
    "pa": "ਸਤ ਸ੍ਰੀ ਅਕਾਲ, ਮੈਂ ਸੋਮਵਾਰ ਸਵੇਰ ਲਈ ਤੁਹਾਡੀ ਅਪੌਇੰਟਮੈਂਟ ਦੀ ਬੇਨਤੀ ਨੋਟ ਕਰ ਲਈ ਹੈ। ਹਸਪਤਾਲ ਦੀ ਟੀਮ ਤੁਹਾਨੂੰ ਫ਼ੋਨ ਕਰਕੇ ਪੁਸ਼ਟੀ ਕਰੇਗੀ।",
    "od": "ନମସ୍କାର, ମୁଁ ସୋମବାର ସକାଳ ପାଇଁ ଆପଣଙ୍କ ଆପଏଣ୍ଟମେଣ୍ଟ ଅନୁରୋଧ ନୋଟ କରିଛି। ହସ୍ପିଟାଲ ଟିମ୍ ଆପଣଙ୍କୁ ଫୋନ କରି ନିଶ୍ଚିତ କରିବେ।",
    "ta": "வணக்கம், திங்கள் காலைக்கான உங்கள் அப்பாயிண்ட்மெண்ட் கோரிக்கையை நான் பதிவு செய்துள்ளேன். மருத்துவமனை குழு உங்களை அழைத்து உறுதிப்படுத்தும்.",
    "te": "నమస్కారం, సోమవారం ఉదయానికి మీ అపాయింట్‌మెంట్ అభ్యర్థనను నేను నమోదు చేశాను. ఆసుపత్రి బృందం మీకు కాల్ చేసి నిర్ధారిస్తుంది.",
    "ur": "السلام علیکم، میں نے پیر کی صبح کے لیے آپ کی اپائنٹمنٹ کی درخواست نوٹ کر لی ہے۔ ہسپتال کی ٹیم آپ کو فون کر کے تصدیق کرے گی۔",
}
API = "https://api.cartesia.ai"
HDR = {"X-API-Key": os.environ["CARTESIA_API_KEY"].split(",")[0].strip(), "Cartesia-Version": "2025-04-16"}


def norm(t: str) -> str:
    t = unicodedata.normalize("NFC", t.lower())
    return re.sub(r"[\W_]+", "", t)


async def voices_for(http: httpx.AsyncClient, code: str) -> list[dict]:
    out, cursor = [], None
    for _ in range(5):
        params = {"limit": 100, "language": code, **({"starting_after": cursor} if cursor else {})}
        r = await http.get(f"{API}/voices", headers=HDR, params=params)
        r.raise_for_status()
        body = r.json()
        data = body.get("data", body if isinstance(body, list) else [])
        out += data
        if not body.get("has_more") or not data:
            break
        cursor = data[-1]["id"]
    return [v for v in out if v.get("language") == code and (v.get("gender") in (None, "feminine", "female"))]


async def score(http, oa, lang: str, voice_id: str) -> float:
    code = CARTESIA_CODES.get(lang, lang)
    r = await http.post(f"{API}/tts/bytes", headers=HDR, json={
        "model_id": "sonic-3", "transcript": SAMPLES[lang], "voice": {"mode": "id", "id": voice_id}, "language": code,
        "output_format": {"container": "wav", "encoding": "pcm_s16le", "sample_rate": 16000}})
    r.raise_for_status()
    f = io.BytesIO(r.content)
    f.name = "s.wav"
    t = await oa.audio.transcriptions.create(model="gpt-4o-transcribe", file=f)
    return round(SequenceMatcher(None, norm(SAMPLES[lang]), norm(t.text)).ratio(), 3)


async def amain(langs: list[str]) -> None:
    oa = AsyncOpenAI()
    async with httpx.AsyncClient(timeout=60) as http:
        for lang in langs or list(SAMPLES):
            cur = CARTESIA_VOICES[lang]
            cands = [v for v in await voices_for(http, CARTESIA_CODES.get(lang, lang)) if v["id"] != cur][:5]
            rows = [("CURRENT", cur, "")] + [("alt", v["id"], v.get("name", "")) for v in cands]
            scored = []
            for tag, vid, name in rows:
                try:
                    # Two takes each: one round trip can be unlucky.
                    s = max(await score(http, oa, lang, vid), await score(http, oa, lang, vid))
                except Exception as e:
                    s = -1
                    name += f" ({type(e).__name__})"
                scored.append((s, tag, vid, name))
            print(f"\n{lang}:")
            for s, tag, vid, name in sorted(scored, reverse=True):
                print(f"  {s:>6}  {tag:<8} {vid}  {name}")


if __name__ == "__main__":
    asyncio.run(amain(sys.argv[1:]))
