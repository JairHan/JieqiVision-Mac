import json
import re
import subprocess
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch
from pathlib import Path

from PIL import Image
import numpy as np

import capture
from samples import Samples
from vision import Detector, VENDOR, has_board_evidence, result_screen

ROOT = VENDOR.parent
START = "xxxxkxxxx........." + ".x.....x." + "x.x.x.x.x" + "."*18 + "X.X.X.X.X.X.....X..........XXXXKXXXX"
REGION = [.1, .09, .8, .81]


def fixture():
    # Render the 32 starting pieces from the project's own JJ templates.
    raw = (ROOT / "JJWeights.hpp").read_text("utf8").split("[324]=")[1]
    weights = np.array(re.findall(r"\d+", raw), int).reshape(16, 18, 18)
    image = Image.new("RGB", (720, 800), (182, 177, 166))
    for i, piece in enumerate(START):
        if piece == ".":
            continue
        row, col = divmod(i, 9)
        x = 72+72*(4+(col-4)*(1+.003*(row-4.5)))
        y = 72+72*(row-.003*row*(9-row))
        g = weights["KABNRCPXkabnrcpx".index(piece)]
        r = np.full_like(g, 250) if piece.isupper() else np.minimum(g+23, 255)
        rgb = np.stack([r, g, np.maximum(g-60, 0)], axis=2).astype("uint8")
        image.paste(Image.fromarray(rgb).resize((54, 54), Image.Resampling.NEAREST),
                    (round(x)-27, round(y)-27))
    return image


class Tests(unittest.TestCase):
    def test_recognition(self):
        detector = Detector()
        image = fixture()
        self.assertIn("error", detector.scan(Image.new("RGB", image.size)))
        frame = detector.scan(image, REGION)
        self.assertEqual(frame["jj"]["solid"], 32)
        result = subprocess.run(["node", "--input-type=module", "-e", """
          import {decode,fen} from './gui/src/vision.js'
          import fs from 'node:fs'
          const p = decode(JSON.parse(fs.readFileSync(0, 'utf8')))
          console.log(JSON.stringify([p.cells.join(''),fen(p,'red')]))
        """], cwd=ROOT, input=json.dumps(frame), text=True, capture_output=True, encoding="utf8")
        self.assertEqual(result.returncode, 0, result.stderr)
        cells, fen = json.loads(result.stdout)
        self.assertEqual(cells, START)
        result = subprocess.run([VENDOR / "PikaJieQi.exe"], cwd=VENDOR,
            input=f"uci\nisready\nposition fen {fen}\ngo depth 1\nquit\n", timeout=15,
            text=True, capture_output=True, encoding="utf8")
        self.assertIn("readyok", result.stdout)
        self.assertRegex(result.stdout, r"bestmove [a-i]\d[a-i]\d")
        generic = detector.scan(Image.new("RGB", image.size), REGION)
        self.assertEqual(generic["boxes"], [])
        item = next(detector.classify(image, [[6, .7, 72, 72, 70, 70]], [], frame["grid"]))
        self.assertEqual(len(item[8]), 7)

    def test_capture_tray(self):
        # 两排小棋子与棋盘共用模板，首格叠放两兵。
        image = Image.new("RGB", (720, 920), (80, 120, 85))
        image.paste(fixture())
        raw = (ROOT / "JJWeights.hpp").read_text("utf8").split("[324]=")[1]
        weights = np.array(re.findall(r"\d+", raw), int).reshape(16, 18, 18)
        for slot, k in enumerate([6, 2, 3, 6, 1, 1, 4]):
            x = round(72+72*(.731*(slot % 6)-.16))
            y = round(72+72*(10.12+.745*(slot // 6)))
            g = weights[k]
            rgb = np.stack([np.full_like(g, 250), g, np.maximum(g-60, 0)], axis=2)
            image.paste(Image.fromarray(rgb.astype("uint8")).resize((38, 38)), (x-19, y-19))
            if not slot:
                image.paste((185, 20, 35), (x+10, y-22, x+23, y-9))
        detector = Detector()
        frame = detector.scan(image, [.1, 72/920, .8, 648/920])
        self.assertEqual(frame["tray"], [0, 2, 1, 1, 1, 0, 3, 0] + [0]*8)
        self.assertEqual(frame["jj"]["solid"], 32)
        # 吃暗后的黑棋会被绿色遮罩压暗，红通道不再比绿通道亮。
        image.paste((80, 120, 85), (0, 775, 720, 920))
        for slot, k in enumerate([14, 12, 10]):
            g = weights[k] * .4 + 35
            rgb = np.stack([g-5, g, g*.7], axis=2)
            icon = Image.fromarray(rgb.astype("uint8")).resize((38, 38))
            image.paste(icon, (round(72+72*(.731*slot-.16))-19, 782))
        frame = detector.scan(image, [.1, 72/920, .8, 648/920])
        self.assertEqual(frame["tray"], [0]*8 + [0, 0, 1, 0, 1, 0, 1, 0])

    def test_dark_ring_and_edge_glow(self):
        image = fixture()
        x = round(72 + 72 * (4 + 4 * (1 - .003 * 4.5)))
        piece = image.crop((x-27, 45, x+27, 99))
        image.paste((182, 177, 166), (x-27, 45, x+27, 99))
        image.paste(piece.resize((50, 50)), (x-22, 50))
        image.paste((216, 144, 131), (43, 124, 65, 160))
        inspect = Detector().inspect
        def read(boxes):
            squares = np.zeros((90, 8), np.int32)
            inspect(image.convert("RGBA").tobytes(), *image.size,
                    np.array(boxes, np.float64), len(boxes),
                    np.array([72, 72, 576, 648], np.float64), squares)
            return squares

        squares = read([[12, .95, x+3, 75, 68, 68]])
        self.assertEqual(squares[8, 0], 15)
        self.assertGreaterEqual(squares[8, 1], 670)
        self.assertEqual(squares[9, 0], -1)
        # A real detection must prevent suppression of the edge candidate.
        self.assertNotEqual(read([[9, .7, 72, 142, 68, 68]])[9, 0], -1)

    def test_grid_height_with_lower_banner(self):
        # A bright banner extended a 918px board to 1000px in the detector.
        image = Image.new("RGBA", (969, 1150), (160, 170, 155, 255))
        boxes = []
        for r in (0, 2, 4, 5, 7, 9):
            for c in (0, 4, 8):
                x = 62 + 106 * (4 + (c-4)*(1+.003*(r-4.5)))
                y = 78 + 102 * (r-.003*r*(9-r))
                boxes.append([12, .95, x, y, 100, 100])
        inspect = Detector().inspect
        for h in (911, 996, 1000):
            fit = np.array([62, 74, 848, h], np.float64)
            inspect(image.tobytes(), *image.size, np.array(boxes, np.float64),
                    len(boxes), fit, np.zeros((90, 8), np.int32))
            np.testing.assert_allclose(fit, [62, 78, 106, 102], atol=.1)

    def test_selection_and_recapture(self):
        result = subprocess.run(["node", "--input-type=module", "-e", """
          import assert from 'node:assert/strict'
          import {matchesSelection, twoPlies, observeReveal} from './gui/src/vision.js'
          const empty = () => Array(90).fill('.')
          const cells = empty()
          cells[51] = 'P'
          cells[33] = 'x'
          const next = empty()
          next[42] = 'p'
          const canPlay = (a,b) => a === 'g4g5' && b === 'g6g5'
          const follow = ok => twoPlies({cells}, {cells:next}, 'red', ok)
          assert.equal(follow(canPlay)[1].reveal, 'p')
          assert.equal(follow(() => false), null)
          cells[51] = 'X'
          assert.equal(follow(canPlay), null)
          const squares = Array.from({length:90}, () => [-1,0,0,0,0,0,0,0])
          squares[51] = [7,810,505,95,18,12,1,50]
          squares[33] = [15,855,600,95,0,10,0,50]
          const f = {jj:{fit:[50,50,100,100],solid:15,squares},
                     boxes:[[12,.93,650,522,110,112]]}
          assert(matchesSelection(f,{cells}))
          assert(!matchesSelection(f,{cells,uncertain:1}))
          assert(!matchesSelection(f,{cells:next}))
          squares[24] = [4,270,20,21,17,7,0,28]
          assert(matchesSelection(f,{cells}))
          squares[24] = [1,890,500,90,50,45,0,50]
          assert(!matchesSelection(f,{cells}))

          // Black reveals a rook on b0 and red immediately recaptures.
          const a = empty(), b = empty()
          a[19] = 'x'
          a[81] = a[82] = 'X'
          b[82] = 'A'
          const prev = {cells:a, flipped:true}
          const after = {cells:b, flipped:true}
          const marks = Array.from({length:90}, () => [-1,0,0,0,0,0,0,0])
          marks[7] = [12,914,389,45,0,35,0,74]
          marks[8] = [7,830,800,95,20,12,0,50]
          const box = [8,.55,750,50,104,108,1,.83,[],0,378]
          const frame = {jj:{fit:[50,50,100,100],solid:30,squares:marks},
                         boxes:[box],alternate:{boxes:[box]}}
          const evidence = observeReveal(frame,prev,'black')
          const legal = (m,n,r) => m==='b7b0' && n==='a0b0' && r==='r'
          const replay = proof => twoPlies(prev,after,'black',legal,proof)
          assert.deepEqual(replay(evidence).map(m=>m.reveal), ['r','A'])
          assert.equal(replay(null), null)
          assert.equal(replay({...evidence,prev:{...prev}}), null)
          box[6] = 2
          assert.equal(observeReveal(frame,prev,'black'), null)
        """], cwd=ROOT, capture_output=True, text=True, encoding="utf8")
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_result_screen(self):
        image = Image.new("RGB", (780, 860), (26, 41, 51))
        grid = [60, 65, 656, 742]
        boxes = [[9, .9], [31, .95]]
        self.assertTrue(result_screen(image, grid, boxes, 969))
        self.assertFalse(result_screen(image, grid, boxes, 780))
        self.assertFalse(result_screen(image, grid, boxes+[[12, .9]], 969))

    def test_lobby(self):
        frame = dict(grid=[0, 0, 800, 900], jj={"solid": 0}, boxes=[[-1, .95], [12, .15]])
        self.assertFalse(has_board_evidence(frame))
        frame["boxes"].append([31, .94])
        self.assertTrue(has_board_evidence(frame))

    def test_coordinates(self):
        frame = dict(grid=[20, 20, 400, 450], source=[5, 5, 460, 510])
        grid = [20, 20, 50, 50]
        self.assertEqual(capture.points(frame, grid, "a0i9", False), [(25, 475), (425, 25)])
        self.assertEqual(capture.points(frame, grid, "a0i9", True), [(425, 25), (25, 475)])
        with self.assertRaises(ValueError):
            capture.points(frame, [50, 20, 50, 50], "a0i9", False)

    def test_move_recovery(self):
        # 用模拟前台和窗口消息接收器验证换局、暂停与去重，不向桌面发消息。
        events = []
        target = (131, "game")
        foreground = [131]
        gui = SimpleNamespace(
            GetForegroundWindow=lambda: foreground[0], error=OSError,
            ClientToScreen=lambda hwnd, pt: pt, ScreenToClient=lambda hwnd, pt: pt,
            WindowFromPoint=lambda pt: 131, GetClientRect=lambda hwnd: (0, 0, 450, 500),
            PostMessage=lambda child, op, flags, pt: events.append((op, pt)),
        )
        clock = SimpleNamespace(monotonic=lambda: 100, sleep=lambda _: None)
        with patch.multiple(capture, gui=gui, size=lambda t: (450, 500), time=clock,
                            win32api=SimpleNamespace(MAKELONG=lambda x,y: (x,y)),
                            win32con=SimpleNamespace(WM_MOUSEMOVE=1, WM_LBUTTONDOWN=2, WM_LBUTTONUP=3)):
            ctl = capture.Moves(lambda *_: None)
            ctl.ready = True
            key = ctl.arm(target, "red")
            frame = {"grid":[25,25,400,450], "source":[0,0,450,500]}
            data = dict(fen="start w - - 0 1", move="a0i9", key=key, flipped=False,
                        ticket="one", grid=[25,25,50,50], side="red")
            def proof(stamp=100):
                ctl.command("position fen " + data["fen"])
                ctl.command("go movetime 300")
                ctl.result("bestmove a0i9")
                ctl.proof = ("one", stamp, frame, ctl.epoch)
            proof(98)
            self.assertIn("defer",ctl.play(target,data))
            self.assertEqual(events,[])
            proof()
            self.assertTrue(ctl.play(target,data))
            self.assertTrue(ctl.play(target,data))
            self.assertEqual([op for op,pt in events],[1,2,3,1,2,3])
            ctl.invalidate_search()
            ctl.round(target,data,False)
            foreground[0] = 222
            self.assertTrue(ctl.round(target,data,True)["waiting"])
            foreground[0] = 131
            self.assertTrue(ctl.round(target,data,True)["ready"])
            self.assertEqual(ctl.posted,data["fen"])
            self.assertTrue(ctl.round(target,{**data,"newGame":True,"side":"black"},True)["ready"])
            self.assertIsNone(ctl.posted)
            self.assertEqual(ctl.side,"b")
            self.assertRaises(ValueError,ctl.round,(132,"other"),data,True)
            ctl.round(target,data,True)
            proof()
            # 在选子后打断本手，保证有配对的抬起且不会盲目补发落点。
            def pause(seconds):
                if seconds > .1:
                    ctl.round(target,data,False)
            clock.sleep = pause
            self.assertIn("partial",ctl.play(target,data))
            self.assertEqual(len(events),9)
            self.assertEqual(events[-1][0],3)
            ctl.reset()
            self.assertRaises(ValueError,ctl.round,target,data,True)

    def test_perspective_coordinates(self):
        frame = dict(grid=[25,25,400,450], source=[0,0,450,500])
        frame["points"] = [[25+50*(i%9),25+50*(i//9)] for i in range(90)]
        frame["points"][81]=[27,470]
        self.assertEqual(capture.points(frame,[25,25,50,50],"a0i9",False),[(27,470),(425,25)])
        frame["points"][81]=[150,470]
        with self.assertRaises(ValueError):
            capture.points(frame,[25,25,50,50],"a0i9",False)

    def test_storage(self):
        with tempfile.TemporaryDirectory() as folder:
            samples = Samples(Path(folder))
            samples.status(False)
            self.assertFalse(samples.save({}, {}, fixture()))
            self.assertTrue(samples.save({"manual": True}, {}, fixture()))
            self.assertEqual(samples.status()["count"], 1)


if __name__ == "__main__":
    unittest.main()
