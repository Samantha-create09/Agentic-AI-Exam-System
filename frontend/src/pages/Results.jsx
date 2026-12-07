import { Link } from "react-router-dom";
import { useCallback, useEffect, useMemo, useState } from "react";
import Sidebar from "../components/Sidebar";
import {
  loadPublishedExams,
  loadSubjects,
  saveGradeSheetSnapshot,
} from "../utils/subjectsStorage";

const API_URL = "http://localhost:5000";
const ROWS_PER_PAGE = 15;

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
  const [gradeSheet, setGradeSheet] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [visibleRowsCount, setVisibleRowsCount] = useState(ROWS_PER_PAGE);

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

  const syncGradeSheet = useCallback(async () => {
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
          data.message ||
            data.detail ||
            "Could not sync Master Grade Sheet from Google Forms."
        );
      }
      setGradeSheet(data);
      saveGradeSheetSnapshot(selectedSubject.id, data);
    } catch (err) {
      setError(err.message || "Master Grade Sheet sync failed.");
    } finally {
      setSyncing(false);
    }
  }, [selectedSubject, subjectExams]);

  useEffect(() => {
    setVisibleRowsCount(ROWS_PER_PAGE);
    setSearchQuery("");
    if (selectedSubject && subjectExams.length > 0) {
      syncGradeSheet();
    } else {
      setGradeSheet(null);
      setError("");
    }
  }, [selectedSubject, subjectExams.length, syncGradeSheet]);

  const enrolledStudentsDisplay =
    gradeSheet?.summary?.enrolledStudents ??
    (selectedSubject?.students?.length || 0);
  const testsConductedDisplay =
    gradeSheet?.summary?.testsConducted ?? subjectExams.length;
  const classAverageDisplay =
    gradeSheet?.summary?.overallClassAveragePct != null
      ? `${gradeSheet.summary.overallClassAveragePct}%`
      : "—";

  const highestScoreInfo = useMemo(() => {
    const maxPossible = gradeSheet?.summary?.maxPossibleTotal;
    const highestTotal = gradeSheet?.summary?.highestTotal;
    const highestPct = gradeSheet?.summary?.highestPct;
    if (highestTotal != null && maxPossible) {
      return {
        value: `${highestTotal} / ${maxPossible}`,
        sub: highestPct != null ? `${highestPct}% top score` : "",
      };
    }
    const rows = gradeSheet?.rows || [];
    const scored = rows.filter((r) => r.total !== null);
    if (scored.length === 0) return { value: "—", sub: "No submissions yet" };
    const top = scored.reduce(
      (best, cur) => (cur.total > best.total ? cur : best),
      scored[0]
    );
    return {
      value: maxPossible ? `${top.total} / ${maxPossible}` : String(top.total),
      sub: top.percentage != null ? `${top.percentage}% (${top.name})` : top.name,
    };
  }, [gradeSheet]);

  const pendingSubmissionsDisplay = useMemo(() => {
    if (gradeSheet?.summary?.pendingSubmissions != null) {
      return gradeSheet.summary.pendingSubmissions;
    }
    const rows = gradeSheet?.rows || [];
    if (!rows.length) {
      return subjectExams.length * (selectedSubject?.students?.length || 0);
    }
    return rows.reduce(
      (acc, r) => acc + (r.scores || []).filter((s) => s === null).length,
      0
    );
  }, [gradeSheet, subjectExams.length, selectedSubject]);

  const lastSyncedDisplay = gradeSheet?.syncedAt
    ? new Date(gradeSheet.syncedAt).toLocaleTimeString()
    : "Not synced";

  const testSummaryCards = useMemo(() => {
    if (gradeSheet?.exams?.length) {
      return gradeSheet.exams;
    }
    return subjectExams.map((ex, idx) => ({
      testLabel: `Test ${idx + 1}`,
      title: ex.title || ex.formTitle || `Test ${idx + 1}`,
      formId: ex.formId || "",
      formUrl: ex.formUrl || "",
      editUrl: ex.editUrl || "",
      totalMarks: ex.totalMarks || ex.questionCount || 1,
      submissionsCount: null,
      average: null,
    }));
  }, [gradeSheet, subjectExams]);

  const filteredRows = useMemo(() => {
    const rows = gradeSheet?.rows || [];
    const term = searchQuery.trim().toLowerCase();
    if (!term) return rows;
    return rows.filter(
      (row) =>
        (row.name || "").toLowerCase().includes(term) ||
        (row.rollNo || "").toLowerCase().includes(term) ||
        (row.email || "").toLowerCase().includes(term)
    );
  }, [gradeSheet, searchQuery]);

  const visibleRows = useMemo(
    () => filteredRows.slice(0, visibleRowsCount),
    [filteredRows, visibleRowsCount]
  );

  const hasMoreRows = visibleRowsCount < filteredRows.length;

  return (
    <div className="app-layout">
      <Sidebar />

      <main className="main-content">
        <div className="topbar">
          <div className="topbar-title">Results &amp; Master Grade Sheet</div>

          <div className="user-area">
            <strong>Teacher</strong>
            <div className="avatar">T</div>
          </div>
        </div>

        <div className="content dashboard-home">
          <section className="page-heading">
            <p className="dashboard-eyebrow">Assessment Analytics</p>
            <h1>Master Grade Sheet</h1>
            <p>
              Select a subject to sync live Google Forms quiz scores, inspect per-test
              performance, filter student rows, and download the auto-updated Excel sheet.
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
                  onClick={syncGradeSheet}
                  disabled={!selectedSubject || syncing}
                >
                  {syncing
                    ? "Syncing Marks..."
                    : "Sync Marks from Google Forms"}
                </button>

                {gradeSheet?.subjectKey && (
                  <a
                    href={`${API_URL}/api/results/download-gradebook/${encodeURIComponent(
                      gradeSheet.subjectKey
                    )}`}
                    className="primary-button"
                  >
                    Download Master Grade Sheet (.xlsx)
                  </a>
                )}
              </div>
            </div>

            {subjects.length === 0 && (
              <div className="notice-box">
                No subjects exist yet.{" "}
                <Link
                  to="/add-subject"
                  style={{ textDecoration: "underline", fontWeight: 600 }}
                >
                  Add a subject and enroll students
                </Link>{" "}
                to start tracking grades.
              </div>
            )}
          </section>

          {/* 5 KPI Summary Cards */}
          <section className="gradesheet-kpi-grid">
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
                <p>Enrolled Students</p>
                <h2>{enrolledStudentsDisplay}</h2>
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
                <p>Overall Class Average %</p>
                <h2>{classAverageDisplay}</h2>
                <small>Last synced: {lastSyncedDisplay}</small>
              </div>
            </article>

            <article className="dashboard-stat">
              <span className="dashboard-stat-icon kpi-gold-icon" aria-hidden="true">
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
                  <circle cx="12" cy="8" r="6" />
                  <path d="M15.477 12.89L17 22l-5-3-5 3 1.523-9.11" />
                </svg>
              </span>
              <div>
                <p>Highest Score</p>
                <h2>{highestScoreInfo.value}</h2>
                {highestScoreInfo.sub && <small>{highestScoreInfo.sub}</small>}
              </div>
            </article>

            <article className="dashboard-stat">
              <span className="dashboard-stat-icon kpi-amber-icon" aria-hidden="true">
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
                  <circle cx="12" cy="12" r="10" />
                  <polyline points="12 6 12 12 16 14" />
                </svg>
              </span>
              <div>
                <p>Pending / Absent</p>
                <h2>{pendingSubmissionsDisplay}</h2>
                <small>Missing test submissions</small>
              </div>
            </article>
          </section>

          {error && (
            <div className="error-box" role="alert" style={{ marginBottom: "20px" }}>
              {error}
            </div>
          )}

          {gradeSheet?.examErrors?.length > 0 && (
            <div className="amber-notice-box" style={{ marginBottom: "20px" }}>
              <strong>Sync warnings:</strong>{" "}
              {gradeSheet.examErrors
                .map((errItem) => `${errItem.examTitle}: ${errItem.error}`)
                .join(" | ")}
            </div>
          )}

          {/* Per-Test Summary Strip */}
          {testSummaryCards.length > 0 && (
            <section className="dashboard-section" style={{ marginTop: 0, marginBottom: "24px" }}>
              <div className="dashboard-section-heading">
                <div>
                  <h2>Per-Test Summary</h2>
                  <p>Quick breakdown of submissions and averages per published test.</p>
                </div>
              </div>

              <div className="test-summary-strip">
                {testSummaryCards.map((ex, idx) => (
                  <article
                    className="test-summary-card"
                    key={ex.formId || ex.testLabel || idx}
                  >
                    <div className="test-summary-top">
                      <span className="section-number">{ex.testLabel}</span>
                      <span className="stat-pill">{ex.totalMarks} marks</span>
                    </div>
                    <h3>{ex.title}</h3>
                    <div className="test-summary-metrics">
                      <div>
                        <span>Submissions</span>
                        <strong>
                          {ex.submissionsCount != null
                            ? `${ex.submissionsCount} / ${
                                gradeSheet?.summary?.totalStudents ??
                                enrolledStudentsDisplay
                              }`
                            : "—"}
                        </strong>
                      </div>
                      <div>
                        <span>Average</span>
                        <strong>
                          {ex.average != null ? `${ex.average} / ${ex.totalMarks}` : "—"}
                        </strong>
                      </div>
                    </div>
                    {(ex.editUrl || ex.formUrl) && (
                      <div className="test-summary-links">
                        {ex.editUrl && (
                          <a
                            href={ex.editUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="dashboard-text-link"
                          >
                            Google Form Responses →
                          </a>
                        )}
                        {!ex.editUrl && ex.formUrl && (
                          <a
                            href={ex.formUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="dashboard-text-link"
                          >
                            Open Form →
                          </a>
                        )}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </section>
          )}

          {selectedSubject && subjectExams.length === 0 ? (
            <div className="dashboard-empty">
              <h3>No published exams linked to {selectedSubject.name}</h3>
              <p>
                Create and publish an exam with {selectedSubject.name} selected in
                Step 1 to populate this subject&apos;s Master Grade Sheet automatically.
              </p>
              <Link to="/generate-questions" className="dashboard-primary-button">
                Create an exam
              </Link>
            </div>
          ) : gradeSheet ? (
            <section className="workflow-card">
              <div className="gradesheet-matrix-toolbar">
                <div>
                  <h2>
                    {selectedSubject?.name} ({selectedSubject?.courseCode}) — Master
                    Grade Sheet
                  </h2>
                  <p className="workflow-step">
                    Scores sync from Google Forms respondent emails. Missing submissions
                    display as —.
                  </p>
                </div>

                <div className="gradesheet-search-box">
                  <input
                    type="search"
                    placeholder="Filter by student name, roll no, or email..."
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setVisibleRowsCount(ROWS_PER_PAGE);
                    }}
                    aria-label="Filter students in Master Grade Sheet"
                  />
                  <span className="stat-pill">
                    Showing {visibleRows.length} of {filteredRows.length}
                  </span>
                </div>
              </div>

              {filteredRows.length === 0 ? (
                <p className="workflow-step" style={{ marginTop: "16px" }}>
                  {gradeSheet.rows.length === 0
                    ? "No enrolled students or submissions found yet for this subject."
                    : "No students match your current search filter."}
                </p>
              ) : (
                <>
                  <div className="gradebook-table-wrap">
                    <table className="gradebook-table">
                      <thead>
                        <tr>
                          <th>Roll No</th>
                          <th>Student Name</th>
                          <th>Email</th>
                          {gradeSheet.exams.map((ex) => (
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
                        {visibleRows.map((row) => (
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

                  {hasMoreRows && (
                    <div className="load-more-row">
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() =>
                          setVisibleRowsCount((count) => count + ROWS_PER_PAGE)
                        }
                      >
                        Load more ({filteredRows.length - visibleRows.length} remaining)
                      </button>
                    </div>
                  )}
                </>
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
