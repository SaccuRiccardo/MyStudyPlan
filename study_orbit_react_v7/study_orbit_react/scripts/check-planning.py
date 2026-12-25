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
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.clock.set_fixed_time("2026-12-24T01:00:00Z")
    page.goto("http://127.0.0.1:5173")

    def click(name):
        page.get_by_role("button", name=name, exact=True).click()

    def fill(label, value):
        page.get_by_label(label, exact=True).fill(value)

    def saved():
        page.get_by_text("Saved locally", exact=False).first.wait_for()

    def fits():
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    def more_section(name):
        click("More")
        click(name)

    click("Create a phase")
    page.get_by_text("Independent Study Period", exact=True).click()
    assert page.locator(".step-heading h3:focus").count() == 1
    assert page.locator(".orbit-shell").evaluate("el => el.inert")
    for width, height in [(320, 640), (844, 390)]:
        page.set_viewport_size({"width": width, "height": height})
        fits()
        assert page.get_by_role("button", name="Continue", exact=True).evaluate("""button => {
            const footer = button.closest('.planner-footer').getBoundingClientRect();
            const rect = button.getBoundingClientRect();
            return rect.top >= footer.top && rect.bottom <= Math.min(innerHeight, footer.bottom);
        }""")
    page.set_viewport_size({"width": 1280, "height": 800})
    lane = page.locator('.availability-lane[data-day="0"]')
    page.locator(".availability-calendar-scroll").scroll_into_view_if_needed()
    box = lane.bounding_box()
    x = box["x"] + box["width"] / 2
    # From the 09:00 cell to the 10:30 cell in the 07:00-based grid.
    page.mouse.move(x, box["y"] + 68)
    page.mouse.down()
    page.mouse.move(x, box["y"] + 116, steps=6)
    page.mouse.up()
    assert lane.get_by_role("button", name="Edit study window, Monday 09:00–11:00").count() == 1
    assert "2h available" in page.locator(".planner-dialog .capacity-banner").inner_text()
    click("Unavailable time")
    page.mouse.click(x, box["y"] + 100)
    assert "1.5h available" in page.locator(".planner-dialog .capacity-banner").inner_text()
    click("Edit unavailable window, Monday 10:00–10:30")
    assert page.locator(".planner-dialog").get_by_label("Monday window 2 start", exact=True).evaluate("el => el === document.activeElement")
    page.locator(".planner-dialog").get_by_label("Monday window 2 end", exact=True).fill("11:00")
    assert lane.get_by_role("button", name="Edit unavailable window, Monday 10:00–11:00").count() == 1
    page.get_by_text("Study presets and notes").click()
    click("Start with 3 + 2 + 2")
    click("Continue")
    for subject in ("Algebra", "History"):
        page.locator("#newSubjectName").fill(subject)
        click("Add subject")
    click("Continue")
    fill("Effort for Algebra", "8")
    fill("Exam date for Algebra", "2027-01-11")
    click("Add deadline for Algebra")
    fill("Deadline name for Algebra, deadline 1", "Quiz")
    fill("Due date for Algebra, deadline 1", "2026-12-27")
    fill("Hours still needed for Algebra, deadline 1", "2")
    click("Continue")
    click("Suggest hours by priority")
    planner = page.locator(".planner-content")
    limits = planner.locator(".goal-limits").first
    minimum = planner.get_by_label("Algebra weekly minimum hours", exact=True)
    assert not minimum.is_visible()
    limits.locator("summary").focus()
    page.keyboard.press("Enter")
    assert minimum.is_visible()
    minimum.fill("1")
    limits.locator("summary").click()
    assert not minimum.is_visible() and minimum.input_value() == "1"
    limits.locator("summary").click()
    minimum.fill("")
    planner.get_by_text("Advanced optimisation settings").click()
    weight = planner.get_by_label("Reduce subject switches")
    weight.fill("0.3")
    click("Reset optimisation defaults")
    assert weight.input_value() == "0.04"
    weight.fill("0.2")
    click("Fill timetable")
    page.get_by_text("Review sessions").wait_for()
    click("Continue")
    planner.get_by_text("Daily workload and deadlines", exact=False).click()
    assert planner.locator("tbody tr").count() == 7
    assert "Covered" in planner.inner_text()
    fits()
    fill("Phase name", "Spring")
    click("Save phase")
    saved()

    # Today links directly to the right session. Keep edits on a cancelled exit.
    click("Study log")
    assert page.locator("h1:focus").inner_text() == "Study diary"
    metadata = page.locator(".diary-form-meta")
    assert "09:00" in metadata.inner_text()
    metadata.locator("summary").click()
    assert page.get_by_label("Study date", exact=True).is_disabled()
    fill("What I studied / did today", "Draft review")
    page.once("dialog", lambda dialog: dialog.dismiss())
    click("Today")
    assert page.get_by_label("What I studied / did today").input_value() == "Draft review"
    page.once("dialog", lambda dialog: dialog.accept())
    click("Today")
    click("Subjects")
    page.locator(".subject-actions summary").first.click()
    click("Edit subject Algebra")
    assert page.get_by_label("Subject name", exact=True).evaluate("el => el === document.activeElement")
    click("Cancel")
    click("Pomodoro")
    assert page.locator(".pomodoro-start").is_visible()
    assert not page.get_by_label("Background sound volume").is_visible()
    page.locator(".pomodoro-soundscape summary").click()
    assert page.get_by_label("Background sound volume").is_visible()
    click("Today")

    # The mobile agenda and desktop grid represent the same dated occurrences.
    assert page.locator(".hero").is_visible()
    assert not page.locator("#timetable, .phase-actions, .focus-shelf").filter(visible=True).count()
    click("Calendar")
    assert page.locator("h1:focus").inner_text() == "Calendar"
    calendar = page.locator("#timetable")
    cells = calendar.locator(".calendar-session")
    count = cells.count()
    assert count > 0
    assert calendar.locator('[aria-current="date"]').count() == 1
    assert "Quiz" in calendar.inner_text()
    assert cells.first.evaluate("""button => {
        const [start,end] = button.querySelector('span').textContent.split('–')
          .map(clock => clock.split(':').reduce((hours, minutes) => 60*hours + Number(minutes), 0));
        return Math.abs(button.getBoundingClientRect().height - (end-start)*0.8) < 1;
    }""")
    page.set_viewport_size({"width": 320, "height": 640})
    page.locator(".week-agenda").wait_for()
    fits()
    assert cells.count() == count
    click("More")
    page.get_by_role("button", name="Planning", exact=True).focus()
    page.keyboard.press("Escape")
    assert page.locator(".orbit-nav button:focus").inner_text() == "More"
    assert not page.locator("#more-sections").is_visible()
    calendar.get_by_role("button", name="Today", exact=True).click()
    page.locator('.calendar-day-heading[aria-current="date"]:focus').wait_for()
    click("Show grid")
    click("Show agenda")
    page.set_viewport_size({"width": 1280, "height": 800})
    page.locator(".week-calendar-grid").wait_for()
    click("Settings")
    page.get_by_role("button", name="Backups", exact=True).focus()
    page.keyboard.press("Enter")
    page.locator(".backup-dialog").wait_for()
    page.keyboard.press("Shift+Tab")
    assert page.locator(".backup-dialog :focus").count() == 1
    page.keyboard.press("Escape")
    assert page.locator(".utility-row button:focus").inner_text() == "Backups"

    # Simulate the approach of an exam without modifying accepted goals.
    page.clock.set_fixed_time("2027-01-05T01:00:00Z")
    page.reload()
    page.locator(".review-link").click()
    assert page.locator("#recommendations:focus").is_visible()
    page.get_by_text("Reasons and priority changes").click()
    assert "→" in page.locator(".recommendation-review details[open]").inner_text()
    click("Preview timetable")
    page.get_by_role("heading", name="Timetable preview").wait_for()
    click("Dismiss")
    page.clock.set_fixed_time("2026-12-24T01:00:00Z")
    page.reload()
    click("Settings")
    click("Dark theme")
    page.set_viewport_size({"width": 390, "height": 844})
    more_section("Planning")
    page.get_by_text("Plan a phase collection").click()
    fill("Collection name", "Finals")
    assert page.get_by_label("Effort for Algebra").input_value() == "8"
    assert page.get_by_label("Reduce subject switches").input_value() == "0.2"
    click("Generate preview")
    page.get_by_text("Edit configuration").wait_for()
    fits()
    page.get_by_label("Phase name", exact=True).first.fill("Review week")
    click("Approve and save collection")
    saved()
    selected = page.locator(".phase-choice.selected")
    assert "Spring" in selected.inner_text()
    page.locator(".phase-filter").select_option(label="Finals")
    page.get_by_role("button", name="Select today’s phase").click()
    more_section("Planning")
    assert "Review week" in selected.inner_text()
    page.locator(".phase-choice").last.click()
    saved()
    more_section("Planning")
    last = selected.inner_text()
    page.reload()
    more_section("Planning")
    assert selected.inner_text() == last
    page.locator(".phase-filter").select_option(label="Standalone phases")
    page.locator(".phase-choice").first.click()
    saved()
    page.reload()
    more_section("Planning")
    assert "Spring" in selected.inner_text()
    fits()

    more_section("Settings")
    click("Backups")
    page.locator(".backup-dialog").get_by_role("button", name="Save State").click()
    page.locator(".backup-entry").first.wait_for()
    click("Close backups")
    more_section("Planning")
    page.get_by_role("button", name="Select today’s phase").click()
    saved()
    more_section("Settings")
    click("Backups")
    page.once("dialog", lambda dialog: dialog.accept())
    page.locator(".backup-entry button").first.click()
    page.locator(".backup-dialog").wait_for(state="hidden")
    more_section("Planning")
    assert "Spring" in selected.inner_text()
    # Discard an edited duplicate. Neither the accepted plan nor its preferences change.
    api = "http://127.0.0.1:8766/api/state"
    state = page.request.get(api).json()
    page.get_by_title("Duplicate phase").click()
    fill("Phase name", "Discard this copy")
    page.once("dialog", lambda dialog: dialog.accept())
    click("Close planner")
    planner.wait_for(state="hidden")
    assert page.request.get(api).json()["phases"] == state["phases"]

    # Simulate a saved manual edit in the isolated API, retaining stale preview totals.
    group = [p for p in state["phases"] if p.get("collection")]
    assert len(group) >= 2
    group[0]["slots"] = []
    state["phase"] = group[1]["id"]
    assert page.request.put(api, data=state).ok
    page.reload()
    click("Calendar")
    page.get_by_text("Weekly time and workload ·", exact=False).click()
    page.get_by_text("Daily workload and deadlines", exact=False).click()
    page.get_by_text("Quiz · 2026-12-27 · 0 min on time · 120 min short", exact=False).wait_for()
    fits()
    # Consecutive subject sessions are grouped in both views. The original
    # session IDs and times still select the individual diary records.
    phase = state["phases"][0]
    algebra, history = [subject["id"] for subject in phase["subjects"]]
    phase["slots"] = [
        {"id": sid, "day": 3, "start": start, "end": end, "subjectId": sid_subject}
        for sid, start, end, sid_subject in [
            ("first", 540, 600, algebra), ("second", 600, 660, algebra),
            ("different", 660, 720, history), ("after-gap", 840, 900, algebra),
        ]
    ]
    state["phase"] = phase["id"]
    assert page.request.put(api, data=state).ok
    page.reload()
    click("Calendar")
    grouped = calendar.locator('.calendar-session[aria-haspopup="dialog"]')
    grouped.wait_for()
    assert cells.count() == 3 and grouped.count() == 1
    assert "09:00–11:00" in grouped.inner_text()
    page.locator(".session-group summary").click()
    assert page.locator(".session-group .session:visible").count() == 2
    grouped.click()
    chooser = page.get_by_role("dialog", name="Algebra study sessions")
    chooser.get_by_role("button", name="10:00–11:00").click()
    assert "10:00–11:00" in page.locator(".diary-form-meta").inner_text()
    click("Back to calendar")
    page.set_viewport_size({"width": 1280, "height": 800})
    grouped.click()
    chooser.wait_for()
    page.keyboard.press("Escape")
    assert grouped.evaluate("button => button === document.activeElement")
    assert page.request.get(api).json()["phases"][0]["slots"] == phase["slots"]
    fits()
    touch = browser.new_page(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True, timezone_id="UTC")
    touch.on("pageerror", lambda error: errors.append(str(error)))
    touch.goto("http://127.0.0.1:5173")
    for label in ("More", "Planning", "Create a phase"):
        touch.get_by_role("button", name=label, exact=True).tap()
    touch.get_by_text("Independent Study Period", exact=True).tap()
    touch.locator(".availability-calendar-scroll").scroll_into_view_if_needed()
    box = touch.locator('.availability-lane[data-day="0"]').bounding_box()
    touch.touchscreen.tap(box["x"] + box["width"] / 2, box["y"] + 68)
    assert touch.get_by_role("button", name="Edit study window, Monday 09:00–09:30").count() == 1
    assert touch.evaluate("document.documentElement.scrollWidth <= innerWidth")
    touch.close()
    assert not errors, errors
    print("Planning, recommendations, collections, persistence and restore passed.")
