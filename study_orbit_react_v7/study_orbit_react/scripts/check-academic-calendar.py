"""Run from the app directory with Python Playwright, Chromium and free dev ports."""

from contextlib import ExitStack
from os import environ
from subprocess import Popen
from tempfile import TemporaryDirectory
from time import sleep
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright


with TemporaryDirectory(prefix="study-orbit-academic-browser-") as root, ExitStack() as cleanup:
    for script, url in [
        ("server/index.js", "http://127.0.0.1:8766/api/health"),
        ("node_modules/vite/bin/vite.js", "http://127.0.0.1:5173"),
    ]:
        process = Popen(["node", script], env={**environ, "STUDY_ORBIT_DATA_ROOT": root})
        cleanup.callback(process.wait, timeout=5)
        cleanup.callback(process.terminate)
        for _ in range(100):
            assert process.poll() is None
            try:
                urlopen(url, timeout=1).close()
                break
            except OSError:
                sleep(0.1)
        else:
            raise RuntimeError(f"Local server unavailable at {url}")

    playwright = cleanup.enter_context(sync_playwright())
    browser = playwright.chromium.launch(executable_path=environ.get("CHROMIUM", "/usr/bin/chromium"))
    cleanup.callback(browser.close)
    page = browser.new_page(timezone_id="Europe/Rome")
    page.clock.set_fixed_time("2026-12-24T08:00:00+01:00")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    base = "http://127.0.0.1:5173"
    slots = [
        {"id": f"math-{day}", "day": day, "start": 540, "end": 960, "subjectId": "math",
         **({"fixed": True} if day == 5 else {})}
        for day in range(6)
    ]
    state = {
        "version": 7, "theme": "light", "phase": "winter", "blocks": {}, "notes": {},
        "handoffs": {}, "audioItems": [], "phases": [{
            "id": "winter", "name": "Winter term",
            "subjects": [{"id": "math", "name": "Mathematics", "tier": "A", "color": "#123456",
                          "deadlines": [{"id": "lab", "name": "Lab", "status": "open", "importance": "high",
                                         "date": "2027-01-03", "requiredHours": 35}]}],
            "slots": slots, "targetHours": {"math": 42},
            "availability": {"name": "Morning and afternoon", "windows": [
                {"id": f"window-{row['day']}", "day": row["day"], "start": row["start"],
                 "end": row["end"], "kind": "study"} for row in slots
            ]},
        }],
    }
    api = base + "/api"
    assert page.request.put(api + "/state", data=state).ok
    page.goto(base)
    page.get_by_role("button", name="Calendar", exact=True).click()
    week = page.get_by_role("region", name="Weekly timetable", exact=True)
    expect(week.get_by_role("group", name="Friday, 25 December 2026").get_by_role("button")).to_have_count(1)
    week.get_by_role("button", name="Friday 25 Dec").click()
    page.get_by_role("button", name="Add rest day for 2026-12-25").click()
    page.locator(".academic-calendar").get_by_label("End date", exact=True).fill("2027-01-01")
    page.once("dialog", lambda dialog: dialog.dismiss())
    page.get_by_role("button", name="Today", exact=True).click()
    expect(page.get_by_text("Unsaved calendar", exact=True)).to_be_visible()
    expect(page.locator(".academic-calendar").get_by_label("End date", exact=True)).to_have_value("2027-01-01")
    page.get_by_label("Repeat annually", exact=True).check()
    page.get_by_role("button", name="Review changes", exact=True).click()
    expect(page.get_by_text("locked commitment conflicts in the reviewed dates")).to_be_visible()
    apply = page.get_by_role("button", name="Apply calendar changes", exact=True)
    expect(apply).to_be_disabled()
    page.get_by_label("Keep locked commitments and show conflicts").check()
    apply.click()
    expect(page.get_by_text("Academic calendar saved locally.")).to_be_visible()
    page.get_by_role("button", name="Calendar", exact=True).click()
    expect(week.get_by_role("group", name="Friday, 25 December 2026").get_by_role("button")).to_have_count(0)
    expect(week.get_by_role("group", name="Saturday, 26 December 2026").get_by_text("Locked · Calendar conflict")).to_be_visible()
    page.get_by_role("button", name="Next calendar week", exact=True).click()
    expect(week.get_by_role("group", name="Friday, 1 January 2027").get_by_role("button")).to_have_count(0)
    expect(page.get_by_role("heading", name="Mandatory deadline shortfalls")).to_be_visible()
    page.get_by_role("button", name="Next calendar week", exact=True).click()
    expect(week.get_by_role("group", name="Friday, 8 January 2027").get_by_role("button")).to_have_count(1)

    page.get_by_role("button", name="Academic Calendar", exact=True).click()
    page.get_by_label("Show Italian national holidays").check()
    page.get_by_text("New Year’s Day · Calendar only", exact=True).click()
    page.get_by_role("checkbox", name="Show this holiday", exact=True).uncheck()
    page.get_by_role("button", name="Add event", exact=True).click()
    reduced = page.locator(".academic-calendar details[open]")
    reduced.get_by_label("Event name", exact=True).fill("Travel day")
    reduced = page.locator(".academic-calendar details").filter(has_text="Travel day · 2027-01-08")
    reduced.get_by_label("Availability", exact=True).select_option("reduced")
    reduced.get_by_label("Maximum study hours per date", exact=True).fill("3")
    page.get_by_role("button", name="Review changes", exact=True).click()
    expect(page.get_by_text("38h", exact=True).first).to_be_visible()
    apply.click()
    expect(page.get_by_text("✓ Saved locally")).to_be_visible()
    saved = page.request.get(api + "/state").json()
    assert saved["phases"] == state["phases"]
    assert saved["academicCalendar"]["holidays"]["new-year"]["enabled"] is False
    assert saved["academicCalendar"]["events"][1]["minutes"] == 180
    backup = page.request.post(api + "/backups", data={"timeZone": "Europe/Rome"}).json()
    assert "name" in backup
    assert page.request.put(api + "/state", data=state).ok
    assert page.request.post(api + f"/backups/{backup['name']}/restore", data={}).ok
    page.reload()
    page.get_by_role("button", name="Calendar", exact=True).click()
    page.get_by_role("button", name="Academic Calendar", exact=True).click()
    expect(page.get_by_text("Travel day · 2027-01-08 · Limit available hours", exact=True)).to_be_visible()
    assert not errors, errors
    print("Academic Calendar Chromium checks passed")
