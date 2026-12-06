"""Optional Firebase Admin and client-safe web configuration."""

import json
import logging
import os
from pathlib import Path
from typing import Any

import firebase_admin
from dotenv import load_dotenv
from firebase_admin import credentials, firestore
from google.cloud.firestore import Client

load_dotenv()

logger = logging.getLogger(__name__)

WEB_CONFIG_ENV = {
    "apiKey": "FIREBASE_WEB_API_KEY",
    "authDomain": "FIREBASE_WEB_AUTH_DOMAIN",
    "projectId": "FIREBASE_WEB_PROJECT_ID",
    "appId": "FIREBASE_WEB_APP_ID",
}


def _read_service_account() -> credentials.Certificate | None:
    """Load Admin credentials from JSON text, with legacy path support."""
    setting = (
        os.getenv("FIREBASE_CREDENTIALS_JSON", "").strip()
        or os.getenv("FIREBASE_CREDENTIALS", "").strip()
    )
    if not setting:
        return None

    try:
        service_account: dict[str, Any] = json.loads(setting)
    except json.JSONDecodeError:
        try:
            credential_path = Path(setting).expanduser()
            if credential_path.is_file():
                return credentials.Certificate(str(credential_path))
        except (OSError, ValueError):
            pass
        raise ValueError(
            "FIREBASE_CREDENTIALS_JSON must contain valid service-account JSON "
            "or a readable legacy credentials path."
        ) from None
    return credentials.Certificate(service_account)


def _initialize_admin() -> firebase_admin.App | None:
    """Initialize Firebase Admin only when a service account is available."""
    service_account = _read_service_account()
    if service_account is None:
        logger.info("Firebase Admin credentials are not configured.")
        return None

    try:
        return firebase_admin.get_app()
    except ValueError:
        return firebase_admin.initialize_app(service_account)


def _read_web_config() -> dict[str, str] | None:
    """Return client-safe Firebase Web SDK values only when all are present."""
    values = {
        key: os.getenv(environment_name, "").strip()
        for key, environment_name in WEB_CONFIG_ENV.items()
    }
    if not all(values.values()):
        return None
    return values


firebase_app = _initialize_admin()
firestore_client: Client | None = (
    firestore.client(firebase_app) if firebase_app else None
)
firebase_web_config = _read_web_config()
