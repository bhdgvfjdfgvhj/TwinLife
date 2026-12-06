"""TwinLife API with verified Firebase users and per-user Firestore persistence."""

from __future__ import annotations

import logging
import os
from datetime import date as Date
from pathlib import Path
from typing import Awaitable, Callable, TypedDict
from uuid import uuid4

import firebase_admin.auth as firebase_auth
import uvicorn
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request, Response, status
from fastapi.responses import RedirectResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.staticfiles import StaticFiles
from firebase_admin import firestore
from google.cloud.firestore import Client
from pydantic import BaseModel, ConfigDict, Field

import firebase_setup

load_dotenv()

logger = logging.getLogger(__name__)
FRONTEND_DIR = Path(__file__).resolve().parent / "frontend"
bearer_scheme = HTTPBearer(auto_error=False)


class Identity(TypedDict):
    """Public identity details returned to the signed-in user's browser."""

    email: str
    display_name: str


class FirebasePrincipal(Identity):
    """Identity claims verified by Firebase Admin, including the trusted UID."""

    uid: str


class DashboardProfile(TypedDict):
    """Profile fields stored on a user's Firestore document."""

    full_name: str
    blood_group: str
    allergies: str
    medication: str


class DailyMetrics(TypedDict):
    """One user-entered activity and sleep record."""

    date: str
    steps: int
    sleep_hours: float


class HealthReport(TypedDict):
    """A user-created report summary; file contents are not uploaded."""

    id: str
    title: str
    date: str
    notes: str


class DashboardPayload(TypedDict):
    """Dashboard data scoped to one authenticated user."""

    identity: Identity
    profile: DashboardProfile
    profile_completeness: int
    metrics: list[DailyMetrics]
    reports: list[HealthReport]


class MetricsInput(BaseModel):
    """Validated request body for adding or replacing a daily metric record."""

    model_config = ConfigDict(extra="forbid")

    date: Date = Field(default_factory=Date.today)
    steps: int = Field(ge=0, le=200_000)
    sleep_hours: float = Field(ge=0, le=24)


class ProfileUpdate(BaseModel):
    """Validated profile fields submitted from the dashboard."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    full_name: str = Field(min_length=1, max_length=80)
    blood_group: str = Field(max_length=30)
    allergies: str = Field(max_length=250)
    medication: str = Field(max_length=250)


class HealthReportInput(BaseModel):
    """Validated report summary; this endpoint does not accept file uploads."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    title: str = Field(min_length=1, max_length=120)
    date: Date = Field(default_factory=Date.today)
    notes: str = Field(default="", max_length=1_000)


app = FastAPI(
    title="TwinLife API",
    description="Firebase-authenticated API with per-user Firestore persistence.",
    version="1.0.0",
)


@app.middleware("http")
async def disable_api_caching(
    request: Request,
    call_next: Callable[[Request], Awaitable[Response]],
) -> Response:
    """Prevent browsers and shared proxies from caching account data."""
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


def _firebase_setup_details() -> tuple[bool, list[str]]:
    """Determine readiness without exposing any secret configuration values."""
    missing: list[str] = []
    if firebase_setup.firebase_app is None:
        missing.append("FIREBASE_CREDENTIALS_JSON")
    for environment_name in firebase_setup.WEB_CONFIG_ENV.values():
        if not os.getenv(environment_name, "").strip():
            missing.append(environment_name)
    return not missing, missing


FIREBASE_READY, FIREBASE_MISSING_SETTINGS = _firebase_setup_details()
if (
    firebase_setup.firebase_app is not None
    and firebase_setup.firebase_web_config is not None
    and firebase_setup.firebase_app.project_id
    and firebase_setup.firebase_app.project_id
    != firebase_setup.firebase_web_config["projectId"]
):
    raise ValueError(
        "FIREBASE_WEB_PROJECT_ID must match the project ID in "
        "FIREBASE_CREDENTIALS_JSON."
    )

if not FIREBASE_READY:
    logger.warning(
        "Firebase is not fully configured. Missing settings: %s. "
        "Firebase Authentication and protected API routes are unavailable.",
        ", ".join(FIREBASE_MISSING_SETTINGS),
    )


def _profile_from_document(
    profile: dict[str, object] | None, fallback_name: str
) -> DashboardProfile:
    """Normalize stored fields and ignore any unrelated document properties."""
    values = profile or {}
    return {
        "full_name": str(values.get("full_name") or fallback_name),
        "blood_group": str(values.get("blood_group") or ""),
        "allergies": str(values.get("allergies") or ""),
        "medication": str(values.get("medication") or ""),
    }


def _dashboard_payload(
    identity: Identity,
    profile: DashboardProfile,
    metrics: list[DailyMetrics],
    reports: list[HealthReport],
) -> DashboardPayload:
    """Build a stable response shape and sort histories newest first."""
    metrics.sort(key=lambda metric: metric["date"], reverse=True)
    reports.sort(key=lambda report: report["date"], reverse=True)
    completed_fields = sum(bool(value.strip()) for value in profile.values())
    return {
        "identity": identity,
        "profile": profile,
        "profile_completeness": round(
            100 * completed_fields / len(profile)
        ),
        "metrics": metrics[:30],
        "reports": reports[:100],
    }


def _firebase_database() -> Client:
    """Return Firestore only when all required Firebase settings are configured."""
    if not FIREBASE_READY or firebase_setup.firestore_client is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Firebase is not configured. Set FIREBASE_CREDENTIALS_JSON and "
                "all FIREBASE_WEB_* settings to enable personal accounts."
            ),
        )
    return firebase_setup.firestore_client


def authenticated_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> FirebasePrincipal:
    """Verify a Firebase ID token and derive the only accepted user UID."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sign in is required to access personal data.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if not FIREBASE_READY or firebase_setup.firebase_app is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Firebase authentication is not configured on this server.",
        )

    try:
        claims = firebase_auth.verify_id_token(
            credentials.credentials,
            app=firebase_setup.firebase_app,
        )
    except (
        firebase_auth.InvalidIdTokenError,
        firebase_auth.ExpiredIdTokenError,
        firebase_auth.RevokedIdTokenError,
    ) as error:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="The sign-in token is invalid or expired. Please sign in again.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from error
    except firebase_auth.CertificateFetchError as error:
        logger.exception("Could not retrieve Firebase token verification certificates.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Firebase token verification is temporarily unavailable.",
        ) from error

    email = str(claims.get("email") or "")
    display_name = str(claims.get("name") or email.partition("@")[0] or "TwinLife user")
    return {
        "uid": str(claims["uid"]),
        "email": email,
        "display_name": display_name,
    }


def _firestore_dashboard(user: FirebasePrincipal) -> DashboardPayload:
    """Read only the verified user's root document and child collections."""
    database = _firebase_database()
    user_ref = database.collection("users").document(user["uid"])
    profile_snapshot = user_ref.get()
    profile = _profile_from_document(
        profile_snapshot.to_dict(),
        user["display_name"],
    )

    metrics = [
        {
            "date": str(document.get("date") or snapshot.id),
            "steps": int(document.get("steps") or 0),
            "sleep_hours": float(document.get("sleep_hours") or 0),
        }
        for snapshot in (
            user_ref.collection("metrics")
            .order_by("date", direction=firestore.Query.DESCENDING)
            .limit(30)
            .stream()
        )
        if (document := snapshot.to_dict()) is not None
    ]
    reports = [
        {
            "id": snapshot.id,
            "title": str(document.get("title") or ""),
            "date": str(document.get("date") or ""),
            "notes": str(document.get("notes") or ""),
        }
        for snapshot in (
            user_ref.collection("reports")
            .order_by("date", direction=firestore.Query.DESCENDING)
            .limit(100)
            .stream()
        )
        if (document := snapshot.to_dict()) is not None
    ]
    return _dashboard_payload(
        {"email": user["email"], "display_name": user["display_name"]},
        profile,
        metrics,
        reports,
    )


@app.get("/ping")
def ping() -> dict[str, str]:
    """Keep the original lightweight liveness endpoint."""
    return {"status": "ok"}


@app.get("/health")
def health() -> dict[str, str | bool]:
    """Report server availability and Firebase configuration state."""
    return {"status": "ok", "firebase_configured": FIREBASE_READY}


@app.get("/api/config")
def get_public_config() -> dict[str, object]:
    """Return safe browser configuration and account availability."""
    if FIREBASE_READY:
        return {
            "auth_enabled": True,
            "firebase_config": firebase_setup.firebase_web_config,
            "message": "",
        }

    missing = ", ".join(FIREBASE_MISSING_SETTINGS)
    return {
        "auth_enabled": False,
        "firebase_config": None,
        "message": (
            "Firebase is not fully configured. Missing settings: "
            f"{missing}. Firebase sign-in and personal data are unavailable."
        ),
    }


@app.get("/favicon.ico", include_in_schema=False)
def favicon() -> RedirectResponse:
    """Redirect browsers' default favicon request to the app icon."""
    return RedirectResponse("/favicon.svg")


@app.get("/api/dashboard")
def get_dashboard(
    user: FirebasePrincipal = Depends(authenticated_user),
) -> DashboardPayload:
    """Return only the signed-in user's profile and Firestore history."""
    return _firestore_dashboard(user)


@app.post("/api/metrics")
def save_metrics(
    metrics: MetricsInput,
    user: FirebasePrincipal = Depends(authenticated_user),
) -> DashboardPayload:
    """Create or replace one daily metric document under the verified UID."""
    day = metrics.date.isoformat()
    user_ref = _firebase_database().collection("users").document(user["uid"])
    user_ref.collection("metrics").document(day).set(
        {
            "date": day,
            "steps": metrics.steps,
            "sleep_hours": metrics.sleep_hours,
        }
    )
    return _firestore_dashboard(user)


@app.put("/api/profile")
def update_profile(
    profile: ProfileUpdate,
    user: FirebasePrincipal = Depends(authenticated_user),
) -> DashboardPayload:
    """Replace profile fields on the verified user's Firestore document."""
    user_ref = _firebase_database().collection("users").document(user["uid"])
    user_ref.set(profile.model_dump())
    return _firestore_dashboard(user)


@app.post("/api/reports", status_code=status.HTTP_201_CREATED)
def add_report(
    report: HealthReportInput,
    user: FirebasePrincipal = Depends(authenticated_user),
) -> DashboardPayload:
    """Append a report summary under the verified user's Firestore document."""
    user_ref = _firebase_database().collection("users").document(user["uid"])
    user_ref.collection("reports").document(uuid4().hex).set(
        {
            "title": report.title,
            "date": report.date.isoformat(),
            "notes": report.notes,
        }
    )
    return _firestore_dashboard(user)


app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")


def run_server() -> None:
    """Start the local development server using environment-based settings."""
    host = os.getenv("HOST", "127.0.0.1")
    port = int(os.getenv("PORT", "8000"))
    reload_enabled = os.getenv("RELOAD", "true").lower() in {"1", "true", "yes"}
    uvicorn.run("main:app", host=host, port=port, reload=reload_enabled)


if __name__ == "__main__":
    run_server()
