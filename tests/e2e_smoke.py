#!/usr/bin/env python3

from __future__ import annotations

import contextlib
import os
import socket
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parent.parent
SAMPLE_FILE = ROOT / "data" / "Paul Ricard Circuit_P_2026-04-02T19_40_19Z.duckdb"


class QuietStaticHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, format: str, *args) -> None:  # noqa: A003
        pass


@contextlib.contextmanager
def static_server():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.bind(("127.0.0.1", 0))
        host, port = probe.getsockname()

    server = ThreadingHTTPServer((host, port), QuietStaticHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://{host}:{port}"
    finally:
        server.shutdown()
        thread.join(timeout=5)
        server.server_close()


def main() -> None:
    with static_server() as base_url:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            page = browser.new_page(viewport={"width": 1440, "height": 1200})

            page.goto(base_url, wait_until="networkidle")

            expect(page.locator("#workspace-title")).to_have_text("No telemetry loaded")

            page.locator("#file-input").set_input_files(str(SAMPLE_FILE))
            expect(page.locator("#status-line")).to_contain_text("Telemetry loaded", timeout=60000)
            expect(page.locator("#lap-select")).to_be_enabled()
            expect(page.locator(".chart-card")).to_have_count(6, timeout=60000)
            expect(page.locator("#workspace-title")).to_contain_text("Paul Ricard Circuit")
            assert page.locator("#channel-results .channel-button").count() >= 90

            screenshot_path = ROOT / "tmp-e2e-smoke.png"
            page.screenshot(path=str(screenshot_path), full_page=True)

            browser.close()
            print(f"Smoke test passed. Screenshot saved to {screenshot_path}")


if __name__ == "__main__":
    os.chdir(ROOT)
    main()
