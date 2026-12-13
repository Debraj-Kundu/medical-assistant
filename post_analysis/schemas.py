from typing import Literal, Optional

from pydantic import BaseModel, Field

Category = Literal[
    "book_appointment", "reschedule_appointment", "cancel_appointment",
    "prescription_copy", "test_results", "medical_certificate", "repeat_prescription",
    "billing_insurance", "registration", "pharmacy_request", "test_prices", "hospital_timings", "jobs", "general_enquiry",
]

BRANCH = ["branch_state", "branch_city"]
CATEGORY_FIELDS: dict[str, list[str]] = {
    "book_appointment": ["appointment_type", "symptoms", "duration", "department_or_doctor", "preferred_date", "preferred_time", *BRANCH],
    "reschedule_appointment": ["existing_date", "existing_time", "department_or_doctor", "new_preferred_date",
                               "new_preferred_time", "reason", *BRANCH],
    "cancel_appointment": ["existing_date", "existing_time", "department_or_doctor", "reason", *BRANCH],
    "prescription_copy": ["document", "department_or_doctor", "visit_date", "purpose", "delivery_mode"],
    "test_results": ["tests_asked", "test_date", "hospital_id", "delivery_mode"],
    "medical_certificate": ["certificate_type", "purpose", "illness_from_date", "illness_to_date", "department_or_doctor", "seen_by_doctor"],
    "repeat_prescription": ["medicines", "department_or_doctor", "last_prescription_date", "delivery_mode"],
    "billing_insurance": ["question", "insurer_or_scheme", "answer_given"],
    "registration": ["preferred_language", "has_abha", *BRANCH],
    "pharmacy_request": ["medicines", "has_prescription", "delivery_mode", "answer_given"],
    "test_prices": ["tests_asked", "answer_given"],
    "hospital_timings": ["asked_about", "answer_given"],
    "jobs": ["role_interested", "experience", "answer_given"],
    "general_enquiry": ["question", "answer_given"],
}
MEDICAL = {"book_appointment"}  # enquiry_type "medical"; Insights splits medical/admin on it, so it stays as before


class TranslatedLine(BaseModel):
    seq: int
    content_en: str


class Translation(BaseModel):
    language: Literal["en", "hi", "bn", "ta", "te", "kn", "ml", "mr", "gu", "pa", "od", "mixed"]
    lines: list[TranslatedLine]


class Patient(BaseModel):
    full_name: Optional[str]
    date_of_birth: Optional[str] = Field(description="YYYY-MM-DD, or null if not given")
    gender: Optional[Literal["male", "female", "other", "prefer_not_to_say"]]
    height_cm: Optional[float] = Field(description="in centimetres; convert feet and inches; an approximate figure is fine; null if not given")
    weight_kg: Optional[float] = Field(description="in kilograms; convert pounds; an approximate figure is fine; null if not given")
    mobile_number: Optional[str] = Field(description="digits only, exactly as said")
    is_self: Optional[bool] = Field(description="true if the caller is the patient")
    relationship: Optional[str] = Field(description="caller's relationship to the patient when is_self is false")


class CallMeta(BaseModel):
    summary: str
    doctor_brief: Optional[str] = Field(description="pre-visit brief for the doctor, or null when no appointment was discussed")
    is_urgent: bool
    red_flag_reason: Optional[str]
    unanswered_questions: list[str]


class QuestionCheck(BaseModel):
    question: str = Field(description="the question exactly as given")
    verdict: Literal["general", "personal"] = Field(description="general: any caller could ask it about the hospital; personal: about one patient, caller or staff member")
    general_version: Optional[str] = Field(description="for a personal question that hides a general one, that general question with every personal detail removed; else null")


class QuestionScreen(BaseModel):
    items: list[QuestionCheck]


class Intent(BaseModel):
    category: Category
    evidence: str = Field(description="what the caller said that shows this intent")


class Intents(BaseModel):
    intents: list[Intent]


class QA(BaseModel):
    question: str
    answer: Optional[str] = Field(description="what the bot answered, or null if it could not answer")


AppointmentType = Literal["opd_consultation", "review_visit", "health_checkup", "lab_or_scan", "vaccination", "teleconsultation"]


class CategoryDetails(BaseModel):
    appointment_type: Optional[AppointmentType]
    symptoms: Optional[str]
    duration: Optional[str]
    department_or_doctor: Optional[str]
    preferred_date: Optional[str]
    preferred_time: Optional[str]
    existing_date: Optional[str]
    existing_time: Optional[str]
    new_preferred_date: Optional[str]
    new_preferred_time: Optional[str]
    reason: Optional[str]
    branch_state: Optional[str]
    branch_city: Optional[str]
    tests_asked: Optional[list[str]]
    asked_about: Optional[str]
    role_interested: Optional[str]
    experience: Optional[str]
    question: Optional[str]
    answer_given: Optional[str]
    document: Optional[Literal["prescription", "doctor_letter", "discharge_summary"]]
    visit_date: Optional[str]
    purpose: Optional[str]
    delivery_mode: Optional[Literal["whatsapp", "email", "sms", "collect"]]
    test_date: Optional[str]
    hospital_id: Optional[str]
    certificate_type: Optional[Literal["sick_leave", "fitness", "other"]]
    illness_from_date: Optional[str]
    illness_to_date: Optional[str]
    seen_by_doctor: Optional[Literal["yes", "no"]]
    medicines: Optional[str]
    last_prescription_date: Optional[str]
    insurer_or_scheme: Optional[str]
    preferred_language: Optional[str]
    has_abha: Optional[Literal["yes", "no"]]
    has_prescription: Optional[Literal["yes", "no"]]


class EnquiryDraft(BaseModel):
    category: Category
    category_details: CategoryDetails
    additional_questions: list[QA]


class Analysis(BaseModel):
    patient: Patient
    summary: str
    doctor_brief: Optional[str]
    is_urgent: bool
    red_flag_reason: Optional[str]
    unanswered_questions: list[str]
    enquiries: list[EnquiryDraft]
