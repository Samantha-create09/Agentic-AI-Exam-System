import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import WorkflowStepper from "../components/WorkflowStepper";
import { loadPublishedGenerationIds } from "../utils/subjectsStorage";

const API_URL = "http://localhost:5000";

const BLOOM_FIELDS = [
    "Remember", "Understand", "Apply",
    "Analyze", "Evaluate", "Create"
];

function getTypePillClass(type) {
    if (type === "TRUE_FALSE") return "pill pill-teal";
    if (type === "FILL_BLANK" || type === "SHORT_ANSWER") return "pill pill-amber";
    return "pill pill-indigo";
}

function formatTypeLabel(type) {
    return (type || "").replaceAll("_", " ");
}

async function api(url, body) {
    const response = await fetch(`${API_URL}${url}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        let message = data.message || data.detail || "Request failed.";
        if (data.error === "GEMINI_QUOTA_EXHAUSTED" && data.retry_at) {
            const retryDate = new Date(data.retry_at);
            if (!Number.isNaN(retryDate.getTime())) {
                message = `Gemini quota exhausted. Estimated retry time: ${retryDate.toLocaleString()}.`;
            }
        }
        throw new Error(message);
    }

    return data;
}

function loadJson(key, fallback) {
    try {
        return JSON.parse(sessionStorage.getItem(key) || "null") ?? fallback;
    } catch {
        return fallback;
    }
}

function updateItem(items, index, changes) {
    return items.map((item, i) =>
        i === index ? { ...item, ...changes, marks: item.marks || 1 } : item
    );
}

function formatSessionOption(session) {
    const title = session.exam_title
        || (session.source_files || []).join(", ")
        || "Untitled Exam";
    const subjectPart = session.subject_name ? ` · ${session.subject_name}` : "";
    const countPart = `${session.question_count ?? 0} Qs`;
    const datePart = session.created_at
        ? ` · ${new Date(session.created_at).toLocaleDateString()}`
        : "";
    return `${title}${subjectPart} (${countPart})${datePart}`;
}

export default function ReviewQuestions() {
    const navigate = useNavigate();

    const initialSettings = useMemo(() => loadJson("generationSettings", {}), []);
    const selectedConceptIds = useMemo(() => loadJson("selectedConceptIds", []), []);
    const selectedSubtopicIds = useMemo(() => loadJson("selectedSubtopicIds", []), []);

    const [generationId, setGenerationId] = useState(
        () => sessionStorage.getItem("generationId") || ""
    );
    const [sessions, setSessions] = useState([]);
    const [loadingSessions, setLoadingSessions] = useState(true);
    const [switchingSession, setSwitchingSession] = useState(false);

    const [examTitle, setExamTitle] = useState(
        () => sessionStorage.getItem("examTitle") || ""
    );
    const [examSubject, setExamSubject] = useState(
        () => sessionStorage.getItem("examSubject") || ""
    );
    const [marksPerQuestion, setMarksPerQuestion] = useState(
        () => Number(initialSettings.marks_per_question || 1)
    );

    const [questions, setQuestions] = useState(
        () => loadJson("generatedQuestions", [])
    );
    const [loading, setLoading] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [retryingQuestion, setRetryingQuestion] = useState(null);
    const [retryingPaper, setRetryingPaper] = useState(false);
    const [publishedLockedNotice, setPublishedLockedNotice] = useState(false);
    const [feedback, setFeedback] = useState({});
    const [paperFeedback, setPaperFeedback] = useState("");
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [paperRetryCount, setPaperRetryCount] = useState(0);
    const [individualRetryTotal, setIndividualRetryTotal] = useState(0);
    const [retryCounts, setRetryCounts] = useState({});
    const hasTriggeredGenerateRef = useRef(false);

    const totalMarks = useMemo(
        () =>
            questions.reduce(
                (sum, q) => sum + Number(q.marks || marksPerQuestion || 1),
                0
            ),
        [questions, marksPerQuestion]
    );

    const fetchSessionsList = useCallback(async () => {
        try {
            const response = await fetch(`${API_URL}/api/generations`);
            const data = await response.json().catch(() => ({}));
            if (response.ok && Array.isArray(data.generations)) {
                const publishedIds = new Set(loadPublishedGenerationIds());
                const draftSessions = data.generations.filter(
                    (g) => g.status !== "published" && !publishedIds.has(g.generation_id)
                );
                setSessions(draftSessions);
                return draftSessions;
            }
        } catch (err) {
            console.error("Could not load generation sessions:", err);
        } finally {
            setLoadingSessions(false);
        }
        return [];
    }, []);

    const clearPublishedSessionStorage = useCallback(() => {
        sessionStorage.removeItem("generationId");
        sessionStorage.removeItem("generatedQuestions");
        sessionStorage.removeItem("pendingPublish");
        sessionStorage.removeItem("examTitle");
        sessionStorage.removeItem("generationSummary");
    }, []);

    const loadGenerationSession = useCallback(async (targetId, options = {}) => {
        if (!targetId) return;
        const { showLoader = true } = options;
        if (loadPublishedGenerationIds().includes(targetId)) {
            clearPublishedSessionStorage();
            setGenerationId("");
            setQuestions([]);
            setPublishedLockedNotice(true);
            return;
        }
        if (showLoader) setSwitchingSession(true);
        setError("");
        setPublishedLockedNotice(false);
        try {
            const response = await fetch(
                `${API_URL}/api/generation/${encodeURIComponent(targetId)}`
            );
            const data = await response.json().catch(() => ({}));
            if (!response.ok || !data.success) {
                throw new Error(
                    data.message || data.detail || "Could not load exam session."
                );
            }

            if (data.status === "published") {
                clearPublishedSessionStorage();
                setGenerationId("");
                setQuestions([]);
                setPublishedLockedNotice(true);
                return;
            }

            sessionStorage.setItem("generationId", targetId);
            setGenerationId(targetId);

            const loadedQuestions = Array.isArray(data.questions) ? data.questions : [];
            setQuestions(loadedQuestions);
            sessionStorage.setItem(
                "generatedQuestions",
                JSON.stringify(loadedQuestions)
            );

            const resolvedTitle =
                (data.exam_title || "").trim() ||
                (data.source_files || []).join(", ") ||
                sessionStorage.getItem("examTitle") ||
                "Examination Paper";
            const resolvedSubject =
                (data.subject_name || "").trim() ||
                sessionStorage.getItem("examSubject") ||
                "";

            setExamTitle(resolvedTitle);
            setExamSubject(resolvedSubject);
            sessionStorage.setItem("examTitle", resolvedTitle);
            if (resolvedSubject) {
                sessionStorage.setItem("examSubject", resolvedSubject);
            }

            const sessionMarks = Number(
                data.settings?.marks_per_question ||
                    loadedQuestions[0]?.marks ||
                    1
            );
            setMarksPerQuestion(sessionMarks);

            setRetryCounts(data.individual_retry_counts || {});
            setIndividualRetryTotal(data.individual_retry_total || 0);
            setPaperRetryCount(data.paper_retry_count || 0);
        } catch (err) {
            setError(err.message || "Could not restore generation session.");
        } finally {
            if (showLoader) setSwitchingSession(false);
        }
    }, []);

    async function generatePaper(targetId) {
        const activeId = targetId || generationId;
        if (!activeId) return;

        setLoading(true);
        setError("");
        try {
            const currentSettings = loadJson("generationSettings", {});
            const currentTitle = sessionStorage.getItem("examTitle") || "";
            const currentSubject = sessionStorage.getItem("examSubject") || "";

            const bloomDistribution = {
                Remember: Number(currentSettings.remember_count || 0),
                Understand: Number(currentSettings.understand_count || 0),
                Apply: Number(currentSettings.apply_count || 0),
                Analyze: Number(currentSettings.analyze_count || 0),
                Evaluate: Number(currentSettings.evaluate_count || 0),
                Create: Number(currentSettings.create_count || 0)
            };

            const data = await api("/api/generate-questions", {
                generation_id: activeId,
                selected_concept_ids: selectedConceptIds,
                selected_subtopic_ids: selectedSubtopicIds,
                mcq_count: Number(currentSettings.mcq_count || 0),
                true_false_count: Number(currentSettings.true_false_count || 0),
                statement_mcq_count: Number(currentSettings.statement_mcq_count || 0),
                fill_blank_count: Number(currentSettings.fill_blank_count || 0),
                short_answer_count: Number(currentSettings.short_answer_count || 0),
                difficulty: currentSettings.difficulty || "Medium",
                marks_per_question: Number(currentSettings.marks_per_question || 1),
                special_instructions: currentSettings.special_instructions || "",
                bloom_distribution: bloomDistribution,
                exam_title: currentTitle,
                subject_name: currentSubject
            });

            if (!data.success) {
                throw new Error(
                    data.message || "The generated paper did not pass validation."
                );
            }

            setQuestions(data.questions || []);
            sessionStorage.setItem(
                "generatedQuestions",
                JSON.stringify(data.questions || [])
            );
            sessionStorage.setItem("generationSummary", JSON.stringify({
                balance: data.balance,
                validation: data.validation,
                pipeline: data.pipeline,
                totalQuestions: data.totalQuestions
            }));
            window.history.replaceState({}, "", "/review-questions");
            fetchSessionsList();
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    }

    useEffect(() => {
        const isGenerateStage =
            new URLSearchParams(window.location.search).get("stage") === "generate";

        async function init() {
            const list = await fetchSessionsList();
            const storedId = sessionStorage.getItem("generationId") || "";

            if (isGenerateStage && storedId && !hasTriggeredGenerateRef.current) {
                hasTriggeredGenerateRef.current = true;
                await generatePaper(storedId);
                return;
            }

            if (storedId) {
                await loadGenerationSession(storedId, { showLoader: false });
                return;
            }

            if (list.length > 0) {
                const preferred =
                    list.find((item) => item.question_count > 0) || list[0];
                await loadGenerationSession(preferred.generation_id);
            }
        }

        init();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    function saveQuestions(next) {
        setQuestions(next);
        sessionStorage.setItem("generatedQuestions", JSON.stringify(next));
    }

    function changeQuestion(index, field, value) {
        saveQuestions(updateItem(questions, index, { [field]: value }));
    }

    async function handleSessionChange(nextId) {
        if (!nextId || nextId === generationId) return;
        setNotice("");
        setFeedback({});
        setPaperFeedback("");
        await loadGenerationSession(nextId);
    }

    async function retryOne(question) {
        setError("");
        setNotice("");

        if (!feedback[question.question_id]?.trim()) {
            setError("Enter feedback explaining what should be improved.");
            return;
        }

        setRetryingQuestion(question.question_id);
        try {
            const data = await api("/api/retry-question", {
                generation_id: generationId,
                question_id: question.question_id,
                feedback: feedback[question.question_id]
            });

            saveQuestions(data.questions);
            setRetryCounts(current => ({
                ...current,
                [question.question_id]: data.retry.question_retry_count
            }));
            setIndividualRetryTotal(data.retry.paper_individual_retry_count);
            setNotice(
                `Question replaced. ${data.retry.question_retries_remaining} retries remain for this question; ${data.retry.paper_individual_retries_remaining} individual retries remain for the paper.`
            );
            setFeedback(current => ({
                ...current,
                [question.question_id]: ""
            }));
        } catch (err) {
            setError(err.message);
        } finally {
            setRetryingQuestion(null);
        }
    }

    async function retryWholePaper() {
        setError("");
        setNotice("");
        setRetryingPaper(true);
        try {
            const data = await api("/api/retry-paper", {
                generation_id: generationId,
                feedback: paperFeedback
            });
            saveQuestions(data.questions);
            setPaperRetryCount(1);
            setNotice("The paper has been regenerated from the cached selected material.");
        } catch (err) {
            setError(err.message);
        } finally {
            setRetryingPaper(false);
        }
    }

    function continueToPublish() {
        setError("");
        if (publishedLockedNotice || loadPublishedGenerationIds().includes(generationId)) {
            setError("This exam has already been published and cannot be republished.");
            return;
        }
        if (!questions.length) {
            setError("There are no questions to publish.");
            return;
        }
        sessionStorage.setItem("generatedQuestions", JSON.stringify(questions));
        sessionStorage.setItem("pendingPublish", "true");
        if (examTitle) sessionStorage.setItem("examTitle", examTitle);
        if (examSubject) sessionStorage.setItem("examSubject", examSubject);
        navigate("/publish-exam");
    }

    async function handleDeleteSession() {
        if (!generationId) return;
        const confirmed = window.confirm(
            "Are you sure you want to delete this exam session? This cannot be undone."
        );
        if (!confirmed) return;

        setDeleting(true);
        setError("");
        setNotice("");
        try {
            const response = await fetch(
                `${API_URL}/api/generation/${encodeURIComponent(generationId)}`,
                { method: "DELETE" }
            );
            const data = await response.json().catch(() => ({}));
            if (!response.ok) {
                throw new Error(
                    data.message || data.detail || "Could not delete this exam session."
                );
            }

            const remaining = sessions.filter(
                (s) => s.generation_id !== generationId
            );
            setSessions(remaining);

            sessionStorage.removeItem("generationId");
            sessionStorage.removeItem("generatedQuestions");
            sessionStorage.removeItem("pendingPublish");
            setQuestions([]);
            setGenerationId("");
            setFeedback({});
            setPaperFeedback("");

            if (remaining.length > 0) {
                const nextSession =
                    remaining.find((item) => item.question_count > 0) || remaining[0];
                await loadGenerationSession(nextSession.generation_id);
                setNotice("Exam session deleted.");
            }
        } catch (err) {
            setError(err.message || "Could not delete exam session.");
        } finally {
            setDeleting(false);
        }
    }

    return (
        <div className="app-layout">
            <Sidebar />

            <main className="main-content">
                <div className="topbar">
                    <div className="topbar-title">Review &amp; Retry</div>

                    <div className="user-area">
                        <strong>Teacher</strong>
                        <div className="avatar">T</div>
                    </div>
                </div>

                <div className="content">
                    <WorkflowStepper currentStep={3} />

                    {loading ? (
                        <div className="workflow-page review-page">
                            <div className="processing-card">
                                <div className="loader" />
                                <h2>Generating your examination</h2>
                                <p>
                                    Agent 2 is generating questions from your approved syllabus pages.
                                    Agents 3 and 4 are verifying balance and format.
                                </p>
                            </div>
                        </div>
                    ) : !generationId && !loadingSessions ? (
                        <div className="workflow-page review-page">
                            <div className="workflow-card">
                                {publishedLockedNotice ? (
                                    <>
                                        <h2>Exam Already Published</h2>
                                        <p className="workflow-step">
                                            This exam has already been published to Google Forms and
                                            is locked from further editing or regenerating.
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
                                                Go to Published Exams
                                            </Link>
                                        </div>
                                    </>
                                ) : (
                                    <>
                                        <h2>No draft exam sessions found</h2>
                                        <p className="workflow-step">
                                            Please upload and analyse your study material first to create an exam paper.
                                        </p>
                                        <div className="workflow-actions">
                                            <button
                                                type="button"
                                                className="primary-button"
                                                onClick={() => navigate("/generate-questions")}
                                            >
                                                Back to Step 1
                                            </button>
                                        </div>
                                    </>
                                )}
                            </div>
                        </div>
                    ) : (
                        <div className="workflow-page review-page">
                            <header className="workflow-header">
                                <div>
                                    <p className="eyebrow">Step 3 of 4 — Review &amp; Retry</p>
                                    <h1>Review Generated Paper</h1>
                                    <p className="workflow-step">
                                        Inspect, edit, or regenerate questions before continuing to Step 4 to publish.
                                    </p>
                                </div>
                            </header>

                            <div className="workflow-card">
                                {sessions.length > 0 && (
                                    <div className="session-selector-bar">
                                        <label htmlFor="exam-session-select">
                                            Exam Session
                                            <select
                                                id="exam-session-select"
                                                value={generationId}
                                                onChange={(e) => handleSessionChange(e.target.value)}
                                                disabled={switchingSession}
                                            >
                                                {sessions.map((session) => (
                                                    <option
                                                        key={session.generation_id}
                                                        value={session.generation_id}
                                                    >
                                                        {formatSessionOption(session)}
                                                    </option>
                                                ))}
                                            </select>
                                        </label>
                                    </div>
                                )}

                                <div className="review-summary-bar">
                                    <div className="review-stat-pills">
                                        <span className="stat-pill">
                                            Questions: <strong>{questions.length}</strong>
                                        </span>
                                        <span className="stat-pill">
                                            Total marks: <strong>{totalMarks}</strong>
                                        </span>
                                        {examSubject && (
                                            <span className="stat-pill">
                                                Subject: <strong>{examSubject}</strong>
                                            </span>
                                        )}
                                    </div>
                                    <span className="pill pill-gold">
                                        {examTitle || "Examination Paper"}
                                    </span>
                                </div>

                                {switchingSession ? (
                                    <div className="processing-card" style={{ padding: "40px 24px" }}>
                                        <div className="loader" />
                                        <p style={{ marginTop: "14px" }}>Loading exam session...</p>
                                    </div>
                                ) : questions.length === 0 ? (
                                    <div className="notice-box" style={{ marginBottom: "18px" }}>
                                        This session has no generated questions yet. Choose another
                                        Exam Session above or continue from Step 1 / Step 2 to generate questions.
                                    </div>
                                ) : (
                                    questions.map((question, index) => {
                                        const qMarks = Number(
                                            question.marks || marksPerQuestion || 1
                                        );
                                        return (
                                            <article className="question-card" key={question.question_id || index}>
                                                <div className="question-card-top">
                                                    <h2>Question {index + 1}</h2>
                                                    <div className="badge-group">
                                                        <span className={getTypePillClass(question.type)}>
                                                            {formatTypeLabel(question.type)}
                                                        </span>
                                                        <span className="pill pill-indigo">
                                                            {question.bloomLevel}
                                                        </span>
                                                        <span className="pill pill-gold">
                                                            {qMarks} {qMarks === 1 ? "mark" : "marks"}
                                                        </span>
                                                    </div>
                                                </div>

                                                <label>
                                                    Question text
                                                    <textarea
                                                        className="rq-field-question"
                                                        rows={3}
                                                        value={question.question}
                                                        onChange={e => changeQuestion(index, "question", e.target.value)}
                                                    />
                                                </label>

                                                {["MCQ", "TRUE_FALSE", "STATEMENT_MCQ"].includes(question.type) && (
                                                    <label>
                                                        Options (one per line)
                                                        <textarea
                                                            className="rq-field-options"
                                                            rows={4}
                                                            value={(question.options || []).join("\n")}
                                                            onChange={e => changeQuestion(
                                                                index,
                                                                "options",
                                                                e.target.value.split("\n").map(x => x.trim()).filter(Boolean)
                                                            )}
                                                        />
                                                    </label>
                                                )}

                                                <div className="form-grid">
                                                    <label>
                                                        Correct answer
                                                        <input
                                                            className="rq-field-answer"
                                                            value={question.correctAnswer || ""}
                                                            onChange={e => changeQuestion(index, "correctAnswer", e.target.value)}
                                                        />
                                                    </label>
                                                    <label>
                                                        Bloom level
                                                        <select
                                                            className="rq-field-bloom"
                                                            value={question.bloomLevel}
                                                            onChange={e => changeQuestion(index, "bloomLevel", e.target.value)}
                                                        >
                                                            {BLOOM_FIELDS.map(level => <option key={level}>{level}</option>)}
                                                        </select>
                                                    </label>
                                                </div>

                                                {["FILL_BLANK", "SHORT_ANSWER"].includes(question.type) && (
                                                    <div className="accepted-answers-group">
                                                        <label>
                                                            Accepted answers (comma-separated)
                                                            <input
                                                                className="rq-field-answer"
                                                                value={(question.acceptedAnswers || []).join(", ")}
                                                                onChange={e => changeQuestion(
                                                                    index,
                                                                    "acceptedAnswers",
                                                                    e.target.value.split(",").map(x => x.trim()).filter(Boolean)
                                                                )}
                                                            />
                                                        </label>
                                                        <div className="typo-tolerance-note">
                                                            <span className="pill pill-indigo">Exact Auto-Grading</span>
                                                            <span>
                                                                1 blank per question; include valid spelling/plural variations in Accepted
                                                                answers for exact Google Forms auto-grading.
                                                            </span>
                                                        </div>
                                                    </div>
                                                )}

                                                <div className="question-meta-row">
                                                    <div>
                                                        <strong>Concept:</strong> {question.concept || "Not specified"}
                                                    </div>
                                                    <div>
                                                        <strong>Source:</strong>{" "}
                                                        {question.source
                                                            ? `${(question.source.files || []).join(", ")} · pp. ${(question.source.pages || []).join(", ")}`
                                                            : "Source metadata unavailable"}
                                                    </div>
                                                </div>

                                                <div className="retry-box">
                                                    <label>
                                                        Teacher feedback for single-question retry
                                                        <textarea
                                                            rows={2}
                                                            value={feedback[question.question_id] || ""}
                                                            onChange={e => setFeedback(current => ({
                                                                ...current,
                                                                [question.question_id]: e.target.value
                                                            }))}
                                                            placeholder="Explain what is incorrect or should be improved..."
                                                        />
                                                    </label>

                                                    <button
                                                        type="button"
                                                        className="secondary-button"
                                                        disabled={
                                                            retryingQuestion === question.question_id ||
                                                            (retryCounts[question.question_id] || 0) >= 2 ||
                                                            individualRetryTotal >= 10
                                                        }
                                                        onClick={() => retryOne(question)}
                                                    >
                                                        {retryingQuestion === question.question_id
                                                            ? "Retrying..."
                                                            : "Retry this question"}
                                                    </button>

                                                    {(
                                                        (retryCounts[question.question_id] || 0) > 0 ||
                                                        individualRetryTotal >= 10
                                                    ) && (
                                                        <p className="retry-warning">
                                                            Limit: 2 retries per question; 10 individual retries per paper.
                                                            {(retryCounts[question.question_id] || 0) >= 2
                                                                ? " This question has no retries remaining."
                                                                : ` ${2 - (retryCounts[question.question_id] || 0)} question retries remaining.`}
                                                            {individualRetryTotal >= 10
                                                                ? " The paper has no individual retries remaining."
                                                                : ""}
                                                        </p>
                                                    )}
                                                </div>
                                            </article>
                                        );
                                    })
                                )}

                                {questions.length > 0 && (
                                    <div className="paper-retry-card">
                                        <h2>Retry the entire paper</h2>
                                        <p className="retry-warning">
                                            You can regenerate the entire paper once using your cached selected material.
                                        </p>
                                        <textarea
                                            rows={3}
                                            value={paperFeedback}
                                            onChange={e => setPaperFeedback(e.target.value)}
                                            placeholder="Optional feedback for the complete paper..."
                                        />
                                        <button
                                            type="button"
                                            className="secondary-button"
                                            disabled={paperRetryCount >= 1 || retryingPaper}
                                            onClick={retryWholePaper}
                                        >
                                            {retryingPaper ? "Regenerating paper..." : "Retry entire paper once"}
                                        </button>
                                        {paperRetryCount >= 1 && (
                                            <p className="retry-warning">
                                                The whole-paper retry limit has been reached. No further paper retries are available.
                                            </p>
                                        )}
                                    </div>
                                )}

                                {error && <div className="error-box" role="alert">{error}</div>}
                                {notice && <div className="notice-box">{notice}</div>}

                                <div className="workflow-actions">
                                    <button
                                        type="button"
                                        className="secondary-button"
                                        onClick={() => navigate("/select-concepts")}
                                    >
                                        Back to concept selection
                                    </button>
                                    <button
                                        type="button"
                                        className="btn-danger-solid"
                                        onClick={handleDeleteSession}
                                        disabled={!generationId || deleting}
                                    >
                                        {deleting ? "Deleting..." : "Delete Exam"}
                                    </button>
                                    <button
                                        type="button"
                                        className="primary-button"
                                        onClick={continueToPublish}
                                        disabled={!questions.length || deleting}
                                    >
                                        Continue to Publish (Step 4)
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            </main>
        </div>
    );
}
