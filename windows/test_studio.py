"""Test Studio against all seven Windows engines and the rendered starting board."""
import base64
import io
import sys
import tempfile
import time

from PIL import Image
import vision
from pathlib import Path
import app
from profiles import PROFILES

def check(host):
    w = host.window
    js = w.evaluate_js
    def wait(predicate):
        for _ in range(250):
            if predicate():
                return
            time.sleep(.1)
        raise AssertionError(js('document.body.innerText.slice(0,600)'))
    try:
        wait(lambda: js("document.querySelectorAll('.man').length === 32"))
        w.run_js("document.querySelector('button[title=更多工具]').click()")
        wait(lambda: js("!!document.querySelector('.menu')"))
        assert not js("document.querySelector('.menu').innerText.includes('经典揭棋界面')")
        w.run_js("document.querySelector('button[title=更多工具]').click()")
        wait(lambda: js("Array.from(document.fonts).some(f => f.family.includes('Material Design Icons') && f.status === 'loaded')"))
        for size in (None, (960,680)):
            if size:
                w.resize(*size)
                time.sleep(.6)
            assert js("""(() => {
                const a = document.querySelector('.study-board').getBoundingClientRect()
                const b = document.querySelector('.studio-side').getBoundingClientRect()
                return a.width > 250 && a.left >= 0 && a.right <= b.left + 1 &&
                       b.right <= innerWidth + 1 && document.querySelectorAll('.mode-switch button').length === 2
            })()"""), js("document.body.innerText.slice(0,350)")
        assert host.engine.proc is None
        previous_variant = None
        for model, (variant, _) in PROFILES.items():
            i = int(variant == "xiangqi")
            w.run_js(f"document.querySelectorAll('.mode-switch button')[{i}].click()")
            time.sleep(.25)
            w.run_js(f"""(() => {{
              const el = document.querySelector('.engine-chooser select')
              el.value = '{model}'
              el.dispatchEvent(new Event('change', {{bubbles:true}}))
            }})()""")
            # 每个棋种首次手动开始，之后同棋种切换引擎应自动分析。
            # 不用进程状态判断，否则可能在新引擎握手时取消已排队的搜索。
            wait(lambda: js("document.querySelector('.engine-chooser select').value") == model)
            if variant != previous_variant:
                w.run_js("window.onStudyAction(5)")
                previous_variant = variant
            wait(lambda: host.engine.profile and host.engine.profile.model == model and host.moves.best and js("!!document.querySelector('.play-one')"))
            print(model, host.moves.best, host.moves.fen, flush=True)
        w.run_js("""(() => {
        const svg=document.querySelector('.study-board').cloneNode(true)
        svg.setAttribute('width',952)
        svg.setAttribute('height',1052)
        const img=new Image()
        img.onload=()=>{
          const canvas=document.createElement('canvas')
          canvas.width=952
          canvas.height=1052
          canvas.getContext('2d').drawImage(img,0,0)
          window.boardTest=canvas.toDataURL()
        }
        img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(svg))
        })()""")
        wait(lambda: js("!!window.boardTest"))
        png = base64.b64decode(js("window.boardTest").split(",")[1])
        image = Image.open(io.BytesIO(png)).convert("RGB")
        expected = "rnbakabnr........." + ".c.....c." + "p.p.p.p.p" + "."*18 + "P.P.P.P.P.C.....C..........RNBAKABNR"
        for rect in ((), (76/952, 76/1052, 800/952, 900/1052)):
            frame = host.scan(image, rect)
            cells = "".join(".?KABNRCPkabnrcp"[row[0]] for row in frame["layout"])
            assert cells == expected, cells
        host.change(image=image, label="test")
        wait(lambda: js("document.body.innerText.includes('图片已识别')"))
        host.change()
        time.sleep(.5)
        w.run_js("document.querySelector('button[title^=悬浮棋盘]').click()")
        wait(lambda: js("!!document.querySelector('.floating')") and w.width < 600)
        w.run_js("document.querySelector('button[title^=恢复完整窗口]').click()")
        wait(lambda: js("!!document.querySelector('.workspace')") and w.width >= 900)
        print("Studio: 7 engines, board detection, image input and floating window passed")
        check.passed = True
    finally:
        w.destroy()

if __name__ == '__main__':
    if len(sys.argv) > 1:
        app.PAGE = Path(sys.argv[1]).resolve(strict=True).as_uri()
        app.VENDOR = vision.VENDOR = Path(sys.argv[1]).resolve().parents[1]
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile:
        app.HOME = Path(profile)
        app.Samples = lambda: __import__('samples').Samples(app.HOME)
        app.main(check)
    assert getattr(check, 'passed', False)
