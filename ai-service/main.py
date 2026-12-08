
import copy
import hashlib
import io
import json
import os
import re
import traceback
import uuid
import random
from datetime import date, datetime, timedelta, timezone
from typing import Literal

from dotenv import load_dotenv
from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

from agents.concept_agent import ConceptAgent
from agents.question_agent import QuestionAgent
from agents.balance_agent import BalanceAgent
from agents.validation_agent import ValidationAgent
from services.pdf_service import extract_text_from_pdf, extract_text_from_pdfs
from services.google_forms_service import GoogleFormsService
from services.google_classroom_service import GoogleClassroomService
from services.email_service import (
    generate_student_template_bytes,
    parse_student_upload,
    send_exam_published_emails,
    send_student_invitations,
)
from services.gradebook_service import (
    get_gradebook_path,
    sync_subject_gradebook,
)
from services.llm_service import GeminiQuotaError, GeminiTemporaryError
from services.storage_service import storage_service


load_dotenv()

app = FastAPI(
    title="Agentic AI Exam System",
    description="Four-step Agentic AI examination workflow",
    version="2.0.0"
)

MAX_FILES = 5
MAX_FILE_SIZE = 25 * 1024 * 1024
MAX_TOTAL_SIZE = 100 * 1024 * 1024
MAX_COMBINED_PAGES = 500

UPLOAD_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "uploads")
os.makedirs(UPLOAD_DIR, exist_ok=True)

concept_agent = ConceptAgent()
question_agent = QuestionAgent()
balance_agent = BalanceAgent()
validation_agent = ValidationAgent()


@app.exception_handler(GeminiQuotaError)
async def quota_handler(request, exc):
    delay = getattr(exc, "retry_after_seconds", None)
    retry_at = None
    message = (
        "Gemini's available quota has been exhausted. "
        "Google did not provide a reliable reset time. "
        "Check your Google AI Studio quota before trying again."
    )
    if delay and delay > 0:
        retry_at = datetime.now().astimezone() + timedelta(seconds=delay)
        hours, remainder = divmod(int(delay), 3600)
        minutes, seconds = divmod(remainder, 60)
        message = (
            "Gemini's available quota has been exhausted. "
            f"Estimated retry delay: {hours} hours, {minutes} minutes, "
            f"{seconds} seconds. Approximate retry time: "
            f"{retry_at.strftime('%d %b %Y, %I:%M %p %Z')}."
        )
    return JSONResponse(
        status_code=429,
        content={
            "success": False,
            "error": "GEMINI_QUOTA_EXHAUSTED",
            "message": message,
            "detail": str(exc),
            "retry_after_seconds": delay,
            "retry_at": retry_at.isoformat() if retry_at else None
        }
    )


@app.exception_handler(GeminiTemporaryError)
async def temporary_handler(request, exc):
    delay = getattr(exc, "retry_after_seconds", None)
    message = "Gemini is temporarily unavailable. Please try again later."
    if delay:
        message += f" Suggested delay: approximately {int(delay)} seconds."
    return JSONResponse(
        status_code=503,
        content={
            "success": False,
            "error": "GEMINI_TEMPORARILY_UNAVAILABLE",
            "message": message,
            "detail": str(exc),
            "retry_after_seconds": delay
        }
    )


class GenerateRequest(BaseModel):
    generation_id: str
    selected_concept_ids: list[str]
    selected_subtopic_ids: list[str] = Field(default_factory=list)
    mcq_count: int = 0
    true_false_count: int = 0
    statement_mcq_count: int = 0
    fill_blank_count: int = 0
    short_answer_count: int = 0
    difficulty: Literal["Low", "Medium", "High"] = "Medium"
    marks_per_question: Literal[1, 2] = 1
    special_instructions: str = ""
    bloom_distribution: dict[str, int]
    exam_title: str = ""
    subject_name: str = ""


class ConceptSearchRequest(BaseModel):
    generation_id: str
    query: str

class AddConceptRequest(BaseModel):
    generation_id: str
    query: str
    matches: list[dict]
    assessment: dict

class QuestionRetryRequest(BaseModel):
    generation_id: str
    question_id: str
    feedback: str


class PaperRetryRequest(BaseModel):
    generation_id: str
    feedback: str = ""


class QuestionModel(BaseModel):
    question: str
    type: Literal[
        "MCQ", "TRUE_FALSE", "STATEMENT_MCQ", "FILL_BLANK", "SHORT_ANSWER"
    ]
    options: list[str] = Field(default_factory=list)
    correctAnswer: str
    acceptedAnswers: list[str] = Field(default_factory=list)
    marks: int = 1
    bloomLevel: Literal[
        "Remember", "Understand", "Apply", "Analyze", "Evaluate", "Create"
    ]
    difficulty: Literal["Low", "Medium", "High"]
    concept: str
    explanation: str
    number: int | None = None
    question_id: str | None = None
    source: dict | None = None


class GoogleFormRequest(BaseModel):
    title: str
    description: str = ""
    questions: list[QuestionModel]
    generation_id: str | None = None
    subject_name: str = ""
    course_code: str = ""
    students: list[dict] = Field(default_factory=list)
    classroom_course_id: str | None = None
    classroom_announcement: str = ""


class ClassroomImportRequest(BaseModel):
    course_id: str
    subject_name: str = ""
    course_code: str = ""
    degree: str = ""
    academic_year: str = ""
    expiry_date: str = ""
    existing_emails: list[str] = Field(default_factory=list)
    send_notifications: bool = True


class ClassroomAnnounceRequest(BaseModel):
    course_id: str
    exam_title: str = ""
    subject_name: str = ""
    total_questions: int = 0
    total_marks: int = 0
    form_url: str
    custom_message: str = ""


class ClassroomSyncStatusRequest(BaseModel):
    course_id: str
    student_emails: list[str] = Field(default_factory=list)


class GradebookSyncRequest(BaseModel):
    subject: dict
    students: list[dict] = Field(default_factory=list)
    exams: list[dict] = Field(default_factory=list)


def _save_uploads(uploaded_files):
    if not uploaded_files:
        raise HTTPException(400, "Please upload at least one PDF.")
    if len(uploaded_files) > MAX_FILES:
        raise HTTPException(400, f"Maximum {MAX_FILES} PDF files allowed.")

    uploads = []
    total = 0
    try:
        for file in uploaded_files:
            name = os.path.basename(file.filename or "upload.pdf") or "upload.pdf"
            if not name.lower().endswith(".pdf"):
                raise HTTPException(400, f"Only PDF files are allowed: {name}")
            content = file.file.read()
            if not content:
                raise HTTPException(400, f"The PDF is empty: {name}")
            if len(content) > MAX_FILE_SIZE:
                raise HTTPException(400, f"{name} exceeds 25 MB.")
            total += len(content)
            if total > MAX_TOTAL_SIZE:
                raise HTTPException(400, "Combined PDF size exceeds 100 MB.")

            path = os.path.join(UPLOAD_DIR, f"{uuid.uuid4().hex}.pdf")
            with open(path, "wb") as output:
                output.write(content)
            uploads.append({"path": path, "filename": name})
        return uploads
    except Exception:
        _cleanup(uploads)
        raise


def _cleanup(uploads):
    for item in uploads:
        path = item["path"] if isinstance(item, dict) else item
        try:
            if path and os.path.exists(path):
                os.remove(path)
        except OSError:
            pass


def _get_record(generation_id):
    record = storage_service.get_generation(generation_id)
    if not record:
        raise HTTPException(404, "Generation session not found.")
    return record


def _selected_text(record, concept_ids, subtopic_ids=None):
    concept_ids = set(concept_ids or [])
    subtopic_ids = set(subtopic_ids or [])
    graph = record["concept_graph"]

    selected_concepts = []
    selected_names = []
    source_keys = set()

    for concept in graph.get("concepts", []):
        parent_selected = concept["id"] in concept_ids
        selected_subtopics = [
            sub for sub in concept.get("subtopics", [])
            if sub["id"] in subtopic_ids
        ]

        if parent_selected:
            selected_concepts.append(concept)
            selected_names.append(concept["name"])
            for source in concept.get("sources", []):
                for page in source.get("pages", []):
                    source_keys.add((source["file"], page))

        elif selected_subtopics:
            selected_concepts.append(concept)
            for sub in selected_subtopics:
                selected_names.append(sub["name"])
                for source in sub.get("sources", []):
                    for page in source.get("pages", []):
                        source_keys.add((source["file"], page))

    if not selected_concepts:
        raise HTTPException(400, "Select at least one concept or subtopic.")

    pages = concept_agent.split_pages(record["extracted_text"])
    selected_pages = [
        page for page in pages
        if (page["file"], page["page"]) in source_keys
    ]

    if not selected_pages:
        raise HTTPException(
            400,
            "No source pages were found for the selected concepts. "
            "Please re-analyse the uploaded material."
        )

    text = "\n\n".join(
        f"--- File: {p['file']} | Page {p['page']} ---\n{p['text']}"
        for p in selected_pages
    )

    return text, selected_concepts, selected_pages, selected_names

def _validate_counts(request):
    type_counts = {
        "MCQ": request.mcq_count,
        "TRUE_FALSE": request.true_false_count,
        "STATEMENT_MCQ": request.statement_mcq_count,
        "FILL_BLANK": request.fill_blank_count,
        "SHORT_ANSWER": request.short_answer_count
    }
    if any(v < 0 for v in type_counts.values()):
        raise HTTPException(400, "Question counts cannot be negative.")

    total = sum(type_counts.values())
    if total < 1:
        raise HTTPException(400, "Request at least one question.")

    if request.marks_per_question == 2 and request.difficulty == "Low":
        raise HTTPException(
            400, "2-mark questions require Medium or High difficulty."
        )

    bloom = {
        level: int(request.bloom_distribution.get(level, 0))
        for level in question_agent.BLOOM_LEVELS
    }
    if any(v < 0 for v in bloom.values()) or sum(bloom.values()) != total:
        raise HTTPException(
            400, "Bloom counts must be non-negative and equal total questions."
        )
    return type_counts, bloom, total


def _run_quality_checks(questions, type_counts, bloom, marks_per_question=1):
    balance = balance_agent.check_balance(
        questions=questions,
        expected_bloom_distribution=bloom,
        expected_type_distribution=type_counts
    )
    validation = validation_agent.validate_questions(
        questions, expected_marks=marks_per_question
    )
    return balance, validation


def _attach_sources(questions, concept_names, pages, marks_per_question=1):
    fallback_source = {
        "files": sorted({p["file"] for p in pages}),
        "pages": sorted({p["page"] for p in pages})
    }

    for question in questions:
        if not question.get("concept"):
            question["concept"] = (
                concept_names[0] if concept_names else "Selected concept"
            )

        if not question.get("source"):
            question["source"] = fallback_source.copy()

        question["question_id"] = (
            question.get("question_id") or str(uuid.uuid4())
        )
        question["marks"] = 2 if int(marks_per_question) == 2 else 1

    return questions

@app.get("/")
def root():
    return {"message": "Agentic AI Exam System AI Service is running"}


@app.get("/health")
def health():
    return {"status": "healthy"}


@app.get("/api/test")
def test():
    return {"message": "FastAPI AI service is working"}


# STEP 1: Upload, extract and analyse once (with SHA-256 cache reuse).
@app.post("/api/analyze-material")
async def analyze_material(
    files: list[UploadFile] = File(...),
    exam_title: str = Form(""),
    subject_name: str = Form(""),
):
    uploads = []
    try:
        clean_exam_title = exam_title.strip()
        clean_subject_name = subject_name.strip()
        uploads = _save_uploads(files)
        text, total_pages = extract_text_from_pdfs(
            uploads, max_pages=MAX_COMBINED_PAGES
        )
        if not text.strip():
            raise HTTPException(400, "No readable PDF text was extracted.")

        source_files = [item["filename"] for item in uploads]
        content_hash = hashlib.sha256(text.encode("utf-8")).hexdigest()
        cached_record = storage_service.find_cached_analysis(
            content_hash, extracted_text=text
        )

        if cached_record is not None:
            graph = copy.deepcopy(cached_record["concept_graph"])
            cached_text = cached_record["extracted_text"]
            cached_pages = cached_record.get("total_pdf_pages", total_pages)
            cached_files = cached_record.get("source_files", source_files)
            saved = storage_service.create_generation({
                "content_hash": content_hash,
                "extracted_text": cached_text,
                "concept_graph": graph,
                "total_pdf_pages": cached_pages,
                "source_files": cached_files,
                "exam_title": clean_exam_title,
                "subject_name": clean_subject_name,
                "questions": [],
                "settings": {},
                "selected_concept_ids": [],
                "selected_subtopic_ids": []
            })
            return {
                "success": True,
                "cached": True,
                "generation_id": saved["generation_id"],
                "totalPdfPages": cached_pages,
                "sourceFiles": saved["source_files"],
                "conceptGraph": graph,
                "message": "Loaded cached concept analysis for identical study material."
            }

        graph = concept_agent.extract_concepts(text)
        saved = storage_service.create_generation({
            "content_hash": content_hash,
            "extracted_text": text,
            "concept_graph": graph,
            "total_pdf_pages": total_pages,
            "source_files": source_files,
            "exam_title": clean_exam_title,
            "subject_name": clean_subject_name,
            "questions": [],
            "settings": {},
            "selected_concept_ids": [],
            "selected_subtopic_ids": []
        })
        return {
            "success": True,
            "cached": False,
            "generation_id": saved["generation_id"],
            "totalPdfPages": total_pages,
            "sourceFiles": saved["source_files"],
            "conceptGraph": graph,
            "message": "Study material analysed and cached successfully."
        }
    except HTTPException:
        raise
    except (GeminiQuotaError, GeminiTemporaryError) as exc:
        traceback.print_exc()
        print("Material analysis Gemini error:", exc)
        raise
    except Exception as exc:
        traceback.print_exc()
        print("Material analysis error:", exc)
        raise HTTPException(500, str(exc))
    finally:
        _cleanup(uploads)


# STEP 2: Search cached material and assess evidence.
@app.post("/api/search-concept")
def search_concept(request: ConceptSearchRequest):
    record = _get_record(request.generation_id)
    excerpts = concept_agent.search_material(
        record["extracted_text"], request.query, limit=10
    )
    assessment = concept_agent.assess_concept(request.query, excerpts)
    return {
        "success": True,
        "query": request.query,
        "matches": excerpts,
        "assessment": assessment,
        "can_select": assessment.get("status") == "adequate"
    }

@app.post("/api/add-concept")
def add_concept(request: AddConceptRequest):
    record = _get_record(request.generation_id)

    if request.assessment.get("status") != "adequate":
        raise HTTPException(
            400,
            "This concept cannot be added because the uploaded material "
            "does not adequately explain it."
        )

    name = request.query.strip()
    if not name:
        raise HTTPException(400, "Concept name is required.")

    graph = record["concept_graph"]
    existing = next(
        (c for c in graph.get("concepts", [])
         if c["name"].casefold() == name.casefold()),
        None
    )
    if existing:
        return {"success": True, "concept": existing, "message": "Concept already exists."}

    sources = []
    for match in request.matches:
        source = {
            "file": match.get("file", "Uploaded material"),
            "pages": match.get("pages", [])
        }
        if source not in sources:
            sources.append(source)

    concept = {
        "id": str(uuid.uuid4()),
        "name": name,
        "description": request.assessment.get("explanation", ""),
        "sources": sources,
        "subtopics": [],
        "teacher_added": True,
        "evidence_status": "adequate"
    }

    graph.setdefault("concepts", []).append(concept)
    storage_service.update_generation(
        request.generation_id,
        {"concept_graph": graph}
    )

    return {
        "success": True,
        "concept": concept,
        "message": "Evidence-supported concept added."
    }

# STEP 3: Generate from teacher-selected concepts only.
@app.post("/api/generate-questions")
def generate_questions(request: GenerateRequest):
    try:
        record = _get_record(request.generation_id)
        type_counts, bloom, total = _validate_counts(request)

        selected_text, concepts, pages, names = _selected_text(
            record,
            request.selected_concept_ids,
            request.selected_subtopic_ids
        )

        questions = question_agent.generate_questions(
            text=selected_text,
            mcq_count=type_counts["MCQ"],
            true_false_count=type_counts["TRUE_FALSE"],
            statement_mcq_count=type_counts["STATEMENT_MCQ"],
            fill_blank_count=type_counts["FILL_BLANK"],
            short_answer_count=type_counts["SHORT_ANSWER"],
            difficulty=request.difficulty,
            bloom_distribution=bloom,
            concept_graph={"selected_concepts": names},
            marks_per_question=request.marks_per_question,
            special_instructions=request.special_instructions,
        )

        questions = _attach_sources(
            questions, names, pages, marks_per_question=request.marks_per_question
        )
        random.shuffle(questions)
        for number, question in enumerate(questions, 1):
            question["number"] = number

        balance, validation = _run_quality_checks(
            questions,
            type_counts,
            bloom,
            marks_per_question=request.marks_per_question,
        )
        if not balance.get("valid") or not validation.get("valid"):
            return {
                "success": False,
                "generation_id": request.generation_id,
                "message": "Generated questions did not pass local quality checks. Review the reported issues.",
                "balance": balance,
                "validation": validation,
                "questions": questions
            }

        update_payload = {
            "questions": questions,
            "settings": {
                "type_counts": type_counts,
                "bloom_distribution": bloom,
                "difficulty": request.difficulty,
                "marks_per_question": request.marks_per_question,
                "special_instructions": request.special_instructions,
                "total_questions": total
            },
            "selected_concept_ids": request.selected_concept_ids,
            "selected_subtopic_ids": request.selected_subtopic_ids,
            "selected_source_text": selected_text,
            "selected_source_pages": pages,
            "selected_concept_names": names,
            "status": "questions_generated"
        }
        if request.exam_title.strip():
            update_payload["exam_title"] = request.exam_title.strip()
        if request.subject_name.strip():
            update_payload["subject_name"] = request.subject_name.strip()

        storage_service.update_generation(request.generation_id, update_payload)

        return {
            "success": True,
            "generation_id": request.generation_id,
            "message": "Questions generated and validated.",
            "totalQuestions": len(questions),
            "totalPdfPages": record["total_pdf_pages"],
            "conceptGraph": record["concept_graph"],
            "questions": questions,
            "balance": balance,
            "validation": validation,
            "pipeline": {
                "agent1_concept_graph": "completed",
                "agent2_question_generation": "completed",
                "agent3_balance_check": "passed",
                "agent4_validation": "passed"
            }
        }
    except HTTPException:
        raise
    except (GeminiQuotaError, GeminiTemporaryError):
        raise
    except ValueError as exc:
        print("Question generation validation error:", exc)
        raise HTTPException(422, str(exc))
    except Exception as exc:
        print("Question generation error:", exc)
        raise HTTPException(500, str(exc))


# STEP 3: Replace one question using only its saved source pages.
@app.post("/api/retry-question")
def retry_question(request: QuestionRetryRequest):
    record = _get_record(request.generation_id)
    if record.get("status") == "published":
        raise HTTPException(
            409,
            "This exam has already been published and can no longer be edited or republished.",
        )
    questions = record.get("questions", [])
    index = next(
        (i for i, q in enumerate(questions)
         if q.get("question_id") == request.question_id),
        None
    )
    if index is None:
        raise HTTPException(404, "Question not found in this paper.")

    original = questions[index]
    question_source = original.get("source") or {}
    source_files = set(question_source.get("files", []))
    source_pages = set(question_source.get("pages", []))

    matching_pages = [
        page for page in record.get("selected_source_pages", [])
        if page["file"] in source_files
        and page["page"] in source_pages
    ]

    if not matching_pages:
        raise HTTPException(
            409,
            "The original question's source pages are unavailable. "
            "The question cannot be retried safely."
        )

    try:
        retry_info = storage_service.reserve_question_retry(
            request.generation_id, request.question_id
        )
    except ValueError as exc:
        raise HTTPException(429, str(exc))

    try:
        source_text = "\n\n".join(
            f"--- File: {page['file']} | Page {page['page']} ---\n{page['text']}"
            for page in matching_pages
        )

        settings = record.get("settings", {})
        marks_per_question = 2 if int(
            original.get("marks") or settings.get("marks_per_question", 1)
        ) == 2 else 1
        special_instructions = settings.get("special_instructions", "")

        type_key = original["type"]
        bloom_key = original["bloomLevel"]
        counts = {t: int(t == type_key) for t in question_agent.QUESTION_TYPES}
        bloom = {b: int(b == bloom_key) for b in question_agent.BLOOM_LEVELS}

        replacement_list = question_agent.generate_questions(
            text=source_text,
            mcq_count=counts["MCQ"],
            true_false_count=counts["TRUE_FALSE"],
            statement_mcq_count=counts["STATEMENT_MCQ"],
            fill_blank_count=counts["FILL_BLANK"],
            short_answer_count=counts["SHORT_ANSWER"],
            difficulty=original.get("difficulty", "Medium"),
            bloom_distribution=bloom,
            concept_graph={"selected_concepts": [original.get("concept", "")]},
            retry_reason=(
                "Replace this previous question; do not repeat it.\n"
                "Write a standalone university exam question with no meta-references "
                "to the study material, text, passage, slides, or notes.\n"
                f"Previous question: {original['question']}\n"
                f"Teacher feedback: {request.feedback}"
            ),
            marks_per_question=marks_per_question,
            special_instructions=special_instructions,
        )
        replacement = replacement_list[0]
        replacement["question_id"] = request.question_id
        replacement["source"] = original.get("source")
        replacement["number"] = original.get("number")
        replacement["marks"] = marks_per_question

        questions[index] = replacement
        storage_service.update_generation(request.generation_id, {
            "questions": questions
        })

        return {
            "success": True,
            "question": replacement,
            "questions": questions,
            "retry": retry_info
        }
    except HTTPException:
        storage_service.release_question_retry(
            request.generation_id, request.question_id
        )
        raise
    except (GeminiQuotaError, GeminiTemporaryError):
        storage_service.release_question_retry(
            request.generation_id, request.question_id
        )
        raise
    except ValueError as exc:
        storage_service.release_question_retry(
            request.generation_id, request.question_id
        )
        print("Question retry validation error:", exc)
        raise HTTPException(422, str(exc))
    except Exception as exc:
        storage_service.release_question_retry(
            request.generation_id, request.question_id
        )
        print("Question retry error:", exc)
        raise HTTPException(500, str(exc))


# STEP 3: Regenerate the whole paper once, using cached selected material.
@app.post("/api/retry-paper")
def retry_paper(request: PaperRetryRequest):
    record = _get_record(request.generation_id)
    if record.get("status") == "published":
        raise HTTPException(
            409,
            "This exam has already been published and can no longer be edited or republished.",
        )
    settings = record.get("settings", {})
    if not settings:
        raise HTTPException(409, "Generation settings are missing.")

    try:
        retry_info = storage_service.reserve_paper_retry(request.generation_id)
    except ValueError as exc:
        raise HTTPException(429, str(exc))

    try:
        source_text = record.get("selected_source_text", "")
        pages = record.get("selected_source_pages", [])
        names = record.get("selected_concept_names", [])
        counts = settings["type_counts"]
        bloom = settings["bloom_distribution"]
        marks_per_question = 2 if int(settings.get("marks_per_question", 1)) == 2 else 1
        special_instructions = settings.get("special_instructions", "")

        questions = question_agent.generate_questions(
            text=source_text,
            mcq_count=counts["MCQ"],
            true_false_count=counts["TRUE_FALSE"],
            statement_mcq_count=counts["STATEMENT_MCQ"],
            fill_blank_count=counts["FILL_BLANK"],
            short_answer_count=counts["SHORT_ANSWER"],
            difficulty=settings["difficulty"],
            bloom_distribution=bloom,
            concept_graph={"selected_concepts": names},
            retry_reason=request.feedback,
            marks_per_question=marks_per_question,
            special_instructions=special_instructions,
        )
        questions = _attach_sources(
            questions, names, pages, marks_per_question=marks_per_question
        )
        random.shuffle(questions)
        for number, question in enumerate(questions, 1):
            question["number"] = number

        balance, validation = _run_quality_checks(
            questions, counts, bloom, marks_per_question=marks_per_question
        )
        storage_service.update_generation(request.generation_id, {
            "questions": questions,
            "status": "questions_generated"
        })

        return {
            "success": True,
            "generation_id": request.generation_id,
            "questions": questions,
            "balance": balance,
            "validation": validation,
            "retry": retry_info
        }
    except HTTPException:
        storage_service.release_paper_retry(request.generation_id)
        raise
    except (GeminiQuotaError, GeminiTemporaryError):
        storage_service.release_paper_retry(request.generation_id)
        raise
    except ValueError as exc:
        storage_service.release_paper_retry(request.generation_id)
        print("Paper retry validation error:", exc)
        raise HTTPException(422, str(exc))
    except Exception as exc:
        storage_service.release_paper_retry(request.generation_id)
        print("Paper retry error:", exc)
        raise HTTPException(500, str(exc))


# Legacy endpoint retained for older single-PDF callers.
@app.post("/api/build-concepts")
async def build_concepts(file: UploadFile = File(...)):
    uploads = []
    try:
        uploads = _save_uploads([file])
        text = extract_text_from_pdf(
            uploads[0]["path"],
            display_name=uploads[0]["filename"]
        )
        graph = concept_agent.extract_concepts(text)
        return {"success": True, "conceptGraph": graph}
    finally:
        _cleanup(uploads)


# Existing Google Forms deployment endpoint retained.
@app.post("/api/deploy-google-form")
def deploy_google_form(request: GoogleFormRequest):
    try:
        if not request.title.strip():
            raise HTTPException(400, "Google Form title is required.")
        if not request.questions:
            raise HTTPException(400, "At least one question is required.")

        if request.generation_id:
            existing_record = storage_service.get_generation(request.generation_id)
            if existing_record and existing_record.get("status") == "published":
                raise HTTPException(
                    409,
                    "This exam has already been published and can no longer be edited or republished.",
                )

        questions = [q.model_dump() for q in request.questions]
        for q in questions:
            q["marks"] = 2 if q.get("marks") == 2 else 1

        service = GoogleFormsService()
        result = service.deploy_quiz(
            title=request.title.strip(),
            questions=questions,
            description=request.description
        )

        if request.generation_id:
            storage_service.update_generation(
                request.generation_id,
                {
                    "status": "published",
                    "published_form_url": result.get("formUrl", ""),
                    "published_form_id": result.get("formId", ""),
                    "published_at": storage_service.now(),
                },
            )

        marks_per_question = questions[0].get("marks", 1) if questions else 1
        total_marks = sum(int(q.get("marks", 1)) for q in questions)
        email_report = None
        if request.students:
            email_report = send_exam_published_emails(
                {
                    "title": result.get("title") or request.title.strip(),
                    "subjectName": request.subject_name.strip() or request.description.strip(),
                    "courseCode": request.course_code.strip(),
                    "formUrl": result.get("formUrl") or "",
                    "questionCount": len(questions),
                    "marksPerQuestion": marks_per_question,
                    "totalMarks": total_marks,
                },
                request.students,
            )

        classroom_announcement_result = None
        if request.classroom_course_id and str(request.classroom_course_id).strip():
            subject_label = request.subject_name.strip() or request.description.strip()
            default_msg = (
                f"New Exam Published: {result.get('title') or request.title.strip()}"
                + (f" ({subject_label})" if subject_label else "")
                + f" — {len(questions)} questions, {total_marks} marks. "
                "Please sign in with your registered email and submit before the deadline."
            )
            try:
                classroom_svc = GoogleClassroomService(credentials=service.credentials)
                ann = classroom_svc.post_exam_announcement(
                    course_id=str(request.classroom_course_id).strip(),
                    text=request.classroom_announcement.strip() or default_msg,
                    form_url=result.get("formUrl") or "",
                    exam_title=result.get("title") or request.title.strip(),
                )
                classroom_announcement_result = {"success": True, **ann}
            except Exception as exc:
                classroom_announcement_result = {"success": False, "error": str(exc)}

        return {
            "success": True,
            "message": "Google Form quiz created successfully.",
            "form": result,
            "emailReport": email_report,
            "classroomAnnouncement": classroom_announcement_result,
        }
    except HTTPException:
        raise
    except ValueError as exc:
        traceback.print_exc()
        raise HTTPException(422, str(exc))
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(500, str(exc))

@app.get("/api/generations")
def list_generations():
    records = storage_service.list_generations()
    items = []
    for record in records:
        questions = record.get("questions", [])
        source_files = record.get("source_files", [])
        exam_title = (record.get("exam_title") or "").strip()
        items.append({
            "generation_id": record.get("generation_id"),
            "exam_title": exam_title or (", ".join(source_files) if source_files else "Untitled Exam"),
            "subject_name": record.get("subject_name", ""),
            "source_files": source_files,
            "question_count": len(questions) if isinstance(questions, list) else 0,
            "status": record.get("status", "material_analyzed"),
            "created_at": record.get("created_at"),
            "updated_at": record.get("updated_at"),
        })
    return {"success": True, "generations": items}


@app.get("/api/generation/{generation_id}")
def get_generation_status(generation_id: str):
    record = _get_record(generation_id)

    return {
        "success": True,
        "generation_id": generation_id,
        "exam_title": record.get("exam_title", ""),
        "subject_name": record.get("subject_name", ""),
        "source_files": record.get("source_files", []),
        "settings": record.get("settings", {}),
        "created_at": record.get("created_at"),
        "questions": record.get("questions", []),
        "individual_retry_counts": record.get("individual_retry_counts", {}),
        "individual_retry_total": record.get("individual_retry_total", 0),
        "paper_retry_count": record.get("paper_retry_count", 0),
        "status": record.get("status")
    }


@app.delete("/api/generation/{generation_id}")
def delete_generation(generation_id: str):
    deleted = storage_service.delete_generation(generation_id)
    if not deleted:
        raise HTTPException(404, "Generation session not found.")
    return {
        "success": True,
        "generation_id": generation_id,
        "message": "Exam session deleted.",
    }


# ============================================================
# FEATURE 1: STUDENT TEMPLATE & BULK IMPORT + INVITATIONS
# ============================================================

@app.get("/api/subjects/student-template")
def download_student_template():
    content = generate_student_template_bytes()
    return StreamingResponse(
        io.BytesIO(content),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": 'attachment; filename="student_import_template.xlsx"'
        },
    )


@app.post("/api/subjects/import-students")
async def import_students(
    file: UploadFile = File(...),
    subject_name: str = Form(""),
    course_code: str = Form(""),
    degree: str = Form(""),
    academic_year: str = Form(""),
    expiry_date: str = Form(""),
    existing_emails: str = Form("[]"),
    send_invites: bool = Form(True),
):
    try:
        if expiry_date.strip():
            try:
                exp = date.fromisoformat(expiry_date.strip())
                if exp < date.today():
                    raise HTTPException(
                        400,
                        "Cannot import students into an expired subject.",
                    )
            except ValueError:
                pass

        try:
            parsed_existing = json.loads(existing_emails or "[]")
            if not isinstance(parsed_existing, list):
                parsed_existing = []
        except json.JSONDecodeError:
            parsed_existing = []

        filename = os.path.basename(file.filename or "")
        ext = os.path.splitext(filename)[1].lower()
        if ext not in (".xlsx", ".xlsm", ".csv"):
            raise HTTPException(
                400,
                "Unsupported file format. Please upload an .xlsx or .csv file.",
            )

        content = await file.read()
        if not content:
            raise HTTPException(400, "The uploaded spreadsheet is empty.")
        if len(content) > 10 * 1024 * 1024:
            raise HTTPException(400, "Spreadsheet exceeds 10 MB limit.")

        parsed = parse_student_upload(
            filename=filename,
            file_bytes=content,
            existing_emails=parsed_existing,
        )

        added_students = parsed["addedStudents"]
        if send_invites:
            email_report = send_student_invitations(
                {
                    "name": subject_name,
                    "courseCode": course_code,
                    "degree": degree,
                    "academicYear": academic_year,
                },
                added_students,
            )
            failed_set = {
                str(f.get("email") or "").strip().lower()
                for f in (email_report.get("failed") or [])
            }
            delivered = bool(email_report.get("configured")) and int(email_report.get("sent") or 0) > 0
            for st in added_students:
                st["status"] = (
                    "Enrolled"
                    if delivered and st["email"].strip().lower() not in failed_set
                    else "Pending"
                )
        else:
            email_report = {
                "configured": True,
                "sent": 0,
                "failed": [],
                "message": "Email invitations skipped.",
            }
            for st in added_students:
                st["status"] = "Pending"

        return {
            "success": True,
            "addedStudents": added_students,
            "skippedCount": parsed["skippedCount"],
            "invalidRows": parsed["invalidRows"],
            "emailReport": email_report,
        }
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(500, str(exc))


# ============================================================
# FEATURE 2: MASTER GRADEBOOK SYNC & EXCEL DOWNLOAD
# ============================================================

@app.post("/api/results/sync-gradebook")
def sync_gradebook(request: GradebookSyncRequest):
    try:
        return sync_subject_gradebook(
            subject=request.subject,
            students=request.students,
            exams=request.exams,
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(500, str(exc))


@app.get("/api/results/download-gradebook/{subject_key}")
def download_gradebook(subject_key: str):
    try:
        file_path = get_gradebook_path(subject_key)
    except ValueError as exc:
        raise HTTPException(400, str(exc))

    if not os.path.exists(file_path):
        raise HTTPException(
            404,
            "Master grade sheet not found yet. Sync marks from Google Forms first.",
        )

    filename = os.path.basename(file_path)
    return FileResponse(
        path=file_path,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        filename=filename,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"'
        },
    )


# ============================================================
# FEATURE 3: GOOGLE CLASSROOM ROSTER IMPORT & ANNOUNCEMENTS
# ============================================================

@app.get("/api/classroom/courses")
def list_classroom_courses():
    try:
        courses = GoogleClassroomService().list_courses()
        return {"success": True, "courses": courses}
    except (RuntimeError, FileNotFoundError, ValueError) as exc:
        raise HTTPException(400, str(exc))
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(500, str(exc))


@app.post("/api/classroom/import-students")
def import_classroom_students(request: ClassroomImportRequest):
    try:
        if request.expiry_date.strip():
            try:
                exp = date.fromisoformat(request.expiry_date.strip())
                if exp < date.today():
                    raise HTTPException(
                        400,
                        "Cannot import students into an expired subject.",
                    )
            except ValueError:
                pass

        roster = GoogleClassroomService().list_course_students(request.course_id)
        seen_emails = {
            str(e or "").strip().lower()
            for e in (request.existing_emails or [])
            if str(e or "").strip()
        }

        added_students = []
        skipped_count = 0
        invited_at = datetime.now(timezone.utc).isoformat()

        for st in roster["students"]:
            email = str(st.get("email") or "").strip().lower()
            if not email:
                continue
            if email in seen_emails:
                skipped_count += 1
                continue
            seen_emails.add(email)
            added_students.append({
                "rollNo": "",
                "name": st.get("name") or email.split("@", 1)[0],
                "email": email,
                "status": "Accepted",
                "invitedAt": invited_at,
            })

        if request.send_notifications:
            email_report = send_student_invitations(
                {
                    "name": request.subject_name,
                    "courseCode": request.course_code,
                    "degree": request.degree,
                    "academicYear": request.academic_year,
                },
                added_students,
            )
        else:
            email_report = {
                "configured": True,
                "sent": 0,
                "failed": [],
                "message": "Email notifications skipped.",
            }

        return {
            "success": True,
            "addedStudents": added_students,
            "skippedCount": skipped_count,
            "missingEmailCount": roster["missingEmailCount"],
            "emailReport": email_report,
        }
    except HTTPException:
        raise
    except (RuntimeError, FileNotFoundError, ValueError) as exc:
        raise HTTPException(400, str(exc))
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(500, str(exc))


@app.post("/api/classroom/announce")
def announce_exam_to_classroom(request: ClassroomAnnounceRequest):
    try:
        exam_title = request.exam_title.strip() or "Examination"
        subject_name = request.subject_name.strip()
        default_msg = (
            f"New Exam Published: {exam_title}"
            + (f" ({subject_name})" if subject_name else "")
            + (
                f" — {request.total_questions} questions, {request.total_marks} marks."
                if request.total_questions
                else "."
            )
            + " Please sign in with your registered email and submit before the deadline."
        )
        announcement = GoogleClassroomService().post_exam_announcement(
            course_id=request.course_id,
            text=request.custom_message.strip() or default_msg,
            form_url=request.form_url,
            exam_title=exam_title,
        )
        return {"success": True, "announcement": announcement}
    except HTTPException:
        raise
    except (RuntimeError, FileNotFoundError, ValueError) as exc:
        raise HTTPException(400, str(exc))
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(500, str(exc))


@app.post("/api/classroom/sync-roster-status")
def sync_classroom_roster_status(request: ClassroomSyncStatusRequest):
    try:
        status_data = GoogleClassroomService().sync_course_roster_status(
            course_id=request.course_id,
            student_emails=request.student_emails,
        )
        return {"success": True, **status_data}
    except HTTPException:
        raise
    except (RuntimeError, FileNotFoundError, ValueError) as exc:
        raise HTTPException(400, str(exc))
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(500, str(exc))