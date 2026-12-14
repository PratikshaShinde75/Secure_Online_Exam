import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity, ArrowDownToLine, ArrowLeft, ArrowRight, BadgeCheck, Bell, BookOpen, Camera,
  Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Clock3,
  Eye, EyeOff, FileBarChart2, FileCheck2, FileText, GraduationCap, LayoutDashboard,
  LockKeyhole, LogOut, Mail, Menu, Moon, Plus, Search, Settings2, ShieldCheck, Sun, Trash2, Upload, UserRound, Users, Video, X
} from 'lucide-react';
import { parseQuestionText } from './pdfQuestionParser.js';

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
const examMinutesPerQuestion = 1;
const maximumPdfSize = 10 * 1024 * 1024;
const maximumPdfPages = 50;

async function extractPdfQuestions(file) {
  if (!file || (!file.type.includes('pdf') && !file.name.toLowerCase().endsWith('.pdf'))) {
    throw new Error('Choose a PDF file.');
  }
  if (file.size > maximumPdfSize) throw new Error('PDF files must be 10 MB or smaller.');

  const [pdfjsLib, pdfjsWorker] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker.default;
  const pdf = await pdfjsLib.getDocument({
    data: await file.arrayBuffer(),
    isEvalSupported: false,
  }).promise;
  if (pdf.numPages > maximumPdfPages) throw new Error(`PDFs can contain at most ${maximumPdfPages} pages.`);

  const lines = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const items = content.items
      .filter(item => typeof item.str === 'string' && item.str.trim() && Array.isArray(item.transform))
      .map(item => ({ text: item.str, x: item.transform[4], y: item.transform[5] }))
      .sort((left, right) => right.y - left.y || left.x - right.x);
    const pageLines = [];
    for (const item of items) {
      let line = pageLines.find(candidate => Math.abs(candidate.y - item.y) <= 3);
      if (!line) {
        line = { y: item.y, items: [] };
        pageLines.push(line);
      }
      line.items.push(item);
    }
    lines.push(...pageLines
      .sort((left, right) => right.y - left.y)
      .map(line => line.items.sort((left, right) => left.x - right.x).map(item => item.text).join(' ')));
  }

  const questions = parseQuestionText(lines.join('\n'));
  if (!questions.length) {
    throw new Error('No numbered questions found. Use a text-based PDF with numbered questions and A–D options; scanned PDFs are not supported.');
  }
  if (questions.length > 100) throw new Error('More than 100 questions were found. Split the PDF into smaller files.');
  return questions;
}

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
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [aadhaarNumber, setAadhaarNumber] = useState('');
  const [password, setPassword] = useState('');
  const [mobileOtp, setMobileOtp] = useState('');
  const [mobileOtpSent, setMobileOtpSent] = useState(false);
  const [mobileChallengeId, setMobileChallengeId] = useState('');
  const [mobileVerificationToken, setMobileVerificationToken] = useState('');
  const [developmentMobileOtp, setDevelopmentMobileOtp] = useState('');
  const [aadhaarOtp, setAadhaarOtp] = useState('');
  const [aadhaarOtpSent, setAadhaarOtpSent] = useState(false);
  const [aadhaarChallengeId, setAadhaarChallengeId] = useState('');
  const [aadhaarVerificationToken, setAadhaarVerificationToken] = useState('');
  const [developmentAadhaarOtp, setDevelopmentAadhaarOtp] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [developmentOtp, setDevelopmentOtp] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    window.localStorage.removeItem('examly.lastEmail.admin');
    window.localStorage.removeItem('examly.lastEmail.student');
  }, []);
  const isSetup = needsAdminSetup && role === 'admin';
  const isRegister = role === 'student' && mode === 'register';
  const isRegistration = isSetup || isRegister;
  const resetVerification = () => {
    setMobileOtp('');
    setMobileOtpSent(false);
    setMobileChallengeId('');
    setMobileVerificationToken('');
    setDevelopmentMobileOtp('');
    setAadhaarOtp('');
    setAadhaarOtpSent(false);
    setAadhaarChallengeId('');
    setAadhaarVerificationToken('');
    setDevelopmentAadhaarOtp('');
    setOtp('');
    setOtpSent(false);
    setDevelopmentOtp('');
  };

  const submit = async event => {
    event.preventDefault();
    if (!isRegistration && !/^[^\s@]+@[^\s@]+$/.test(email.trim())) {
      setMessage('Enter a valid email address containing @.');
      return;
    }
    if (isRegistration && (!mobileVerificationToken || !aadhaarVerificationToken || !otpSent)) return;
    setMessage('');
    setLoading(true);
    try {
      const endpoint = isSetup ? '/api/auth/setup-admin' : isRegister ? '/api/auth/register' : '/api/auth/login';
      const result = await api(endpoint, {
        method: 'POST',
        body: json({
          name, email, mobile, password, role,
          ...(isRegistration ? { dateOfBirth, aadhaarNumber, otp, mobileVerificationToken, aadhaarVerificationToken } : {}),
        }),
      });
      onAuthenticated(result);
    } catch (error) {
      setMessage(error.message);
    } finally {
      setLoading(false);
    }
  };
  const requestMobileOtp = async event => {
    event.preventDefault();
    if (!mobileOtpSent && !event.currentTarget.form.reportValidity()) return;
    if (!/^[0-9]{10}$/.test(mobile)) {
      setMessage('Mobile number must contain exactly 10 digits.');
      return;
    }
    setMessage('');
    setLoading(true);
    try {
      const result = await api('/api/auth/mobile-otp', {
        method: 'POST',
        body: json({ mobile }),
      });
      setMobileChallengeId(result.challengeId);
      setMobileOtpSent(true);
      setMobileOtp('');
      setDevelopmentMobileOtp(result.developmentOtp || '');
      setMessage('Local testing only: no SMS was sent.');
    } catch (requestError) {
      setMessage(requestError.message);
    } finally {
      setLoading(false);
    }
  };
  const verifyMobileOtp = async () => {
    setMessage('');
    setLoading(true);
    try {
      const result = await api('/api/auth/verify-mobile-otp', {
        method: 'POST',
        body: json({ challengeId: mobileChallengeId, mobile, otp: mobileOtp }),
      });
      setMobileVerificationToken(result.mobileVerificationToken);
      setMobileOtpSent(false);
      setMobileOtp('');
      setMobileChallengeId('');
      setDevelopmentMobileOtp('');
      setMessage('Mobile number verified.');
    } catch (requestError) {
      setMessage(requestError.message);
    } finally {
      setLoading(false);
    }
  };
  const requestAadhaarOtp = async () => {
    if (!/^[0-9]{12}$/.test(aadhaarNumber)) {
      setMessage('Aadhaar number must contain exactly 12 digits.');
      return;
    }
    setMessage('');
    setLoading(true);
    try {
      const result = await api('/api/auth/aadhaar-otp', {
        method: 'POST',
        body: json({ aadhaarNumber, mobile, mobileVerificationToken }),
      });
      setAadhaarChallengeId(result.challengeId);
      setAadhaarOtpSent(true);
      setAadhaarOtp('');
      setDevelopmentAadhaarOtp(result.developmentOtp || '');
      setMessage('Local testing only: sample Aadhaar OTP is shown below.');
    } catch (requestError) {
      setMessage(requestError.message);
    } finally {
      setLoading(false);
    }
  };
  const verifyAadhaarOtp = async () => {
    setMessage('');
    setLoading(true);
    try {
      const result = await api('/api/auth/verify-aadhaar-otp', {
        method: 'POST',
        body: json({ challengeId: aadhaarChallengeId, aadhaarNumber, otp: aadhaarOtp }),
      });
      setAadhaarVerificationToken(result.aadhaarVerificationToken);
      setAadhaarOtpSent(false);
      setAadhaarOtp('');
      setAadhaarChallengeId('');
      setDevelopmentAadhaarOtp('');
      setMessage('Aadhaar number verified.');
    } catch (requestError) {
      setMessage(requestError.message);
    } finally {
      setLoading(false);
    }
  };
  const requestRegistrationOtp = async event => {
    event.preventDefault();
    if (!otpSent && !event.currentTarget.form.reportValidity()) return;
    if (!/^[^\s@]+@[^\s@]+$/.test(email.trim())) {
      setMessage('Enter a valid email address containing @.');
      return;
    }
    setMessage('');
    setLoading(true);
    try {
      const result = await api('/api/auth/email-otp', {
        method: 'POST',
        body: json({ email, mobile, mobileVerificationToken, aadhaarNumber, aadhaarVerificationToken }),
      });
      setOtpSent(true);
      setOtp('');
      setDevelopmentOtp(result.developmentOtp || '');
      setMessage(result.emailSent ? `A verification code was sent to ${email}.` : 'Local testing only: no email was sent.');
    } catch (requestError) {
      setMessage(requestError.message);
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
          <div><strong>Timed assessments</strong><span>One minute per question</span></div>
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
          <p>{isSetup ? 'Verify your mobile first, then verify your email to create the administrator account.' : isRegister ? 'Verify your mobile first, then verify your email to create your student account.' : 'Use your registered email and password.'}</p>
        </div>
        <div className="role-switch" aria-label="Choose account type">
          <button type="button" className={role === 'admin' ? 'role-active' : ''} onClick={() => { setRole('admin'); setMode('login'); setEmail(''); setPassword(''); setName(''); setDateOfBirth(''); setMobile(''); setAadhaarNumber(''); resetVerification(); setMessage(''); }}><ShieldCheck size={15} />Admin</button>
          <button type="button" className={role === 'student' ? 'role-active' : ''} onClick={() => { setRole('student'); setMode(needsStudentRegistration ? 'register' : 'login'); setEmail(''); setPassword(''); setName(''); setDateOfBirth(''); setMobile(''); setAadhaarNumber(''); resetVerification(); setMessage(''); }}><GraduationCap size={16} />Student</button>
        </div>
        {isRegistration && !mobileVerificationToken && <>
          <label className="field-label">Full name<input autoComplete="name" value={name} onChange={event => setName(event.target.value)} placeholder="Your full name" required /></label>
          <label className="field-label">Date of birth<input type="date" autoComplete="bday" max={new Date().toISOString().slice(0, 10)} value={dateOfBirth} onChange={event => setDateOfBirth(event.target.value)} required /></label>
          <label className="field-label">Mobile number<input type="tel" autoComplete="tel" inputMode="numeric" pattern="[0-9]{10}" minLength={10} maxLength={10} value={mobile} onChange={event => { setMobile(event.target.value.replace(/\D/g, '').slice(0, 10)); setMobileOtp(''); setMobileOtpSent(false); setMobileChallengeId(''); setDevelopmentMobileOtp(''); setMobileVerificationToken(''); setOtp(''); setOtpSent(false); setDevelopmentOtp(''); setMessage(''); }} placeholder="10-digit mobile number" required /></label>
          {mobileOtpSent && <label className="field-label">Mobile verification code<input type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={mobileOtp} onChange={event => setMobileOtp(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="Enter the 6-digit code" required /></label>}
          {message && <div className="inline-notice" role="alert">{message}</div>}
          {developmentMobileOtp && <div className="otp-popup-backdrop" role="dialog" aria-modal="true" aria-label="Mobile OTP"><div className="otp-popup-card"><span>Mobile verification OTP</span><strong>{developmentMobileOtp}</strong><button type="button" className="text-button" onClick={() => setDevelopmentMobileOtp('')}>Close</button></div></div>}
          {mobileOtpSent && <button type="button" className="text-button auth-resend" disabled={loading} onClick={requestMobileOtp}>Resend mobile code</button>}
          {mobileOtpSent
            ? <button type="button" className="button button-dark button-full" disabled={loading || mobileOtp.length !== 6} onClick={verifyMobileOtp}>{loading ? 'Verifying…' : 'Verify mobile number'}<ArrowRight size={16} /></button>
            : <button type="button" className="button button-dark button-full" disabled={loading} onClick={requestMobileOtp}>{loading ? 'Preparing code…' : 'Continue with mobile OTP'}<ArrowRight size={16} /></button>}
        </>}
        {isRegistration && mobileVerificationToken && <>
          <div className="mobile-verified-note" role="status">Mobile verified: <strong>{mobile}</strong><button type="button" className="text-button" onClick={() => { resetVerification(); setMessage(''); }}>Change</button></div>
          {!aadhaarVerificationToken && <>
            <label className="field-label">Aadhaar number<input type="text" inputMode="numeric" autoComplete="off" pattern="[0-9]{12}" maxLength={12} value={aadhaarNumber} onChange={event => { setAadhaarNumber(event.target.value.replace(/\D/g, '').slice(0, 12)); setAadhaarOtp(''); setAadhaarOtpSent(false); setAadhaarChallengeId(''); setDevelopmentAadhaarOtp(''); setMessage(''); }} placeholder="12-digit Aadhaar number" required /></label>
            {aadhaarOtpSent && <label className="field-label">Aadhaar verification code<input type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={aadhaarOtp} onChange={event => setAadhaarOtp(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="Enter the 6-digit code" required /></label>}
            {developmentAadhaarOtp && <div className="otp-popup-backdrop" role="dialog" aria-modal="true" aria-label="Aadhaar OTP"><div className="otp-popup-card"><span>Aadhaar verification OTP</span><strong>{developmentAadhaarOtp}</strong><button type="button" className="text-button" onClick={() => setDevelopmentAadhaarOtp('')}>Close</button></div></div>}
            {aadhaarOtpSent
              ? <button type="button" className="button button-dark button-full" disabled={loading || aadhaarOtp.length !== 6} onClick={verifyAadhaarOtp}>{loading ? 'Verifying…' : 'Verify Aadhaar number'}<ArrowRight size={16} /></button>
              : <button type="button" className="button button-dark button-full" disabled={loading || aadhaarNumber.length !== 12} onClick={requestAadhaarOtp}>{loading ? 'Preparing code…' : 'Send Aadhaar verification code'}<ArrowRight size={16} /></button>}
          </>}
          {aadhaarVerificationToken && <>
            <div className="mobile-verified-note" role="status">Aadhaar verified: <strong>{aadhaarNumber.replace(/(\d{4})(\d{4})(\d{4})/, '$1 **** ****')}</strong><button type="button" className="text-button" onClick={() => { resetVerification(); setMobileVerificationToken(''); setMessage(''); }}>Change</button></div>
          <label className="field-label">Email address<div className="input-icon"><Mail size={16} /><input type="email" autoComplete="email" value={email} onChange={event => { setEmail(event.target.value); setOtp(''); setOtpSent(false); setDevelopmentOtp(''); setMessage(''); }} placeholder="you@example.com" required /></div></label>
          <label className="field-label">Password<div className="input-icon"><LockKeyhole size={16} /><input type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} placeholder="8+ characters, upper/lower, number, symbol" required /><button className="password-visibility" type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button></div></label>
          <p className="auth-hint"><BadgeCheck size={14} /> Use at least 8 characters including uppercase, lowercase, a number, and a symbol.</p>
          {otpSent && <label className="field-label">Email verification code<input type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={otp} onChange={event => setOtp(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="Enter the 6-digit code" required /></label>}
          {message && <div className="inline-notice" role="alert">{message}</div>}
          {developmentOtp && <div className="otp-popup-backdrop" role="dialog" aria-modal="true" aria-label="Email OTP"><div className="otp-popup-card"><span>Email verification OTP</span><strong>{developmentOtp}</strong><button type="button" className="text-button" onClick={() => setDevelopmentOtp('')}>Close</button></div></div>}
          {otpSent && <button type="button" className="text-button auth-resend" disabled={loading} onClick={requestRegistrationOtp}>Resend email code</button>}
          {otpSent
            ? <button className="button button-dark button-full" disabled={loading}>{loading ? 'Creating account…' : isSetup ? 'Verify email and create admin' : 'Verify email and create student account'}<ArrowRight size={16} /></button>
            : <button type="button" className="button button-dark button-full" disabled={loading} onClick={requestRegistrationOtp}>{loading ? 'Sending code…' : 'Send email verification code'}<ArrowRight size={16} /></button>}
          </>}
        </>}
        {!isRegistration && <>
          <label className="field-label">Email address<div className="input-icon"><Mail size={16} /><input type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="you@example.com" required /></div></label>
          <label className="field-label">Password<div className="input-icon"><LockKeyhole size={16} /><input type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} placeholder="8+ characters, upper/lower, number, symbol" required /><button className="password-visibility" type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button></div></label>
          {message && <div className="inline-notice" role="alert">{message}</div>}
          <button className="button button-dark button-full" disabled={loading}>{loading ? 'Please wait…' : 'Sign in'}<ArrowRight size={16} /></button>
        </>}
        {role === 'student' && <div className="auth-footnote">{isRegister ? 'Already registered?' : 'Need a student account?'} <button type="button" className="text-button" onClick={() => { setMessage(''); setEmail(''); setPassword(''); setName(''); setDateOfBirth(''); setMobile(''); setAadhaarNumber(''); resetVerification(); setMode(isRegister ? 'login' : 'register'); }}>{isRegister ? 'Sign in' : 'Register'}</button></div>}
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
      const state = admin ? exam.status : exam.hasActiveSession ? 'In progress' : exam.completed ? 'Completed' : 'Published';
      return <tr key={exam.id}><td><div className="table-title">{exam.title}</div><div className="table-subtitle">{exam.subject}</div></td><td className="table-muted">{fullDate(exam.createdAt)}</td><td>{exam.count} questions · {exam.count * examMinutesPerQuestion} min</td><td><span className={`status-pill ${state === 'Published' ? 'status-live' : state === 'Archived' || state === 'In progress' ? 'status-progress' : state === 'Completed' ? 'status-complete' : 'status-upcoming'}`}><span />{state}</span></td>{!hideActions && <td>{admin
        ? <div className="table-actions">{onPublish && exam.status === 'Draft' && exam.count >= minimumExamQuestions && exam.count <= maximumExamQuestions && <button className="text-button" onClick={() => onPublish(exam)}><CheckCircle2 size={13} />Publish</button>}{onDelete && <button className="text-button danger-text" disabled={exam.hasOpenSessions} title={exam.hasOpenSessions ? 'Assessments with active student exams cannot be deleted.' : exam.hasAttempts ? 'Remove from students; submitted results will be preserved.' : 'Delete assessment'} onClick={() => onDelete(exam)}><Trash2 size={13} />Delete</button>}</div>
        : exam.hasActiveSession
          ? <button className="text-button" aria-label="Continue exam" onClick={() => onStart(exam)}>Continue exam <ArrowRight size={14} /></button>
          : !exam.completed
          ? <button className="text-button" aria-label="Start exam" onClick={() => onStart(exam)}>Start exam <ArrowRight size={14} /></button>
          : <button className="text-button" disabled aria-label="Exam already completed">Completed <CheckCircle2 size={14} /></button>}</td>}</tr>;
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
    <div className="modal-header"><div><span className="overline">QUESTION BANK</span><h2>{question ? 'Edit question' : 'Add a question'}</h2><p>Assessments allow one minute per question.</p></div><button className="icon-button" onClick={onClose} aria-label="Close"><X size={19} /></button></div>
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

function PdfImportModal({ onClose, onImport }) {
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('');
  const [questions, setQuestions] = useState([]);
  const [fileName, setFileName] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const selectedQuestions = questions.filter(question => question.selected);
  const questionsReady = selectedQuestions.length > 0
    && selectedQuestions.length <= maximumExamQuestions
    && selectedQuestions.every(question => question.text.trim().length >= 5
      && question.text.trim().length <= 2000
      && question.options.every(option => option.trim() && option.length <= 500)
      && question.correctIndex >= 0
      && ['Easy', 'Medium', 'Hard'].includes(question.level));

  const readPdf = async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    setLoading(true);
    setError('');
    setQuestions([]);
    setFileName(file.name);
    try {
      const parsed = await extractPdfQuestions(file);
      setQuestions(parsed.map((question, index) => ({
        ...question,
        level: 'Medium',
        selected: index < maximumExamQuestions,
      })));
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
      event.target.value = '';
    }
  };

  const updateQuestion = (index, key, value) => {
    setQuestions(previous => previous.map((question, questionIndex) =>
      questionIndex === index ? { ...question, [key]: value } : question));
  };

  const toggleQuestion = index => {
    if (!questions[index].selected && selectedQuestions.length >= maximumExamQuestions) {
      setError(`An assessment can contain at most ${maximumExamQuestions} questions. Unselect another question first.`);
      return;
    }
    setError('');
    setQuestions(previous => previous.map((question, questionIndex) =>
      questionIndex === index ? { ...question, selected: !question.selected } : question));
  };

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await onImport({
        title,
        subject,
        questions: selectedQuestions.map(({ text, options, correctIndex, level }) => ({
          text, options, correctIndex, level,
        })),
      });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  };

  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="modal pdf-import-modal">
      <div className="modal-header">
        <div><span className="overline">QUESTION BANK</span><h2>Import questions from PDF</h2><p>Creates a separate draft assessment. Existing assessments and results stay unchanged.</p></div>
        <button className="icon-button" onClick={onClose} aria-label="Close"><X size={19} /></button>
      </div>
      <div className="pdf-import-note">Use a text-based PDF with numbered questions, four A–D options, and an optional answer key. Scanned PDFs are not supported. Review every extracted question and correct answer before importing.</div>
      <label className="pdf-upload-control"><Upload size={17} /><span>{loading ? 'Reading PDF…' : fileName || 'Choose a PDF file (up to 10 MB)'}</span><input type="file" accept=".pdf,application/pdf" disabled={loading || saving} onChange={readPdf} /></label>
      <div className="form-grid pdf-import-fields">
        <label className="field-label">New assessment name<input value={title} onChange={event => setTitle(event.target.value)} placeholder="e.g. Mathematics practice" maxLength={120} required /></label>
        <label className="field-label">Subject<input value={subject} onChange={event => setSubject(event.target.value)} placeholder="e.g. Mathematics" maxLength={80} required /></label>
      </div>
      {questions.length > 0 && <div className="pdf-preview-heading"><strong>Extracted questions</strong><span>{selectedQuestions.length} of {questions.length} selected · maximum {maximumExamQuestions}</span></div>}
      {questions.length > 0 && <div className="pdf-import-list">
        {questions.map((question, index) => <article className={`pdf-import-item ${question.selected ? 'pdf-import-item-selected' : ''}`} key={`${question.number}-${index}`}>
          <div className="pdf-import-item-heading">
            <label><input type="checkbox" checked={question.selected} onChange={() => toggleQuestion(index)} /><strong>Question {question.number}</strong></label>
            <select aria-label={`Difficulty for question ${question.number}`} value={question.level} onChange={event => updateQuestion(index, 'level', event.target.value)}>
              {['Easy', 'Medium', 'Hard'].map(level => <option key={level}>{level}</option>)}
            </select>
          </div>
          {question.warning && <p className="pdf-question-warning">{question.warning}</p>}
          <label className="field-label">Question text<input value={question.text} onChange={event => updateQuestion(index, 'text', event.target.value)} maxLength={2000} /></label>
          <div className="pdf-options-grid">{question.options.map((option, optionIndex) => <label className="field-label" key={optionIndex}>Option {String.fromCharCode(65 + optionIndex)}<input value={option} onChange={event => updateQuestion(index, 'options', question.options.map((value, valueIndex) => valueIndex === optionIndex ? event.target.value : value))} maxLength={500} /></label>)}</div>
          <label className="field-label">Correct answer<select value={question.correctIndex} onChange={event => updateQuestion(index, 'correctIndex', Number(event.target.value))}>
            <option value={-1}>Choose the correct answer</option>
            {question.options.map((option, optionIndex) => <option key={optionIndex} value={optionIndex}>{String.fromCharCode(65 + optionIndex)}{option ? ` — ${option}` : ''}</option>)}
          </select></label>
        </article>)}
      </div>}
      {questions.length > maximumExamQuestions && <p className="pdf-import-note">More than 10 questions were found. Choose at most 10 for this assessment; unselected questions will not be imported.</p>}
      {questions.length > 0 && selectedQuestions.length < minimumExamQuestions && <p className="pdf-import-note">You can save this as a draft, but you need at least {minimumExamQuestions} questions before publishing it.</p>}
      {error && <div className="inline-notice" role="alert">{error}</div>}
      <div className="modal-actions"><button className="button button-quiet" onClick={onClose}>Cancel</button><button className="button button-dark" disabled={saving || loading || !title.trim() || !subject.trim() || !questionsReady} onClick={save}>{saving ? 'Importing…' : 'Review complete — create draft'}<FileText size={15} /></button></div>
    </section>
  </div>;
}

function ExamSelectionModal({ exams, onClose, onStart }) {
  const [selectedId, setSelectedId] = useState('');
  const selectedExam = exams.find(exam => exam.id === selectedId);
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><section className="modal exam-selection-modal">
    <div className="modal-header"><div><span className="overline">STUDENT EXAMS</span><h2>Choose an assessment</h2><p>Start a new exam or continue an unfinished one.</p></div><button className="icon-button" onClick={onClose} aria-label="Close"><X size={19} /></button></div>
    <div className="exam-choice-list">{exams.map(exam => <label className={`exam-choice ${selectedId === exam.id ? 'exam-choice-selected' : ''}`} key={exam.id}>
      <input type="radio" name="exam-choice" value={exam.id} checked={selectedId === exam.id} onChange={() => setSelectedId(exam.id)} />
      <span className="exam-choice-copy"><strong>{exam.title}</strong><small>{exam.hasActiveSession ? 'Unfinished exam · saved progress' : exam.subject}</small></span>
      <span className="exam-choice-details"><span>{exam.count} questions</span><span>{exam.hasActiveSession ? 'Continue exam' : `${exam.count * examMinutesPerQuestion} min total`}</span></span>
    </label>)}</div>
    {!exams.length && <div className="empty-state"><FileCheck2 size={20} /><span>No exams are available to start or continue.</span></div>}
    <div className="modal-actions"><button className="button button-quiet" onClick={onClose}>Cancel</button><button className="button button-dark" disabled={!selectedExam} onClick={() => selectedExam && onStart(selectedExam)}><FileCheck2 size={15} />{selectedExam?.hasActiveSession ? 'Continue selected exam' : 'Start selected exam'}</button></div>
  </section></div>;
}

function ProctoringSessionCard({ session, available }) {
  const videoRef = useRef(null);
  const [connectionStatus, setConnectionStatus] = useState('Waiting for administrator');
  const [connectionError, setConnectionError] = useState('');

  useEffect(() => {
    let cancelled = false;
    let cursor = 0;
    let polling = false;
    let receivedVideo = false;
    let peer;
    const pendingIce = [];
    const reportMode = mode => api(`/api/proctoring/${session.sessionId}/mode`, {
      method: 'POST',
      body: json({ mode }),
    }).then(result => {
      if (!cancelled && result.status === 'failed') {
        setConnectionStatus('Monitoring interrupted — waiting for student');
      }
      return result;
    }).catch(error => {
      if (!cancelled) setConnectionError(error.message);
    });

    if (!available) {
      setConnectionStatus(session.status === 'failed'
        ? 'Monitoring interrupted — waiting for student'
        : 'Recording — not watched live');
      return () => { cancelled = true; };
    }

    const start = async () => {
      try {
        const { iceServers } = await api('/api/proctoring/config');
        if (cancelled) return;
        await api(`/api/proctoring/${session.sessionId}/signals`, { method: 'DELETE' });
        peer = new RTCPeerConnection({ iceServers });
        peer.addTransceiver('video', { direction: 'recvonly' });
        peer.ontrack = event => {
          if (cancelled || !videoRef.current) return;
          videoRef.current.srcObject = event.streams[0];
          videoRef.current.onplaying = () => {
            receivedVideo = true;
            if (peer.connectionState === 'connected') {
              setConnectionStatus('Live — receiving student video');
              reportMode('live');
            }
          };
          videoRef.current.play().catch(playError => {
            setConnectionError(playError.message);
            setConnectionStatus('Recording — live video unavailable');
            reportMode('recording');
          });
        };
        peer.onicecandidate = event => {
          if (!event.candidate || cancelled) return;
          api(`/api/proctoring/${session.sessionId}/signals`, {
            method: 'POST',
            body: json({ type: 'ice', data: JSON.stringify(event.candidate) }),
          }).catch(error => { if (!cancelled) setConnectionError(error.message); });
        };
        peer.onconnectionstatechange = () => {
          if (cancelled) return;
          if (peer.connectionState === 'connected' && receivedVideo) {
            setConnectionStatus('Live — receiving student video');
            reportMode('live');
          } else if (['failed', 'disconnected', 'closed'].includes(peer.connectionState)) {
            setConnectionStatus('Recording — live connection interrupted');
            reportMode('recording');
          } else {
            setConnectionStatus('Connecting to student camera…');
          }
        };
        const offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        await api(`/api/proctoring/${session.sessionId}/signals`, {
          method: 'POST',
          body: json({ type: 'offer', data: JSON.stringify(offer) }),
        });
        setConnectionStatus('Connecting to student camera…');
      } catch (error) {
        if (!cancelled) {
          setConnectionError(error.message);
          setConnectionStatus('Recording — live connection unavailable');
          reportMode('recording');
        }
      }
    };

    const pollSignals = async () => {
      if (cancelled || polling || !peer) return;
      polling = true;
      try {
        const { signals } = await api(`/api/proctoring/${session.sessionId}/signals?after=${cursor}`);
        for (const signal of signals) {
          cursor = Math.max(cursor, signal.id);
          const value = JSON.parse(signal.data);
          if (signal.type === 'answer' && !peer.currentRemoteDescription) {
            await peer.setRemoteDescription(value);
            while (pendingIce.length) await peer.addIceCandidate(pendingIce.shift());
          } else if (signal.type === 'ice') {
            if (peer.remoteDescription) await peer.addIceCandidate(value);
            else pendingIce.push(value);
          }
        }
      } catch (error) {
        if (!cancelled) setConnectionError(error.message);
      } finally {
        polling = false;
      }
    };

    start();
    const timer = window.setInterval(pollSignals, 800);
    const modeHeartbeat = window.setInterval(() => {
      if (peer?.connectionState === 'connected' && receivedVideo) reportMode('live');
    }, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.clearInterval(modeHeartbeat);
      if (peer) {
        peer.close();
        if (videoRef.current) {
          videoRef.current.onplaying = null;
          videoRef.current.srcObject = null;
        }
      }
    };
  }, [available, session.sessionId, session.status]);

  return <article className="proctor-session-card">
    <div className="proctor-session-copy">
      <div><strong>{session.studentName}</strong><span>{session.examTitle}</span></div>
      <span className={`proctor-status ${connectionStatus.startsWith('Live') ? 'proctor-status-live' : ''}`}>
        <i />{connectionStatus}
      </span>
    </div>
    {available && <video className="proctor-video" ref={videoRef} autoPlay playsInline muted aria-label={`Live camera view for ${session.studentName}`} />}
    {connectionError && <p className="proctor-error" role="status">{connectionError}</p>}
  </article>;
}

function ProctoringPage() {
  const [available, setAvailable] = useState(false);
  const [presenceReady, setPresenceReady] = useState(false);
  const [sessions, setSessions] = useState([]);
  const [recordings, setRecordings] = useState([]);
  const [exitNotifications, setExitNotifications] = useState([]);
  const [selectedRecording, setSelectedRecording] = useState(null);
  const [deletingRecording, setDeletingRecording] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const updatePresence = value => api('/api/proctoring/admin-presence', {
      method: 'POST',
      body: json({ available: value }),
    }).then(() => {
      if (!cancelled) setPresenceReady(value);
    }).catch(requestError => {
      if (!cancelled) {
        setPresenceReady(false);
        setError(requestError.message);
      }
    });
    if (!available) {
      setPresenceReady(false);
      updatePresence(false);
      return () => { cancelled = true; };
    }
    setPresenceReady(false);
    updatePresence(true);
    const heartbeat = window.setInterval(() => updatePresence(true), 5000);
    return () => {
      cancelled = true;
      window.clearInterval(heartbeat);
      api('/api/proctoring/admin-presence', {
        method: 'POST',
        body: json({ available: false }),
      }).catch(requestError => console.error('Unable to update administrator availability:', requestError));
    };
  }, [available]);

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      try {
        const [live, saved, exits] = await Promise.all([
          api('/api/proctoring/admin/sessions'),
          api('/api/proctoring/admin/recordings'),
          api('/api/proctoring/admin/exit-notifications'),
        ]);
        if (!cancelled) {
          setSessions(live.sessions);
          setRecordings(saved);
          setExitNotifications(exits);
          setError('');
        }
      } catch (requestError) {
        if (!cancelled) setError(requestError.message);
      }
    };
    refresh();
    const timer = window.setInterval(refresh, available ? 2000 : 10000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [available]);

  const dismissExitNotification = async notificationId => {
    try {
      await api(`/api/proctoring/admin/exit-notifications/${notificationId}`, { method: 'DELETE' });
      setExitNotifications(current => current.filter(notification => notification.id !== notificationId));
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  const deleteSelectedRecording = async () => {
    if (!selectedRecording || deletingRecording) return;
    const confirmed = window.confirm(
      `Permanently delete ${selectedRecording.studentName}'s recording for "${selectedRecording.examTitle}"?`,
    );
    if (!confirmed) return;

    setDeletingRecording(true);
    setError('');
    try {
      await api(`/api/proctoring/admin/recordings/${selectedRecording.segmentId}`, { method: 'DELETE' });
      setRecordings(current => current.filter(recording => recording.segmentId !== selectedRecording.segmentId));
      setSelectedRecording(null);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setDeletingRecording(false);
    }
  };

  return <>
    <div className="page-heading"><div><div className="eyebrow"><span className="eyebrow-dot" /> CAMERA MONITORING</div><h1>Monitoring</h1><p>Live viewing starts only after your video connection is established. Otherwise, the student camera is recorded for review.</p></div>
      <button className={`button ${available ? 'button-dark' : 'button-quiet'}`} onClick={() => setAvailable(value => !value)}><Camera size={15} />{available ? 'Available to Monitor' : 'Become Unavailable'}</button>
    </div>
    {exitNotifications.map(notification => <div className="inline-notice proctor-exit-notice" key={notification.id} role="status">
      <span><strong>{notification.studentName}</strong> exited <strong>{notification.examTitle}</strong> before submitting. Their exam remains saved to resume. <span className="table-muted">{fullDate(notification.exitedAt)}</span></span>
      <button className="icon-button" aria-label="Dismiss exit notification" onClick={() => dismissExitNotification(notification.id)}><X size={15} /></button>
    </div>)}
    <section className="panel content-panel proctoring-panel">
      <div className="panel-heading"><div><h2>Active exams</h2><p>{available ? 'You are accepting live monitoring requests.' : 'Connected students are being recorded while no administrator is watching.'}</p></div></div>
      {error && <div className="inline-notice" role="alert">{error}</div>}
      {sessions.length ? <div className="proctor-session-list">{sessions.map(session =>
        <ProctoringSessionCard key={session.sessionId} session={session} available={available && presenceReady} />)}
      </div> : <div className="empty-state"><Camera size={20} /><span>No students are currently taking an exam.</span></div>}
    </section>
    <section className="panel content-panel proctoring-panel">
      <div className="panel-heading"><div><h2>Recordings for review</h2><p>Saved only while no administrator is available; automatically deleted after 7 days.</p></div></div>
      {recordings.length ? <div className="table-wrap"><table><thead><tr><th>STUDENT</th><th>ASSESSMENT</th><th>ENDED</th><th>RECORDING</th></tr></thead><tbody>
        {recordings.map(recording => <tr key={recording.segmentId}><td><div className="table-title">{recording.studentName}</div><div className="table-subtitle">{recording.studentEmail}</div></td><td>{recording.examTitle}</td><td className="table-muted">{fullDate(recording.endedAt)}</td><td><button className="text-button" onClick={() => setSelectedRecording(recording)}><Video size={14} />Review</button></td></tr>)}
      </tbody></table></div> : <div className="empty-state"><Video size={20} /><span>Completed unattended recordings will appear here.</span></div>}
      {selectedRecording && <div className="proctor-recording-viewer"><div className="panel-heading"><div><h3>{selectedRecording.studentName} · {selectedRecording.examTitle}</h3><p>Delete now or let the server automatically remove it after 7 days.</p></div><div className="proctor-recording-actions"><button className="text-button danger-hover" disabled={deletingRecording} onClick={deleteSelectedRecording}><Trash2 size={14} />{deletingRecording ? 'Deleting…' : 'Delete recording'}</button><button className="icon-button" onClick={() => setSelectedRecording(null)} aria-label="Close recording"><X size={18} /></button></div></div><video controls playsInline src={`/api/proctoring/admin/recordings/${selectedRecording.segmentId}`} />{selectedRecording.sessionRecordingBytes >= 100 * 1024 * 1024 && <p className="proctor-error">Recording stopped at the 100 MB storage limit.</p>}</div>}
    </section>
  </>;
}

function ExamRunner({ exam, onExit, onComplete }) {
  const [session, setSession] = useState(null);
  const [cameraStream, setCameraStream] = useState(null);
  const [cameraConsent, setCameraConsent] = useState(false);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [recorderType, setRecorderType] = useState('');
  const [proctorStatus, setProctorStatus] = useState('recording');
  const [adminAvailable, setAdminAvailable] = useState(false);
  const [monitorError, setMonitorError] = useState('');
  const [recorderRestartToken, setRecorderRestartToken] = useState(0);
  const [exiting, setExiting] = useState(false);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState({});
  const [seconds, setSeconds] = useState(0);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const submitLock = useRef(false);
  const autoSubmitAttempted = useRef(false);
  const pendingSave = useRef(Promise.resolve());
  const cameraPreview = useRef(null);
  const examCameraPreview = useRef(null);
  const cameraPreviewContainer = useRef(null);
  const cameraPreviewPosition = useRef(null);
  const cameraPreviewDrag = useRef(null);
  const exitInProgress = useRef(false);
  const recorder = useRef(null);
  const recordingSegment = useRef(null);
  const recordingFinish = useRef(null);
  const recordingQueue = useRef(Promise.resolve());
  const recordingQueueError = useRef(null);
  const examSubmitted = useRef(false);
  const question = session?.questions[index];

  useEffect(() => {
    if (cameraPreview.current) cameraPreview.current.srcObject = cameraStream;
  }, [cameraStream]);

  useEffect(() => {
    if (examCameraPreview.current) examCameraPreview.current.srcObject = cameraStream;
  }, [cameraStream, session?.sessionId, ready]);

  useEffect(() => {
    const preview = cameraPreviewContainer.current;
    const position = cameraPreviewPosition.current;
    if (!preview || !position) return;
    preview.style.left = `${position.left}px`;
    preview.style.top = `${position.top}px`;
    preview.style.right = 'auto';
    preview.style.bottom = 'auto';
  }, [cameraStream, session?.sessionId, ready, proctorStatus]);

  useEffect(() => {
    const keepPreviewVisible = () => {
      const preview = cameraPreviewContainer.current;
      const position = cameraPreviewPosition.current;
      if (!preview || !position) return;
      const left = Math.max(0, Math.min(position.left, window.innerWidth - preview.offsetWidth));
      const top = Math.max(0, Math.min(position.top, window.innerHeight - preview.offsetHeight));
      cameraPreviewPosition.current = { left, top };
      preview.style.left = `${left}px`;
      preview.style.top = `${top}px`;
    };
    window.addEventListener('resize', keepPreviewVisible);
    return () => window.removeEventListener('resize', keepPreviewVisible);
  }, []);

  useEffect(() => () => {
    cameraStream?.getTracks().forEach(track => track.stop());
  }, [cameraStream]);

  useEffect(() => {
    if (!session) return undefined;
    return () => {
      if (!examSubmitted.current) {
        api(`/api/proctoring/${session.sessionId}/camera-status`, {
          method: 'POST',
          body: json({ available: false }),
        }).catch(requestError => console.error('Unable to update proctoring status:', requestError));
      }
    };
  }, [session?.sessionId]);

  const enableCamera = async () => {
    setCameraBusy(true);
    setCameraError('');
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
        throw new Error('This browser does not support camera access and video recording. Use a current browser over HTTPS or localhost.');
      }
      const supportedType = ['video/webm;codecs=vp8', 'video/webm']
        .find(type => MediaRecorder.isTypeSupported(type));
      if (!supportedType) throw new Error('This browser cannot create the required secure WebM camera recording.');
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15, max: 20 } },
      });
      setCameraStream(stream);
      setRecorderType(supportedType);
    } catch (requestError) {
      setCameraError(requestError.message || 'Camera permission is required to take this assessment.');
    } finally {
      setCameraBusy(false);
    }
  };

  const startExam = async () => {
    if (!cameraStream || !cameraConsent || cameraBusy) return;
    setCameraBusy(true);
    setError('');
    try {
      await api('/api/proctoring/consent', {
        method: 'POST',
        body: json({ examId: exam.id, accepted: true }),
      });
      const result = await api(`/api/exams/${exam.id}/start`, { method: 'POST' });
      setSession(result);
      setIndex(result.currentIndex);
      setSeconds(result.remainingSeconds);
      setAnswers(result.answers || {});
      setReady(result.readyToSubmit);
      if (result.examExpired) setTimedOut(true);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setCameraBusy(false);
    }
  };

  useEffect(() => {
    if (!session || !cameraStream) return undefined;
    let cancelled = false;
    let cursor = 0;
    let polling = false;
    let peer;
    const pendingIce = [];
    const postSignal = (type, data) => api(`/api/proctoring/${session.sessionId}/signals`, {
      method: 'POST',
      body: json({ type, data }),
    });

    const connect = async () => {
      try {
        const { iceServers } = await api('/api/proctoring/config');
        if (cancelled) return;
        peer = new RTCPeerConnection({ iceServers });
        cameraStream.getVideoTracks().forEach(track => peer.addTrack(track, cameraStream));
        peer.onicecandidate = event => {
          if (event.candidate && !cancelled) {
            postSignal('ice', JSON.stringify(event.candidate))
              .catch(() => { if (!cancelled) setProctorStatus('recording'); });
          }
        };
        peer.onconnectionstatechange = () => {
          if (!cancelled && ['failed', 'disconnected'].includes(peer.connectionState)) {
            setProctorStatus('recording');
          }
        };
      } catch (requestError) {
        if (!cancelled) setProctorStatus('recording');
      }
    };

    const pollSignals = async () => {
      if (cancelled || polling || !peer) return;
      polling = true;
      try {
        const { signals } = await api(`/api/proctoring/${session.sessionId}/signals?after=${cursor}`);
        for (const signal of signals) {
          cursor = Math.max(cursor, signal.id);
          if (signal.type === 'offer') {
            await peer.setRemoteDescription(JSON.parse(signal.data));
            const answer = await peer.createAnswer();
            await peer.setLocalDescription(answer);
            await postSignal('answer', JSON.stringify(answer));
            while (pendingIce.length) await peer.addIceCandidate(pendingIce.shift());
          } else if (signal.type === 'ice') {
            const candidate = JSON.parse(signal.data);
            if (peer.remoteDescription) await peer.addIceCandidate(candidate);
            else pendingIce.push(candidate);
          }
        }
      } catch (requestError) {
        if (!cancelled) setProctorStatus('recording');
      } finally {
        polling = false;
      }
    };

    connect();
    const timer = window.setInterval(pollSignals, 800);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      peer?.close();
    };
  }, [session?.sessionId, cameraStream]);

  useEffect(() => {
    if (!session || !cameraStream) return undefined;
    let cancelled = false;
    const refreshStatus = async () => {
      try {
        const status = await api(`/api/proctoring/${session.sessionId}/state`);
        if (cancelled) return;
        setAdminAvailable(status.adminAvailable);
        setProctorStatus(status.status);
        if (status.status === 'failed') {
          setMonitorError('Camera recording or connection stopped. Retry monitoring before continuing.');
        } else {
          setMonitorError('');
        }
      } catch (requestError) {
        if (!cancelled) setMonitorError(`Monitoring connection lost: ${requestError.message}`);
      }
    };
    refreshStatus();
    const timer = window.setInterval(refreshStatus, 1000);
    const videoTrack = cameraStream.getVideoTracks()[0];
    const onTrackEnded = () => {
      setProctorStatus('failed');
      setMonitorError('Camera stopped. Re-enable the camera and retry monitoring.');
      api(`/api/proctoring/${session.sessionId}/camera-status`, {
        method: 'POST',
        body: json({ available: false }),
      }).catch(requestError => setMonitorError(requestError.message));
    };
    videoTrack?.addEventListener('ended', onTrackEnded);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      videoTrack?.removeEventListener('ended', onTrackEnded);
    };
  }, [session?.sessionId, cameraStream]);

  const finishCurrentRecording = useCallback(async () => {
    if (recordingFinish.current) return recordingFinish.current;
    const activeRecorder = recorder.current;
    const segmentId = recordingSegment.current;
    if (!segmentId) {
      await recordingQueue.current;
      return;
    }
    const finishPromise = (async () => {
      if (activeRecorder && activeRecorder.state !== 'inactive') {
        const stopped = new Promise(resolve => activeRecorder.addEventListener('stop', resolve, { once: true }));
        activeRecorder.stop();
        await stopped;
      }
      await recordingQueue.current;
      const uploadError = recordingQueueError.current;
      await api(`/api/proctoring/${session.sessionId}/recordings/${segmentId}/finish`, {
        method: 'POST',
        body: '{}',
      });
      if (recorder.current === activeRecorder) recorder.current = null;
      if (recordingSegment.current === segmentId) recordingSegment.current = null;
      recordingQueueError.current = null;
      if (uploadError) throw new Error(`One or more camera video chunks were not saved: ${uploadError.message}`);
    })();
    recordingFinish.current = finishPromise;
    try {
      await finishPromise;
    } finally {
      if (recordingFinish.current === finishPromise) recordingFinish.current = null;
    }
  }, [session?.sessionId]);

  const applyCameraPreviewPosition = (preview, left, top) => {
    const maxLeft = Math.max(0, window.innerWidth - preview.offsetWidth);
    const maxTop = Math.max(0, window.innerHeight - preview.offsetHeight);
    const position = {
      left: Math.max(0, Math.min(left, maxLeft)),
      top: Math.max(0, Math.min(top, maxTop)),
    };
    cameraPreviewPosition.current = position;
    preview.style.left = `${position.left}px`;
    preview.style.top = `${position.top}px`;
    preview.style.right = 'auto';
    preview.style.bottom = 'auto';
  };

  const startCameraPreviewDrag = event => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const preview = event.currentTarget;
    const bounds = preview.getBoundingClientRect();
    cameraPreviewDrag.current = {
      pointerId: event.pointerId,
      offsetX: event.clientX - bounds.left,
      offsetY: event.clientY - bounds.top,
    };
    applyCameraPreviewPosition(preview, bounds.left, bounds.top);
    preview.style.cursor = 'grabbing';
    preview.setPointerCapture(event.pointerId);
  };

  const moveCameraPreview = event => {
    const drag = cameraPreviewDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    applyCameraPreviewPosition(event.currentTarget, event.clientX - drag.offsetX, event.clientY - drag.offsetY);
  };

  const stopCameraPreviewDrag = event => {
    if (cameraPreviewDrag.current?.pointerId !== event.pointerId) return;
    cameraPreviewDrag.current = null;
    event.currentTarget.style.cursor = '';
  };

  const moveCameraPreviewWithKeyboard = event => {
    const offsets = {
      ArrowDown: [0, 16],
      ArrowLeft: [-16, 0],
      ArrowRight: [16, 0],
      ArrowUp: [0, -16],
    };
    const offset = offsets[event.key];
    if (!offset) return;
    event.preventDefault();
    const preview = event.currentTarget;
    const bounds = preview.getBoundingClientRect();
    const position = cameraPreviewPosition.current || { left: bounds.left, top: bounds.top };
    applyCameraPreviewPosition(preview, position.left + offset[0], position.top + offset[1]);
  };

  const confirmExitExam = () => window.confirm(
    'Exit this exam? Your saved answers will be kept. The timer will continue while you are away, and the camera and recording will stop. Reopen this assessment to resume.',
  );

  const exitExam = async () => {
    if (!session) {
      cameraStream?.getTracks().forEach(track => track.stop());
      onExit();
      return;
    }
    if (exitInProgress.current || !confirmExitExam()) return;

    exitInProgress.current = true;
    setExiting(true);
    const cleanupErrors = [];
    try {
      await pendingSave.current;
    } catch (requestError) {
      cleanupErrors.push(`Pending answer save failed: ${requestError.message}`);
    }
    try {
      await finishCurrentRecording();
    } catch (requestError) {
      cleanupErrors.push(`Recording could not be finalized: ${requestError.message}`);
    }
    try {
      await api(`/api/exam-sessions/${session.sessionId}/exit`, { method: 'POST', body: '{}' });
    } catch (requestError) {
      cleanupErrors.push(`Admin exit notice could not be sent: ${requestError.message}`);
    }
    try {
      await api(`/api/proctoring/${session.sessionId}/camera-status`, {
        method: 'POST',
        body: json({ available: false }),
      });
    } catch (requestError) {
      cleanupErrors.push(`Monitoring status could not be updated: ${requestError.message}`);
    }
    cameraStream?.getTracks().forEach(track => track.stop());
    onExit(cleanupErrors.length
      ? `The camera was stopped on this device, but exam cleanup reported: ${cleanupErrors.join(' ')} Reopen this assessment to resume.`
      : '');
  };

  useEffect(() => {
    if (!session || !cameraStream || proctorStatus !== 'recording' || adminAvailable || !recorderType) return undefined;
    let cancelled = false;
    let activeRecorder;
    let segmentId;
    const startRecording = async () => {
      try {
        if (recordingFinish.current) await recordingFinish.current;
        const segment = await api(`/api/proctoring/${session.sessionId}/recordings`, {
          method: 'POST',
          body: '{}',
        });
        segmentId = segment.segmentId;
        recordingSegment.current = segmentId;
        recordingQueue.current = Promise.resolve();
        recordingQueueError.current = null;
        if (cancelled) {
          await finishCurrentRecording();
          return;
        }
        activeRecorder = new MediaRecorder(cameraStream, { mimeType: recorderType, videoBitsPerSecond: 500000 });
        recorder.current = activeRecorder;
        activeRecorder.ondataavailable = event => {
          if (!event.data.size) return;
          const chunk = event.data;
          recordingQueue.current = recordingQueue.current.then(async () => {
            const response = await fetch(`/api/proctoring/${session.sessionId}/recordings/${segmentId}/chunks`, {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'video/webm' },
              body: chunk,
            });
            if (response.ok) return;
            const result = await response.json();
            if (response.status === 409) {
              const current = await api(`/api/proctoring/${session.sessionId}/state`);
              if (current.status === 'live' || current.status === 'ended' || current.adminAvailable) return;
            }
            throw new Error(result.error || 'The camera recording could not be saved.');
          }).catch(requestError => {
            recordingQueueError.current = requestError;
            if (!cancelled) {
              setMonitorError(`Recording could not be saved: ${requestError.message}`);
              setProctorStatus('failed');
              api(`/api/proctoring/${session.sessionId}/camera-status`, {
                method: 'POST',
                body: json({ available: false }),
              }).catch(statusError => console.error('Unable to update proctoring status:', statusError));
            }
          });
        };
        activeRecorder.onerror = () => {
          if (!cancelled) {
            setMonitorError('The browser stopped recording. Retry monitoring before continuing.');
            setProctorStatus('failed');
            api(`/api/proctoring/${session.sessionId}/camera-status`, {
              method: 'POST',
              body: json({ available: false }),
            }).catch(statusError => console.error('Unable to update proctoring status:', statusError));
          }
        };
        activeRecorder.start(1000);
      } catch (requestError) {
        if (cancelled) return;
        try {
          const current = await api(`/api/proctoring/${session.sessionId}/state`);
          setAdminAvailable(current.adminAvailable);
          if (current.status === 'live') {
            setProctorStatus('live');
            return;
          }
          if (current.adminAvailable && current.status === 'recording') return;
        } catch (statusError) {
          setMonitorError(statusError.message);
        }
        setMonitorError(`Camera recording could not start: ${requestError.message}`);
        setProctorStatus('failed');
        api(`/api/proctoring/${session.sessionId}/camera-status`, {
          method: 'POST',
          body: json({ available: false }),
        }).catch(statusError => console.error('Unable to update proctoring status:', statusError));
      }
    };
    startRecording();
    return () => {
      cancelled = true;
      if (segmentId && recordingSegment.current === segmentId) {
        finishCurrentRecording().catch(requestError => {
          console.error('Unable to finish recording segment:', requestError);
          setMonitorError(`Unable to finish recording segment: ${requestError.message}`);
          setProctorStatus('failed');
        });
      }
      if (recorder.current === activeRecorder && activeRecorder?.state === 'inactive') recorder.current = null;
    };
  }, [session?.sessionId, cameraStream, proctorStatus, adminAvailable, recorderType, recorderRestartToken, finishCurrentRecording]);

  const retryMonitoring = async () => {
    try {
      if (cameraStream?.getVideoTracks().every(track => track.readyState === 'ended')) {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15, max: 20 } },
        });
        await api(`/api/proctoring/${session.sessionId}/camera-status`, {
          method: 'POST',
          body: json({ available: true }),
        });
        setCameraStream(stream);
        setProctorStatus('recording');
        setMonitorError('');
        return;
      }
      const result = await api(`/api/proctoring/${session.sessionId}/recording-retry`, { method: 'POST', body: '{}' });
      setProctorStatus(result.status);
      setMonitorError('');
      setRecorderRestartToken(value => value + 1);
    } catch (requestError) {
      try {
        const status = await api(`/api/proctoring/${session.sessionId}/state`);
        if (status.status === 'recording' || status.status === 'live') {
          setProctorStatus(status.status);
          setMonitorError('');
          setRecorderRestartToken(value => value + 1);
          return;
        }
      } catch (statusError) {
        setMonitorError(statusError.message);
        return;
      }
      setMonitorError(requestError.message);
    }
  };

  const advance = useCallback(async action => {
    if (!session || lock.current || ready || exiting || !question || monitorError || proctorStatus === 'failed'
      || (adminAvailable && proctorStatus === 'recording')) return;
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
      if (result.remainingSeconds !== undefined) setSeconds(result.remainingSeconds);
      if (result.readyToSubmit) setReady(true);
      else {
        setIndex(result.currentIndex);
      }
    } catch (requestError) {
      if (requestError.code === 'TIME_EXPIRED') setTimedOut(true);
      else if (requestError.code === 'PROCTORING_REQUIRED') {
        setProctorStatus('failed');
        setMonitorError(requestError.message);
      }
      else setError(requestError.message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }, [session, ready, exiting, question, answers, index, monitorError, proctorStatus, adminAvailable]);

  useEffect(() => {
    if (!session || timedOut) return undefined;
    if (seconds <= 0) {
      setTimedOut(true);
      return undefined;
    }
    const timer = window.setTimeout(() => setSeconds(value => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [session, timedOut, seconds]);

  const chooseAnswer = selectedIndex => {
    if (!question || busy || exiting || seconds <= 0 || monitorError || proctorStatus === 'failed'
      || (adminAvailable && proctorStatus === 'recording')) return;
    setAnswers(previous => ({ ...previous, [question.id]: selectedIndex }));
    pendingSave.current = pendingSave.current.catch(() => undefined).then(() => api(`/api/exam-sessions/${session.sessionId}/answer`, {
      method: 'POST',
      body: json({ action: 'save', questionIndex: index, selectedIndex }),
    })).catch(requestError => {
      if (requestError.code === 'TIME_EXPIRED') setTimedOut(true);
      else if (requestError.code === 'PROCTORING_REQUIRED') {
        setProctorStatus('failed');
        setMonitorError(requestError.message);
      }
      else setError(requestError.message);
    });
  };

  const submit = useCallback(async () => {
    if (!session || submitLock.current || exitInProgress.current) return;
    submitLock.current = true;
    setBusy(true);
    setError('');
    try {
      await pendingSave.current;
      await finishCurrentRecording();
      const result = await api(`/api/exam-sessions/${session.sessionId}/submit`, { method: 'POST', body: '{}' });
      examSubmitted.current = true;
      onComplete(result);
    } catch (requestError) {
      if (requestError.code === 'TIME_REMAINING') {
        autoSubmitAttempted.current = false;
        setTimedOut(false);
        setSeconds(1);
        setRecorderRestartToken(value => value + 1);
      } else {
        setError(requestError.message);
        setRecorderRestartToken(value => value + 1);
      }
    } finally {
      submitLock.current = false;
      setBusy(false);
    }
  }, [session, onComplete, finishCurrentRecording]);

  useEffect(() => {
    if (timedOut && !busy && !autoSubmitAttempted.current) {
      autoSubmitAttempted.current = true;
      submit();
    }
  }, [timedOut, busy, submit]);

  const mins = Math.floor(seconds / 60).toString().padStart(2, '0');
  const secs = (seconds % 60).toString().padStart(2, '0');
  if (!session) return <div className="exam-wrap">
    <header className="exam-topbar"><Brand compact /><span className="exam-top-title">{exam.title}</span><button className="button button-quiet exit-exam" disabled={cameraBusy} onClick={exitExam}><X size={15} /> Exit</button></header>
    <section className="exam-camera-preflight">
      <div className="complete-icon"><Camera size={26} /></div><span className="overline">CAMERA CHECK</span>
      <h1>Camera monitoring is required</h1>
      <p>Allow camera access before the exam timer starts. Audio is never requested or recorded.</p>
      <div className="camera-privacy-notice">Camera-only video is recorded for review only while no administrator is available to monitor. Recording pauses while an administrator is available and is automatically deleted 7 days after the exam.</div>
      <label className="camera-consent"><input type="checkbox" checked={cameraConsent} onChange={event => setCameraConsent(event.target.checked)} /><span>I understand and agree to camera monitoring and recording while no administrator is available.</span></label>
      {cameraStream && <video className="camera-preview" ref={cameraPreview} autoPlay playsInline muted aria-label="Your camera preview" />}
      {(cameraError || error) && <div className="inline-notice" role="alert">{cameraError || error}</div>}
      <div className="finish-actions">
        <button className="button button-quiet" disabled={cameraBusy} onClick={exitExam}>Back to assessments</button>
        {!cameraStream
          ? <button className="button button-dark" disabled={!cameraConsent || cameraBusy} onClick={enableCamera}>{cameraBusy ? 'Requesting camera…' : 'Enable camera'}<Camera size={15} /></button>
          : <button className="button button-dark" disabled={!cameraConsent || cameraBusy} onClick={startExam}>{cameraBusy ? 'Starting…' : 'Start exam and timer'}<ArrowRight size={15} /></button>}
      </div>
    </section>
  </div>;

  const waitingForLiveAdmin = adminAvailable && proctorStatus === 'recording';
  const monitoringBlocked = Boolean(monitorError) || proctorStatus === 'failed' || waitingForLiveAdmin;
  const monitoringLabel = waitingForLiveAdmin
    ? 'Waiting for live administrator'
    : monitoringBlocked
    ? 'Camera issue — reconnect'
    : proctorStatus === 'live'
    ? 'Live — admin receiving video'
    : proctorStatus === 'ended'
      ? 'Camera monitoring ended'
      : proctorStatus === 'failed'
        ? 'Camera monitoring interrupted'
      : 'Recording — not watched live';
  const monitoringNotice = waitingForLiveAdmin
    ? 'Waiting for the administrator to connect live. The exam timer continues.'
    : monitorError || 'Camera monitoring stopped. Retry monitoring before answering questions.';
  const cameraIsLive = Boolean(cameraStream?.getVideoTracks().some(track => track.readyState === 'live'));
  const selfCameraPreview = cameraIsLive && <div
    ref={cameraPreviewContainer}
    className="exam-self-view"
    role="group"
    tabIndex={0}
    aria-label="Your camera preview. Drag to move it or use the arrow keys."
    onPointerDown={startCameraPreviewDrag}
    onPointerMove={moveCameraPreview}
    onPointerUp={stopCameraPreviewDrag}
    onPointerCancel={stopCameraPreviewDrag}
    onLostPointerCapture={stopCameraPreviewDrag}
    onKeyDown={moveCameraPreviewWithKeyboard}
  >
    <video ref={examCameraPreview} autoPlay playsInline muted aria-label="Your camera preview" />
    <span>Drag to move</span>
  </div>;
  if (ready) return <div className="exam-wrap"><header className="exam-topbar"><Brand compact /><span className="exam-top-title">{exam.title}</span><span className={`exam-monitoring-indicator ${proctorStatus === 'live' ? 'monitoring-live' : ''}`}><Camera size={14} />{monitoringLabel}</span><div className={`exam-timer ${seconds < 60 ? 'timer-low' : ''}`} aria-label="Total exam time remaining"><Clock3 size={15} />{mins}:{secs}</div><button className="button button-quiet exit-exam" disabled={exiting || busy} onClick={exitExam}><X size={15} />{exiting ? 'Exiting…' : 'Exit'}</button></header><div className="exam-confirm"><div className="complete-icon"><FileCheck2 size={26} /></div><span className="overline">READY TO SUBMIT?</span><h2>You've reached the end.</h2><p>Your answers have been saved. Submit to calculate your score and view the full answer analysis.</p>{monitoringBlocked && <div className="inline-notice" role="alert">{monitoringNotice}{!waitingForLiveAdmin && <button className="text-button" onClick={retryMonitoring}>Retry monitoring</button>}</div>}{error && <div className="inline-notice" role="alert">{error}</div>}<div className="finish-actions"><button className="button button-quiet" disabled={exiting || busy} onClick={exitExam}>{exiting ? 'Exiting…' : 'Submit later'}</button><button className="button button-dark" disabled={busy || exiting} onClick={submit}>{busy ? 'Submitting…' : 'Submit assessment'}<ArrowRight size={15} /></button></div></div>{selfCameraPreview}</div>;

  if (!question) return <div className="exam-wrap"><div className="exam-confirm"><h2>Question unavailable</h2><p>Return to the assessment list and contact your administrator.</p><button className="button button-dark" onClick={exitExam}>Back to assessments</button></div>{selfCameraPreview}</div>;
  const canGoPrevious = index > 0;
  return <div className="exam-wrap">
    <header className="exam-topbar"><Brand compact /><span className="exam-top-title">{exam.title}</span><span className={`exam-monitoring-indicator ${proctorStatus === 'live' ? 'monitoring-live' : ''}`}><Camera size={14} />{monitoringLabel}</span><button className="button button-quiet exit-exam" disabled={exiting} onClick={exitExam}><X size={15} />{exiting ? 'Exiting…' : 'Exit'}</button></header>
    <div className="exam-progress-head"><div><span>QUESTION {String(index + 1).padStart(2, '0')}</span><span>OF {String(session.questions.length).padStart(2, '0')}</span></div><div className={`exam-timer ${seconds < 60 ? 'timer-low' : ''}`} aria-label="Total exam time remaining"><Clock3 size={15} />{mins}:{secs}</div></div>
    <ProgressBar value={((index + 1) / session.questions.length) * 100} />
    <div className="exam-content"><div className="question-meta"><span className="subject-tag">{question.subject}</span><span>{question.level}</span></div><h1>{question.text}</h1>
      <div className="exam-options">{question.options.map((option, optionIndex) => <button key={optionIndex} className={`exam-option ${answers[question.id] === optionIndex ? 'exam-option-selected' : ''}`} disabled={busy || exiting || seconds <= 0 || monitoringBlocked} onClick={() => chooseAnswer(optionIndex)}><span>{String.fromCharCode(65 + optionIndex)}</span>{option}{answers[question.id] === optionIndex && <Check size={17} />}</button>)}</div>
      {monitoringBlocked && <div className="inline-notice" role="alert">{monitoringNotice}{!waitingForLiveAdmin && <button className="text-button" onClick={retryMonitoring}>Retry monitoring</button>}</div>}
      {error && <div className="inline-notice" role="alert">{error}{timedOut && <button className="text-button" disabled={busy} onClick={submit}>Retry submit</button>}</div>}
      <div className="exam-controls"><span className="exam-response-note">{busy ? 'Saving your answer…' : monitoringBlocked ? 'Reconnect monitoring to continue.' : 'Your answer is saved when you continue.'}</span><div className="exam-nav-actions"><button className="skip-link previous-link" disabled={busy || exiting || !canGoPrevious || monitoringBlocked} onClick={() => advance('previous')}><ArrowLeft size={14} /> Previous</button><button className="skip-link" disabled={busy || exiting || monitoringBlocked} onClick={() => advance('skip')}>Skip question <ArrowRight size={14} /></button><button className="button button-dark" disabled={busy || exiting || monitoringBlocked} onClick={() => advance('next')}>{busy ? 'Saving…' : index === session.questions.length - 1 ? 'Finish questions' : 'Next question'}<ArrowRight size={15} /></button></div></div>
      <div className="exam-foot"><ShieldCheck size={14} /> {session.questions.length} minutes total · progress is saved on the server.</div>
    </div>
    {selfCameraPreview}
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
  const themeStorageKey = `examly-theme:${user.id}`;
  const [active, setActive] = useState(isAdmin ? 'Overview' : 'Exams');
  const [stats, setStats] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [exams, setExams] = useState([]);
  const [attempts, setAttempts] = useState([]);
  const [students, setStudents] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [notificationMenuOpen, setNotificationMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [deleteAccountOpen, setDeleteAccountOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteAccountError, setDeleteAccountError] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [darkMode, setDarkMode] = useState(() => window.localStorage.getItem(themeStorageKey) === 'dark');
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [questionModal, setQuestionModal] = useState(null);
  const [examModal, setExamModal] = useState(null);
  const [pdfImportOpen, setPdfImportOpen] = useState(false);
  const [examChooserOpen, setExamChooserOpen] = useState(false);
  const [runner, setRunner] = useState(null);
  const [result, setResult] = useState(null);
  const [search, setSearch] = useState('');
  const [filterSubject, setFilterSubject] = useState('All subjects');
  const [mobileMenu, setMobileMenu] = useState(false);
  const [toast, setToast] = useState('');
  const headerMenuRef = useRef(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setPageError('');
    try {
      const [nextStats, nextExams, nextAttempts, nextQuestions, nextStudents, nextNotifications] = await Promise.all([
        api('/api/stats'),
        api('/api/exams'),
        api('/api/attempts'),
        isAdmin ? api('/api/questions') : Promise.resolve([]),
        isAdmin ? api('/api/students') : Promise.resolve([]),
        api('/api/notifications'),
      ]);
      setStats(nextStats);
      setExams(nextExams);
      setAttempts(nextAttempts);
      setQuestions(nextQuestions);
      setStudents(nextStudents);
      setNotifications(nextNotifications);
    } catch (error) {
      if (error.status === 401) onLogout();
      else setPageError(error.message);
    } finally {
      setLoading(false);
    }
  }, [isAdmin, onLogout]);

  const markNotificationRead = async notification => {
    try {
      if (!notification.readAt) {
        const updated = await api(`/api/notifications/${notification.id}/read`, { method: 'PATCH' });
        setNotifications(current => current.map(item => item.id === notification.id ? { ...item, readAt: updated.readAt } : item));
      }
      setNotificationMenuOpen(false);
      const destination = {
        assessment_published: 'Exams',
        result_released: 'My results',
        student_registered: 'Students',
        exam_submitted: 'Reports',
      }[notification.type];
      if (destination) setActive(destination);
      await refresh();
    } catch (error) {
      if (error.status === 401) onLogout();
      else setPageError(error.message);
    }
  };

  const markAllNotificationsRead = async () => {
    try {
      const updated = await api('/api/notifications/read-all', { method: 'PATCH' });
      setNotifications(current => current.map(notification => ({ ...notification, readAt: notification.readAt || updated.readAt })));
    } catch (error) {
      if (error.status === 401) onLogout();
      else setPageError(error.message);
    }
  };

  const toggleDarkMode = () => {
    const nextDarkMode = !darkMode;
    try {
      window.localStorage.setItem(themeStorageKey, nextDarkMode ? 'dark' : 'light');
      setDarkMode(nextDarkMode);
    } catch {
      setPageError('Your theme preference could not be saved in this browser.');
    }
  };

  const permanentlyDeleteAccount = async event => {
    event.preventDefault();
    setDeleteAccountError('');
    setDeletingAccount(true);
    try {
      await api('/api/account', { method: 'DELETE', body: json({ password: deletePassword }) });
      onLogout();
    } catch (error) {
      if (error.status === 401) onLogout();
      else setDeleteAccountError(error.message);
    } finally {
      setDeletingAccount(false);
    }
  };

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
  useEffect(() => {
    if (darkMode) document.documentElement.dataset.theme = 'dark';
    else delete document.documentElement.dataset.theme;
    return () => { delete document.documentElement.dataset.theme; };
  }, [darkMode]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      api('/api/notifications')
        .then(setNotifications)
        .catch(error => {
          if (error.status === 401) onLogout();
          else setPageError(error.message);
        });
    }, 30000);
    return () => window.clearInterval(timer);
  }, [onLogout]);
  useEffect(() => {
    const closeMenus = event => {
      if (!headerMenuRef.current?.contains(event.target)) {
        setNotificationMenuOpen(false);
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', closeMenus);
    return () => document.removeEventListener('pointerdown', closeMenus);
  }, []);

  const ownAttempts = attempts;
  const availableExams = exams.filter(exam => exam.status === 'Published');
  const unreadNotificationCount = notifications.reduce((count, notification) => count + Number(!notification.readAt), 0);
  const startableExams = availableExams
    .filter(exam => exam.hasActiveSession || !exam.completed)
    .sort((left, right) => Number(right.hasActiveSession) - Number(left.hasActiveSession));
  const hasResumableExam = startableExams.some(exam => exam.hasActiveSession);
  const assignedQuestions = questions.filter(question => question.assessments?.length);
  const visibleQuestions = assignedQuestions.filter(question =>
    (filterSubject === 'All subjects' || question.subject === filterSubject)
    && question.text.toLowerCase().includes(search.toLowerCase()));
  const navItems = isAdmin
    ? [{ label: 'Overview', icon: LayoutDashboard }, { label: 'Assessments', icon: FileCheck2 }, { label: 'Question bank', icon: BookOpen }, { label: 'Students', icon: Users }, { label: 'Monitoring', icon: Video }, { label: 'Reports', icon: FileBarChart2 }]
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
  const importPdfAssessment = async form => {
    const result = await api('/api/exams/import', {
      method: 'POST',
      body: json(form),
    });
    setPdfImportOpen(false);
    setActive('Question bank');
    setToast(result.count < minimumExamQuestions
      ? 'PDF imported as a draft. Add questions before publishing.'
      : 'PDF questions imported as a draft. Review them before publishing.');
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

  if (runner) return <ExamRunner exam={runner} onExit={exitMessage => {
    setRunner(null);
    refresh().then(() => {
      if (exitMessage) setPageError(exitMessage);
    });
  }} onComplete={finishExam} />;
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
    <section className="panel recent-panel"><div className="panel-heading"><div><h2>Available exams</h2><p>Exam duration is one minute per question.</p></div><button className="text-button" onClick={() => setActive('Exams')}>View all <ArrowRight size={14} /></button></div><ExamTable exams={availableExams.slice(0, 5)} onStart={startChosenExam} /></section>
    <section className="panel recent-panel"><div className="panel-heading"><div><h2>Your results</h2><p>Scores and answer analysis appear after admin review.</p></div><button className="text-button" onClick={() => setActive('My results')}>All results <ArrowRight size={14} /></button></div><ResultsTable rows={ownAttempts.slice(0, 5)} onView={openResult} isAdmin={false} /></section></>;

  const renderQuestions = () => {
    const renderRows = items => items.map((question, index) => <article className="question-item" key={question.id}>
      <span className="question-index">{String(index + 1).padStart(2, '0')}</span>
      <div className="question-body"><div className="question-tags"><span className="subject-tag">{question.subject}</span><span className={`difficulty-tag difficulty-${question.level.toLowerCase()}`}>{question.level}</span><span className="question-timing"><Clock3 size={13} />1 min</span></div><p>{question.text}</p><div className="question-answer"><CheckCircle2 size={13} />{question.options[question.correctIndex]}</div></div>
      <div className="question-actions"><button className="icon-button" title="Edit question" onClick={() => setQuestionModal(question)} aria-label="Edit question"><Settings2 size={16} /></button><button className="icon-button danger-hover" title="Delete question" onClick={() => deleteQuestion(question)} aria-label="Delete question"><Trash2 size={16} /></button></div>
    </article>);
    return <><div className="page-heading"><div><div className="eyebrow"><span className="eyebrow-dot" /> CONTENT LIBRARY</div><h1>Question bank</h1><p>Create an assessment, add 5–10 questions, then publish it for students.</p></div><div className="page-heading-actions"><button className="button button-quiet" onClick={() => setPdfImportOpen(true)}><Upload size={15} />Import PDF</button><button className="button button-dark" onClick={() => setExamModal({})}><Plus size={16} /> Add assessment</button></div></div>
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
    return <><div className="page-heading"><div><div className="eyebrow"><span className="eyebrow-dot" /> {isAdmin ? 'ASSESSMENT MANAGEMENT' : 'STUDENT EXAMS'}</div><h1>{isAdmin ? 'Assessments' : 'Available exams'}</h1><p>{isAdmin ? 'Review saved assessments and their question counts.' : 'Choose a published exam to begin. Total time is one minute per question.'}</p></div></div>
      {!isAdmin && <section className="student-hero exams-landing-hero">
        <div className="student-hero-copy">
          <span className="student-hero-tag"><span /> EXAM WORKSPACE</span>
          <h2>{hasResumableExam ? 'Continue an exam' : startableExams.length ? 'Choose your next exam' : 'Your next exam is on its way'}</h2>
          <p>{hasResumableExam ? 'Pick up where you left off with saved answers.' : startableExams.length ? 'Select an assessment to review its details before the timer begins.' : 'New published exams from your administrator will appear here.'}</p>
          {startableExams.length > 0 && <div className="exam-hero-details"><span><FileCheck2 size={14} />{startableExams.length} available assessments</span><span><Clock3 size={14} />1 min per question</span></div>}
          <button className="button button-dark" disabled={!startableExams.length} onClick={() => setExamChooserOpen(true)}><FileCheck2 size={15} />{hasResumableExam ? 'Continue exam' : 'Start exam'}</button>
        </div>
        <div className="hero-illustration" aria-hidden="true">
          <div className="hero-ring" /><div className="hero-ring ring-two" />
          <div className="hero-card">
            <div className="hero-card-top"><span>CHECKED SCORE TREND</span><Activity size={14} /></div>
            {checkedAttempts.length ? <div className="hero-mini-bars">{checkedAttempts.map(attempt => <i key={attempt.id} style={{ height: `${Math.max(8, attempt.score)}%` }} title={`${attempt.exam}: ${attempt.score}%`} />)}</div> : <div className="hero-chart-empty">Scores appear after admin review</div>}
            <small className="hero-mini-caption">{checkedAttempts.length ? 'Based on checked exam results' : 'Your progress at a glance'}</small>
          </div>
          <span className="hero-sticker hero-sticker-top"><Clock3 size={12} />1 min per question</span>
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
    if (active === 'Monitoring' && isAdmin) return <ProctoringPage />;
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
    <main className="main-area"><header className="topbar"><button className="mobile-menu-button icon-button" onClick={() => setMobileMenu(!mobileMenu)}><Menu size={20} /></button><div className="breadcrumbs"><span>Examly workspace</span><ChevronRight size={14} /><strong>{active}</strong></div><div className="topbar-right" ref={headerMenuRef}>
      <div className="header-menu-anchor">
        <button className="icon-button notification-trigger" aria-label={`Notifications${unreadNotificationCount ? `, ${unreadNotificationCount} unread` : ''}`} aria-expanded={notificationMenuOpen} onClick={() => { setProfileMenuOpen(false); setNotificationMenuOpen(open => !open); }}>
          <Bell size={18} />{unreadNotificationCount > 0 && <span className="notification-count">{unreadNotificationCount > 99 ? '99+' : unreadNotificationCount}</span>}
        </button>
        {notificationMenuOpen && <section className="header-popover notification-popover" aria-label="Notifications">
          <div className="popover-heading"><div><strong>Notifications</strong><small>{unreadNotificationCount ? `${unreadNotificationCount} unread` : 'You are all caught up'}</small></div>{unreadNotificationCount > 0 && <button className="text-button" onClick={markAllNotificationsRead}>Mark all read</button>}</div>
          <div className="notification-list">{notifications.length ? notifications.map(notification => <button className={`notification-item ${notification.readAt ? '' : 'notification-unread'}`} key={notification.id} onClick={() => markNotificationRead(notification)}>
            <span className="notification-item-icon">{notification.type === 'result_released' ? <BadgeCheck size={16} /> : notification.type === 'exam_submitted' ? <Clock3 size={16} /> : notification.type === 'student_registered' ? <Users size={16} /> : <FileCheck2 size={16} />}</span>
            <span className="notification-item-copy"><strong>{notification.title}</strong><small>{notification.message}</small><time>{fullDate(notification.createdAt)}</time></span>
            {!notification.readAt && <span className="notification-unread-dot" />}
          </button>) : <div className="notification-empty"><Bell size={19} /><span>No notifications yet.</span></div>}</div>
        </section>}
      </div>
      <div className="header-menu-anchor">
        <button className="profile-trigger" aria-label="Open profile menu" aria-expanded={profileMenuOpen} onClick={() => { setNotificationMenuOpen(false); setProfileMenuOpen(open => !open); }}>
          <span className="topbar-avatar"><UserRound size={17} /></span><ChevronDown size={14} />
        </button>
        {profileMenuOpen && <section className="header-popover profile-popover" aria-label="Profile menu">
          <div className="profile-popover-heading"><span className="profile-popover-avatar"><UserRound size={18} /></span><span><strong>{user.name}</strong><small>{user.email}</small></span></div>
          <button className="profile-menu-item" onClick={toggleDarkMode}>{darkMode ? <Sun size={16} /> : <Moon size={16} />}<span>{darkMode ? 'Light mode' : 'Dark mode'}</span><span className={`theme-switch ${darkMode ? 'theme-switch-on' : ''}`} /></button>
          {!isAdmin && <button className="profile-menu-item danger-menu-item" onClick={() => { setProfileMenuOpen(false); setDeletePassword(''); setDeleteAccountError(''); setDeleteAccountOpen(true); }}><Trash2 size={16} /><span>Delete account permanently</span></button>}
        </section>}
      </div>
    </div></header>
      <div className={`page-content ${active === 'Overview' ? 'overview-content' : ''}`}>{pageError && <div className="inline-notice notice-wide" role="alert">{pageError}<button className="icon-button" aria-label="Dismiss error" onClick={() => setPageError('')}><X size={15} /></button></div>}{renderContent()}<footer className="app-footer"><span>© {new Date().getFullYear()} Examly <i /> Persistent exam records</span><span><ShieldCheck size={13} /> Secure assessment environment</span></footer></div>
    </main>
    {mobileMenu && <button className="mobile-scrim" aria-label="Close menu" onClick={() => setMobileMenu(false)} />}
    {questionModal && <QuestionModal question={questionModal.id ? questionModal : null} assessmentId={questionModal.assessmentId} assessments={exams} onClose={() => setQuestionModal(null)} onSave={saveQuestion} />}
    {examModal && <ExamModal key="new-assessment" onClose={() => setExamModal(null)} onSave={saveExam} />}
    {pdfImportOpen && <PdfImportModal onClose={() => setPdfImportOpen(false)} onImport={importPdfAssessment} />}
    {examChooserOpen && <ExamSelectionModal exams={startableExams} onClose={() => setExamChooserOpen(false)} onStart={startChosenExam} />}
    {deleteAccountOpen && <div className="modal-backdrop" onMouseDown={event => { if (!deletingAccount && event.target === event.currentTarget) setDeleteAccountOpen(false); }}>
      <section className="modal delete-account-modal" role="dialog" aria-modal="true" aria-labelledby="delete-account-title">
        <div className="modal-header"><div><span className="overline">PERMANENT ACTION</span><h2 id="delete-account-title">Delete your account?</h2><p>This cannot be undone.</p></div><button className="icon-button" disabled={deletingAccount} onClick={() => setDeleteAccountOpen(false)} aria-label="Close"><X size={19} /></button></div>
        <p className="delete-account-warning">Your profile, exam submissions, unfinished sessions, notifications, and camera recordings will be permanently deleted.</p>
        <form onSubmit={permanentlyDeleteAccount}>
          <label className="form-field"><span>Confirm with your password</span><input type="password" autoComplete="current-password" required value={deletePassword} onChange={event => setDeletePassword(event.target.value)} /></label>
          {deleteAccountError && <div className="inline-notice" role="alert">{deleteAccountError}</div>}
          <div className="modal-actions"><button type="button" className="button button-quiet" disabled={deletingAccount} onClick={() => setDeleteAccountOpen(false)}>Cancel</button><button type="submit" className="button button-danger" disabled={deletingAccount || !deletePassword}>{deletingAccount ? 'Deleting…' : 'Delete permanently'}<Trash2 size={15} /></button></div>
        </form>
      </section>
    </div>}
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
