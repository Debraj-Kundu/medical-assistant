from schemas import CATEGORY_FIELDS, MEDICAL

PATIENT_KEYS = ["full_name", "date_of_birth", "gender", "mobile_number", "is_self", "relationship"]


def unique_categories(intents: list[dict]) -> list[str]:
    seen: list[str] = []
    for i in intents or []:
        c = i.get("category")
        if c in CATEGORY_FIELDS and c not in seen:
            seen.append(c)
    return seen or ["general_enquiry"]


def clean_details(category: str, details: dict | None) -> dict:
    details = details or {}
    return {k: details.get(k) for k in CATEGORY_FIELDS[category]}


def merge(patient: dict, meta: dict, categories: list[str], fills: list[dict]) -> dict:
    """First-pass analysis from the parallel extractors and the per-intent fillers."""
    return {
        "patient": {k: (patient or {}).get(k) for k in PATIENT_KEYS},
        "summary": (meta or {}).get("summary", ""),
        "doctor_brief": (meta or {}).get("doctor_brief"),
        "is_urgent": bool((meta or {}).get("is_urgent")),
        "red_flag_reason": (meta or {}).get("red_flag_reason"),
        "unanswered_questions": (meta or {}).get("unanswered_questions", []),
        "enquiries": [
            {
                "category": c,
                "category_details": clean_details(c, (f or {}).get("category_details")),
                "additional_questions": (f or {}).get("additional_questions", []),
            }
            for c, f in zip(categories, fills)
        ],
    }


def finalise(draft: dict, reviewed: dict | None) -> dict:
    """Takes the headmaster's corrections, but never lets it drop or invent intents, or lose the urgent flag."""
    reviewed = reviewed or {}
    by_category = {e.get("category"): e for e in reviewed.get("enquiries") or []}
    enquiries = []
    for e in draft["enquiries"]:
        r = by_category.get(e["category"], e)
        enquiries.append({
            "category": e["category"],
            "enquiry_type": "medical" if e["category"] in MEDICAL else "admin",
            "category_details": clean_details(e["category"], r.get("category_details")),
            "additional_questions": [
                {"question": q.get("question", ""), "answer": q.get("answer")}
                for q in (r.get("additional_questions") or []) if q.get("question")
            ],
        })
    is_urgent = draft["is_urgent"] or bool(reviewed.get("is_urgent"))
    return {
        "patient": {k: (reviewed.get("patient") or draft["patient"]).get(k) for k in PATIENT_KEYS},
        "summary": reviewed.get("summary") or draft["summary"],
        "doctor_brief": reviewed.get("doctor_brief") or draft.get("doctor_brief"),
        "is_urgent": is_urgent,
        "red_flag_reason": (reviewed.get("red_flag_reason") or draft["red_flag_reason"]) if is_urgent else None,
        "unanswered_questions": reviewed.get("unanswered_questions", draft["unanswered_questions"]),
        "enquiries": enquiries,
    }
