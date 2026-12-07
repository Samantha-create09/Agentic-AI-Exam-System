import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import WorkflowStepper from "../components/WorkflowStepper";
import {
  loadPublishedExams,
  loadPublishedGenerationIds,
  loadSubjects,
  markGenerationIdPublished,
  savePublishedExams,
} from "../utils/subjectsStorage";

const API_URL = "http://localhost:5000";

const readSession = (key, fallback) => {
  try {
    const value = sessionStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
};

async function api(url, body) {
  const response = await fetch(`${API_URL}${url}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || data.detail || "Google Form deployment failed.");
  }
  return data;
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

function PublishExam() {
  const navigate = useNavigate();

  const [publishing, setPublishing] = useState(false);
  const [publishedResult, setPublishedResult] = useState(null);
  const [emailReport, setEmailReport] = useState(null);
  const [alreadyPublishedNotice, setAlreadyPublishedNotice] = useState(false);
  const [error, setError] = useState("");

  const [generationId, setGenerationId] = useState(
    () => sessionStorage.getItem("generationId") || ""
  );
  const [pendingQuestions, setPendingQuestions] = useState(() =>
    readSession("generatedQuestions", [])
  );
  const [hasPendingFlag, setHasPendingFlag] = useState(
    () => sessionStorage.getItem("pendingPublish") === "true"
  );

  const settings = useMemo(
    () => readSession("generationSettings", {}),
    []
  );
  const examTitle = useMemo(
    () => sessionStorage.getItem("examTitle") || "Examination",
    []
  );
  const examSubject = useMemo(
    () => sessionStorage.getItem("examSubject") || "",
    []
  );
  const examSubjectId = useMemo(
    () => sessionStorage.getItem("examSubjectId") || "",
    []
  );
  const subjects = useMemo(() => loadSubjects(), []);

  const linkedSubject = useMemo(
    () =>
      subjects.find((s) => s.id === examSubjectId) ||
      subjects.find(
        (s) =>
          examSubject &&
          s.name.trim().toLowerCase() === examSubject.trim().toLowerCase()
      ) ||
      null,
    [subjects, examSubjectId, examSubject]
  );

  function clearDraftSessionStorage() {
    sessionStorage.removeItem("pendingPublish");
    sessionStorage.removeItem("generatedQuestions");
    sessionStorage.removeItem("generationId");
    sessionStorage.removeItem("examTitle");
    sessionStorage.removeItem("generationSummary");
  }

  useEffect(() => {
    const publishedIds = loadPublishedGenerationIds();
    if (generationId && publishedIds.includes(generationId)) {
      clearDraftSessionStorage();
      setGenerationId("");
      setPendingQuestions([]);
      setHasPendingFlag(false);
      setAlreadyPublishedNotice(true);
      return;
    }

    if (!generationId) return;
    fetch(`${API_URL}/api/generation/${encodeURIComponent(generationId)}`)
      .then((res) => res.json().catch(() => ({})))
      .then((data) => {
        if (data?.status === "published") {
          markGenerationIdPublished(generationId);
          clearDraftSessionStorage();
          setGenerationId("");
          setPendingQuestions([]);
          setHasPendingFlag(false);
          setAlreadyPublishedNotice(true);
        }
      })
      .catch(() => {});
  }, [generationId]);

  const marksPerQuestion = useMemo(() => {
    if (pendingQuestions.length > 0 && pendingQuestions[0]?.marks) {
      return Number(pendingQuestions[0].marks);
    }
    return Number(settings.marks_per_question || 1);
  }, [pendingQuestions, settings.marks_per_question]);

  const totalMarks = useMemo(
    () =>
      pendingQuestions.reduce(
        (sum, q) => sum + Number(q.marks || marksPerQuestion || 1),
        0
      ),
    [pendingQuestions, marksPerQuestion]
  );

  async function handlePublish() {
    setError("");
    const publishedIds = loadPublishedGenerationIds();
    if (
      publishedResult ||
      alreadyPublishedNotice ||
      (generationId && publishedIds.includes(generationId)) ||
      !hasPendingFlag
    ) {
      setError("This exam has already been published or is not ready for publishing.");
      return;
    }
    if (!pendingQuestions.length) {
      setError("There are no reviewed questions ready to publish.");
      return;
    }

    const enrolledStudents = (linkedSubject?.students || []).map((st) => ({
      rollNo: st.rollNo || "",
      name: st.name || "",
      email: (st.email || "").trim().toLowerCase(),
    }));

    const questionsPayload = pendingQuestions.map((q) => ({
      question: q.question,
      type: q.type,
      options: q.options || [],
      correctAnswer: q.correctAnswer || "",
      acceptedAnswers: q.acceptedAnswers || [],
      marks: Number(q.marks || marksPerQuestion) === 2 ? 2 : 1,
      bloomLevel: q.bloomLevel,
      difficulty: q.difficulty,
      concept: q.concept || "",
      explanation: q.explanation || "",
    }));

    setPublishing(true);
    try {
      const data = await api("/api/deploy-google-form", {
        title: examTitle,
        description: examSubject,
        generation_id: generationId || null,
        subject_name: linkedSubject?.name || examSubject || "",
        course_code: linkedSubject?.courseCode || "",
        students: enrolledStudents,
        questions: questionsPayload,
      });

      const form = data.form || {};
      const formUrl = form.formUrl || form.responderUri || "";
      const publishedExam = {
        ...form,
        formUrl,
        editUrl: form.editUrl || "",
        title: form.title || examTitle,
        formTitle: form.title || examTitle,
        generationId: generationId || "",
        subjectId: linkedSubject?.id || examSubjectId || "",
        subjectName: linkedSubject?.name || examSubject || "",
        courseCode: linkedSubject?.courseCode || "",
        questionCount: form.questionCount ?? pendingQuestions.length,
        totalMarks,
        questions: questionsPayload,
        publishedAt: new Date().toISOString(),
      };

      if (generationId) {
        markGenerationIdPublished(generationId);
      }

      if (formUrl) {
        sessionStorage.setItem("publishedForm", JSON.stringify(publishedExam));
        clearDraftSessionStorage();
        setGenerationId("");
        setHasPendingFlag(false);
        const existingList = loadPublishedExams();
        const nextList = [
          publishedExam,
          ...existingList.filter((item) => item?.formUrl && item.formUrl !== formUrl),
        ];
        savePublishedExams(nextList);
        setPublishedResult(publishedExam);
        setEmailReport(data.emailReport || null);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setPublishing(false);
    }
  }

  const canShowPublishFlow =
    (hasPendingFlag && pendingQuestions.length > 0 && !alreadyPublishedNotice) ||
    Boolean(publishedResult);

  return (
    <div className="app-layout">
      <Sidebar />

      <main className="main-content">
        <div className="topbar">
          <div className="topbar-title">Publish Exam</div>

          <div className="user-area">
            <strong>Teacher</strong>
            <div className="avatar">T</div>
          </div>
        </div>

        <div className="content">
          <WorkflowStepper
            currentStep={4}
            published={Boolean(publishedResult)}
          />

          <div className="workflow-page">
            <header className="workflow-header">
              <div>
                <p className="eyebrow">Step 4 of 4 — Publish</p>
                <h1>
                  {publishedResult
                    ? "Published to Google Forms"
                    : "Publish to Google Forms"}
                </h1>
                <p className="workflow-step">
                  Review your finalized exam paper summary and deploy it as an auto-graded
                  Google Form quiz.
                </p>
              </div>
            </header>

            {alreadyPublishedNotice && !publishedResult ? (
              <div className="workflow-card">
                <h2>Exam Already Published</h2>
                <p className="workflow-step">
                  This exam session has already been published to Google Forms and can no longer
                  be edited or republished.
                </p>
                <div className="workflow-actions">
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => navigate("/generate-questions")}
                  >
                    Create New Exam
                  </button>
                  <Link to="/published-exams" className="primary-button">
                    View Published Exams
                  </Link>
                </div>
              </div>
            ) : !canShowPublishFlow ? (
              <div className="workflow-card">
                <h2>No reviewed paper ready to publish</h2>
                <p className="workflow-step">
                  Open an unpublished draft in Review Questions and click &ldquo;Continue to
                  Publish (Step 4)&rdquo;, or create a new exam.
                </p>
                <div className="workflow-actions">
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => navigate("/review-questions")}
                  >
                    Go to Review Questions
                  </button>
                  <Link to="/published-exams" className="primary-button">
                    View Published Exams
                  </Link>
                </div>
              </div>
            ) : (
              <section className="publish-summary-card">
                <div className="section-heading">
                  <div>
                    <p className="eyebrow">Finalized Exam Summary</p>
                    <h2>
                      {publishedResult
                        ? publishedResult.title || examTitle
                        : examTitle}
                    </h2>
                  </div>
                  {publishedResult && (
                    <span className="published-status">Live Quiz</span>
                  )}
                </div>

                <div className="publish-summary-grid">
                  <div className="publish-summary-item">
                    <span>Exam Title</span>
                    <strong>{examTitle}</strong>
                  </div>
                  <div className="publish-summary-item">
                    <span>Subject</span>
                    <strong>{examSubject || "Not specified"}</strong>
                  </div>
                  <div className="publish-summary-item">
                    <span>Total Questions</span>
                    <strong>{pendingQuestions.length}</strong>
                  </div>
                  <div className="publish-summary-item">
                    <span>Marks per Question</span>
                    <strong>
                      {marksPerQuestion} {marksPerQuestion === 1 ? "mark" : "marks"}
                    </strong>
                  </div>
                  <div className="publish-summary-item">
                    <span>Total Marks</span>
                    <strong>{totalMarks}</strong>
                  </div>
                </div>

                {error && (
                  <div className="error-box" role="alert">
                    {error}
                  </div>
                )}

                {publishedResult && (
                  <>
                    <div className="published-banner">
                      <strong>Google Form quiz created: {publishedResult.title}</strong>
                      <div className="published-banner-links">
                        {publishedResult.formUrl && (
                          <a
                            href={publishedResult.formUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="primary-button"
                          >
                            Open Student Form
                          </a>
                        )}
                        {publishedResult.editUrl && (
                          <a
                            href={publishedResult.editUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="secondary-button"
                          >
                            Open Form Editor
                          </a>
                        )}
                        <Link to="/published-exams" className="secondary-button">
                          View All Published Exams
                        </Link>
                      </div>
                    </div>

                    {emailReport && emailReport.configured && emailReport.sent > 0 && (
                      <div className="notice-box" role="status">
                        Google Form published · Exam link emailed to {emailReport.sent}{" "}
                        enrolled student{emailReport.sent === 1 ? "" : "s"}.
                      </div>
                    )}

                    {emailReport && !emailReport.configured && (
                      <div className="amber-notice-box" role="status">
                        {emailReport.message}
                      </div>
                    )}

                    {emailReport?.failed?.length > 0 && (
                      <div className="amber-notice-box" role="status">
                        {emailReport.failed.length} exam notification email(s) failed:{" "}
                        {emailReport.failed
                          .map((f) => `${f.email} (${f.error})`)
                          .join("; ")}
                      </div>
                    )}

                    {!emailReport && linkedSubject && !(linkedSubject.students || []).length && (
                      <div className="amber-notice-box" role="status">
                        No students are enrolled in {linkedSubject.name} yet, so no exam
                        notification emails were sent.
                      </div>
                    )}

                    <DualRemindersBox />
                  </>
                )}

                {!publishedResult && (
                  <>
                    <div className="workflow-actions">
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() => navigate("/review-questions")}
                      >
                        Back to Review
                      </button>
                      <button
                        type="button"
                        className="primary-button"
                        onClick={handlePublish}
                        disabled={publishing || !pendingQuestions.length}
                      >
                        {publishing
                          ? "Publishing to Google Forms..."
                          : "Publish to Google Forms"}
                      </button>
                    </div>

                    <DualRemindersBox />
                  </>
                )}
              </section>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

export default PublishExam;
