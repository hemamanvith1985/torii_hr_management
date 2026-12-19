import threading
import time
import webbrowser
from django.core.management.base import BaseCommand
from waitress import serve
from torii_hrms.wsgi import application


class Command(BaseCommand):
    help = "Run TORII HR MANAGEMENT SYSTEM locally on 127.0.0.1:8000 using Waitress."

    def add_arguments(self, parser):
        parser.add_argument("--port", type=int, default=8000)
        parser.add_argument("--no-browser", action="store_true")

    def handle(self, *args, **options):
        port = options["port"]
        url = f"http://127.0.0.1:{port}"
        self.stdout.write(self.style.SUCCESS(f"Starting TORII HR MANAGEMENT SYSTEM at {url} (localhost only)..."))
        self.stdout.write("Press Ctrl+C or close this window to stop the application safely.")

        if not options["no_browser"]:
            def _open():
                time.sleep(1.2)
                webbrowser.open(url)
            threading.Thread(target=_open, daemon=True).start()

        serve(application, host="127.0.0.1", port=port, threads=6)
