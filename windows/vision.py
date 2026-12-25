"""Windows counterpart of Vision.hpp and Scan.hpp. Coordinates use the crop origin."""
import ctypes as ct
import math
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image

VENDOR = (Path(sys._MEIPASS) if getattr(sys, "frozen", False)
          else Path(__file__).resolve().parents[1] / "vendor")
Y, X = np.ogrid[-32:32, -32:32]
CENTER = X*X + Y*Y < 18*18


def session(name, threads):
    options = ort.SessionOptions()
    options.intra_op_num_threads = threads
    options.inter_op_num_threads = 1
    options.add_session_config_entry("session.intra_op.allow_spinning", "0")
    return ort.InferenceSession(str(VENDOR / (name + ".onnx")), options,
                                providers=["CPUExecutionProvider"])


def tensor(image):
    return np.asarray(image, np.float32).transpose(2, 0, 1)[None] / 255


def board(boxes, previous=None):
    for k, score, x, y, w, h, *_ in boxes:
        if k != 4 or h <= 0:
            continue
        if previous:
            if score < .35 or w < .77*previous[2] or h < .76*previous[3]:
                continue
        elif score < .28 or w < 110 or not .61 <= w/h <= 1.19:
            continue
        return [x-w/2, y-h/2, w, h]
    return previous


def result_screen(crop, grid, boxes, width):
    # JJ shows a reduced, blue-framed board with the remaining pieces revealed.
    # Do not treat a change to this screen as a sequence of moves.
    if grid[2] > .78*width or any(12 <= b[0] <= 26 and b[1] >= .65 for b in boxes):
        return False
    if not {9, 31}.issubset({b[0] for b in boxes if b[1] >= .65}):
        return False
    def blue_border(x):
        strip = crop.crop((x, 0, x+4, crop.height))
        r, g, b = np.asarray(strip, np.int16).transpose(2, 0, 1)
        return ((b > r+14) & (g > r+8) & (b > g+3) & (r < 80)).mean() > .65
    return blue_border(0) and blue_border(crop.width-4)


def has_board_evidence(frame):
    # A manually selected region persists after a match. The lobby illustration
    # triggers the outline model (-1) even though no real pieces are visible.
    return "grid" in frame and (frame["jj"]["solid"] >= 5 or any(
        k >= 5 and confidence >= .5 for k, confidence, *_ in frame["boxes"]))


class Detector:
    def __init__(self):
        self.main = session("jieqi", 3)
        self.pieces = session("pieces", 3)
        self.chars = session("classifier", 1)
        self.inspect = ct.CDLL(str(VENDOR / "reader.dll")).inspect
        doubles = np.ctypeslib.ndpointer(np.float64, flags="C_CONTIGUOUS")
        self.inspect.argtypes = [ct.c_char_p, ct.c_int, ct.c_int, doubles,
                                 ct.c_int, doubles, np.ctypeslib.ndpointer(np.int32, flags="C_CONTIGUOUS")]

    def predict(self, image, outline=False):
        width, height = image.size
        sx, sy = 640/width, 640/height
        if not outline:
            sx = sy = min(sx, sy)
        w, h = max(1, round(width*sx)), max(1, round(height*sy))
        dx, dy = (640-w)//2, (640-h)//2
        canvas = Image.new("RGB", (640, 640), (114, 114, 114))
        canvas.paste(image.resize((w, h)), (dx, dy))
        model = self.pieces if outline else self.main
        data = model.run(None, {"images": tensor(canvas)})[0][0]
        scores = data[4] if outline else data[8:].max(axis=0)
        ids = np.flatnonzero(scores >= (.22 if outline else .055))
        kept = []
        for i in ids[np.argsort(-scores[ids])]:
            k = -1 if outline else int(data[8:, i].argmax())+4
            x, y, bw, bh = data[:4, i].tolist()
            x, y, bw, bh = (x-dx)/sx, (y-dy)/sy, bw/sx, bh/sy
            if any((k == 4) == (b[0] == 4) and abs(x-b[2]) < .43*min(bw, b[4])
                   and abs(y-b[3]) < .43*min(bh, b[5]) for b in kept):
                continue
            kept.append([k, float(scores[i]), x, y, bw, bh])
        return kept

    def classify(self, crop, boxes, rough, grid):
        gx, gy, w, h = grid
        dx, dy = w/8, h/9
        extra = [r for r in rough if r[1] >= .64 and not any(
            k not in (4, 6, 10, 28, 32) and s > .43 and abs(x-r[2]) <= .34*dx
            and abs(y-r[3]) <= .34*dy for k, s, x, y, _, _ in boxes)]
        for b in boxes + extra:
            k, _, x, y, bw, bh = b
            if (k == 4 or not .45*dx <= bw <= 1.45*dx or not .45*dy <= bh <= 1.45*dy
                    or not .61 <= bw/bh <= 1.44 or not -.42 <= (x-gx)/dx <= 8.42
                    or not -.42 <= (y-gy)/dy <= 9.42):
                continue
            if 12 <= k <= 26:
                yield b
                continue
            scores = np.zeros(7)
            descriptor = []
            for z in (1, .93, 1.07):
                # Sample at three scales around the piece center.
                patch = crop.transform((64, 64), Image.Transform.AFFINE,
                    (bw*z/64, 0, x-bw*z/2, 0, bh*z/64, y-bh*z/2), Image.Resampling.BILINEAR)
                t = tensor(patch)
                scores += self.chars.run(None, {"images": t})[0].reshape(7)/3
                if z == 1:
                    r, g, blue = t[0]
                    red = int((CENTER & (r-g > .19) & (g < .52) & (r-blue > .15)).sum())
                    black = int((CENTER & (g < .42) & (r < .45) & (blue < .46) & (r-g < .14)).sum())
                    if k in (-1, 6, 10, 28, 32):
                        cells = g[12:52, 12:52].reshape(20, 2, 20, 2)
                        descriptor = np.rint(255*cells.mean((1, 3))).astype(int).ravel().tolist()
            yield b + [int(scores.argmax()), float(scores.max()), scores.tolist(), red, black, descriptor]

    def scan(self, image, rect=()):
        width, height = image.size
        bounds = ([a*b for a, b in zip(rect, image.size*2)] if rect
                  else board(self.predict(image)))
        if not bounds:
            return {"error": "没找到完整棋盘，请放大窗口或框选棋盘"}
        x, y, w, h = bounds
        left, top = max(0, int(x-.09*w)), max(0, int(y-.08*h))
        crop = image.crop((left, top, min(width, math.ceil(x+1.09*w)),
                           min(height, math.ceil(y+1.08*h))))
        grid = [x-left, y-top, w, h]
        boxes = self.predict(crop)
        if not rect:
            grid = board(boxes, grid)
        if not rect and result_screen(crop, grid, boxes, width):
            return {"error": "疑似结算或复盘画面，等待新对局", "covered": True}
        fit = np.array(grid, np.float64)
        squares = np.zeros((90, 8), np.int32)
        solid = self.inspect(crop.convert("RGBA").tobytes(), *crop.size,
                             np.array(boxes, np.float64), len(boxes), fit, squares)
        if solid == -2:
            raise RuntimeError("无法读取棋盘像素")
        if solid == -1:
            return {"error": "当前是结算页，等待新对局", "covered": True}
        frame = dict(grid=grid, source=[left, top, width, height], boxes=boxes, outline=[],
                     jj=dict(solid=solid, fit=fit.tolist(), squares=squares.tolist()))
        if solid < 5 or any(k >= 0 and (s < 620 or lead < 90 or wood < 30)
                            for k, s, lead, wood, *_ in squares):
            rough = self.predict(crop, True)
            generic = dict(boxes=list(self.classify(crop, boxes, rough, grid)), outline=rough)
            if solid >= 5:
                frame["alternate"] = generic
            else:
                frame.update(generic)
        return frame
