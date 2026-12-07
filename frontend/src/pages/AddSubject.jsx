import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import {
  createClientId,
  isSubjectExpired,
  loadSubjects,
  saveSubjects,
} from "../utils/subjectsStorage";

const SUBJECTS_PER_PAGE = 6;

const INITIAL_SUBJECT_FORM = {
  name: "",
  courseCode: "",
  degree: "",
  academicYear: "2026–2027",
  expiryDate: "",
};

function sortSubjectsNewestFirst(list) {
  return [...(list || [])].sort((a, b) => {
    const aTime = a?.createdAt ? Date.parse(a.createdAt) : 0;
    const bTime = b?.createdAt ? Date.parse(b.createdAt) : 0;
    if (!Number.isNaN(bTime) && !Number.isNaN(aTime) && bTime !== aTime) {
      return bTime - aTime;
    }
    return String(b?.createdAt || "").localeCompare(String(a?.createdAt || ""));
  });
}

function AddSubject() {
  const location = useLocation();
  const [subjects, setSubjects] = useState(() =>
    sortSubjectsNewestFirst(loadSubjects())
  );
  const [subjectForm, setSubjectForm] = useState(INITIAL_SUBJECT_FORM);
  const [visibleCount, setVisibleCount] = useState(SUBJECTS_PER_PAGE);
  const [subjectError, setSubjectError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const acceptEmail = (params.get("accept") || "").trim().toLowerCase();
    const acceptSubject = (params.get("subject") || "").trim().toLowerCase();
    if (!acceptEmail) return;

    let updated = false;
    const next = loadSubjects().map((subj) => {
      if (acceptSubject && subj.name.trim().toLowerCase() !== acceptSubject) {
        return subj;
      }
      const nextStudents = (subj.students || []).map((st) => {
        if (st.email.toLowerCase() === acceptEmail && st.status !== "Accepted") {
          updated = true;
          return { ...st, status: "Accepted" };
        }
        return st;
      });
      return { ...subj, students: nextStudents };
    });

    if (updated) {
      const sorted = sortSubjectsNewestFirst(next);
      setSubjects(sorted);
      saveSubjects(sorted);
      setNotice(`Enrollment confirmed for ${acceptEmail}.`);
    }
  }, [location.search]);

  const sortedSubjects = useMemo(
    () => sortSubjectsNewestFirst(subjects),
    [subjects]
  );

  const visibleSubjects = useMemo(
    () => sortedSubjects.slice(0, visibleCount),
    [sortedSubjects, visibleCount]
  );

  const hasMoreSubjects = visibleCount < sortedSubjects.length;

  function persistSubjects(next) {
    const sorted = sortSubjectsNewestFirst(next);
    setSubjects(sorted);
    saveSubjects(sorted);
  }

  function handleAddSubject(event) {
    event.preventDefault();
    setSubjectError("");
    setNotice("");

    const name = subjectForm.name.trim();
    const courseCode = subjectForm.courseCode.trim();
    const degree = subjectForm.degree.trim();
    const academicYear = subjectForm.academicYear.trim();
    const expiryDate = subjectForm.expiryDate;

    if (!name || !courseCode || !degree || !academicYear || !expiryDate) {
      setSubjectError("Fill in all subject fields including the expiry date.");
      return;
    }

    if (
      subjects.some(
        (s) =>
          s.name.trim().toLowerCase() === name.toLowerCase() &&
          s.courseCode.trim().toLowerCase() === courseCode.toLowerCase()
      )
    ) {
      setSubjectError("A subject with this name and course code already exists.");
      return;
    }

    const created = {
      id: createClientId(),
      name,
      courseCode,
      degree,
      academicYear,
      expiryDate,
      students: [],
      createdAt: new Date().toISOString(),
    };

    persistSubjects([created, ...subjects]);
    setSubjectForm(INITIAL_SUBJECT_FORM);
    setVisibleCount((count) => Math.max(SUBJECTS_PER_PAGE, count));
    setNotice(`Subject "${name}" added.`);
  }

  function handleDeleteSubject(subjectId) {
    setSubjectError("");
    setNotice("");
    const confirmed = window.confirm(
      "Are you sure you want to delete this subject and its enrolled students?"
    );
    if (!confirmed) return;

    const target = subjects.find((s) => s.id === subjectId);
    const next = subjects.filter((s) => s.id !== subjectId);
    persistSubjects(next);
    if (target) {
      setNotice(`Subject "${target.name}" removed.`);
    }
  }

  return (
    <div className="app-layout">
      <Sidebar />

      <main className="main-content">
        <div className="topbar">
          <div className="topbar-title">Add Subject</div>

          <div className="user-area">
            <strong>Teacher</strong>
            <div className="avatar">T</div>
          </div>
        </div>

        <div className="content dashboard-home">
          <section className="page-heading">
            <p className="dashboard-eyebrow">Class Management</p>
            <h1>Subjects</h1>
            <p>
              Register courses with degree details and expiry dates, or remove outdated subjects
              before enrolling students.
            </p>
          </section>

          {notice && (
            <div className="notice-box" style={{ marginTop: 0, marginBottom: "20px" }}>
              {notice}
            </div>
          )}

          <div className="add-subject-grid">
            <section className="workflow-card subject-panel-card">
              <div className="section-title-row">
                <span className="section-number">01</span>
                <h2>Add a New Subject</h2>
              </div>

              <form onSubmit={handleAddSubject} className="subject-panel-form">
                <div className="form-grid">
                  <label>
                    Subject Name
                    <input
                      placeholder="e.g. Distributed Computing"
                      value={subjectForm.name}
                      onChange={(e) =>
                        setSubjectForm((c) => ({ ...c, name: e.target.value }))
                      }
                      required
                    />
                  </label>

                  <label>
                    Course Code
                    <input
                      placeholder="e.g. CS-501"
                      value={subjectForm.courseCode}
                      onChange={(e) =>
                        setSubjectForm((c) => ({ ...c, courseCode: e.target.value }))
                      }
                      required
                    />
                  </label>

                  <label>
                    Degree
                    <input
                      placeholder="e.g. M.Sc. Computer Science"
                      value={subjectForm.degree}
                      onChange={(e) =>
                        setSubjectForm((c) => ({ ...c, degree: e.target.value }))
                      }
                      required
                    />
                  </label>

                  <label>
                    Academic Year
                    <input
                      placeholder="e.g. 2026–2027"
                      value={subjectForm.academicYear}
                      onChange={(e) =>
                        setSubjectForm((c) => ({
                          ...c,
                          academicYear: e.target.value,
                        }))
                      }
                      required
                    />
                  </label>

                  <label className="full-span-field">
                    Course Expiry Date
                    <input
                      type="date"
                      value={subjectForm.expiryDate}
                      onChange={(e) =>
                        setSubjectForm((c) => ({ ...c, expiryDate: e.target.value }))
                      }
                      required
                    />
                  </label>
                </div>

                {subjectError && (
                  <div className="error-box" role="alert">
                    {subjectError}
                  </div>
                )}

                <div className="workflow-actions subject-panel-actions">
                  <Link to="/add-student" className="secondary-button">
                    Manage Students
                  </Link>
                  <button type="submit" className="primary-button">
                    Add Subject
                  </button>
                </div>
              </form>
            </section>

            <section className="workflow-card subject-panel-card">
              <div className="section-title-row">
                <span className="section-number">02</span>
                <h2>Your Subjects ({sortedSubjects.length})</h2>
              </div>

              {sortedSubjects.length === 0 ? (
                <div className="dashboard-empty">
                  <h3>No subjects added yet</h3>
                  <p>
                    Create your first subject using the form to start enrolling students
                    and generating class exams.
                  </p>
                </div>
              ) : (
                <>
                  <div className="subject-list">
                    {visibleSubjects.map((subject) => {
                      const expired = isSubjectExpired(subject);
                      return (
                        <article className="subject-item-card" key={subject.id}>
                          <div className="subject-item-top">
                            <strong>{subject.name}</strong>
                            <span className={expired ? "pill pill-coral" : "pill pill-teal"}>
                              {expired ? "Expired" : "Active"}
                            </span>
                          </div>
                          <div className="subject-item-meta">
                            <span>{subject.courseCode}</span>
                            <span>{subject.degree}</span>
                            <span>{subject.academicYear}</span>
                          </div>
                          <div className="subject-item-footer">
                            <span>Expires: {subject.expiryDate}</span>
                            <span>{(subject.students || []).length} students</span>
                          </div>
                          <div className="subject-item-actions">
                            <Link
                              to={`/add-student?subjectId=${encodeURIComponent(subject.id)}`}
                              className="secondary-button table-action-btn"
                            >
                              Enroll Students
                            </Link>
                            <button
                              type="button"
                              className="btn-danger-soft table-action-btn"
                              onClick={() => handleDeleteSubject(subject.id)}
                            >
                              Remove
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>

                  {hasMoreSubjects && (
                    <div className="load-more-row">
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() =>
                          setVisibleCount((count) => count + SUBJECTS_PER_PAGE)
                        }
                      >
                        Load more ({sortedSubjects.length - visibleSubjects.length} remaining)
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}

export default AddSubject;
