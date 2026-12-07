import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import {
  loadGradeSheetsCache,
  loadPublishedExams,
  loadSubjects,
  savePublishedExams,
} from "../utils/subjectsStorage";

const EXAMS_PER_PAGE = 6;

function sortExamsNewestFirst(list) {
  return [...(list || [])].sort((a, b) => {
    const aTime = a?.publishedAt ? Date.parse(a.publishedAt) : 0;
    const bTime = b?.publishedAt ? Date.parse(b.publishedAt) : 0;
    if (!Number.isNaN(bTime) && !Number.isNaN(aTime) && bTime !== aTime) {
      return bTime - aTime;
    }
    return String(b?.publishedAt || "").localeCompare(String(a?.publishedAt || ""));
  });
}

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

function findMatchingSubject(exam, subjects) {
  return (subjects || []).find((subj) => matchesSubject(exam, subj)) || null;
}

function computeExamSubmissionStatus(exam, subject, gradeSheetsCache) {
  const enrolled = subject?.students || [];
  const snapshot = subject ? gradeSheetsCache?.[subject.id] : null;

  let testIdx = -1;
  let totalMarks = exam.totalMarks || exam.questionCount || 1;
  let isSynced = false;

  if (snapshot && Array.isArray(snapshot.exams)) {
    testIdx = snapshot.exams.findIndex(
      (ex) =>
        (exam.formId && ex.formId && ex.formId === exam.formId) ||
        (exam.formUrl && ex.formUrl && ex.formUrl === exam.formUrl) ||
        (exam.title &&
          ex.title &&
          ex.title.trim().toLowerCase() === exam.title.trim().toLowerCase())
    );
    if (testIdx !== -1 && Array.isArray(snapshot.rows)) {
      isSynced = true;
      totalMarks = snapshot.exams[testIdx]?.totalMarks || totalMarks;
    }
  }

  const doneList = [];
  const missingList = [];

  if (isSynced) {
    const rowsByEmail = new Map();
    for (const row of snapshot.rows) {
      rowsByEmail.set((row.email || "").trim().toLowerCase(), row);
    }

    for (const st of enrolled) {
      const emailKey = (st.email || "").trim().toLowerCase();
      const row = rowsByEmail.get(emailKey);
      const score = row && Array.isArray(row.scores) ? row.scores[testIdx] : null;
      if (score !== null && score !== undefined) {
        doneList.push({
          name: st.name || row?.name || emailKey,
          email: st.email || emailKey,
          rollNo: st.rollNo || "",
          score,
          totalMarks,
        });
      } else {
        missingList.push({
          name: st.name || emailKey,
          email: st.email || emailKey,
          rollNo: st.rollNo || "",
        });
      }
    }

    // Include unlisted respondents in Done list if present
    for (const row of snapshot.rows) {
      if (!row.unlisted) continue;
      const score = Array.isArray(row.scores) ? row.scores[testIdx] : null;
      if (score !== null && score !== undefined) {
        doneList.push({
          name: `${row.name || "Unlisted Respondent"} (Unlisted)`,
          email: row.email,
          rollNo: "Unlisted",
          score,
          totalMarks,
        });
      }
    }
  } else {
    for (const st of enrolled) {
      missingList.push({
        name: st.name || st.email,
        email: st.email,
        rollNo: st.rollNo || "",
      });
    }
  }

  return {
    assignedCount: enrolled.length,
    doneCount: doneList.length,
    missingCount: missingList.length,
    doneList,
    missingList,
    isSynced,
    syncedAt: snapshot?.syncedAt || null,
  };
}

function PublishedExams() {
  const subjects = useMemo(() => loadSubjects(), []);
  const gradeSheetsCache = useMemo(() => loadGradeSheetsCache(), []);

  const [exams, setExams] = useState([]);
  const [selectedSubjectFilter, setSelectedSubjectFilter] = useState("ALL");
  const [visibleCount, setVisibleCount] = useState(EXAMS_PER_PAGE);
  const [expandedCards, setExpandedCards] = useState({});

  useEffect(() => {
    const list = sortExamsNewestFirst(loadPublishedExams());
    setExams(list);
    savePublishedExams(list);
  }, []);

  const filteredExams = useMemo(() => {
    if (selectedSubjectFilter === "ALL") return exams;
    const subj = subjects.find((s) => s.id === selectedSubjectFilter);
    if (!subj) return exams;
    return exams.filter((exam) => matchesSubject(exam, subj));
  }, [exams, selectedSubjectFilter, subjects]);

  const visibleExams = useMemo(
    () => filteredExams.slice(0, visibleCount),
    [filteredExams, visibleCount]
  );

  const hasMoreExams = visibleCount < filteredExams.length;

  function toggleExpandCard(cardKey) {
    setExpandedCards((prev) => ({ ...prev, [cardKey]: !prev[cardKey] }));
  }

  return (
    <div className="app-layout">
      <Sidebar />

      <main className="main-content">
        <div className="topbar">
          <div className="topbar-title">Published Exams</div>

          <div className="user-area">
            <strong>Teacher</strong>
            <div className="avatar">T</div>
          </div>
        </div>

        <div className="content dashboard-home">
          <section className="page-heading">
            <p className="dashboard-eyebrow">Exam Archive &amp; Tracking</p>
            <h1>Published exams</h1>
            <p>
              Filter exams by subject, monitor Assigned / Done / Missing student counts, and
              launch Google Form controls for responses or scheduling settings.
            </p>
          </section>

          <section className="workflow-card" style={{ marginBottom: "24px" }}>
            <div className="gradebook-controls">
              <label style={{ flex: "1 1 280px" }}>
                Filter by Subject
                <select
                  value={selectedSubjectFilter}
                  onChange={(e) => {
                    setSelectedSubjectFilter(e.target.value);
                    setVisibleCount(EXAMS_PER_PAGE);
                  }}
                >
                  <option value="ALL">All Subjects ({exams.length})</option>
                  {subjects.map((subj) => (
                    <option key={subj.id} value={subj.id}>
                      {subj.name} ({subj.courseCode})
                    </option>
                  ))}
                </select>
              </label>

              <div className="gradebook-control-buttons">
                <Link to="/results" className="secondary-button">
                  Sync Marks in Results
                </Link>
                <Link to="/publish-exam" className="primary-button">
                  Publish Exam (Step 4)
                </Link>
              </div>
            </div>
          </section>

          <section className="dashboard-section" style={{ marginTop: 0 }}>
            <div className="dashboard-section-heading">
              <div>
                <h2>Your Google Forms</h2>
                <p>
                  Showing {visibleExams.length} of {filteredExams.length} saved{" "}
                  {filteredExams.length === 1 ? "exam" : "exams"}
                </p>
              </div>
            </div>

            {filteredExams.length === 0 ? (
              <div className="dashboard-empty">
                <div className="dashboard-empty-icon" aria-hidden="true">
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
                </div>
                <h3>
                  {exams.length === 0
                    ? "No published exams yet"
                    : "No published exams match this subject"}
                </h3>
                <p>
                  {exams.length === 0
                    ? "After you publish an exam in Step 4, its student and editor links will appear here."
                    : "Switch the subject filter above or publish a new exam for this course."}
                </p>
                <Link to="/generate-questions" className="dashboard-primary-button">
                  Generate questions
                </Link>
              </div>
            ) : (
              <>
                <div className="published-exam-list">
                  {visibleExams.map((exam, index) => {
                    const cardKey = exam.formUrl || exam.editUrl || String(index);
                    const matchedSubject = findMatchingSubject(exam, subjects);
                    const status = computeExamSubmissionStatus(
                      exam,
                      matchedSubject,
                      gradeSheetsCache
                    );
                    const isExpanded = Boolean(expandedCards[cardKey]);
                    const baseEditUrl = exam.editUrl
                      ? exam.editUrl.split("#")[0]
                      : "";

                    return (
                      <article className="published-exam-card" key={cardKey}>
                        <div className="published-exam-heading">
                          <div className="published-exam-icon" aria-hidden="true">
                            <svg
                              width="19"
                              height="19"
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
                          </div>

                          <div className="published-exam-title">
                            <h3>
                              {exam.title ||
                                exam.formTitle ||
                                `Published exam ${index + 1}`}
                            </h3>

                            <p>
                              {matchedSubject
                                ? `${matchedSubject.name} (${matchedSubject.courseCode}) · `
                                : exam.subjectName
                                  ? `${exam.subjectName} · `
                                  : ""}
                              {exam.publishedAt
                                ? `Published ${new Date(exam.publishedAt).toLocaleString()}`
                                : "Google Form"}
                            </p>
                          </div>

                          <span className="published-status">Published</span>
                        </div>

                        {/* 3 Crisp Status Blocks: Assigned / Done / Missing */}
                        <div className="exam-status-blocks">
                          <div className="exam-status-block status-assigned">
                            <span>Assigned</span>
                            <strong>{status.assignedCount}</strong>
                          </div>
                          <div className="exam-status-block status-done">
                            <span>Done</span>
                            <strong>{status.doneCount}</strong>
                          </div>
                          <div className="exam-status-block status-missing">
                            <span>Missing</span>
                            <strong>{status.missingCount}</strong>
                          </div>
                        </div>

                        {/* View Student Status Toggle + Details */}
                        <div className="student-status-toggle-row">
                          <button
                            type="button"
                            className="secondary-button table-action-btn"
                            onClick={() => toggleExpandCard(cardKey)}
                            aria-expanded={isExpanded}
                          >
                            {isExpanded ? "Hide Student Status" : "View Student Status"}
                          </button>

                          {!status.isSynced && (
                            <span className="sync-hint-inline">
                              Not synced yet — click{" "}
                              <Link to="/results">Sync Marks on Results</Link> to populate
                              submissions.
                            </span>
                          )}
                        </div>

                        {isExpanded && (
                          <div className="student-status-panel">
                            {!matchedSubject ? (
                              <p className="workflow-step" style={{ margin: 0 }}>
                                This exam is not linked to a registered subject in local
                                storage. Link a subject in Step 1 to track per-student
                                completion.
                              </p>
                            ) : (
                              <>
                                {!status.isSynced && (
                                  <div
                                    className="amber-notice-box"
                                    style={{ marginTop: 0, marginBottom: "14px" }}
                                  >
                                    Live response data for{" "}
                                    <strong>{matchedSubject.name}</strong> has not been synced
                                    yet. Open <Link to="/results">Results</Link> and click{" "}
                                    <strong>Sync Marks from Google Forms</strong> to update
                                    Done &amp; Missing students.
                                  </div>
                                )}

                                <div className="student-status-columns">
                                  <div className="student-status-col">
                                    <h4>Done ({status.doneList.length})</h4>
                                    {status.doneList.length === 0 ? (
                                      <p className="status-empty-text">
                                        No recorded submissions yet.
                                      </p>
                                    ) : (
                                      <ul>
                                        {status.doneList.map((st, idx) => (
                                          <li key={`${st.email}-${idx}`}>
                                            <div>
                                              <strong>{st.name}</strong>
                                              <span>{st.email}</span>
                                            </div>
                                            <span className="pill pill-teal">
                                              {st.score} / {st.totalMarks}
                                            </span>
                                          </li>
                                        ))}
                                      </ul>
                                    )}
                                  </div>

                                  <div className="student-status-col">
                                    <h4>Missing ({status.missingList.length})</h4>
                                    {status.missingList.length === 0 ? (
                                      <p className="status-empty-text">
                                        All enrolled students have submitted!
                                      </p>
                                    ) : (
                                      <ul>
                                        {status.missingList.map((st, idx) => (
                                          <li key={`${st.email}-${idx}`}>
                                            <div>
                                              <strong>{st.name}</strong>
                                              <span>{st.email}</span>
                                            </div>
                                            <span className="pill pill-amber">Missing</span>
                                          </li>
                                        ))}
                                      </ul>
                                    )}
                                  </div>
                                </div>
                              </>
                            )}
                          </div>
                        )}

                        {/* 4 Direct Google Forms Actions */}
                        <div className="published-card-actions">
                          {exam.formUrl && (
                            <a
                              href={exam.formUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="primary-button table-action-btn"
                            >
                              Open Student Form
                            </a>
                          )}
                          {baseEditUrl && (
                            <>
                              <a
                                href={baseEditUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="secondary-button table-action-btn"
                              >
                                Edit Form
                              </a>
                              <a
                                href={`${baseEditUrl}#responses`}
                                target="_blank"
                                rel="noreferrer"
                                className="secondary-button table-action-btn"
                              >
                                Student Responses
                              </a>
                              <a
                                href={`${baseEditUrl}#settings`}
                                target="_blank"
                                rel="noreferrer"
                                className="secondary-button table-action-btn"
                                title="Open Form Settings to toggle 'Accepting responses' and 'Limit to 1 response'"
                              >
                                Schedule / Expiry Settings
                              </a>
                            </>
                          )}
                        </div>

                        {baseEditUrl && (
                          <p className="published-note">
                            Tip: In <strong>Schedule / Expiry Settings</strong>, you can toggle{" "}
                            <em>&ldquo;Accepting responses&rdquo;</em> and{" "}
                            <em>&ldquo;Limit to 1 response&rdquo;</em> directly inside Google
                            Forms.
                          </p>
                        )}

                        {!baseEditUrl && (
                          <p className="published-note">
                            The editor URL was not returned for this form. Use the student
                            link only until the editor link is available.
                          </p>
                        )}
                      </article>
                    );
                  })}
                </div>

                {hasMoreExams && (
                  <div className="load-more-row">
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => setVisibleCount((count) => count + EXAMS_PER_PAGE)}
                    >
                      Load more ({filteredExams.length - visibleExams.length} remaining)
                    </button>
                  </div>
                )}
              </>
            )}
          </section>

          <p className="published-footnote">
            Published exam history is persisted locally in your browser.
          </p>
        </div>
      </main>
    </div>
  );
}

export default PublishedExams;
