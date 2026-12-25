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
        # A fixed-time search must not expose intermediate PVs as arrows or
        # candidate rows. Real engines emit many complete info lines during
        # these seconds, but the board only publishes the final bestmove result.
        raw_infos = []
        emit = host.engine.emit

        def capture_emit(name, data):
            text = data.get("text", "") if isinstance(data, dict) else ""
            if name == "onStudioEngine" and text.startswith("info ") and " pv " in text:
                raw_infos.append(text)
            return emit(name, data)

        host.engine.emit = capture_emit

        def arrow_state():
            return json.loads(w.evaluate_js("""(() => {
              const timer = document.querySelector('.thinking-time')
              return JSON.stringify({
                arrows: document.querySelectorAll('.study-board path[marker-end]').length,
                rows: document.querySelectorAll('.variations .variation').length,
                running: timer ? timer.classList.contains('running') : null,
                metrics: [...document.querySelectorAll('.metrics b')].map(el => el.innerText.trim())
              })
            })()"""))

        raw_infos.clear()
        choose("time", 5000, "go movetime 5000")
        w.run_js("""[...document.querySelectorAll('.tabs button')].find(el => el.innerText.trim() === '分析').click()""")
        wait(lambda: w.evaluate_js("!!document.querySelector('.thinking-time')"))
        wait(lambda: all(value != "—" for value in arrow_state()["metrics"][:2]))
        first_metrics = arrow_state()["metrics"]
        progressing = []
        samples = 0
        deadline = time.monotonic() + 3.0
        while time.monotonic() < deadline:
            state = arrow_state()
            assert state["running"], state
            assert state["arrows"] == 0 and state["rows"] == 0, state
            assert state["metrics"][0] != "—" and state["metrics"][1] != "—", state
            progressing.append(state["metrics"])
            samples += 1
            time.sleep(.1)
        assert samples >= 25 and len(raw_infos) > 1, (samples, len(raw_infos))
        assert any(entry[:2] != first_metrics[:2] for entry in progressing), progressing
        wait(lambda: bool(host.moves.best))
        wait(lambda: not arrow_state()["running"])
        final = arrow_state()
        assert final["arrows"] >= 1 and final["rows"] >= 1, final
        time.sleep(.4)
        assert arrow_state() == final
        print("Final-only arrows:", samples, "thinking samples,", len(raw_infos), "raw PVs, final", final, flush=True)
        print("Live metrics:", first_metrics[:2], "->", progressing[-1][:2], flush=True)
        check.passed = True
    finally:
        w.destroy()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as path:
        app.HOME = Path(path)
        app.Samples = lambda: __import__('samples').Samples(app.HOME)
        app.main(check)
    assert getattr(check, "passed", False)
