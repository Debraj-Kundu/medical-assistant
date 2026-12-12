"""Fixed red-flag phrases, checked on every final caller transcript as a backstop to the LLM's flag_emergency tool."""

import re

PHRASES = [
    # English
    "chest pain", "pain in my chest", "can't breathe", "cannot breathe", "not breathing", "difficulty breathing",
    "unconscious", "fainted", "not waking up", "seizure", "heart attack", "stroke", "heavy bleeding",
    "bleeding a lot", "overdose", "poisoning", "kill myself", "suicide", "choking",
    # Hindi (Devanagari)
    "सीने में दर्द", "छाती में दर्द", "सांस नहीं", "साँस नहीं", "बेहोश", "दौरा पड़", "हार्ट अटैक", "बहुत खून",
    "ज़हर", "जहर", "आत्महत्या",
    # Hinglish (romanised)
    "seene mein dard", "seene me dard", "chhati mein dard", "saans nahi", "sans nahi", "behosh", "khoon bahut",
    "zehar", "jahar kha",
]
_PATTERN = re.compile("|".join(re.escape(p) for p in PHRASES), re.IGNORECASE)


def find(text: str) -> str | None:
    m = _PATTERN.search(text or "")
    return m.group(0) if m else None
