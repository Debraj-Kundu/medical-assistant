"""Run: python test_worker.py   (the claim/retry check also runs when DATABASE_URL points at a migrated database)"""
import os
import uuid

from merge import finalise, keep_general, merge, unique_categories


def check_merge() -> None:
    cats = unique_categories([{"category": "book_appointment"}, {"category": "hospital_timings"}, {"category": "book_appointment"}, {"category": "bogus"}])
    assert cats == ["book_appointment", "hospital_timings"]
    assert unique_categories([]) == ["general_enquiry"]

    draft = merge(
        {"full_name": "Amit", "mobile_number": "9822033445", "junk": 1},
        {"summary": "s", "is_urgent": True, "red_flag_reason": "chest pain", "unanswered_questions": ["q"]},
        cats,
        [{"category_details": {"symptoms": "knee pain", "answer_given": "should be dropped"}}, {"category_details": {"asked_about": "OPD"}}],
    )
    assert "junk" not in draft["patient"]
    assert draft["enquiries"][0]["category_details"]["symptoms"] == "knee pain"
    assert "answer_given" not in draft["enquiries"][0]["category_details"]
    assert draft["enquiries"][1]["category_details"] == {"asked_about": "OPD", "answer_given": None}

    # The headmaster may correct values, but cannot drop an intent, add one, or clear the urgent flag.
    final = finalise(draft, {
        "patient": {"full_name": "Amit Patil"}, "is_urgent": False, "summary": "better",
        "enquiries": [{"category": "book_appointment", "category_details": {"symptoms": "left knee pain"}, "additional_questions": [{"question": "", "answer": None}]},
                      {"category": "jobs", "category_details": {}}],
    })
    assert [e["category"] for e in final["enquiries"]] == ["book_appointment", "hospital_timings"]
    assert [e["enquiry_type"] for e in final["enquiries"]] == ["medical", "admin"]
    assert final["enquiries"][0]["category_details"]["symptoms"] == "left knee pain"
    assert final["enquiries"][0]["additional_questions"] == []
    assert final["is_urgent"] and final["red_flag_reason"] == "chest pain"
    assert final["patient"]["full_name"] == "Amit Patil" and final["summary"] == "better"
    assert finalise(draft, None)["enquiries"][1]["category"] == "hospital_timings"
    print("merge ok")


def check_keep_general() -> None:
    qs = ["What are the OPD timings?", "Is my blood report ready?", "Can my mother Sunita get physio at home?", "Call me on 98450 12345"]
    screen = {"items": [
        {"question": qs[0], "verdict": "general", "general_version": None},
        {"question": qs[1], "verdict": "personal", "general_version": None},
        {"question": qs[2], "verdict": "personal", "general_version": "Do you offer physiotherapy at home?"},
        {"question": qs[3], "verdict": "general", "general_version": None},  # the AI slipped: the hard rule still drops it
    ]}
    assert keep_general(qs, screen) == ["What are the OPD timings?", "Do you offer physiotherapy at home?"]
    # A rewrite that still carries the patient's name is dropped.
    bad = {"items": [{"question": "q", "verdict": "personal", "general_version": "Does Rahul need a referral?"}]}
    assert keep_general(["q"], bad, ["Rahul Verma"]) == []
    # No screen (the AI step failed): only the hard rules apply.
    assert keep_general(["Is there parking?", "Mail me at a@b.com"], None) == ["Is there parking?"]
    print("keep_general ok")


def check_claim_retry() -> None:
    import db

    room = f"test-{uuid.uuid4()}"
    with db.connect() as conn:
        conn.execute("UPDATE call SET analysis_status = 'done' WHERE analysis_status IN ('pending', 'processing')")
        call_id = conn.execute(
            "INSERT INTO call (id, room_name) VALUES (gen_random_uuid()::text, %s) RETURNING id", (room,)
        ).fetchone()[0]
    try:
        for attempt in range(1, db.MAX_ATTEMPTS + 1):
            claimed = db.claim()
            assert claimed == (call_id, attempt), claimed
            assert db.claim() is None, "a processing row must not be claimed twice"
            db.fail(call_id, "boom")
        with db.connect() as conn:
            status, error = conn.execute("SELECT analysis_status, analysis_error FROM call WHERE id = %s", (call_id,)).fetchone()
            assert (status, error) == ("failed", "boom")
            conn.execute("UPDATE call SET analysis_status = 'processing', locked_at = now() - interval '11 minutes' WHERE id = %s", (call_id,))
        assert db.claim() == (call_id, db.MAX_ATTEMPTS + 1), "a stuck row is reclaimed after the timeout"
    finally:
        with db.connect() as conn:
            conn.execute("DELETE FROM call WHERE id = %s", (call_id,))
    print("claim/retry ok")


if __name__ == "__main__":
    check_merge()
    check_keep_general()
    if os.getenv("DATABASE_URL"):
        check_claim_retry()
    else:
        print("claim/retry skipped (DATABASE_URL not set)")
