import os, tempfile, subprocess, time, urllib.request, json, socket
from contextlib import ExitStack
from playwright.sync_api import sync_playwright
def req(url, data=None):
    r=urllib.request.Request(url,data=json.dumps(data).encode() if data else None,headers={'Content-Type':'application/json'},method='PUT' if data else 'GET')
    return json.load(urllib.request.urlopen(r))
api='http://127.0.0.1:8766/api/state'
with tempfile.TemporaryDirectory() as root, ExitStack() as stack:
    for port in (8766,5173):
        with socket.socket() as sock:
            sock.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1)
            sock.bind(('127.0.0.1',port))
    for cmd in (['node','server/index.js'],['node','node_modules/vite/bin/vite.js']):
        proc=subprocess.Popen(cmd,env={**os.environ,'STUDY_ORBIT_DATA_ROOT':root},stdout=subprocess.DEVNULL)
        stack.callback(proc.wait, timeout=5)
        stack.callback(proc.terminate)
    for i in range(100):
        try: state=req(api);break
        except OSError: time.sleep(.1)
    subject=dict(id='a',name='Algebra',tier='A',color='#123456')
    phase=dict(id='p',name='Semester',subjects=[subject],targetHours={'a':1},totalTarget=1,manualTargets={},smartPlanning=True,slots=[],availability=dict(name='Week',windows=[dict(id='w',day=6,start=540,end=720,kind='study')]))
    state.update(phase='p',subjects=[subject],phases=[phase]);req(api,state)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
        page=browser.new_page(); page.on('pageerror',lambda e: print(e));page.set_default_timeout(8000)
        page.goto('http://127.0.0.1:5173')
        def click(label): page.get_by_role('button',name=label,exact=True).click()
        click('Planning')
        click('Preview timetable');page.get_by_role('heading',name='Timetable preview').wait_for()
        click('Dismiss');page.reload();click('Planning');page.get_by_text('Recommendation dismissed.').wait_for()
        click('Recalculate recommendations');click('Reject');page.reload();click('Planning');page.get_by_text('Recommendation rejected.').wait_for()
        click('Recalculate recommendations');click('Accept hours into draft');page.get_by_role('button',name='Save phase').wait_for()
        assert req(api)['phases'][0]['targetHours']=={'a':1}
        page.reload();click('Planning');page.get_by_text('Suggested hours accepted into a draft.').wait_for()
        click('Recalculate recommendations');click('Accept hours into draft');click('Save phase')
        for i in range(40):
            if req(api)['phases'][0]['targetHours']=={'a':3}:break
            time.sleep(.1)
        assert req(api)['phases'][0]['targetHours']=={'a':3}
        page.reload();click('Planning');page.get_by_text('No meaningful allocation change.').wait_for()
        print('Chromium verified preview, dismiss, reject, draft, explicit save and reload against isolated file API')
