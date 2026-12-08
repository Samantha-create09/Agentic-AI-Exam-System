import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import ClassroomIcon from "../components/ClassroomIcon";
import {
  createClientId,
  isSubjectExpired,
  loadSubjects,
  saveSubjects,
} from "../utils/subjectsStorage";

const API_URL = "http://localhost:5000";
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STUDENTS_PER_PAGE = 10;

function sortStudentsNewestFirst(list) {
  return [...(list || [])].sort((a, b) => {
    const aTime = a?.invitedAt ? Date.parse(a.invitedAt) : 0;
    const bTime = b?.invitedAt ? Date.parse(b.invitedAt) : 0;
    if (!Number.isNaN(bTime) && !Number.isNaN(aTime) && bTime !== aTime) {
      return bTime - aTime;
    }
    return String(b?.invitedAt || "").localeCompare(String(a?.invitedAt || ""));
  });
}

function AddStudent() {
  const location = useLocation();
  const fileInputRef = useRef(null);

  const [subjects, setSubjects] = useState(() => loadSubjects());
  const [selectedSubjectId, setSelectedSubjectId] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const paramId = params.get("subjectId");
    const loaded = loadSubjects();
    if (paramId && loaded.some((s) => s.id === paramId)) {
      return paramId;
    }
    return loaded[0]?.id || "";
  });

  const [studentEmail, setStudentEmail] = useState("");
  const [studentName, setStudentName] = useState("");
  const [studentRollNo, setStudentRollNo] = useState("");

  const [importFile, setImportFile] = useState(null);
  const [importing, setImporting] = useState(false);
  const [importSummary, setImportSummary] = useState(null);

  const [classroomCourses, setClassroomCourses] = useState([]);
  const [loadingClassrooms, setLoadingClassrooms] = useState(false);
  const [selectedCourseId, setSelectedCourseId] = useState(() => {
    const loaded = loadSubjects();
    return loaded[0]?.classroomCourseId || "";
  });
  const [classroomImporting, setClassroomImporting] = useState(false);
  const [syncingClassroomStatus, setSyncingClassroomStatus] = useState(false);
  const [classroomError, setClassroomError] = useState("");
  const [classroomSummary, setClassroomSummary] = useState(null);

  const [visibleStudentsCount, setVisibleStudentsCount] =
    useState(STUDENTS_PER_PAGE);
  const [studentError, setStudentError] = useState("");
  const [importError, setImportError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const paramId = params.get("subjectId");
    if (paramId && subjects.some((s) => s.id === paramId)) {
      setSelectedSubjectId(paramId);
    }

    const acceptEmail = (params.get("accept") || "").trim().toLowerCase();
    const acceptSubject = (params.get("subject") || "").trim().toLowerCase();
    if (!acceptEmail) return;

    let updated = false;
    const next = loadSubjects().map((subj) => {
      if (acceptSubject && subj.name.trim().toLowerCase() !== acceptSubject) {
        return subj;
      }
      const nextStudents = (subj.students || []).map((st) => {
        if (st.email.toLowerCase() === acceptEmail && st.status !== "Accepted") {
          updated = true;
          return { ...st, status: "Accepted" };
        }
        return st;
      });
      return { ...subj, students: nextStudents };
    });

    if (updated) {
      setSubjects(next);
      saveSubjects(next);
      setNotice(`Enrollment confirmed for ${acceptEmail}.`);
    }
  }, [location.search, subjects]);

  const selectedSubject = useMemo(
    () => subjects.find((s) => s.id === selectedSubjectId) || null,
    [subjects, selectedSubjectId]
  );

  const selectedExpired = selectedSubject
    ? isSubjectExpired(selectedSubject)
    : false;

  const sortedStudents = useMemo(
    () => sortStudentsNewestFirst(selectedSubject?.students || []),
    [selectedSubject]
  );

  const visibleStudents = useMemo(
    () => sortedStudents.slice(0, visibleStudentsCount),
    [sortedStudents, visibleStudentsCount]
  );

  const hasMoreStudents = visibleStudentsCount < sortedStudents.length;

  const studentCounts = useMemo(() => {
    const pending = sortedStudents.filter((s) => s.status === "Pending").length;
    const enrolled = sortedStudents.length - pending;
    return { total: sortedStudents.length, enrolled, pending };
  }, [sortedStudents]);

  function updateSubjects(next) {
    setSubjects(next);
    saveSubjects(next);
  }

  function handleSelectSubject(nextId) {
    setSelectedSubjectId(nextId);
    setVisibleStudentsCount(STUDENTS_PER_PAGE);
    setStudentError("");
    setImportError("");
    setImportSummary(null);
    setClassroomError("");
    setClassroomSummary(null);
    const nextSubj = subjects.find((s) => s.id === nextId);
    setSelectedCourseId(
      nextSubj?.classroomCourseId || classroomCourses[0]?.id || ""
    );
    setNotice("");
  }

  async function handleLoadClassrooms() {
    setClassroomError("");
    setLoadingClassrooms(true);
    try {
      const response = await fetch(`${API_URL}/api/classroom/courses`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(
          data.message || data.detail || "Could not load Google Classroom courses."
        );
      }
      const list = Array.isArray(data.courses) ? data.courses : [];
      setClassroomCourses(list);
      if (!selectedCourseId && list.length > 0) {
        setSelectedCourseId(
          selectedSubject?.classroomCourseId || list[0].id
        );
      }
    } catch (err) {
      setClassroomError(err.message || "Could not load Google Classroom courses.");
    } finally {
      setLoadingClassrooms(false);
    }
  }

  async function handleClassroomImport(event) {
    event.preventDefault();
    setClassroomError("");
    setClassroomSummary(null);
    setNotice("");

    if (!selectedSubject) {
      setClassroomError("Select a subject first.");
      return;
    }
    if (selectedExpired) {
      setClassroomError("Cannot import students into an expired subject.");
      return;
    }
    if (!selectedCourseId) {
      setClassroomError("Load and select a Google Classroom course first.");
      return;
    }

    setClassroomImporting(true);
    try {
      const response = await fetch(`${API_URL}/api/classroom/import-students`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          course_id: selectedCourseId,
          subject_name: selectedSubject.name,
          course_code: selectedSubject.courseCode || "",
          degree: selectedSubject.degree || "",
          academic_year: selectedSubject.academicYear || "",
          expiry_date: selectedSubject.expiryDate || "",
          existing_emails: (selectedSubject.students || []).map((s) => s.email),
          send_notifications: true,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(
          data.message || data.detail || "Google Classroom import failed."
        );
      }

      const nowIso = new Date().toISOString();
      const imported = (data.addedStudents || []).map((st) => ({
        id: createClientId(),
        rollNo: st.rollNo || "",
        name: st.name || st.email.split("@")[0],
        email: st.email,
        status: st.status || "Accepted",
        invitedAt: st.invitedAt || nowIso,
      }));

      const matchedCourse = classroomCourses.find(
        (cr) => cr.id === selectedCourseId
      );
      const courseLabel = matchedCourse
        ? `${matchedCourse.name}${
            matchedCourse.section ? ` (${matchedCourse.section})` : ""
          }`
        : selectedSubject.classroomCourseName || selectedCourseId;

      if (imported.length > 0 || !selectedSubject.classroomCourseId) {
        const next = subjects.map((subj) =>
          subj.id === selectedSubject.id
            ? {
                ...subj,
                classroomCourseId: subj.classroomCourseId || selectedCourseId,
                classroomCourseName: subj.classroomCourseName || courseLabel,
                students:
                  imported.length > 0
                    ? [...imported, ...(subj.students || [])]
                    : subj.students || [],
              }
            : subj
        );
        updateSubjects(next);
      }

      setClassroomSummary({
        importedCount: imported.length,
        skippedCount: data.skippedCount || 0,
        missingEmailCount: data.missingEmailCount || 0,
        emailReport: data.emailReport || null,
      });
    } catch (err) {
      setClassroomError(err.message || "Google Classroom import failed.");
    } finally {
      setClassroomImporting(false);
    }
  }

  function handleAddStudent(event) {
    event.preventDefault();
    setStudentError("");
    setNotice("");

    if (!selectedSubject) {
      setStudentError("Select a subject first.");
      return;
    }

    if (selectedExpired) {
      setStudentError("Cannot add students to an expired subject.");
      return;
    }

    const email = studentEmail.trim().toLowerCase();
    if (!EMAIL_REGEX.test(email)) {
      setStudentError("Enter a valid student email address.");
      return;
    }

    const existing = selectedSubject.students || [];
    if (existing.some((st) => st.email.toLowerCase() === email)) {
      setStudentError("This student email is already enrolled in this subject.");
      return;
    }

    const newStudent = {
      id: createClientId(),
      rollNo: studentRollNo.trim(),
      name: studentName.trim() || email.split("@")[0],
      email,
      status: "Pending",
      invitedAt: new Date().toISOString(),
    };

    const next = subjects.map((subj) =>
      subj.id === selectedSubject.id
        ? { ...subj, students: [newStudent, ...(subj.students || [])] }
        : subj
    );
    updateSubjects(next);
    setStudentEmail("");
    setStudentName("");
    setStudentRollNo("");
    setNotice(`Student ${email} enrolled successfully.`);
  }

  async function handleBulkImport(event) {
    event.preventDefault();
    setImportError("");
    setImportSummary(null);
    setNotice("");

    if (!selectedSubject) {
      setImportError("Select a subject first.");
      return;
    }
    if (selectedExpired) {
      setImportError("Cannot import students into an expired subject.");
      return;
    }
    if (!importFile) {
      setImportError("Choose an .xlsx or .csv file to import.");
      return;
    }

    setImporting(true);
    try {
      const form = new FormData();
      form.append("file", importFile);
      form.append("subject_name", selectedSubject.name);
      form.append("course_code", selectedSubject.courseCode || "");
      form.append("degree", selectedSubject.degree || "");
      form.append("academic_year", selectedSubject.academicYear || "");
      form.append("expiry_date", selectedSubject.expiryDate || "");
      form.append(
        "existing_emails",
        JSON.stringify((selectedSubject.students || []).map((s) => s.email))
      );
      form.append("send_invites", "true");

      const response = await fetch(`${API_URL}/api/subjects/import-students`, {
        method: "POST",
        body: form,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.message || data.detail || "Student import failed.");
      }

      const nowIso = new Date().toISOString();
      const emailDelivered =
        Boolean(data.emailReport?.configured) &&
        Number(data.emailReport?.sent || 0) > 0;
      const imported = (data.addedStudents || []).map((st) => ({
        id: createClientId(),
        rollNo: st.rollNo || "",
        name: st.name || st.email.split("@")[0],
        email: st.email,
        status: st.status || (emailDelivered ? "Enrolled" : "Pending"),
        invitedAt: st.invitedAt || nowIso,
      }));

      if (imported.length > 0) {
        const next = subjects.map((subj) =>
          subj.id === selectedSubject.id
            ? { ...subj, students: [...imported, ...(subj.students || [])] }
            : subj
        );
        updateSubjects(next);
      }

      setImportSummary({
        importedCount: imported.length,
        skippedCount: data.skippedCount || 0,
        invalidRows: data.invalidRows || [],
        emailReport: data.emailReport || null,
      });
      setImportFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    } catch (err) {
      setImportError(err.message || "Student import failed.");
    } finally {
      setImporting(false);
    }
  }

  async function handleSyncClassroomStatus() {
    if (!selectedSubject?.classroomCourseId) return;
    setClassroomError("");
    setNotice("");
    setSyncingClassroomStatus(true);
    try {
      const response = await fetch(
        `${API_URL}/api/classroom/sync-roster-status`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            course_id: selectedSubject.classroomCourseId,
            student_emails: (selectedSubject.students || []).map((s) => s.email),
          }),
        }
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(
          data.message ||
            data.detail ||
            "Could not sync Google Classroom roster status."
        );
      }

      const statusByEmail = data.statusByEmail || {};
      const acceptedSet = new Set(
        (data.acceptedEmails || []).map((e) => String(e || "").trim().toLowerCase())
      );

      let acceptedCount = 0;
      let pendingCount = 0;
      const next = subjects.map((subj) => {
        if (subj.id !== selectedSubject.id) return subj;
        const updatedStudents = (subj.students || []).map((st) => {
          const emailKey = String(st.email || "").trim().toLowerCase();
          const syncedStatus =
            statusByEmail[emailKey] ||
            (acceptedSet.has(emailKey) ? "Accepted" : st.status);
          if (syncedStatus === "Accepted") acceptedCount += 1;
          else if (syncedStatus === "Pending") pendingCount += 1;
          return syncedStatus && syncedStatus !== st.status
            ? { ...st, status: syncedStatus }
            : st;
        });
        return { ...subj, students: updatedStudents };
      });
      updateSubjects(next);
      setNotice(
        `Classroom status synced: ${acceptedCount} Accepted, ${pendingCount} Pending (${data.totalJoined ?? 0} joined in Classroom).`
      );
    } catch (err) {
      setNotice("");
      setClassroomError(
        err.message || "Could not sync Google Classroom roster status."
      );
    } finally {
      setSyncingClassroomStatus(false);
    }
  }

  function handleRemoveStudent(studentId) {
    if (!selectedSubject) return;
    const confirmed = window.confirm(
      "Are you sure you want to remove this student?"
    );
    if (!confirmed) return;

    const next = subjects.map((subj) =>
      subj.id === selectedSubject.id
        ? {
            ...subj,
            students: (subj.students || []).filter((st) => st.id !== studentId),
          }
        : subj
    );
    updateSubjects(next);
  }

  return (
    <div className="app-layout">
      <Sidebar />

      <main className="main-content">
        <div className="topbar">
          <div className="topbar-title">Add Student</div>

          <div className="user-area">
            <strong>Teacher</strong>
            <div className="avatar">T</div>
          </div>
        </div>

        <div className="content dashboard-home">
          <section className="page-heading">
            <p className="dashboard-eyebrow">Student Enrollment</p>
            <h1>Manage Class Rosters</h1>
            <p>
              Select a subject, enroll students individually or via Excel import, send class
              invitations, and track enrollment status.
            </p>
          </section>

          {notice && (
            <div className="notice-box" style={{ marginTop: 0, marginBottom: "20px" }}>
              {notice}
            </div>
          )}

          {subjects.length === 0 ? (
            <section className="workflow-card">
              <div className="dashboard-empty">
                <h3>No subjects registered yet</h3>
                <p>
                  Create a subject first so you can enroll students and import class rosters.
                </p>
                <Link to="/add-subject" className="dashboard-primary-button">
                  Go to Add Subject
                </Link>
              </div>
            </section>
          ) : (
            <>
              {/* Row 1: Selected Subject + compact Add Single Student side-by-side */}
              <div className="student-top-row">
                <section className="workflow-card student-subject-card">
                  <div className="section-title-row">
                    <span className="section-number">01</span>
                    <h2>Selected Subject</h2>
                  </div>

                  <label className="student-subject-select-label">
                    Course
                    <select
                      value={selectedSubjectId}
                      onChange={(e) => handleSelectSubject(e.target.value)}
                    >
                      {subjects.map((subj) => {
                        const expired = isSubjectExpired(subj);
                        return (
                          <option key={subj.id} value={subj.id}>
                            {subj.name} ({subj.courseCode}) — {subj.degree} ·{" "}
                            {subj.academicYear}
                            {expired ? " [Expired]" : ""}
                          </option>
                        );
                      })}
                    </select>
                  </label>

                  {selectedSubject && (
                    <>
                      <div className="selected-subject-meta-strip">
                        <span>
                          <strong>Degree:</strong> {selectedSubject.degree || "—"}
                        </span>
                        <span>
                          <strong>Year:</strong> {selectedSubject.academicYear || "—"}
                        </span>
                        <span>
                          <strong>Expires:</strong> {selectedSubject.expiryDate || "—"}
                        </span>
                      </div>

                      <div className="student-subject-badges">
                        <span className={selectedExpired ? "pill pill-coral" : "pill pill-teal"}>
                          {selectedExpired ? "Expired" : "Active"}
                        </span>
                        <span className="stat-pill">
                          Total: <strong>{studentCounts.total}</strong>
                        </span>
                        <span className="pill pill-teal">
                          Enrolled: {studentCounts.enrolled}
                        </span>
                        {studentCounts.pending > 0 && (
                          <span className="pill pill-amber">
                            Pending: {studentCounts.pending}
                          </span>
                        )}
                        {selectedSubject.classroomCourseId && (
                          <span className="pill pill-classroom">
                            Classroom:{" "}
                            {selectedSubject.classroomCourseName ||
                              selectedSubject.classroomCourseId}
                          </span>
                        )}
                      </div>
                    </>
                  )}

                  {selectedExpired && selectedSubject && (
                    <div className="error-box" style={{ marginTop: "4px" }}>
                      This subject has expired (expiry date: {selectedSubject.expiryDate}). Adding
                      or importing new students is disabled.
                    </div>
                  )}
                </section>

                <section className="workflow-card student-entry-card">
                  <div className="section-title-row">
                    <span className="section-number">02</span>
                    <h2>Add Single Student</h2>
                  </div>

                  <form onSubmit={handleAddStudent} className="subject-panel-form">
                    <div className="form-grid">
                      <label>
                        Roll No (optional)
                        <input
                          type="text"
                          placeholder="e.g. CS2026-01"
                          value={studentRollNo}
                          onChange={(e) => setStudentRollNo(e.target.value)}
                          disabled={selectedExpired}
                        />
                      </label>

                      <label>
                        Student Name (optional)
                        <input
                          type="text"
                          placeholder="e.g. Priya Nair"
                          value={studentName}
                          onChange={(e) => setStudentName(e.target.value)}
                          disabled={selectedExpired}
                        />
                      </label>

                      <label className="full-span-field">
                        Student Email
                        <input
                          type="email"
                          placeholder="student@university.edu"
                          value={studentEmail}
                          onChange={(e) => setStudentEmail(e.target.value)}
                          disabled={selectedExpired}
                          required
                        />
                      </label>
                    </div>

                    {studentError && (
                      <div className="error-box" role="alert">
                        {studentError}
                      </div>
                    )}

                    <div className="workflow-actions student-add-actions">
                      <button
                        type="submit"
                        className="primary-button"
                        disabled={selectedExpired}
                      >
                        Add Student
                      </button>
                    </div>
                  </form>
                </section>
              </div>

              {/* Row 2: Excel Import | OR | Import from Google Classroom */}
              <div className="student-import-or-grid">
                <section className="workflow-card student-entry-card">
                  <div className="section-title-row">
                    <span className="section-number">03</span>
                    <h2>Import Students from Excel (.xlsx / .csv)</h2>
                  </div>

                  <p className="workflow-step" style={{ marginTop: 0, marginBottom: "16px" }}>
                    Upload a roster with Roll No, Student Name, and Email columns. Duplicate
                    entries are skipped automatically and enrollment notifications are sent to
                    students.
                  </p>

                  <div className="bulk-import-template-row">
                    <a
                      href={`${API_URL}/api/subjects/student-template`}
                      className="secondary-button"
                    >
                      Download Sample Excel Template
                    </a>
                  </div>

                  <form onSubmit={handleBulkImport} className="bulk-import-form">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".xlsx,.csv"
                      disabled={selectedExpired || importing}
                      onChange={(e) => {
                        setImportError("");
                        setImportFile(e.target.files?.[0] || null);
                      }}
                    />
                    <button
                      type="submit"
                      className="primary-button"
                      disabled={!selectedSubject || selectedExpired || importing || !importFile}
                    >
                      {importing ? "Importing..." : "Import & Send Notifications"}
                    </button>
                  </form>

                  {importError && (
                    <div className="error-box" role="alert">
                      {importError}
                    </div>
                  )}

                  {importSummary && (
                    <div className="import-result-stack">
                      <div className="notice-box" style={{ marginTop: "12px" }}>
                        Imported {importSummary.importedCount} student
                        {importSummary.importedCount === 1 ? "" : "s"} ·{" "}
                        {importSummary.skippedCount} duplicate
                        {importSummary.skippedCount === 1 ? "" : "s"} skipped
                        {importSummary.emailReport?.configured
                          ? ` · ${importSummary.emailReport.sent} email invitation${
                              importSummary.emailReport.sent === 1 ? "" : "s"
                            } sent`
                          : ""}
                        {importSummary.invalidRows.length > 0
                          ? ` · ${importSummary.invalidRows.length} invalid row(s) skipped`
                          : ""}
                      </div>

                      {importSummary.emailReport &&
                        !importSummary.emailReport.configured &&
                        importSummary.importedCount > 0 && (
                          <div className="amber-notice-box">
                            {importSummary.emailReport.message}
                          </div>
                        )}

                      {importSummary.emailReport?.failed?.length > 0 && (
                        <div className="amber-notice-box">
                          {importSummary.emailReport.failed.length} email(s) failed to send:{" "}
                          {importSummary.emailReport.failed
                            .map((f) => `${f.email} (${f.error})`)
                            .join("; ")}
                        </div>
                      )}
                    </div>
                  )}
                </section>

                <div className="or-divider-col" aria-hidden="true">
                  <span className="or-divider-badge">OR</span>
                </div>

                {/* Import from Google Classroom */}
                <section className="workflow-card student-entry-card classroom-card">
                  <div className="classroom-card-header" style={{ marginBottom: "10px" }}>
                    <ClassroomIcon size={22} />
                    <h2 style={{ margin: 0 }}>Import from Google Classroom</h2>
                  </div>

                  <p className="workflow-step" style={{ marginTop: 0, marginBottom: "14px" }}>
                    Fetch the live roster from any Google Classroom course you teach.
                    Duplicates are skipped automatically.
                  </p>

                  <div className="classroom-load-row">
                    <button
                      type="button"
                      className="btn-classroom"
                      onClick={handleLoadClassrooms}
                      disabled={loadingClassrooms || selectedExpired}
                    >
                      <ClassroomIcon size={16} />
                      {loadingClassrooms ? "Loading Classes..." : "Load Classes"}
                    </button>
                  </div>

                  <form onSubmit={handleClassroomImport} className="subject-panel-form">
                    <label>
                      Google Classroom Course
                      <select
                        value={selectedCourseId}
                        onChange={(e) => setSelectedCourseId(e.target.value)}
                        disabled={selectedExpired || classroomImporting}
                      >
                        <option value="">Select a Classroom course...</option>
                        {selectedSubject?.classroomCourseId &&
                          !classroomCourses.some(
                            (cr) => cr.id === selectedSubject.classroomCourseId
                          ) && (
                            <option value={selectedSubject.classroomCourseId}>
                              {selectedSubject.classroomCourseName ||
                                selectedSubject.classroomCourseId}{" "}
                              (Linked)
                            </option>
                          )}
                        {classroomCourses.map((cr) => (
                          <option key={cr.id} value={cr.id}>
                            {cr.name}
                            {cr.section ? ` (${cr.section})` : ""}
                          </option>
                        ))}
                      </select>
                    </label>

                    {classroomError && (
                      <div className="error-box" role="alert">
                        {classroomError}
                      </div>
                    )}

                    {classroomSummary && (
                      <div className="import-result-stack">
                        <div className="notice-box" style={{ marginTop: "12px" }}>
                          Imported {classroomSummary.importedCount} student
                          {classroomSummary.importedCount === 1 ? "" : "s"} from Google
                          Classroom · {classroomSummary.skippedCount} duplicate
                          {classroomSummary.skippedCount === 1 ? "" : "s"} skipped
                          {classroomSummary.emailReport?.configured
                            ? ` · ${classroomSummary.emailReport.sent} email${
                                classroomSummary.emailReport.sent === 1 ? "" : "s"
                              } sent`
                            : ""}
                        </div>

                        {classroomSummary.missingEmailCount > 0 && (
                          <div className="amber-notice-box">
                            {classroomSummary.missingEmailCount} Classroom profile(s) did not
                            expose a valid email address and were skipped.
                          </div>
                        )}

                        {classroomSummary.emailReport &&
                          !classroomSummary.emailReport.configured &&
                          classroomSummary.importedCount > 0 && (
                            <div className="amber-notice-box">
                              {classroomSummary.emailReport.message}
                            </div>
                          )}
                      </div>
                    )}

                    <div className="workflow-actions subject-panel-actions">
                      <span />
                      <button
                        type="submit"
                        className="btn-classroom"
                        disabled={
                          !selectedSubject ||
                          selectedExpired ||
                          classroomImporting ||
                          !selectedCourseId
                        }
                      >
                        <ClassroomIcon size={16} />
                        {classroomImporting
                          ? "Fetching Students..."
                          : "Fetch Students from Classroom"}
                      </button>
                    </div>
                  </form>
                </section>
              </div>

              {/* Bottom full-width section: Enrolled Students Roster */}
              <section className="workflow-card" style={{ marginTop: "22px" }}>
                <div className="section-heading">
                  <div className="section-title-row" style={{ marginBottom: 0 }}>
                    <span className="section-number">04</span>
                    <h2>Enrolled Students Roster ({sortedStudents.length})</h2>
                  </div>
                  <div className="roster-header-actions">
                    {selectedSubject?.classroomCourseId && (
                      <button
                        type="button"
                        className="btn-classroom table-action-btn"
                        onClick={handleSyncClassroomStatus}
                        disabled={syncingClassroomStatus}
                      >
                        <ClassroomIcon size={15} />
                        {syncingClassroomStatus
                          ? "Syncing Status..."
                          : "Sync Classroom Status"}
                      </button>
                    )}
                    {selectedSubject && (
                      <span className="stat-pill">
                        Showing {visibleStudents.length} of {sortedStudents.length}
                      </span>
                    )}
                  </div>
                </div>

                <div className="roster-table-wrap">
                  {sortedStudents.length === 0 ? (
                    <p className="workflow-step" style={{ margin: "18px 16px" }}>
                      No students enrolled in {selectedSubject?.name || "this subject"} yet.
                    </p>
                  ) : (
                    <table className="roster-table">
                      <thead>
                        <tr>
                          <th>Roll No</th>
                          <th>Name</th>
                          <th>Email</th>
                          <th>Status</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleStudents.map((student) => {
                          const isPending = student.status === "Pending";
                          const statusLabel =
                            student.status === "Accepted"
                              ? "Accepted"
                              : isPending
                                ? "Pending"
                                : "Enrolled";
                          return (
                            <tr key={student.id}>
                              <td>{student.rollNo || "—"}</td>
                              <td>
                                <strong>{student.name || "—"}</strong>
                              </td>
                              <td>{student.email}</td>
                              <td>
                                <span
                                  className={
                                    isPending ? "pill pill-amber" : "pill pill-teal"
                                  }
                                >
                                  {statusLabel}
                                </span>
                              </td>
                              <td>
                                <div className="student-row-actions">
                                  <button
                                    type="button"
                                    className="btn-danger-solid table-action-btn"
                                    onClick={() => handleRemoveStudent(student.id)}
                                  >
                                    Remove
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>

                {hasMoreStudents && (
                  <div className="load-more-row">
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() =>
                        setVisibleStudentsCount(
                          (count) => count + STUDENTS_PER_PAGE
                        )
                      }
                    >
                      Load more ({sortedStudents.length - visibleStudents.length} remaining)
                    </button>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </main>
    </div>
  );
}

export default AddStudent;
