"""WSGI config with safe local static file serving for Waitress."""

import mimetypes
import os
from pathlib import Path

from django.core.wsgi import get_wsgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "torii_hrms.settings")

_django_app = get_wsgi_application()
_BASE_DIR = Path(__file__).resolve().parent.parent
_STATIC_DIR = (_BASE_DIR / "static").resolve()


class LocalStaticMiddleware:
    """Serve static assets directly under Waitress with strict path-traversal protection."""

    def __init__(self, app):
        self.app = app

    def __call__(self, environ, start_response):
        path_info = environ.get("PATH_INFO", "")
        if path_info.startswith("/static/"):
            rel_path = path_info[len("/static/"):].lstrip("/")
            candidate = (_STATIC_DIR / rel_path).resolve()
            if (
                candidate.is_relative_to(_STATIC_DIR)
                and candidate.is_file()
            ):
                content_type, _ = mimetypes.guess_type(str(candidate))
                content_type = content_type or "application/octet-stream"
                data = candidate.read_bytes()
                start_response(
                    "200 OK",
                    [
                        ("Content-Type", content_type),
                        ("Content-Length", str(len(data))),
                        ("X-Content-Type-Options", "nosniff"),
                    ],
                )
                return [data]
        return self.app(environ, start_response)


application = LocalStaticMiddleware(_django_app)
