"""Check the local position library saves final analysis and reuses exact hits without a new engine search."""
import json
import tempfile
import time
from pathlib import Path

import app


def check(host):
    w = host.window
    sent = []
    send = host.engine.send

    def record(cmd):
        send(cmd)
        if cmd.startswith("go "):
            sent.append(cmd)

    def wait(predicate):
        for _ in range(150):
            if predicate():
                return
            time.sleep(.1)
        raise AssertionError((sent[-6:], w.evaluate_js("document.body.innerText.slice(-600)")))

    def prefs():
        return json.loads(w.evaluate_js("localStorage.getItem('jq2:prefs') || '{}'"))

    def state():
        return json.loads(w.evaluate_js("""(() => {
          const button = document.querySelector('.pane .actions .standard.solid')
          return JSON.stringify({
            hit: !!document.querySelector('.library-hit'),
            running: !!document.querySelector('.pane .actions .mdi-stop-circle-outline'),
            arrows: document.querySelectorAll('.study-board path[marker-end]').length,
            rows: document.querySelectorAll('.variations .variation').length,
            button: button ? button.innerText.trim() : '',
            count: document.querySelector('.library-row .smalltext')?.innerText.trim() || '',
            header: document.querySelector('.summary .overline')?.innerText.trim() || ''
          })
        })()"""))

    def set_switch(label, expected, prop):
        w.run_js("document.querySelector('.analysis-tools').open = true")
        w.run_js(f"""(() => {{
          const label = [...document.querySelectorAll('label.switch')]
            .find(el => el.innerText.includes('{label}'))
          label.querySelector('input').click()
        }})()""")
        wait(lambda: prefs().get(prop) is expected)

    def play_move(file1, rank1, file2, rank2):
        w.run_js(f"""(() => {{
          const board = document.querySelector('.study-board')
          board.setPointerCapture = () => {{}}
          const draw = (type, file, rank) => {{
            const pt = new DOMPoint(76 + file * 100, 76 + rank * 100).matrixTransform(board.getScreenCTM())
            board.dispatchEvent(new PointerEvent(type, {{
              bubbles: true, button: 0, pointerId: 1, clientX: pt.x, clientY: pt.y
            }}))
          }}
          draw('pointerdown', {file1}, {rank1})
          draw('pointerup', {file1}, {rank1})
          draw('pointerdown', {file2}, {rank2})
          draw('pointerup', {file2}, {rank2})
        }})()""")

    host.engine.send = record
    try:
        wait(lambda: w.evaluate_js("typeof window.onStudyAction === 'function'"))
        assert host.engine.proc is None and not sent
        w.run_js("window.onStudyAction(5)")
        wait(lambda: bool(host.moves.best) and not state()["running"])
        w.run_js("document.querySelector('.analysis-tools').open = true")
        wait(lambda: state()["count"] == "尚无缓存")
        assert w.evaluate_js("""(() => {
          const label = [...document.querySelectorAll('label.switch')]
            .find(el => el.innerText.includes('本地局面库'))
          return label.querySelector('input').checked === false
        })()"""), "local analysis library should be off by default"

        set_switch("本地局面库", True, "analysisLibrary")
        before = len(sent)
        w.run_js("document.querySelector('.pane .actions .standard.solid').click()")
        wait(lambda: len(sent) > before)
        wait(lambda: not state()["running"])
        wait(lambda: state()["count"] == "已保存 1 个局面")
        assert state()["hit"] is False
        print("Initial final analysis saved:", sent[-1], flush=True)

        set_switch("分析对手", True, "analyzeOpponent")
        go_before = len(sent)
        play_move(7, 7, 4, 7)  # 红方 h2e2，轮到黑方
        wait(lambda: len(sent) > go_before)
        wait(lambda: not state()["running"])
        wait(lambda: state()["count"] == "已保存 2 个局面")
        print("Opponent position saved:", sent[-1], flush=True)

        go_before = len(sent)
        w.run_js("document.querySelector('button[title^=悔棋]').click()")
        wait(lambda: state()["hit"] and not state()["running"])
        cached = state()
        assert cached["button"] == "重新分析", cached
        assert cached["header"] == "红方 · 本地局面库", cached
        assert cached["arrows"] >= 1 and cached["rows"] >= 1, cached
        time.sleep(.4)
        assert len(sent) == go_before, ("cache hit called the engine", sent[-4:])
        assert state()["hit"], state()
        print("Cache hit reused:", cached, flush=True)

        w.run_js("document.querySelector('.pane .actions .standard.solid').click()")
        wait(lambda: len(sent) > go_before)
        wait(lambda: not state()["running"])
        time.sleep(.3)
        reanalyzed = state()
        assert reanalyzed["hit"] is False and reanalyzed["button"] == "开始分析", reanalyzed
        print("Reanalyze bypassed cache and refreshed:", sent[-1], flush=True)

        set_switch("本地局面库", False, "analysisLibrary")
        go_before = len(sent)
        w.run_js("document.querySelector('button[title^=下一步]').click()")
        wait(lambda: len(sent) > go_before)
        wait(lambda: not state()["running"])
        disabled = state()
        assert disabled["hit"] is False and disabled["count"] == "已保存 2 个局面", disabled
        print("Disabled library computed normally:", sent[-1], flush=True)

        set_switch("本地局面库", True, "analysisLibrary")
        go_before = len(sent)
        w.run_js("document.querySelector('.pane .actions .standard.solid').click()")
        wait(lambda: state()["hit"] and not state()["running"])
        time.sleep(.3)
        assert len(sent) == go_before, ("re-enabled cache missed", sent[-4:])
        assert state()["button"] == "重新分析", state()

        w.run_js("window.__libraryReloadMarker = true; location.reload()")

        def reloaded():
            try:
                return w.evaluate_js(
                    "window.__libraryReloadMarker === undefined && document.querySelectorAll('.man').length === 32"
                )
            except Exception:
                return False

        wait(reloaded)
        # 新版启动时引擎待命，刷新后需再次主动请求分析才会查本地库。
        w.run_js("window.onStudyAction(5)")
        wait(lambda: state()["hit"] and not state()["running"])
        w.run_js("document.querySelector('.analysis-tools').open = true")
        wait(lambda: state()["count"] == "已保存 2 个局面")
        persisted = state()
        assert persisted["hit"] and persisted["button"] == "重新分析", persisted
        print("Library persisted across reload:", persisted, flush=True)

        w.run_js("""[...document.querySelectorAll('.library-row button')]
          .find(el => el.innerText.trim() === '清空').click()""")
        wait(lambda: state()["count"] == "尚无缓存" and not state()["hit"])
        cleared = state()
        assert cleared["button"] == "开始分析", cleared
        print("Cleared local analysis library:", cleared, flush=True)
        check.passed = True
    finally:
        w.destroy()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as path:
        app.HOME = Path(path)
        app.Samples = lambda: __import__('samples').Samples(app.HOME)
        app.main(check)
    assert getattr(check, "passed", False)
