#!/usr/bin/env python3

from __future__ import annotations

import contextlib
import math
import os
import socket
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import Browser, Locator, Page, expect, sync_playwright


ROOT = Path(__file__).resolve().parent.parent
SAMPLE_FILE = ROOT / "data" / "Paul Ricard Circuit_P_2026-04-03T20_06_03Z.duckdb"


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


def new_page(browser: Browser) -> tuple[Page, object]:
    context = browser.new_context(viewport={"width": 1440, "height": 1200})
    page = context.new_page()
    return page, context


def chart_by_name(page: Page, name: str) -> Locator:
    return page.locator(".chart-card", has=page.locator("h3", has_text=name)).first


def chart_overlay(chart: Locator) -> Locator:
    return chart.locator(".u-over")


def chart_value_texts(chart: Locator) -> list[str]:
    return chart.locator(".value-chip-number").all_text_contents()


def chart_x_range(chart: Locator) -> dict[str, float]:
    result = chart.evaluate(
        """(el) => ({
            min: Number(el.__plot?.scales?.x?.min ?? NaN),
            max: Number(el.__plot?.scales?.x?.max ?? NaN),
        })""",
    )
    return {"min": float(result["min"]), "max": float(result["max"])}


def marker_geometry(chart: Locator) -> dict[str, float]:
    return chart.evaluate(
        """(el) => {
            const marker = el.querySelector(".pinned-marker");
            const style = getComputedStyle(marker);
            return {
                left: parseFloat(style.left || "0"),
                top: parseFloat(style.top || "0"),
                height: parseFloat(style.height || "0"),
                visible: marker.classList.contains("visible"),
            };
        }""",
    )


def chart_series_visibility(chart: Locator) -> list[bool]:
    return chart.evaluate(
        """(el) => el.__plot.series.slice(1).map((series) => series.show !== false)""",
    )


def move_mouse_to_fraction(page: Page, locator: Locator, x_fraction: float, y_fraction: float = 0.5) -> None:
    box = locator.bounding_box()
    assert box is not None
    page.mouse.move(
        box["x"] + box["width"] * x_fraction,
        box["y"] + box["height"] * y_fraction,
    )
    page.wait_for_timeout(120)


def set_cursor_fraction(chart: Locator, x_fraction: float, y_fraction: float = 0.5) -> None:
    chart.evaluate(
        """(el, fractions) => {
            const plot = el.__plot;
            const left = plot.over.clientWidth * fractions.x;
            const top = plot.over.clientHeight * fractions.y;
            plot.setCursor({left, top});
        }""",
        {"x": x_fraction, "y": y_fraction},
    )


def click_at_fraction(page: Page, locator: Locator, x_fraction: float, y_fraction: float = 0.5) -> None:
    box = locator.bounding_box()
    assert box is not None
    page.mouse.click(
        box["x"] + box["width"] * x_fraction,
        box["y"] + box["height"] * y_fraction,
    )
    page.wait_for_timeout(120)


def drag_select(page: Page, locator: Locator, start_fraction: float, end_fraction: float) -> None:
    box = locator.bounding_box()
    assert box is not None
    y = box["y"] + box["height"] * 0.5
    start_x = box["x"] + box["width"] * start_fraction
    end_x = box["x"] + box["width"] * end_fraction
    page.mouse.move(start_x, y)
    page.mouse.down()
    page.mouse.move(end_x, y, steps=12)
    page.mouse.up()
    page.wait_for_timeout(150)


def load_sample(page: Page, base_url: str) -> None:
    page.goto(base_url, wait_until="networkidle")
    expect(page.locator("#workspace-title")).to_have_text("No telemetry loaded")
    page.locator("#file-input").set_input_files(str(SAMPLE_FILE))
    expect(page.locator("#status-line")).to_contain_text("Telemetry loaded", timeout=60000)
    expect(page.locator("#lap-select")).to_be_enabled()
    expect(page.locator(".chart-card")).to_have_count(6, timeout=60000)
    expect(page.locator("#workspace-title")).to_contain_text("Paul Ricard Circuit")


# Verifies that a local DuckDB file loads, session UI is populated, default charts render,
# and the floating track widget becomes available.
def test_load_and_default_ui(page: Page, base_url: str) -> None:
    load_sample(page, base_url)
    expect(page.locator(".track-map-svg")).to_be_visible()
    expect(page.locator("#zoom-dock")).not_to_have_class(".*hidden.*")
    assert page.locator("#channel-results .channel-button").count() >= 90


# Verifies that adding a channel works, hovering one chart updates shared values in other charts,
# and the synced cursor also moves the marker on the floating track map.
def test_channel_add_hover_sync_and_track(page: Page, base_url: str) -> None:
    load_sample(page, base_url)

    page.locator("#channel-search").fill("engine rpm")
    page.locator("#channel-results .channel-button").filter(has_text="Engine RPM").click()
    expect(page.locator(".chart-card")).to_have_count(7)
    expect(chart_by_name(page, "Engine RPM")).to_be_visible()

    ground_speed = chart_by_name(page, "Ground Speed")
    steering = chart_by_name(page, "Steering Pos")

    set_cursor_fraction(ground_speed, 0.22)
    page.wait_for_timeout(120)
    ground_before = chart_value_texts(ground_speed)
    steering_before = chart_value_texts(steering)
    marker_before = page.locator(".track-map-marker").evaluate(
        "(el) => ({cx: el.getAttribute('cx'), cy: el.getAttribute('cy')})",
    )

    set_cursor_fraction(ground_speed, 0.72)
    page.wait_for_timeout(120)

    ground_after = chart_value_texts(ground_speed)
    steering_after = chart_value_texts(steering)
    marker_after = page.locator(".track-map-marker").evaluate(
        "(el) => ({cx: el.getAttribute('cx'), cy: el.getAttribute('cy')})",
    )

    assert ground_after != ground_before
    assert steering_after != steering_before
    assert marker_after != marker_before
    assert page.locator("#cursor-readout").text_content() != "n/a"


# Verifies that clicking one chart pins a persistent marker, and the same pinned position
# is shown across the entire synchronized chart stack.
def test_pinned_marker_sync(page: Page, base_url: str) -> None:
    load_sample(page, base_url)

    ground_speed = chart_by_name(page, "Ground Speed")
    throttle = chart_by_name(page, "Throttle Pos")
    steering = chart_by_name(page, "Steering Pos")
    click_at_fraction(page, chart_overlay(ground_speed), 0.43)

    expect(page.locator(".pinned-marker.visible")).to_have_count(6)
    first = marker_geometry(ground_speed)
    second = marker_geometry(throttle)
    third = marker_geometry(steering)

    assert first["visible"] and second["visible"] and third["visible"]
    assert abs(first["left"] - second["left"]) < 1.5
    assert abs(first["left"] - third["left"]) < 1.5
    assert first["height"] > 0 and second["height"] > 0 and third["height"] > 0


# Verifies that the main sidebar lap selector and the floating track-dock selector
# stay in sync and both drive the selected lap for the charts/workspace.
def test_dual_lap_selector_sync(page: Page, base_url: str) -> None:
    load_sample(page, base_url)

    current_value = page.locator("#lap-select").input_value()
    option_values = page.locator("#lap-select option").evaluate_all(
        "(options) => options.map((option) => option.value)",
    )
    target_value = next(value for value in option_values if value != current_value)

    page.locator("#lap-select").select_option(target_value)
    page.wait_for_timeout(150)
    expect(page.locator("#track-lap-select")).to_have_value(target_value)
    expect(page.locator("#workspace-title")).to_contain_text(f"Lap {target_value}")

    page.locator("#track-lap-select").select_option(current_value)
    page.wait_for_timeout(150)
    expect(page.locator("#lap-select")).to_have_value(current_value)
    expect(page.locator("#workspace-title")).to_contain_text(f"Lap {current_value}")


# Verifies that clicking a value chip in a multi-trace chart toggles only that trace off,
# dims the chip, and leaves the rest of the chart visible.
def test_multi_trace_chip_toggle(page: Page, base_url: str) -> None:
    load_sample(page, base_url)

    ride_heights = chart_by_name(page, "RideHeights")
    chips = ride_heights.locator(".value-chip")
    expect(chips).to_have_count(4)
    assert chart_series_visibility(ride_heights) == [True, True, True, True]

    first_chip = chips.nth(0)
    first_chip.click()
    page.wait_for_timeout(120)

    assert chart_series_visibility(ride_heights) == [False, True, True, True]
    assert first_chip.evaluate("(el) => el.classList.contains('series-hidden')") is True

    first_chip.click()
    page.wait_for_timeout(120)

    assert chart_series_visibility(ride_heights) == [True, True, True, True]


# Verifies that horizontal zoom works through drag-selection, zoom buttons, and reset,
# and that all steps adjust the shared chart x-range in the expected direction.
def test_zoom_controls_and_selection(page: Page, base_url: str) -> None:
    load_sample(page, base_url)

    ground_speed = chart_by_name(page, "Ground Speed")
    overlay = chart_overlay(ground_speed)
    initial = chart_x_range(ground_speed)
    initial_width = initial["max"] - initial["min"]

    drag_select(page, overlay, 0.25, 0.62)
    after_drag = chart_x_range(ground_speed)
    drag_width = after_drag["max"] - after_drag["min"]
    assert drag_width < initial_width

    page.locator("#zoom-in-button").click()
    page.wait_for_timeout(120)
    after_zoom_in = chart_x_range(ground_speed)
    zoom_in_width = after_zoom_in["max"] - after_zoom_in["min"]
    assert zoom_in_width < drag_width

    page.locator("#zoom-out-button").click()
    page.wait_for_timeout(120)
    after_zoom_out = chart_x_range(ground_speed)
    zoom_out_width = after_zoom_out["max"] - after_zoom_out["min"]
    assert zoom_out_width > zoom_in_width

    page.locator("#zoom-reset-button").click()
    page.wait_for_timeout(120)
    after_reset = chart_x_range(ground_speed)
    reset_width = after_reset["max"] - after_reset["min"]
    assert math.isclose(after_reset["min"], initial["min"], abs_tol=1.0)
    assert math.isclose(after_reset["max"], initial["max"], abs_tol=1.0)
    assert math.isclose(reset_width, initial_width, abs_tol=1.0)


def main() -> None:
    with static_server() as base_url:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)

            try:
                test_cases = [
                    ("load_and_default_ui", test_load_and_default_ui),
                    ("channel_add_hover_sync_and_track", test_channel_add_hover_sync_and_track),
                    ("pin_marker_sync", test_pinned_marker_sync),
                    ("dual_lap_selector_sync", test_dual_lap_selector_sync),
                    ("multi_trace_chip_toggle", test_multi_trace_chip_toggle),
                    ("zoom_controls_and_selection", test_zoom_controls_and_selection),
                ]

                for name, test_fn in test_cases:
                    page, context = new_page(browser)
                    try:
                        test_fn(page, base_url)
                        print(f"PASS {name}")
                    finally:
                        context.close()

                page, context = new_page(browser)
                try:
                    load_sample(page, base_url)
                    screenshot_path = ROOT / "tmp-e2e-smoke.png"
                    page.screenshot(path=str(screenshot_path), full_page=True)
                    print(f"Suite passed. Screenshot saved to {screenshot_path}")
                finally:
                    context.close()
            finally:
                browser.close()


if __name__ == "__main__":
    os.chdir(ROOT)
    main()
