export const SUBJECTS_STORAGE_KEY = "aaes_subjects_v1";
export const PUBLISHED_EXAMS_STORAGE_KEY = "aaes_published_exams_v1";
export const GRADE_SHEETS_CACHE_KEY = "aaes_grade_sheets_v1";
export const TEACHER_NAME_KEY = "aaes_teacher_name";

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

export function saveGradeSheetSnapshot(subjectId, gradeSheet) {
  if (!subjectId || !gradeSheet) return;
  const current = loadGradeSheetsCache();
  current[subjectId] = {
    syncedAt: gradeSheet.syncedAt || new Date().toISOString(),
    summary: gradeSheet.summary || {},
    exams: (gradeSheet.exams || []).map((ex) => ({
      formId: ex.formId || "",
      formUrl: ex.formUrl || "",
      editUrl: ex.editUrl || "",
      title: ex.title || "",
      totalMarks: ex.totalMarks || 1,
      publishedAt: ex.publishedAt || "",
      submissionsCount: ex.submissionsCount || 0,
      responseTimestamps: Array.isArray(ex.responseTimestamps)
        ? ex.responseTimestamps
        : [],
    })),
    rows: (gradeSheet.rows || []).map((row) => ({
      rollNo: row.rollNo || "",
      name: row.name || "",
      email: row.email || "",
      unlisted: Boolean(row.unlisted),
      scores: Array.isArray(row.scores) ? row.scores : [],
      total: row.total ?? null,
      percentage: row.percentage ?? null,
    })),
  };
  localStorage.setItem(GRADE_SHEETS_CACHE_KEY, JSON.stringify(current));
}
