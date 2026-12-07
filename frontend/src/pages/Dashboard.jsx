import { Link } from "react-router-dom";
import { useEffect, useMemo, useState } from "react";
import Sidebar from "../components/Sidebar";
import {
  loadGradeSheetsCache,
  loadPublishedExams,
  loadTeacherName,
  saveTeacherName,
} from "../utils/subjectsStorage";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const readSession = (key, fallback) => {
  try {
    const value = sessionStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
};

function getMondayIndex(dateString) {
  if (!dateString) return null;
  const parsed = new Date(dateString);
  if (Number.isNaN(parsed.getTime())) return null;
  function startEditingName() {
    setNameDraft(teacherName || "");
    setEditingName(true);
  }

  function handleSaveTeacherName(event) {
    event.preventDefault();
    const saved = saveTeacherName(nameDraft);
    setTeacherName(saved);
    setEditingName(false);
  }

  return (parsed.getDay() + 6) % 7;
}

function buildWeeklyChartData(publishedExams, gradeSheetsCache) {
  const buckets = WEEKDAYS.map((day) => ({
    day,
    examsPublished: 0,
    studentResponses: 0,
  }));

  for (const exam of publishedExams || []) {
    const idx = getMondayIndex(exam?.publishedAt);
    if (idx !== null) {
      buckets[idx].examsPublished += 1;
    }
  }

  let totalResponses = 0;
  const seenExamKeys = new Set();

  for (const sheet of Object.values(gradeSheetsCache || {})) {
    for (const exam of sheet?.exams || []) {
      const key =
        exam?.formId || `${exam?.title || ""}|${exam?.publishedAt || ""}`;
      if (key && seenExamKeys.has(key)) continue;
      if (key) seenExamKeys.add(key);

      const timestamps = Array.isArray(exam?.responseTimestamps)
        ? exam.responseTimestamps
        : [];
      const count = Number(exam?.submissionsCount || 0);
      totalResponses += count;

      if (timestamps.length > 0) {
        for (const ts of timestamps) {
          const idx = getMondayIndex(ts);
          if (idx !== null) {
            buckets[idx].studentResponses += 1;
          }
        }
      } else if (count > 0) {
        const fallbackIdx = getMondayIndex(exam?.publishedAt || sheet?.syncedAt);
        if (fallbackIdx !== null) {
          buckets[fallbackIdx].studentResponses += count;
        }
      }
    }
  }

  let peakIndex = -1;
  let maxCombined = 0;
  let maxBarValue = 0;

  buckets.forEach((item, index) => {
    const combined = item.examsPublished + item.studentResponses;
    if (combined > maxCombined) {
      maxCombined = combined;
      peakIndex = index;
    }
    maxBarValue = Math.max(
      maxBarValue,
      item.examsPublished,
      item.studentResponses
    );
  });

  return {
    buckets,
    peakIndex: maxCombined > 0 ? peakIndex : -1,
    maxBarValue: Math.max(maxBarValue, 4),
    totalResponses,
    hasActivity:
      (publishedExams || []).length > 0 || totalResponses > 0 || maxCombined > 0,
  };
}

function Dashboard() {
  const [publishedExams, setPublishedExams] = useState([]);
  const [gradeSheetsCache, setGradeSheetsCache] = useState({});
  const [questionsCount, setQuestionsCount] = useState(0);
  const [hoveredDay, setHoveredDay] = useState(null);
  const [teacherName, setTeacherName] = useState(() => loadTeacherName());
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");

  useEffect(() => {
    const exams = loadPublishedExams();
    const sheets = loadGradeSheetsCache();
    const savedQuestions = readSession("generatedQuestions", []);

    setPublishedExams(exams);
    setGradeSheetsCache(sheets);
    setQuestionsCount(
      Array.isArray(savedQuestions) ? savedQuestions.length : 0
    );
  }, []);

  const totalExams = publishedExams.length;

  const weeklyChart = useMemo(
    () => buildWeeklyChartData(publishedExams, gradeSheetsCache),
    [publishedExams, gradeSheetsCache]
  );

  const yTicks = useMemo(() => {
    const top = weeklyChart.maxBarValue;
    const mid = Math.ceil(top / 2);
    return [top, mid, 0];
  }, [weeklyChart.maxBarValue]);

  function startEditingName() {
    setNameDraft(teacherName || "");
    setEditingName(true);
  }

  function handleSaveTeacherName(event) {
    event.preventDefault();
    const saved = saveTeacherName(nameDraft);
    setTeacherName(saved);
    setEditingName(false);
  }

  return (
    <div className="app-layout">
      <Sidebar />

      <main className="main-content">
        <div className="topbar">
          <div className="topbar-title">Dashboard</div>

          <div className="user-area">
            <strong>Teacher</strong>
            <div className="avatar">T</div>
          </div>
        </div>

        <div className="content dashboard-home">
          <section className="page-heading">
            <p className="dashboard-eyebrow">Agentic AI Exam System</p>
            <div className="dashboard-greeting-row">
              <h1>Welcome back, {teacherName || "Professor"}!</h1>
              {!editingName && (
                <button
                  type="button"
                  className="edit-name-btn"
                  onClick={startEditingName}
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M12 20h9" />
                    <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                  </svg>
                  Edit name
                </button>
              )}
            </div>

            {editingName && (
              <form className="edit-name-inline-form" onSubmit={handleSaveTeacherName}>
                <input
                  type="text"
                  placeholder="Enter your display name (e.g. Prof. Elena Vance)"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  autoFocus
                />
                <button type="submit" className="primary-button table-action-btn">
                  Save
                </button>
                <button
                  type="button"
                  className="secondary-button table-action-btn"
                  onClick={() => setEditingName(false)}
                >
                  Cancel
                </button>
              </form>
            )}
            <p>
              Set up classes, generate balanced question papers from study material,
              publish Google Forms quizzes, and monitor assessment results.
            </p>
          </section>

          <section className="dashboard-stats">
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
                <p>Published exams</p>
                <h2>{totalExams}</h2>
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
                  <circle cx="12" cy="12" r="9" />
                  <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
                  <line x1="12" y1="17" x2="12.01" y2="17" />
                </svg>
              </span>
              <div>
                <p>Questions in current paper</p>
                <h2>{questionsCount}</h2>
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
                  <line x1="18" y1="20" x2="18" y2="10" />
                  <line x1="12" y1="20" x2="12" y2="4" />
                  <line x1="6" y1="20" x2="6" y2="14" />
                </svg>
              </span>
              <div>
                <p>Student responses</p>
                <h2>
                  {weeklyChart.totalResponses > 0
                    ? weeklyChart.totalResponses
                    : "—"}
                </h2>
                <small>
                  {weeklyChart.totalResponses > 0
                    ? "Synced from Master Grade Sheets"
                    : "Sync in Results to track"}
                </small>
              </div>
            </article>
          </section>

          {/* Class Setup (unnumbered prerequisite row) */}
          <section className="dashboard-section">
            <div className="dashboard-section-heading">
              <div>
                <h2>Class Setup</h2>
                <p>
                  Configure courses and student rosters before launching an exam workflow.
                </p>
              </div>
            </div>

            <div className="class-setup-grid">
              <Link to="/add-subject" className="dashboard-action class-setup-card">
                <span className="dashboard-action-icon" aria-hidden="true">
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
                    <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
                    <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
                  </svg>
                </span>
                <h3>Add Subjects</h3>
                <p>
                  Register courses with course codes, degree programs, and expiry dates.
                </p>
                <span className="dashboard-action-link">Manage subjects</span>
              </Link>

              <Link to="/add-student" className="dashboard-action class-setup-card">
                <span className="dashboard-action-icon" aria-hidden="true">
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
                    <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                    <circle cx="8.5" cy="7" r="4" />
                    <line x1="20" y1="8" x2="20" y2="14" />
                    <line x1="23" y1="11" x2="17" y2="11" />
                  </svg>
                </span>
                <h3>Add Students</h3>
                <p>
                  Enroll individual students or bulk-import class rosters from Excel sheets.
                </p>
                <span className="dashboard-action-link">Manage students</span>
              </Link>
            </div>
          </section>

          {/* Numbered 4-Step Exam Pipeline */}
          <section className="dashboard-section">
            <div className="dashboard-section-heading">
              <div>
                <h2>Exam Pipeline</h2>
                <p>Move through the four steps of creating, deploying, and grading an exam.</p>
              </div>
            </div>

            <div className="dashboard-workflow">
              <Link to="/generate-questions" className="dashboard-action">
                <span className="dashboard-action-number">01</span>
                <span className="dashboard-action-icon" aria-hidden="true">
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
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="17 8 12 3 7 8" />
                    <line x1="12" y1="3" x2="12" y2="15" />
                  </svg>
                </span>
                <h3>Generate Questions</h3>
                <p>
                  Upload study material PDFs and configure your question types and
                  Bloom&apos;s taxonomy blueprint.
                </p>
                <span className="dashboard-action-link">Start generating</span>
              </Link>

              <Link to="/review-questions" className="dashboard-action">
                <span className="dashboard-action-number">02</span>
                <span className="dashboard-action-icon" aria-hidden="true">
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
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                </span>
                <h3>Review Questions</h3>
                <p>
                  Inspect generated papers, edit answers, and retry individual
                  questions before publishing.
                </p>
                <span className="dashboard-action-link">Review paper</span>
              </Link>

              <Link to="/publish-exam" className="dashboard-action">
                <span className="dashboard-action-number">03</span>
                <span className="dashboard-action-icon" aria-hidden="true">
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
                    <path d="M22 2L11 13" />
                    <polygon points="22 2 15 22 11 13 2 9 22 2" />
                  </svg>
                </span>
                <h3>Publish Exam</h3>
                <p>
                  Deploy your finalized exam paper directly to an auto-graded Google Forms quiz.
                </p>
                <span className="dashboard-action-link">Publish exam</span>
              </Link>

              <Link to="/results" className="dashboard-action">
                <span className="dashboard-action-number">04</span>
                <span className="dashboard-action-icon" aria-hidden="true">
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
                    <line x1="18" y1="20" x2="18" y2="10" />
                    <line x1="12" y1="20" x2="12" y2="4" />
                    <line x1="6" y1="20" x2="6" y2="14" />
                  </svg>
                </span>
                <h3>Results</h3>
                <p>
                  Sync Google Forms marks into the Master Grade Sheet and download Excel reports.
                </p>
                <span className="dashboard-action-link">View results</span>
              </Link>
            </div>
          </section>

          {/* Weekly Activity Grouped Bar Chart */}
          <section className="dashboard-section">
            <div className="dashboard-section-heading">
              <div>
                <h2>Weekly Assessment Activity</h2>
                <p>
                  Exams published and synced student responses distributed across Monday–Sunday.
                </p>
              </div>

              <div className="chart-header-meta">
                {!weeklyChart.hasActivity && (
                  <span className="stat-pill">
                    Zero-baseline · Publish an exam to populate
                  </span>
                )}
                <Link to="/published-exams" className="dashboard-text-link">
                  View published archive
                </Link>
              </div>
            </div>

            <div className="weekly-chart-card">
              <div className="weekly-chart-legend">
                <span className="legend-item">
                  <span className="legend-swatch swatch-cobalt" />
                  Exams Published
                </span>
                <span className="legend-item">
                  <span className="legend-swatch swatch-teal" />
                  Student Responses
                </span>
                {weeklyChart.peakIndex >= 0 && (
                  <span className="legend-item legend-peak">
                    <span className="legend-swatch swatch-gold" />
                    Peak Day ({weeklyChart.buckets[weeklyChart.peakIndex].day})
                  </span>
                )}
              </div>

              <div className="weekly-chart-body">
                <div className="weekly-chart-yaxis" aria-hidden="true">
                  {yTicks.map((tick, idx) => (
                    <span key={`${tick}-${idx}`}>{tick}</span>
                  ))}
                </div>

                <div className="weekly-chart-plot">
                  <div className="weekly-chart-gridlines" aria-hidden="true">
                    <div className="gridline" />
                    <div className="gridline" />
                    <div className="gridline" />
                  </div>

                  <div className="weekly-chart-columns">
                    {weeklyChart.buckets.map((bucket, index) => {
                      const isPeak = index === weeklyChart.peakIndex;
                      const examsPct =
                        (bucket.examsPublished / weeklyChart.maxBarValue) * 100;
                      const responsesPct =
                        (bucket.studentResponses / weeklyChart.maxBarValue) * 100;
                      const isHovered = hoveredDay === bucket.day;

                      function startEditingName() {
    setNameDraft(teacherName || "");
    setEditingName(true);
  }

  function handleSaveTeacherName(event) {
    event.preventDefault();
    const saved = saveTeacherName(nameDraft);
    setTeacherName(saved);
    setEditingName(false);
  }

  return (
                        <div
                          key={bucket.day}
                          className={`weekly-day-col${isPeak ? " is-peak" : ""}`}
                          tabIndex={0}
                          aria-label={`${bucket.day}: ${bucket.examsPublished} exams published, ${bucket.studentResponses} student responses`}
                          onMouseEnter={() => setHoveredDay(bucket.day)}
                          onMouseLeave={() => setHoveredDay(null)}
                          onFocus={() => setHoveredDay(bucket.day)}
                          onBlur={() => setHoveredDay(null)}
                        >
                          {isPeak && (
                            <span className="peak-badge">Peak</span>
                          )}

                          {isHovered && (
                            <div className="weekly-tooltip" role="tooltip">
                              <strong>{bucket.day}</strong>
                              <span>Exams: {bucket.examsPublished}</span>
                              <span>Responses: {bucket.studentResponses}</span>
                            </div>
                          )}

                          <div className="weekly-bars-pair">
                            <div className="weekly-bar-track">
                              <div
                                className="weekly-bar bar-cobalt"
                                style={{
                                  height:
                                    bucket.examsPublished > 0
                                      ? `${Math.max(examsPct, 6)}%`
                                      : "2px",
                                  opacity: bucket.examsPublished > 0 ? 1 : 0.25,
                                }}
                              />
                            </div>
                            <div className="weekly-bar-track">
                              <div
                                className="weekly-bar bar-teal"
                                style={{
                                  height:
                                    bucket.studentResponses > 0
                                      ? `${Math.max(responsesPct, 6)}%`
                                      : "2px",
                                  opacity: bucket.studentResponses > 0 ? 1 : 0.25,
                                }}
                              />
                            </div>
                          </div>

                          <span className="weekly-day-label">{bucket.day}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}

export default Dashboard;
