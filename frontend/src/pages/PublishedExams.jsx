import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import {
  loadPublishedExams,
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

function PublishedExams() {
  const [exams, setExams] = useState([]);
  const [visibleCount, setVisibleCount] = useState(EXAMS_PER_PAGE);

  useEffect(() => {
    const list = sortExamsNewestFirst(loadPublishedExams());
    setExams(list);
    savePublishedExams(list);
  }, []);

  const visibleExams = useMemo(
    () => exams.slice(0, visibleCount),
    [exams, visibleCount]
  );

  const hasMoreExams = visibleCount < exams.length;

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
            <p className="dashboard-eyebrow">Exam Archive</p>
            <h1>Published exams</h1>
            <p>
              Open student quiz links, launch Google Form editors, or inspect publication
              history sorted newest first.
            </p>
          </section>

          <section className="dashboard-section">
            <div className="dashboard-section-heading">
              <div>
                <h2>Your Google Forms</h2>
                <p>
                  Showing {visibleExams.length} of {exams.length} saved{" "}
                  {exams.length === 1 ? "exam" : "exams"}
                </p>
              </div>
              <Link to="/publish-exam" className="secondary-button">
                Publish Exam (Step 4)
              </Link>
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
                  After you publish an exam in Step 4, its student and editor links will appear
                  here.
                </p>
                <Link to="/generate-questions" className="dashboard-primary-button">
                  Generate questions
                </Link>
              </div>
            ) : (
              <>
                <div className="published-exam-list">
                  {visibleExams.map((exam, index) => (
                    <article className="published-exam-card" key={exam.formUrl || index}>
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
                            {exam.subjectName ? `${exam.subjectName} · ` : ""}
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

                {hasMoreExams && (
                  <div className="load-more-row">
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => setVisibleCount((count) => count + EXAMS_PER_PAGE)}
                    >
                      Load more ({exams.length - visibleExams.length} remaining)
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
