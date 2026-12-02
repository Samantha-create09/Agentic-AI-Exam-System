import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import WorkflowStepper from "../components/WorkflowStepper";
import {
  loadPublishedExams,
  loadSubjects,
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

function PublishedExams() {
  const location = useLocation();
  const navigate = useNavigate();

  const [exams, setExams] = useState([]);
  const [publishing, setPublishing] = useState(false);
  const [publishedResult, setPublishedResult] = useState(null);
  const [error, setError] = useState("");

  const pendingQuestions = useMemo(
    () => readSession("generatedQuestions", []),
    []
  );
  const settings = useMemo(
    () => readSession("generationSettings", {}),
    []
  );
  const examTitle = sessionStorage.getItem("examTitle") || "Examination";
  const examSubject = sessionStorage.getItem("examSubject") || "";
  const examSubjectId = sessionStorage.getItem("examSubjectId") || "";
  const subjects = useMemo(() => loadSubjects(), []);
  const linkedSubject = useMemo(
    () =>
      subjects.find((s) => s.id === examSubjectId) ||
      subjects.find((s) => s.name === examSubject) ||
      null,
    [subjects, examSubjectId, examSubject]
  );

  const isPublishStage =
    new URLSearchParams(location.search).get("stage") === "publish";
  const isPendingPublish =
    sessionStorage.getItem("pendingPublish") === "true" &&
    Array.isArray(pendingQuestions) &&
    pendingQuestions.length > 0;
  const showStep4 =
    isPublishStage || isPendingPublish || Boolean(publishedResult);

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

  useEffect(() => {
    const list = loadPublishedExams();
    setExams(list);
    savePublishedExams(list);
  }, []);

  async function handlePublish() {
    setError("");
    if (!pendingQuestions.length) {
      setError("There are no reviewed questions ready to publish.");
      return;
    }

    setPublishing(true);
    try {
      const data = await api("/api/deploy-google-form", {
        title: examTitle,
        description: examSubject,
        questions: pendingQuestions.map((q) => ({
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
        })),
      });

      const form = data.form || {};
      const formUrl = form.formUrl || form.responderUri || "";
      const publishedExam = {
        ...form,
        formUrl,
        editUrl: form.editUrl || "",
        title: form.title || examTitle,
        formTitle: form.title || examTitle,
        subjectId: linkedSubject?.id || examSubjectId || "",
        subjectName: linkedSubject?.name || examSubject || "",
        courseCode: linkedSubject?.courseCode || "",
        questionCount: form.questionCount ?? pendingQuestions.length,
        totalMarks,
        publishedAt: new Date().toISOString(),
      };

      if (formUrl) {
        sessionStorage.setItem("publishedForm", JSON.stringify(publishedExam));
        sessionStorage.removeItem("pendingPublish");
        const nextList = [
          publishedExam,
          ...exams.filter((item) => item?.formUrl && item.formUrl !== formUrl),
        ];
        setExams(nextList);
        savePublishedExams(nextList);
        setPublishedResult(publishedExam);
        window.history.replaceState({}, "", "/published-exams");
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div className="app-layout">
      <Sidebar />

      <main className="main-content">
        <div className="topbar">
          <div className="topbar-title">
            {showStep4 ? "Publish & Published Exams" : "Published Exams"}
          </div>

          <div className="user-area">
            <strong>Teacher</strong>
            <div className="avatar">T</div>
          </div>
        </div>

        <div className="content dashboard-home">
          {showStep4 && (
            <>
              <WorkflowStepper
                currentStep={4}
                published={Boolean(publishedResult)}
              />

              <section className="publish-summary-card">
                <div className="section-heading">
                  <div>
                    <p className="eyebrow">Step 4 of 4</p>
                    <h2>
                      {publishedResult
                        ? "Published to Google Forms"
                        : "Ready to Publish to Google Forms"}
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
                    </div>
                    <p className="publish-notice-line">
                      Note: Google Forms API does not expose &apos;Limit to 1 response&apos;. Open Form Editor → Settings → Responses → enable &apos;Limit to 1 response&apos; before sharing.
                    </p>
                  </div>
                )}

                {!publishedResult && (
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
                )}
              </section>
            </>
          )}

          <section className="page-heading" style={showStep4 ? { marginTop: "32px" } : undefined}>
            <p className="dashboard-eyebrow">Exam Management</p>
            <h1>Published exams</h1>
            <p>
              Open the student form, edit the Google Form, or review publication details.
            </p>
          </section>

          <section className="dashboard-section">
            <div className="dashboard-section-heading">
              <div>
                <h2>Your Google Forms</h2>
                <p>
                  {exams.length} saved {exams.length === 1 ? "exam" : "exams"}
                </p>
              </div>
            </div>

            {exams.length === 0 ? (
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
                <h3>No published exams yet</h3>
                <p>
                  After you publish an exam, its student and editor links will appear here.
                </p>
                <Link to="/generate-questions" className="dashboard-primary-button">
                  Generate questions
                </Link>
              </div>
            ) : (
              <div className="published-exam-list">
                {exams.map((exam, index) => (
                  <article className="published-exam-card" key={exam.formUrl}>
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
                          {exam.publishedAt
                            ? `Published ${new Date(exam.publishedAt).toLocaleString()}`
                            : "Google Form"}
                        </p>
                      </div>

                      <span className="published-status">Published</span>
                    </div>

                    <div className="published-exam-links">
                      <div>
                        <span>Student link</span>
                        <p>
                          {exam.formUrl
                            ? "Share this link with students."
                            : "Student link not available."}
                        </p>
                        {exam.formUrl && (
                          <a href={exam.formUrl} target="_blank" rel="noreferrer">
                            Open student form
                          </a>
                        )}
                      </div>

                      <div>
                        <span>Teacher link</span>
                        <p>Open the form to manage questions and settings.</p>
                        {exam.editUrl && (
                          <a href={exam.editUrl} target="_blank" rel="noreferrer">
                            Open form editor
                          </a>
                        )}
                      </div>
                    </div>

                    {exam.expiryDate && (
                      <p className="published-expiry">
                        Close date saved: {new Date(exam.expiryDate).toLocaleString()}
                      </p>
                    )}

                    {!exam.editUrl && (
                      <p className="published-note">
                        The editor URL was not returned for this form. Use the student link
                        only until the editor link is available.
                      </p>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>

          <p className="published-footnote">
            These links are stored in this browser session.
          </p>
        </div>
      </main>
    </div>
  );
}

export default PublishedExams;
