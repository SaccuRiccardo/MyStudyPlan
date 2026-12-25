"""Run from the app directory with Python Playwright, Chromium and free dev ports."""
from contextlib import ExitStack
import os
import socket
import subprocess
import tempfile
import time
from urllib.request import urlopen

from playwright.sync_api import sync_playwright


with tempfile.TemporaryDirectory() as root, ExitStack() as cleanup:
    for port in (8766, 5173):
        with socket.socket() as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.bind(("127.0.0.1", port))
    for script, url in [
        ("server/index.js", "http://127.0.0.1:8766/api/health"),
        ("node_modules/vite/bin/vite.js", "http://127.0.0.1:5173"),
    ]:
        proc = subprocess.Popen(
            ["node", script], env={**os.environ, "STUDY_ORBIT_DATA_ROOT": root}
        )
        cleanup.callback(proc.wait, timeout=5)
        cleanup.callback(proc.terminate)
        for _ in range(100):
            assert proc.poll() is None
            try:
                urlopen(url, timeout=1).close()
                break
            except OSError:
                time.sleep(0.1)
        else:
            raise RuntimeError(f"Local server unavailable at {url}")

    pw = cleanup.enter_context(sync_playwright())
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM", "/usr/bin/chromium"))
    cleanup.callback(browser.close)
    page = browser.new_page(timezone_id="UTC")
    page.set_default_timeout(5500)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.clock.set_fixed_time("2026-12-21T07:00:00Z")
    page.goto("http://127.0.0.1:5173")

    def click(name):
        page.get_by_role("button", name=name, exact=True).click()

    def fill(label, value):
        page.get_by_label(label, exact=True).fill(value)

    def saved():
        page.get_by_text("Saved locally", exact=False).first.wait_for()

    def fits():
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    api = "http://127.0.0.1:8766/api"
    planner = page.locator(".planner-dialog")
    calendar = page.locator("#timetable")
    click("Create a phase")
    page.get_by_text("Lecture Period", exact=True).click()
    page.locator("#newSubjectName").fill("Algebra")
    click("Add subject")
    page.locator(".planner-footer-actions .primary-button").click()
    page.get_by_role("button", name="Add Monday class").click()
    meeting = planner.locator("[id^=meeting-]").first
    meeting.get_by_label("Title", exact=True).fill("Linear maps")
    meeting.get_by_label("Repeat weekly").check()
    meeting.get_by_label("Repeat through").fill("2027-01-11")
    meeting.get_by_label("Transition after (min)").fill("15")
    click("Change or cancel a meeting")
    meeting.get_by_label("Original meeting").select_option("2026-12-28")
    meeting.get_by_label("Cancelled").check()
    click("Change or cancel a meeting")
    change = meeting.locator("fieldset").last
    change.get_by_label("Original meeting").select_option("2027-01-04")
    change.get_by_label("Revised Attendance").select_option("recording")
    page.locator(".planner-footer-actions .primary-button").click()
    page.get_by_text("Study presets and notes").click()
    click("Start with 3 + 2 + 2")
    click("Back")
    tasks = page.get_by_text("Learning tasks, recordings and workload settings")
    if not tasks.evaluate("e=>e.parentElement.open"):
        tasks.click()
    click("Add learning task")
    task = planner.locator(".lecture-row .lecture-row").first
    task.get_by_label("Title", exact=True).fill("Practice set")
    task.get_by_label("Learning activity").select_option("problems")
    task.get_by_label("Linked meeting").select_option(index=1)
    task.get_by_label("Priority explanation").fill("Required before the tutorial")
    task.get_by_label("Mandatory").check()
    for width in [320, 390, 1280]:
        page.set_viewport_size({"width": width, "height": 800})
        fits()
        assert planner.locator(".planner-content").evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    click("Suggest task times")
    assert page.request.get(api + "/state").json()["phases"] == []
    click("Accept times into draft")
    for _ in range(5):
        page.locator(".planner-footer-actions .primary-button").click()
    fill("Phase name", "Teaching")
    click("Save phase")
    page.locator(".lecture-overview").wait_for()
    saved()
    state = page.request.get(api + "/state").json()
    phase = state["phases"][0]
    assert phase["academicType"] == "lecture" and len(phase["placements"]) == 2
    assert len(phase["slots"]) == 0
    click("Calendar")
    assert calendar.locator(".class-session").count() == 1
    assert calendar.locator(".calendar-session").count() == 2
    page.locator(".weekly-schedule .class-session .check-button").click()
    saved()
    page.locator(".weekly-schedule .class-session .session-subject").click()
    assert page.get_by_label("Academic activity").input_value() == "lecture"
    fill("What I studied / did today", "A basis for the image")
    page.locator(".feedback-fields summary").click()
    page.get_by_label("Understanding", exact=True).select_option("unclear")
    page.get_by_label("Unresolved concepts", exact=True).select_option("open")
    fill("Actual minutes", "55")
    fill("Perceived effort (1–10)", "6")
    click("Save study log")
    page.locator(".diary-save-message").wait_for()
    click("Today")
    assert "unresolved concepts" in page.locator(".today-learning").inner_text()
    before = page.request.get(api + "/state").json()
    assert next(iter(before["journal"].values()))["feedback"]["actualMinutes"] == 55
    assert len(before["phases"][0]["placements"]) == 2
    click("Review learning plan")
    review = planner.locator(".learning-review")
    review.locator(".learning-suggestion").first.wait_for()
    assert "Post-lecture consolidation" in review.inner_text()
    assert "Retrieval practice" in review.inner_text()
    review.locator("summary").first.click()
    fill("Minimum days between reviews", "2")
    fill("Break between activities (min)", "12")
    fill("Lighter first day (study minutes)", "30")
    click("Suggest learning plan")
    assert "30/30 min of study" in review.inner_text()
    fill("Lighter first day (study minutes)", "90")
    for width in [320, 390, 1280]:
        page.set_viewport_size({"width": width, "height": 800})
        fits()
        assert planner.locator(".planner-content").evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    review.get_by_role("button", name="Try later").first.click()
    assert "deferred by you" in review.inner_text()
    click("Undo delays (1)")
    review.locator(".learning-suggestion").filter(has_text="Post-lecture consolidation").first.get_by_role(
        "button", name="Reject activity").click()
    assert "Undo rejections (1)" in review.inner_text()
    assert not review.locator(".learning-suggestion").filter(has_text="Post-lecture consolidation").count()
    click("Dismiss suggestions")
    untouched = page.request.get(api + "/state").json()
    for key in ["phases", "blocks", "journal"]:
        assert untouched[key] == before[key]
    click("Suggest learning plan")
    click("Accept times into draft")
    assert page.request.get(api + "/state").json()["phases"] == before["phases"]
    planner.locator(".step-navigation button").last.click()
    click("Save phase")
    page.locator(".lecture-overview").wait_for()
    saved()
    after = page.request.get(api + "/state").json()
    assert after["blocks"] == before["blocks"] and after["journal"] == before["journal"]
    assert after["phases"][0]["learningPolicy"]["gap"] == 2
    assert any("unresolved concepts" in p.get("reason", "") for p in after["phases"][0]["placements"])
    assert "Why this block?" in page.locator(".weekly-schedule").inner_text()
    page.reload()
    page.locator(".lecture-overview").wait_for()
    page.set_viewport_size({"width": 360, "height": 760})
    click("Calendar")
    calendar.locator(".week-agenda").wait_for()
    fits()
    click("Next calendar week")
    assert calendar.locator(".class-session").count() == 0
    click("Next calendar week")
    assert calendar.locator(".class-session").count() == 1
    assert "Recorded lecture viewing" in calendar.inner_text()
    page.set_viewport_size({"width": 1280, "height": 800})
    click("Planning")
    page.get_by_title("Duplicate phase").click()
    planner.locator(".step-navigation button").first.click()
    click("Period type")
    page.get_by_text("Independent Study Period", exact=True).click()
    planner.locator(".step-navigation button").last.click()
    fill("Phase name", "Revision")
    click("Save phase")
    saved()
    click("Planning")
    page.locator(".phase-choice").first.click()
    page.locator(".lecture-overview").wait_for()
    click("Manage classes and tasks")
    planner.locator("[id^=meeting-] summary").first.click()
    planner.locator("[id^=meeting-]").first.get_by_label("Title", exact=True).fill("Updated maps")
    planner.locator(".step-navigation button").last.click()
    click("Save phase")
    page.locator(".lecture-overview").wait_for()
    saved()
    state = page.request.get(api + "/state").json()
    assert state["phases"][0]["lectures"][0]["title"] == "Updated maps"
    assert state["phases"][1]["academicType"] == "independent"
    assert state["phases"][1]["lectures"][0]["title"] == "Linear maps"
    entry = next(iter(state["journal"].values()))
    assert entry["done"] and entry["activity"] == "lecture" and entry["work"] == "A basis for the image"
    snapshot = page.request.post(api + "/backups", data={"timeZone": "UTC"}).json()
    restored = page.request.post(api + "/backups/" + snapshot["name"] + "/restore", data={}).json()
    assert restored["phases"] == state["phases"] and restored["journal"] == state["journal"]
    page.reload()
    page.locator(".lecture-overview").wait_for()
    click("Planning")
    page.get_by_text("Plan a phase collection").click()
    fill("Collection name", "Mixed semester")
    click("Generate preview")
    page.get_by_label("Split on", exact=True).first.fill("2027-01-04")
    page.get_by_label("Academic period for phase 2").wait_for()
    page.get_by_label("Academic period for phase 1").select_option("lecture")
    page.wait_for_function("""() => document.querySelector('[aria-label="Academic period for phase 1"]').value === 'lecture'""")
    click("Approve and save collection")
    saved()
    group = [row for row in page.request.get(api + "/state").json()["phases"] if row.get("collection")]
    assert [row["academicType"] for row in group] == ["lecture", "independent"]
    assert group[0]["lectures"][0]["title"] == "Updated maps"
    assert not errors, errors
    print("Lecture planning, learning feedback, preview, rejection, approval, desktop and mobile, diary, duplication and snapshots passed.")
