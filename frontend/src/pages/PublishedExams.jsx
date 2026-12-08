import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import ClassroomIcon from "../components/ClassroomIcon";
import {
  extractFormId,
  findGradeSheetForSubject,
  loadGradeSheetsCache,
  loadPublishedExams,
  loadSubjects,
  normalizeExamKey,
  removePublishedExamRecord,
  saveGradeSheetSnapshot,
  savePublishedExams,
} from "../utils/subjectsStorage";

const API_URL = "http://localhost:5000";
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
  const snapshot = findGradeSheetForSubject(gradeSheetsCache, subject);
  const examFormId = extractFormId(exam);
  const canonicalKey = normalizeExamKey(exam);

  let examBucket = null;
  let totalMarks = exam.totalMarks || exam.questionCount || 1;
  let isSynced = false;

  if (snapshot) {
    const candidateKeys = [
      canonicalKey,
      examFormId ? `id:${examFormId}` : "",
      exam.formUrl ? `url:${String(exam.formUrl).trim()}` : "",
      exam.title ? `title:${String(exam.title).trim().toLowerCase()}` : "",
      exam.formTitle ? `title:${String(exam.formTitle).trim().toLowerCase()}` : "",
    ].filter(Boolean);

    if (snapshot.submissionsByExam) {
      for (const key of candidateKeys) {
        if (snapshot.submissionsByExam[key]) {
          examBucket = snapshot.submissionsByExam[key];
          isSynced = true;
          break;
        }
      }
    }

    // Match exam index in snapshot.exams as fallback or to fetch totalMarks
    const matchedIdx = (snapshot.exams || []).findIndex((ex) => {
      const snapFid = extractFormId(ex);
      if (examFormId && snapFid && examFormId === snapFid) return true;
      if (exam.formUrl && ex.formUrl && String(exam.formUrl).trim() === String(ex.formUrl).trim()) {
        return true;
      }
      if (
        (exam.title || exam.formTitle) &&
        ex.title &&
        String(exam.title || exam.formTitle).trim().toLowerCase() ===
          String(ex.title).trim().toLowerCase()
      ) {
        return true;
      }
      return false;
    });

    if (matchedIdx !== -1) {
      totalMarks = snapshot.exams[matchedIdx]?.totalMarks || totalMarks;
      if (!isSynced && Array.isArray(snapshot.rows)) {
        isSynced = true;
        examBucket = {};
        for (const row of snapshot.rows) {
          const emailKey = (row.email || "").trim().toLowerCase();
          const score = row.scores?.[matchedIdx];
          if (emailKey && score !== null && score !== undefined) {
            examBucket[emailKey] = {
              score,
              totalMarks,
              name: row.name,
              rollNo: row.rollNo,
              unlisted: Boolean(row.unlisted),
            };
          }
        }
      }
    }
  }

  const doneList = [];
  const missingList = [];
  const seenEmails = new Set();

  if (isSynced && examBucket) {
    for (const st of enrolled) {
      const emailKey = (st.email || "").trim().toLowerCase();
      if (!emailKey) continue;
      seenEmails.add(emailKey);
      const entry = examBucket[emailKey];
      if (entry && entry.score !== null && entry.score !== undefined) {
        doneList.push({
          name: st.name || entry.name || emailKey,
          email: emailKey,
          rollNo: st.rollNo || entry.rollNo || "",
          score: entry.score,
          totalMarks: entry.totalMarks || totalMarks,
        });
      } else {
        missingList.push({
          name: st.name || emailKey,
          email: emailKey,
          rollNo: st.rollNo || "",
        });
      }
    }

    for (const [emailKey, entry] of Object.entries(examBucket)) {
      if (seenEmails.has(emailKey)) continue;
      doneList.push({
        name: `${entry.name || "Unlisted Respondent"} (Unlisted)`,
        email: emailKey,
        rollNo: "Unlisted",
        score: entry.score,
        totalMarks: entry.totalMarks || totalMarks,
      });
    }
  } else {
    for (const st of enrolled) {
      missingList.push({
        name: st.name || st.email,
        email: (st.email || "").trim().toLowerCase(),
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

function getLatestSyncedTimestamp(cache) {
  if (!cache || typeof cache !== "object") return null;
  let bestMs = -1;
  let bestIso = null;
  for (const snap of Object.values(cache)) {
    if (!snap?.syncedAt) continue;
    const ms = Date.parse(snap.syncedAt);
    if (!Number.isNaN(ms) && ms > bestMs) {
      bestMs = ms;
      bestIso = snap.syncedAt;
    }
  }
  return bestIso;
}

function DualRemindersBox() {
  return (
    <div className="dual-reminder-box" role="status">
      <p>
        <strong>Reminder 1:</strong> Google Forms API does not expose &apos;Limit to 1
        response&apos;. Click <strong>Open Form Editor</strong> → <strong>Settings</strong>{" "}
        → <strong>Responses</strong> → turn ON <strong>&apos;Limit to 1 response&apos;</strong>{" "}
        before sharing.
      </p>
      <p>
        <strong>Reminder 2:</strong> To set an Exam Expiry Date &amp; Time, click{" "}
        <strong>Open Form Editor</strong> → <strong>Responses</strong> → toggle{" "}
        <strong>&apos;Accepting responses&apos;</strong> OFF at the deadline, OR click{" "}
        <strong>More (⋮)</strong> → <strong>Get add-ons</strong> → install{" "}
        <strong>&apos;FormLimiter&apos;</strong> to schedule automatic closing.
      </p>
    </div>
  );
}

function PublishedExams() {
  const subjects = useMemo(() => loadSubjects(), []);

  const [gradeSheetsCache, setGradeSheetsCache] = useState(() =>
    loadGradeSheetsCache()
  );
  const [exams, setExams] = useState([]);
  const [selectedSubjectFilter, setSelectedSubjectFilter] = useState("ALL");
  const [visibleCount, setVisibleCount] = useState(EXAMS_PER_PAGE);
  const [expandedCards, setExpandedCards] = useState({});
  const [syncing, setSyncing] = useState(false);
  const [syncWarnings, setSyncWarnings] = useState([]);
  const [lastSyncedAt, setLastSyncedAt] = useState(() =>
    getLatestSyncedTimestamp(loadGradeSheetsCache())
  );

  const [classroomCourses, setClassroomCourses] = useState([]);
  const [loadingClassrooms, setLoadingClassrooms] = useState(false);
  const [openClassroomKey, setOpenClassroomKey] = useState(null);
  const [cardCourseSelections, setCardCourseSelections] = useState({});
  const [cardMessageDrafts, setCardMessageDrafts] = useState({});
  const [postingKey, setPostingKey] = useState(null);
  const [classroomStatusByKey, setClassroomStatusByKey] = useState({});

  const syncAllSubjectsMarks = useCallback(
    async (examList, subjectList) => {
      const targetSubjects = (subjectList || []).filter((subj) =>
        (examList || []).some((exam) => matchesSubject(exam, subj))
      );
      if (targetSubjects.length === 0) return;

      setSyncing(true);
      const warnings = [];
      try {
        for (const subj of targetSubjects) {
          const subjExams = (examList || [])
            .filter((exam) => matchesSubject(exam, subj))
            .sort((a, b) =>
              String(a.publishedAt || "").localeCompare(String(b.publishedAt || ""))
            );

          try {
            const response = await fetch(`${API_URL}/api/results/sync-gradebook`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                subject: {
                  id: subj.id,
                  name: subj.name,
                  courseCode: subj.courseCode,
                },
                students: (subj.students || []).map((st) => ({
                  rollNo: st.rollNo || "",
                  name: st.name || "",
                  email: (st.email || "").trim().toLowerCase(),
                })),
                exams: subjExams.map((ex) => ({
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
              warnings.push(
                `${subj.name}: ${
                  data.message || data.detail || "Could not sync Google Forms responses."
                }`
              );
              continue;
            }

            saveGradeSheetSnapshot(subj.id, data, subj);
            if (Array.isArray(data.examErrors) && data.examErrors.length > 0) {
              for (const errItem of data.examErrors) {
                warnings.push(`${errItem.examTitle}: ${errItem.error}`);
              }
            }
          } catch (err) {
            warnings.push(`${subj.name}: ${err.message || "Sync failed."}`);
          }
        }

        setGradeSheetsCache(loadGradeSheetsCache());
        setSyncWarnings(warnings);
        setLastSyncedAt(new Date().toISOString());
      } finally {
        setSyncing(false);
      }
    },
    []
  );

  // On mount: load locally stored published exams & cached grade sheets ONLY (no auto-sync)
  useEffect(() => {
    const list = sortExamsNewestFirst(loadPublishedExams());
    setExams(list);
    savePublishedExams(list);
    const cache = loadGradeSheetsCache();
    setGradeSheetsCache(cache);
    const latestSynced = getLatestSyncedTimestamp(cache);
    if (latestSynced) {
      setLastSyncedAt(latestSynced);
    }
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

  async function handleLoadClassroomsForArchive(cardKey) {
    setLoadingClassrooms(true);
    setClassroomStatusByKey((prev) => ({ ...prev, [cardKey]: null }));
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
      if (list.length > 0) {
        setCardCourseSelections((prev) => ({
          ...prev,
          [cardKey]: prev[cardKey] || list[0].id,
        }));
      }
    } catch (err) {
      setClassroomStatusByKey((prev) => ({
        ...prev,
        [cardKey]: {
          success: false,
          message: err.message || "Could not load Google Classroom courses.",
        },
      }));
    } finally {
      setLoadingClassrooms(false);
    }
  }

  function handleDeleteExam(exam) {
    const label = exam?.title || exam?.formTitle || "this published exam";
    const confirmed = window.confirm(
      `Are you sure you want to delete "${label}"? This removes it from Published Exams and cached grade sheets.`
    );
    if (!confirmed) return;

    const remaining = removePublishedExamRecord(exam, exams);
    setExams(sortExamsNewestFirst(remaining));
    setGradeSheetsCache(loadGradeSheetsCache());
    if (openClassroomKey) {
      setOpenClassroomKey(null);
    }
  }

  function handleToggleClassroomPanel(cardKey, exam, matchedSubject) {
    setOpenClassroomKey((prev) => (prev === cardKey ? null : cardKey));
    const defaultCourse =
      cardCourseSelections[cardKey] ||
      exam.classroomCourseId ||
      matchedSubject?.classroomCourseId ||
      classroomCourses[0]?.id ||
      "";
    if (defaultCourse) {
      setCardCourseSelections((prev) => ({ ...prev, [cardKey]: defaultCourse }));
    }
    if (!cardMessageDrafts[cardKey]) {
      const subjLabel = matchedSubject?.name || exam.subjectName || "";
      const qCount = exam.questionCount || 0;
      const tMarks = exam.totalMarks || qCount || 0;
      const defaultMsg = [
        "📢 𝗡𝗘𝗪 𝗘𝗫𝗔𝗠 𝗣𝗨𝗕𝗟𝗜𝗦𝗛𝗘𝗗",
        "",
        `𝗘𝘅𝗮𝗺: ${exam.title || exam.formTitle || "Examination"}`,
        ...(subjLabel ? [`𝗦𝘂𝗯𝗷𝗲𝗰𝘁: ${subjLabel}`] : []),
        `𝗗𝗲𝘁𝗮𝗶𝗹𝘀: ${qCount} Questions · ${tMarks} Total Marks`,
        "",
        "𝗜𝗻𝘀𝘁𝗿𝘂𝗰𝘁𝗶𝗼𝗻𝘀:",
        "Please sign in using your registered student email address and submit the Google Form before the deadline.",
      ].join("\n");
      setCardMessageDrafts((prev) => ({ ...prev, [cardKey]: defaultMsg }));
    }
  }

  async function handleAnnounceExam(cardKey, exam, matchedSubject) {
    const courseId = cardCourseSelections[cardKey];
    if (!courseId) {
      setClassroomStatusByKey((prev) => ({
        ...prev,
        [cardKey]: { success: false, message: "Select a Google Classroom course first." },
      }));
      return;
    }

    setPostingKey(cardKey);
    setClassroomStatusByKey((prev) => ({ ...prev, [cardKey]: null }));
    try {
      const response = await fetch(`${API_URL}/api/classroom/announce`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          course_id: courseId,
          exam_title: exam.title || exam.formTitle || "Examination",
          subject_name: matchedSubject?.name || exam.subjectName || "",
          total_questions: exam.questionCount || 0,
          total_marks: exam.totalMarks || exam.questionCount || 0,
          form_url: exam.formUrl || "",
          custom_message: cardMessageDrafts[cardKey] || "",
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(
          data.message || data.detail || "Could not post announcement to Classroom."
        );
      }

      const postUrl = data.announcement?.alternateLink || "";
      const updated = exams.map((item) =>
        (item.formUrl && item.formUrl === exam.formUrl) ||
        (item.editUrl && item.editUrl === exam.editUrl)
          ? { ...item, classroomCourseId: courseId, classroomPostUrl: postUrl }
          : item
      );
      setExams(updated);
      savePublishedExams(updated);
      setClassroomStatusByKey((prev) => ({
        ...prev,
        [cardKey]: {
          success: true,
          message: "Announcement posted to Google Classroom.",
          alternateLink: postUrl,
        },
      }));
    } catch (err) {
      setClassroomStatusByKey((prev) => ({
        ...prev,
        [cardKey]: {
          success: false,
          message: err.message || "Could not post announcement to Classroom.",
        },
      }));
    } finally {
      setPostingKey(null);
    }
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
              Filter exams by subject, click Sync Marks to refresh Assigned / Done / Missing
              counts, and launch Google Form controls.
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
                <button
                  type="button"
                  className="btn-sync-green"
                  onClick={() => syncAllSubjectsMarks(exams, subjects)}
                  disabled={syncing || exams.length === 0}
                >
                  {syncing ? "Syncing Marks..." : "Sync Marks"}
                </button>
                <Link to="/results" className="secondary-button">
                  Open Master Grade Sheet
                </Link>
                <Link to="/publish-exam" className="primary-button">
                  Publish Exam (Step 4)
                </Link>
              </div>
            </div>

            {lastSyncedAt && (
              <div className="notice-box" style={{ marginTop: "14px" }}>
                Live Google Forms submissions synced at{" "}
                {new Date(lastSyncedAt).toLocaleTimeString()}.
              </div>
            )}

            {syncWarnings.length > 0 && (
              <div className="amber-notice-box" style={{ marginTop: "14px" }}>
                <strong>Sync notice:</strong> {syncWarnings.join(" | ")}
              </div>
            )}
          </section>

          <section
            className="dashboard-section published-forms-section published-forms-light"
            style={{ marginTop: 0 }}
          >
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

                        {/* Light pastel Assigned / Done / Missing blocks */}
                        <div className="exam-status-blocks">
                          <div className="exam-status-block status-assigned-soft">
                            <span>Assigned</span>
                            <strong>{status.assignedCount}</strong>
                          </div>
                          <div className="exam-status-block status-done-soft">
                            <span>Done</span>
                            <strong>{status.doneCount}</strong>
                          </div>
                          <div className="exam-status-block status-missing-soft">
                            <span>Missing</span>
                            <strong>{status.missingCount}</strong>
                          </div>
                        </div>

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
                              Click <strong>Sync Marks</strong> above or open{" "}
                              <Link to="/results">Results</Link> to populate submissions.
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
                                    className="soft-red-notice-box"
                                    style={{ marginTop: 0, marginBottom: "14px" }}
                                  >
                                    Live response data for{" "}
                                    <strong>{matchedSubject.name}</strong> has not been synced
                                    yet. Open <Link to="/results">Results</Link> and click{" "}
                                    <strong>Sync Marks from Google Forms</strong> to update Done
                                    &amp; Missing students.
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

                        {/* Action Buttons */}
                        <div className="published-card-actions">
                          {exam.formUrl && (
                            <a
                              href={exam.formUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="btn-form-open"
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
                                className="secondary-button btn-form-secondary"
                              >
                                Edit Form
                              </a>
                              <a
                                href={`${baseEditUrl}#responses`}
                                target="_blank"
                                rel="noreferrer"
                                className="secondary-button btn-form-secondary"
                              >
                                Student Responses
                              </a>
                              <a
                                href={`${baseEditUrl}#settings`}
                                target="_blank"
                                rel="noreferrer"
                                className="btn-schedule-mid-red"
                                title="Open Form Settings to toggle 'Accepting responses' and 'Limit to 1 response'"
                              >
                                Schedule / Expiry Settings
                              </a>
                            </>
                          )}
                          {exam.classroomPostUrl && (
                            <a
                              href={exam.classroomPostUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="btn-classroom"
                            >
                              <ClassroomIcon size={15} />
                              View Classroom Post
                            </a>
                          )}
                          {exam.formUrl && (
                            <button
                              type="button"
                              className="btn-classroom"
                              onClick={() =>
                                handleToggleClassroomPanel(cardKey, exam, matchedSubject)
                              }
                            >
                              <ClassroomIcon size={15} />
                              {exam.classroomPostUrl
                                ? "Re-announce to Classroom"
                                : "Post to Classroom"}
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn-danger-solid table-action-btn"
                            onClick={() => handleDeleteExam(exam)}
                          >
                            Delete
                          </button>
                        </div>

                        {openClassroomKey === cardKey && (
                          <div className="classroom-inline-panel classroom-card">
                            <div className="classroom-card-header">
                              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                                <ClassroomIcon size={20} />
                                <strong style={{ color: "#141842" }}>
                                  Google Classroom Announcement
                                </strong>
                              </div>
                            </div>

                            <div>
                              <label htmlFor={`card-classroom-${index}`}>
                                Select Google Classroom Course
                              </label>
                              <div className="classroom-select-row">
                                <select
                                  id={`card-classroom-${index}`}
                                  value={cardCourseSelections[cardKey] || ""}
                                  onChange={(e) =>
                                    setCardCourseSelections((prev) => ({
                                      ...prev,
                                      [cardKey]: e.target.value,
                                    }))
                                  }
                                >
                                  <option value="">Select a Classroom course...</option>
                                  {(exam.classroomCourseId ||
                                    matchedSubject?.classroomCourseId) &&
                                    !classroomCourses.some(
                                      (cr) =>
                                        cr.id ===
                                        (exam.classroomCourseId ||
                                          matchedSubject?.classroomCourseId)
                                    ) && (
                                      <option
                                        value={
                                          exam.classroomCourseId ||
                                          matchedSubject?.classroomCourseId
                                        }
                                      >
                                        {matchedSubject?.classroomCourseName ||
                                          exam.classroomCourseId ||
                                          matchedSubject?.classroomCourseId}{" "}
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

                                <button
                                  type="button"
                                  className="btn-classroom"
                                  onClick={() => handleLoadClassroomsForArchive(cardKey)}
                                  disabled={loadingClassrooms}
                                >
                                  <ClassroomIcon size={15} />
                                  {loadingClassrooms ? "Loading Classes..." : "Load Classes"}
                                </button>
                              </div>
                            </div>

                            <div>
                              <label htmlFor={`card-classroom-msg-${index}`}>
                                Announcement Message
                              </label>
                              <textarea
                                id={`card-classroom-msg-${index}`}
                                rows={5}
                                value={cardMessageDrafts[cardKey] || ""}
                                onChange={(e) =>
                                  setCardMessageDrafts((prev) => ({
                                    ...prev,
                                    [cardKey]: e.target.value,
                                  }))
                                }
                              />
                            </div>

                            {classroomStatusByKey[cardKey] && (
                              <div
                                className={
                                  classroomStatusByKey[cardKey].success
                                    ? "notice-box"
                                    : "error-box"
                                }
                              >
                                {classroomStatusByKey[cardKey].message}{" "}
                                {classroomStatusByKey[cardKey].alternateLink && (
                                  <a
                                    href={classroomStatusByKey[cardKey].alternateLink}
                                    target="_blank"
                                    rel="noreferrer"
                                    style={{ fontWeight: 700, textDecoration: "underline" }}
                                  >
                                    View Classroom Post
                                  </a>
                                )}
                              </div>
                            )}

                            <div className="classroom-panel-footer">
                              <button
                                type="button"
                                className="secondary-button table-action-btn"
                                onClick={() => setOpenClassroomKey(null)}
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                className="btn-classroom"
                                onClick={() =>
                                  handleAnnounceExam(cardKey, exam, matchedSubject)
                                }
                                disabled={postingKey === cardKey}
                              >
                                <ClassroomIcon size={15} />
                                {postingKey === cardKey
                                  ? "Posting..."
                                  : "Send Announcement"}
                              </button>
                            </div>
                          </div>
                        )}

                        {baseEditUrl ? (
                          <DualRemindersBox />
                        ) : (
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
