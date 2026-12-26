"""Check confirming a captured hidden piece in local play updates the capture list and pool."""
import tempfile
import time
from pathlib import Path

import app


def check(host):
    w = host.window

    def wait(predicate):
        for _ in range(120):
            if predicate():
                return
            time.sleep(.1)
        raise AssertionError(w.evaluate_js("document.body.innerText.slice(-600)"))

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

    def choose(group, label):
        w.run_js(f"""(() => {{
          const box = document.querySelectorAll('.dialog .choice')[{group}]
          const button = [...box.querySelectorAll('button')]
            .find(el => el.innerText.trim().startsWith('{label}'))
          button.click()
        }})()""")

    def land():
        w.run_js("""[...document.querySelectorAll('.dialog button')]
          .find(el => el.innerText.trim() === '落子').click()""")
        wait(lambda: not w.evaluate_js("!!document.querySelector('.scrim')"))

    def captured_text():
        return w.evaluate_js("""(() => {
          const list = document.querySelector('.capture-list')
          if (!list) return ''
          return [...list.querySelectorAll('button, span')]
            .map(el => el.textContent.trim()).join(',')
        })()""")

    try:
        wait(lambda: w.evaluate_js("!!document.querySelector('.study-board')"))
        # 测试环境使用自己指定翻子，便于验证手动输入的被吃暗子身份。
        w.run_js("""window.__captureReload = true
          localStorage.setItem('jq2:prefs', JSON.stringify({reveal: 'free'}))
          location.reload()""")

        def reloaded():
            try:
                return w.evaluate_js(
                    "window.__captureReload === undefined && document.querySelectorAll('.man').length === 32"
                )
            except Exception:
                return False

        wait(reloaded)

        play_move(0, 6, 0, 5)  # 红方 a3a4，翻开红车
        wait(lambda: w.evaluate_js("!!document.querySelector('.dialog .choice')"))
        choose(0, "车")
        land()

        play_move(0, 0, 0, 1)  # 黑方 a9a8，翻开黑车
        wait(lambda: w.evaluate_js("!!document.querySelector('.dialog .choice')"))
        choose(0, "车")
        land()

        play_move(1, 7, 1, 0)  # 红方 b2b9，翻开红炮并吃掉一个黑方暗子
        wait(lambda: w.evaluate_js("!!document.querySelector('.dialog .choice')"))
        choose(0, "炮")
        # 被吃暗子先保留未知，随后从吃子记录补录。
        land()
        wait(lambda: "暗" in captured_text())
        assert w.evaluate_js("""(() => {
          const token = document.querySelector('.capture-list .unknown.black')
          return document.querySelector('.capture-row[data-side=red] small').textContent.trim() === '0 枚' &&
            token.closest('.capture-row').dataset.side === 'black' &&
            !document.querySelector('details.capture-list, details.analysis-tools') &&
            document.querySelector('.analysis-tools .switch').offsetHeight > 0 &&
            token.offsetHeight > 0 && getComputedStyle(token).color ===
              getComputedStyle(document.querySelector('.material-row b.black')).color &&
            getComputedStyle(token).borderColor === getComputedStyle(token).color
        })()""")
        before = w.evaluate_js("""(() => {
          const token = [...document.querySelectorAll('.material-token.black')]
            .find(el => el.title.startsWith('暗池中候选 马 '))
          return token ? token.querySelector('sub').textContent.trim() : null
        })()""")
        assert before == "2", before

        w.run_js("document.querySelector('.capture-list button.unknown').click()")
        wait(lambda: w.evaluate_js("""[...document.querySelectorAll('.dialog h2')]
          .some(el => el.innerText.trim() === '确认被吃暗子')"""))
        choose(0, "马")
        w.run_js("""[...document.querySelectorAll('.dialog button')]
          .find(el => el.innerText.trim() === '确认身份').click()""")
        wait(lambda: not w.evaluate_js("!!document.querySelector('.scrim')"))
        wait(lambda: captured_text() == "马")
        after = w.evaluate_js("""(() => {
          const token = [...document.querySelectorAll('.material-token.black')]
            .find(el => el.title.startsWith('暗池中候选 马 '))
          return token ? token.querySelector('sub').textContent.trim() : null
        })()""")
        assert after == "1", after
        print("Captured hidden piece confirmed as 马; capture list updated and pool 2 -> 1", flush=True)
        play_move(7, 2, 7, 9)  # 黑方 h7h0，吃掉红暗子
        wait(lambda: w.evaluate_js("!!document.querySelector('.dialog .choice')"))
        choose(0, "砲")
        land()
        wait(lambda: captured_text() == "暗,马")
        assert w.evaluate_js("""(() => {
          const rows = [...document.querySelectorAll('.capture-list .capture-row')]
          return rows.length === 2 && rows[0].dataset.side === 'red' &&
            rows[1].dataset.side === 'black' &&
            rows[0].getBoundingClientRect().bottom <= rows[1].getBoundingClientRect().top &&
            rows[0].querySelector('.capture-pieces').textContent.trim() === '暗' &&
            rows[1].querySelector('.capture-pieces').textContent.trim() === '马' &&
            rows.every(row => row.querySelector('small').textContent.trim() === '1 枚')
        })()""")
        assert w.evaluate_js("""(() => {
          const token = document.querySelector('.capture-list .unknown.red')
          const style = getComputedStyle(token)
          return style.color === getComputedStyle(document.querySelector('.material-row b.red')).color &&
            style.color !== getComputedStyle(document.querySelector('.capture-list .black')).color &&
            style.borderColor === style.color
        })()""")
        print("Capture colors and expanded tools passed", flush=True)
        check.passed = True
    finally:
        w.destroy()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as path:
        app.HOME = Path(path)
        app.Samples = lambda: __import__('samples').Samples(app.HOME)
        app.main(check)
    assert getattr(check, "passed", False)
