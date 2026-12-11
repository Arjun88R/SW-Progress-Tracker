"""Offline schema and browser regression test. Requires jsonschema and Playwright Chromium."""

import json
import os
import socket
import subprocess
from contextlib import contextmanager
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic, sleep
from urllib.error import URLError
from urllib.parse import urlparse
from urllib.request import urlopen

from jsonschema import Draft202012Validator
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
HOSTED_ORIGIN = "https://tracker.test"
LABEL = '<img src=x onerror="window.injected=true">'


def make_fixture(flat):
    data = deepcopy(flat)
    data["milestones"][0]["subItems"] = [
        {"id": "parse-command", "label": LABEL, "status": "complete"},
        {"id": "parse-error", "label": "Handle parse error", "status": "blocked"},
        {"id": "parse-adapter", "label": "Offline adapter note", "status": "not started", "countsTowardProgress": False},
    ]
    data["milestones"][1]["subItems"] = [
        {"id": "send-command", "label": "Send command", "status": "complete"},
        {"id": "verify-response", "label": "Verify response", "status": "complete"},
        {"id": "informational-mode", "label": "Live mode not verified", "status": "not started", "countsTowardProgress": False},
    ]
    parser = next(node for node in data["nodes"] if node["name"] == "Command Parser")
    first, second = parser["progress"]["milestoneIds"]
    parser["progress"]["groups"] = [
        {"id": "parser-checks", "label": "Parser checks", "milestoneIds": [first, second]},
    ]
    return data


def test_schema(flat, data):
    schema = json.loads((ROOT / "schema/tracker.schema.json").read_text())
    Draft202012Validator.check_schema(schema)
    validator = Draft202012Validator(schema)
    validator.validate(flat)
    validator.validate(data)
    child = data["milestones"][0]["subItems"][0]
    manual = {
        "verificationScope": "Approved parser fixture",
        "result": "Malformed command was rejected",
        "evidenceRefs": ["fixture.log"],
        "lastMeaningfulUpdate": "2026-12-11",
    }
    recorded = deepcopy(data)
    recorded["milestones"][0]["subItems"][0]["manualEvidence"] = manual
    validator.validate(recorded)
    for items in [
        None,
        [dict(child, subItems=[])],
        [dict(child, status="almost done")],
        [dict(child, label=" ")],
        [dict(child, id=None)],
        [{"label": child["label"], "status": child["status"]}],
        [child, child],
        [dict(child, manualEvidence=dict(manual, result=" "))],
        [dict(child, manualEvidence=dict(manual, evidenceRefs=[]))],
        [dict(child, manualEvidence=dict(manual, evidenceRefs=["fixture.log", "fixture.log"]))],
        [dict(child, manualEvidence=dict(manual, lastMeaningfulUpdate="yesterday"))],
    ]:
        invalid = deepcopy(data)
        invalid["milestones"][0]["subItems"] = items
        assert not validator.is_valid(invalid), items


@contextmanager
def local_tracker(data):
    with TemporaryDirectory() as directory:
        path = Path(directory) / "tracker.json"
        path.write_text(json.dumps(data))
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            port = listener.getsockname()[1]
        origin = f"http://127.0.0.1:{port}"
        server = subprocess.Popen(
            ["node", "server.mjs", "--data", str(path)],
            cwd=ROOT,
            env=dict(os.environ, TRACKER_PORT=str(port)),
        )
        try:
            deadline = monotonic() + 5
            while True:
                try:
                    with urlopen(f"{origin}/api/tracker", timeout=1) as response:
                        assert json.load(response)["data"] == data
                    break
                except URLError as error:
                    if server.poll() is not None or monotonic() >= deadline:
                        raise RuntimeError("Local tracker failed to start") from error
                    sleep(0.05)
            yield origin
        finally:
            server.terminate()
            server.wait(timeout=5)


def test_browser(browser, origin, data):
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    prefix = "/p/offline" if origin == HOSTED_ORIGIN else ""
    errors = []
    saved_updates = []
    backing = deepcopy(data)
    version = "offline"
    page.on("pageerror", lambda error: errors.append(str(error)))

    def route(request):
        nonlocal version, backing
        url = urlparse(request.request.url)
        if f"{url.scheme}://{url.netloc}" != origin:
            return request.abort()
        if origin != HOSTED_ORIGIN:
            return request.continue_()
        path = url.path.removeprefix(prefix)
        if path == "/api/tracker":
            if request.request.method == "PUT":
                update = request.request.post_data_json
                assert update["baseRevision"] == version
                backing = deepcopy(update["data"])
                version = "offline-saved"
                return request.fulfill(json={"revision": version})
            return request.fulfill(json={"data": backing, "revision": version})
        if path == "/api/revision":
            return request.fulfill(json={"revision": version})
        if path == "/api/validate":
            return request.fulfill(json={"valid": True, "warnings": [], "errors": []})
        assets = {
            "/index.html": "text/html",
            "/app.js": "text/javascript",
            "/styles.css": "text/css",
            "/lib/progress.mjs": "text/javascript",
        }
        if path in assets:
            asset = ROOT / "hosted/web" / path.lstrip("/")
            return request.fulfill(path=str(asset), content_type=assets[path])
        return request.fulfill(status=404)

    try:
        page.route("**/*", route)
        page.on("request", lambda request: saved_updates.append(request.post_data_json)
                if request.method == "PUT" and urlparse(request.url).path.endswith("/api/tracker") else None)
        page.goto(f"{origin}{prefix}/index.html")
        if not prefix:
            invalid = deepcopy(data)
            invalid["milestones"][0]["subItems"][0]["subItems"] = []
            result = page.request.post(f"{origin}/api/validate", data={"data": invalid})
            assert result.status == 422
            assert "unsupported field 'subItems'" in "\n".join(result.json()["errors"])
        page.get_by_role("button", name="Command Parser:", exact=False).click()
        expect(page.locator(".block-progress")).to_contain_text("1 of 2 checkpoints complete")
        expect(page.locator(".progress-caption")).to_contain_text("1 of 4 checkpoints")
        rows = page.locator(".checkpoint-list > li")
        mixed, complete = rows.nth(0), rows.nth(1)
        group = page.locator(".checkpoint-group")
        group_title = group.locator(":scope > summary")
        expect(group_title).to_contain_text("Parser checks")
        expect(group_title).to_contain_text("1 of 2 done")
        expect(group_title.locator("progress")).to_have_attribute("value", "1")
        expect(group.locator(".checkpoint-list")).to_be_hidden()
        page.set_viewport_size({"width": 390, "height": 844})
        group_title.focus()
        page.keyboard.press("Enter")
        expect(mixed.locator(".checkpoint-status")).to_have_text("1/2 done · Sub-items incomplete")
        expect(complete.locator(".checkpoint-status")).to_have_text("2/2 done · Done")
        toggle = mixed.locator(".checkpoint-branch > summary")
        children = mixed.locator(".checkpoint-sub-items")
        expect(children).to_be_hidden()
        toggle.focus()
        page.keyboard.press("Enter")
        expect(children.get_by_text(LABEL, exact=True)).to_be_visible()
        expect(children.get_by_text("blocked", exact=True)).to_be_visible()
        expect(children.locator("img")).to_have_count(0)
        expect(complete.locator(".checkpoint-sub-items")).to_be_hidden()

        row = children.locator('[data-subtask="parse-error"]')
        expect(children.locator(".subtask-indicator.checked")).to_have_text("✓")
        expect(row.locator(".subtask-indicator.blocked")).to_have_text("!")
        expect(children.locator(".subtask-info")).to_contain_text("Info · not started")
        expect(children.locator(".subtask-info button, .subtask-info .subtask-indicator")).to_have_count(0)
        expect(row).to_have_attribute("aria-haspopup", "dialog")

        row.focus()
        page.keyboard.press("Enter")
        dialog = page.locator("#subtask-dialog")
        status = dialog.get_by_label("Status")
        apply_draft = dialog.get_by_role("button", name="Apply to draft")
        expect(dialog).to_be_visible()
        expect(status).to_have_value("blocked")
        status.select_option("in progress")
        dialog.get_by_role("button", name="Cancel").click()
        expect(row).to_be_focused()
        expect(row.locator(".subtask-indicator.blocked")).to_have_count(1)
        expect(page.locator("#save")).to_be_disabled()
        assert saved_updates == []

        row.click()
        status.select_option("in progress")
        apply_draft.click()
        expect(row.locator(".subtask-indicator.mixed")).to_have_text("−")
        expect(page.locator("#save")).to_be_enabled()
        expect(group_title).to_contain_text("1 of 2 done")
        row.click()
        status.select_option("not started")
        apply_draft.click()
        expect(row.locator(".subtask-indicator.empty")).to_have_text("")
        assert saved_updates == []

        row.click()
        status.select_option("complete")
        apply_draft.click()
        expect(dialog).to_be_visible()
        expect(dialog.get_by_label("What was checked?")).to_have_value("")
        dialog.get_by_label("What was checked?").fill("Parser fixture")
        dialog.get_by_label("What happened?").fill(" ")
        dialog.get_by_label("Evidence references (one per line)").fill("test.log")
        apply_draft.click()
        expect(dialog.get_by_role("alert")).to_contain_text("result")
        expect(dialog).to_be_visible()
        dialog.get_by_label("What happened?").fill("Malformed command rejected")
        apply_draft.click()
        expect(dialog).to_be_hidden()
        expect(row.locator(".subtask-indicator.checked")).to_have_text("✓")
        expect(row).to_contain_text("complete")
        expect(group_title).to_contain_text("2 of 2 done")
        expect(page.locator(".block-progress")).to_contain_text("2 of 2 checkpoints complete")
        expect(page.locator(".progress-caption")).to_contain_text("2 of 4 checkpoints")
        assert saved_updates == []

        page.locator("#save").click()
        expect(page.locator("#save-state")).to_have_text("Changes saved")
        assert len(saved_updates) == 1
        saved = saved_updates[0]["data"]["milestones"][0]["subItems"][1]
        assert saved["status"] == "complete" and saved["manualEvidence"]["evidenceRefs"] == ["test.log"]
        if not prefix:
            persisted = page.request.get(f"{origin}/api/tracker").json()
            assert persisted["data"]["milestones"][0]["subItems"][1] == saved
        else:
            assert backing["milestones"][0]["subItems"][1] == saved

        toggle.focus()
        page.keyboard.press("Enter")
        expect(children).to_be_hidden()
        group_title.click()
        expect(group.locator(".checkpoint-list")).to_be_hidden()
        page.set_viewport_size({"width": 1440, "height": 900})

        page.get_by_role("button", name="Radio Link:", exact=False).click()
        flat = page.locator(".checkpoint-list")
        expect(flat.locator(".checkpoint-branch, .checkpoint-group")).to_have_count(0)
        flat.get_by_role("checkbox").click()
        expect(page.get_by_role("dialog")).to_be_visible()
        expect(page.locator("#save")).to_be_disabled()
        assert not errors, errors
    finally:
        page.close()


if __name__ == "__main__":
    flat = json.loads((ROOT / "examples/tracker.json").read_text())
    data = make_fixture(flat)
    test_schema(flat, data)
    print("PASS JSON Schema accepts flat and sub-item rows and rejects malformed children", flush=True)
    with local_tracker(data) as origin, sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.getenv("TRACKER_TEST_CHROMIUM") or None)
        try:
            test_browser(browser, origin, data)
            print("PASS local server and checklist browser entrypoint", flush=True)
            test_browser(browser, HOSTED_ORIGIN, data)
            print("PASS hosted checklist browser entrypoint with offline API responses", flush=True)
        finally:
            browser.close()
