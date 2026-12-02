import { Link } from "react-router-dom";
import { useCallback, useEffect, useMemo, useState } from "react";
import Sidebar from "../components/Sidebar";
import {
  loadPublishedExams,
  loadSubjects,
} from "../utils/subjectsStorage";

const API_URL = "http://localhost:5000";

function matchesSubject(exam, subject) {
  if (!subject) return false;
  if (exam.subjectId && exam.subjectId === subject.id) return true;
  if (
    exam.subjectName &&
    exam.subjectName.trim().toLowerCase() === subject.name.trim().toLowerCase()
  ) {
    return true;
  }
  if (
    exam.courseCode &&
    subject.courseCode &&
    exam.courseCode.trim().toLowerCase() ===
      subject.courseCode.trim().toLowerCase()
  ) {
    return true;
  }
  return false;
}

function Results() {
  const subjects = useMemo(() => loadSubjects(), []);
  const publishedExams = useMemo(() => loadPublishedExams(), []);

  const [selectedSubjectId, setSelectedSubjectId] = useState(
    () => subjects[0]?.id || ""
  );
  const [gradebook, setGradebook] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState("");

  const selectedSubject = useMemo(
    () => subjects.find((s) => s.id === selectedSubjectId) || null,
    [subjects, selectedSubjectId]
  );

  const subjectExams = useMemo(() => {
    if (!selectedSubject) return [];
    const matched = publishedExams.filter((exam) =>
      matchesSubject(exam, selectedSubject)
    );
    return matched.sort((a, b) =>
      String(a.publishedAt || "").localeCompare(String(b.publishedAt || ""))
    );
  }, [publishedExams, selectedSubject]);

  const syncGradebook = useCallback(async () => {
    if (!selectedSubject) return;
    setError("");
    setSyncing(true);
    try {
      const response = await fetch(`${API_URL}/api/results/sync-gradebook`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subject: {
            id: selectedSubject.id,
            name: selectedSubject.name,
            courseCode: selectedSubject.courseCode,
          },
          students: (selectedSubject.students || []).map((st) => ({
            rollNo: st.rollNo || "",
            name: st.name || "",
            email: st.email || "",
          })),
          exams: subjectExams.map((ex) => ({
            formId: ex.formId || "",
            title: ex.title || ex.formTitle || "Exam",
            formUrl: ex.formUrl || "",
            editUrl: ex.editUrl || "",
            totalMarks: ex.totalMarks || ex.questionCount || 1,
            questionCount: ex.questionCount || 1,
            publishedAt: ex.publishedAt || "",
          })),
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(
          data.message || data.detail || "Could not sync gradebook from Google Forms."
        );
      }
      setGradebook(data);
    } catch (err) {
      setError(err.message || "Gradebook sync failed.");
    } finally {
      setSyncing(false);
    }
  }, [selectedSubject, subjectExams]);

  useEffect(() => {
    if (selectedSubject && subjectExams.length > 0) {
      syncGradebook();
    } else {
      setGradebook(null);
      setError("");
    }
  }, [selectedSubject, subjectExams.length, syncGradebook]);

  const totalStudentsDisplay =
    gradebook?.summary?.totalStudents ??
    (selectedSubject?.students?.length || 0);
  const testsConductedDisplay =
    gradebook?.summary?.testsConducted ?? subjectExams.length;
  const classAverageDisplay =
    gradebook?.summary?.overallClassAveragePct != null
      ? `${gradebook.summary.overallClassAveragePct}%`
      : "—";
  const lastSyncedDisplay = gradebook?.syncedAt
    ? new Date(gradebook.syncedAt).toLocaleTimeString()
    : "Not synced";

  return (
    <div className="app-layout">
      <Sidebar />

      <main className="main-content">
        <div className="topbar">
          <div className="topbar-title">Results &amp; Master Gradebook</div>

          <div className="user-area">
            <strong>Teacher</strong>
            <div className="avatar">T</div>
          </div>
        </div>

        <div className="content dashboard-home">
          <section className="page-heading">
            <p className="dashboard-eyebrow">Assessment Analytics</p>
            <h1>Master Gradebook</h1>
            <p>
              Select a subject to sync live Google Forms quiz scores, review student
              performance across tests, and download the auto-updated Excel workbook.
            </p>
          </section>

          <section className="workflow-card" style={{ marginBottom: "24px" }}>
            <div className="gradebook-controls">
              <label style={{ flex: "1 1 280px" }}>
                Select Subject
                <select
                  value={selectedSubjectId}
                  onChange={(e) => setSelectedSubjectId(e.target.value)}
                  disabled={subjects.length === 0}
                >
                  {subjects.length === 0 ? (
                    <option value="">No subjects registered</option>
                  ) : (
                    subjects.map((subj) => (
                      <option key={subj.id} value={subj.id}>
                        {subj.name} ({subj.courseCode})
                      </option>
                    ))
                  )}
                </select>
              </label>

              <div className="gradebook-control-buttons">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={syncGradebook}
                  disabled={!selectedSubject || syncing}
                >
                  {syncing
                    ? "Syncing Marks..."
                    : "Sync Marks from Google Forms"}
                </button>

                {gradebook?.subjectKey && (
                  <a
                    href={`${API_URL}/api/results/download-gradebook/${encodeURIComponent(
                      gradebook.subjectKey
                    )}`}
                    className="primary-button"
                  >
                    Download Master Excel (.xlsx)
                  </a>
                )}
              </div>
            </div>

            {subjects.length === 0 && (
              <div className="notice-box">
                No subjects exist yet.{" "}
                <Link to="/subjects" style={{ textDecoration: "underline", fontWeight: 600 }}>
                  Add a subject and enroll students
                </Link>{" "}
                to start tracking grades.
              </div>
            )}
          </section>

          <section className="dashboard-stats gradebook-stats">
            <article className="dashboard-stat">
              <span className="dashboard-stat-icon" aria-hidden="true">
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                </svg>
              </span>
              <div>
                <p>Total Students</p>
                <h2>{totalStudentsDisplay}</h2>
              </div>
            </article>

            <article className="dashboard-stat">
              <span className="dashboard-stat-icon" aria-hidden="true">
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <polyline points="14 2 14 8 20 8" />
                </svg>
              </span>
              <div>
                <p>Tests Conducted</p>
                <h2>{testsConductedDisplay}</h2>
              </div>
            </article>

            <article className="dashboard-stat">
              <span className="dashboard-stat-icon" aria-hidden="true">
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polyline points="22 7 13.5 15.5 8.5 10.5 2 17" />
                  <polyline points="16 7 22 7 22 13" />
                </svg>
              </span>
              <div>
                <p>Overall Class Average</p>
                <h2>{classAverageDisplay}</h2>
                <small>Last synced: {lastSyncedDisplay}</small>
              </div>
            </article>
          </section>

          {error && (
            <div className="error-box" role="alert" style={{ marginBottom: "20px" }}>
              {error}
            </div>
          )}

          {gradebook?.examErrors?.length > 0 && (
            <div className="amber-notice-box" style={{ marginBottom: "20px" }}>
              <strong>Sync warnings:</strong>{" "}
              {gradebook.examErrors
                .map((errItem) => `${errItem.examTitle}: ${errItem.error}`)
                .join(" | ")}
            </div>
          )}

          {selectedSubject && subjectExams.length === 0 ? (
            <div className="dashboard-empty">
              <h3>No published exams linked to {selectedSubject.name}</h3>
              <p>
                Create and publish an exam with {selectedSubject.name} selected in
                Step 1 to populate this subject&apos;s Master Gradebook automatically.
              </p>
              <Link to="/generate-questions" className="dashboard-primary-button">
                Create an exam
              </Link>
            </div>
          ) : gradebook ? (
            <section className="workflow-card">
              <div className="section-heading" style={{ marginBottom: "16px" }}>
                <div>
                  <h2>
                    {selectedSubject?.name} ({selectedSubject?.courseCode}) — Gradebook Matrix
                  </h2>
                  <p className="workflow-step">
                    Scores sync from Google Forms respondent emails. Missing submissions display as —.
                  </p>
                </div>
              </div>

              {gradebook.rows.length === 0 ? (
                <p className="workflow-step">
                  No enrolled students or submissions found yet for this subject.
                </p>
              ) : (
                <div className="gradebook-table-wrap">
                  <table className="gradebook-table">
                    <thead>
                      <tr>
                        <th>Roll No</th>
                        <th>Student Name</th>
                        <th>Email</th>
                        {gradebook.exams.map((ex) => (
                          <th key={ex.formId || ex.testLabel}>
                            <div>{ex.testLabel}</div>
                            <small>
                              {ex.title} ({ex.totalMarks}m)
                            </small>
                          </th>
                        ))}
                        <th>Total</th>
                        <th>Avg %</th>
                      </tr>
                    </thead>
                    <tbody>
                      {gradebook.rows.map((row) => (
                        <tr key={row.email}>
                          <td>
                            {row.unlisted ? (
                              <span className="pill pill-amber">Unlisted</span>
                            ) : (
                              row.rollNo || "—"
                            )}
                          </td>
                          <td>
                            <strong>{row.name}</strong>
                          </td>
                          <td>{row.email}</td>
                          {row.scores.map((score, idx) => (
                            <td key={idx} className="numeric-cell">
                              {score === null ? "—" : score}
                            </td>
                          ))}
                          <td className="numeric-cell">
                            <strong>{row.total === null ? "—" : row.total}</strong>
                          </td>
                          <td className="numeric-cell">
                            <strong>
                              {row.percentage === null ? "—" : `${row.percentage}%`}
                            </strong>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ) : null}

          {publishedExams.length > 0 && (
            <section className="dashboard-section">
              <div className="dashboard-section-heading">
                <div>
                  <h2>Direct Google Forms Response Links</h2>
                  <p>Open any published exam&apos;s Google Form responses tab directly.</p>
                </div>
              </div>

              <div className="published-exam-list">
                {publishedExams.map((exam, index) => (
                  <article
                    className="published-exam-card"
                    key={exam.formUrl || exam.editUrl || index}
                  >
                    <div className="published-exam-heading">
                      <div className="published-exam-title">
                        <h3>
                          {exam.title ||
                            exam.formTitle ||
                            `Published exam ${index + 1}`}
                        </h3>
                        <p>
                          {exam.subjectName
                            ? `Subject: ${exam.subjectName}${
                                exam.courseCode ? ` (${exam.courseCode})` : ""
                              }`
                            : "Unlinked subject"}
                        </p>
                      </div>
                      <div className="published-banner-links">
                        {exam.formUrl && (
                          <a
                            href={exam.formUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="secondary-button"
                          >
                            Student Form
                          </a>
                        )}
                        {exam.editUrl && (
                          <a
                            href={exam.editUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="secondary-button"
                          >
                            Form Responses
                          </a>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}

export default Results;
