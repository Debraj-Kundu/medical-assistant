import json
import os

MAX_ATTEMPTS = 3

CLAIM = """
UPDATE call SET analysis_status = 'processing', locked_at = now(), attempts = attempts + 1
WHERE id = (
  SELECT id FROM call
  WHERE kind IN ('intake', 'callback') AND (analysis_status = 'pending'
     OR (analysis_status = 'processing' AND locked_at < now() - interval '10 minutes'))
  ORDER BY created_at
  FOR UPDATE SKIP LOCKED
  LIMIT 1)
RETURNING id, attempts
"""

FAIL = """
UPDATE call SET analysis_status = CASE WHEN attempts < %s THEN 'pending' ELSE 'failed' END,
  analysis_error = %s, locked_at = NULL
WHERE id = %s
"""


def database_url() -> str:
    """The API's DATABASE_URL carries Prisma-only options (?pgbouncer=true&connection_limit=1) that libpq rejects."""
    from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

    parts = urlsplit(os.environ["DATABASE_URL"])
    query = [(k, v) for k, v in parse_qsl(parts.query) if k not in ("pgbouncer", "connection_limit", "pool_timeout", "schema")]
    return urlunsplit(parts._replace(query=urlencode(query)))


def connect():
    import psycopg

    # prepare_threshold=None keeps it safe behind Supabase's transaction pooler.
    return psycopg.connect(database_url(), prepare_threshold=None)


def claim() -> tuple[str, int] | None:
    with connect() as conn:
        return conn.execute(CLAIM).fetchone()


def fail(call_id: str, error: str) -> None:
    with connect() as conn:
        conn.execute(FAIL, (MAX_ATTEMPTS, error[:2000], call_id))


def load_conversation(call_id: str) -> list[dict]:
    with connect() as conn:
        rows = conn.execute("SELECT seq, role, content FROM conversation WHERE call_id = %s ORDER BY seq", (call_id,)).fetchall()
    return [{"seq": s, "role": r, "content": c} for s, r, c in rows]


def save(call_id: str, result: dict) -> None:
    """One transaction: translations, call analysis, enquiries (replaced, so a re-run never duplicates)."""
    dumps = lambda v: json.dumps(v, ensure_ascii=False)  # noqa: E731
    with connect() as conn, conn.transaction():
        for seq, text in result["content_en"].items():
            conn.execute("UPDATE conversation SET content_en = %s WHERE call_id = %s AND seq = %s", (text, call_id, seq))
        conn.execute(
            """UPDATE call SET language = %s, ai_patient_details = %s, summary = %s, doctor_brief = %s,
                 is_urgent = is_urgent OR %s, red_flag_reason = COALESCE(red_flag_reason, %s),
                 unanswered_questions = %s, analysis_status = 'done', analysis_error = NULL, locked_at = NULL
               WHERE id = %s""",
            (result["language"], dumps(result["patient"]), result["summary"], result.get("doctor_brief"), result["is_urgent"],
             result["red_flag_reason"], dumps(result["unanswered_questions"]), call_id),
        )
        conn.execute("DELETE FROM enquiry WHERE call_id = %s AND status <> 'submitted'", (call_id,))
        for e in result["enquiries"]:
            payload = {
                "category_details": e["category_details"],
                "additional_questions": e["additional_questions"],
                "unanswered_questions": result["unanswered_questions"],
                "summary": result["summary"],
            }
            conn.execute(
                "INSERT INTO enquiry (id, call_id, enquiry_type, category, ai_payload) VALUES (gen_random_uuid()::text, %s, %s, %s, %s)",
                (call_id, e["enquiry_type"], e["category"], dumps(payload)),
            )
