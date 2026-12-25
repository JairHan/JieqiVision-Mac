"""Exercise the settings dialog and recognition path against the real UCI process."""
import configparser
import json
import sys
import tempfile
import time
from pathlib import Path

import app
from test_windows import fixture, REGION


def check(host):
    w = host.window
    sent = []
    send = host.engine.send

    def record(cmd):
        send(cmd)
        if cmd.startswith("go ") or cmd == "stop":
            sent.append(cmd)
            print(cmd, flush=True)

    host.engine.send = record

    def run(code, delay=.35):
        w.run_js(code)
        time.sleep(delay)

    def choose(index, value):
        run("document.querySelector('.mdi-timer').closest('button').click()")
        run("document.querySelector('.v-dialog .v-select .v-field').dispatchEvent(new MouseEvent('mousedown',{bubbles:true}))")
        run(f"document.querySelectorAll('.v-select__content .v-list-item')[{index}].click()")
        run(f"""(() => {{
          const input = document.querySelector('.v-dialog input[type=number]')
          input.value = {value}
          input.dispatchEvent(new Event('input', {{bubbles:true}}))
        }})()""")
        run("document.querySelector('.v-dialog .dialog-actions button:last-child').click()", .65)

    try:
        time.sleep(2)
        frame = host.scan(fixture(), REGION)
        run("window.onScanStatus({state:'live',message:'',label:'test'})")
        for _ in range(2):
            run('window.onScanBoxes('+json.dumps(frame)+')')
        time.sleep(1.3)
        assert sent == ['go movetime 1000'], sent
        choose(2, 50)
        time.sleep(1.2)
        assert sent == ['go movetime 1000', 'go depth 50'] and host.moves.searching, sent
        config = configparser.ConfigParser(interpolation=None)
        config.read_string("[root]\n" + w.evaluate_js("localStorage.getItem('config')"))
        assert config['analysisSettings']['analysisMode'] == 'depth'
        assert config['analysisSettings'].getint('maxDepth') == 50
        choose(3, 20000)
        assert sent[-2:] == ['stop', 'go nodes 20000'], sent
        choose(1, 3000)
        assert sent[-1] == 'go wtime 3000 btime 3000 movestogo 1', sent
        choose(0, 1500)
        assert sent[-1] == 'go movetime 1500', sent
        check.passed = True
    finally:
        run("window.onScanStatus({state:'off'})")
        w.destroy()


if __name__ == "__main__":
    if len(sys.argv) > 1:
        app.PAGE = Path(sys.argv[1]).resolve(strict=True).as_uri()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as path:
        app.HOME = Path(path)
        app.Samples = lambda: __import__('samples').Samples(app.HOME)
        app.main(check)
    assert getattr(check, 'passed', False)


