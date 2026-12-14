# Examly

Examly is a React + Express application backed by SQLite. There are no preloaded students, questions, assessments, attempts, or score statistics. Counts and performance are calculated from the accounts and submissions stored in the database.

## Run locally

Requirements: Node.js 20 or newer.

1. Open this folder in VS Code.
2. Run `npm install`.
3. Run `npm run dev`.
4. Open the Vite URL printed in the terminal.
5. On first launch, enter the administrator name and mobile number, verify the mobile code, then enter the last four Aadhaar digits, email, and password. Verify the email code to create the account. Student registration follows the same order.

The development command starts both the React app and API; Node restarts the API when server files change. SQLite data is stored in `server/data/examly.sqlite` and survives restarts.

Copy `.env.example` to `.env` and configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` to send verification emails. In non-production mode, `DEV_SHOW_EMAIL_OTP=true` displays the email code and `DEV_SHOW_MOBILE_OTP=true` simulates mobile verification with an on-screen test code; neither flag exposes codes in production. SMS provider integration is not implemented yet, so production registration remains blocked until one is added. Never commit SMTP credentials.

For a local production build, run `npm run build` and then `npm run start`. When deploying behind HTTPS, configure the host/port for your reverse proxy and set `NODE_ENV=production` so session cookies are marked secure.

## Use the platform

1. Sign in as the administrator and open **Question bank**. Create an assessment, then use **Add question** in its group. Assessments support up to 10 questions; the **Publish** option appears at 5 questions.
   Use **Import PDF** to extract numbered questions with four A–D options into a separate draft assessment. Review the extracted text and answer key, choose at most 10 questions, and select any missing correct answers before importing. PDF text is extracted in the browser and the uploaded file is not stored. Text-based PDFs up to 10 MB and 50 pages are supported; scanned/image-only PDFs and OCR are not supported.
2. Publish the assessment to make it available to students. Questions can be added, edited, or removed from a published assessment unless a student is currently taking it. Removing questions below 5 returns it to draft. Content changes create a new assessment version for reporting, but do not reset a student's one-attempt limit.
3. Delete assessments from the **Assessments** page. Assessments with active student sessions cannot be deleted. Deleting one with submitted results removes it from students and the assessment list while preserving its historical reports.
4. Register a student account, sign in, and use **Exams** in the student dashboard to start a published assessment. Before the exam timer starts, the student must review the camera notice, agree, and allow camera access.
   Students can submit each assessment once. An unfinished exam can be continued from the student **Exams** page; after submission, the attempt remains in history and reports and cannot be retaken.
5. The exam has one server-checked total timer: one minute per question (for example, 5 questions get 5 minutes and 10 questions get 10 minutes). The timer continues while moving between questions, and the exam is submitted automatically when time runs out. After submission, the administrator reviews the auto-calculated answers in **Reports** and marks the result as checked.
6. Students see a pending-review status until the administrator releases the result. The full answer analysis then appears in **My results**; student statistics count checked attempts only. Students are notified about published assessments and checked results; administrators are notified about new student accounts and submitted exams awaiting review. Both dashboards poll for notifications while open.
7. The profile menu on both dashboards supports a saved dark-mode preference. Student account deletion requires the current password and removes the student's profile, exam submissions, unfinished sessions, notifications, and camera recordings.

## Camera monitoring and recording

The exam camera is required, and the app requests video only (no microphone/audio). Students see a live preview and must agree to the notice before the server starts the exam timer; a small floating self-view starts in the lower-right and can be dragged or repositioned with the arrow keys. Exiting an in-progress exam stops the camera and recording, sends the administrator one dismissible notification, and hides that exam from **Active exams** until the student resumes it. Reopening the same assessment resumes saved answers, but the timer continues while the student is away. If an administrator is marked available in **Monitoring**, the app attempts an authenticated, peer-to-peer live video connection. The status changes to **Live — admin receiving video** only after the administrator's browser receives the student's video. Recording is paused whenever any administrator is available; video-only recording chunks are saved only while no administrator is available. Until live video connects, the student cannot answer questions; the exam timer continues. A student remains listed under **Active exams** when live viewing disconnects without the student exiting. Answering is blocked if monitoring or recording fails; the exam timer continues, so students should reconnect promptly.

Administrators can review and delete completed unattended recordings from **Monitoring**. If an administrator does not delete a recording first, it is automatically deleted 7 days after exam completion (or 7 days after start if an exam is abandoned). Video files are stored on the server in `server/data/proctoring-recordings` and are limited to 100 MB per exam session. Recording chunks are rejected while an administrator is marked available, including during live-connection setup. Protect the server and its backups because these files contain sensitive student video. This implementation does not encrypt recordings at rest; do not use it for real student data until storage encryption and applicable privacy/compliance requirements are addressed.

Live peer-to-peer video can be blocked by network firewalls or NAT. Configure `RTC_ICE_SERVERS` in `.env` as a JSON array of STUN/TURN servers to improve connectivity across networks. For example, `RTC_ICE_SERVERS=[{"urls":"stun:your-stun-host:3478"}]`. Use infrastructure you control and short-lived TURN credentials; configured ICE server details are returned to signed-in exam participants. Without suitable ICE/TURN configuration, students will still be recorded when live video cannot connect.

To start with a completely empty database again, stop the server and remove `server/data/examly.sqlite` and its SQLite `-wal` / `-shm` files, if present. This permanently deletes all accounts, questions, assessments, and results.

## Security and deployment

Passwords must be at least 8 characters with uppercase and lowercase letters, a number, and a symbol, and are hashed with scrypt. Authenticated sessions use HTTP-only, same-site cookies; roles are enforced by the API; and scoring is calculated on the server. Use HTTPS and set `NODE_ENV=production` when hosting. Camera access requires HTTPS outside localhost.

Admin setup and student registration email verification use the configured SMTP provider. Email and development mobile OTPs expire after 10 minutes and are rate-limited; codes are not shown in production. Only the last four Aadhaar digits are stored, and this application does not verify Aadhaar identity. Mobile OTP is currently a development simulation, not real SMS delivery. Complete the required privacy and compliance work before collecting identity information in a public deployment.
