import os
import re
import time

import requests
from google.auth.exceptions import RefreshError
from google.auth.transport.requests import Request

from services.google_forms_service import (
    GoogleFormsService,
    load_google_oauth_credentials,
)

EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class GoogleClassroomService:
    """
    Google Classroom REST client sharing token.json / credentials.json
    and OAuth scopes with GoogleFormsService.
    """

    BASE_URL = "https://classroom.googleapis.com/v1"

    def __init__(self, credentials=None):
        self.base_dir = os.path.dirname(
            os.path.dirname(os.path.abspath(__file__))
        )
        self.credentials_file = os.path.join(self.base_dir, "credentials.json")
        self.token_file = os.path.join(self.base_dir, "token.json")
        self.session = requests.Session()
        self.credentials = credentials or load_google_oauth_credentials(
            self.token_file,
            self.credentials_file,
            GoogleFormsService.SCOPES,
        )

    def _headers(self):
        if not self.credentials or not self.credentials.valid:
            if (
                self.credentials
                and self.credentials.expired
                and self.credentials.refresh_token
            ):
                try:
                    self.credentials.refresh(Request())
                except RefreshError as exc:
                    raise RuntimeError(
                        "Google OAuth token in ai-service/token.json has expired or "
                        "been revoked (invalid_grant). Delete ai-service/token.json "
                        "and re-authorize once."
                    ) from exc

                with open(self.token_file, "w", encoding="utf-8") as token:
                    token.write(self.credentials.to_json())
            else:
                raise RuntimeError("Google Classroom authentication is not valid.")

        return {
            "Authorization": f"Bearer {self.credentials.token}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }

    def _request(self, method: str, url: str, payload=None, params=None, retries: int = 3):
        last_error = None
        for attempt in range(retries):
            try:
                response = self.session.request(
                    method=method,
                    url=url,
                    headers=self._headers(),
                    json=payload,
                    params=params,
                    timeout=60,
                )

                if response.status_code >= 400:
                    try:
                        error_data = response.json()
                    except Exception:
                        error_data = response.text

                    err_str = str(error_data)
                    if (
                        response.status_code in (401, 403)
                        or "insufficient" in err_str.lower()
                        or "permission" in err_str.lower()
                    ):
                        raise RuntimeError(
                            "Google Classroom permission denied (missing required scopes). "
                            "Delete ai-service/token.json and re-authorize once to grant "
                            "Google Classroom access."
                        )

                    raise RuntimeError(
                        f"Google Classroom API error {response.status_code}: {error_data}"
                    )

                if not response.text:
                    return {}
                return response.json()
            except (
                requests.exceptions.SSLError,
                requests.exceptions.ConnectionError,
                requests.exceptions.Timeout,
            ) as error:
                last_error = error
                if attempt < retries - 1:
                    time.sleep(2 ** attempt)
                else:
                    raise RuntimeError(
                        f"Could not connect to Google Classroom API: {error}"
                    ) from error

        raise RuntimeError(str(last_error))

    def list_courses(self) -> list[dict]:
        """List active Google Classroom courses taught by the authenticated teacher."""
        courses = []
        page_token = None

        while True:
            params = {
                "teacherId": "me",
                "courseStates": "ACTIVE",
            }
            if page_token:
                params["pageToken"] = page_token

            data = self._request("GET", f"{self.BASE_URL}/courses", params=params)
            for item in data.get("courses", []):
                courses.append({
                    "id": str(item.get("id") or "").strip(),
                    "name": str(item.get("name") or "").strip(),
                    "section": str(item.get("section") or "").strip(),
                    "descriptionHeading": str(item.get("descriptionHeading") or "").strip(),
                    "alternateLink": str(item.get("alternateLink") or "").strip(),
                })

            page_token = data.get("nextPageToken")
            if not page_token:
                break

        return courses

    def list_course_students(self, course_id: str) -> dict:
        """
        Fetch enrolled students for a Google Classroom course.
        Skips profiles without a valid email address and counts them in missingEmailCount.
        """
        clean_id = str(course_id or "").strip()
        if not clean_id:
            raise ValueError("Google Classroom course_id is required.")

        students = []
        missing_email_count = 0
        total_count = 0
        page_token = None

        while True:
            params = {"pageToken": page_token} if page_token else None
            data = self._request(
                "GET",
                f"{self.BASE_URL}/courses/{clean_id}/students",
                params=params,
            )

            for item in data.get("students", []):
                total_count += 1
                profile = item.get("profile") or {}
                name_obj = profile.get("name") or {}
                full_name = str(name_obj.get("fullName") or "").strip()
                if not full_name:
                    parts = [
                        str(name_obj.get("givenName") or "").strip(),
                        str(name_obj.get("familyName") or "").strip(),
                    ]
                    full_name = " ".join(p for p in parts if p)

                email = str(profile.get("emailAddress") or "").strip().lower()
                if not email or not EMAIL_REGEX.match(email):
                    missing_email_count += 1
                    continue

                students.append({
                    "userId": str(item.get("userId") or profile.get("id") or "").strip(),
                    "name": full_name or email.split("@", 1)[0],
                    "email": email,
                    "status": "Accepted",
                })

            page_token = data.get("nextPageToken")
            if not page_token:
                break

        return {
            "students": students,
            "missingEmailCount": missing_email_count,
            "totalCount": total_count,
        }

    def list_course_invitations(self, course_id: str) -> list[dict]:
        """
        Fetch pending invitations via GET /v1/invitations?courseId={courseId}.
        Gracefully returns [] if Google denies access or no invitations exist.
        """
        clean_id = str(course_id or "").strip()
        if not clean_id:
            return []

        invitations = []
        page_token = None
        try:
            while True:
                params = {"courseId": clean_id}
                if page_token:
                    params["pageToken"] = page_token
                data = self._request("GET", f"{self.BASE_URL}/invitations", params=params)
                for item in data.get("invitations", []):
                    invitations.append({
                        "id": str(item.get("id") or "").strip(),
                        "userId": str(item.get("userId") or "").strip(),
                        "courseId": str(item.get("courseId") or "").strip(),
                        "role": str(item.get("role") or "").strip(),
                    })
                page_token = data.get("nextPageToken")
                if not page_token:
                    break
        except Exception:
            return []

        return invitations

    def sync_course_roster_status(
        self,
        course_id: str,
        student_emails: list[str] | None = None,
    ) -> dict:
        """
        Determine real acceptance status from Google Classroom:
        - In courses/{courseId}/students -> Accepted
        - Otherwise / in invitations -> Pending
        """
        roster = self.list_course_students(course_id)
        invitations = self.list_course_invitations(course_id)
        accepted_map = {
            st["email"]: st
            for st in roster["students"]
            if st.get("email")
        }

        status_by_email = {}
        for raw_email in student_emails or []:
            email = str(raw_email or "").strip().lower()
            if not email:
                continue
            status_by_email[email] = "Accepted" if email in accepted_map else "Pending"

        return {
            "acceptedEmails": sorted(accepted_map.keys()),
            "acceptedStudents": roster["students"],
            "statusByEmail": status_by_email,
            "pendingInvitationCount": len(invitations),
            "totalJoined": len(accepted_map),
        }

    def post_exam_announcement(
        self,
        course_id: str,
        text: str,
        form_url: str,
        exam_title: str = "",
    ) -> dict:
        """Post a published announcement with the Google Form link attached."""
        clean_id = str(course_id or "").strip()
        if not clean_id:
            raise ValueError("Google Classroom course_id is required.")

        clean_url = str(form_url or "").strip()
        if not clean_url:
            raise ValueError("Google Form URL is required for announcement.")

        announcement_text = str(text or "").strip()
        if not announcement_text:
            announcement_text = (
                f"New Exam Published: {exam_title}"
                if exam_title
                else "New Exam Published. Please open the attached Google Form."
            )

        payload = {
            "text": announcement_text,
            "materials": [
                {
                    "link": {
                        "url": clean_url,
                    }
                }
            ],
            "state": "PUBLISHED",
        }

        data = self._request(
            "POST",
            f"{self.BASE_URL}/courses/{clean_id}/announcements",
            payload=payload,
        )

        return {
            "id": str(data.get("id") or "").strip(),
            "alternateLink": str(data.get("alternateLink") or "").strip(),
            "creationTime": str(data.get("creationTime") or "").strip(),
            "state": str(data.get("state") or "PUBLISHED").strip(),
        }
