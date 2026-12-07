import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import WorkflowStepper from "../components/WorkflowStepper";
import { isSubjectExpired, loadSubjects } from "../utils/subjectsStorage";

const API_URL = "http://localhost:5000";

const typeFields = [
    { key: "mcq_count", label: "Regular MCQ" },
    { key: "true_false_count", label: "True / False (Simple)" },
    { key: "statement_mcq_count", label: "Statement True/False MCQ" },
    {
        key: "fill_blank_count",
        label: "Fill in the Blank",
        note: "1 blank per question; include valid spelling/plural variations in Accepted answers for exact Google Forms auto-grading."
    },
    {
        key: "short_answer_count",
        label: "Short Answer",
        note: "Objective mode: expects concise 1–5 word answers; longer answers require teacher review"
    }
];

const bloomFields = [
    ["remember_count", "Remember"],
    ["understand_count", "Understand"],
    ["apply_count", "Apply"],
    ["analyze_count", "Analyze"],
    ["evaluate_count", "Evaluate"],
    ["create_count", "Create"]
];

const initial = {
    mcq_count: 1,
    true_false_count: 1,
    statement_mcq_count: 1,
    fill_blank_count: 1,
    short_answer_count: 0,
    difficulty: "Medium",
    marks_per_question: 1,
    special_instructions: "",
    remember_count: 1,
    understand_count: 1,
    apply_count: 1,
    analyze_count: 1,
    evaluate_count: 0,
    create_count: 0
};

async function readResponse(response) {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        let message = data.message || data.detail || "Request failed.";
        if (data.error === "GEMINI_QUOTA_EXHAUSTED" && data.retry_at) {
            const date = new Date(data.retry_at);
            if (!Number.isNaN(date.getTime())) {
                message = `Gemini quota exhausted. Estimated retry time: ${date.toLocaleString()}.`;
            }
        }
        throw new Error(message);
    }
    return data;
}

export default function GenerateQuestions() {
    const navigate = useNavigate();

    const activeSubjects = useMemo(
        () => loadSubjects().filter(s => !isSubjectExpired(s)),
        []
    );

    const [files, setFiles] = useState([]);
    const [values, setValues] = useState(initial);
    const [title, setTitle] = useState("");
    const [selectedSubjectId, setSelectedSubjectId] = useState(() => {
        const storedId = sessionStorage.getItem("examSubjectId");
        const storedName = sessionStorage.getItem("examSubject");
        const matched =
            activeSubjects.find(s => s.id === storedId) ||
            activeSubjects.find(s => s.name === storedName);
        return matched ? matched.id : (activeSubjects[0]?.id || "");
    });
    const [confirmSubject, setConfirmSubject] = useState("");
    const [dragging, setDragging] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");

    const selectedSubject = useMemo(
        () => activeSubjects.find(s => s.id === selectedSubjectId) || null,
        [activeSubjects, selectedSubjectId]
    );

    const isSubjectConfirmed = Boolean(
        selectedSubject && confirmSubject.trim() === selectedSubject.name.trim()
    );
    const hasSubjectMismatch = Boolean(
        selectedSubject && confirmSubject.trim() && !isSubjectConfirmed
    );
    const hasInvalidTwoMarkDifficulty =
        Number(values.marks_per_question) === 2 && values.difficulty === "Low";

    const totalQuestions = useMemo(
        () => typeFields.reduce((sum, field) => sum + Number(values[field.key]), 0),
        [values]
    );
    const totalBloom = useMemo(
        () => bloomFields.reduce((sum, [key]) => sum + Number(values[key]), 0),
        [values]
    );

    function update(key, value) {
        setValues(current => ({ ...current, [key]: value }));
    }

    function processFiles(chosenList) {
        setError("");
        const merged = [...files];

        for (const file of chosenList) {
            if (!file.name.toLowerCase().endsWith(".pdf")) {
                setError(`${file.name} is not a PDF.`);
                return;
            }
            if (file.size > 25 * 1024 * 1024) {
                setError(`${file.name} exceeds 25 MB.`);
                return;
            }
            if (!merged.some(f => f.name === file.name && f.size === file.size)) {
                merged.push(file);
            }
        }

        if (merged.length > 5) {
            setError("You can upload a maximum of 5 PDFs.");
            return;
        }
        if (merged.reduce((sum, f) => sum + f.size, 0) > 100 * 1024 * 1024) {
            setError("Combined PDF size cannot exceed 100 MB.");
            return;
        }
        setFiles(merged);
    }

    function selectFiles(event) {
        processFiles(Array.from(event.target.files || []));
        event.target.value = "";
    }

    function handleDrop(event) {
        event.preventDefault();
        setDragging(false);
        processFiles(Array.from(event.dataTransfer?.files || []));
    }

    async function analyse(event) {
        event.preventDefault();
        setError("");

        if (!title.trim()) return setError("Enter an exam title.");
        if (!selectedSubject) return setError("Add and select an active subject first.");
        if (!isSubjectConfirmed) {
            return setError("Re-type the exact selected subject name to confirm.");
        }
        if (!files.length) return setError("Upload at least one PDF.");
        if (totalQuestions < 1) return setError("Select at least one question.");
        if (hasInvalidTwoMarkDifficulty) {
            return setError("2-mark questions require Medium or High difficulty. Please increase difficulty to Medium or High.");
        }
        if (totalBloom !== totalQuestions) {
            return setError(`Bloom total (${totalBloom}) must equal question total (${totalQuestions}).`);
        }

        setLoading(true);
        try {
            const form = new FormData();
            files.forEach(file => form.append("files", file));
            form.append("exam_title", title.trim());
            form.append("subject_name", selectedSubject.name);

            const response = await fetch(`${API_URL}/api/analyze-material`, {
                method: "POST",
                body: form
            });
            const data = await readResponse(response);

            if (!data.generation_id || !data.conceptGraph) {
                throw new Error("Material analysis response is incomplete.");
            }

            sessionStorage.setItem("generationId", data.generation_id);
            sessionStorage.setItem("conceptGraph", JSON.stringify(data.conceptGraph));
            sessionStorage.setItem("generationSettings", JSON.stringify(values));
            sessionStorage.setItem("examTitle", title.trim());
            sessionStorage.setItem("examSubject", selectedSubject.name);
            sessionStorage.setItem("examSubjectId", selectedSubject.id);
            sessionStorage.setItem("sourceFiles", JSON.stringify(data.sourceFiles || []));

            navigate("/select-concepts");
        } catch (err) {
            setError(err.message || "Material analysis failed.");
        } finally {
            setLoading(false);
        }
    }

    return (
        <div className="app-layout">
            <Sidebar />

            <main className="main-content">
                <div className="topbar">
                    <div className="topbar-title">Create Exam</div>

                    <div className="user-area">
                        <strong>Teacher</strong>
                        <div className="avatar">T</div>
                    </div>
                </div>

                <div className="content">
                    <WorkflowStepper currentStep={1} />

                    <div className="workflow-page generate-page">
                        <header className="workflow-header">
                            <div>
                                <p className="eyebrow">Step 1 of 4</p>
                                <h1>Configure &amp; Upload Material</h1>
                                <p className="workflow-step">
                                    Select a verified class subject, upload digital PDFs, and configure your blueprint.
                                </p>
                            </div>
                        </header>

                        <div className="workflow-card">
                            <form onSubmit={analyse}>
                                <section>
                                    <div className="section-title-row">
                                        <span className="section-number">01</span>
                                        <h2>Exam details &amp; subject confirmation</h2>
                                    </div>

                                    {activeSubjects.length === 0 ? (
                                        <div className="notice-box" style={{ marginTop: 0 }}>
                                            <p style={{ margin: "0 0 12px" }}>
                                                No active (non-expired) subjects are registered yet. Add a subject
                                                before creating an exam.
                                            </p>
                                            <Link to="/add-subject" className="primary-button">
                                                Add a Subject first
                                            </Link>
                                        </div>
                                    ) : (
                                        <>
                                            <div className="form-grid" style={{ marginBottom: "18px" }}>
                                                <label>
                                                    Exam title
                                                    <input
                                                        placeholder="e.g. Unit 3 Middleware Assessment"
                                                        value={title}
                                                        onChange={e => setTitle(e.target.value)}
                                                        required
                                                    />
                                                </label>
                                                <label>
                                                    Active subject
                                                    <select
                                                        value={selectedSubjectId}
                                                        onChange={e => {
                                                            setSelectedSubjectId(e.target.value);
                                                            setConfirmSubject("");
                                                        }}
                                                    >
                                                        {activeSubjects.map(subj => (
                                                            <option key={subj.id} value={subj.id}>
                                                                {subj.name} ({subj.courseCode})
                                                            </option>
                                                        ))}
                                                    </select>
                                                </label>
                                            </div>

                                            <div className="subject-confirm-box">
                                                <label>
                                                    Confirm Subject Name
                                                    <input
                                                        placeholder={
                                                            selectedSubject
                                                                ? `Type "${selectedSubject.name}" to confirm`
                                                                : "Re-type exact subject name"
                                                        }
                                                        value={confirmSubject}
                                                        onChange={e => setConfirmSubject(e.target.value)}
                                                    />
                                                </label>
                                                <p className="subject-confirm-warning">
                                                    Warning: Re-type the exact subject name to confirm. Selecting the wrong
                                                    subject will assign this exam to the wrong class.
                                                </p>
                                                {isSubjectConfirmed && (
                                                    <div className="match-badge" style={{ marginTop: "8px" }}>
                                                        ✓ Exact subject name confirmed
                                                    </div>
                                                )}
                                                {hasSubjectMismatch && (
                                                    <div className="field-error" style={{ marginTop: "8px" }}>
                                                        Subject confirmation does not match &ldquo;{selectedSubject?.name}&rdquo;.
                                                    </div>
                                                )}
                                            </div>
                                        </>
                                    )}
                                </section>

                                <section>
                                    <div className="section-title-row">
                                        <span className="section-number">02</span>
                                        <h2>Study material</h2>
                                    </div>

                                    <label
                                        className={`upload-dropzone${dragging ? " dragging" : ""}`}
                                        onDragOver={e => {
                                            e.preventDefault();
                                            setDragging(true);
                                        }}
                                        onDragLeave={() => setDragging(false)}
                                        onDrop={handleDrop}
                                    >
                                        <span className="upload-dropzone-icon" aria-hidden="true">
                                            <svg
                                                width="22"
                                                height="22"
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
                                        <strong>Drop PDF files here or click to browse</strong>
                                        <span className="upload-limit-warning">
                                            PDF only · Maximum 5 files · 25 MB each · 100 MB combined
                                        </span>
                                        <span className="upload-ocr-warning">
                                            Do not upload handwritten or scanned image PDFs — only digital text-based PDFs are supported.
                                        </span>
                                        <input
                                            type="file"
                                            accept=".pdf,application/pdf"
                                            multiple
                                            onChange={selectFiles}
                                        />
                                    </label>

                                    {files.map((file, index) => (
                                        <div className="selected-file" key={`${file.name}-${index}`}>
                                            <div className="selected-file-meta">
                                                <svg
                                                    width="18"
                                                    height="18"
                                                    viewBox="0 0 24 24"
                                                    fill="none"
                                                    stroke="#3B49DF"
                                                    strokeWidth="1.75"
                                                    strokeLinecap="round"
                                                    strokeLinejoin="round"
                                                    aria-hidden="true"
                                                >
                                                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                                                    <polyline points="14 2 14 8 20 8" />
                                                </svg>
                                                <span>
                                                    {file.name} · {(file.size / 1048576).toFixed(2)} MB
                                                </span>
                                            </div>
                                            <button
                                                type="button"
                                                className="secondary-button"
                                                onClick={() =>
                                                    setFiles(current => current.filter((_, i) => i !== index))
                                                }
                                            >
                                                Remove
                                            </button>
                                        </div>
                                    ))}

                                    <div className="special-instructions-block">
                                        <label>
                                            Special Instructions (optional)
                                            <textarea
                                                rows={3}
                                                placeholder="e.g., Focus on architecture and real-world use cases; avoid trivial acronym definitions; keep questions conceptual."
                                                value={values.special_instructions}
                                                onChange={e => update("special_instructions", e.target.value)}
                                            />
                                        </label>
                                    </div>
                                </section>

                                <section>
                                    <div className="section-title-row">
                                        <span className="section-number">03</span>
                                        <h2>Question types</h2>
                                    </div>
                                    <div className="count-grid">
                                        {typeFields.map(field => (
                                            <label key={field.key} className="question-type-field">
                                                <span>{field.label}</span>
                                                <select
                                                    value={values[field.key]}
                                                    onChange={e => update(field.key, Number(e.target.value))}
                                                >
                                                    {Array.from({ length: 51 }, (_, n) => (
                                                        <option value={n} key={n}>
                                                            {n}
                                                        </option>
                                                    ))}
                                                </select>
                                                {field.note && (
                                                    <small className="field-helper-note">{field.note}</small>
                                                )}
                                            </label>
                                        ))}
                                    </div>
                                    <div className="total-line">
                                        <span>
                                            Total questions ({Number(values.marks_per_question) || 1}{" "}
                                            {Number(values.marks_per_question) === 2 ? "marks" : "mark"} each)
                                        </span>
                                        <strong>{totalQuestions}</strong>
                                    </div>
                                </section>

                                <section>
                                    <div className="section-title-row">
                                        <span className="section-number">04</span>
                                        <h2>Difficulty &amp; marking</h2>
                                    </div>
                                    <div className="form-grid">
                                        <label>
                                            Target difficulty level
                                            <select
                                                value={values.difficulty}
                                                onChange={e => update("difficulty", e.target.value)}
                                            >
                                                <option>Low</option>
                                                <option>Medium</option>
                                                <option>High</option>
                                            </select>
                                        </label>
                                        <label>
                                            Marks per question
                                            <select
                                                value={values.marks_per_question}
                                                onChange={e => update("marks_per_question", Number(e.target.value))}
                                            >
                                                <option value={1}>1 mark</option>
                                                <option value={2}>2 marks</option>
                                            </select>
                                        </label>
                                    </div>
                                    {hasInvalidTwoMarkDifficulty && (
                                        <div className="error-box" role="alert">
                                            2-mark questions require Medium or High difficulty. Please increase difficulty to Medium or High.
                                        </div>
                                    )}
                                </section>

                                <section>
                                    <div className="section-title-row">
                                        <span className="section-number">05</span>
                                        <h2>Bloom&apos;s Taxonomy distribution</h2>
                                    </div>
                                    <div className="count-grid bloom-grid">
                                        {bloomFields.map(([key, label]) => (
                                            <label key={key}>
                                                {label}
                                                <select
                                                    value={values[key]}
                                                    onChange={e => update(key, Number(e.target.value))}
                                                >
                                                    {Array.from({ length: 51 }, (_, n) => (
                                                        <option value={n} key={n}>
                                                            {n}
                                                        </option>
                                                    ))}
                                                </select>
                                            </label>
                                        ))}
                                    </div>
                                    <div className={totalBloom === totalQuestions ? "match-badge" : "field-error"}>
                                        Bloom total: {totalBloom} / {totalQuestions}
                                    </div>
                                </section>

                                {error && (
                                    <div className="error-box" role="alert">
                                        {error}
                                    </div>
                                )}

                                <div className="workflow-actions">
                                    <span />
                                    <button
                                        className="primary-button"
                                        type="submit"
                                        disabled={
                                            loading ||
                                            activeSubjects.length === 0 ||
                                            !isSubjectConfirmed ||
                                            hasInvalidTwoMarkDifficulty
                                        }
                                    >
                                        {loading
                                            ? "Analysing uploaded material..."
                                            : "Analyse material and continue"}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                </div>
            </main>
        </div>
    );
}
