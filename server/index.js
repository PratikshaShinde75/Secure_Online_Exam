import crypto, { randomInt, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import express from 'express';

const scrypt = promisify(scryptCallback);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDirectory = path.join(__dirname, 'data');
const questionSeconds = 30;
const minimumExamQuestions = 5;
const maximumExamQuestions = 10;
fs.mkdirSync(dataDirectory, { recursive: true });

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
    UNIQUE (id, user_id)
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
if (db.pragma('index_list(attempts)').some(index => index.name === 'attempts_exam_user')) {
  db.exec('DROP INDEX attempts_exam_user');
}
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS attempts_exam_version_user ON attempts(exam_id, user_id, exam_version)');

const app = express();
const port = Number(process.env.PORT || 3001);
const host = '0.0.0.0';
const sessionLifetime = 12 * 60 * 60 * 1000;
const loginFailures = new Map();
const questionRemainingSeconds = (questionTimes, questionId, elapsed = 0) =>
  Math.ceil(Math.max(0, questionSeconds * 1000 - (questionTimes[questionId] || 0) - elapsed) / 1000);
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

function cleanEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function validateAccount({ name, email, password, mobile = '' }) {
  if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 100) {
    fail(400, 'Enter a name between 2 and 100 characters.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail(email))) fail(400, 'Enter a valid email address.');
  if (!passwordIsStrong(password)) fail(400, 'Password must be at least 8 characters and include uppercase and lowercase letters, a number, and a symbol.');
  if (typeof mobile !== 'string' || mobile.length > 30) fail(400, 'Enter a valid mobile number.');
}

function createUser({ name, email, mobile = '', passwordHash, role }) {
  const user = { id: randomUUID(), name: name.trim(), email: cleanEmail(email), mobile: mobile.trim(), role };
  db.prepare('INSERT INTO users (id, name, email, mobile, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(user.id, user.name, user.email, user.mobile, passwordHash, role, now());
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
    timeLimit: questionSeconds,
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
           u.email AS studentEmail, e.id AS examId, e.title AS examTitle, e.subject AS examSubject
    FROM attempts a
    JOIN users u ON u.id = a.user_id
    JOIN exams e ON e.id = a.exam_id
    WHERE a.id = ?
  `).get(attemptId);
  if (!attempt) fail(404, 'Assessment result not found.');
  if (requester.role !== 'admin' && requester.id !== attempt.studentId) fail(403, 'You do not have permission to view this result.');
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
           e.id AS examId, e.title AS examTitle, e.subject AS examSubject
    FROM attempts a JOIN exams e ON e.id = a.exam_id
    WHERE a.id = ?
  `).get(attemptId);
  if (!attempt) fail(404, 'Assessment result not found.');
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

app.post('/api/auth/setup-admin', async (req, res) => {
  if (db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").get().count > 0) {
    fail(409, 'An administrator account has already been set up.');
  }
  const payload = req.body || {};
  validateAccount(payload);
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
  validateAccount(payload);
  const passwordHash = await hashPassword(payload.password);
  let user;
  try {
    user = createUser({ ...payload, passwordHash, role: 'student' });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') fail(409, 'An account already uses that email address.');
    throw error;
  }
  issueSession(user, res);
  const adminCount = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").get().count;
  res.status(201).json({ user: userView(user), needsAdminSetup: adminCount === 0, needsStudentRegistration: false });
});

app.post('/api/auth/login', failedLogin, async (req, res) => {
  const email = cleanEmail(req.body?.email);
  const password = req.body?.password;
  const requestedRole = req.body?.role;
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
  const token = cookieValue(req);
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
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
    FROM attempts WHERE user_id = ? AND reviewed_at IS NOT NULL
  `).get(req.user.id);
  const questionsAnswered = db.prepare(`
    SELECT COUNT(*) AS count FROM attempt_answers aa
    JOIN attempts a ON a.id = aa.attempt_id
    WHERE a.user_id = ? AND a.reviewed_at IS NOT NULL AND aa.selected_index IS NOT NULL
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
             EXISTS (SELECT 1 FROM attempts a WHERE a.exam_id = e.id AND a.user_id = @userId
               AND a.exam_version = e.version) AS completed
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
  res.status(201).json({ id, title: title.trim(), subject: subject.trim(), status: 'Draft', count: uniqueIds.length, timePerQuestion: questionSeconds });
});

app.post('/api/exams/:id/publish', requireAuth, requireRole('admin'), (req, res) => {
  const exam = db.prepare(`
    SELECT e.id, e.status, COUNT(eq.question_id) AS count
    FROM exams e LEFT JOIN exam_questions eq ON eq.exam_id = e.id
    WHERE e.id = ? AND e.is_deleted = 0 GROUP BY e.id
  `).get(req.params.id);
  if (!exam) fail(404, 'Assessment not found.');
  if (exam.status !== 'published') fail(409, 'Archived assessments cannot be published.');
  if (exam.count < minimumExamQuestions) fail(409, `Add at least ${minimumExamQuestions} questions before publishing.`);
  if (exam.count > maximumExamQuestions) fail(409, `An assessment can have at most ${maximumExamQuestions} questions.`);
  db.prepare('UPDATE exams SET is_published = 1 WHERE id = ?').run(exam.id);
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

app.post('/api/exams/:id/start', requireAuth, requireRole('student'), (req, res) => {
  const exam = db.prepare("SELECT id, title, subject, version FROM exams WHERE id = ? AND status = 'published' AND is_published = 1 AND is_deleted = 0").get(req.params.id);
  if (!exam) fail(404, 'This assessment is not available.');
  if (db.prepare('SELECT id FROM attempts WHERE exam_id = ? AND user_id = ? AND exam_version = ?').get(exam.id, req.user.id, exam.version)) {
    fail(409, 'You have already submitted this assessment.');
  }
  const existingSession = db.prepare(`
    SELECT * FROM exam_sessions WHERE exam_id = ? AND user_id = ? AND status IN ('active', 'ready')
  `).get(exam.id, req.user.id);
  const rows = db.prepare(`
    SELECT q.* FROM exam_questions eq JOIN questions q ON q.id = eq.question_id
    WHERE eq.exam_id = ? ORDER BY eq.position
  `).all(exam.id);
  if (rows.length < minimumExamQuestions || rows.length > maximumExamQuestions) {
    fail(409, `This assessment must have between ${minimumExamQuestions} and ${maximumExamQuestions} questions.`);
  }
  let session = existingSession;
  if (!session) {
    for (let i = rows.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [rows[i], rows[j]] = [rows[j], rows[i]];
    }
    const sessionId = randomUUID();
    const startedAt = now();
    const order = rows.map(row => row.id);
    db.prepare(`
      INSERT INTO exam_sessions (id, user_id, exam_id, question_order_json, answers_json, active_index, question_started_at, started_at, status, exam_version)
      VALUES (?, ?, ?, ?, '{}', 0, ?, ?, 'active', ?)
    `).run(sessionId, req.user.id, exam.id, JSON.stringify(order), startedAt, startedAt, exam.version);
    session = db.prepare('SELECT * FROM exam_sessions WHERE id = ?').get(sessionId);
  }
  const orderedRows = JSON.parse(session.question_order_json).map(id => rows.find(row => row.id === id));
  const questionTimes = JSON.parse(session.question_times_json || '{}');
  const remainingByQuestion = Object.fromEntries(orderedRows.map((row, index) => {
    const elapsed = index === session.active_index && session.status === 'active'
      ? Math.max(0, now() - session.question_started_at)
      : 0;
    return [row.id, questionRemainingSeconds(questionTimes, row.id, elapsed)];
  }));
  const remainingSeconds = session.status === 'ready' ? 0 : remainingByQuestion[orderedRows[session.active_index]?.id] ?? 0;
  res.status(201).json({
    sessionId: session.id,
    exam,
    currentIndex: session.active_index,
    remainingSeconds,
    readyToSubmit: session.status === 'ready',
    timePerQuestion: questionSeconds,
    remainingByQuestion,
    answers: JSON.parse(session.answers_json),
    questions: orderedRows.map(row => questionView(row)),
  });
});

app.post('/api/exam-sessions/:id/answer', requireAuth, requireRole('student'), (req, res) => {
  const session = db.prepare('SELECT * FROM exam_sessions WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user.id);
  if (!session) fail(404, 'Exam session not found.');
  if (session.status !== 'active') fail(409, 'This exam session is no longer active.');
  const order = JSON.parse(session.question_order_json);
  const questionIndex = Number(req.body?.questionIndex);
  const action = req.body?.action;
  if (!Number.isInteger(questionIndex) || questionIndex !== session.active_index || questionIndex >= order.length) {
    fail(409, 'Your exam position changed. Refresh the assessment and continue from the current question.');
  }
  if (!['save', 'next', 'previous', 'skip'].includes(action)) fail(400, 'Invalid exam action.');
  const questionId = order[questionIndex];
  const questionTimes = JSON.parse(session.question_times_json || '{}');
  const elapsed = Math.max(0, now() - session.question_started_at);
  const timeUsed = Math.min(questionSeconds * 1000, (questionTimes[questionId] || 0) + elapsed);
  const expired = timeUsed >= questionSeconds * 1000;
  const question = db.prepare('SELECT options_json FROM questions WHERE id = ?').get(order[questionIndex]);
  if (!question) fail(409, 'An assessment question is no longer available.');
  const options = JSON.parse(question.options_json);
  const answers = JSON.parse(session.answers_json);
  if (action === 'save') {
    if (expired) fail(409, 'The 30-second limit for this question has expired.', 'TIME_EXPIRED');
    const selectedIndex = req.body?.selectedIndex;
    if (!Number.isInteger(selectedIndex) || selectedIndex < 0 || selectedIndex >= options.length) fail(400, 'Choose one of the answer options.');
    answers[order[questionIndex]] = selectedIndex;
    db.prepare('UPDATE exam_sessions SET answers_json = ? WHERE id = ?').run(JSON.stringify(answers), session.id);
    return res.json({ saved: true, timePerQuestion: questionSeconds });
  }
  questionTimes[questionId] = timeUsed;
  if (action === 'skip') delete answers[questionId];
  else if (!expired && req.body?.selectedIndex !== null && req.body?.selectedIndex !== undefined) {
    const selectedIndex = Number(req.body.selectedIndex);
    if (Number.isInteger(selectedIndex) && selectedIndex >= 0 && selectedIndex < options.length) answers[order[questionIndex]] = selectedIndex;
  }
  if (action === 'previous') {
    const previousIndex = questionIndex - 1;
    if (previousIndex < 0) fail(400, 'There is no previous question.');
    const previousQuestionId = order[previousIndex];
    const previousRemaining = Math.max(0, questionSeconds * 1000 - (questionTimes[previousQuestionId] || 0));
    if (previousRemaining <= 0) fail(409, 'No time remains for the previous question.');
    const startedAt = now();
    db.prepare(`UPDATE exam_sessions
      SET answers_json = ?, question_times_json = ?, active_index = ?, question_started_at = ?, status = 'active'
      WHERE id = ?`)
      .run(JSON.stringify(answers), JSON.stringify(questionTimes), previousIndex, startedAt, session.id);
    const remainingByQuestion = Object.fromEntries(order.map(id => [id, questionRemainingSeconds(questionTimes, id)]));
    return res.json({
      readyToSubmit: false,
      currentIndex: previousIndex,
      timePerQuestion: remainingByQuestion[previousQuestionId],
      remainingByQuestion,
      answers,
    });
  }
  const nextIndex = questionIndex + 1;
  if (nextIndex === order.length) {
    db.prepare("UPDATE exam_sessions SET answers_json = ?, question_times_json = ?, active_index = ?, status = 'ready' WHERE id = ?")
      .run(JSON.stringify(answers), JSON.stringify(questionTimes), nextIndex, session.id);
    return res.json({ readyToSubmit: true, currentIndex: nextIndex, answers });
  }
  const nextQuestionId = order[nextIndex];
  const remaining = Math.max(0, questionSeconds * 1000 - (questionTimes[nextQuestionId] || 0));
  db.prepare("UPDATE exam_sessions SET answers_json = ?, question_times_json = ?, active_index = ?, question_started_at = ?, status = 'active' WHERE id = ?")
    .run(JSON.stringify(answers), JSON.stringify(questionTimes), nextIndex, now(), session.id);
  const remainingByQuestion = Object.fromEntries(order.map(id => [id, questionRemainingSeconds(questionTimes, id)]));
  res.json({
    readyToSubmit: false,
    currentIndex: nextIndex,
    timePerQuestion: Math.ceil(remaining / 1000),
    remainingByQuestion,
    answers,
  });
});

app.post('/api/exam-sessions/:id/submit', requireAuth, requireRole('student'), (req, res) => {
  const session = db.prepare('SELECT * FROM exam_sessions WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user.id);
  if (!session) fail(404, 'Exam session not found.');
  if (session.status === 'submitted' && session.attempt_id) return res.json(attemptSubmissionView(session.attempt_id, req.user));
  if (session.status !== 'ready') fail(409, 'Answer or skip each question before submitting.');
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
  });
  saveAttempt();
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
      WHERE a.user_id = ? ORDER BY a.submitted_at DESC
    `).all(req.user.id);
  res.json(rows);
});

app.get('/api/attempts/:id', requireAuth, (req, res) => {
  res.json(attemptView(req.params.id, req.user));
});

app.patch('/api/attempts/:id/review', requireAuth, requireRole('admin'), (req, res) => {
  const attempt = db.prepare('SELECT reviewed_at AS reviewedAt FROM attempts WHERE id = ?').get(req.params.id);
  if (!attempt) fail(404, 'Assessment result not found.');
  if (attempt.reviewedAt) return res.json({ id: req.params.id, reviewedAt: attempt.reviewedAt, status: 'checked' });
  const reviewedAt = now();
  db.prepare('UPDATE attempts SET reviewed_at = ? WHERE id = ? AND reviewed_at IS NULL').run(reviewedAt, req.params.id);
  res.json({ id: req.params.id, reviewedAt, status: 'checked' });
});

app.post('/api/exams/:id/attempt', requireAuth, requireRole('student'), (req, res) => {
  const attempt = db.prepare('SELECT id FROM attempts WHERE exam_id = ? AND user_id = ?').get(req.params.id, req.user.id);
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

const server = app.listen(port, host, () => {
  console.log(`Examly API listening on port ${port}`);
});


for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => {
    db.close();
    process.exit(0);
  }));
}
