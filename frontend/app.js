/** TwinLife landing page, Firebase authentication, and user-scoped dashboard. */

/**
 * @typedef {{full_name: string, blood_group: string, allergies: string, medication: string}} DashboardProfile
 * @typedef {{date: string, steps: number, sleep_hours: number}} DailyMetrics
 * @typedef {{id: string, title: string, date: string, notes: string}} HealthReport
 * @typedef {{
 *   identity: {email: string, display_name: string},
 *   profile: DashboardProfile,
 *   profile_completeness: number,
 *   metrics: DailyMetrics[],
 *   reports: HealthReport[]
 * }} DashboardData
 */

const $ = (selector) => document.querySelector(selector);
const landingView = $("#landing-view");
const dashboardView = $("#dashboard-view");
const authDialog = $("#auth-dialog");
const authForm = $("#auth-form");
const authSubmit = $("#auth-submit");
const authError = $("#auth-error");
const authName = $("#auth-name");
const authEmail = $("#auth-email");
const authPassword = $("#auth-password");
const authConfirm = $("#auth-confirm");
const dashboardError = $("#dashboard-error");
const dashboardNotice = $("#dashboard-notice");
const dashboardLoading = $("#dashboard-loading");

let firebaseAuth = null;
let firebaseAuthSdk = null;
let firebaseUser = null;
let firebaseEnabled = false;
let authMode = "signin";
let dashboardData = null;

/** Return a date string in local time for date input elements. */
function localDateString(date = new Date()) {
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return localDate.toISOString().slice(0, 10);
}

/** Format an ISO date without shifting it to a different timezone. */
function formatDate(value) {
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

/** Display a persistent, accessible connection/setup message. */
function showConnectionMessage(message) {
  const element = $("#connection-message");
  element.textContent = message;
  element.hidden = false;
}

/** Clear messages which are only relevant to the prior account/session. */
function clearConnectionMessage() {
  const element = $("#connection-message");
  element.textContent = "";
  element.hidden = true;
}

function showLanding() {
  landingView.hidden = false;
  dashboardView.hidden = true;
}

function setAuthError(message) {
  authError.textContent = message;
  authError.dataset.state = "error";
  authError.hidden = !message;
}

function setDashboardError(message) {
  dashboardError.textContent = message;
  dashboardError.hidden = !message;
}

/** @param {"signin" | "signup"} mode */
function setAuthMode(mode) {
  authMode = mode;
  const isSignup = mode === "signup";
  $("#auth-title").textContent = isSignup ? "Create your account" : "Welcome back";
  $("#auth-description").textContent = isSignup
    ? "Create an account to keep your personal dashboard private."
    : "Sign in to see your personal dashboard.";
  $("#auth-name-wrap").hidden = !isSignup;
  $("#auth-confirm-wrap").hidden = !isSignup;
  authName.required = isSignup;
  authConfirm.required = isSignup;
  authPassword.autocomplete = isSignup ? "new-password" : "current-password";
  authSubmit.textContent = isSignup ? "Create account" : "Sign in";
  $("#auth-switch-copy").innerHTML = isSignup
    ? 'Already have an account? <button type="button" data-auth-switch="signin">Sign in</button>'
    : 'New to TwinLife? <button type="button" data-auth-switch="signup">Create an account</button>';
  setAuthError("");
}

function openAuthDialog(mode) {
  setAuthMode(mode);
  if (!firebaseEnabled) {
    setAuthError(
      "Firebase Authentication is not configured. Complete the Firebase setup described in the README, then reload this page.",
    );
    authSubmit.disabled = true;
  } else {
    authSubmit.disabled = false;
  }
  if (!authDialog.open) {
    authDialog.showModal();
  }
}

/** Convert API and request failures to a useful message without hiding them. */
/**
 * @param {Response} response
 * @returns {Promise<unknown>}
 */
async function readApiResponse(response) {
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`The server returned an unreadable response (HTTP ${response.status}).`);
  }

  if (!response.ok) {
    const detail = Array.isArray(payload.detail)
      ? payload.detail.map((issue) => issue.msg).join(" ")
      : payload.detail;
    throw new Error(
      typeof detail === "string" ? detail : `The request failed (HTTP ${response.status}).`,
    );
  }
  return payload;
}

/** Attach the current Firebase user's ID token to protected API requests. */
async function requestHeaders() {
  const headers = { Accept: "application/json" };
  if (!firebaseUser) {
    throw new Error("Your session is no longer active. Please sign in again.");
  }
  headers.Authorization = `Bearer ${await firebaseUser.getIdToken()}`;
  return headers;
}

/** Make one API request, validate its HTTP status, and return decoded JSON. */
/**
 * @param {string} path
 * @param {"GET" | "POST" | "PUT"} [method]
 * @param {object} [body]
 * @returns {Promise<unknown>}
 */
async function apiRequest(path, method = "GET", body) {
  const headers = await requestHeaders();
  if (body) {
    headers["Content-Type"] = "application/json";
  }
  const response = await fetch(path, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return readApiResponse(response);
}

function dashboardPath(resource) {
  return `/api/${resource}`;
}

/** Clear all account-specific DOM values before returning to the landing page. */
function clearDashboard() {
  dashboardData = null;
  for (const selector of [
    "[data-identity-name]",
    "[data-identity-email]",
    "[data-welcome-name]",
    "[data-profile-summary]",
  ]) {
    $(selector).textContent = "";
  }
  document.querySelectorAll("[data-profile]").forEach((element) => {
    element.textContent = "Not provided";
  });
  document.querySelectorAll("[data-profile-initials]").forEach((element) => {
    element.textContent = "";
  });
  document.querySelectorAll("[data-dashboard]").forEach((element) => {
    element.textContent = element.dataset.dashboard === "report-count" ? "0" : "";
  });
  $("#metrics-history").replaceChildren();
  $("#reports-list").replaceChildren();
  $("#timeline-list").replaceChildren();
  $("#timeline-empty").hidden = false;
  $("#completion-bar").style.width = "0%";
  setDashboardError("");
  dashboardNotice.hidden = true;
  dashboardNotice.textContent = "";
  dashboardLoading.hidden = true;
  for (const form of document.querySelectorAll(".entry-dialog form")) {
    form.reset();
  }
  showLanding();
  window.scrollTo(0, 0);
}

/** Add safe text-only report rows and timeline entries. */
/** @param {DashboardData} data */
function renderHistory(data) {
  const reportList = $("#reports-list");
  const timeline = $("#timeline-list");
  reportList.replaceChildren();
  timeline.replaceChildren();

  data.reports.forEach((report, index) => {
    const row = document.createElement("div");
    row.className = "report-row";

    const icon = document.createElement("span");
    icon.className = `file-icon ${index % 2 ? "file-icon-blue" : ""}`;
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "NOTE";

    const details = document.createElement("span");
    details.className = "report-name";
    const title = document.createElement("strong");
    title.textContent = report.title;
    const notes = document.createElement("small");
    notes.textContent = `${formatDate(report.date)} · ${report.notes || "No notes added"}`;
    details.append(title, notes);

    const tag = document.createElement("span");
    tag.className = "file-size";
    tag.textContent = "SUMMARY";
    row.append(icon, details, tag);
    reportList.append(row);
  });

  if (data.reports.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = "No summaries yet. Add one when you are ready.";
    reportList.append(empty);
  }

  const timelineItems = [
    ...data.metrics.map((metric) => ({
      date: metric.date,
      title: `${new Intl.NumberFormat().format(metric.steps)} steps · ${metric.sleep_hours}h sleep`,
      type: "Activity",
    })),
    ...data.reports.map((report) => ({
      date: report.date,
      title: report.title,
      type: "Report",
    })),
  ]
    .sort((left, right) => right.date.localeCompare(left.date))
    .slice(0, 6);

  timelineItems.forEach((entry, index) => {
    const item = document.createElement("li");
    const marker = document.createElement("span");
    marker.className = `timeline-marker ${["", "marker-blue", "marker-coral"][index % 3]}`;
    marker.setAttribute("aria-hidden", "true");
    const copy = document.createElement("span");
    copy.className = "timeline-copy";
    const title = document.createElement("strong");
    title.textContent = entry.title;
    const date = document.createElement("small");
    date.textContent = formatDate(entry.date);
    copy.append(title, date);
    const type = document.createElement("span");
    type.className = "timeline-type";
    type.textContent = entry.type;
    item.append(marker, copy, type);
    timeline.append(item);
  });
  $("#timeline-empty").hidden = timelineItems.length > 0;
}

/** Render the authenticated user's payload using text nodes only. */
/** @param {DashboardData} data */
function renderDashboard(data) {
  if (
    typeof data !== "object" ||
    data === null ||
    typeof data.identity?.display_name !== "string" ||
    typeof data.identity?.email !== "string" ||
    typeof data.profile?.full_name !== "string" ||
    !Array.isArray(data.metrics) ||
    !Array.isArray(data.reports)
  ) {
    throw new Error("The server returned dashboard data in an unexpected format.");
  }

  dashboardData = data;
  const profileName = data.profile.full_name || data.identity.display_name || "TwinLife user";
  $("[data-identity-name]").textContent = data.identity.display_name || profileName;
  $("[data-identity-email]").textContent = data.identity.email;
  $("[data-welcome-name]").textContent = profileName.split(/\s+/)[0];
  $("[data-profile='full_name']").textContent = data.profile.full_name || "Not provided";

  for (const field of ["blood_group", "allergies", "medication"]) {
    $(`[data-profile='${field}']`).textContent = data.profile[field] || "Not provided";
  }

  const initials = profileName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("");
  document.querySelectorAll("[data-profile-initials]").forEach((element) => {
    element.textContent = initials || "TL";
  });
  $("[data-profile-summary]").textContent =
    data.profile_completeness === 100 ? "Profile complete" : "Profile in progress";
  $("[data-dashboard='profile-completeness']").textContent = String(
    data.profile_completeness,
  );
  $("#completion-bar").style.width = `${data.profile_completeness}%`;

  const latestMetric = data.metrics[0];
  $("[data-dashboard='steps']").textContent = latestMetric
    ? new Intl.NumberFormat().format(latestMetric.steps)
    : "0";
  $("[data-dashboard='sleep-hours']").textContent = latestMetric
    ? String(latestMetric.sleep_hours)
    : "—";
  $("[data-dashboard='metrics-date']").textContent = latestMetric
    ? formatDate(latestMetric.date)
    : "No entries yet";
  $("[data-dashboard='report-count']").textContent = String(data.reports.length);
  const history = $("#metrics-history");
  history.replaceChildren();
  data.metrics.slice(1, 5).forEach((metric) => {
    const row = document.createElement("div");
    row.className = "history-row";
    const date = document.createElement("span");
    date.textContent = formatDate(metric.date);
    const steps = document.createElement("strong");
    steps.textContent = `${new Intl.NumberFormat().format(metric.steps)} steps`;
    const sleep = document.createElement("span");
    sleep.textContent = `${metric.sleep_hours}h`;
    row.append(date, steps, sleep);
    history.append(row);
  });
  renderHistory(data);

  const nameInput = $("#profile-name");
  const bloodInput = $("#profile-blood-group");
  const allergiesInput = $("#profile-allergies");
  const medicationInput = $("#profile-medication");
  nameInput.value = data.profile.full_name;
  bloodInput.value = data.profile.blood_group;
  allergiesInput.value = data.profile.allergies;
  medicationInput.value = data.profile.medication;

  if (latestMetric) {
    $("#metric-date").value = latestMetric.date;
    $("#metric-steps").value = String(latestMetric.steps);
    $("#metric-sleep").value = String(latestMetric.sleep_hours);
  } else {
    $("#metric-date").value = localDateString();
    $("#metric-steps").value = "";
    $("#metric-sleep").value = "";
  }
  $("#report-date").value = localDateString();
}

async function loadDashboard() {
  dashboardLoading.hidden = false;
  setDashboardError("");
  try {
    const data = await apiRequest(dashboardPath("dashboard"));
    renderDashboard(data);
    dashboardLoading.hidden = true;
    dashboardView.hidden = false;
    landingView.hidden = true;
  } catch (error) {
    dashboardLoading.hidden = true;
    setDashboardError(
      error instanceof Error ? error.message : "Could not load your dashboard.",
    );
  }
}

async function submitEntryForm(form, resource, method, buildPayload, successMessage) {
  const submitButton = form.querySelector("button[type='submit']");
  const feedback = form.querySelector(".form-feedback");
  const originalLabel = submitButton.textContent;
  feedback.hidden = true;
  submitButton.disabled = true;
  submitButton.textContent = "Saving…";

  try {
    const data = await apiRequest(
      dashboardPath(resource),
      method,
      buildPayload(new FormData(form)),
    );
    renderDashboard(data);
    feedback.dataset.state = "success";
    feedback.textContent = successMessage;
    feedback.hidden = false;
    if (form.id === "report-form") {
      form.reset();
      $("#report-date").value = localDateString();
    }
    form.closest("dialog").close();
    dashboardNotice.textContent = successMessage;
    dashboardNotice.hidden = false;
    window.setTimeout(() => {
      dashboardNotice.hidden = true;
    }, 3500);
  } catch (error) {
    feedback.dataset.state = "error";
    feedback.textContent = error instanceof Error ? error.message : "Could not save your changes.";
    feedback.hidden = false;
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = originalLabel;
  }
}

function bindEntryForms() {
  $("#metrics-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    submitEntryForm(
      form,
      "metrics",
      "POST",
      (values) => ({
        date: values.get("date"),
        steps: Number(values.get("steps")),
        sleep_hours: Number(values.get("sleep_hours")),
      }),
      "Daily metrics saved to your dashboard.",
    );
  });

  $("#profile-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    submitEntryForm(
      form,
      "profile",
      "PUT",
      (values) => ({
        full_name: values.get("full_name"),
        blood_group: values.get("blood_group"),
        allergies: values.get("allergies"),
        medication: values.get("medication"),
      }),
      "Your profile has been updated.",
    );
  });

  $("#report-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    submitEntryForm(
      form,
      "reports",
      "POST",
      (values) => ({
        title: values.get("title"),
        date: values.get("date"),
        notes: values.get("notes"),
      }),
      "Report summary added to your dashboard.",
    );
  });
}

async function handleAuthSubmit(event) {
  event.preventDefault();
  setAuthError("");
  if (!firebaseEnabled || !firebaseAuthSdk || !firebaseAuth) {
    setAuthError("Firebase Authentication is not available. Please check the server setup.");
    return;
  }

  if (!authForm.reportValidity()) {
    return;
  }
  if (authMode === "signup" && authPassword.value !== authConfirm.value) {
    setAuthError("The passwords do not match.");
    authConfirm.focus();
    return;
  }

  authSubmit.disabled = true;
  authSubmit.textContent = authMode === "signup" ? "Creating account…" : "Signing in…";
  try {
    if (authMode === "signup") {
      const credential = await firebaseAuthSdk.createUserWithEmailAndPassword(
        firebaseAuth,
        authEmail.value.trim(),
        authPassword.value,
      );
      await firebaseAuthSdk.updateProfile(credential.user, {
        displayName: authName.value.trim(),
      });
      await credential.user.getIdToken(true);
    } else {
      await firebaseAuthSdk.signInWithEmailAndPassword(
        firebaseAuth,
        authEmail.value.trim(),
        authPassword.value,
      );
    }
    authForm.reset();
    authDialog.close();
  } catch (error) {
    const messages = {
      "auth/email-already-in-use": "An account already exists for this email.",
      "auth/invalid-email": "Enter a valid email address.",
      "auth/invalid-credential": "The email or password is incorrect.",
      "auth/user-not-found": "No account was found for this email.",
      "auth/wrong-password": "The email or password is incorrect.",
      "auth/weak-password": "Choose a stronger password with at least 6 characters.",
      "auth/too-many-requests": "Too many attempts. Wait a little and try again.",
      "auth/network-request-failed": "Could not reach Firebase Authentication. Check your connection.",
      "auth/operation-not-allowed": "Email/password sign-in is not enabled for this Firebase project.",
    };
    const code = error && typeof error === "object" ? error.code : "";
    setAuthError(messages[code] || "Authentication failed. Check your details and try again.");
  } finally {
    authSubmit.disabled = false;
    authSubmit.textContent = authMode === "signup" ? "Create account" : "Sign in";
  }
}

async function handleSignOut() {
  if (firebaseAuth && firebaseAuthSdk) {
    try {
      await firebaseAuthSdk.signOut(firebaseAuth);
    } catch (error) {
      showConnectionMessage(
        error instanceof Error
          ? `Sign out failed: ${error.message}`
          : "Sign out failed. Please try again.",
      );
      return;
    }
  }
  firebaseUser = null;
  clearDashboard();
}

async function initializeFirebase(configuration) {
  const appSdk = await import(
    "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js"
  );
  firebaseAuthSdk = await import(
    "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js"
  );
  const firebaseApp = appSdk.getApps().length
    ? appSdk.getApp()
    : appSdk.initializeApp(configuration);
  firebaseAuth = firebaseAuthSdk.getAuth(firebaseApp);
  firebaseEnabled = true;

  firebaseAuthSdk.onAuthStateChanged(firebaseAuth, async (user) => {
    clearConnectionMessage();
    if (!user) {
      firebaseUser = null;
      clearDashboard();
      return;
    }
    clearDashboard();
    firebaseUser = user;
    dashboardView.hidden = false;
    landingView.hidden = true;
    await loadDashboard();
  });
}

async function initializeApplication() {
  bindEntryForms();
  authForm.addEventListener("submit", handleAuthSubmit);

  try {
    const response = await fetch("/api/config", {
      headers: { Accept: "application/json" },
    });
    const configuration = await readApiResponse(response);
    if (configuration.auth_enabled === true && configuration.firebase_config) {
      await initializeFirebase(configuration.firebase_config);
    } else {
      $("#configuration-message").textContent =
        configuration.message || "Firebase Authentication is not configured on this server.";
      $("#configuration-message").hidden = false;
    }
  } catch (error) {
    showConnectionMessage(
      error instanceof Error
        ? `TwinLife could not connect to its server: ${error.message}`
        : "TwinLife could not connect to its server.",
    );
  }
}

document.querySelectorAll("[data-auth-open]").forEach((button) => {
  button.addEventListener("click", () => openAuthDialog(button.dataset.authOpen));
});

document.addEventListener("click", (event) => {
  const switchButton = event.target.closest("[data-auth-switch]");
  if (switchButton) {
    setAuthMode(switchButton.dataset.authSwitch);
  }

  const openButton = event.target.closest("[data-dialog-open]");
  if (openButton) {
    const dialog = $(`#${openButton.dataset.dialogOpen}`);
    const feedback = dialog.querySelector(".form-feedback");
    if (feedback) {
      feedback.hidden = true;
    }
    if (dialog.id === "report-dialog" && !$("#report-date").value) {
      $("#report-date").value = localDateString();
    }
    dialog.showModal();
  }

  const closeButton = event.target.closest("[data-dialog-close]");
  if (closeButton) {
    closeButton.closest("dialog").close();
  }
});

document.querySelectorAll("dialog.entry-dialog").forEach((dialog) => {
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      dialog.close();
    }
  });
});

$("#sign-out").addEventListener("click", handleSignOut);

$("#mobile-nav-toggle").addEventListener("click", () => {
  const nav = $("#public-nav");
  const isOpen = nav.classList.toggle("is-open");
  $("#mobile-nav-toggle").setAttribute("aria-expanded", String(isOpen));
  $("#mobile-nav-toggle").setAttribute(
    "aria-label",
    isOpen ? "Close navigation" : "Open navigation",
  );
});

$("#public-nav").addEventListener("click", (event) => {
  if (event.target.closest("a")) {
    $("#public-nav").classList.remove("is-open");
    $("#mobile-nav-toggle").setAttribute("aria-expanded", "false");
    $("#mobile-nav-toggle").setAttribute("aria-label", "Open navigation");
  }
});

document.querySelectorAll(".dashboard-nav-link").forEach((link) => {
  link.addEventListener("click", () => {
    document.querySelectorAll(".dashboard-nav-link").forEach((item) => {
      item.classList.remove("active");
    });
    link.classList.add("active");
  });
});

initializeApplication();
