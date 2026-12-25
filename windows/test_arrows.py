"""Verify the rendered SVG marker tip, including a flipped board and a resized window."""
from pathlib import Path
import sys
import tempfile
import time

import app


def check(host):
    w = host.window
    try:
        for _ in range(100):
            if w.evaluate_js("typeof window.onStudyAction === 'function'"):
                break
            time.sleep(.1)
        w.run_js("window.onStudyAction(5)")
        for _ in range(100):
            if w.evaluate_js("!!document.querySelector('[marker-end]')"):
                break
            time.sleep(.1)
        w.run_js("""(() => {
          const board = document.querySelector('.study-board')
          const draw = (type, x, y) => {
            const pt = new DOMPoint(76 + x*100, 76 + y*100).matrixTransform(board.getScreenCTM())
            board.dispatchEvent(new PointerEvent(type, {button:2, clientX:pt.x, clientY:pt.y}))
          }
          // Synthetic events have no browser-owned pointer to capture.
          board.setPointerCapture = () => {}
          for (const [x,y,u,v] of [[8,7,4,7],[1,9,1,0],[2,2,3,4],[0,0,1,1]]) {
            draw('pointerdown', x, y)
            draw('pointerup', u, v)
          }
          delete board.setPointerCapture
        })()""")
        for size in (None, (960, 680)):
            if size:
                w.resize(*size)
            for flipped in (False, True):
                time.sleep(.45)
                errors = w.evaluate_js("""(() => {
                  const paths = [...document.querySelectorAll('[marker-end]')]
                  const targets = [[4,7],[1,0],[3,4],[1,1]]
                  return paths.map(path => {
                    const marker = document.querySelector(path.getAttribute('marker-end').slice(4,-1))
                    const box = marker.querySelector('path').getBBox()
                    const reach = box.x + box.width - marker.refX.baseVal.value
                    const n = path.getTotalLength()
                    const a = path.getPointAtLength(0), b = path.getPointAtLength(n)
                    const x = b.x + (b.x-a.x)*reach/n, y = b.y + (b.y-a.y)*reach/n
                    let [u,v] = marker.id === 'arr-note' ? targets.shift() :
                      [Math.round((x-76)/100), Math.round((y-76)/100)]
                    if (marker.id === 'arr-note' && document.querySelector('.meter.flipped')) {
                      u = 8-u
                      v = 9-v
                    }
                    return Math.hypot(x-76-u*100, y-76-v*100, box.y+box.height/2-marker.refY.baseVal.value)
                  })
                })()""")
                print(size, flipped, errors, flush=True)
                assert len(errors) >= 5 and max(errors) < .001
                w.run_js("document.querySelector('button[title^=翻转棋盘]').click()")
        check.passed = True
    finally:
        w.destroy()


if __name__ == "__main__":
    if len(sys.argv) > 1:
        app.PAGE = Path(sys.argv[1]).resolve(strict=True).as_uri()
        app.VENDOR = Path(sys.argv[1]).resolve().parents[1]
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as path:
        app.HOME = Path(path)
        app.Samples = lambda: __import__('samples').Samples(app.HOME)
        app.main(check)
    assert getattr(check, "passed", False)
