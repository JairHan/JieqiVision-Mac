"""Run a real WebView2 rendering check with a clean, temporary profile."""
import sys
import tempfile
import time
from pathlib import Path

import app

CHECK = """(() => {
  const board = document.querySelector('.chessboard-container img.bg')
  const vision = document.querySelector('.vision')
  if (!board || !vision) return { ready: false }
  const rect = board.getBoundingClientRect()
  const sidebar = vision.getBoundingClientRect()
  return {
    ready: true,
    width: innerWidth,
    height: innerHeight,
    pieces: document.querySelectorAll('.pieces img.piece').length,
    broken: Array.from(document.images).filter(i => !i.naturalWidth).map(i => i.src),
    icons: Array.from(document.fonts).some(f =>
      f.family.includes('Material Design Icons') && f.status === 'loaded'),
    layout: rect.width > 250 && rect.height > rect.width &&
      rect.left >= 0 && rect.right <= sidebar.left && sidebar.right <= innerWidth + 1,
  }
})()"""


def check(host):
    window = host.window
    try:
        for size in (None, (960, 680)):
            if size:
                window.resize(*size)
                time.sleep(.5)
            for _ in range(50):
                result = window.evaluate_js(CHECK)
                if (result["ready"] and result["pieces"] == 32 and not result["broken"]
                        and result["icons"] and result["layout"]):
                    print(result)
                    break
                time.sleep(.1)
            else:
                raise AssertionError(result)
        check.passed = True
    finally:
        window.destroy()


if __name__ == "__main__":
    if len(sys.argv) > 1:
        app.PAGE = Path(sys.argv[1]).resolve(strict=True).as_uri()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile:
        app.HOME = Path(profile)
        app.main(check)
    if not getattr(check, "passed", False):
        raise SystemExit("WebView2 rendering check failed")
