import csv
import io
import os
import re
import smtplib
from datetime import datetime, timezone
from email.message import EmailMessage
from html import escape
from urllib.parse import quote

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill
from dotenv import load_dotenv

_ENV_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".env"
)
load_dotenv(dotenv_path=_ENV_PATH)
load_dotenv()

EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

_EMAIL_HEADERS = {
    "email",
    "e-mail",
    "email address",
    "student email",
    "student_email",
    "mail",
}
_NAME_HEADERS = {
    "name",
    "student name",
    "student_name",
    "full name",
    "fullname",
}
_ROLL_HEADERS = {
    "roll",
    "roll no",
    "roll no.",
    "roll number",
    "roll_no",
    "rollno",
    "student id",
    "id",
}


def generate_student_template_bytes() -> bytes:
    """Create a sample .xlsx workbook for bulk student import."""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Students"

    headers = ["Roll No", "Student Name", "Email"]
    ws.append(headers)

    header_fill = PatternFill(start_color="141842", end_color="141842", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True)
    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center")

    ws.append(["101", "Aarav Sharma", "aarav.sharma@example.edu"])
    ws.append(["102", "Priya Nair", "priya.nair@example.edu"])

    ws.column_dimensions["A"].width = 16
    ws.column_dimensions["B"].width = 28
    ws.column_dimensions["C"].width = 34
    ws.freeze_panes = "A2"

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _detect_columns(header_row: list) -> tuple[int | None, int | None, int | None]:
    email_col = None
    name_col = None
    roll_col = None

    for idx, raw in enumerate(header_row):
        norm = " ".join(str(raw or "").strip().lower().split())
        if not norm:
            continue
        if norm in _EMAIL_HEADERS and email_col is None:
            email_col = idx
        elif norm in _NAME_HEADERS and name_col is None:
            name_col = idx
        elif norm in _ROLL_HEADERS and roll_col is None:
            roll_col = idx

    return roll_col, name_col, email_col


def _read_spreadsheet_rows(filename: str, file_bytes: bytes) -> list[list[str]]:
    ext = os.path.splitext(filename or "")[1].lower()
    if ext == ".csv":
        text = file_bytes.decode("utf-8-sig", errors="replace")
        reader = csv.reader(io.StringIO(text))
        return [[str(cell or "").strip() for cell in row] for row in reader]

    if ext in (".xlsx", ".xlsm"):
        wb = openpyxl.load_workbook(
            io.BytesIO(file_bytes), read_only=True, data_only=True
        )
        try:
            ws = wb.active
            rows = []
            for row in ws.iter_rows(values_only=True):
                rows.append([
                    "" if cell is None else str(cell).strip()
                    for cell in row
                ])
            return rows
        finally:
            wb.close()

    raise ValueError("Unsupported file format. Please upload an .xlsx or .csv file.")


def parse_student_upload(
    filename: str,
    file_bytes: bytes,
    existing_emails: list[str] | None = None,
) -> dict:
    """Parse, validate, and deduplicate student rows from .xlsx or .csv."""
    rows = _read_spreadsheet_rows(filename, file_bytes)
    non_empty_rows = [r for r in rows if any(cell for cell in r)]
    if not non_empty_rows:
        raise ValueError("The uploaded file is empty.")

    header_row = non_empty_rows[0]
    roll_col, name_col, email_col = _detect_columns(header_row)
    if email_col is None:
        raise ValueError(
            "Could not find an Email column. Include a header named 'Email', "
            "'Student Email', or 'E-mail'."
        )

    seen_emails = {
        str(e or "").strip().lower()
        for e in (existing_emails or [])
        if str(e or "").strip()
    }

    added_students = []
    skipped_count = 0
    invalid_rows = []
    invited_at = datetime.now(timezone.utc).isoformat()

    for row_index, row in enumerate(non_empty_rows[1:], start=2):
        raw_email = row[email_col].strip() if email_col < len(row) else ""
        raw_name = row[name_col].strip() if (name_col is not None and name_col < len(row)) else ""
        raw_roll = row[roll_col].strip() if (roll_col is not None and roll_col < len(row)) else ""

        if not raw_email and not raw_name and not raw_roll:
            continue

        email = raw_email.lower()
        if not EMAIL_REGEX.match(email):
            invalid_rows.append({
                "row": row_index,
                "email": raw_email,
                "reason": "Invalid or missing email address",
            })
            continue

        if email in seen_emails:
            skipped_count += 1
            continue

        seen_emails.add(email)
        added_students.append({
            "rollNo": raw_roll,
            "name": raw_name or email.split("@", 1)[0],
            "email": email,
            "status": "Pending",
            "invitedAt": invited_at,
        })

    return {
        "addedStudents": added_students,
        "skippedCount": skipped_count,
        "invalidRows": invalid_rows,
    }


def send_student_invitations(subject_info: dict, students: list[dict]) -> dict:
    """
    Send HTML + plain-text class invitation emails via SMTP STARTTLS.
    Gracefully reports configuration status if SMTP credentials are not set.
    """
    if not students:
        return {
            "configured": bool(
                os.getenv("SMTP_EMAIL", "").strip()
                and os.getenv("SMTP_APP_PASSWORD", "").strip()
            ),
            "sent": 0,
            "failed": [],
            "message": "No new students to invite.",
        }

    smtp_host = os.getenv("SMTP_HOST", "smtp.gmail.com").strip() or "smtp.gmail.com"
    smtp_port = int(os.getenv("SMTP_PORT", "587") or "587")
    smtp_email = os.getenv("SMTP_EMAIL", "").strip()
    smtp_password = os.getenv("SMTP_APP_PASSWORD", "").strip()
    app_base_url = os.getenv("APP_BASE_URL", "http://localhost:5173").strip().rstrip("/")

    if not smtp_email or not smtp_password:
        return {
            "configured": False,
            "sent": 0,
            "failed": [],
            "message": (
                "SMTP not configured. Add SMTP_EMAIL and SMTP_APP_PASSWORD to "
                "ai-service/.env to send live emails."
            ),
        }

    subject_name = str(subject_info.get("name") or "Course").strip()
    course_code = str(subject_info.get("courseCode") or "").strip()
    degree = str(subject_info.get("degree") or "").strip()
    academic_year = str(subject_info.get("academicYear") or "").strip()
    course_meta = " · ".join(part for part in (course_code, degree, academic_year) if part)

    sent = 0
    failed = []

    try:
        with smtplib.SMTP(smtp_host, smtp_port, timeout=30) as server:
            server.ehlo()
            server.starttls()
            server.ehlo()
            server.login(smtp_email, smtp_password)

            for student in students:
                recipient = str(student.get("email") or "").strip()
                student_name = str(student.get("name") or "Student").strip()
                accept_url = (
                    f"{app_base_url}/subjects?accept={quote(recipient)}"
                    f"&subject={quote(subject_name)}"
                )

                msg = EmailMessage()
                msg["Subject"] = f"Course Invitation: {subject_name}" + (
                    f" ({course_code})" if course_code else ""
                )
                msg["From"] = smtp_email
                msg["To"] = recipient

                plain_body = (
                    f"Hello {student_name},\n\n"
                    f"You have been enrolled in {subject_name}"
                    + (f" ({course_meta})" if course_meta else "")
                    + " on the Agentic AI Exam System.\n\n"
                    f"Confirm your enrollment here:\n{accept_url}\n\n"
                    "Regards,\nFaculty Assessment Portal"
                )
                msg.set_content(plain_body)

                html_body = f"""
                <div style="font-family:Inter,Segoe UI,Arial,sans-serif;background:#F6F7FB;padding:24px;">
                  <div style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #E2E6F0;border-radius:12px;overflow:hidden;">
                    <div style="background:#141842;color:#FFFFFF;padding:20px 24px;">
                      <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#F5C542;font-weight:700;">Agentic AI Exam System</div>
                      <h2 style="margin:6px 0 0;font-size:20px;color:#FFFFFF;">Course Enrollment Invitation</h2>
                    </div>
                    <div style="padding:24px;color:#141842;line-height:1.6;">
                      <p style="margin-top:0;">Hello <strong>{escape(student_name)}</strong>,</p>
                      <p>You have been invited to join <strong>{escape(subject_name)}</strong>
                        {f'<br><span style="color:#5B6482;font-size:14px;">{escape(course_meta)}</span>' if course_meta else ''}
                      </p>
                      <p style="margin:24px 0;">
                        <a href="{escape(accept_url)}" style="display:inline-block;background:#3B49DF;color:#FFFFFF;text-decoration:none;padding:11px 20px;border-radius:8px;font-weight:600;">Accept Course Invitation</a>
                      </p>
                      <p style="font-size:13px;color:#5B6482;margin-bottom:0;">
                        If the button does not work, open this link:<br>
                        <a href="{escape(accept_url)}" style="color:#3B49DF;">{escape(accept_url)}</a>
                      </p>
                    </div>
                  </div>
                </div>
                """
                msg.add_alternative(html_body, subtype="html")

                try:
                    server.send_message(msg)
                    sent += 1
                except Exception as exc:
                    failed.append({"email": recipient, "error": str(exc)})
    except Exception as exc:
        return {
            "configured": True,
            "sent": sent,
            "failed": [
                {"email": str(s.get("email") or ""), "error": str(exc)}
                for s in students[sent:]
            ],
            "message": f"SMTP delivery error: {exc}",
        }

    return {
        "configured": True,
        "sent": sent,
        "failed": failed,
        "message": f"Sent {sent} invitation email(s).",
    }
