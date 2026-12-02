export const SUBJECTS_STORAGE_KEY = "aaes_subjects_v1";
export const PUBLISHED_EXAMS_STORAGE_KEY = "aaes_published_exams_v1";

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
