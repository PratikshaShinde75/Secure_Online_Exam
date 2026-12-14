import 'dotenv/config';
import crypto, { randomInt, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import express from 'express';
import nodemailer from 'nodemailer';
import { fixWebmDuration } from './webm.js';

const scrypt = promisify(scryptCallback);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDirectory = path.join(__dirname, 'data');
const recordingDirectory = path.join(dataDirectory, 'proctoring-recordings');
const recordingRetentionMs = 7 * 24 * 60 * 60 * 1000;
const maximumRecordingBytes = 100 * 1024 * 1024;
const maximumRecordingChunkBytes = 5 * 1024 * 1024;
const examMinutesPerQuestion = 1;
const minimumExamQuestions = 5;
const maximumExamQuestions = 10;
let rtcIceServers = [];
if (process.env.RTC_ICE_SERVERS) {
  try {
    rtcIceServers = JSON.parse(process.env.RTC_ICE_SERVERS);
    if (!Array.isArray(rtcIceServers) || rtcIceServers.some(server =>
      !server || typeof server !== 'object'
      || !(typeof server.urls === 'string' && server.urls.length > 0)
        && !(Array.isArray(server.urls) && server.urls.length > 0 && server.urls.every(url => typeof url === 'string' && url.length > 0))
      || (server.username !== undefined && typeof server.username !== 'string')
      || (server.credential !== undefined && typeof server.credential !== 'string')
    )) throw new Error('RTC_ICE_SERVERS must be a JSON array of ICE server objects.');
  } catch (error) {
    throw new Error(`Invalid RTC_ICE_SERVERS configuration: ${error.message}`);
  }
}
fs.mkdirSync(dataDirectory, { recursive: true });
fs.mkdirSync(recordingDirectory, { recursive: true });

const db = new Database(path.join(dataDirectory, 'examly.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    mobile TEXT NOT NULL DEFAULT '',
    aadhaar_last4 TEXT,
    date_of_birth TEXT NOT NULL DEFAULT '',
    aadhaar_number TEXT,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'student')),
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS questions (
    id TEXT PRIMARY KEY,
    subject TEXT NOT NULL,
    level TEXT NOT NULL CHECK (level IN ('Easy', 'Medium', 'Hard')),
    question_text TEXT NOT NULL,
    options_json TEXT NOT NULL,
    correct_index INTEGER NOT NULL CHECK (correct_index BETWEEN 0 AND 3),
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS exams (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    subject TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('published', 'archived')),
    is_published INTEGER NOT NULL DEFAULT 1,
    version INTEGER NOT NULL DEFAULT 1,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    created_by TEXT NOT NULL REFERENCES users(id),
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS exam_questions (
    exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE RESTRICT,
    position INTEGER NOT NULL,
    PRIMARY KEY (exam_id, question_id),
    UNIQUE (exam_id, position)
  );
  CREATE TABLE IF NOT EXISTS exam_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    exam_id TEXT NOT NULL REFERENCES exams(id),
    question_order_json TEXT NOT NULL,
    answers_json TEXT NOT NULL DEFAULT '{}',
    question_times_json TEXT NOT NULL DEFAULT '{}',
    active_index INTEGER NOT NULL DEFAULT 0,
    question_started_at INTEGER NOT NULL,
    started_at INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active', 'ready', 'submitted')),
    attempt_id TEXT,
    exam_version INTEGER NOT NULL DEFAULT 1,
    student_exited_at INTEGER,
    UNIQUE (id, user_id)
  );
  CREATE TABLE IF NOT EXISTS proctoring_sessions (
    session_id TEXT PRIMARY KEY REFERENCES exam_sessions(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('recording', 'live', 'ended', 'failed')),
    consented_at INTEGER NOT NULL,
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    recording_bytes INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS proctoring_recording_segments (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES proctoring_sessions(session_id) ON DELETE CASCADE,
    recording_bytes INTEGER NOT NULL DEFAULT 0,
    started_at INTEGER NOT NULL,
    ended_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS proctoring_exit_notifications (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES exam_sessions(id) ON DELETE CASCADE,
    student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    exited_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS attempts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    exam_id TEXT NOT NULL REFERENCES exams(id),
    session_id TEXT NOT NULL UNIQUE REFERENCES exam_sessions(id),
    score INTEGER NOT NULL,
    correct_count INTEGER NOT NULL,
    wrong_count INTEGER NOT NULL,
    unanswered_count INTEGER NOT NULL,
    total_questions INTEGER NOT NULL,
    submitted_at INTEGER NOT NULL,
    reviewed_at INTEGER,
    exam_version INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS student_notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('assessment_published', 'result_released')),
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    reference_id TEXT,
    created_at INTEGER NOT NULL,
    read_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS admin_notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('student_registered', 'exam_submitted')),
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    reference_id TEXT,
    created_at INTEGER NOT NULL,
    read_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS attempt_answers (
    attempt_id TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
    question_id TEXT NOT NULL REFERENCES questions(id),
    subject TEXT NOT NULL,
    level TEXT NOT NULL,
    question_text TEXT NOT NULL,
    options_json TEXT NOT NULL,
    correct_index INTEGER NOT NULL,
    selected_index INTEGER,
    is_correct INTEGER NOT NULL CHECK (is_correct IN (0, 1)),
    PRIMARY KEY (attempt_id, question_id)
  );
  CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
  CREATE INDEX IF NOT EXISTS attempts_user ON attempts(user_id, submitted_at);
  CREATE INDEX IF NOT EXISTS exams_status ON exams(status);
  CREATE INDEX IF NOT EXISTS proctoring_exit_notifications_time ON proctoring_exit_notifications(exited_at);
  CREATE INDEX IF NOT EXISTS student_notifications_user_created ON student_notifications(user_id, created_at);
  CREATE INDEX IF NOT EXISTS admin_notifications_user_created ON admin_notifications(user_id, created_at);
  CREATE UNIQUE INDEX IF NOT EXISTS one_open_exam_session ON exam_sessions(user_id, exam_id) WHERE status IN ('active', 'ready');
`);

if (!db.pragma('table_info(exams)').some(column => column.name === 'is_published')) {
  db.exec('ALTER TABLE exams ADD COLUMN is_published INTEGER NOT NULL DEFAULT 1');
  db.exec(`
    UPDATE exams SET is_published = 0
    WHERE id IN (
      SELECT e.id FROM exams e LEFT JOIN exam_questions eq ON eq.exam_id = e.id
      GROUP BY e.id
      HAVING COUNT(eq.question_id) < ${minimumExamQuestions}
        OR COUNT(eq.question_id) > ${maximumExamQuestions}
    )
  `);
}
if (!db.pragma('table_info(exams)').some(column => column.name === 'version')) {
  db.exec('ALTER TABLE exams ADD COLUMN version INTEGER NOT NULL DEFAULT 1');
}
if (!db.pragma('table_info(exams)').some(column => column.name === 'is_deleted')) {
  db.exec('ALTER TABLE exams ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0');
}
if (!db.pragma('table_info(users)').some(column => column.name === 'aadhaar_last4')) {
  db.exec('ALTER TABLE users ADD COLUMN aadhaar_last4 TEXT');
}
if (!db.pragma('table_info(users)').some(column => column.name === 'date_of_birth')) {
  db.exec("ALTER TABLE users ADD COLUMN date_of_birth TEXT NOT NULL DEFAULT ''");
}
if (!db.pragma('table_info(users)').some(column => column.name === 'aadhaar_number')) {
  db.exec('ALTER TABLE users ADD COLUMN aadhaar_number TEXT');
}
if (!db.pragma('table_info(attempts)').some(column => column.name === 'reviewed_at')) {
  db.exec('ALTER TABLE attempts ADD COLUMN reviewed_at INTEGER');
}
if (!db.pragma('table_info(attempts)').some(column => column.name === 'exam_version')) {
  db.exec('ALTER TABLE attempts ADD COLUMN exam_version INTEGER NOT NULL DEFAULT 1');
}
if (!db.pragma('table_info(exam_sessions)').some(column => column.name === 'question_times_json')) {
  db.exec("ALTER TABLE exam_sessions ADD COLUMN question_times_json TEXT NOT NULL DEFAULT '{}'");
}
if (!db.pragma('table_info(exam_sessions)').some(column => column.name === 'exam_version')) {
  db.exec('ALTER TABLE exam_sessions ADD COLUMN exam_version INTEGER NOT NULL DEFAULT 1');
}
if (!db.pragma('table_info(exam_sessions)').some(column => column.name === 'student_exited_at')) {
  db.exec('ALTER TABLE exam_sessions ADD COLUMN student_exited_at INTEGER');
}
if (db.pragma('index_list(attempts)').some(index => index.name === 'attempts_exam_user')) {
  db.exec('DROP INDEX attempts_exam_user');
}
const attemptsVersionIndex = db.pragma('index_list(attempts)').find(index => index.name === 'attempts_exam_version_user');
if (attemptsVersionIndex && attemptsVersionIndex.unique) {
  db.exec('DROP INDEX attempts_exam_version_user');
}
db.exec('CREATE INDEX IF NOT EXISTS attempts_exam_version_user ON attempts(exam_id, user_id, exam_version)');

const app = express();
const port = Number(process.env.PORT || 3001);
const host = '0.0.0.0';
const sessionLifetime = 12 * 60 * 60 * 1000;
const loginFailures = new Map();
const mobileOtpChallenges = new Map();
const verifiedMobileRegistrations = new Map();
const aadhaarOtpChallenges = new Map();
const verifiedAadhaarRegistrations = new Map();
const mobileOtpRequests = new Map();
const mobileOtpIpRequests = new Map();
const emailOtpChallenges = new Map();
const emailOtpRequests = new Map();
const emailOtpIpRequests = new Map();
const proctorConsents = new Map();
const adminPresence = new Map();
const proctorSignals = new Map();
const proctorSignalIds = new Map();
const otpPepper = crypto.randomBytes(32);
const examRemainingSeconds = session => {
  const questionCount = JSON.parse(session.question_order_json).length;
  const durationMs = questionCount * examMinutesPerQuestion * 60 * 1000;
  return Math.ceil(Math.max(0, durationMs - (now() - session.started_at)) / 1000);
};
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function fail(status, message, code) {
  throw new HttpError(status, message, code);
}

function now() {
  return Date.now();
}

function userView(user) {
  return { id: user.id, name: user.name, email: user.email, mobile: user.mobile, role: user.role };
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function passwordIsStrong(password) {
  return typeof password === 'string'
    && password.length >= 8
    && password.length <= 128
    && /[a-z]/.test(password)
    && /[A-Z]/.test(password)
    && /\d/.test(password)
    && /[^A-Za-z0-9]/.test(password);
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = await scrypt(password, salt, 64);
  return `${salt.toString('hex')}:${Buffer.from(derived).toString('hex')}`;
}

async function verifyPassword(password, storedHash) {
  const [saltHex, hashHex] = storedHash.split(':');
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = Buffer.from(await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length));
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function cookieValue(req) {
  const cookies = req.headers.cookie || '';
  const entry = cookies.split(';').map(value => value.trim()).find(value => value.startsWith('examly_session='));
  return entry ? entry.slice('examly_session='.length) : '';
}

function issueSession(user, res) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = now() + sessionLifetime;
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now());
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(hashToken(token), user.id, expiresAt);
  res.cookie('examly_session', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: sessionLifetime,
  });
}

function currentUser(req) {
  const token = cookieValue(req);
  if (!token) return null;
  const row = db.prepare(`
    SELECT u.id, u.name, u.email, u.mobile, u.role
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?
  `).get(hashToken(token), now());
  return row || null;
}

function requireAuth(req, res, next) {
  const user = currentUser(req);
  if (!user) return next(new HttpError(401, 'Please sign in again.'));
  req.user = user;
  next();
}

function requireRole(role) {
  return (req, res, next) => {
    if (!req.user || req.user.role !== role) return next(new HttpError(403, 'You do not have permission to do that.'));
    next();
  };
}

function adminIsAvailable(userId) {
  const presence = adminPresence.get(userId);
  return Boolean(presence?.available && presence.lastSeen > now() - 15000);
}

function anyAdminIsAvailable() {
  return [...adminPresence.keys()].some(adminIsAvailable);
}

function getProctoringParticipant(sessionId) {
  return db.prepare(`
    SELECT es.user_id AS studentId, es.status AS examStatus, ps.status AS proctorStatus
    FROM exam_sessions es JOIN proctoring_sessions ps ON ps.session_id = es.id
    WHERE es.id = ?
  `).get(sessionId);
}

function updateProctoringMode(sessionId, status) {
  db.prepare('UPDATE proctoring_sessions SET status = ?, updated_at = ? WHERE session_id = ?')
    .run(status, now(), sessionId);
}

async function repairRecordingDuration(recordingPath, durationMs) {
  const original = await fs.promises.readFile(recordingPath);
  const corrected = fixWebmDuration(original, Math.max(1, durationMs));
  if (corrected.equals(original)) return;

  const temporaryPath = `${recordingPath}.${randomUUID()}.tmp`;
  try {
    await fs.promises.writeFile(temporaryPath, corrected, { flag: 'wx' });
    await fs.promises.rename(temporaryPath, recordingPath);
  } finally {
    try {
      await fs.promises.unlink(temporaryPath);
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('Unable to remove temporary recording file:', error);
    }
  }
}

function requireActiveMonitoring(sessionId) {
  const monitoring = db.prepare(`
    SELECT status, updated_at AS updatedAt
    FROM proctoring_sessions WHERE session_id = ?
  `).get(sessionId);
  if (!monitoring || !['recording', 'live'].includes(monitoring.status)
    || monitoring.updatedAt < now() - 15000
    || (monitoring.status === 'recording' && anyAdminIsAvailable())) {
    fail(409, 'Camera monitoring is unavailable. Reconnect before continuing.', 'PROCTORING_REQUIRED');
  }
}

function cleanEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function validateAccount({ name, email, password, mobile = '' }) {
  if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 100) {
    fail(400, 'Enter a name between 2 and 100 characters.');
  }
  if (!/^[^\s@]+@[^\s@]+$/.test(cleanEmail(email))) fail(400, 'Enter a valid email address containing @.');
  if (!passwordIsStrong(password)) fail(400, 'Password must be at least 8 characters and include uppercase and lowercase letters, a number, and a symbol.');
  if (typeof mobile !== 'string' || mobile.length > 30) fail(400, 'Enter a valid mobile number.');
}

function validateVerifiedRegistration(payload) {
  validateAccount(payload);
  if (typeof payload.mobile !== 'string' || !/^\d{10}$/.test(payload.mobile.trim())) {
    fail(400, 'Mobile number must contain exactly 10 digits.');
  }
  if (typeof payload.dateOfBirth !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(payload.dateOfBirth)) {
    fail(400, 'Enter a valid date of birth.');
  }
  const dob = new Date(`${payload.dateOfBirth}T00:00:00Z`);
  if (Number.isNaN(dob.getTime()) || dob.toISOString().slice(0, 10) !== payload.dateOfBirth || dob.getTime() >= now()) {
    fail(400, 'Enter a valid date of birth.');
  }
  if (typeof payload.aadhaarNumber !== 'string' || !/^\d{12}$/.test(payload.aadhaarNumber.trim())) {
    fail(400, 'Enter a valid 12-digit Aadhaar number.');
  }
}

function cleanMobile(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function requireVerifiedMobile(token, mobile) {
  const verified = verifiedMobileRegistrations.get(token);
  if (!verified || verified.expiresAt <= now()) {
    verifiedMobileRegistrations.delete(token);
    fail(400, 'Verify your mobile number before continuing.');
  }
  if (verified.mobile !== cleanMobile(mobile)) fail(400, 'The verified mobile number does not match.');
  return verified;
}

function recordOtpRequest(map, key, maxRequests, minimumIntervalMs = 0) {
  const timestamp = now();
  const entry = map.get(key);
  if (entry && timestamp - entry.startedAt < 15 * 60 * 1000) {
    if (entry.count >= maxRequests) fail(429, 'Too many verification codes requested. Try again in 15 minutes.');
    if (minimumIntervalMs && timestamp - entry.lastRequestedAt < minimumIntervalMs) {
      fail(429, 'Wait 30 seconds before requesting another verification code.');
    }
    entry.count++;
    entry.lastRequestedAt = timestamp;
  } else {
    map.set(key, { count: 1, startedAt: timestamp, lastRequestedAt: timestamp });
  }
}

function createUser({ name, email, mobile = '', dateOfBirth = '', aadhaarNumber = null, passwordHash, role }) {
  const user = { id: randomUUID(), name: name.trim(), email: cleanEmail(email), mobile: mobile.trim(), role };
  db.prepare('INSERT INTO users (id, name, email, mobile, date_of_birth, aadhaar_last4, aadhaar_number, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(user.id, user.name, user.email, user.mobile, dateOfBirth, aadhaarNumber ? aadhaarNumber.slice(-4) : null, aadhaarNumber, passwordHash, role, now());
  return user;
}

function getOptions(question) {
  return JSON.parse(question.options_json);
}

function questionView(question, includeAnswer = false) {
  const view = {
    id: question.id,
    subject: question.subject,
    level: question.level,
    text: question.question_text,
    options: getOptions(question),
  };
  if (includeAnswer) view.correctIndex = question.correct_index;
  return view;
}

function attemptView(attemptId, requester) {
  const attempt = db.prepare(`
    SELECT a.id, a.score, a.correct_count AS correctCount, a.wrong_count AS wrongCount,
           a.unanswered_count AS unansweredCount, a.total_questions AS totalQuestions,
           a.submitted_at AS submittedAt, a.reviewed_at AS reviewedAt,
           u.id AS studentId, u.name AS studentName,
           u.email AS studentEmail, e.id AS examId, e.title AS examTitle,
           e.subject AS examSubject, e.is_deleted AS examDeleted
    FROM attempts a
    JOIN users u ON u.id = a.user_id
    JOIN exams e ON e.id = a.exam_id
    WHERE a.id = ?
  `).get(attemptId);
  if (!attempt) fail(404, 'Assessment result not found.');
  if (requester.role !== 'admin' && requester.id !== attempt.studentId) fail(403, 'You do not have permission to view this result.');
  if (requester.role !== 'admin' && attempt.examDeleted) fail(404, 'Assessment result not found.');
  if (requester.role !== 'admin' && !attempt.reviewedAt) fail(409, 'Your result is waiting for admin review.');
  const answers = db.prepare(`
    SELECT aa.question_id AS questionId, aa.subject, aa.level, aa.question_text AS question,
           aa.options_json AS optionsJson, aa.correct_index AS correctIndex,
           aa.selected_index AS selectedIndex, aa.is_correct AS isCorrect
    FROM attempt_answers aa
    WHERE aa.attempt_id = ?
    ORDER BY (SELECT position FROM exam_questions eq WHERE eq.exam_id = ? AND eq.question_id = aa.question_id)
  `).all(attemptId, attempt.examId).map(row => {
    const options = JSON.parse(row.optionsJson);
    return {
      questionId: row.questionId,
      subject: row.subject,
      level: row.level,
      question: row.question,
      options,
      selectedIndex: row.selectedIndex,
      selectedAnswer: row.selectedIndex === null ? null : options[row.selectedIndex],
      correctIndex: row.correctIndex,
      correctAnswer: options[row.correctIndex],
      isCorrect: Boolean(row.isCorrect),
    };
  });
  return {
    id: attempt.id,
    score: attempt.score,
    correctCount: attempt.correctCount,
    wrongCount: attempt.wrongCount,
    unansweredCount: attempt.unansweredCount,
    totalQuestions: attempt.totalQuestions,
    submittedAt: attempt.submittedAt,
    reviewedAt: attempt.reviewedAt,
    status: attempt.reviewedAt ? 'checked' : 'pending_review',
    student: { id: attempt.studentId, name: attempt.studentName, email: attempt.studentEmail },
    exam: { id: attempt.examId, title: attempt.examTitle, subject: attempt.examSubject },
    answers,
  };
}

function attemptSubmissionView(attemptId, requester) {
  const attempt = db.prepare(`
    SELECT a.id, a.reviewed_at AS reviewedAt, a.submitted_at AS submittedAt,
           e.id AS examId, e.title AS examTitle, e.subject AS examSubject,
           e.is_deleted AS examDeleted
    FROM attempts a JOIN exams e ON e.id = a.exam_id
    WHERE a.id = ?
  `).get(attemptId);
  if (!attempt) fail(404, 'Assessment result not found.');
  if (requester.role !== 'admin' && attempt.examDeleted) fail(404, 'Assessment result not found.');
  if (attempt.reviewedAt) return attemptView(attemptId, requester);
  return {
    id: attempt.id,
    status: 'pending_review',
    submittedAt: attempt.submittedAt,
    reviewedAt: null,
    exam: { id: attempt.examId, title: attempt.examTitle, subject: attempt.examSubject },
  };
}

app.get('/api/session', (req, res) => {
  const adminCount = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").get().count;
  const studentCount = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'student'").get().count;
  const user = currentUser(req);
  res.json({ user, needsAdminSetup: adminCount === 0, needsStudentRegistration: studentCount === 0 });
});

app.delete('/api/account', requireAuth, requireRole('student'), async (req, res) => {
  const password = req.body?.password;
  if (typeof password !== 'string' || !password) fail(400, 'Enter your password to permanently delete your account.');
  const credentials = db.prepare("SELECT password_hash FROM users WHERE id = ? AND role = 'student'")
    .get(req.user.id);
  if (!credentials || !(await verifyPassword(password, credentials.password_hash))) {
    fail(403, 'The password is incorrect.');
  }

  const segments = db.prepare(`
    SELECT segment.id
    FROM proctoring_recording_segments segment
    JOIN proctoring_sessions proctoring ON proctoring.session_id = segment.session_id
    JOIN exam_sessions examSession ON examSession.id = proctoring.session_id
    WHERE examSession.user_id = ?
  `).all(req.user.id);
  for (const segment of segments) {
    const recordingPath = path.join(recordingDirectory, `${segment.id}.webm`);
    try {
      await fs.promises.unlink(recordingPath);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  const deleteAccount = db.transaction(() => {
    db.prepare('DELETE FROM attempts WHERE user_id = ?').run(req.user.id);
    db.prepare('DELETE FROM exam_sessions WHERE user_id = ?').run(req.user.id);
    const result = db.prepare("DELETE FROM users WHERE id = ? AND role = 'student'").run(req.user.id);
    if (!result.changes) fail(404, 'Student account not found.');
  });
  deleteAccount();
  res.clearCookie('examly_session', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
  });
  res.status(204).end();
});

function notificationsTableFor(user) {
  return user.role === 'admin' ? 'admin_notifications' : 'student_notifications';
}

app.get('/api/notifications', requireAuth, (req, res) => {
  const table = notificationsTableFor(req.user);
  const notifications = db.prepare(`
    SELECT id, type, title, message, reference_id AS referenceId,
           created_at AS createdAt, read_at AS readAt
    FROM ${table}
    WHERE user_id = ?
    ORDER BY created_at DESC
  `).all(req.user.id);
  res.json(notifications);
});

app.patch('/api/notifications/read-all', requireAuth, (req, res) => {
  const table = notificationsTableFor(req.user);
  const readAt = now();
  const result = db.prepare(`
    UPDATE ${table} SET read_at = ?
    WHERE user_id = ? AND read_at IS NULL
  `).run(readAt, req.user.id);
  res.json({ readAt, count: result.changes });
});

app.patch('/api/notifications/:id/read', requireAuth, (req, res) => {
  const table = notificationsTableFor(req.user);
  const readAt = now();
  const result = db.prepare(`
    UPDATE ${table} SET read_at = COALESCE(read_at, ?)
    WHERE id = ? AND user_id = ?
  `).run(readAt, req.params.id, req.user.id);
  if (!result.changes) fail(404, 'Notification not found.');
  const notification = db.prepare(`SELECT read_at AS readAt FROM ${table} WHERE id = ?`)
    .get(req.params.id);
  res.json({ id: req.params.id, readAt: notification.readAt });
});

function createSmtpTransport() {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM } = process.env;
  const settings = [SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM];
  if (settings.every(value => !value)) return null;
  if (settings.some(value => !value)) fail(503, 'Email delivery is not fully configured. Check the SMTP environment variables.');
  const portNumber = Number(SMTP_PORT);
  if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
    fail(503, 'Email delivery has an invalid SMTP port.');
  }
  return nodemailer.createTransport({
    host: SMTP_HOST,
    port: portNumber,
    secure: portNumber === 465,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
  });
}

app.post('/api/auth/mobile-otp', (req, res) => {
  const mobile = cleanMobile(req.body?.mobile);
  if (!/^\d{10}$/.test(mobile)) fail(400, 'Mobile number must contain exactly 10 digits.');
  recordOtpRequest(mobileOtpRequests, mobile, 5, 30 * 1000);
  recordOtpRequest(mobileOtpIpRequests, req.ip || 'unknown', 20);
  const challengeId = randomUUID();
  const code = String(randomInt(100000, 1000000));
  mobileOtpChallenges.set(challengeId, {
    mobile,
    codeHash: crypto.createHmac('sha256', otpPepper).update(code).digest(),
    expiresAt: now() + 10 * 60 * 1000,
    attempts: 0,
  });
  res.json({ challengeId, developmentOtp: code, smsSent: false });
});

app.post('/api/auth/verify-mobile-otp', (req, res) => {
  const { challengeId, otp } = req.body || {};
  const mobile = cleanMobile(req.body?.mobile);
  const challenge = mobileOtpChallenges.get(challengeId);
  if (!challenge || challenge.expiresAt <= now() || challenge.mobile !== mobile) {
    mobileOtpChallenges.delete(challengeId);
    fail(400, 'The mobile verification code is invalid or has expired. Request a new code.');
  }
  const submittedCode = typeof otp === 'string' && /^\d{6}$/.test(otp)
    ? crypto.createHmac('sha256', otpPepper).update(otp).digest()
    : Buffer.alloc(32);
  if (!timingSafeEqual(challenge.codeHash, submittedCode)) {
    challenge.attempts++;
    if (challenge.attempts >= 5) mobileOtpChallenges.delete(challengeId);
    fail(400, 'The mobile verification code is invalid or has expired. Request a new code.');
  }
  mobileOtpChallenges.delete(challengeId);
  const mobileVerificationToken = crypto.randomBytes(32).toString('base64url');
  verifiedMobileRegistrations.set(mobileVerificationToken, {
    mobile,
    expiresAt: now() + 30 * 60 * 1000,
  });
  res.json({ mobileVerificationToken });
});

function requireVerifiedAadhaar(token, aadhaarNumber) {
  const verified = verifiedAadhaarRegistrations.get(token);
  if (!verified || verified.expiresAt <= now()) {
    verifiedAadhaarRegistrations.delete(token);
    fail(400, 'Verify your Aadhaar number before continuing.');
  }
  if (verified.aadhaarNumber !== cleanAadhaar(aadhaarNumber)) {
    fail(400, 'The verified Aadhaar number does not match.');
  }
  return verified;
}

function cleanAadhaar(value) {
  return typeof value === 'string' ? value.trim().replace(/[\s-]/g, '') : '';
}

app.post('/api/auth/aadhaar-otp', (req, res) => {
  const aadhaarNumber = cleanAadhaar(req.body?.aadhaarNumber);
  if (!/^\d{12}$/.test(aadhaarNumber)) fail(400, 'Enter a valid 12-digit Aadhaar number.');
  const mobile = cleanMobile(req.body?.mobile);
  requireVerifiedMobile(req.body?.mobileVerificationToken, mobile);

  const challengeId = randomUUID();
  const code = String(randomInt(100000, 1000000));
  aadhaarOtpChallenges.set(challengeId, {
    aadhaarNumber,
    mobile,
    codeHash: crypto.createHmac('sha256', otpPepper).update(code).digest(),
    expiresAt: now() + 10 * 60 * 1000,
    attempts: 0,
  });
  res.json({ challengeId, developmentOtp: code, otpSent: true });
});

app.post('/api/auth/verify-aadhaar-otp', (req, res) => {
  const { challengeId, aadhaarNumber, otp } = req.body || {};
  const challenge = aadhaarOtpChallenges.get(challengeId);
  if (!challenge || challenge.expiresAt <= now() || challenge.aadhaarNumber !== cleanAadhaar(aadhaarNumber)) {
    aadhaarOtpChallenges.delete(challengeId);
    fail(400, 'The Aadhaar verification code is invalid or has expired.');
  }
  const submittedCode = typeof otp === 'string' && /^\d{6}$/.test(otp)
    ? crypto.createHmac('sha256', otpPepper).update(otp).digest()
    : Buffer.alloc(32);
  if (!timingSafeEqual(challenge.codeHash, submittedCode)) {
    challenge.attempts++;
    if (challenge.attempts >= 5) aadhaarOtpChallenges.delete(challengeId);
    fail(400, 'The Aadhaar verification code is invalid or has expired.');
  }
  aadhaarOtpChallenges.delete(challengeId);
  const aadhaarVerificationToken = crypto.randomBytes(32).toString('base64url');
  verifiedAadhaarRegistrations.set(aadhaarVerificationToken, {
    aadhaarNumber: challenge.aadhaarNumber,
    expiresAt: now() + 30 * 60 * 1000,
  });
  res.json({ aadhaarVerificationToken });
});

async function issueEmailOtp(req, email, purpose) {
  const isAdminSetup = purpose === 'admin_setup';
  const mobileVerificationToken = req.body?.mobileVerificationToken;
  requireVerifiedMobile(mobileVerificationToken, req.body?.mobile);
  requireVerifiedAadhaar(req.body?.aadhaarVerificationToken, req.body?.aadhaarNumber);
  if (isAdminSetup && db.prepare("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").get()) {
    fail(409, 'An administrator account has already been set up.');
  }
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) fail(400, 'Enter a valid email address containing @.');
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
    fail(409, 'An account already uses that email address.');
  }
  const developmentOtpEnabled = process.env.NODE_ENV !== 'production';
  const transport = createSmtpTransport();
  if (!transport && !developmentOtpEnabled) {
    fail(503, 'Email delivery is not configured. Configure SMTP before requesting a verification code.');
  }

  recordOtpRequest(emailOtpRequests, email, 5, 30 * 1000);
  recordOtpRequest(emailOtpIpRequests, req.ip || 'unknown', 20);

  const code = String(randomInt(100000, 1000000));
  const timestamp = now();
  const purposeLabel = isAdminSetup ? 'administrator setup' : 'student registration';
  if (transport) {
    try {
      await transport.sendMail({
        from: process.env.SMTP_FROM,
        to: email,
        subject: `Your Examly ${purposeLabel} code`,
        text: `Your Examly ${purposeLabel} code is ${code}. It expires in 10 minutes. If you did not request this code, you can ignore this email.`,
      });
    } catch (error) {
      console.error(`Unable to send ${purposeLabel} verification email:`, error);
      fail(503, 'Could not send the verification email. Check SMTP settings and try again.');
    }
  }

  emailOtpChallenges.set(`${purpose}:${email}`, {
    codeHash: crypto.createHmac('sha256', otpPepper).update(code).digest(),
    expiresAt: timestamp + 10 * 60 * 1000,
    attempts: 0,
    mobileVerificationToken,
  });
  return {
    emailSent: Boolean(transport),
    ...(developmentOtpEnabled ? { developmentOtp: code } : {}),
  };
}

app.post('/api/auth/admin-otp', async (req, res) => {
  if (db.prepare("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").get()) {
    fail(409, 'An administrator account has already been set up.');
  }
  res.json(await issueEmailOtp(req, cleanEmail(req.body?.email), 'admin_setup'));
});

app.post('/api/auth/student-otp', async (req, res) => {
  res.json(await issueEmailOtp(req, cleanEmail(req.body?.email), 'student_registration'));
});

app.post('/api/auth/email-otp', async (req, res) => {
  res.json(await issueEmailOtp(req, cleanEmail(req.body?.email), 'registration'));
});

function verifyEmailOtp(email, purpose, submittedValue, mobileVerificationToken, mobile, aadhaarVerificationToken, aadhaarNumber) {
  requireVerifiedMobile(mobileVerificationToken, mobile);
  requireVerifiedAadhaar(aadhaarVerificationToken, aadhaarNumber);
  const challengeKey = `${purpose}:${email}`;
  const challenge = emailOtpChallenges.get(challengeKey);
  if (!challenge || challenge.expiresAt <= now()) {
    emailOtpChallenges.delete(challengeKey);
    fail(400, 'The verification code is invalid or has expired. Request a new code.');
  }
  const submittedCode = typeof submittedValue === 'string' && /^\d{6}$/.test(submittedValue)
    ? crypto.createHmac('sha256', otpPepper).update(submittedValue).digest()
    : Buffer.alloc(32);
  if (!timingSafeEqual(challenge.codeHash, submittedCode)) {
    challenge.attempts++;
    if (challenge.attempts >= 5) emailOtpChallenges.delete(challengeKey);
    fail(400, 'The verification code is invalid or has expired. Request a new code.');
  }
  if (challenge.mobileVerificationToken !== mobileVerificationToken) {
    fail(400, 'The verified mobile does not match this email verification request.');
  }
  emailOtpChallenges.delete(challengeKey);
}

app.post('/api/auth/setup-admin', async (req, res) => {
  if (db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").get().count > 0) {
    fail(409, 'An administrator account has already been set up.');
  }
  const payload = req.body || {};
  validateVerifiedRegistration(payload);
  const email = cleanEmail(payload.email);
  verifyEmailOtp(email, 'registration', payload.otp, payload.mobileVerificationToken, payload.mobile, payload.aadhaarVerificationToken, payload.aadhaarNumber);
  const createAdmin = db.transaction(passwordHash => {
    if (db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").get().count > 0) {
      fail(409, 'An administrator account has already been set up.');
    }
    return createUser({ ...payload, passwordHash, role: 'admin' });
  });
  const passwordHash = await hashPassword(payload.password);
  let user;
  try {
    user = createAdmin(passwordHash);
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') fail(409, 'An account already uses that email address.');
    throw error;
  }
  verifiedMobileRegistrations.delete(payload.mobileVerificationToken);
  verifiedAadhaarRegistrations.delete(payload.aadhaarVerificationToken);
  issueSession(user, res);
  const studentCount = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'student'").get().count;
  res.status(201).json({ user: userView(user), needsAdminSetup: false, needsStudentRegistration: studentCount === 0 });
});

const failedLogin = (req, res, next) => {
  const key = req.ip || 'unknown';
  let entry = loginFailures.get(key);
  if (entry && now() - entry.firstFailure >= 15 * 60 * 1000) {
    loginFailures.delete(key);
    entry = null;
  }
  if (entry && entry.count >= 6 && now() - entry.firstFailure < 15 * 60 * 1000) {
    return res.status(429).json({ error: 'Too many sign-in attempts. Try again in 15 minutes.' });
  }
  req.loginKey = key;
  next();
};

app.post('/api/auth/register', async (req, res) => {
  const payload = req.body || {};
  validateVerifiedRegistration(payload);
  verifyEmailOtp(cleanEmail(payload.email), 'registration', payload.otp, payload.mobileVerificationToken, payload.mobile, payload.aadhaarVerificationToken, payload.aadhaarNumber);
  const passwordHash = await hashPassword(payload.password);
  let user;
  try {
    const registerStudent = db.transaction(() => {
      const registeredUser = createUser({ ...payload, passwordHash, role: 'student' });
      const createdAt = now();
      const insertNotification = db.prepare(`
        INSERT INTO admin_notifications (id, user_id, type, title, message, reference_id, created_at)
        VALUES (?, ?, 'student_registered', 'New student registered', ?, ?, ?)
      `);
      const admins = db.prepare("SELECT id FROM users WHERE role = 'admin'").all();
      for (const admin of admins) {
        insertNotification.run(
          randomUUID(),
          admin.id,
          `${registeredUser.name} created a student account.`,
          registeredUser.id,
          createdAt,
        );
      }
      return registeredUser;
    });
    user = registerStudent();
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') fail(409, 'An account already uses that email address.');
    throw error;
  }
  verifiedMobileRegistrations.delete(payload.mobileVerificationToken);
  verifiedAadhaarRegistrations.delete(payload.aadhaarVerificationToken);
  issueSession(user, res);
  const adminCount = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").get().count;
  res.status(201).json({ user: userView(user), needsAdminSetup: adminCount === 0, needsStudentRegistration: false });
});

app.post('/api/auth/login', failedLogin, async (req, res) => {
  const email = cleanEmail(req.body?.email);
  const password = req.body?.password;
  const requestedRole = req.body?.role;
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) {
    fail(400, 'Enter a valid email address containing @.');
  }
  if (requestedRole !== 'admin' && requestedRole !== 'student') {
    fail(400, 'Choose an account type to sign in.');
  }
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  const passwordMatches = user && typeof password === 'string' && await verifyPassword(password, user.password_hash);
  const valid = passwordMatches && user.role === requestedRole;
  if (!valid) {
    const previous = loginFailures.get(req.loginKey);
    const withinWindow = previous && now() - previous.firstFailure < 15 * 60 * 1000;
    loginFailures.set(req.loginKey, { count: withinWindow ? previous.count + 1 : 1, firstFailure: withinWindow ? previous.firstFailure : now() });
    fail(401, 'Email or password is incorrect.');
  }
  loginFailures.delete(req.loginKey);
  issueSession(user, res);
  res.json({ user: userView(user) });
});

app.post('/api/auth/logout', (req, res) => {
  const user = currentUser(req);
  const token = cookieValue(req);
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
  if (user?.role === 'admin') {
    adminPresence.delete(user.id);
    db.prepare("UPDATE proctoring_sessions SET status = 'recording', updated_at = ? WHERE status = 'live'")
      .run(now());
  }
  res.clearCookie('examly_session', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/' });
  res.status(204).end();
});

app.get('/api/stats', requireAuth, (req, res) => {
  if (req.user.role === 'admin') {
    const counts = db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM users WHERE role = 'student') AS students,
        (SELECT COUNT(*) FROM exams e WHERE e.is_deleted = 0 AND e.status = 'published' AND e.is_published = 1
          AND (SELECT COUNT(*) FROM exam_questions eq WHERE eq.exam_id = e.id)
            BETWEEN ${minimumExamQuestions} AND ${maximumExamQuestions}) AS activeExams,
        (SELECT COUNT(*) FROM exams WHERE is_deleted = 0) AS totalExams,
        (SELECT COUNT(*) FROM attempts) AS attempts,
          (SELECT COUNT(*) FROM attempts WHERE reviewed_at IS NULL) AS pendingReviews,
        COALESCE((SELECT ROUND(AVG(score)) FROM attempts), 0) AS averageScore
    `).get();
    const subjectPerformance = db.prepare(`
      SELECT e.subject, ROUND(AVG(a.score)) AS averageScore, COUNT(a.id) AS attempts
      FROM attempts a JOIN exams e ON e.id = a.exam_id
      GROUP BY e.subject ORDER BY e.subject
    `).all();
    return res.json({ ...counts, subjectPerformance });
  }
  const counts = db.prepare(`
    SELECT COUNT(*) AS attempts,
           COALESCE(ROUND(AVG(score)), 0) AS averageScore,
           COALESCE(SUM(total_questions), 0) AS questionsSeen
    FROM attempts a JOIN exams e ON e.id = a.exam_id
    WHERE a.user_id = ? AND a.reviewed_at IS NOT NULL AND e.is_deleted = 0
  `).get(req.user.id);
  const questionsAnswered = db.prepare(`
    SELECT COUNT(*) AS count FROM attempt_answers aa
    JOIN attempts a ON a.id = aa.attempt_id
    JOIN exams e ON e.id = a.exam_id
    WHERE a.user_id = ? AND a.reviewed_at IS NOT NULL AND aa.selected_index IS NOT NULL
      AND e.is_deleted = 0
  `).get(req.user.id).count;
  res.json({ ...counts, questionsAnswered });
});

app.get('/api/students', requireAuth, requireRole('admin'), (req, res) => {
  const rows = db.prepare(`
    SELECT u.id, u.name, u.email, u.mobile, u.created_at AS createdAt,
           COUNT(a.id) AS attempts, COALESCE(ROUND(AVG(a.score)), 0) AS averageScore
    FROM users u LEFT JOIN attempts a ON a.user_id = u.id
    WHERE u.role = 'student'
    GROUP BY u.id ORDER BY u.created_at DESC
  `).all();
  res.json(rows);
});

app.get('/api/questions', requireAuth, requireRole('admin'), (req, res) => {
  const rows = db.prepare('SELECT * FROM questions ORDER BY created_at DESC').all();
  const links = db.prepare(`
    SELECT eq.question_id AS questionId, e.id AS assessmentId, e.title AS assessmentTitle,
           COUNT(DISTINCT linked.question_id) AS questionCount,
           EXISTS (SELECT 1 FROM attempts a WHERE a.exam_id = e.id) AS hasAttempts,
           EXISTS (SELECT 1 FROM exam_sessions s WHERE s.exam_id = e.id AND s.status IN ('active', 'ready')) AS hasOpenSessions
    FROM exam_questions eq
    JOIN exams e ON e.id = eq.exam_id
    JOIN exam_questions linked ON linked.exam_id = e.id
    WHERE e.is_deleted = 0
    GROUP BY eq.question_id, e.id
    ORDER BY e.created_at, e.title
  `).all();
  const linksByQuestion = new Map();
  for (const link of links) {
    const related = linksByQuestion.get(link.questionId) || [];
    related.push({
      id: link.assessmentId,
      title: link.assessmentTitle,
      questionCount: link.questionCount,
      hasAttempts: Boolean(link.hasAttempts),
      hasOpenSessions: Boolean(link.hasOpenSessions),
    });
    linksByQuestion.set(link.questionId, related);
  }
  res.json(rows.map(row => {
    const assessments = linksByQuestion.get(row.id) || [];
    return {
      ...questionView(row, true),
      assessments,
    };
  }));
});

function validateQuestion(payload) {
  if (typeof payload?.text !== 'string' || payload.text.trim().length < 5 || payload.text.trim().length > 2000) {
    fail(400, 'Question text must be between 5 and 2,000 characters.');
  }
  if (typeof payload.subject !== 'string' || payload.subject.trim().length < 2 || payload.subject.length > 80) {
    fail(400, 'Enter a valid subject.');
  }
  if (!['Easy', 'Medium', 'Hard'].includes(payload.level)) fail(400, 'Choose a valid difficulty.');
  if (!Array.isArray(payload.options) || payload.options.length !== 4
    || payload.options.some(option => typeof option !== 'string' || !option.trim() || option.length > 500)) {
    fail(400, 'Provide four non-empty answer options.');
  }
  if (!Number.isInteger(payload.correctIndex) || payload.correctIndex < 0 || payload.correctIndex > 3) {
    fail(400, 'Select the correct answer.');
  }
}

app.post('/api/exams/import', requireAuth, requireRole('admin'), (req, res) => {
  const { title, subject, questions } = req.body || {};
  if (typeof title !== 'string' || title.trim().length < 3 || title.trim().length > 120) {
    fail(400, 'Assessment title must be between 3 and 120 characters.');
  }
  if (typeof subject !== 'string' || subject.trim().length < 2 || subject.length > 80) {
    fail(400, 'Enter a valid subject.');
  }
  if (!Array.isArray(questions) || questions.length < 1 || questions.length > maximumExamQuestions) {
    fail(400, `Import between 1 and ${maximumExamQuestions} questions.`);
  }
  questions.forEach(question => validateQuestion({ ...question, subject: subject.trim() }));

  const examId = randomUUID();
  const createdAt = now();
  const importQuestions = db.transaction(() => {
    db.prepare(`
      INSERT INTO exams (id, title, subject, status, is_published, version, created_by, created_at)
      VALUES (?, ?, ?, 'published', 0, 1, ?, ?)
    `).run(examId, title.trim(), subject.trim(), req.user.id, createdAt);

    const insertQuestion = db.prepare(`
      INSERT INTO questions (id, subject, level, question_text, options_json, correct_index, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const linkQuestion = db.prepare(
      'INSERT INTO exam_questions (exam_id, question_id, position) VALUES (?, ?, ?)',
    );
    questions.forEach((question, index) => {
      const questionId = randomUUID();
      insertQuestion.run(
        questionId,
        subject.trim(),
        question.level,
        question.text.trim(),
        JSON.stringify(question.options.map(option => option.trim())),
        question.correctIndex,
        createdAt,
      );
      linkQuestion.run(examId, questionId, index);
    });
  });
  importQuestions();
  res.status(201).json({
    id: examId,
    title: title.trim(),
    subject: subject.trim(),
    status: 'Draft',
    count: questions.length,
  });
});

app.post('/api/questions', requireAuth, requireRole('admin'), (req, res) => {
  const payload = req.body || {};
  validateQuestion(payload);
  if (typeof payload.assessmentId !== 'string' || !payload.assessmentId.trim()) fail(400, 'Choose an assessment.');
  const assessment = db.prepare("SELECT id FROM exams WHERE id = ? AND status = 'published' AND is_deleted = 0").get(payload.assessmentId);
  if (!assessment) fail(404, 'Assessment not found.');
  const question = {
    id: randomUUID(),
    subject: payload.subject.trim(),
    level: payload.level,
    question_text: payload.text.trim(),
    options_json: JSON.stringify(payload.options.map(option => option.trim())),
    correct_index: payload.correctIndex,
    created_at: now(),
  };
  const createQuestion = db.transaction(() => {
    if (assessment) {
      if (db.prepare("SELECT 1 FROM exam_sessions WHERE exam_id = ? AND status IN ('active', 'ready') LIMIT 1").get(assessment.id)) {
        fail(409, 'Questions cannot be changed while this assessment has an active exam.');
      }
      const count = db.prepare('SELECT COUNT(*) AS count FROM exam_questions WHERE exam_id = ?').get(assessment.id).count;
      if (count >= maximumExamQuestions) fail(409, `An assessment can have at most ${maximumExamQuestions} questions.`);
    }
    db.prepare(`
      INSERT INTO questions (id, subject, level, question_text, options_json, correct_index, created_at)
      VALUES (@id, @subject, @level, @question_text, @options_json, @correct_index, @created_at)
    `).run(question);
    if (assessment) {
      const position = db.prepare('SELECT COALESCE(MAX(position) + 1, 0) AS position FROM exam_questions WHERE exam_id = ?')
        .get(assessment.id).position;
      db.prepare('INSERT INTO exam_questions (exam_id, question_id, position) VALUES (?, ?, ?)')
        .run(assessment.id, question.id, position);
      db.prepare('UPDATE exams SET version = version + 1 WHERE id = ?').run(assessment.id);
    }
  });
  createQuestion();
  res.status(201).json(questionView(question, true));
});

app.put('/api/questions/:id', requireAuth, requireRole('admin'), (req, res) => {
  const payload = req.body || {};
  validateQuestion(payload);
  const openSessions = db.prepare("SELECT question_order_json FROM exam_sessions WHERE status IN ('active', 'ready')").all();
  if (openSessions.some(session => JSON.parse(session.question_order_json).includes(req.params.id))) {
    fail(409, 'This question is being used in an active exam and cannot be changed right now.');
  }
  const examIds = db.prepare('SELECT exam_id FROM exam_questions WHERE question_id = ?').all(req.params.id);
  const updateQuestion = db.transaction(() => {
    const result = db.prepare(`
      UPDATE questions SET subject = ?, level = ?, question_text = ?, options_json = ?, correct_index = ?
      WHERE id = ?
    `).run(payload.subject.trim(), payload.level, payload.text.trim(), JSON.stringify(payload.options.map(option => option.trim())), payload.correctIndex, req.params.id);
    if (!result.changes) fail(404, 'Question not found.');
    for (const { exam_id: examId } of examIds) {
      db.prepare('UPDATE exams SET version = version + 1 WHERE id = ?').run(examId);
    }
  });
  updateQuestion();
  res.json(questionView(db.prepare('SELECT * FROM questions WHERE id = ?').get(req.params.id), true));
});

app.delete('/api/questions/:id', requireAuth, requireRole('admin'), (req, res) => {
  try {
    const removeQuestion = db.transaction(() => {
      if (!db.prepare('SELECT 1 FROM questions WHERE id = ?').get(req.params.id)) fail(404, 'Question not found.');
      const activeSessions = db.prepare("SELECT question_order_json FROM exam_sessions WHERE status IN ('active', 'ready')").all();
      if (activeSessions.some(session => JSON.parse(session.question_order_json).includes(req.params.id))) {
        fail(409, 'A question in an active exam cannot be removed.');
      }
      const assessments = db.prepare('SELECT exam_id FROM exam_questions WHERE question_id = ?').all(req.params.id);
      const hasSubmittedAnswers = Boolean(db.prepare('SELECT 1 FROM attempt_answers WHERE question_id = ? LIMIT 1').get(req.params.id));
      for (const { exam_id: examId } of assessments) {
        db.prepare('DELETE FROM exam_questions WHERE exam_id = ? AND question_id = ?').run(examId, req.params.id);
        db.prepare(`
          UPDATE exams
          SET version = version + 1,
              is_published = CASE
                WHEN (SELECT COUNT(*) FROM exam_questions WHERE exam_id = ?) < ? THEN 0
                ELSE is_published
              END
          WHERE id = ?
        `).run(examId, minimumExamQuestions, examId);
      }
      if (!hasSubmittedAnswers) db.prepare('DELETE FROM questions WHERE id = ?').run(req.params.id);
    });
    removeQuestion();
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') fail(409, 'This question belongs to an assessment and cannot be deleted.');
    throw error;
  }
  res.status(204).end();
});

app.get('/api/exams', requireAuth, (req, res) => {
  const student = req.user.role === 'student';
  const rows = student
    ? db.prepare(`
      SELECT e.id, e.title, e.subject, e.status, e.is_published AS isPublished,
             e.version, e.created_at AS createdAt,
             COUNT(eq.question_id) AS count,
             EXISTS (SELECT 1 FROM attempts a WHERE a.exam_id = e.id AND a.user_id = @userId) AS completed,
             EXISTS (SELECT 1 FROM exam_sessions s WHERE s.exam_id = e.id AND s.user_id = @userId
               AND s.status IN ('active', 'ready')) AS hasActiveSession
      FROM exams e JOIN exam_questions eq ON eq.exam_id = e.id
      WHERE e.is_deleted = 0 AND e.status = 'published' AND e.is_published = 1
      GROUP BY e.id HAVING COUNT(eq.question_id) BETWEEN ${minimumExamQuestions} AND ${maximumExamQuestions}
      ORDER BY e.created_at DESC
    `).all({ userId: req.user.id })
    : db.prepare(`
      SELECT e.id, e.title, e.subject, e.status, e.is_published AS isPublished,
             e.version, e.created_at AS createdAt,
             COUNT(eq.question_id) AS count, 0 AS completed,
             EXISTS (SELECT 1 FROM attempts a WHERE a.exam_id = e.id) AS hasAttempts,
             EXISTS (SELECT 1 FROM exam_sessions s WHERE s.exam_id = e.id AND s.status IN ('active', 'ready')) AS hasOpenSessions
      FROM exams e LEFT JOIN exam_questions eq ON eq.exam_id = e.id
      WHERE e.is_deleted = 0
      GROUP BY e.id ORDER BY e.created_at DESC
    `).all();
  res.json(rows.map(exam => {
    const view = {
      ...exam,
      date: new Date(exam.createdAt).toLocaleString(),
      status: exam.status === 'archived' ? 'Archived'
        : exam.isPublished && exam.count >= minimumExamQuestions && exam.count <= maximumExamQuestions ? 'Published' : 'Draft',
      completed: Boolean(exam.completed),
      hasActiveSession: Boolean(exam.hasActiveSession),
    };
    if (!student) {
      view.questionIds = db.prepare('SELECT question_id FROM exam_questions WHERE exam_id = ? ORDER BY position')
        .all(exam.id).map(question => question.question_id);
      view.hasAttempts = Boolean(exam.hasAttempts);
      view.hasOpenSessions = Boolean(exam.hasOpenSessions);
    }
    return view;
  }));
});

app.post('/api/exams', requireAuth, requireRole('admin'), (req, res) => {
  const { title, subject, questionIds } = req.body || {};
  if (typeof title !== 'string' || title.trim().length < 3 || title.trim().length > 120) fail(400, 'Assessment title must be between 3 and 120 characters.');
  if (typeof subject !== 'string' || subject.trim().length < 2 || subject.length > 80) fail(400, 'Enter a valid subject.');
  if (!Array.isArray(questionIds) || questionIds.some(id => typeof id !== 'string')) fail(400, 'Choose valid questions for the assessment.');
  if (questionIds.length > maximumExamQuestions) fail(400, `An assessment can have at most ${maximumExamQuestions} questions.`);
  const uniqueIds = [...new Set(questionIds)];
  if (uniqueIds.length !== questionIds.length) fail(400, 'Question selection contains duplicates.');
  const existing = uniqueIds.length
    ? db.prepare(`SELECT id FROM questions WHERE id IN (${uniqueIds.map(() => '?').join(',')})`).all(...uniqueIds)
    : [];
  if (existing.length !== uniqueIds.length) fail(400, 'One or more selected questions no longer exist.');
  if (uniqueIds.length && db.prepare(`SELECT 1 FROM exam_questions WHERE question_id IN (${uniqueIds.map(() => '?').join(',')}) LIMIT 1`).get(...uniqueIds)) {
    fail(409, 'A question cannot be assigned to more than one assessment.');
  }
  const id = randomUUID();
  const createExam = db.transaction(() => {
    db.prepare('INSERT INTO exams (id, title, subject, status, is_published, version, created_by, created_at) VALUES (?, ?, ?, ?, 0, 1, ?, ?)')
      .run(id, title.trim(), subject.trim(), 'published', req.user.id, now());
    const insertQuestion = db.prepare('INSERT INTO exam_questions (exam_id, question_id, position) VALUES (?, ?, ?)');
    uniqueIds.forEach((questionId, index) => insertQuestion.run(id, questionId, index));
  });
  createExam();
  res.status(201).json({ id, title: title.trim(), subject: subject.trim(), status: 'Draft', count: uniqueIds.length });
});

app.post('/api/exams/:id/publish', requireAuth, requireRole('admin'), (req, res) => {
  const exam = db.prepare(`
    SELECT e.id, e.title, e.subject, e.status, e.is_published AS isPublished,
           COUNT(eq.question_id) AS count
    FROM exams e LEFT JOIN exam_questions eq ON eq.exam_id = e.id
    WHERE e.id = ? AND e.is_deleted = 0 GROUP BY e.id
  `).get(req.params.id);
  if (!exam) fail(404, 'Assessment not found.');
  if (exam.status !== 'published') fail(409, 'Archived assessments cannot be published.');
  if (exam.count < minimumExamQuestions) fail(409, `Add at least ${minimumExamQuestions} questions before publishing.`);
  if (exam.count > maximumExamQuestions) fail(409, `An assessment can have at most ${maximumExamQuestions} questions.`);
  const publishAssessment = db.transaction(() => {
    const updated = db.prepare('UPDATE exams SET is_published = 1 WHERE id = ? AND is_published = 0')
      .run(exam.id);
    if (!updated.changes) return;
    const createdAt = now();
    const insertNotification = db.prepare(`
      INSERT INTO student_notifications (id, user_id, type, title, message, reference_id, created_at)
      VALUES (?, ?, 'assessment_published', 'New assessment published', ?, ?, ?)
    `);
    const students = db.prepare("SELECT id FROM users WHERE role = 'student'").all();
    for (const student of students) {
      insertNotification.run(
        randomUUID(),
        student.id,
        `${exam.title} (${exam.subject}) is now available.`,
        exam.id,
        createdAt,
      );
    }
  });
  publishAssessment();
  res.json({ id: exam.id, status: 'Published', count: exam.count });
});

app.put('/api/exams/:id', requireAuth, requireRole('admin'), (req, res) => {
  const { title, subject, questionIds } = req.body || {};
  if (typeof title !== 'string' || title.trim().length < 3 || title.trim().length > 120) fail(400, 'Assessment title must be between 3 and 120 characters.');
  if (typeof subject !== 'string' || subject.trim().length < 2 || subject.length > 80) fail(400, 'Enter a valid subject.');
  if (!Array.isArray(questionIds) || questionIds.some(id => typeof id !== 'string')) fail(400, 'Choose valid questions for the assessment.');
  if (questionIds.length > maximumExamQuestions) fail(400, `An assessment can have at most ${maximumExamQuestions} questions.`);
  const exam = db.prepare('SELECT id, status, is_published AS isPublished FROM exams WHERE id = ? AND is_deleted = 0').get(req.params.id);
  if (!exam) fail(404, 'Assessment not found.');
  const uniqueIds = [...new Set(questionIds)];
  if (uniqueIds.length !== questionIds.length) fail(400, 'Question selection contains duplicates.');
  const existing = uniqueIds.length
    ? db.prepare(`SELECT id FROM questions WHERE id IN (${uniqueIds.map(() => '?').join(',')})`).all(...uniqueIds)
    : [];
  if (existing.length !== uniqueIds.length) fail(400, 'One or more selected questions no longer exist.');
  if (uniqueIds.length && db.prepare(`SELECT 1 FROM exam_questions WHERE question_id IN (${uniqueIds.map(() => '?').join(',')}) AND exam_id != ? LIMIT 1`)
    .get(...uniqueIds, req.params.id)) {
    fail(409, 'Questions assigned to another assessment cannot be moved here.');
  }
  const hasOpenSessions = Boolean(db.prepare("SELECT 1 FROM exam_sessions WHERE exam_id = ? AND status IN ('active', 'ready') LIMIT 1").get(req.params.id));
  const currentIds = db.prepare('SELECT question_id FROM exam_questions WHERE exam_id = ? ORDER BY position')
    .all(req.params.id).map(question => question.question_id);
  const sameQuestionOrder = currentIds.length === uniqueIds.length && currentIds.every((id, index) => id === uniqueIds[index]);
  if (hasOpenSessions && !sameQuestionOrder) {
    fail(409, 'The question list is locked while this assessment has an active exam.');
  }
  const updateExam = db.transaction(() => {
    db.prepare('UPDATE exams SET title = ?, subject = ? WHERE id = ?').run(title.trim(), subject.trim(), req.params.id);
    if (!sameQuestionOrder) {
      db.prepare('DELETE FROM exam_questions WHERE exam_id = ?').run(req.params.id);
      const insertQuestion = db.prepare('INSERT INTO exam_questions (exam_id, question_id, position) VALUES (?, ?, ?)');
      uniqueIds.forEach((questionId, index) => insertQuestion.run(req.params.id, questionId, index));
      db.prepare(`
        UPDATE exams
        SET version = version + 1,
            is_published = CASE WHEN ? < ? THEN 0 ELSE is_published END
        WHERE id = ?
      `).run(uniqueIds.length, minimumExamQuestions, req.params.id);
    }
  });
  updateExam();
  const status = exam.status === 'archived' ? 'Archived'
    : exam.isPublished && uniqueIds.length >= minimumExamQuestions ? 'Published' : 'Draft';
  res.json({ id: req.params.id, title: title.trim(), subject: subject.trim(), status, count: uniqueIds.length });
});

app.delete('/api/exams/:id', requireAuth, requireRole('admin'), (req, res) => {
  const exam = db.prepare('SELECT id FROM exams WHERE id = ? AND is_deleted = 0').get(req.params.id);
  if (!exam) fail(404, 'Assessment not found.');
  if (db.prepare("SELECT 1 FROM exam_sessions WHERE exam_id = ? AND status IN ('active', 'ready') LIMIT 1").get(req.params.id)) {
    fail(409, 'An assessment with an active student session cannot be deleted.');
  }
  const hasAttempts = Boolean(db.prepare('SELECT 1 FROM attempts WHERE exam_id = ? LIMIT 1').get(req.params.id));
  const questionIds = db.prepare('SELECT question_id FROM exam_questions WHERE exam_id = ?')
    .all(req.params.id).map(question => question.question_id);
  const deleteExam = db.transaction(() => {
    db.prepare('DELETE FROM exam_questions WHERE exam_id = ?').run(req.params.id);
    const deleteUnusedQuestion = db.prepare(`
      DELETE FROM questions
      WHERE id = ?
        AND NOT EXISTS (SELECT 1 FROM exam_questions WHERE question_id = ?)
        AND NOT EXISTS (SELECT 1 FROM attempt_answers WHERE question_id = ?)
    `);
    for (const questionId of questionIds) {
      deleteUnusedQuestion.run(questionId, questionId, questionId);
    }
    if (hasAttempts) {
      db.prepare("UPDATE exams SET status = 'archived', is_published = 0, is_deleted = 1 WHERE id = ?")
        .run(req.params.id);
    } else {
      db.prepare('DELETE FROM exam_sessions WHERE exam_id = ?').run(req.params.id);
      db.prepare('DELETE FROM exams WHERE id = ?').run(req.params.id);
    }
  });
  deleteExam();
  res.status(204).end();
});

app.post('/api/proctoring/consent', requireAuth, requireRole('student'), (req, res) => {
  const examId = typeof req.body?.examId === 'string' ? req.body.examId : '';
  if (req.body?.accepted !== true) fail(400, 'You must accept the camera monitoring notice before starting this assessment.');
  const exam = db.prepare(`
    SELECT id FROM exams
    WHERE id = ? AND status = 'published' AND is_published = 1 AND is_deleted = 0
  `).get(examId);
  if (!exam) fail(404, 'This assessment is not available.');
  for (const [key, expiresAt] of proctorConsents) {
    if (expiresAt <= now()) proctorConsents.delete(key);
  }
  proctorConsents.set(`${req.user.id}:${exam.id}`, now() + 10 * 60 * 1000);
  res.json({ expiresAt: now() + 10 * 60 * 1000 });
});

app.post('/api/proctoring/admin-presence', requireAuth, requireRole('admin'), (req, res) => {
  const available = req.body?.available === true;
  if (available) adminPresence.set(req.user.id, { available: true, lastSeen: now() });
  else {
    adminPresence.delete(req.user.id);
    db.prepare("UPDATE proctoring_sessions SET status = 'recording', updated_at = ? WHERE status = 'live'")
      .run(now());
  }
  res.json({ available });
});

app.get('/api/proctoring/config', requireAuth, (req, res) => {
  res.json({ iceServers: rtcIceServers });
});

app.get('/api/proctoring/admin/sessions', requireAuth, requireRole('admin'), (req, res) => {
  const available = adminIsAvailable(req.user.id);
  const updatedAt = now();
  if (!available) {
    db.prepare("UPDATE proctoring_sessions SET status = 'recording', updated_at = ? WHERE status = 'live'")
      .run(updatedAt);
  }
  db.prepare(`
    UPDATE proctoring_sessions SET status = 'failed', ended_at = NULL, updated_at = ?
    WHERE status = 'ended'
      AND session_id IN (SELECT id FROM exam_sessions WHERE status IN ('active', 'ready'))
  `).run(updatedAt);
  db.prepare(`
    UPDATE proctoring_sessions SET status = 'failed', updated_at = ?
    WHERE status IN ('recording', 'live') AND updated_at < ?
      AND session_id IN (SELECT id FROM exam_sessions WHERE status IN ('active', 'ready'))
  `).run(updatedAt, updatedAt - 15000);
  const sessions = db.prepare(`
    SELECT es.id AS sessionId, COALESCE(ps.status, 'failed') AS status,
           COALESCE(ps.started_at, es.started_at) AS startedAt,
           u.name AS studentName, u.email AS studentEmail, e.title AS examTitle
    FROM exam_sessions es
    LEFT JOIN proctoring_sessions ps ON ps.session_id = es.id
    JOIN users u ON u.id = es.user_id
    JOIN exams e ON e.id = es.exam_id
    WHERE es.status IN ('active', 'ready') AND es.student_exited_at IS NULL
    ORDER BY es.started_at ASC
  `).all();
  res.json({ available, sessions });
});

app.get('/api/proctoring/admin/exit-notifications', requireAuth, requireRole('admin'), (req, res) => {
  const notifications = db.prepare(`
    SELECT n.id, n.exited_at AS exitedAt, u.name AS studentName, e.title AS examTitle
    FROM proctoring_exit_notifications n
    JOIN users u ON u.id = n.student_id
    JOIN exams e ON e.id = n.exam_id
    ORDER BY n.exited_at ASC
  `).all();
  res.json(notifications);
});

app.delete('/api/proctoring/admin/exit-notifications/:id', requireAuth, requireRole('admin'), (req, res) => {
  const removed = db.prepare('DELETE FROM proctoring_exit_notifications WHERE id = ?').run(req.params.id);
  if (!removed.changes) fail(404, 'Exit notification not found.');
  res.status(204).end();
});

app.get('/api/proctoring/admin/recordings', requireAuth, requireRole('admin'), (req, res) => {
  const recordings = db.prepare(`
    SELECT prs.id AS segmentId, ps.session_id AS sessionId, prs.started_at AS startedAt,
           COALESCE(prs.ended_at, ps.ended_at) AS endedAt, prs.recording_bytes AS recordingBytes,
           ps.recording_bytes AS sessionRecordingBytes,
           u.name AS studentName, u.email AS studentEmail, e.title AS examTitle
    FROM proctoring_recording_segments prs
    JOIN proctoring_sessions ps ON ps.session_id = prs.session_id
    JOIN exam_sessions es ON es.id = ps.session_id
    JOIN users u ON u.id = es.user_id
    JOIN exams e ON e.id = es.exam_id
    WHERE prs.recording_bytes > 0
      AND ps.ended_at IS NOT NULL
      AND COALESCE(ps.ended_at, prs.ended_at, prs.started_at) >= ?
    ORDER BY prs.started_at DESC
  `).all(now() - recordingRetentionMs);
  res.json(recordings);
});

app.get('/api/proctoring/:sessionId/state', requireAuth, requireRole('student'), (req, res) => {
  const participant = getProctoringParticipant(req.params.sessionId);
  if (!participant || participant.studentId !== req.user.id) fail(404, 'Monitoring session not found.');
  if (participant.examStatus === 'submitted') {
    if (participant.proctorStatus !== 'ended') updateProctoringMode(req.params.sessionId, 'ended');
    return res.json({ status: 'ended', adminAvailable: false });
  }
  const adminAvailable = anyAdminIsAvailable();
  if (participant.proctorStatus === 'ended') {
    db.prepare(`
      UPDATE proctoring_sessions SET status = 'failed', ended_at = NULL, updated_at = ?
      WHERE session_id = ? AND status = 'ended'
    `).run(now(), req.params.sessionId);
    return res.json({ status: 'failed', adminAvailable });
  }
  if (participant.proctorStatus === 'live' && !adminAvailable) {
    updateProctoringMode(req.params.sessionId, 'recording');
    return res.json({ status: 'recording', adminAvailable });
  }
  db.prepare('UPDATE proctoring_sessions SET updated_at = ? WHERE session_id = ?')
    .run(now(), req.params.sessionId);
  res.json({ status: participant.proctorStatus, adminAvailable });
});

app.post('/api/proctoring/:sessionId/camera-status', requireAuth, requireRole('student'), (req, res) => {
  const participant = getProctoringParticipant(req.params.sessionId);
  if (!participant || participant.studentId !== req.user.id || participant.examStatus === 'submitted') {
    fail(404, 'Monitoring session not found.');
  }
  const status = req.body?.available === true ? 'recording' : 'failed';
  updateProctoringMode(req.params.sessionId, status);
  res.json({ status });
});

app.post('/api/proctoring/:sessionId/recording-retry', requireAuth, requireRole('student'), (req, res) => {
  const participant = getProctoringParticipant(req.params.sessionId);
  if (!participant || participant.studentId !== req.user.id || participant.examStatus === 'submitted') {
    fail(404, 'Monitoring session not found.');
  }
  const recording = db.prepare('SELECT status, recording_bytes AS bytes FROM proctoring_sessions WHERE session_id = ?')
    .get(req.params.sessionId);
  if (recording.status !== 'failed') fail(409, 'Recording does not need to be restarted.');
  if (recording.bytes >= maximumRecordingBytes) {
    fail(413, 'The recording reached its storage limit. Contact your administrator.');
  }
  updateProctoringMode(req.params.sessionId, 'recording');
  res.json({ status: 'recording' });
});

app.post('/api/proctoring/:sessionId/recordings', requireAuth, requireRole('student'), (req, res) => {
  const participant = getProctoringParticipant(req.params.sessionId);
  if (!participant || participant.studentId !== req.user.id || participant.examStatus === 'submitted') {
    fail(404, 'Monitoring session not found.');
  }
  if (participant.proctorStatus !== 'recording') fail(409, 'Recording is not currently required.');
  if (anyAdminIsAvailable()) fail(409, 'Recording is paused while an administrator is available.');
  const segmentId = randomUUID();
  const startedAt = now();
  db.prepare(`
    INSERT INTO proctoring_recording_segments (id, session_id, started_at)
    VALUES (?, ?, ?)
  `).run(segmentId, req.params.sessionId, startedAt);
  res.status(201).json({ segmentId });
});

app.post('/api/proctoring/:sessionId/recordings/:segmentId/finish', requireAuth, requireRole('student'), (req, res) => {
  const participant = getProctoringParticipant(req.params.sessionId);
  if (!participant || participant.studentId !== req.user.id) fail(404, 'Monitoring session not found.');
  db.prepare(`
    UPDATE proctoring_recording_segments SET ended_at = ?
    WHERE id = ? AND session_id = ? AND ended_at IS NULL
  `).run(now(), req.params.segmentId, req.params.sessionId);
  res.status(204).end();
});

app.get('/api/proctoring/:sessionId/signals', requireAuth, (req, res) => {
  const participant = getProctoringParticipant(req.params.sessionId);
  if (!participant) fail(404, 'Monitoring session not found.');
  const isAdmin = req.user.role === 'admin';
  if (!isAdmin && participant.studentId !== req.user.id) fail(404, 'Monitoring session not found.');
  const after = Number(req.query.after || 0);
  if (!Number.isSafeInteger(after) || after < 0) fail(400, 'Invalid signaling cursor.');
  const signals = (proctorSignals.get(req.params.sessionId) || [])
    .filter(signal => signal.id > after && signal.fromRole !== req.user.role);
  res.json({ signals });
});

app.delete('/api/proctoring/:sessionId/signals', requireAuth, requireRole('admin'), (req, res) => {
  const participant = getProctoringParticipant(req.params.sessionId);
  if (!participant || participant.examStatus === 'submitted') fail(404, 'Monitoring session not found.');
  if (!adminIsAvailable(req.user.id)) fail(409, 'Set yourself as available before monitoring a student live.');
  proctorSignals.delete(req.params.sessionId);
  res.status(204).end();
});

app.post('/api/proctoring/:sessionId/signals', requireAuth, (req, res) => {
  const participant = getProctoringParticipant(req.params.sessionId);
  if (!participant || participant.examStatus === 'submitted') fail(404, 'Monitoring session not found.');
  const isAdmin = req.user.role === 'admin';
  if (!isAdmin && participant.studentId !== req.user.id) fail(404, 'Monitoring session not found.');
  const { type, data } = req.body || {};
  if (!['offer', 'answer', 'ice'].includes(type)) fail(400, 'Invalid signaling message.');
  if ((type === 'offer' && !isAdmin) || (type === 'answer' && isAdmin)) fail(403, 'You cannot send this signaling message.');
  if (typeof data !== 'string' || !data.length || data.length > 300000) fail(400, 'Invalid signaling message.');
  const signals = proctorSignals.get(req.params.sessionId) || [];
  const id = (proctorSignalIds.get(req.params.sessionId) || 0) + 1;
  proctorSignalIds.set(req.params.sessionId, id);
  signals.push({ id, type, data, fromRole: req.user.role });
  if (signals.length > 500) signals.splice(0, signals.length - 500);
  proctorSignals.set(req.params.sessionId, signals);
  res.status(201).json({ id });
});

app.post('/api/proctoring/:sessionId/mode', requireAuth, requireRole('admin'), (req, res) => {
  const participant = getProctoringParticipant(req.params.sessionId);
  if (!participant || participant.examStatus === 'submitted') fail(404, 'Monitoring session not found.');
  const mode = req.body?.mode;
  if (mode !== 'live' && mode !== 'recording') fail(400, 'Invalid monitoring mode.');
  if (mode === 'recording' && participant.proctorStatus === 'failed') {
    return res.json({ status: 'failed' });
  }
  if (mode === 'live' && !adminIsAvailable(req.user.id)) {
    fail(409, 'Set yourself as available before monitoring a student live.');
  }
  updateProctoringMode(req.params.sessionId, mode);
  res.json({ status: mode });
});

app.post('/api/proctoring/:sessionId/recordings/:segmentId/chunks', requireAuth, requireRole('student'),
  express.raw({ type: 'video/webm', limit: maximumRecordingChunkBytes }),
  async (req, res) => {
    const participant = getProctoringParticipant(req.params.sessionId);
    if (!participant || participant.studentId !== req.user.id || participant.examStatus === 'submitted') {
      fail(404, 'Monitoring session not found.');
    }
    if (participant.proctorStatus !== 'recording') fail(409, 'Recording is not currently required.');
    if (anyAdminIsAvailable()) fail(409, 'Recording is paused while an administrator is available.');
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) fail(400, 'The recording chunk is empty.');
    const segment = db.prepare(`
      SELECT recording_bytes AS bytes FROM proctoring_recording_segments
      WHERE id = ? AND session_id = ? AND ended_at IS NULL
    `).get(req.params.segmentId, req.params.sessionId);
    if (!segment) fail(404, 'Recording segment not found.');
    const current = db.prepare('SELECT recording_bytes AS bytes FROM proctoring_sessions WHERE session_id = ?')
      .get(req.params.sessionId);
    if (current.bytes + req.body.length > maximumRecordingBytes) {
      updateProctoringMode(req.params.sessionId, 'failed');
      fail(413, 'The recording reached its storage limit. Contact your administrator.');
    }
    const recordingPath = path.join(recordingDirectory, `${req.params.segmentId}.webm`);
    try {
      if (segment.bytes === 0) await fs.promises.writeFile(recordingPath, req.body);
      else await fs.promises.appendFile(recordingPath, req.body);
      const savedAt = now();
      const saved = db.transaction(() => {
        const sessionUpdate = db.prepare(`
          UPDATE proctoring_sessions SET recording_bytes = recording_bytes + ?, updated_at = ?
          WHERE session_id = ? AND status = 'recording'
        `).run(req.body.length, savedAt, req.params.sessionId);
        if (!sessionUpdate.changes) return false;
        db.prepare(`
          UPDATE proctoring_recording_segments SET recording_bytes = recording_bytes + ?
          WHERE id = ? AND ended_at IS NULL
        `).run(req.body.length, req.params.segmentId);
        return true;
      })();
      if (!saved) {
        await fs.promises.truncate(recordingPath, segment.bytes);
        return res.status(409).json({ error: 'Recording is not currently required.' });
      }
    } catch (error) {
      updateProctoringMode(req.params.sessionId, 'failed');
      throw error;
    }
    res.status(204).end();
  });

app.get('/api/proctoring/admin/recordings/:segmentId', requireAuth, requireRole('admin'), async (req, res, next) => {
  const recording = db.prepare(`
    SELECT prs.recording_bytes AS bytes, prs.started_at AS startedAt,
           COALESCE(prs.ended_at, ps.ended_at) AS endedAt, ps.ended_at AS sessionEndedAt
    FROM proctoring_recording_segments prs
    JOIN proctoring_sessions ps ON ps.session_id = prs.session_id
    WHERE prs.id = ?
  `).get(req.params.segmentId);
  if (!recording || !recording.bytes || !recording.sessionEndedAt
    || !recording.endedAt || recording.sessionEndedAt < now() - recordingRetentionMs) {
    fail(404, 'This recording is unavailable or has expired.');
  }
  const recordingPath = path.join(recordingDirectory, `${req.params.segmentId}.webm`);
  try {
    await repairRecordingDuration(recordingPath, recording.endedAt - recording.startedAt);
    res.type('video/webm');
    res.set('Cache-Control', 'private, no-store');
    res.sendFile(recordingPath, error => { if (error) next(error); });
  } catch (error) {
    if (error.code === 'ENOENT') return next(new HttpError(404, 'This recording is unavailable or has expired.'));
    next(error);
  }
});

app.delete('/api/proctoring/admin/recordings/:segmentId', requireAuth, requireRole('admin'), async (req, res) => {
  const recording = db.prepare(`
    SELECT prs.session_id AS sessionId, prs.recording_bytes AS bytes,
           COALESCE(prs.ended_at, ps.ended_at) AS endedAt, ps.ended_at AS sessionEndedAt
    FROM proctoring_recording_segments prs
    JOIN proctoring_sessions ps ON ps.session_id = prs.session_id
    WHERE prs.id = ?
  `).get(req.params.segmentId);
  if (!recording || !recording.bytes || !recording.sessionEndedAt
    || recording.sessionEndedAt < now() - recordingRetentionMs) {
    fail(404, 'This recording is unavailable or has expired.');
  }

  const recordingPath = path.join(recordingDirectory, `${req.params.segmentId}.webm`);
  try {
    await fs.promises.unlink(recordingPath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const removeRecording = db.transaction(() => {
    const deleted = db.prepare(`
      DELETE FROM proctoring_recording_segments
      WHERE id = ? AND session_id = ?
    `).run(req.params.segmentId, recording.sessionId);
    if (!deleted.changes) return false;
    db.prepare(`
      UPDATE proctoring_sessions
      SET recording_bytes = CASE
        WHEN recording_bytes >= ? THEN recording_bytes - ?
        ELSE 0
      END
      WHERE session_id = ?
    `).run(recording.bytes, recording.bytes, recording.sessionId);
    return true;
  })();
  if (!removeRecording) fail(404, 'This recording is unavailable or has expired.');
  res.status(204).end();
});

app.post('/api/exams/:id/start', requireAuth, requireRole('student'), (req, res) => {
  const consentKey = `${req.user.id}:${req.params.id}`;
  if ((proctorConsents.get(consentKey) || 0) < now()) {
    proctorConsents.delete(consentKey);
    fail(403, 'Review and accept the camera monitoring notice before starting your exam.');
  }
  const exam = db.prepare("SELECT id, title, subject, version FROM exams WHERE id = ? AND status = 'published' AND is_published = 1 AND is_deleted = 0").get(req.params.id);
  if (!exam) fail(404, 'This assessment is not available.');
  const rows = db.prepare(`
    SELECT q.* FROM exam_questions eq JOIN questions q ON q.id = eq.question_id
    WHERE eq.exam_id = ? ORDER BY eq.position
  `).all(exam.id);
  if (rows.length < minimumExamQuestions || rows.length > maximumExamQuestions) {
    fail(409, `This assessment must have between ${minimumExamQuestions} and ${maximumExamQuestions} questions.`);
  }
  let session = db.prepare(`
    SELECT * FROM exam_sessions WHERE exam_id = ? AND user_id = ? AND status IN ('active', 'ready')
  `).get(exam.id, req.user.id);
  if (!session) {
    for (let i = rows.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [rows[i], rows[j]] = [rows[j], rows[i]];
    }
    const sessionId = randomUUID();
    const startedAt = now();
    const order = rows.map(row => row.id);
    const createSession = db.transaction(() => {
      const openSession = db.prepare(`
        SELECT * FROM exam_sessions WHERE exam_id = ? AND user_id = ? AND status IN ('active', 'ready')
      `).get(exam.id, req.user.id);
      if (openSession) return openSession;

      const previousAttempt = db.prepare(
        'SELECT 1 FROM attempts WHERE exam_id = ? AND user_id = ? LIMIT 1',
      ).get(exam.id, req.user.id);
      if (previousAttempt) fail(409, 'You have already submitted this assessment.');

      db.prepare(`
        INSERT INTO exam_sessions (id, user_id, exam_id, question_order_json, answers_json, active_index, question_started_at, started_at, status, exam_version)
        VALUES (?, ?, ?, ?, '{}', 0, ?, ?, 'active', ?)
      `).run(sessionId, req.user.id, exam.id, JSON.stringify(order), startedAt, startedAt, exam.version);
      return db.prepare('SELECT * FROM exam_sessions WHERE id = ?').get(sessionId);
    });
    session = createSession();
  }
  db.prepare('UPDATE exam_sessions SET student_exited_at = NULL WHERE id = ? AND user_id = ?')
    .run(session.id, req.user.id);
  const proctoring = db.prepare('SELECT status FROM proctoring_sessions WHERE session_id = ?').get(session.id);
  if (!proctoring) {
    const startedAt = now();
    db.prepare(`
      INSERT INTO proctoring_sessions (session_id, status, consented_at, started_at, updated_at)
      VALUES (?, 'recording', ?, ?, ?)
    `).run(session.id, now(), startedAt, startedAt);
  } else {
    db.prepare(`
      UPDATE proctoring_sessions SET status = 'recording', ended_at = NULL, updated_at = ?
      WHERE session_id = ?
    `).run(now(), session.id);
  }
  proctorConsents.delete(consentKey);
  const orderedRows = JSON.parse(session.question_order_json).map(id => rows.find(row => row.id === id));
  const remainingSeconds = examRemainingSeconds(session);
  res.status(201).json({
    sessionId: session.id,
    exam,
    currentIndex: session.active_index,
    remainingSeconds,
    durationSeconds: orderedRows.length * examMinutesPerQuestion * 60,
    examExpired: remainingSeconds <= 0,
    readyToSubmit: session.status === 'ready',
    answers: JSON.parse(session.answers_json),
    questions: orderedRows.map(row => questionView(row)),
  });
});

app.post('/api/exam-sessions/:id/exit', requireAuth, requireRole('student'), (req, res) => {
  const session = db.prepare(`
    SELECT exam_id AS examId FROM exam_sessions
    WHERE id = ? AND user_id = ? AND status IN ('active', 'ready')
  `).get(req.params.id, req.user.id);
  if (!session) fail(404, 'Active exam session not found.');

  const exitedAt = now();
  const registerExit = db.transaction(() => {
    const exited = db.prepare(`
      UPDATE exam_sessions SET student_exited_at = ?
      WHERE id = ? AND user_id = ? AND status IN ('active', 'ready')
        AND student_exited_at IS NULL
    `).run(exitedAt, req.params.id, req.user.id);
    if (!exited.changes) return false;
    db.prepare(`
      UPDATE proctoring_sessions SET status = 'failed', ended_at = NULL, updated_at = ?
      WHERE session_id = ?
    `).run(exitedAt, req.params.id);
    db.prepare(`
      INSERT INTO proctoring_exit_notifications (id, session_id, student_id, exam_id, exited_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(randomUUID(), req.params.id, req.user.id, session.examId, exitedAt);
    return true;
  })();
  if (!registerExit) return res.status(204).end();
  res.status(204).end();
});

app.post('/api/exam-sessions/:id/answer', requireAuth, requireRole('student'), (req, res) => {
  const session = db.prepare('SELECT * FROM exam_sessions WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user.id);
  if (!session) fail(404, 'Exam session not found.');
  if (session.status !== 'active') fail(409, 'This exam session is no longer active.');
  requireActiveMonitoring(session.id);
  const remainingSeconds = examRemainingSeconds(session);
  if (remainingSeconds <= 0) fail(409, 'The total exam time has expired.', 'TIME_EXPIRED');
  const order = JSON.parse(session.question_order_json);
  const questionIndex = Number(req.body?.questionIndex);
  const action = req.body?.action;
  if (!Number.isInteger(questionIndex) || questionIndex !== session.active_index || questionIndex >= order.length) {
    fail(409, 'Your exam position changed. Refresh the assessment and continue from the current question.');
  }
  if (!['save', 'next', 'previous', 'skip'].includes(action)) fail(400, 'Invalid exam action.');
  const questionId = order[questionIndex];
  const question = db.prepare('SELECT options_json FROM questions WHERE id = ?').get(order[questionIndex]);
  if (!question) fail(409, 'An assessment question is no longer available.');
  const options = JSON.parse(question.options_json);
  const answers = JSON.parse(session.answers_json);
  if (action === 'save') {
    const selectedIndex = req.body?.selectedIndex;
    if (!Number.isInteger(selectedIndex) || selectedIndex < 0 || selectedIndex >= options.length) fail(400, 'Choose one of the answer options.');
    answers[order[questionIndex]] = selectedIndex;
    db.prepare('UPDATE exam_sessions SET answers_json = ? WHERE id = ?').run(JSON.stringify(answers), session.id);
    return res.json({ saved: true, remainingSeconds });
  }
  if (action === 'skip') delete answers[questionId];
  else if (req.body?.selectedIndex !== null && req.body?.selectedIndex !== undefined) {
    const selectedIndex = Number(req.body.selectedIndex);
    if (Number.isInteger(selectedIndex) && selectedIndex >= 0 && selectedIndex < options.length) answers[order[questionIndex]] = selectedIndex;
  }
  if (action === 'previous') {
    const previousIndex = questionIndex - 1;
    if (previousIndex < 0) fail(400, 'There is no previous question.');
    const startedAt = now();
    db.prepare(`UPDATE exam_sessions
      SET answers_json = ?, active_index = ?, question_started_at = ?, status = 'active'
      WHERE id = ?`)
      .run(JSON.stringify(answers), previousIndex, startedAt, session.id);
    return res.json({
      readyToSubmit: false,
      currentIndex: previousIndex,
      remainingSeconds,
      answers,
    });
  }
  const nextIndex = questionIndex + 1;
  if (nextIndex === order.length) {
    db.prepare("UPDATE exam_sessions SET answers_json = ?, active_index = ?, status = 'ready' WHERE id = ?")
      .run(JSON.stringify(answers), nextIndex, session.id);
    return res.json({ readyToSubmit: true, currentIndex: nextIndex, remainingSeconds, answers });
  }
  db.prepare("UPDATE exam_sessions SET answers_json = ?, active_index = ?, question_started_at = ?, status = 'active' WHERE id = ?")
    .run(JSON.stringify(answers), nextIndex, now(), session.id);
  res.json({
    readyToSubmit: false,
    currentIndex: nextIndex,
    remainingSeconds,
    answers,
  });
});

app.post('/api/exam-sessions/:id/submit', requireAuth, requireRole('student'), (req, res) => {
  const session = db.prepare('SELECT * FROM exam_sessions WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user.id);
  if (!session) fail(404, 'Exam session not found.');
  if (session.status === 'submitted' && session.attempt_id) return res.json(attemptSubmissionView(session.attempt_id, req.user));
  const examExpired = session.status === 'active' && examRemainingSeconds(session) <= 0;
  if (session.status !== 'ready' && !examExpired) {
    if (session.status === 'active') fail(409, 'The total exam time has not expired yet.', 'TIME_REMAINING');
    fail(409, 'Answer or skip each question before submitting.');
  }
  const order = JSON.parse(session.question_order_json);
  const answers = JSON.parse(session.answers_json);
  const questions = db.prepare(`SELECT * FROM questions WHERE id IN (${order.map(() => '?').join(',')})`).all(...order);
  const byId = new Map(questions.map(question => [question.id, question]));
  let correctCount = 0;
  let wrongCount = 0;
  let unansweredCount = 0;
  for (const questionId of order) {
    const question = byId.get(questionId);
    if (!question) fail(409, 'An assessment question is no longer available.');
    const selected = answers[questionId];
    if (!Number.isInteger(selected)) unansweredCount++;
    else if (selected === question.correct_index) correctCount++;
    else wrongCount++;
  }
  const totalQuestions = order.length;
  const score = Math.round(correctCount * 100 / totalQuestions);
  const attemptId = randomUUID();
  const submittedAt = now();
  const exam = db.prepare('SELECT title FROM exams WHERE id = ?').get(session.exam_id);
  if (!exam) fail(404, 'Assessment not found.');
  const saveAttempt = db.transaction(() => {
    db.prepare(`
      INSERT INTO attempts (id, user_id, exam_id, session_id, score, correct_count, wrong_count, unanswered_count, total_questions, submitted_at, exam_version)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(attemptId, req.user.id, session.exam_id, session.id, score, correctCount, wrongCount, unansweredCount, totalQuestions, submittedAt, session.exam_version);
    const insertAnswer = db.prepare(`
      INSERT INTO attempt_answers
        (attempt_id, question_id, subject, level, question_text, options_json, correct_index, selected_index, is_correct)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const questionId of order) {
      const question = byId.get(questionId);
      const selected = Number.isInteger(answers[questionId]) ? answers[questionId] : null;
      insertAnswer.run(attemptId, questionId, question.subject, question.level, question.question_text,
        question.options_json, question.correct_index, selected, Number(selected !== null && selected === question.correct_index));
    }
    db.prepare("UPDATE exam_sessions SET status = 'submitted', attempt_id = ? WHERE id = ?").run(attemptId, session.id);
    const insertNotification = db.prepare(`
      INSERT INTO admin_notifications (id, user_id, type, title, message, reference_id, created_at)
      VALUES (?, ?, 'exam_submitted', 'Exam submitted', ?, ?, ?)
    `);
    const admins = db.prepare("SELECT id FROM users WHERE role = 'admin'").all();
    for (const admin of admins) {
      insertNotification.run(
        randomUUID(),
        admin.id,
        `${req.user.name} submitted ${exam.title}. The result is ready for review.`,
        attemptId,
        submittedAt,
      );
    }
  });
  saveAttempt();
  db.prepare("UPDATE proctoring_sessions SET status = 'ended', ended_at = ?, updated_at = ? WHERE session_id = ?")
    .run(submittedAt, submittedAt, session.id);
  proctorSignals.delete(session.id);
  proctorSignalIds.delete(session.id);
  res.status(201).json(attemptSubmissionView(attemptId, req.user));
});

app.get('/api/attempts', requireAuth, (req, res) => {
  const rows = req.user.role === 'admin'
    ? db.prepare(`
      SELECT a.id, u.name, u.email, e.title AS exam, a.score, a.correct_count AS correctCount,
             a.wrong_count AS wrongCount, a.unanswered_count AS unansweredCount,
             a.total_questions AS totalQuestions, a.submitted_at AS submittedAt,
             a.reviewed_at AS reviewedAt
      FROM attempts a JOIN users u ON u.id = a.user_id JOIN exams e ON e.id = a.exam_id
      ORDER BY a.submitted_at DESC
    `).all()
    : db.prepare(`
      SELECT a.id, u.name, u.email, e.title AS exam,
             CASE WHEN a.reviewed_at IS NOT NULL THEN a.score END AS score,
             CASE WHEN a.reviewed_at IS NOT NULL THEN a.correct_count END AS correctCount,
             CASE WHEN a.reviewed_at IS NOT NULL THEN a.wrong_count END AS wrongCount,
             CASE WHEN a.reviewed_at IS NOT NULL THEN a.unanswered_count END AS unansweredCount,
             CASE WHEN a.reviewed_at IS NOT NULL THEN a.total_questions END AS totalQuestions,
             a.submitted_at AS submittedAt, a.reviewed_at AS reviewedAt
      FROM attempts a JOIN users u ON u.id = a.user_id JOIN exams e ON e.id = a.exam_id
      WHERE a.user_id = ? AND e.is_deleted = 0 ORDER BY a.submitted_at DESC
    `).all(req.user.id);
  res.json(rows);
});

app.get('/api/attempts/:id', requireAuth, (req, res) => {
  res.json(attemptView(req.params.id, req.user));
});

app.patch('/api/attempts/:id/review', requireAuth, requireRole('admin'), (req, res) => {
  const releaseResult = db.transaction(() => {
    const attempt = db.prepare(`
      SELECT a.reviewed_at AS reviewedAt, a.user_id AS studentId, e.title AS examTitle
      FROM attempts a JOIN exams e ON e.id = a.exam_id
      WHERE a.id = ?
    `).get(req.params.id);
    if (!attempt) fail(404, 'Assessment result not found.');
    if (attempt.reviewedAt) return { id: req.params.id, reviewedAt: attempt.reviewedAt, status: 'checked' };

    const reviewedAt = now();
    const updated = db.prepare('UPDATE attempts SET reviewed_at = ? WHERE id = ? AND reviewed_at IS NULL')
      .run(reviewedAt, req.params.id);
    if (updated.changes) {
      db.prepare(`
        INSERT INTO student_notifications (id, user_id, type, title, message, reference_id, created_at)
        VALUES (?, ?, 'result_released', 'Result checked', ?, ?, ?)
      `).run(
        randomUUID(),
        attempt.studentId,
        `Your result for ${attempt.examTitle} is checked and ready to view.`,
        req.params.id,
        reviewedAt,
      );
    }
    return { id: req.params.id, reviewedAt, status: 'checked' };
  });
  res.json(releaseResult());
});

app.post('/api/exams/:id/attempt', requireAuth, requireRole('student'), (req, res) => {
  const attempt = db.prepare(`
    SELECT a.id FROM attempts a JOIN exams e ON e.id = a.exam_id
    WHERE a.exam_id = ? AND a.user_id = ? AND e.is_deleted = 0
  `).get(req.params.id, req.user.id);
  if (!attempt) fail(404, 'No submitted result exists for this assessment.');
  res.json(attemptView(attempt.id, req.user));
});

app.use('/api', (req, res) => res.status(404).json({ error: 'API route not found.' }));

const distDirectory = path.join(__dirname, '..', 'dist');
if (fs.existsSync(distDirectory)) {
  app.use(express.static(distDirectory));
  app.get(/^(?!\/api).*/, (req, res) => res.sendFile(path.join(distDirectory, 'index.html')));
}

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof SyntaxError && 'body' in error) return res.status(400).json({ error: 'Request body must be valid JSON.' });
  const status = Number.isInteger(error.status) ? error.status : 500;
  if (status >= 500) console.error(error);
  res.status(status).json({ error: status === 500 ? 'Something went wrong. Please try again.' : error.message, code: error.code });
});

async function cleanupExpiredRecordings() {
  const expired = db.prepare(`
    SELECT session_id AS sessionId FROM proctoring_sessions
    WHERE COALESCE(ended_at, started_at) < ?
  `).all(now() - recordingRetentionMs);
  for (const { sessionId } of expired) {
    const segments = db.prepare('SELECT id FROM proctoring_recording_segments WHERE session_id = ?').all(sessionId);
    let failed = false;
    for (const segment of segments) {
      const recordingPath = path.join(recordingDirectory, `${segment.id}.webm`);
      try {
        await fs.promises.unlink(recordingPath);
      } catch (error) {
        if (error.code !== 'ENOENT') {
          console.error(`Unable to remove expired recording segment ${segment.id}:`, error);
          failed = true;
          break;
        }
      }
    }
    if (!failed) {
      db.prepare('DELETE FROM proctoring_sessions WHERE session_id = ?').run(sessionId);
      proctorSignals.delete(sessionId);
      proctorSignalIds.delete(sessionId);
    }
  }
}

cleanupExpiredRecordings().catch(error => console.error('Unable to clean expired recordings:', error));
const recordingCleanupTimer = setInterval(() => {
  cleanupExpiredRecordings().catch(error => console.error('Unable to clean expired recordings:', error));
}, 60 * 60 * 1000);

const server = app.listen(port, host, () => {
  console.log(`Examly API listening on port ${port}`);
});


for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => {
    clearInterval(recordingCleanupTimer);
    db.close();
    process.exit(0);
  }));
}
