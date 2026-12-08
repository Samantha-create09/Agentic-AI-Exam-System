import { Link } from "react-router-dom";
import { useCallback, useEffect, useMemo, useState } from "react";
import Sidebar from "../components/Sidebar";
import {
  extractFormId,
  findGradeSheetForSubject,
  loadGradeSheetsCache,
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

function parseMaxMarks(raw) {
  const num = Number(String(raw ?? "").replace(/[^\d.]/g, ""));
  return Number.isFinite(num) && num > 0 ? num : 1;
}

function computeStudentTrend(points) {
  const scored = points.filter((p) => p.pct !== null);
  if (scored.length === 0) {
    return { label: "No Submissions", badgeClass: "pill pill-amber" };
  }
  if (scored.length === 1) {
    return { label: "Single Test", badgeClass: "pill pill-indigo" };
  }
  const delta = Math.round((scored[scored.length - 1].pct - scored[0].pct) * 10) / 10;
  if (delta >= 5) {
    return { label: `+${delta}% Improving`, badgeClass: "pill pill-teal" };
  }
  if (delta <= -5) {
    return { label: `${delta}% Needs Attention`, badgeClass: "pill pill-coral" };
  }
  return { label: "Steady", badgeClass: "pill pill-indigo" };
}

function StudentLineGraphPanel({ student, exams, onClose }) {
  const [hoveredIdx, setHoveredIdx] = useState(null);

  const points = useMemo(() => {
    return (exams || []).map((ex, idx) => {
      const rawScore = student.scores?.[idx];
      const hasScore =
        rawScore !== null &&
        rawScore !== undefined &&
        rawScore !== "" &&
        Number.isFinite(Number(rawScore));
      const score = hasScore ? Number(rawScore) : null;
      const maxMarks = parseMaxMarks(ex.totalMarks);
      const rawPct =
        score !== null ? Math.round((score / maxMarks) * 1000) / 10 : 0;
      const pct = Number.isFinite(rawPct) ? Math.min(100, Math.max(0, rawPct)) : 0;
      return {
        index: idx,
        label: ex.testLabel || `Test ${idx + 1}`,
        title: ex.title || `Test ${idx + 1}`,
        score,
        maxMarks,
        pct,
        isAbsent: !hasScore,
      };
    });
  }, [student, exams]);

  const trend = useMemo(
    () =>
      computeStudentTrend(
        points.map((pt) => ({ ...pt, pct: pt.isAbsent ? null : pt.pct }))
      ),
    [points]
  );

  // Textbook coordinate-grid SVG geometry
  const width = 700;
  const height = 290;
  const padLeft = 60;
  const padRight = 38;
  const padTop = 34;
  const padBottom = 56;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const yTicks = [100, 80, 60, 40, 20, 0];

  const gridCols = Math.max(points.length, 4);
  const colStep = plotW / gridCols;

  const positioned = useMemo(() => {
    const count = Math.max(points.length, 1);
    return points.map((pt, idx) => {
      const x =
        points.length === 1
          ? padLeft + colStep
          : padLeft + (idx + 0.5) * (plotW / count);
      const y = padTop + plotH - (pt.pct / 100) * plotH;
      return { ...pt, x, y };
    });
  }, [points, plotW, plotH, colStep]);

  const verticalGridXs = useMemo(() => {
    if (points.length <= 1) {
      return Array.from({ length: gridCols }, (_, i) => padLeft + (i + 1) * colStep);
    }
    return positioned.map((pt) => pt.x);
  }, [points.length, gridCols, colStep, positioned]);

  // Connect ALL tests chronologically only when there are 2+ tests; never draw from (0,0)
  const linePointsAttr = useMemo(() => {
    if (positioned.length < 2) return "";
    return positioned
      .map((pt) => `${pt.x.toFixed(2)},${pt.y.toFixed(2)}`)
      .join(" ");
  }, [positioned]);

  const activePoint = hoveredIdx !== null ? positioned[hoveredIdx] : null;
  const angleLabels = points.length > 5;

  return (
    <section className="student-graph-panel" aria-label="Student Performance Graph">
      <div className="student-graph-header">
        <div>
          <p className="dashboard-eyebrow" style={{ marginBottom: "4px" }}>
            Individual Test-by-Test Trend
          </p>
          <div className="student-graph-title-row">
            <h3>{student.name}</h3>
            {student.rollNo && <span className="stat-pill">Roll: {student.rollNo}</span>}
            <span className="stat-pill">{student.email}</span>
            <span className="pill pill-gold">
              Overall: {student.percentage !== null ? `${student.percentage}%` : "—"}
            </span>
            <span className={trend.badgeClass}>{trend.label}</span>
          </div>
        </div>

        <button
          type="button"
          className="secondary-button table-action-btn"
          onClick={onClose}
        >
          Close
        </button>
      </div>

      {points.length === 0 ? (
        <p className="workflow-step">No tests available to plot yet.</p>
      ) : (
        <>
          <div className="student-graph-svg-wrap">
            <svg
              viewBox={`0 0 ${width} ${height}`}
              className="student-line-svg"
              role="img"
              aria-label={`Performance chart for ${student.name}`}
            >
              <defs>
                <marker
                  id="textbook-arrow"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#374151" />
                </marker>
              </defs>

              {/* Square gridlines (horizontal + vertical) */}
              {yTicks.map((tick) => {
                const y = padTop + plotH - (tick / 100) * plotH;
                return (
                  <g key={`h-${tick}`}>
                    <line
                      x1={padLeft}
                      y1={y}
                      x2={width - padRight + 8}
                      y2={y}
                      stroke="#CBD5E1"
                      strokeWidth="1"
                    />
                    <line
                      x1={padLeft - 6}
                      y1={y}
                      x2={padLeft}
                      y2={y}
                      stroke="#374151"
                      strokeWidth="2"
                    />
                    <text
                      x={padLeft - 11}
                      y={y + 4}
                      textAnchor="end"
                      fill="#374151"
                      fontSize="11.5"
                      fontWeight="600"
                      fontFamily="Inter, sans-serif"
                    >
                      {tick}%
                    </text>
                  </g>
                );
              })}

              {verticalGridXs.map((gx, idx) => (
                <g key={`v-${idx}`}>
                  <line
                    x1={gx}
                    y1={padTop - 8}
                    x2={gx}
                    y2={padTop + plotH}
                    stroke="#CBD5E1"
                    strokeWidth="1"
                  />
                  <line
                    x1={gx}
                    y1={padTop + plotH}
                    x2={gx}
                    y2={padTop + plotH + 6}
                    stroke="#374151"
                    strokeWidth="2"
                  />
                </g>
              ))}

              {/* Thick dark charcoal Y-axis (upward arrow) & X-axis (rightward arrow) */}
              <line
                x1={padLeft}
                y1={padTop + plotH}
                x2={padLeft}
                y2={padTop - 16}
                stroke="#374151"
                strokeWidth="3"
                markerEnd="url(#textbook-arrow)"
              />
              <line
                x1={padLeft}
                y1={padTop + plotH}
                x2={width - padRight + 22}
                y2={padTop + plotH}
                stroke="#374151"
                strokeWidth="3"
                markerEnd="url(#textbook-arrow)"
              />

              {/* Connected Turquoise Line rendered behind circular markers (no arrowhead on data line) */}
              {linePointsAttr && (
                <polyline
                  points={linePointsAttr}
                  fill="none"
                  stroke="#38B2AC"
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  style={{ stroke: "#38B2AC", fill: "none" }}
                />
              )}

              {/* Prominent Hollow Circular Data Markers & Labels */}
              {positioned.map((pt) => {
                const isActive = hoveredIdx === pt.index;
                const labelY = padTop + plotH + 22;
                return (
                  <g
                    key={pt.index}
                    className="graph-point-group"
                    onMouseEnter={() => setHoveredIdx(pt.index)}
                    onMouseLeave={() => setHoveredIdx(null)}
                    onClick={() => setHoveredIdx(pt.index)}
                  >
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={15}
                      fill="transparent"
                      style={{ cursor: "pointer" }}
                    />
                    {pt.isAbsent ? (
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={isActive ? 7 : 6}
                        fill="#FFFFFF"
                        stroke="#DC2626"
                        strokeWidth="2.5"
                        strokeDasharray="3 2"
                      />
                    ) : (
                      <>
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={isActive ? 8 : 6.5}
                          fill="#FFFFFF"
                          stroke="#38B2AC"
                          strokeWidth="3.5"
                        />
                        <text
                          x={pt.x}
                          y={pt.y - 12}
                          textAnchor="middle"
                          fill="#0F766E"
                          fontSize="11.5"
                          fontWeight="700"
                          fontFamily="Inter, sans-serif"
                        >
                          {pt.pct}%
                        </text>
                      </>
                    )}
                    <text
                      x={pt.x}
                      y={labelY}
                      textAnchor={angleLabels ? "end" : "middle"}
                      transform={
                        angleLabels ? `rotate(-25 ${pt.x} ${labelY})` : undefined
                      }
                      fill="#141842"
                      fontSize="12"
                      fontWeight={isActive ? "700" : "600"}
                      fontFamily="Inter, sans-serif"
                    >
                      {pt.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          <div className="student-graph-footer">
            <div className="student-graph-legend">
              <span className="legend-item">
                <span className="legend-dot dot-turquoise" />
                Scored Test (% Marks)
              </span>
              <span className="legend-item">
                <span className="legend-dot dot-coral" />
                Absent / Missing (0%)
              </span>
            </div>

            <div className="student-graph-tooltip-bar">
              {activePoint ? (
                <span>
                  <strong>{activePoint.label}</strong> ({activePoint.title}):{" "}
                  {!activePoint.isAbsent
                    ? `${activePoint.score} / ${activePoint.maxMarks} (${activePoint.pct}%)`
                    : "Absent (0%)"}
                </span>
              ) : positioned.length === 1 ? (
                <span>
                  Only 1 test conducted so far. Publish/sync another test to connect points across exams.
                </span>
              ) : (
                <span>Hover or click any test marker to inspect exact marks.</span>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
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
  const [selectedStudentEmail, setSelectedStudentEmail] = useState(null);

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

  // On load / subject switch: read ONLY cached snapshot from localStorage (no automatic API call)
  useEffect(() => {
    setVisibleRowsCount(ROWS_PER_PAGE);
    setSearchQuery("");
    setSelectedStudentEmail(null);
    setError("");
    if (!selectedSubject) {
      setGradeSheet(null);
      return;
    }
    const cache = loadGradeSheetsCache();
    const cached = findGradeSheetForSubject(cache, selectedSubject);
    setGradeSheet(cached);
  }, [selectedSubject]);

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
            email: (st.email || "").trim().toLowerCase(),
          })),
          exams: subjectExams.map((ex) => ({
            formId: extractFormId(ex),
            title: ex.title || ex.formTitle || "Exam",
            formUrl: ex.formUrl || "",
            editUrl: ex.editUrl || "",
            totalMarks: ex.totalMarks || ex.questionCount || 1,
            questionCount: ex.questionCount || 1,
            publishedAt: ex.publishedAt || "",
            questions: Array.isArray(ex.questions) ? ex.questions : [],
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
      saveGradeSheetSnapshot(selectedSubject.id, data, selectedSubject);
    } catch (err) {
      setError(err.message || "Master Grade Sheet sync failed.");
    } finally {
      setSyncing(false);
    }
  }, [selectedSubject, subjectExams]);

  const enrolledStudentsDisplay =
    gradeSheet?.summary?.enrolledStudents ??
    (selectedSubject?.students?.length || 0);
  const testsConductedDisplay =
    gradeSheet?.summary?.testsConducted ?? subjectExams.length;
  const classAverageDisplay =
    gradeSheet?.summary?.overallClassAveragePct != null
      ? `${gradeSheet.summary.overallClassAveragePct}%`
      : "—";

  // Highest Score achieved in any single individual exam
  const highestScoreInfo = useMemo(() => {
    const s = gradeSheet?.summary;
    if (s?.highestSingleScore != null && s?.highestSingleMax) {
      const pctText = s.highestSinglePct != null ? ` (${s.highestSinglePct}%)` : "";
      const meta = [s.highestSingleTestLabel, s.highestSingleStudent]
        .filter(Boolean)
        .join(" · ");
      return {
        value: `${s.highestSingleScore} / ${s.highestSingleMax}${pctText}`,
        sub: meta || "Highest single-exam score",
      };
    }

    const examsList = gradeSheet?.exams || [];
    const rows = gradeSheet?.rows || [];
    let best = null;
    examsList.forEach((ex, idx) => {
      const maxMarks = parseMaxMarks(ex.totalMarks);
      rows.forEach((row) => {
        const sc = row.scores?.[idx];
        if (sc === null || sc === undefined) return;
        const pct = Math.round((Number(sc) / maxMarks) * 1000) / 10;
        if (!best || pct > best.pct || (pct === best.pct && sc > best.score)) {
          best = {
            score: sc,
            maxMarks,
            pct,
            testLabel: ex.testLabel || `Test ${idx + 1}`,
            studentName: row.name,
          };
        }
      });
    });

    if (!best) return { value: "—", sub: "No submissions yet" };
    return {
      value: `${best.score} / ${best.maxMarks} (${best.pct}%)`,
      sub: [best.testLabel, best.studentName].filter(Boolean).join(" · "),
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
    const rows = gradeSheet?.rows || [];
    const baseExams = gradeSheet?.exams?.length
      ? gradeSheet.exams
      : subjectExams.map((ex, idx) => ({
          testLabel: `Test ${idx + 1}`,
          title: ex.title || ex.formTitle || `Test ${idx + 1}`,
          formId: extractFormId(ex),
          formUrl: ex.formUrl || "",
          editUrl: ex.editUrl || "",
          totalMarks: ex.totalMarks || ex.questionCount || 1,
          submissionsCount: null,
          averageScore: null,
          average: null,
        }));

    return baseExams.map((ex, idx) => {
      const submittedScores = rows
        .map((r) => (Array.isArray(r.scores) ? r.scores[idx] : null))
        .filter((s) => s !== null && s !== undefined && !Number.isNaN(Number(s)))
        .map(Number);

      const computedAvg =
        submittedScores.length > 0
          ? Math.round(
              (submittedScores.reduce((sum, s) => sum + s, 0) /
                submittedScores.length) *
                100
            ) / 100
          : null;

      const submissionsCount =
        ex.submissionsCount != null
          ? Number(ex.submissionsCount)
          : rows.length > 0
            ? submittedScores.length
            : null;

      const resolvedAvg =
        submissionsCount === 0
          ? null
          : ex.averageScore ?? ex.average ?? computedAvg;

      return {
        ...ex,
        submissionsCount,
        averageScore: resolvedAvg,
        average: resolvedAvg,
      };
    });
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

  const selectedStudent = useMemo(
    () =>
      (gradeSheet?.rows || []).find(
        (row) => row.email === selectedStudentEmail
      ) || null,
    [gradeSheet, selectedStudentEmail]
  );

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
              Select a subject, click Sync Marks from Google Forms to fetch live scores,
              download the Master Grade Sheet Excel file, and click any student row to inspect
              their performance trend.
            </p>
          </section>

          {/* Top controls: Subject selector + Green Sync + Download */}
          <section className="workflow-card" style={{ marginBottom: "22px" }}>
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
                  className="btn-sync-green"
                  onClick={syncGradeSheet}
                  disabled={!selectedSubject || syncing || subjectExams.length === 0}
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

            {gradeSheet?.syncedAt && !(gradeSheet?.examErrors?.length > 0) && (
              <div className="notice-box" style={{ marginTop: "14px" }}>
                Live Google Forms submissions synced at{" "}
                {new Date(gradeSheet.syncedAt).toLocaleTimeString()}.
              </div>
            )}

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

          {/* Compact Horizontal Colored KPI Summary Cards */}
          <section className="gradesheet-kpi-grid">
            <article className="dashboard-stat kpi-card kpi-card-indigo">
              <span className="dashboard-stat-icon" aria-hidden="true">
                <svg
                  width="18"
                  height="18"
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

            <article className="dashboard-stat kpi-card kpi-card-teal">
              <span className="dashboard-stat-icon kpi-teal-icon" aria-hidden="true">
                <svg
                  width="18"
                  height="18"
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

            <article className="dashboard-stat kpi-card kpi-card-emerald">
              <span className="dashboard-stat-icon kpi-emerald-icon" aria-hidden="true">
                <svg
                  width="18"
                  height="18"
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

            <article className="dashboard-stat kpi-card kpi-card-amber">
              <span className="dashboard-stat-icon kpi-gold-icon" aria-hidden="true">
                <svg
                  width="18"
                  height="18"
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

            <article className="dashboard-stat kpi-card kpi-card-coral">
              <span className="dashboard-stat-icon kpi-coral-icon" aria-hidden="true">
                <svg
                  width="18"
                  height="18"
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
                <small>Missing submissions</small>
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

          {/* Master Grade Sheet Table + Interactive Textbook Line Graph */}
          {selectedSubject && subjectExams.length === 0 ? (
            <div className="dashboard-empty" style={{ marginBottom: "26px" }}>
              <h3>No published exams linked to {selectedSubject.name}</h3>
              <p>
                Create and publish an exam with {selectedSubject.name} selected in
                Step 1 to populate this subject&apos;s Master Grade Sheet automatically.
              </p>
              <Link to="/generate-questions" className="dashboard-primary-button">
                Create an exam
              </Link>
            </div>
          ) : !gradeSheet ? (
            <div className="workflow-card" style={{ marginBottom: "26px" }}>
              <h2>Ready to Sync {selectedSubject?.name}</h2>
              <p className="workflow-step" style={{ marginBottom: "16px" }}>
                Click <strong>Sync Marks from Google Forms</strong> above to fetch the latest
                student submissions and build the Master Grade Sheet.
              </p>
              <button
                type="button"
                className="btn-sync-green"
                onClick={syncGradeSheet}
                disabled={!selectedSubject || syncing}
              >
                {syncing ? "Syncing Marks..." : "Sync Marks from Google Forms"}
              </button>
            </div>
          ) : (
            <section className="workflow-card" style={{ marginBottom: "26px" }}>
              <div className="gradesheet-matrix-toolbar">
                <div>
                  <h2>
                    {selectedSubject?.name} ({selectedSubject?.courseCode}) — Master
                    Grade Sheet
                  </h2>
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

              <div className="row-click-hint">
                <span aria-hidden="true">👇</span>
                <span>Click any student row to view their test-by-test performance graph</span>
              </div>

              {selectedStudent && (
                <StudentLineGraphPanel
                  student={selectedStudent}
                  exams={gradeSheet.exams}
                  onClose={() => setSelectedStudentEmail(null)}
                />
              )}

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
                          {gradeSheet.exams.map((ex, idx) => (
                            <th key={ex.formId || ex.examKey || idx}>
                              <div>{ex.testLabel || `Test ${idx + 1}`}</div>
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
                        {visibleRows.map((row) => {
                          const isSelected = row.email === selectedStudentEmail;
                          return (
                            <tr
                              key={row.email}
                              className={`clickable-student-row${
                                isSelected ? " is-selected" : ""
                              }`}
                              tabIndex={0}
                              onClick={() =>
                                setSelectedStudentEmail((prev) =>
                                  prev === row.email ? null : row.email
                                )
                              }
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  setSelectedStudentEmail((prev) =>
                                    prev === row.email ? null : row.email
                                  );
                                }
                              }}
                            >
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
                          );
                        })}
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
          )}

          {/* Per-Test Summary Strip */}
          {testSummaryCards.length > 0 && (
            <section className="dashboard-section" style={{ marginTop: 0 }}>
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
                      <span className="section-number">
                        {ex.testLabel || `Test ${idx + 1}`}
                      </span>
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
                        <span>Average marks:</span>
                        <strong>
                          {ex.averageScore != null
                            ? `${ex.averageScore} / ${ex.totalMarks}`
                            : ex.submissionsCount === 0
                              ? "No submissions yet"
                              : "—"}
                        </strong>
                      </div>
                    </div>
                    {(ex.editUrl || ex.formUrl) && (
                      <div className="test-summary-links">
                        {ex.editUrl && (
                          <a
                            href={`${ex.editUrl.split("#")[0]}#responses`}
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
        </div>
      </main>
    </div>
  );
}

export default Results;
