"""Batch library checks using a temporary WebView2 profile and real Windows engines."""
import json
import re
import sys
import tempfile
import time
from pathlib import Path

import app


def check(host):
    w = host.window
    js = w.evaluate_js
    sent = []
    send = host.engine.send

    def record(cmd, **options):
        if cmd.startswith('go '):
            sent.append(cmd)
        send(cmd, **options)

    def wait(predicate):
        for _ in range(220):
            if predicate():
                return
            time.sleep(.1)
        raise AssertionError((sent[-8:], js("document.body.innerText.slice(-650)")))

    def click(text):
        w.run_js(f"""[...document.querySelectorAll('button')]
            .find(b => b.innerText.trim() === '{text}').click()""")

    def generate(n):
        w.run_js(f"""(() => {{
          const input = document.querySelector('input[aria-label="新增局面数"]')
          input.value = '{n}'
          input.dispatchEvent(new Event('input', {{bubbles:true}}))
        }})()""")
        wait(lambda: js("!!document.querySelector('.dialog .solid:enabled')"))
        click('开始生成')

    def status():
        return js("document.querySelector('.generation-status')?.innerText || ''")

    def ready():
        return js("typeof window.onStudyAction === 'function' && !!document.querySelector('.library-row')")

    def library_count(n):
        return js(f"document.querySelector('.library-row').innerText.includes('已保存 {n} 个局面')")

    def close():
        w.run_js("document.querySelector('.dialog-head button').click()")
        wait(lambda: not js("!!document.querySelector('.dialog')"))

    host.engine.send = record
    try:
        wait(ready)
        w.resize(960, 680)
        click('预生成局面库')
        wait(lambda: js("!!document.querySelector('.dialog .number-field')"))
        assert js("""(() => {
          const dialog = document.querySelector('.dialog')
          const input = dialog.querySelector('input[aria-label="新增局面数"]')
          const rect = input.getBoundingClientRect()
          return rect.width > 40 && rect.right <= innerWidth && rect.left >= 0 &&
            dialog.scrollWidth <= dialog.clientWidth + 1
        })()""")
        generate(3)
        wait(lambda: '生成完成' in status())
        print(status(), sent, flush=True)
        failed = int(re.search(r'(\d+) 个未取得', status())[1])
        assert 3 + failed <= len(sent) <= 4 + failed
        assert all(c == 'go movetime 1100' for c in sent)
        wait(lambda: library_count(3))
        before = len(sent)
        generate(1)
        wait(lambda: '生成完成' in status() and '1 / 1' in status())
        assert len(sent) - before == 1 + int(re.search(r'(\d+) 个未取得', status())[1])
        if not failed:
            assert '已跳过 3' in status(), status()
        print('Deduplication:', status(), flush=True)
        generate(100)
        wait(lambda: '1 / 100' in status())
        click('停止生成')
        wait(lambda: '已停止' in status())
        print('Stop:', status(), flush=True)
        close()
        wait(lambda: library_count(5))
        w.run_js("window.__oldPage = true; location.reload()")
        wait(lambda: js("!window.__oldPage") and ready())
        wait(lambda: library_count(5))
        before = len(sent)
        w.run_js('window.onStudyAction(5)')
        wait(lambda: js("!!document.querySelector('.library-hit')"))
        assert len(sent) == before
        print('Reloaded and hit precomputed result without searching', flush=True)
        prefs = json.loads(js("localStorage.getItem('jq2:prefs')"))
        prefs.update(mode='depth', depth=5, threads=1, pv=1, variant='xiangqi')
        w.run_js("localStorage.setItem('jq2:prefs'," + json.dumps(json.dumps(prefs)) + ");window.__oldPage=true;location.reload()")
        wait(lambda: js("!window.__oldPage") and ready())
        click('预生成局面库')
        generate(2)
        wait(lambda: '生成完成' in status())
        assert sent[-2:] == ['go depth 5'] * 2, sent
        close()
        wait(lambda: library_count(7))
        before = len(sent)
        w.run_js('window.onStudyAction(5)')
        wait(lambda: js("!!document.querySelector('.library-hit')"))
        assert len(sent) == before
        print('Xiangqi depth 5: 2 positions, exact hit', flush=True)
        # Select a legal first move different from the cached best move.
        w.run_js("""(() => {
          const board = document.querySelector('.study-board')
          board.setPointerCapture = () => {}
          for (const [x,y] of [[0,6],[0,5]]) {
            const p = new DOMPoint(76+x*100,76+y*100).matrixTransform(board.getScreenCTM())
            for (const type of ['pointerdown','pointerup'])
              board.dispatchEvent(new PointerEvent(type, {bubbles:true, button:0,
                pointerId:1, clientX:p.x, clientY:p.y}))
          }
        })()""")
        wait(lambda: not js("!!document.querySelector('.library-hit')"))
        click('预生成局面库')
        w.run_js("""(() => {
          const el=document.querySelector('.dialog select')
          el.selectedIndex=1
          el.dispatchEvent(new Event('change',{bubbles:true}))
        })()""")
        generate(100)
        wait(lambda: '生成完成' in status())
        print('Current board:', status(), flush=True)
        close()
        wait(lambda: library_count(107))
        before = len(sent)
        w.run_js('window.onStudyAction(5)')
        wait(lambda: js("!!document.querySelector('.library-hit')"))
        assert len(sent) == before
        print('Current board hit without a new search', flush=True)
        check.passed = True
    finally:
        w.destroy()


if __name__ == '__main__':
    if len(sys.argv) > 1:
        app.PAGE = Path(sys.argv[1]).resolve(strict=True).as_uri()
        app.VENDOR = Path(sys.argv[1]).resolve().parents[1]
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as path:
        app.HOME = Path(path)
        app.Samples = lambda: __import__('samples').Samples(app.HOME)
        app.main(check)
    assert getattr(check, 'passed', False)
