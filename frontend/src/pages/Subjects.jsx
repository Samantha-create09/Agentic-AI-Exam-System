import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import {
  createClientId,
  isSubjectExpired,
  loadSubjects,
  saveSubjects,
} from "../utils/subjectsStorage";

const API_URL = "http://localhost:5000";
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const INITIAL_SUBJECT_FORM = {
  name: "",
  courseCode: "",
  degree: "",
  academicYear: "2026–2027",
  expiryDate: "",
};

function Subjects() {
  const location = useLocation();
  const fileInputRef = useRef(null);

  const [subjects, setSubjects] = useState(() => loadSubjects());
  const [selectedSubjectId, setSelectedSubjectId] = useState(
    () => loadSubjects()[0]?.id || ""
  );
  const [subjectForm, setSubjectForm] = useState(INITIAL_SUBJECT_FORM);

  const [studentEmail, setStudentEmail] = useState("");
  const [studentName, setStudentName] = useState("");
  const [studentRollNo, setStudentRollNo] = useState("");

  const [importFile, setImportFile] = useState(null);
  const [importing, setImporting] = useState(false);
  const [importSummary, setImportSummary] = useState(null);

  const [subjectError, setSubjectError] = useState("");
  const [studentError, setStudentError] = useState("");
  const [importError, setImportError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(location.search);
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
  }, [location.search]);

  const selectedSubject = useMemo(
    () => subjects.find((s) => s.id === selectedSubjectId) || null,
    [subjects, selectedSubjectId]
  );

  const selectedExpired = selectedSubject
    ? isSubjectExpired(selectedSubject)
    : false;

  const studentCounts = useMemo(() => {
    const list = selectedSubject?.students || [];
    const accepted = list.filter((s) => s.status === "Accepted").length;
    const pending = list.length - accepted;
    return { total: list.length, accepted, pending };
  }, [selectedSubject]);

  function updateSubjects(next) {
    setSubjects(next);
    saveSubjects(next);
  }

  function handleAddSubject(event) {
    event.preventDefault();
    setSubjectError("");
    setNotice("");

    const name = subjectForm.name.trim();
    const courseCode = subjectForm.courseCode.trim();
    const degree = subjectForm.degree.trim();
    const academicYear = subjectForm.academicYear.trim();
    const expiryDate = subjectForm.expiryDate;

    if (!name || !courseCode || !degree || !academicYear || !expiryDate) {
      setSubjectError("Fill in all subject fields including the expiry date.");
      return;
    }

    if (
      subjects.some(
        (s) =>
          s.name.trim().toLowerCase() === name.toLowerCase() &&
          s.courseCode.trim().toLowerCase() === courseCode.toLowerCase()
      )
    ) {
      setSubjectError("A subject with this name and course code already exists.");
      return;
    }

    const created = {
      id: createClientId(),
      name,
      courseCode,
      degree,
      academicYear,
      expiryDate,
      students: [],
      createdAt: new Date().toISOString(),
    };

    const next = [created, ...subjects];
    updateSubjects(next);
    setSelectedSubjectId(created.id);
    setSubjectForm(INITIAL_SUBJECT_FORM);
    setNotice(`Subject "${name}" added.`);
  }

  function handleAddStudent(event) {
    event.preventDefault();
    setStudentError("");
    setNotice("");

    if (!selectedSubject) {
      setStudentError("Select a subject first.");
      return;
    }

    if (isSubjectExpired(selectedSubject)) {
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
    setNotice(`Invitation recorded for ${email} (Pending).`);
  }

  async function handleBulkImport(event) {
    event.preventDefault();
    setImportError("");
    setImportSummary(null);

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

      const imported = (data.addedStudents || []).map((st) => ({
        id: createClientId(),
        rollNo: st.rollNo || "",
        name: st.name || st.email.split("@")[0],
        email: st.email,
        status: st.status || "Pending",
        invitedAt: st.invitedAt || new Date().toISOString(),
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

  function handleMarkAccepted(studentId) {
    if (!selectedSubject) return;
    const next = subjects.map((subj) =>
      subj.id === selectedSubject.id
        ? {
            ...subj,
            students: (subj.students || []).map((st) =>
              st.id === studentId ? { ...st, status: "Accepted" } : st
            ),
          }
        : subj
    );
    updateSubjects(next);
  }

  function handleRemoveStudent(studentId) {
    if (!selectedSubject) return;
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
          <div className="topbar-title">Subjects &amp; Students</div>

          <div className="user-area">
            <strong>Teacher</strong>
            <div className="avatar">T</div>
          </div>
        </div>

        <div className="content dashboard-home">
          <section className="page-heading">
            <p className="dashboard-eyebrow">Class Management</p>
            <h1>Subjects &amp; Student Enrollment</h1>
            <p>
              Register courses with expiry dates, bulk-import student rosters from Excel,
              and send class invitations before assigning exams.
            </p>
          </section>

          <section className="workflow-card" style={{ marginBottom: "24px" }}>
            <div className="section-title-row">
              <span className="section-number">01</span>
              <h2>Add a new subject</h2>
            </div>

            <form onSubmit={handleAddSubject}>
              <div className="form-grid">
                <label>
                  Subject Name
                  <input
                    placeholder="e.g. Distributed Computing"
                    value={subjectForm.name}
                    onChange={(e) =>
                      setSubjectForm((c) => ({ ...c, name: e.target.value }))
                    }
                    required
                  />
                </label>

                <label>
                  Course Code
                  <input
                    placeholder="e.g. CS-501"
                    value={subjectForm.courseCode}
                    onChange={(e) =>
                      setSubjectForm((c) => ({ ...c, courseCode: e.target.value }))
                    }
                    required
                  />
                </label>

                <label>
                  Degree
                  <input
                    placeholder="e.g. M.Sc. Computer Science"
                    value={subjectForm.degree}
                    onChange={(e) =>
                      setSubjectForm((c) => ({ ...c, degree: e.target.value }))
                    }
                    required
                  />
                </label>

                <label>
                  Academic Year
                  <input
                    placeholder="e.g. 2026–2027"
                    value={subjectForm.academicYear}
                    onChange={(e) =>
                      setSubjectForm((c) => ({ ...c, academicYear: e.target.value }))
                    }
                    required
                  />
                </label>

                <label>
                  Course Expiry Date
                  <input
                    type="date"
                    value={subjectForm.expiryDate}
                    onChange={(e) =>
                      setSubjectForm((c) => ({ ...c, expiryDate: e.target.value }))
                    }
                    required
                  />
                </label>
              </div>

              {subjectError && (
                <div className="error-box" role="alert">
                  {subjectError}
                </div>
              )}

              <div className="workflow-actions">
                <span />
                <button type="submit" className="primary-button">
                  Add Subject
                </button>
              </div>
            </form>
          </section>

          {notice && (
            <div className="notice-box" style={{ marginBottom: "20px" }}>
              {notice}
            </div>
          )}

          <div className="subjects-workspace-grid">
            <section className="workflow-card">
              <div className="section-title-row">
                <span className="section-number">02</span>
                <h2>Your subjects ({subjects.length})</h2>
              </div>

              {subjects.length === 0 ? (
                <div className="dashboard-empty">
                  <h3>No subjects added yet</h3>
                  <p>
                    Create a subject above to start enrolling students and creating
                    class exams.
                  </p>
                </div>
              ) : (
                <div className="subject-list">
                  {subjects.map((subject) => {
                    const expired = isSubjectExpired(subject);
                    const isSelected = subject.id === selectedSubject?.id;
                    return (
                      <button
                        type="button"
                        key={subject.id}
                        className={`subject-item-card${isSelected ? " selected" : ""}`}
                        onClick={() => {
                          setSelectedSubjectId(subject.id);
                          setStudentError("");
                          setImportError("");
                          setImportSummary(null);
                        }}
                      >
                        <div className="subject-item-top">
                          <strong>{subject.name}</strong>
                          <span className={expired ? "pill pill-coral" : "pill pill-teal"}>
                            {expired ? "Expired" : "Active"}
                          </span>
                        </div>
                        <div className="subject-item-meta">
                          <span>{subject.courseCode}</span>
                          <span>{subject.degree}</span>
                          <span>{subject.academicYear}</span>
                        </div>
                        <div className="subject-item-footer">
                          <span>Expires: {subject.expiryDate}</span>
                          <span>{(subject.students || []).length} students</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="workflow-card">
              <div className="section-title-row">
                <span className="section-number">03</span>
                <h2>Student enrollment</h2>
              </div>

              {!selectedSubject ? (
                <p className="workflow-step">
                  Select a subject from the list to view and manage enrolled students.
                </p>
              ) : (
                <>
                  <div className="enrollment-header">
                    <div>
                      <h3>{selectedSubject.name}</h3>
                      <p>
                        {selectedSubject.courseCode} · {selectedSubject.degree} ·{" "}
                        {selectedSubject.academicYear}
                      </p>
                    </div>
                    <span className={selectedExpired ? "pill pill-coral" : "pill pill-teal"}>
                      {selectedExpired ? "Expired" : "Active"}
                    </span>
                  </div>

                  <div className="enrollment-stats">
                    <span className="stat-pill">
                      Total Students: <strong>{studentCounts.total}</strong>
                    </span>
                    <span className="pill pill-teal">
                      Accepted: {studentCounts.accepted}
                    </span>
                    <span className="pill pill-amber">
                      Pending: {studentCounts.pending}
                    </span>
                  </div>

                  {selectedExpired && (
                    <div className="error-box" style={{ marginBottom: "16px" }}>
                      This subject has expired (expiry date: {selectedSubject.expiryDate}).
                      Adding or importing new students is disabled.
                    </div>
                  )}

                  {/* Bulk Excel / CSV Import Card */}
                  <div className="bulk-import-card">
                    <div className="bulk-import-header">
                      <div>
                        <h3>Import Students from Excel (.xlsx / .csv)</h3>
                        <p>
                          Upload a roster with Roll No, Student Name, and Email columns.
                          Duplicates are skipped automatically.
                        </p>
                      </div>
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
                        {importing ? "Importing..." : "Import & Send Invitations"}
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
                  </div>

                  {/* Single-student quick add */}
                  <form onSubmit={handleAddStudent} className="enrollment-form">
                    <div className="single-student-grid">
                      <input
                        type="text"
                        placeholder="Roll No (optional)"
                        value={studentRollNo}
                        onChange={(e) => setStudentRollNo(e.target.value)}
                        disabled={selectedExpired}
                      />
                      <input
                        type="text"
                        placeholder="Student Name (optional)"
                        value={studentName}
                        onChange={(e) => setStudentName(e.target.value)}
                        disabled={selectedExpired}
                      />
                      <input
                        type="email"
                        placeholder="student@university.edu"
                        value={studentEmail}
                        onChange={(e) => setStudentEmail(e.target.value)}
                        disabled={selectedExpired}
                      />
                      <button
                        type="submit"
                        className="secondary-button"
                        disabled={selectedExpired}
                      >
                        Add Student
                      </button>
                    </div>
                  </form>

                  {studentError && (
                    <div className="error-box" role="alert">
                      {studentError}
                    </div>
                  )}

                  {/* Roster table */}
                  <div className="roster-table-wrap">
                    {(selectedSubject.students || []).length === 0 ? (
                      <p className="workflow-step" style={{ marginTop: "16px" }}>
                        No students enrolled in this subject yet.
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
                          {(selectedSubject.students || []).map((student) => (
                            <tr key={student.id}>
                              <td>{student.rollNo || "—"}</td>
                              <td>
                                <strong>{student.name || "—"}</strong>
                              </td>
                              <td>{student.email}</td>
                              <td>
                                <span
                                  className={
                                    student.status === "Accepted"
                                      ? "pill pill-teal"
                                      : "pill pill-amber"
                                  }
                                >
                                  {student.status === "Accepted"
                                    ? "Accepted"
                                    : "Pending"}
                                </span>
                              </td>
                              <td>
                                <div className="student-row-actions">
                                  {student.status !== "Accepted" && (
                                    <button
                                      type="button"
                                      className="secondary-button table-action-btn"
                                      onClick={() => handleMarkAccepted(student.id)}
                                    >
                                      Mark Accepted
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="secondary-button table-action-btn"
                                    onClick={() => handleRemoveStudent(student.id)}
                                  >
                                    Remove
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </>
              )}
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}

export default Subjects;
