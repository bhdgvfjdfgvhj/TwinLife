# TwinLife

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)
[![Python 3.10+](https://img.shields.io/badge/Python-3.10%2B-3776AB.svg)](https://www.python.org/)
[![Frontend](https://img.shields.io/badge/Frontend-HTML%20%2F%20CSS%20%2F%20JavaScript-orange.svg)](frontend/)

**A private, personal space to organize your health story.**

TwinLife is an open-source web application for keeping selected wellness
details, daily activity, report summaries, and an emergency reference together.
It combines a responsive browser interface with a FastAPI backend, Firebase
Authentication, and per-user Firestore storage. When Firebase is not configured,
the public landing page remains available and account actions report the
missing configuration; there is no local or unauthenticated data mode.

> **Important:** TwinLife is an early-stage personal organization project, not
> medical advice, a medical device, or an emergency service. Do not rely on it
> for diagnosis, treatment, or urgent care. Only enter real health information
> in an environment you have evaluated and secured for that purpose.

## What TwinLife does

- Presents a public landing page before sign-in; personal data is not displayed
  to unauthenticated visitors.
- Supports Firebase Email/Password sign-up, sign-in, and sign-out.
- Verifies Firebase ID tokens on protected API routes and scopes Firestore
  access to the UID from the verified token.
- Lets an account holder update a personal profile, log daily steps and sleep,
  add report summaries, and review a timeline and emergency summary.
- Serves a static HTML/CSS/JavaScript frontend and FastAPI API from the same
  origin; no frontend build tool or Node package manifest is required.

The report feature stores text summaries only. It does not upload documents,
connect wearables, provide medical recommendations, or contact emergency
services.

## Architecture

```text
Browser
  ├── Public landing page, auth forms, and personalized dashboard
  ├── Firebase Web SDK email/password authentication
  └── Authorization: Bearer <Firebase ID token>
          │
          ▼
FastAPI (main.py)
  ├── Verifies the Firebase ID token with Firebase Admin
  ├── Derives the UID from verified claims (never from request data)
  ├── Reads/writes users/{uid}, users/{uid}/metrics, and users/{uid}/reports
          │
          ▼
Firebase Authentication + Cloud Firestore
```

The Firebase Admin service account is server-only. Browser-safe Firebase Web
configuration is returned by `GET /api/config`; it never includes the Admin
credentials. The app uses the server API for personal Firestore data.

### Repository structure

| Path | Purpose |
| --- | --- |
| `main.py` | FastAPI app, Firebase ID-token verification, and user-scoped API routes |
| `firebase_setup.py` | Optional Firebase Admin initialization and safe Web SDK configuration |
| `frontend/index.html` | Public landing page, sign-in/sign-up dialog, and dashboard markup |
| `frontend/styles.css` | Responsive public site, dashboard, and dialog styles |
| `frontend/app.js` | Firebase Auth, session handling, API requests, forms, and dashboard rendering |
| `.env.example` | Local server and Firebase environment variable template |
| `requirements.txt` | Python backend dependencies |
| `.github/` | Issue and pull request templates |

## Local setup

### Requirements

- Python 3.10 or newer
- Git
- A modern browser
- For account sign-in and Firestore: a Firebase project (instructions below)

Node.js is not needed. Firebase configuration is required for account
registration, sign-in, and personal data routes. Without it, the public
landing page and API docs load, while account features report incomplete setup;
personal data is unavailable without a verified Firebase user.

### Install and run

```bash
git clone https://github.com/AnnsuChoudhary/TwinLife.git
cd TwinLife
python -m venv .venv
```

Activate the virtual environment:

```bash
# macOS / Linux
source .venv/bin/activate

# Windows PowerShell
.venv\Scripts\Activate.ps1
```

Install dependencies and create your local environment file:

```bash
python -m pip install -r requirements.txt
cp .env.example .env
```

On Windows, copy `.env.example` to `.env` using File Explorer or PowerShell.
Use `.env` for local non-secret settings. Inject
`FIREBASE_CREDENTIALS_JSON` from a secure environment or secret manager rather
than saving the Admin key in a file. TwinLife parses this value in memory and
does not write or log the credential. Then run the app from the repository root:

```bash
python main.py
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000). FastAPI's interactive API
documentation is available at [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs);
the health check is at [http://127.0.0.1:8000/health](http://127.0.0.1:8000/health).

## Configure Firebase accounts and Firestore

Configure Firebase before using account features and persistent, per-user
storage:

1. **Create a Firebase project** in the [Firebase Console](https://console.firebase.google.com/).
2. **Enable Email/Password authentication.** Open **Build → Authentication →
   Sign-in method**, enable **Email/Password**, and save. Add `localhost` and
   `127.0.0.1` to the authorized domains if they are not already listed.
3. **Create a Firestore database** in the same project using **Build →
   Firestore Database → Create database**. The app accesses Firestore only
   through the authenticated FastAPI server.
4. **Register a Web app** from **Project settings → General → Your apps**.
   Copy its `apiKey`, `authDomain`, `projectId`, and `appId` into the matching
   `FIREBASE_WEB_*` entries in `.env`. These Web SDK values are client
   configuration, not a substitute for server credentials.
5. **Create a server credential.** In **Project settings → Service accounts**,
   generate a private key. Copy the full service-account JSON directly into
   the server-side `FIREBASE_CREDENTIALS_JSON` environment variable. Keep it
   in your secret manager or hosting provider's environment settings; do not
   save it in the repository or expose it to the frontend.
6. Confirm `FIREBASE_WEB_PROJECT_ID` matches the project ID associated with
   the service-account key, then restart TwinLife.

Set the following environment variables from your Firebase project:

```dotenv
FIREBASE_CREDENTIALS_JSON=<complete service-account JSON string>
FIREBASE_WEB_API_KEY=your-web-api-key
FIREBASE_WEB_AUTH_DOMAIN=your-project.firebaseapp.com
FIREBASE_WEB_PROJECT_ID=your-project
FIREBASE_WEB_APP_ID=1:123456789:web:abcdef
```

For local development, create `.env` from `.env.example` and set
`FIREBASE_CREDENTIALS_JSON` to the complete, compact JSON value. Preserve
escaped `\n` sequences inside the private key. Older deployments may continue
using `FIREBASE_CREDENTIALS` with the previous inline JSON or service-account
file path, but new setups should use `FIREBASE_CREDENTIALS_JSON`.

The account flow uses the Firebase Web SDK from Google's Firebase CDN, so the
browser needs network access to Firebase for sign-in. The server verifies ID
tokens with the Admin SDK. Protected routes use the UID in verified claims and
store the profile at `users/{uid}`, metrics at
`users/{uid}/metrics/{yyyy-mm-dd}`, and report summaries at
`users/{uid}/reports/{report_id}`. A UID supplied by a browser is never used to
select a Firestore record.

When Firebase is incomplete, `GET /api/config` explains which environment
variables are missing and disables account actions. Protected endpoints remain
unavailable until Firebase configuration is complete.

### Deploying with environment variables

Set these variables in the environment settings for the service that runs
TwinLife's FastAPI backend. Do not upload a service-account JSON file or commit
it to the repository.

| Variable | Value | Secret? |
| --- | --- | --- |
| `FIREBASE_CREDENTIALS_JSON` | Complete Firebase Admin service-account JSON, pasted as a string | **Yes** |
| `FIREBASE_WEB_API_KEY` | Firebase Web app `apiKey` | No |
| `FIREBASE_WEB_AUTH_DOMAIN` | Firebase Web app `authDomain` | No |
| `FIREBASE_WEB_PROJECT_ID` | Firebase project ID matching the Admin credential | No |
| `FIREBASE_WEB_APP_ID` | Firebase Web app `appId` | No |

For **Render**, open the backend Web Service's **Environment** settings, add
each variable above, paste the complete service-account JSON into the value
for `FIREBASE_CREDENTIALS_JSON`, save, and redeploy. For **Vercel**, add the
same names and values under the project's **Settings → Environment Variables**
for each required deployment environment, then redeploy the backend. Paste
the JSON directly in the provider's secret value field; preserve its escaped
`\n` sequences. Mark only `FIREBASE_CREDENTIALS_JSON` as a secret where the
provider supports secret classification. These values belong to the backend
runtime—not a public static frontend build. If frontend and backend are hosted
separately, configure the Admin credential only on the backend.

## API overview

| Method | Route | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/config` | Public | Browser-safe Firebase config and setup status |
| `GET` | `/api/dashboard` | Firebase ID token | Current user's profile and history |
| `POST` | `/api/metrics` | Firebase ID token | Create/update a daily metrics record |
| `PUT` | `/api/profile` | Firebase ID token | Update the current user's profile |
| `POST` | `/api/reports` | Firebase ID token | Add a report summary |

Protected routes require `Authorization: Bearer <Firebase ID token>`. Request
bodies are validated by Pydantic; invalid values return HTTP `422`, missing
credentials return `401`, and Firebase routes return `503` when Firebase is
not configured.

## Screenshots and UI preview

The public landing page and signed-in dashboard can be previewed by following
the local setup instructions. Add captures here when available:

```text
docs/screenshots/landing-page.png
docs/screenshots/dashboard-mobile.png
```

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) and
the [Code of Conduct](CODE_OF_CONDUCT.md). Good first contributions include:

- Add focused backend tests for authentication and user-data isolation.
- Improve keyboard, screen-reader, and mobile accessibility.
- Add integration tests for Firebase Emulator Suite.
- Improve validation, error feedback, and contributor documentation.
- Propose privacy-preserving improvements to the health data model.

Please open an issue before making major changes, especially changes involving
real health data, authentication, or external integrations.

## Privacy and safety

Firebase Admin SDK operations bypass Firestore Security Rules, so the backend
must remain responsible for verifying every token and using only the verified
UID. Keep service-account keys private, use least-privilege project access,
review deployment logs and hosting configuration, and never expose the Admin
key. If you add direct browser access to Firestore in the future, add and test
appropriate Security Rules first.

This prototype has not been evaluated for regulatory compliance, clinical use,
or production handling of sensitive health information. Evaluate security,
privacy, and operational requirements before storing real health data.

## License

TwinLife is made available under the [MIT License](LICENSE).
