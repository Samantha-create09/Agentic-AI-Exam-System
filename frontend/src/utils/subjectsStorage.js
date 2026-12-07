export const SUBJECTS_STORAGE_KEY = "aaes_subjects_v1";
export const PUBLISHED_EXAMS_STORAGE_KEY = "aaes_published_exams_v1";
export const GRADE_SHEETS_CACHE_KEY = "aaes_grade_sheets_v1";
export const PUBLISHED_GEN_IDS_KEY = "aaes_published_generation_ids_v1";
export const TEACHER_NAME_KEY = "aaes_teacher_name";

export function loadPublishedGenerationIds() {
  try {
    const raw = localStorage.getItem(PUBLISHED_GEN_IDS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function markGenerationIdPublished(generationId) {
  const clean = String(generationId || "").trim();
  if (!clean) return;
  const current = loadPublishedGenerationIds();
  if (!current.includes(clean)) {
    localStorage.setItem(PUBLISHED_GEN_IDS_KEY, JSON.stringify([clean, ...current]));
  }
}

export function extractFormId(exam) {
  if (exam?.formId) return String(exam.formId).trim();
  for (const key of ["editUrl", "formUrl"]) {
    const val = String(exam?.[key] || "");
    const match = val.match(/\/forms\/d\/(?!e\/)([a-zA-Z0-9_-]+)/);
    if (match) return match[1];
  }
  return "";
}

export function normalizeExamKey(exam) {
  const fid = extractFormId(exam);
  if (fid) return `id:${fid}`;
  if (exam?.formUrl) return `url:${String(exam.formUrl).trim()}`;
  const title = String(exam?.title || exam?.formTitle || "")
    .trim()
    .toLowerCase();
  return title ? `title:${title}` : "";
}

export function loadTeacherName() {
  try {
    return (localStorage.getItem(TEACHER_NAME_KEY) || "").trim();
  } catch {
    return "";
  }
}

export function saveTeacherName(name) {
  const clean = String(name || "").trim();
  if (clean) {
    localStorage.setItem(TEACHER_NAME_KEY, clean);
  } else {
    localStorage.removeItem(TEACHER_NAME_KEY);
  }
  return clean;
}

export function deriveTeacherNameFromEmail(email) {
  const prefix = String(email || "").split("@")[0].trim();
  if (!prefix) return "";
  return prefix
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

export function loadSubjects() {
  try {
    const raw = localStorage.getItem(SUBJECTS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveSubjects(subjects) {
  localStorage.setItem(SUBJECTS_STORAGE_KEY, JSON.stringify(subjects));
}

export function isSubjectExpired(subject) {
  if (!subject?.expiryDate) return false;
  const parts = String(subject.expiryDate).split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    return false;
  }
  const [year, month, day] = parts;
  const expiry = new Date(year, month - 1, day);
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  return expiry < startOfToday;
}

export function createClientId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function readJsonList(storage, key) {
  try {
    const raw = storage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function loadPublishedExams() {
  const fromLocal = readJsonList(localStorage, PUBLISHED_EXAMS_STORAGE_KEY);
  const fromSession = readJsonList(sessionStorage, "publishedExams");
  let latest = null;
  try {
    const rawLatest = sessionStorage.getItem("publishedForm");
    latest = rawLatest ? JSON.parse(rawLatest) : null;
  } catch {
    latest = null;
  }

  const combined = [
    ...(latest?.formUrl ? [latest] : []),
    ...fromSession,
    ...fromLocal,
  ];

  const deduped = [];
  const seen = new Set();
  for (const exam of combined) {
    if (!exam?.formUrl || seen.has(exam.formUrl)) continue;
    seen.add(exam.formUrl);
    deduped.push(exam);
  }
  return deduped;
}

export function savePublishedExams(exams) {
  const clean = Array.isArray(exams) ? exams : [];
  localStorage.setItem(PUBLISHED_EXAMS_STORAGE_KEY, JSON.stringify(clean));
  sessionStorage.setItem("publishedExams", JSON.stringify(clean));
}

export function loadGradeSheetsCache() {
  try {
    const raw = localStorage.getItem(GRADE_SHEETS_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch {
    return {};
  }
}

export function saveGradeSheetSnapshot(subjectId, gradeSheet, subjectMeta = {}) {
  if (!subjectId || !gradeSheet) return;
  const current = loadGradeSheetsCache();
  const normalizedExams = (gradeSheet.exams || []).map((ex) => {
    const formId = extractFormId(ex);
    return {
      formId,
      examKey: normalizeExamKey(ex),
      formUrl: String(ex.formUrl || "").trim(),
      editUrl: String(ex.editUrl || "").trim(),
      title: String(ex.title || "").trim(),
      totalMarks: Number(ex.totalMarks || 1),
      publishedAt: ex.publishedAt || "",
      submissionsCount: Number(ex.submissionsCount || 0),
      responseTimestamps: Array.isArray(ex.responseTimestamps)
        ? ex.responseTimestamps
        : [],
    };
  });

  const normalizedRows = (gradeSheet.rows || []).map((row) => ({
    rollNo: String(row.rollNo || "").trim(),
    name: String(row.name || "").trim(),
    email: String(row.email || "").trim().toLowerCase(),
    unlisted: Boolean(row.unlisted),
    scores: Array.isArray(row.scores) ? row.scores : [],
    total: row.total ?? null,
    percentage: row.percentage ?? null,
  }));

  // Canonical submission map keyed by examKey / formId / formUrl / normalized title -> email -> record
  const submissionsByExam = {};
  normalizedExams.forEach((ex, idx) => {
    const examBucket = {};
    for (const row of normalizedRows) {
      if (!row.email) continue;
      const score = idx < row.scores.length ? row.scores[idx] : null;
      if (score !== null && score !== undefined) {
        examBucket[row.email] = {
          score,
          totalMarks: ex.totalMarks,
          name: row.name,
          rollNo: row.rollNo,
          unlisted: row.unlisted,
        };
      }
    }
    const keys = [
      ex.examKey,
      ex.formId ? `id:${ex.formId}` : "",
      ex.formUrl ? `url:${ex.formUrl}` : "",
      ex.title ? `title:${ex.title.toLowerCase()}` : "",
    ].filter(Boolean);
    for (const key of keys) {
      submissionsByExam[key] = examBucket;
    }
  });

  current[subjectId] = {
    subjectId,
    subjectKey: gradeSheet.subjectKey || "",
    subjectName: String(subjectMeta.name || "").trim(),
    courseCode: String(subjectMeta.courseCode || "").trim(),
    syncedAt: gradeSheet.syncedAt || new Date().toISOString(),
    summary: gradeSheet.summary || {},
    exams: normalizedExams,
    rows: normalizedRows,
    submissionsByExam,
  };
  localStorage.setItem(GRADE_SHEETS_CACHE_KEY, JSON.stringify(current));
}

export function findGradeSheetForSubject(gradeSheetsCache, subject) {
  if (!gradeSheetsCache || !subject) return null;
  if (gradeSheetsCache[subject.id]) return gradeSheetsCache[subject.id];
  const entries = Object.values(gradeSheetsCache);
  return (
    entries.find(
      (snap) =>
        (snap?.subjectId && snap.subjectId === subject.id) ||
        (snap?.subjectName &&
          subject.name &&
          snap.subjectName.trim().toLowerCase() === subject.name.trim().toLowerCase() &&
          (!snap.courseCode ||
            !subject.courseCode ||
            snap.courseCode.trim().toLowerCase() ===
              subject.courseCode.trim().toLowerCase()))
    ) || null
  );
}
