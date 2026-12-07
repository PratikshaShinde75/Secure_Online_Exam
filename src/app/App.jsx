import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity, ArrowDownToLine, ArrowLeft, ArrowRight, BadgeCheck, BookOpen,
  Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Clock3,
  Eye, EyeOff, FileBarChart2, FileCheck2, GraduationCap, LayoutDashboard,
  LockKeyhole, LogOut, Mail, Menu, Plus, Search, Settings2, ShieldCheck, Trash2, Users, X
} from 'lucide-react';

async function api(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });
  if (response.status === 204) return null;
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error || 'The request could not be completed.');
    error.status = response.status;
    error.code = result.code;
    throw error;
  }
  return result;
}

const json = value => JSON.stringify(value);
const fullDate = value => new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const minimumExamQuestions = 5;
const maximumExamQuestions = 10;

function Brand({ compact = false }) {
  return <div className={`brand ${compact ? 'brand-compact' : ''}`}>
    <span className="brand-mark"><ShieldCheck size={19} strokeWidth={2.2} /></span>
    {!compact && <span>exam<span className="brand-light">ly</span></span>}
  </div>;
}

function AuthPage({ needsAdminSetup, needsStudentRegistration, onAuthenticated }) {
  const [role, setRole] = useState('admin');
  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    window.localStorage.removeItem('examly.lastEmail.admin');
    window.localStorage.removeItem('examly.lastEmail.student');
  }, []);
  const isSetup = needsAdminSetup && role === 'admin';
  const isRegister = role === 'student' && mode === 'register';

  const submit = async event => {
    event.preventDefault();
    setMessage('');
    setLoading(true);
    try {
      const endpoint = isSetup ? '/api/auth/setup-admin' : isRegister ? '/api/auth/register' : '/api/auth/login';
      const result = await api(endpoint, {
        method: 'POST',
        body: json({ name, email, mobile, password, role }),
      });
      onAuthenticated(result);
    } catch (error) {
      setMessage(error.message);
    } finally {
      setLoading(false);
    }
  };
  return <main className="auth-page">
    <div className="auth-left">
      <header className="auth-header"><Brand /><span className="secure-label"><LockKeyhole size={13} /> Secure assessment space</span></header>
      <div className="auth-content">
        <div className="eyebrow"><span className="eyebrow-dot" /> Online assessment workspace</div>
        <h1>Make every<br /><span>answer count.</span></h1>
        <p className="auth-copy">A focused space for students to take assessments and for educators to understand learning progress.</p>
        <div className="auth-proof">
          <div className="proof-icon"><ShieldCheck size={20} /></div>
          <div><strong>Private accounts</strong><span>Passwords are securely hashed</span></div>
          <div className="proof-divider" />
          <div className="proof-icon proof-icon-lime"><Clock3 size={19} /></div>
          <div><strong>Timed questions</strong><span>30 seconds for every question</span></div>
        </div>
      </div>
      <div className="auth-bottom"><span>© {new Date().getFullYear()} Examly</span><span>One question at a time.</span></div>
    </div>
    <div className="auth-right">
      <form className="login-card" onSubmit={submit}>
        <div className="login-heading">
          <div className="login-icon"><LockKeyhole size={19} /></div>
          <span className="overline">{isSetup ? 'FIRST-TIME SETUP' : isRegister ? 'STUDENT ACCOUNT' : 'ACCOUNT ACCESS'}</span>
          <h2>{isSetup ? 'Create administrator' : isRegister ? 'Create your account' : 'Sign in'}</h2>
          <p>{isSetup ? 'Set up the first administrator for this workspace.' : isRegister ? 'Register to take available assessments.' : 'Use your registered email and password.'}</p>
        </div>
        <div className="role-switch" aria-label="Choose account type">
          <button type="button" className={role === 'admin' ? 'role-active' : ''} onClick={() => { setRole('admin'); setMode('login'); setEmail(''); setPassword(''); setName(''); setMobile(''); setMessage(''); }}><ShieldCheck size={15} />Admin</button>
          <button type="button" className={role === 'student' ? 'role-active' : ''} onClick={() => { setRole('student'); setMode(needsStudentRegistration ? 'register' : 'login'); setEmail(''); setPassword(''); setName(''); setMobile(''); setMessage(''); }}><GraduationCap size={16} />Student</button>
        </div>
        {(isSetup || isRegister) && <label className="field-label">Full name<input autoComplete="name" value={name} onChange={event => setName(event.target.value)} placeholder="Your full name" required /></label>}
        {(isSetup || isRegister) && <label className="field-label">Mobile number <span className="optional-label">Optional</span><input type="tel" autoComplete="tel" value={mobile} onChange={event => setMobile(event.target.value)} placeholder="For account contact details" /></label>}
        <label className="field-label">Email address<div className="input-icon"><Mail size={16} /><input type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="you@example.com" required /></div></label>
        <label className="field-label">Password<div className="input-icon"><LockKeyhole size={16} /><input type={showPassword ? 'text' : 'password'} autoComplete={isRegister || isSetup ? 'new-password' : 'current-password'} value={password} onChange={event => setPassword(event.target.value)} placeholder="8+ characters, upper/lower, number, symbol" required /><button className="password-visibility" type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button></div></label>
        {(isSetup || isRegister) && <p className="auth-hint"><BadgeCheck size={14} /> Use at least 8 characters including uppercase, lowercase, a number, and a symbol.</p>}
        {message && <div className="inline-notice" role="alert">{message}</div>}
        <button className="button button-dark button-full" disabled={loading}>{loading ? 'Please wait…' : isSetup ? 'Create administrator' : isRegister ? 'Create student account' : 'Sign in'}<ArrowRight size={16} /></button>
        {role === 'student' && <div className="auth-footnote">{isRegister ? 'Already registered?' : 'Need a student account?'} <button type="button" className="text-button" onClick={() => { setMessage(''); setMode(isRegister ? 'login' : 'register'); }}>{isRegister ? 'Sign in' : 'Register'}</button></div>}
        {isSetup && <p className="setup-notice">Administrator setup is available only until the first admin account is created.</p>}
      </form>
    </div>
  </main>;
}

function StatCard({ title, value, note, icon: Icon, tone }) {
  return <div className="stat-card"><div className="stat-top"><span>{title}</span><span className={`stat-icon ${tone}`}><Icon size={17} /></span></div><div className="stat-number">{value}</div><div className="stat-note">{note}</div></div>;
}

function EmptyState({ icon: Icon = BookOpen, children }) {
  return <div className="empty-state"><Icon size={20} /><span>{children}</span></div>;
}

function ExamTable({ exams, admin, onStart, onDelete, onPublish, hideActions = false }) {
  if (!exams.length) return <EmptyState icon={FileCheck2}>{admin ? 'No assessments yet.' : 'No exams are available right now. Check back after your admin publishes one.'}</EmptyState>;
  return <div className="table-wrap"><table><thead><tr><th>ASSESSMENT</th><th>CREATED</th><th>QUESTIONS</th><th>STATUS</th>{!hideActions && <th>ACTIONS</th>}</tr></thead><tbody>
    {exams.map(exam => {
      const state = admin ? exam.status : exam.completed ? 'Completed' : 'Published';
      return <tr key={exam.id}><td><div className="table-title">{exam.title}</div><div className="table-subtitle">{exam.subject}</div></td><td className="table-muted">{fullDate(exam.createdAt)}</td><td>{exam.count} questions · 30 sec each</td><td><span className={`status-pill ${state === 'Published' ? 'status-live' : state === 'Archived' ? 'status-progress' : state === 'Completed' ? 'status-complete' : 'status-upcoming'}`}><span />{state}</span></td>{!hideActions && <td>{admin
        ? <div className="table-actions">{onPublish && exam.status === 'Draft' && exam.count >= minimumExamQuestions && exam.count <= maximumExamQuestions && <button className="text-button" onClick={() => onPublish(exam)}><CheckCircle2 size={13} />Publish</button>}{onDelete && <button className="text-button danger-text" disabled={exam.hasOpenSessions} title={exam.hasOpenSessions ? 'Assessments with active student exams cannot be deleted.' : exam.hasAttempts ? 'Remove from students; submitted results will be preserved.' : 'Delete assessment'} onClick={() => onDelete(exam)}><Trash2 size={13} />Delete</button>}</div>
        : <button className="text-button" aria-label={exam.completed ? 'Assessment completed' : 'Start exam'} disabled={exam.completed} onClick={() => onStart(exam)}>{exam.completed ? 'Completed' : 'Start exam'}{exam.completed ? <CheckCircle2 size={14} /> : <ArrowRight size={14} />}</button>}</td>}</tr>;
    })}
  </tbody></table></div>;
}

function ResultsTable({ rows, onView, isAdmin }) {
  if (!rows.length) return <EmptyState icon={FileBarChart2}>Results appear after students submit an assessment.</EmptyState>;
  return <div className="table-wrap"><table><thead><tr><th>STUDENT</th><th>ASSESSMENT</th><th>SUBMITTED</th><th>SCORE</th><th>CORRECT / WRONG</th><th>REVIEW</th><th /></tr></thead><tbody>
    {rows.map(row => <tr key={row.id}><td><div className="student-cell"><span className="avatar">{row.name.split(' ').map(part => part[0]).join('')}</span><div><div className="table-title">{row.name}</div><div className="table-subtitle">{row.email}</div></div></div></td><td>{row.exam}</td><td className="table-muted">{fullDate(row.submittedAt)}</td><td><strong className={row.score == null ? 'score-neutral' : row.score >= 60 ? 'score-good' : 'score-neutral'}>{row.score == null ? '—' : `${row.score}%`}</strong></td><td>{row.correctCount == null ? '—' : `${row.correctCount} / ${row.wrongCount}`}</td><td><span className={`status-pill ${row.reviewedAt ? 'status-complete' : 'status-progress'}`}><span />{row.reviewedAt ? 'Checked' : 'Pending'}</span></td><td>{isAdmin || row.reviewedAt ? <button className="text-button" onClick={() => onView(row.id)}>{isAdmin && !row.reviewedAt ? 'Check' : 'Analysis'} <ArrowRight size={13} /></button> : <span className="table-muted">Waiting</span>}</td></tr>)}
  </tbody></table></div>;
}

function QuestionModal({ question, assessmentId, assessments, onClose, onSave }) {
  const [form, setForm] = useState(question || { subject: 'Mathematics', level: 'Medium', text: '', options: ['', '', '', ''], correctIndex: 0, assessmentId: assessmentId || '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const update = (key, value) => setForm(previous => ({ ...previous, [key]: value }));
  const save = async () => {
    setSaving(true);
    setError('');
    try { await onSave(form); }
    catch (requestError) { setError(requestError.message); }
    finally { setSaving(false); }
  };
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><section className="modal question-modal">
    <div className="modal-header"><div><span className="overline">QUESTION BANK</span><h2>{question ? 'Edit question' : 'Add a question'}</h2><p>Questions are timed for 30 seconds in every assessment.</p></div><button className="icon-button" onClick={onClose} aria-label="Close"><X size={19} /></button></div>
    <label className="field-label">Question<input value={form.text} onChange={event => update('text', event.target.value)} placeholder="Write the question" maxLength={2000} /></label>
    <div className="form-grid"><label className="field-label">Subject<input value={form.subject} onChange={event => update('subject', event.target.value)} placeholder="e.g. Mathematics" maxLength={80} /></label><label className="field-label">Difficulty<select value={form.level} onChange={event => update('level', event.target.value)}>{['Easy', 'Medium', 'Hard'].map(level => <option key={level}>{level}</option>)}</select></label></div>
    {!question && <label className="field-label">Assessment<select value={form.assessmentId || ''} onChange={event => update('assessmentId', event.target.value)}><option value="" disabled>Choose an assessment</option>{assessments.filter(assessment => assessment.status !== 'Archived' && assessment.count < maximumExamQuestions).map(assessment => <option key={assessment.id} value={assessment.id}>{assessment.title} · {assessment.count} questions</option>)}</select></label>}
    <div className="options-editor"><div className="options-label">FOUR ANSWER OPTIONS <span>Select the correct answer</span></div>{form.options.map((option, index) => <label className={`option-edit ${form.correctIndex === index ? 'option-correct' : ''}`} key={index}><input type="radio" name="correct-answer" checked={form.correctIndex === index} onChange={() => update('correctIndex', index)} /><span className="option-letter">{String.fromCharCode(65 + index)}</span><input value={option} onChange={event => update('options', form.options.map((value, i) => i === index ? event.target.value : value))} placeholder={`Option ${String.fromCharCode(65 + index)}`} maxLength={500} /></label>)}</div>
    {error && <div className="inline-notice" role="alert">{error}</div>}
    <div className="modal-actions"><button className="button button-quiet" onClick={onClose}>Cancel</button><button className="button button-dark" disabled={saving || !form.text.trim() || form.options.some(option => !option.trim()) || (!question && !form.assessmentId)} onClick={save}>{saving ? 'Saving…' : 'Save question'}<Check size={15} /></button></div>
  </section></div>;
}

function ExamModal({ onClose, onSave }) {
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setSaving(true);
    setError('');
    try { await onSave({ title, subject, questionIds: [] }); }
    catch (requestError) { setError(requestError.message); }
    finally { setSaving(false); }
  };
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><section className="modal exam-modal">
    <div className="modal-header"><div><span className="overline">ASSESSMENT BUILDER</span><h2>Create assessment</h2><p>Add 5 to 10 questions from its Question Bank group. Publish it when it has at least 5 questions.</p></div><button className="icon-button" onClick={onClose} aria-label="Close"><X size={19} /></button></div>
    <div className="form-grid"><label className="field-label">Assessment name<input value={title} onChange={event => setTitle(event.target.value)} placeholder="e.g. Mathematics fundamentals" maxLength={120} /></label><label className="field-label">Subject<input value={subject} onChange={event => setSubject(event.target.value)} placeholder="e.g. Mathematics" maxLength={80} /></label></div>
    {error && <div className="inline-notice" role="alert">{error}</div>}
    <div className="modal-actions"><button className="button button-quiet" onClick={onClose}>Cancel</button><button className="button button-dark" disabled={saving || !title.trim() || !subject.trim()} onClick={save}>{saving ? 'Saving…' : 'Create assessment'}<ArrowRight size={15} /></button></div>
  </section></div>;
}

function ExamSelectionModal({ exams, onClose, onStart }) {
  const [selectedId, setSelectedId] = useState('');
  const selectedExam = exams.find(exam => exam.id === selectedId);
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><section className="modal exam-selection-modal">
    <div className="modal-header"><div><span className="overline">STUDENT EXAMS</span><h2>Choose an assessment</h2><p>Select which exam you want to take before starting the timer.</p></div><button className="icon-button" onClick={onClose} aria-label="Close"><X size={19} /></button></div>
    <div className="exam-choice-list">{exams.map(exam => <label className={`exam-choice ${selectedId === exam.id ? 'exam-choice-selected' : ''}`} key={exam.id}>
      <input type="radio" name="exam-choice" value={exam.id} checked={selectedId === exam.id} onChange={() => setSelectedId(exam.id)} />
      <span className="exam-choice-copy"><strong>{exam.title}</strong><small>{exam.subject}</small></span>
      <span className="exam-choice-details"><span>{exam.count} questions</span><span>30 sec each</span></span>
    </label>)}</div>
    {!exams.length && <div className="empty-state"><FileCheck2 size={20} /><span>No uncompleted assessments are available.</span></div>}
    <div className="modal-actions"><button className="button button-quiet" onClick={onClose}>Cancel</button><button className="button button-dark" disabled={!selectedExam} onClick={() => selectedExam && onStart(selectedExam)}><FileCheck2 size={15} />Start selected exam</button></div>
  </section></div>;
}

function ExamRunner({ exam, onExit, onComplete }) {
  const [session, setSession] = useState(null);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState({});
  const [remainingByQuestion, setRemainingByQuestion] = useState({});
  const [seconds, setSeconds] = useState(30);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const pendingSave = useRef(Promise.resolve());
  const question = session?.questions[index];

  useEffect(() => {
    api(`/api/exams/${exam.id}/start`, { method: 'POST' })
      .then(result => {
        setSession(result);
        setIndex(result.currentIndex);
        setSeconds(result.remainingSeconds);
        setAnswers(result.answers || {});
        setRemainingByQuestion(result.remainingByQuestion || {});
        setReady(result.readyToSubmit);
      })
      .catch(requestError => setError(requestError.message));
  }, [exam.id]);

  const advance = useCallback(async action => {
    if (!session || lock.current || ready || !question) return;
    lock.current = true;
    setBusy(true);
    setError('');
    const selectedIndex = answers[question.id] ?? null;
    try {
      await pendingSave.current;
      const result = await api(`/api/exam-sessions/${session.sessionId}/answer`, {
        method: 'POST',
        body: json({ action, questionIndex: index, selectedIndex }),
      });
      if (result.answers) setAnswers(result.answers);
      if (result.remainingByQuestion) setRemainingByQuestion(result.remainingByQuestion);
      if (result.readyToSubmit) setReady(true);
      else {
        setIndex(result.currentIndex);
        setSeconds(result.timePerQuestion ?? 0);
      }
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }, [session, ready, question, answers, index]);

  useEffect(() => {
    if (!session || ready || busy) return undefined;
    if (seconds <= 0) {
      advance('next');
      return undefined;
    }
    const timer = window.setTimeout(() => setSeconds(value => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [session, ready, busy, seconds, advance]);

  const chooseAnswer = selectedIndex => {
    if (!question || busy || seconds <= 0) return;
    setAnswers(previous => ({ ...previous, [question.id]: selectedIndex }));
    pendingSave.current = pendingSave.current.catch(() => undefined).then(() => api(`/api/exam-sessions/${session.sessionId}/answer`, {
      method: 'POST',
      body: json({ action: 'save', questionIndex: index, selectedIndex }),
    })).catch(requestError => {
      if (requestError.code !== 'TIME_EXPIRED') setError(requestError.message);
    });
  };

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await api(`/api/exam-sessions/${session.sessionId}/submit`, { method: 'POST', body: '{}' });
      onComplete(result);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  if (error && !session) return <div className="exam-wrap"><div className="exam-confirm"><div className="complete-icon"><FileCheck2 size={26} /></div><h2>Assessment unavailable</h2><p>{error}</p><button className="button button-dark" onClick={onExit}>Back to assessments</button></div></div>;
  if (!session) return <div className="exam-wrap"><div className="exam-confirm"><div className="complete-icon"><Clock3 size={26} /></div><h2>Preparing your assessment…</h2><p>Your questions are being randomized. Each one has a 30-second timer.</p></div></div>;

  if (ready) return <div className="exam-wrap"><header className="exam-topbar"><Brand compact /><span className="exam-top-title">{exam.title}</span><button className="button button-quiet exit-exam" onClick={onExit}><X size={15} /> Exit</button></header><div className="exam-confirm"><div className="complete-icon"><FileCheck2 size={26} /></div><span className="overline">READY TO SUBMIT?</span><h2>You've reached the end.</h2><p>Your answers have been saved. Submit to calculate your score and view the full answer analysis.</p>{error && <div className="inline-notice" role="alert">{error}</div>}<div className="finish-actions"><button className="button button-quiet" onClick={onExit}>Submit later</button><button className="button button-dark" disabled={busy} onClick={submit}>{busy ? 'Submitting…' : 'Submit assessment'}<ArrowRight size={15} /></button></div></div></div>;

  if (!question) return <div className="exam-wrap"><div className="exam-confirm"><h2>Question unavailable</h2><p>Return to the assessment list and contact your administrator.</p><button className="button button-dark" onClick={onExit}>Back to assessments</button></div></div>;
  const canGoPrevious = index > 0 && (remainingByQuestion[session.questions[index - 1].id] ?? 0) > 0;
  const mins = Math.floor(seconds / 60).toString().padStart(2, '0');
  const secs = (seconds % 60).toString().padStart(2, '0');
  return <div className="exam-wrap">
    <header className="exam-topbar"><Brand compact /><span className="exam-top-title">{exam.title}</span><button className="button button-quiet exit-exam" onClick={onExit}><X size={15} /> Exit</button></header>
    <div className="exam-progress-head"><div><span>QUESTION {String(index + 1).padStart(2, '0')}</span><span>OF {String(session.questions.length).padStart(2, '0')}</span></div><div className={`exam-timer ${seconds < 10 ? 'timer-low' : ''}`}><Clock3 size={15} />{mins}:{secs}</div></div>
    <ProgressBar value={((index + 1) / session.questions.length) * 100} />
    <div className="exam-content"><div className="question-meta"><span className="subject-tag">{question.subject}</span><span>{question.level} · 30 sec</span></div><h1>{question.text}</h1>
      <div className="exam-options">{question.options.map((option, optionIndex) => <button key={optionIndex} className={`exam-option ${answers[question.id] === optionIndex ? 'exam-option-selected' : ''}`} disabled={busy || seconds <= 0} onClick={() => chooseAnswer(optionIndex)}><span>{String.fromCharCode(65 + optionIndex)}</span>{option}{answers[question.id] === optionIndex && <Check size={17} />}</button>)}</div>
      {error && <div className="inline-notice" role="alert">{error}</div>}
      <div className="exam-controls"><span className="exam-response-note">{busy ? 'Saving your answer…' : 'Your answer is saved when you continue.'}</span><div className="exam-nav-actions"><button className="skip-link previous-link" disabled={busy || !canGoPrevious} onClick={() => advance('previous')}><ArrowLeft size={14} /> Previous</button><button className="skip-link" disabled={busy} onClick={() => advance('skip')}>Skip question <ArrowRight size={14} /></button><button className="button button-dark" disabled={busy} onClick={() => advance('next')}>{busy ? 'Saving…' : index === session.questions.length - 1 ? 'Finish questions' : 'Next question'}<ArrowRight size={15} /></button></div></div>
      <div className="exam-foot"><ShieldCheck size={14} /> 30 seconds per question · progress is saved on the server.</div>
    </div>
  </div>;
}

function ProgressBar({ value }) {
  return <div className="progress-track"><span className="progress-fill green" style={{ width: `${value}%` }} /></div>;
}

function ResultDetails({ result, onClose, isAdmin, onReview }) {
  const [reviewing, setReviewing] = useState(false);
  const [reviewError, setReviewError] = useState('');

  const markChecked = async () => {
    setReviewing(true);
    setReviewError('');
    try { await onReview(result.id); }
    catch (error) { setReviewError(error.message); }
    finally { setReviewing(false); }
  };

  if (result.status === 'pending_review' && !isAdmin) return <div className="result-page">
    <div className="result-top"><Brand compact /><button className="button button-quiet" onClick={onClose}><ArrowLeft size={15} /> Back</button></div>
    <div className="result-card result-card-wide pending-review-card">
      <div className="result-medallion result-needs-work"><Clock3 size={27} /></div>
      <span className="overline">SUBMISSION RECEIVED</span><h1>Waiting for admin review</h1>
      <p className="result-sub">{result.exam.title} · {fullDate(result.submittedAt)}</p>
      <div className="review-notice review-notice-pending">Your score and answer analysis will appear here after the administrator checks this submission.</div>
      <button className="button button-dark button-full result-done" onClick={onClose}>Back to dashboard<ArrowRight size={15} /></button>
    </div>
  </div>;

  const score = result.score;
  return <div className="result-page">
    <div className="result-top"><Brand compact /><button className="button button-quiet" onClick={onClose}><ArrowLeft size={15} /> Back</button></div>
    <div className="result-card result-card-wide">
      <div className={`result-medallion ${score >= 60 ? '' : 'result-needs-work'}`}>{score >= 60 ? <CheckCircle2 size={29} /> : <Activity size={27} />}</div>
      <span className="overline">{result.reviewedAt ? 'CHECKED RESULT' : 'ADMIN REVIEW'}</span><h1>{result.exam.title}</h1>
      <p className="result-sub">{result.student.name} · {fullDate(result.submittedAt)}</p>
      <div className={`review-notice ${result.reviewedAt ? 'review-notice-checked' : 'review-notice-pending'}`}>{result.reviewedAt ? 'This result has been checked and released to the student.' : 'Review the automatically calculated answers, then mark this submission as checked to release the result.'}</div>
      <div className="score-box"><div><span>SCORE</span><strong>{score}<small>%</small></strong></div><div className="score-divider" /><div><span>CORRECT</span><strong>{result.correctCount}<small> / {result.totalQuestions}</small></strong></div><div className="score-divider" /><div><span>WRONG</span><strong>{result.wrongCount}</strong></div><div className="score-divider" /><div><span>UNANSWERED</span><strong>{result.unansweredCount}</strong></div></div>
      <section className="answer-review"><div className="answer-review-heading"><div><h2>Answer-by-answer analysis</h2><p>Compare the submitted answer with the correct answer.</p></div></div>
        {result.answers.map((answer, index) => <article className="answer-review-item" key={answer.questionId}><div className="answer-review-top"><span className="question-index">{String(index + 1).padStart(2, '0')}</span><span className="subject-tag">{answer.subject}</span><span className={`review-status ${answer.isCorrect ? 'review-correct' : answer.selectedAnswer === null ? 'review-unanswered' : 'review-wrong'}`}>{answer.isCorrect ? 'Correct' : answer.selectedAnswer === null ? 'Not answered' : 'Wrong'}</span></div><h3>{answer.question}</h3><div className="answer-review-choices"><p className={answer.isCorrect ? 'answer-correct' : answer.selectedAnswer === null ? '' : 'answer-wrong'}><strong>Your answer:</strong> {answer.selectedAnswer ?? 'Not answered'}</p><p className="answer-correct"><strong>Correct answer:</strong> {answer.correctAnswer}</p></div></article>)}
      </section>
      {reviewError && <div className="inline-notice" role="alert">{reviewError}</div>}
      {isAdmin && !result.reviewedAt && <button className="button button-dark button-full result-done" disabled={reviewing} onClick={markChecked}>{reviewing ? 'Saving review…' : 'Mark as checked and release'}<CheckCircle2 size={15} /></button>}
      {(!isAdmin || result.reviewedAt) && <button className="button button-dark button-full result-done" onClick={onClose}>Back to dashboard<ArrowRight size={15} /></button>}
    </div>
  </div>;
}

function Dashboard({ user, onLogout }) {
  const isAdmin = user.role === 'admin';
  const [active, setActive] = useState(isAdmin ? 'Overview' : 'Exams');
  const [stats, setStats] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [exams, setExams] = useState([]);
  const [attempts, setAttempts] = useState([]);
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [questionModal, setQuestionModal] = useState(null);
  const [examModal, setExamModal] = useState(null);
  const [examChooserOpen, setExamChooserOpen] = useState(false);
  const [runner, setRunner] = useState(null);
  const [result, setResult] = useState(null);
  const [search, setSearch] = useState('');
  const [filterSubject, setFilterSubject] = useState('All subjects');
  const [mobileMenu, setMobileMenu] = useState(false);
  const [toast, setToast] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setPageError('');
    try {
      const [nextStats, nextExams, nextAttempts, nextQuestions, nextStudents] = await Promise.all([
        api('/api/stats'),
        api('/api/exams'),
        api('/api/attempts'),
        isAdmin ? api('/api/questions') : Promise.resolve([]),
        isAdmin ? api('/api/students') : Promise.resolve([]),
      ]);
      setStats(nextStats);
      setExams(nextExams);
      setAttempts(nextAttempts);
      setQuestions(nextQuestions);
      setStudents(nextStudents);
    } catch (error) {
      if (error.status === 401) onLogout();
      else setPageError(error.message);
    } finally {
      setLoading(false);
    }
  }, [isAdmin, onLogout]);

  const publishExam = async exam => {
    try {
      await api(`/api/exams/${exam.id}/publish`, { method: 'POST', body: '{}' });
      setToast('Assessment published.');
      await refresh();
    } catch (error) {
      setPageError(error.message);
    }
  };

  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => { if (!toast) return undefined; const timer = setTimeout(() => setToast(''), 3000); return () => clearTimeout(timer); }, [toast]);

  const ownAttempts = attempts;
  const availableExams = exams.filter(exam => exam.status === 'Published');
  const startableExams = availableExams.filter(exam => !exam.completed);
  const assignedQuestions = questions.filter(question => question.assessments?.length);
  const visibleQuestions = assignedQuestions.filter(question =>
    (filterSubject === 'All subjects' || question.subject === filterSubject)
    && question.text.toLowerCase().includes(search.toLowerCase()));
  const navItems = isAdmin
    ? [{ label: 'Overview', icon: LayoutDashboard }, { label: 'Assessments', icon: FileCheck2 }, { label: 'Question bank', icon: BookOpen }, { label: 'Students', icon: Users }, { label: 'Reports', icon: FileBarChart2 }]
    : [{ label: 'Exams', icon: FileCheck2 }, { label: 'Overview', icon: LayoutDashboard }, { label: 'My results', icon: FileBarChart2 }];

  const saveQuestion = async form => {
    await api(questionModal?.id ? `/api/questions/${questionModal.id}` : '/api/questions', {
      method: questionModal?.id ? 'PUT' : 'POST',
      body: json(form),
    });
    setQuestionModal(null);
    setToast('Question saved.');
    await refresh();
  };
  const deleteQuestion = async question => {
    if (!window.confirm('Remove this question from the assessment? Submitted results will be preserved.')) return;
    try {
      await api(`/api/questions/${question.id}`, { method: 'DELETE' });
      setToast('Question removed from the assessment.');
      await refresh();
    } catch (error) {
      setPageError(error.message);
    }
  };
  const saveExam = async form => {
    await api(form.id ? `/api/exams/${form.id}` : '/api/exams', {
      method: form.id ? 'PUT' : 'POST',
      body: json(form),
    });
    setExamModal(null);
    setActive('Question bank');
    setToast('Assessment created. Add 5–10 questions, then publish it.');
    await refresh();
  };
  const deleteExam = async exam => {
    const confirmation = exam.hasAttempts
      ? `Remove "${exam.title}" from students? Its submitted results will be preserved in Reports.`
      : `Delete "${exam.title}"? This cannot be undone.`;
    if (!window.confirm(confirmation)) return;
    try {
      await api(`/api/exams/${exam.id}`, { method: 'DELETE' });
      setToast(exam.hasAttempts ? 'Assessment removed. Submitted results are preserved.' : 'Assessment deleted.');
      await refresh();
    } catch (error) {
      setPageError(error.message);
    }
  };
  const startChosenExam = exam => {
    setExamChooserOpen(false);
    setRunner(exam);
  };
  const openResult = async attemptId => {
    try { setResult(await api(`/api/attempts/${attemptId}`)); }
    catch (error) { setPageError(error.message); }
  };
  const reviewAttempt = async attemptId => {
    const review = await api(`/api/attempts/${attemptId}/review`, { method: 'PATCH' });
    setResult(previous => previous?.id === attemptId ? { ...previous, reviewedAt: review.reviewedAt, status: 'checked' } : previous);
    await refresh();
  };
  const finishExam = async submitted => {
    setRunner(null);
    setResult(submitted);
    await refresh();
  };
  const logout = async () => {
    try {
      await api('/api/auth/logout', { method: 'POST', body: '{}' });
      onLogout();
    } catch (error) {
      setPageError(error.message);
    }
  };

  if (runner) return <ExamRunner exam={runner} onExit={() => { setRunner(null); refresh(); }} onComplete={finishExam} />;
  if (result) return <ResultDetails result={result} onClose={() => setResult(null)} isAdmin={isAdmin} onReview={reviewAttempt} />;

  const openResults = event => {
    const rows = attempts;
    const csvRows = [
      ['Student', 'Email', 'Assessment', 'Score', 'Correct', 'Wrong', 'Unanswered', 'Review status', 'Submitted'],
      ...rows.map(row => [row.name, row.email, row.exam, row.score, row.correctCount, row.wrongCount, row.unansweredCount, row.reviewedAt ? 'Checked' : 'Pending review', fullDate(row.submittedAt)]),
    ];
    const csv = csvRows.map(row => row.map(value => `"${String(value).replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    link.download = 'examly-results.csv';
    link.click();
    URL.revokeObjectURL(link.href);
    event?.preventDefault();
  };

  const renderAdminOverview = () => <><div className="welcome-row"><div><div className="eyebrow"><span className="eyebrow-dot" /> WORKSPACE OVERVIEW</div><h1>Welcome, {user.name.split(' ')[0]}</h1><p>Live totals update as students register and submit their assessments.</p></div></div>
    <div className="stats-grid"><StatCard title="Registered students" value={stats?.students ?? 0} note="Accounts created" icon={Users} tone="tone-blue" /><StatCard title="Published assessments" value={stats?.activeExams ?? 0} note={`${stats?.totalExams ?? 0} total assessments`} icon={FileCheck2} tone="tone-lime" /><StatCard title="Awaiting review" value={stats?.pendingReviews ?? 0} note={`${stats?.attempts ?? 0} total submissions`} icon={Clock3} tone="tone-peach" /><StatCard title="Average score" value={`${stats?.averageScore ?? 0}%`} note="Calculated from submissions" icon={Activity} tone="tone-lavender" /></div>
    <div className="dashboard-columns"><section className="panel assessment-panel"><div className="panel-heading"><div><h2>Assessments</h2><p>Published assessments and drafts</p></div><button className="text-button" onClick={() => setActive('Assessments')}>View all <ArrowRight size={14} /></button></div><ExamTable exams={exams.slice(0, 5)} admin hideActions /></section>
    <section className="panel performance-panel"><div className="panel-heading"><div><h2>Student performance</h2><p>Average scores from submitted answers</p></div></div>{stats?.subjectPerformance?.length ? <><div className="chart-caption"><strong>{stats.averageScore}%</strong><small>average score across all submissions</small></div><div className="chart-bars"><div className="y-labels"><span>100</span><span>75</span><span>50</span><span>25</span><span>0</span></div><div className="bar-area"><div className="chart-grid"><i /><i /><i /><i /><i /></div><div className="bar-groups">{stats.subjectPerformance.map(item => <div className="bar-group" key={item.subject}><div className="bars"><span style={{ height: `${Math.max(4, item.averageScore)}%` }} /></div><small title={item.subject}>{item.subject}</small></div>)}</div></div></div></> : <EmptyState icon={Activity}>Performance charts appear after the first submission.</EmptyState>}</section></div>
    <section className="panel recent-panel"><div className="panel-heading"><div><h2>Recent submissions</h2><p>Review submissions before releasing results to students</p></div><button className="text-button" onClick={() => setActive('Reports')}>Review all <ArrowRight size={14} /></button></div><ResultsTable rows={attempts.slice(0, 5)} onView={openResult} isAdmin /></section></>;

  const renderStudentOverview = () => <><div className="welcome-row"><div><div className="eyebrow"><span className="eyebrow-dot" /> STUDENT WORKSPACE</div><h1>Welcome, {user.name.split(' ')[0]}</h1><p>Your assessment history and scores are based on submitted attempts.</p></div></div>
    <div className="stats-grid student-stats"><StatCard title="Checked assessments" value={stats?.attempts ?? 0} note="Results released by admin" icon={FileCheck2} tone="tone-blue" /><StatCard title="Average score" value={`${stats?.averageScore ?? 0}%`} note="Calculated from checked results" icon={Activity} tone="tone-lime" /><StatCard title="Questions answered" value={stats?.questionsAnswered ?? 0} note="Across checked exams" icon={BookOpen} tone="tone-peach" /></div>
    <section className="panel recent-panel"><div className="panel-heading"><div><h2>Available exams</h2><p>Each exam has 5–10 questions, 30 seconds each.</p></div><button className="text-button" onClick={() => setActive('Exams')}>View all <ArrowRight size={14} /></button></div><ExamTable exams={availableExams.slice(0, 5)} onStart={startChosenExam} /></section>
    <section className="panel recent-panel"><div className="panel-heading"><div><h2>Your results</h2><p>Scores and answer analysis appear after admin review.</p></div><button className="text-button" onClick={() => setActive('My results')}>All results <ArrowRight size={14} /></button></div><ResultsTable rows={ownAttempts.slice(0, 5)} onView={openResult} isAdmin={false} /></section></>;

  const renderQuestions = () => {
    const renderRows = items => items.map((question, index) => <article className="question-item" key={question.id}>
      <span className="question-index">{String(index + 1).padStart(2, '0')}</span>
      <div className="question-body"><div className="question-tags"><span className="subject-tag">{question.subject}</span><span className={`difficulty-tag difficulty-${question.level.toLowerCase()}`}>{question.level}</span><span className="question-timing"><Clock3 size={13} />30s</span></div><p>{question.text}</p><div className="question-answer"><CheckCircle2 size={13} />{question.options[question.correctIndex]}</div></div>
      <div className="question-actions"><button className="icon-button" title="Edit question" onClick={() => setQuestionModal(question)} aria-label="Edit question"><Settings2 size={16} /></button><button className="icon-button danger-hover" title="Delete question" onClick={() => deleteQuestion(question)} aria-label="Delete question"><Trash2 size={16} /></button></div>
    </article>);
    return <><div className="page-heading"><div><div className="eyebrow"><span className="eyebrow-dot" /> CONTENT LIBRARY</div><h1>Question bank</h1><p>Create an assessment, add 5–10 questions, then publish it for students.</p></div><button className="button button-dark" onClick={() => setExamModal({})}><Plus size={16} /> Add assessment</button></div>
      <section className="panel content-panel"><div className="toolbar"><div className="search-field"><Search size={16} /><input placeholder="Search questions…" value={search} onChange={event => setSearch(event.target.value)} /></div><label className="filter-select"><ChevronDown size={14} /><select value={filterSubject} onChange={event => setFilterSubject(event.target.value)}><option>All subjects</option>{[...new Set(assignedQuestions.map(question => question.subject))].map(subject => <option key={subject}>{subject}</option>)}</select></label><span className="result-count">{visibleQuestions.length} questions</span></div>
        <div className="question-groups">{exams.map(exam => {
          const groupQuestions = visibleQuestions.filter(question => question.assessments?.some(assessment => assessment.id === exam.id));
          return <section className="question-group" key={exam.id}><div className="question-group-heading"><div><h2>{exam.title}</h2><p>{exam.subject} · {exam.count} questions · {exam.status}</p></div><div className="table-actions">{exam.status === 'Draft' && exam.count >= minimumExamQuestions && exam.count <= maximumExamQuestions && <button className="text-button" onClick={() => publishExam(exam)}><CheckCircle2 size={13} />Publish</button>}{exam.status !== 'Archived' && exam.count < maximumExamQuestions && <button className="text-button" onClick={() => setQuestionModal({ assessmentId: exam.id })}><Plus size={13} />Add question</button>}</div></div><div className="question-list">{groupQuestions.length ? renderRows(groupQuestions) : <EmptyState icon={BookOpen}>No matching questions in this assessment.</EmptyState>}</div></section>;
        })}
          {!exams.length && <EmptyState icon={BookOpen}>Create an assessment to get started, then add questions to it.</EmptyState>}
          {visibleQuestions.length === 0 && exams.length > 0 && questions.length > 0 && <EmptyState icon={Search}>No matching questions found.</EmptyState>}
        </div></section></>;
  };

  const renderAssessments = () => {
    const listedExams = isAdmin ? exams : exams.filter(exam => exam.status === 'Published');
    const checkedAttempts = ownAttempts.filter(attempt => attempt.reviewedAt).slice(0, 7).reverse();
    return <><div className="page-heading"><div><div className="eyebrow"><span className="eyebrow-dot" /> {isAdmin ? 'ASSESSMENT MANAGEMENT' : 'STUDENT EXAMS'}</div><h1>{isAdmin ? 'Assessments' : 'Available exams'}</h1><p>{isAdmin ? 'Review saved assessments and their question counts.' : 'Choose a published exam to begin. Each question has a 30-second time limit.'}</p></div></div>
      {!isAdmin && <section className="student-hero exams-landing-hero">
        <div className="student-hero-copy">
          <span className="student-hero-tag"><span /> EXAM WORKSPACE</span>
          <h2>{startableExams.length ? 'Choose your next exam' : 'Your next exam is on its way'}</h2>
          <p>{startableExams.length ? 'Select an assessment to review its details before the timer begins.' : 'New published exams from your administrator will appear here.'}</p>
          {startableExams.length > 0 && <div className="exam-hero-details"><span><FileCheck2 size={14} />{startableExams.length} available assessments</span><span><Clock3 size={14} />30 sec per question</span></div>}
          <button className="button button-dark" disabled={!startableExams.length} onClick={() => setExamChooserOpen(true)}><FileCheck2 size={15} /> Start exam</button>
        </div>
        <div className="hero-illustration" aria-hidden="true">
          <div className="hero-ring" /><div className="hero-ring ring-two" />
          <div className="hero-card">
            <div className="hero-card-top"><span>CHECKED SCORE TREND</span><Activity size={14} /></div>
            {checkedAttempts.length ? <div className="hero-mini-bars">{checkedAttempts.map(attempt => <i key={attempt.id} style={{ height: `${Math.max(8, attempt.score)}%` }} title={`${attempt.exam}: ${attempt.score}%`} />)}</div> : <div className="hero-chart-empty">Scores appear after admin review</div>}
            <small className="hero-mini-caption">{checkedAttempts.length ? 'Based on checked exam results' : 'Your progress at a glance'}</small>
          </div>
          <span className="hero-sticker hero-sticker-top"><Clock3 size={12} />30 sec each</span>
          <span className="hero-sticker hero-sticker-bottom"><FileCheck2 size={12} />{availableExams.length} published</span>
        </div>
      </section>}
      <section className="panel content-panel"><div className="panel-heading list-heading"><div><h2>{isAdmin ? 'All assessments' : 'Published exams'}</h2><p>{isAdmin ? `${exams.length} saved assessments` : `${startableExams.length} exams available to take`}</p></div></div><ExamTable exams={listedExams} admin={isAdmin} onStart={startChosenExam} onDelete={deleteExam} onPublish={publishExam} /></section></>;
  };

  const renderStudents = () => <><div className="page-heading"><div><div className="eyebrow"><span className="eyebrow-dot" /> REGISTERED ACCOUNTS</div><h1>Students</h1><p>Registration and performance totals come from saved student records.</p></div></div><section className="panel content-panel"><div className="toolbar"><div className="search-field"><Search size={16} /><input placeholder="Search students…" value={search} onChange={event => setSearch(event.target.value)} /></div><span className="result-count">{students.length} students</span></div>{students.length ? <div className="table-wrap"><table><thead><tr><th>STUDENT</th><th>EMAIL</th><th>REGISTERED</th><th>ATTEMPTS</th><th>AVERAGE SCORE</th></tr></thead><tbody>{students.filter(student => `${student.name} ${student.email}`.toLowerCase().includes(search.toLowerCase())).map(student => <tr key={student.id}><td className="table-title">{student.name}</td><td>{student.email}</td><td className="table-muted">{fullDate(student.createdAt)}</td><td>{student.attempts}</td><td>{student.averageScore}%</td></tr>)}</tbody></table></div> : <EmptyState icon={Users}>No student accounts have registered yet.</EmptyState>}</section></>;

  const renderReports = () => <><div className="page-heading"><div><div className="eyebrow"><span className="eyebrow-dot" /> SUBMISSION ANALYSIS</div><h1>{isAdmin ? 'Reports' : 'My results'}</h1><p>{isAdmin ? 'Review auto-graded submissions before releasing results.' : 'Results and answer analysis appear after admin review.'}</p></div>{isAdmin ? <button className="button button-quiet" onClick={openResults}><ArrowDownToLine size={15} /> Download CSV</button> : <button className="button button-quiet" onClick={refresh}><Clock3 size={15} /> Refresh status</button>}</div><div className="stats-grid"><StatCard title="Average score" value={`${stats?.averageScore ?? 0}%`} note="From checked submissions" icon={Activity} tone="tone-lime" /><StatCard title={isAdmin ? 'Submitted attempts' : 'Checked attempts'} value={stats?.attempts ?? 0} note={isAdmin ? 'All students' : 'Results released by admin'} icon={CheckCircle2} tone="tone-blue" /><StatCard title={isAdmin ? 'Awaiting review' : 'Questions answered'} value={isAdmin ? stats?.pendingReviews ?? 0 : stats?.questionsAnswered ?? 0} note={isAdmin ? 'Student results to check' : 'Across checked exams'} icon={isAdmin ? Clock3 : Users} tone="tone-peach" /></div><section className="panel content-panel"><div className="panel-heading"><div><h2>{isAdmin ? 'Assessment submissions' : 'Your assessment history'}</h2><p>{isAdmin ? 'Check each submission to release its result.' : 'Open an analysis after its review status is checked.'}</p></div></div><ResultsTable rows={attempts} onView={openResult} isAdmin={isAdmin} /></section></>;

  const renderContent = () => {
    if (loading && !stats) return <section className="panel content-panel"><EmptyState icon={Activity}>Loading your saved workspace…</EmptyState></section>;
    if (active === 'Overview') return isAdmin ? renderAdminOverview() : renderStudentOverview();
    if (active === 'Question bank' && isAdmin) return renderQuestions();
    if (active === 'Assessments' || active === 'Exams') return renderAssessments();
    if (active === 'Students' && isAdmin) return renderStudents();
    if (active === 'Reports' || active === 'My results') return renderReports();
    return null;
  };

  return <div className="app-shell">
    <aside className={`sidebar ${mobileMenu ? 'sidebar-open' : ''}`}>
      <div className="sidebar-brand"><Brand /></div><div className="workspace-label">WORKSPACE</div>
      <div className="workspace-picker"><div className="workspace-mark"><GraduationCap size={17} /></div><span><strong>Examly workspace</strong><small>{isAdmin ? 'Administrator' : 'Student account'}</small></span></div>
      <div className="nav-label">MENU</div><nav className="side-nav">{navItems.map(({ label, icon: Icon }) => <button key={label} className={`nav-item ${active === label ? 'nav-active' : ''}`} onClick={() => { setActive(label); setMobileMenu(false); }}><Icon size={17} /><span>{label}</span>{label === 'Assessments' && isAdmin && <span className="nav-count">{exams.length}</span>}{label === 'Exams' && !isAdmin && <span className="nav-count">{availableExams.length}</span>}</button>)}</nav>
      <div className="sidebar-bottom"><div className="security-card"><div className="security-card-icon"><ShieldCheck size={16} /></div><div><strong>Protected account</strong><span>Session expires after 12 hours</span></div></div><button className="user-profile" onClick={logout}><span className="profile-avatar">{user.name.split(' ').map(part => part[0]).join('')}</span><span className="profile-text"><strong>{user.name}</strong><small>{isAdmin ? 'Administrator' : 'Student'}</small></span><LogOut size={16} className="profile-logout" /></button></div>
    </aside>
    <main className="main-area"><header className="topbar"><button className="mobile-menu-button icon-button" onClick={() => setMobileMenu(!mobileMenu)}><Menu size={20} /></button><div className="breadcrumbs"><span>Examly workspace</span><ChevronRight size={14} /><strong>{active}</strong></div><div className="topbar-right"><span className="topbar-avatar">{user.name.split(' ').map(part => part[0]).join('')}</span></div></header>
      <div className={`page-content ${active === 'Overview' ? 'overview-content' : ''}`}>{pageError && <div className="inline-notice notice-wide" role="alert">{pageError}<button className="icon-button" aria-label="Dismiss error" onClick={() => setPageError('')}><X size={15} /></button></div>}{renderContent()}<footer className="app-footer"><span>© {new Date().getFullYear()} Examly <i /> Persistent exam records</span><span><ShieldCheck size={13} /> Secure assessment environment</span></footer></div>
    </main>
    {mobileMenu && <button className="mobile-scrim" aria-label="Close menu" onClick={() => setMobileMenu(false)} />}
    {questionModal && <QuestionModal question={questionModal.id ? questionModal : null} assessmentId={questionModal.assessmentId} assessments={exams} onClose={() => setQuestionModal(null)} onSave={saveQuestion} />}
    {examModal && <ExamModal key="new-assessment" onClose={() => setExamModal(null)} onSave={saveExam} />}
    {examChooserOpen && <ExamSelectionModal exams={startableExams} onClose={() => setExamChooserOpen(false)} onStart={startChosenExam} />}
    {toast && <div className="toast-message"><CheckCircle2 size={17} />{toast}</div>}
  </div>;
}

export default function App() {
  const [session, setSession] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const onLogout = useCallback(() => setSession(previous => previous ? { ...previous, user: null } : previous), []);
  const setAuthenticated = nextSession => setSession(nextSession);

  useEffect(() => {
    api('/api/session')
      .then(setSession)
      .catch(requestError => setError(requestError.message))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="boot-screen"><Brand /><p>Connecting to the exam server…</p></div>;
  if (error) return <div className="boot-screen"><Brand /><h2>Exam server unavailable</h2><p>{error}</p><p>Start the app with <code>npm run dev</code>.</p></div>;
  if (!session?.user) return <AuthPage needsAdminSetup={Boolean(session?.needsAdminSetup)} needsStudentRegistration={Boolean(session?.needsStudentRegistration)} onAuthenticated={setAuthenticated} />;
  return <Dashboard key={session.user.id} user={session.user} onLogout={onLogout} />;
}
