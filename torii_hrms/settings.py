"""
Django settings for TORII HR MANAGEMENT SYSTEM.

Configured strictly for local Windows single-machine operation:
- Runs only on 127.0.0.1 / localhost
- Stores SQLite DB, uploaded documents, backups, logs, and secret key outside the code workspace
- Debug mode disabled by default for daily operation
"""

import os
import secrets
import sys
import tempfile
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


def get_data_dir() -> Path:
    """Return the external local data directory outside the development workspace."""
    custom = os.environ.get("TORII_HR_DATA_DIR", "").strip()
    if custom:
        data_dir = Path(custom)
    elif "test" in sys.argv or "makemigrations" in sys.argv:
        data_dir = Path(tempfile.gettempdir()) / "ToriiHRMS_dev"
    else:
        local_app_data = os.environ.get("LOCALAPPDATA")
        base = Path(local_app_data) if local_app_data else (Path.home() / "AppData" / "Local")
        data_dir = base / "ToriiHRMS"
    for sub in ("db", "documents", "photos", "backups", "logs"):
        (data_dir / sub).mkdir(parents=True, exist_ok=True)
    return data_dir


DATA_DIR = get_data_dir()
DB_PATH = DATA_DIR / "db" / "torii_hrms.sqlite3"
DOCUMENTS_DIR = DATA_DIR / "documents"
PHOTOS_DIR = DATA_DIR / "photos"
BACKUPS_DIR = DATA_DIR / "backups"
LOGS_DIR = DATA_DIR / "logs"


def _load_or_create_secret_key() -> str:
    env_key = os.environ.get("TORII_SECRET_KEY", "").strip()
    if env_key:
        return env_key
    key_file = DATA_DIR / "secret.key"
    if key_file.exists():
        content = key_file.read_text(encoding="utf-8").strip()
        if len(content) >= 32:
            return content
    generated = secrets.token_urlsafe(64)
    key_file.write_text(generated, encoding="utf-8")
    return generated


SECRET_KEY = _load_or_create_secret_key()

DEBUG = os.environ.get("TORII_DEBUG", "0") == "1"

ALLOWED_HOSTS = ["127.0.0.1", "localhost", "testserver"]
CSRF_TRUSTED_ORIGINS = []

_extra_hosts = [
    h.strip()
    for h in os.environ.get("TORII_ALLOWED_HOSTS", "").split(",")
    if h.strip()
]
for _env_host_var in ("RAILWAY_PUBLIC_DOMAIN", "RENDER_EXTERNAL_HOSTNAME"):
    _val = os.environ.get(_env_host_var, "").strip()
    if _val:
        _extra_hosts.append(_val)

if _extra_hosts:
    ALLOWED_HOSTS.extend(_extra_hosts)
    CSRF_TRUSTED_ORIGINS.extend(f"https://{h}" for h in _extra_hosts if "://" not in h)

if os.environ.get("RAILWAY_ENVIRONMENT"):
    if ".up.railway.app" not in ALLOWED_HOSTS:
        ALLOWED_HOSTS.append(".up.railway.app")
    CSRF_TRUSTED_ORIGINS.append("https://*.up.railway.app")
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

if os.environ.get("RENDER"):
    if ".onrender.com" not in ALLOWED_HOSTS:
        ALLOWED_HOSTS.append(".onrender.com")
    CSRF_TRUSTED_ORIGINS.append("https://*.onrender.com")
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

if _extra_hosts and "SECURE_PROXY_SSL_HEADER" not in locals():
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "hr.apps.HrConfig",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "hr.middleware.InitialSetupAndSecurityMiddleware",
]

ROOT_URLCONF = "torii_hrms.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.debug",
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
                "hr.context_processors.hr_navigation_context",
            ],
        },
    },
]

WSGI_APPLICATION = "torii_hrms.wsgi.application"

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": str(DB_PATH),
        "OPTIONS": {
            "timeout": 20,
        },
    }
}

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 8}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "en-us"
TIME_ZONE = "Asia/Kolkata"
USE_I18N = True
USE_TZ = True

# Standard date display format requested: 17 December 2026
DATE_FORMAT = "j F Y"
DATETIME_FORMAT = "j F Y, g:i A"
SHORT_DATE_FORMAT = "d M Y"

STATIC_URL = "/static/"
STATICFILES_DIRS = [BASE_DIR / "static"]
STATIC_ROOT = BASE_DIR / "staticfiles"

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

LOGIN_URL = "/login/"
LOGIN_REDIRECT_URL = "/"
LOGOUT_REDIRECT_URL = "/login/"

# Session & security hardening for local workstation
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
SESSION_EXPIRE_AT_BROWSER_CLOSE = True
SESSION_COOKIE_AGE = 1800  # 30 minutes default idle timeout (also configurable in SystemSetting)
SESSION_SAVE_EVERY_REQUEST = True
CSRF_COOKIE_HTTPONLY = True
CSRF_COOKIE_SAMESITE = "Lax"
X_FRAME_OPTIONS = "DENY"
SECURE_CONTENT_TYPE_NOSNIFF = True

# Limit uploads to 15 MB per file
DATA_UPLOAD_MAX_MEMORY_SIZE = 20 * 1024 * 1024
FILE_UPLOAD_MAX_MEMORY_SIZE = 15 * 1024 * 1024

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {
        "standard": {
            "format": "[%(asctime)s] %(levelname)s %(name)s: %(message)s",
        },
    },
    "handlers": {
        "file": {
            "level": "INFO",
            "class": "logging.handlers.RotatingFileHandler",
            "filename": str(LOGS_DIR / "torii_hrms.log"),
            "maxBytes": 2 * 1024 * 1024,
            "backupCount": 5,
            "formatter": "standard",
            "encoding": "utf-8",
        },
    },
    "loggers": {
        "django": {
            "handlers": ["file"],
            "level": "WARNING",
            "propagate": True,
        },
        "hr": {
            "handlers": ["file"],
            "level": "INFO",
            "propagate": False,
        },
    },
}
