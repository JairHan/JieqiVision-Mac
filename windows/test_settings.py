"""Check manual depth/thread inputs use the detected logical CPU count."""
import json
import tempfile
import time
from pathlib import Path

import app


def check(host):
    w = host.window
    sent = []
    deadlines = []
    started = None
    send = host.engine.send

    def record(cmd, **options):
        nonlocal started
        if cmd.startswith("go "):
            started = time.monotonic()
        elif cmd == "stop" and options.get("finish") and started is not None:
            deadlines.append(time.monotonic() - started)
        send(cmd, **options)
        sent.append(cmd)

    def wait(predicate):
        for _ in range(120):
            if predicate():
                return
            time.sleep(.1)
        raise AssertionError(
            (sent[-10:], w.evaluate_js("document.body.innerText.slice(-400)"))
        )

    def prefs():
        return json.loads(w.evaluate_js("localStorage.getItem('jq2:prefs') || '{}'"))

    def open_settings():
        if not w.evaluate_js("!!document.querySelector('.dialog .number-field')"):
            w.run_js("document.querySelector('button[title^=参数与外观]').click()")
            wait(lambda: w.evaluate_js("!!document.querySelector('.dialog input[aria-label=\"线程数\"]')"))

    def set_number(label, value):
        w.run_js(f"""(() => {{
          const input = document.querySelector('.dialog input[aria-label="{label}"]')
          input.value = '{value}'
          input.dispatchEvent(new Event('input', {{bubbles: true}}))
          input.dispatchEvent(new Event('change', {{bubbles: true}}))
        }})()""")

    def apply():
        w.run_js("""[...document.querySelectorAll('.dialog button')]
          .find(el => el.innerText.trim() === '应用设置').click()""")
        wait(lambda: not w.evaluate_js("!!document.querySelector('.dialog .number-field')"))

    host.engine.send = record
    try:
        wait(lambda: w.evaluate_js("typeof window.onStudyAction === 'function'"))
        cpu = w.evaluate_js("navigator.hardwareConcurrency")
        assert isinstance(cpu, int) and cpu >= 1, cpu
        expected_threads = min(64, cpu)
        open_settings()
        # Depth input is shown in fixed-depth mode.
        w.run_js("""(() => {
          const field = [...document.querySelectorAll('.dialog .field')]
            .find(el => el.innerText.trim().startsWith('搜索上限'))
          const select = field.querySelector('select')
          select.value = 'depth'
          select.dispatchEvent(new Event('change', {bubbles: true}))
        })()""")
        wait(lambda: w.evaluate_js("!!document.querySelector('.dialog input[aria-label=\"搜索深度\"]')"))
        controls = json.loads(w.evaluate_js("""(() => JSON.stringify({
          cpu: navigator.hardwareConcurrency,
          depth: (() => {
            const input = document.querySelector('.dialog input[aria-label="搜索深度"]')
            return {type: input.type, min: input.min, max: input.max,
                    value: input.value, hint: input.closest('.number-field').innerText.trim()}
          })(),
          threads: (() => {
            const input = document.querySelector('.dialog input[aria-label="线程数"]')
            return {type: input.type, min: input.min, max: input.max,
                    value: input.value, hint: input.closest('.number-field').innerText.trim()}
          })()
        }))()"""))
        assert controls["depth"]["type"] == "number", controls
        assert controls["depth"]["max"] == "128", controls
        assert controls["depth"]["hint"].startswith("1-128"), controls
        assert controls["threads"]["type"] == "number", controls
        assert controls["threads"]["max"] == str(expected_threads), controls
        assert controls["threads"]["hint"].startswith(f"1-{expected_threads}"), controls

        sizes = w.evaluate_js("""[...document.querySelectorAll(
            '.engine-settings .field > select, .engine-settings .field > .number-field'
          )].map(el => {
            const r = el.getBoundingClientRect()
            return [r.x, r.width, r.height]
          })""")
        assert len(sizes) >= 7 and all(size == sizes[0] for size in sizes), sizes
        print("Aligned controls:", sizes, flush=True)
        set_number("深度搜索用时上限", "1")
        set_number("搜索深度", "37")
        set_number("线程数", str(expected_threads))
        apply()
        wait(lambda: prefs().get("depth") == 37 and prefs().get("threads") == expected_threads)
        open_settings()
        saved = json.loads(w.evaluate_js("""(() => JSON.stringify({
          depth: document.querySelector('.dialog input[aria-label="搜索深度"]').value,
          threads: document.querySelector('.dialog input[aria-label="线程数"]').value
        }))()"""))
        assert prefs()["depthSeconds"] == 1
        assert w.evaluate_js("""document.querySelector('[aria-label="深度搜索用时上限"]').value""") == "1"
        assert saved == {"depth": "37", "threads": str(expected_threads)}, saved
        apply()

        # The manually entered thread count reaches the UCI engine, and the
        # manually entered depth is used as the search limit.
        w.run_js("window.onStudyAction(5)")
        wait(lambda: f"setoption name Threads value {expected_threads}" in sent)
        wait(lambda: "go depth 37" in sent)
        wait(lambda: deadlines and w.evaluate_js("!!document.querySelector('.variations .variation')"))
        assert len(deadlines) == 1 and .85 <= deadlines[0] < 1.8, deadlines
        print("Timed depth search returned a prediction:", deadlines, flush=True)
        wait(lambda: w.evaluate_js("!document.querySelector('.pane .actions .mdi-stop-circle-outline')"))

        # Values outside the advertised ranges are clamped on apply.
        open_settings()
        set_number("深度搜索用时上限", "999")
        set_number("搜索深度", "999")
        set_number("线程数", "999")
        apply()
        wait(lambda: prefs().get("depth") == 128 and prefs().get("threads") == expected_threads)
        open_settings()
        clamped = json.loads(w.evaluate_js("""(() => JSON.stringify({
          depth: document.querySelector('.dialog input[aria-label="搜索深度"]').value,
          threads: document.querySelector('.dialog input[aria-label="线程数"]').value
        }))()"""))
        assert prefs()["depthSeconds"] == 120
        assert clamped == {"depth": "128", "threads": str(expected_threads)}, clamped
        print(
            "Manual depth/threads inputs use logical CPUs:",
            {"cpu": cpu, "threads": expected_threads, "depth": 37},
            flush=True,
        )
        check.passed = True
    finally:
        w.destroy()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as path:
        app.HOME = Path(path)
        app.Samples = lambda: __import__("samples").Samples(app.HOME)
        app.main(check)
    assert getattr(check, "passed", False)
