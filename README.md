# Examly

Examly is a React + Express application backed by SQLite. There are no preloaded students, questions, assessments, attempts, or score statistics. Counts and performance are calculated from the accounts and submissions stored in the database.

## Run locally

Requirements: Node.js 20 or newer.

1. Open this folder in VS Code.
2. Run `npm install`.
3. Run `npm run dev`.
4. Open the Vite URL printed in the terminal.
5. On first launch, create the administrator account. Students can then register from the sign-in screen.

The development command starts both the React app and API. SQLite data is stored in `server/data/examly.sqlite` and survives restarts.

For a local production build, run `npm run build` and then `npm run start`. When deploying behind HTTPS, configure the host/port for your reverse proxy and set `NODE_ENV=production` so session cookies are marked secure.

## Use the platform

1. Sign in as the administrator and open **Question bank**. Create an assessment, then use **Add question** in its group. Assessments support up to 10 questions; the **Publish** option appears at 5 questions.
2. Publish the assessment to make it available to students. Questions can be added, edited, or removed from a published assessment unless a student is currently taking it. Removing questions below 5 returns it to draft. Content changes create a new assessment version, so students who submitted an older version can take the updated one again; previous results remain in reports.
3. Delete assessments from the **Assessments** page. Assessments with active student sessions cannot be deleted. Deleting one with submitted results removes it from students and the assessment list while preserving its historical reports.
4. Register a student account, sign in, and use **Exams** in the student dashboard to start a published assessment.
5. Each question has a server-checked 30-second limit. Questions are randomized; going back to a previous question preserves its remaining time and does not reset its limit. After submission, the administrator reviews the auto-calculated answers in **Reports** and marks the result as checked.
6. Students see a pending-review status until the administrator releases the result. The full answer analysis then appears in **My results**; student statistics count checked attempts only. Sign-in does not save account emails or passwords in browser storage.

To start with a completely empty database again, stop the server and remove `server/data/examly.sqlite` and its SQLite `-wal` / `-shm` files, if present. This permanently deletes all accounts, questions, assessments, and results.

## Security and deployment

Passwords must be at least 8 characters with uppercase and lowercase letters, a number, and a symbol, and are hashed with scrypt. Authenticated sessions use HTTP-only, same-site cookies; roles are enforced by the API; and scoring is calculated on the server. Use HTTPS and set `NODE_ENV=production` when hosting.

This local setup does not send email or SMS OTPs and does not perform Aadhaar verification. Do not treat a phone number as verified. Real delivery and identity verification require configured, approved providers and the required privacy/compliance work before public deployment.
