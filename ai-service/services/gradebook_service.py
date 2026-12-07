import os
import re
from datetime import datetime, timezone

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from services.google_forms_service import GoogleFormsService
from utils.text_utils import is_close_answer_match

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GRADEBOOKS_DIR = os.path.join(BASE_DIR, "data", "gradebooks")


def safe_subject_key(subject: dict) -> str:
    raw = (
        f"{subject.get('courseCode', '')}_{subject.get('name', '')}"
        .strip("_ ")
        or str(subject.get("id") or "subject")
    )
    slug = re.sub(r"[^a-z0-9_-]+", "_", raw.lower()).strip("_")
    return slug or "subject"


def get_gradebook_path(subject_key: str) -> str:
    clean = re.sub(r"[^a-zA-Z0-9_-]+", "", str(subject_key or ""))
    if not clean:
        raise ValueError("Invalid subject key.")
    os.makedirs(GRADEBOOKS_DIR, exist_ok=True)
    return os.path.join(GRADEBOOKS_DIR, f"{clean}_master_grade_sheet.xlsx")


def _extract_form_id(exam: dict) -> str:
    if exam.get("formId"):
        return str(exam["formId"]).strip()
    for url_key in ("editUrl", "formUrl"):
        url_val = str(exam.get(url_key) or "")
        match = re.search(r"/forms/d/(?!e/)([a-zA-Z0-9_-]+)", url_val)
        if match:
            return match.group(1)
    return ""


def _normalize_question_key(text: str) -> str:
    return " ".join(str(text or "").split()).strip().casefold()


def _build_passed_question_lookup(exam: dict) -> tuple[dict[str, dict], list[dict]]:
    by_title: dict[str, dict] = {}
    ordered: list[dict] = []
    for q in exam.get("questions") or []:
        if not isinstance(q, dict):
            continue
        q_type = str(q.get("type") or "").upper()
        accepted = [
            str(a).strip()
            for a in (q.get("acceptedAnswers") or [])
            if str(a).strip()
        ]
        corr = str(q.get("correctAnswer") or "").strip()
        if corr and corr not in accepted:
            accepted.insert(0, corr)
        item = {
            "question": str(q.get("question") or "").strip(),
            "type": q_type,
            "isText": q_type in ("FILL_BLANK", "SHORT_ANSWER"),
            "acceptedAnswers": accepted,
            "marks": max(1, int(q.get("marks") or 1)),
            "questionId": str(q.get("question_id") or "").strip(),
        }
        ordered.append(item)
        key = _normalize_question_key(item["question"])
        if key:
            by_title[key] = item
    return by_title, ordered


def _rescore_response_with_typo_tolerance(
    resp: dict,
    form_structure: dict[str, dict],
    exam: dict,
) -> float | int | None:
    """
    Apply 1-letter Damerau-Levenshtein typo tolerance via is_close_answer_match()
    for FILL_BLANK / SHORT_ANSWER answers where Google Forms awarded 0 points.
    """
    raw_total = resp.get("totalScore")
    answers = resp.get("answers") or {}
    if not isinstance(answers, dict) or not answers:
        return raw_total

    by_title, ordered_questions = _build_passed_question_lookup(exam)
    if not isinstance(form_structure, dict):
        form_structure = {}

    if not form_structure and not ordered_questions:
        return raw_total

    # Identify if passed questions have a clean fallback when form_structure is absent
    by_qid = {q["questionId"]: q for q in ordered_questions if q["questionId"]}
    text_questions = [q for q in ordered_questions if q["isText"]]

    bonus_marks = 0.0
    answer_items = list(answers.items())

    for idx, (qid, ans) in enumerate(answer_items):
        if not isinstance(ans, dict):
            continue

        text_list = (ans.get("textAnswers") or {}).get("answers") or []
        if not text_list:
            continue
        student_text = str((text_list[0] or {}).get("value") or "").strip()
        if not student_text:
            continue

        grade_info = ans.get("grade") if isinstance(ans.get("grade"), dict) else {}
        awarded = grade_info.get("score")
        if awarded is not None and float(awarded) > 0:
            continue

        # Resolve question metadata (form_structure first, enriched with passed questions)
        meta = form_structure.get(qid)
        passed = None
        if meta:
            passed = by_title.get(_normalize_question_key(meta.get("title", "")))
        elif qid in by_qid:
            passed = by_qid[qid]
        elif idx < len(ordered_questions) and len(answer_items) == len(ordered_questions):
            passed = ordered_questions[idx]
        elif len(answer_items) == 1 and len(text_questions) == 1:
            passed = text_questions[0]

        is_text_q = (
            bool(passed and passed["isText"])
            or bool(meta and meta.get("isText") and (passed is None or passed["isText"]))
        )
        if not is_text_q:
            continue

        accepted_answers: list[str] = []
        if passed:
            accepted_answers.extend(passed["acceptedAnswers"])
        if meta:
            for ans_val in meta.get("acceptedAnswers") or []:
                if ans_val not in accepted_answers:
                    accepted_answers.append(ans_val)

        if not accepted_answers:
            continue

        marks = (
            int(passed["marks"])
            if passed and passed.get("marks")
            else int((meta or {}).get("marks") or 1)
        )

        if is_close_answer_match(student_text, accepted_answers, max_distance=1):
            bonus_marks += float(marks)

    if bonus_marks <= 0:
        return raw_total

    base_score = float(raw_total) if raw_total is not None else 0.0
    adjusted = base_score + bonus_marks
    return int(adjusted) if adjusted.is_integer() else round(adjusted, 2)


def _pick_latest_submissions(responses: list[dict]) -> dict[str, dict]:
    by_email: dict[str, dict] = {}
    for resp in responses:
        email = str(resp.get("email") or "").strip().lower()
        if not email:
            continue
        prev = by_email.get(email)
        if prev is None or str(resp.get("submittedAt") or "") >= str(
            prev.get("submittedAt") or ""
        ):
            by_email[email] = resp
    return by_email


def _auto_fit_columns(ws):
    for col in ws.columns:
        max_len = 0
        col_letter = get_column_letter(col[0].column)
        for cell in col:
            val = str(cell.value or "")
            if val.startswith("="):
                val = "100.00"
            max_len = max(max_len, len(val))
        ws.column_dimensions[col_letter].width = min(max(max_len + 4, 12), 42)


def sync_subject_gradebook(
    subject: dict,
    students: list[dict],
    exams: list[dict],
    forms_service: GoogleFormsService | None = None,
) -> dict:
    """
    Fetch Google Forms responses for all exams in a subject, build the master
    gradebook matrix, and persist an updated styled .xlsx workbook.
    """
    ordered_exams = sorted(
        exams or [],
        key=lambda e: str(e.get("publishedAt") or ""),
    )

    exam_errors = []
    auth_error = None
    service = forms_service

    if service is None and ordered_exams:
        try:
            service = GoogleFormsService()
        except Exception as exc:
            auth_error = str(exc)
            exam_errors.append({
                "examTitle": "Google OAuth",
                "formId": "",
                "error": auth_error,
            })

    exam_summaries = []
    exam_submissions_map: list[dict[str, dict]] = []

    for idx, exam in enumerate(ordered_exams, start=1):
        form_id = _extract_form_id(exam)
        title = str(exam.get("title") or exam.get("formTitle") or f"Test {idx}").strip()
        total_marks = exam.get("totalMarks") or exam.get("questionCount") or 1
        try:
            total_marks = max(1, int(total_marks))
        except (TypeError, ValueError):
            total_marks = 1

        submissions_by_email: dict[str, dict] = {}
        if not form_id:
            exam_errors.append({
                "examTitle": title,
                "formId": "",
                "error": "Missing formId for this exam.",
            })
        elif service is not None:
            try:
                form_structure = {}
                if hasattr(service, "get_form_structure"):
                    try:
                        maybe_struct = service.get_form_structure(form_id)
                        if isinstance(maybe_struct, dict):
                            form_structure = maybe_struct
                    except Exception:
                        form_structure = {}

                raw_responses = service.get_form_responses(form_id)
                for resp in raw_responses:
                    resp["totalScore"] = _rescore_response_with_typo_tolerance(
                        resp, form_structure, exam
                    )
                submissions_by_email = _pick_latest_submissions(raw_responses)
            except Exception as exc:
                exam_errors.append({
                    "examTitle": title,
                    "formId": form_id,
                    "error": str(exc),
                })

        exam_submissions_map.append(submissions_by_email)

        scores = [
            float(r["totalScore"])
            for r in submissions_by_email.values()
            if r.get("totalScore") is not None
        ]
        exam_summaries.append({
            "testLabel": f"Test {idx}",
            "title": title,
            "formId": form_id,
            "formUrl": exam.get("formUrl", ""),
            "editUrl": exam.get("editUrl", ""),
            "publishedAt": exam.get("publishedAt", ""),
            "totalMarks": total_marks,
            "submissionsCount": len(submissions_by_email),
            "responseTimestamps": [
                str(r["submittedAt"])
                for r in submissions_by_email.values()
                if r.get("submittedAt")
            ],
            "average": round(sum(scores) / len(scores), 2) if scores else None,
            "highest": max(scores) if scores else None,
            "lowest": min(scores) if scores else None,
        })

    # Build roster rows (enrolled students first, then any unlisted respondents).
    enrolled_emails = set()
    roster_rows = []
    for st in students or []:
        email = str(st.get("email") or "").strip().lower()
        if not email or email in enrolled_emails:
            continue
        enrolled_emails.add(email)
        roster_rows.append({
            "rollNo": str(st.get("rollNo") or ""),
            "name": str(st.get("name") or email.split("@", 1)[0]),
            "email": email,
            "unlisted": False,
        })

    for sub_map in exam_submissions_map:
        for email in sorted(sub_map.keys()):
            if email not in enrolled_emails:
                enrolled_emails.add(email)
                roster_rows.append({
                    "rollNo": "Unlisted",
                    "name": "Unlisted Respondent",
                    "email": email,
                    "unlisted": True,
                })

    max_possible_total = sum(e["totalMarks"] for e in exam_summaries)
    matrix_rows = []

    for entry in roster_rows:
        scores = []
        total_score = 0.0
        submitted_any = False

        for sub_map in exam_submissions_map:
            resp = sub_map.get(entry["email"])
            if resp and resp.get("totalScore") is not None:
                val = float(resp["totalScore"])
                val = int(val) if val.is_integer() else round(val, 2)
                scores.append(val)
                total_score += float(val)
                submitted_any = True
            else:
                scores.append(None)

        total_rounded = (
            int(total_score)
            if total_score.is_integer()
            else round(total_score, 2)
        )
        percentage = (
            round((total_score / max_possible_total) * 100, 1)
            if max_possible_total > 0 and submitted_any
            else (0.0 if max_possible_total > 0 else None)
        )

        matrix_rows.append({
            **entry,
            "scores": scores,
            "total": total_rounded if submitted_any else None,
            "percentage": percentage if submitted_any else None,
        })

    # Write styled .xlsx workbook
    subject_key = safe_subject_key(subject)
    workbook_path = get_gradebook_path(subject_key)

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Master Grade Sheet"

    navy_fill = PatternFill(start_color="141842", end_color="141842", fill_type="solid")
    zebra_fill = PatternFill(start_color="F6F7FB", end_color="F6F7FB", fill_type="solid")
    gold_fill = PatternFill(start_color="FEF6E0", end_color="FEF6E0", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True)
    bold_navy = Font(color="141842", bold=True)

    headers = ["Roll No", "Student Name", "Email"]
    for idx, ex in enumerate(exam_summaries, start=1):
        headers.append(f"Test {idx} ({ex['title']})")
    headers.extend(["Total", "Percentage"])

    ws.append(headers)
    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = navy_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center")
    ws.freeze_panes = "A2"

    first_test_col = 4
    last_test_col = 3 + len(exam_summaries)
    total_col_idx = last_test_col + 1
    pct_col_idx = last_test_col + 2

    for idx, row_data in enumerate(matrix_rows, start=2):
        values = [row_data["rollNo"], row_data["name"], row_data["email"]]
        for score in row_data["scores"]:
            values.append("Absent" if score is None else score)

        if exam_summaries:
            first_letter = get_column_letter(first_test_col)
            last_letter = get_column_letter(last_test_col)
            total_letter = get_column_letter(total_col_idx)
            values.append(f"=SUM({first_letter}{idx}:{last_letter}{idx})")
            values.append(
                f"=IF({max_possible_total}>0,ROUND({total_letter}{idx}/{max_possible_total}*100,1),0)"
            )
        else:
            values.extend([0, 0])

        ws.append(values)
        if idx % 2 == 1:
            for col_idx in range(1, len(headers) + 1):
                ws.cell(row=idx, column=col_idx).fill = zebra_fill

    last_student_row = max(2, 1 + len(matrix_rows))
    avg_row_idx = 2 + len(matrix_rows)
    avg_row = ["", "Class Average", ""]

    if matrix_rows:
        for col_idx in range(first_test_col, pct_col_idx + 1):
            col_letter = get_column_letter(col_idx)
            avg_row.append(
                f"=IFERROR(ROUND(AVERAGE({col_letter}2:{col_letter}{last_student_row}),2),0)"
            )
    else:
        for _ in range(first_test_col, pct_col_idx + 1):
            avg_row.append(0)

    ws.append(avg_row)
    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=avg_row_idx, column=col_idx)
        cell.fill = gold_fill
        cell.font = bold_navy

    _auto_fit_columns(ws)

    # Sheet 2: Test Summary
    ws2 = wb.create_sheet("Test Summary")
    summary_headers = [
        "Test #",
        "Exam Title",
        "Form URL",
        "Total Marks",
        "Submissions",
        "Class Average",
        "Highest",
        "Lowest",
    ]
    ws2.append(summary_headers)
    for col_idx in range(1, len(summary_headers) + 1):
        cell = ws2.cell(row=1, column=col_idx)
        cell.fill = navy_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center")
    ws2.freeze_panes = "A2"

    for ex in exam_summaries:
        ws2.append([
            ex["testLabel"],
            ex["title"],
            ex["formUrl"],
            ex["totalMarks"],
            ex["submissionsCount"],
            ex["average"] if ex["average"] is not None else "—",
            ex["highest"] if ex["highest"] is not None else "—",
            ex["lowest"] if ex["lowest"] is not None else "—",
        ])

    _auto_fit_columns(ws2)
    wb.save(workbook_path)

    pct_values = [
        r["percentage"] for r in matrix_rows if r["percentage"] is not None
    ]
    overall_avg = (
        round(sum(pct_values) / len(pct_values), 1) if pct_values else None
    )
    totals_list = [r["total"] for r in matrix_rows if r["total"] is not None]
    highest_total = max(totals_list) if totals_list else None
    highest_pct = max(pct_values) if pct_values else None
    enrolled_only_count = sum(1 for r in matrix_rows if not r.get("unlisted"))
    pending_submissions = sum(
        sum(1 for sc in r["scores"] if sc is None) for r in matrix_rows
    )

    highest_single = None
    for idx, ex in enumerate(exam_summaries):
        max_marks = max(1, int(ex.get("totalMarks") or 1))
        for row in matrix_rows:
            score = row["scores"][idx] if idx < len(row["scores"]) else None
            if score is None:
                continue
            pct = round((float(score) / max_marks) * 100, 1)
            candidate = (pct, float(score), max_marks, ex.get("testLabel", ""), ex.get("title", ""), row.get("name", ""))
            if highest_single is None or candidate[:2] > highest_single[:2]:
                highest_single = candidate

    return {
        "success": True,
        "subjectKey": subject_key,
        "syncedAt": datetime.now(timezone.utc).isoformat(),
        "exams": exam_summaries,
        "rows": matrix_rows,
        "summary": {
            "totalStudents": len(roster_rows),
            "enrolledStudents": enrolled_only_count,
            "testsConducted": len(exam_summaries),
            "maxPossibleTotal": max_possible_total,
            "overallClassAveragePct": overall_avg,
            "highestTotal": highest_total,
            "highestPct": highest_pct,
            "highestSingleScore": (
                int(highest_single[1]) if highest_single[1].is_integer() else highest_single[1]
            ) if highest_single else None,
            "highestSingleMax": highest_single[2] if highest_single else None,
            "highestSinglePct": highest_single[0] if highest_single else None,
            "highestSingleTestLabel": highest_single[3] if highest_single else "",
            "highestSingleExamTitle": highest_single[4] if highest_single else "",
            "highestSingleStudent": highest_single[5] if highest_single else "",
            "pendingSubmissions": pending_submissions,
        },
        "examErrors": exam_errors,
    }
