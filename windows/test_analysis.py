"""Check Studio search limits and settings persistence against a real UCI process."""
import json
import tempfile
import time
from pathlib import Path

import app
from test_windows import fixture, REGION


def check(host):
    w = host.window
    sent = []
    send = host.engine.send

    def record(cmd, **options):
        send(cmd, **options)
        if cmd.startswith("go "):
            sent.append(cmd)

    def wait(predicate):
        for _ in range(100):
            if predicate():
                return
            time.sleep(.1)
        raise AssertionError((sent, w.evaluate_js("document.body.innerText.slice(-400)")))

    def choose(mode, value, command):
        w.run_js("document.querySelector('button[title^=参数与外观]').click()")
        wait(lambda: w.evaluate_js("!!document.querySelector('.dialog select')"))
        for label, option in (("搜索上限", mode), ("深度" if mode == "depth" else "每步用时", value)):
            w.run_js(f"""(() => {{
                const field = [...document.querySelectorAll('.dialog .field')].find(el => el.innerText.trim().startsWith('{label}'))
                const input = field.querySelector('select')
                input.value = '{option}'
                input.dispatchEvent(new Event('change', {{bubbles:true}}))
            }})()""")
            time.sleep(.2)
        w.run_js("""[...document.querySelectorAll('.dialog button')].find(el => el.innerText.trim() === '应用设置').click()""")
        wait(lambda: sent and sent[-1] == command)
        prefs = json.loads(w.evaluate_js("localStorage.getItem('jq2:prefs')"))
        assert prefs['mode'] == mode and prefs['depth' if mode == 'depth' else 'ms'] == value
        print(command, flush=True)

    host.engine.send = record
    try:
        wait(lambda: w.evaluate_js("typeof window.onStudyAction === 'function'"))
        assert host.engine.proc is None and not sent
        w.run_js("window.onStudyAction(5)")
        wait(lambda: host.moves.best)
        def elapsed():
            return w.evaluate_js("document.querySelector('.thinking-time').textContent.trim().slice(-7)")

        wait(lambda: w.evaluate_js("!!document.querySelector('.thinking-time:not(.running)')"))
        finished = elapsed()
        time.sleep(.3)
        assert finished != "00:00.0" and elapsed() == finished
        for size in (None, (960, 680)):
            if size:
                w.resize(*size)
                time.sleep(.4)
            assert w.evaluate_js("""(() => {
              const row = document.querySelector('.search-controls')
              const [left, timer, right] = [...row.children].map(el => el.getBoundingClientRect())
              return row.scrollWidth <= row.clientWidth + 1 && left.right < timer.left &&
                timer.right < right.left && timer.height < 32
            })()""")
        w.run_js("document.querySelector('.pane button .mdi-chart-line').closest('button').click()")
        wait(lambda: w.evaluate_js("!!document.querySelector('.thinking-time.running')"))
        start = elapsed()
        time.sleep(.35)
        assert start < elapsed() < finished
        w.run_js("document.querySelector('.pane .mdi-stop-circle-outline').closest('button').click()")
        wait(lambda: w.evaluate_js("!!document.querySelector('.thinking-time:not(.running)')"))
        stopped = elapsed()
        time.sleep(.35)
        assert elapsed() == stopped and stopped != "00:00.0"
        print("Timer: completed", finished, "restarted", start, "stopped", stopped)
        frame = host.scan(fixture(), REGION)
        w.run_js("window.onScanStatus({state:'image',label:'test',session:1})")
        w.run_js("window.onScanBoxes(" + json.dumps(frame) + ")")
        wait(lambda: w.evaluate_js("document.body.innerText.includes('图片已识别')"))
        choose("depth", 30, "go depth 30")
        choose("time", 1500, "go movetime 1500")
        check.passed = True
    finally:
        w.destroy()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as path:
        app.HOME = Path(path)
        app.Samples = lambda: __import__('samples').Samples(app.HOME)
        app.main(check)
    assert getattr(check, "passed", False)
