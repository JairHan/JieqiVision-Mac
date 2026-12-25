"""Local WebView2 host for QiMou."""
import base64
from collections import deque
import io
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import threading
import time

from PIL import Image, ImageGrab, ImageOps
import webview
import win32clipboard
import win32con
import win32gui

import capture
from profiles import Profile
from samples import HOME, Samples
from vision import Detector, VENDOR, has_board_evidence

PAGE = (VENDOR / "www/index.html").as_uri()


def background(fn, *args):
    threading.Thread(target=fn, args=args, daemon=True).start()


class Engine:
    def __init__(self, emit, moves):
        self.emit = emit
        self.moves = moves
        self.proc = None
        self.profile = None

    def stop(self):
        self.moves.invalidate_search()
        proc, self.proc = self.proc, None
        if proc and proc.poll() is None:
            proc.terminate()
            proc.wait(timeout=3)

    def start(self, model, variant, session):
        self.stop()
        self.profile = Profile(model, variant, session)
        binary = VENDOR / self.profile.binary
        self.proc = subprocess.Popen([str(binary)], cwd=binary.parent,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            encoding="utf8", errors="replace", creationflags=subprocess.CREATE_NO_WINDOW)
        background(self.read, self.proc, self.profile)

    def read(self, proc, profile):
        with proc.stdout, proc.stdin:
            for line in proc.stdout:
                if self.proc is not proc:
                    return
                line = profile.response(line.strip())
                if line and not line.startswith(("option name Debug Log File ", "option name EvalFile ")):
                    self.moves.result(line)
                    self.emit("onStudioEngine", dict(id=profile.session, text=line))
        if self.proc is proc:
            self.moves.invalidate_search()
            self.emit("onStudioEngine", dict(id=profile.session, exited=True))

    def send(self, cmd, finish=False):
        if (len(cmd) > 65536 or re.search(r"[\r\n\0]", cmd)
                or not re.match(r"^(uci|ucinewgame|isready|quit|go|stop|position|setoption|ponderhit|banmoves)( |$)", cmd)
                or re.match(r"setoption\s+name\s+(Debug\s+Log\s+File|EvalFile)", cmd, re.I)):
            raise ValueError("无效引擎指令")
        if not self.proc or self.proc.poll() is not None:
            raise ValueError("引擎已停止")
        if cmd.startswith("setoption ") and not re.fullmatch(
                r"setoption name (Threads|Hash|MultiPV) value [0-9]{1,3}", cmd):
            raise ValueError("无效引擎设置")
        wire = self.profile.command(cmd)
        if not wire:
            return
        # 主动收束思考的 stop 仍需接收当前 bestmove，用于独立复核和落子。
        if not (cmd == "stop" and finish):
            self.moves.command(cmd)
        self.proc.stdin.write(wire+"\n")
        self.proc.stdin.flush()


class Host:
    def __init__(self):
        self.closed = threading.Event()
        self.wake = threading.Event()
        self.moves = capture.Moves(self.emit)
        self.engine = Engine(self.emit, self.moves)
        self.samples = Samples()
        self.choices = {}
        self.scanner = None
        self.skin, self.hz = 0, 3
        self.source_id = self.sequence = 0
        self.scan_lock = threading.Lock()
        self.version = 0
        self.recent = deque(maxlen=4)
        self.change()

    def emit(self, name, data):
        if not self.closed.is_set():
            self.window.run_js(f"window.{name}?.({json.dumps(data, ensure_ascii=False)})")

    def change(self, target=None, image=None, label=""):
        self.version += 1
        self.source_id += 1
        self.moves.reset()
        self.target, self.latest = target, image
        self.paused, self.rect = False, ()
        self.recent.clear()
        if hasattr(self, "window"):
            state = "live" if target else "image" if image else "off"
            self.emit("onScanStatus", dict(state=state, label=label, session=self.source_id,
                      message="正在识别…" if state != "off" else ""))
            self.wake.set()

    def scan(self, image, rect):
        with self.scan_lock:
            if not self.scanner:
                self.scanner = Detector()
            if self.skin == 3:
                return self.scanner.layout(image, rect)
            return self.scanner.scan(image, rect, self.skin)

    def loop(self):
        previous = None
        burst_until = 0
        while not self.closed.is_set():
            # Sample more often during moves to catch short-lived reveals.
            interval = .06 if time.monotonic() < burst_until else 1 / self.hz
            if not self.wake.wait(interval if self.target and not self.paused else None):
                if not self.target:
                    continue
            self.wake.clear()
            version, target, rect = self.version, self.target, self.rect
            if self.paused or self.closed.is_set() or not (target or self.latest):
                continue
            try:
                image = capture.grab(target) if target else self.latest
                if version != self.version:
                    continue
                self.latest = image
                frame = self.scan(image, rect)
                if version != self.version or self.paused:
                    continue
                if target and has_board_evidence(frame):
                    if frame.get("jj", {}).get("solid", 0) >= 5:
                        signature = tuple((s[0], s[6]) for s in frame["jj"]["squares"])
                        now = time.monotonic()
                        if signature != previous and now >= burst_until + .4:
                            burst_until = now + 1.25
                        previous = signature
                    ox, oy = frame["source"][:2]
                    x, y, w, h = frame["grid"]
                    crop = image.crop((ox, oy, min(image.width, ox+round(x+1.09*w)),
                                       min(image.height, oy+round(y+1.08*h))))
                    frame["sampleID"] = secrets.token_hex(10)
                    self.recent.append((frame, crop))
                self.sequence += 1
                frame.update(session=self.source_id, sequence=self.sequence)
                self.emit("onScanBoxes", frame)
            except Exception as error:
                if version == self.version:
                    self.emit("onScanStatus", dict(state="warning", message=str(error)))

    def close(self):
        self.closed.set()
        self.moves.reset()
        self.wake.set()
        self.engine.stop()

    def request(self, op, data):
        if self.closed.is_set():
            raise ValueError("程序已退出")
        if op == "start":
            self.engine.start(data["model"], data["variant"], data["session"])
        elif op in ("send", "stop") and (not self.engine.profile or data.get("session") != self.engine.profile.session):
            if op == "stop":
                return
            raise ValueError("引擎会话已切换")
        elif op == "stop":
            self.engine.stop()
        elif op == "send":
            if data.get("finish") and data["text"] == "stop":
                self.engine.send("stop", finish=True)
            else:
                self.engine.send(data["text"])
        elif op == "copy":
            win32clipboard.OpenClipboard(self.window.native.Handle.ToInt64())
            try:
                win32clipboard.EmptyClipboard()
                win32clipboard.SetClipboardText(data["text"], win32con.CF_UNICODETEXT)
            finally:
                win32clipboard.CloseClipboard()
        elif op == "save":
            path = self.window.create_file_dialog(webview.FileDialog.SAVE,
                        save_filename=Path(data.get("name") or "jieqi.txt").name)
            if not path:
                return ""
            path = Path(path if isinstance(path, str) else path[0])
            path.write_text(data["text"], encoding="utf8", newline="")
            return str(path)
        elif op == "reader":
            self.hz = min(20, max(1, float(data["hz"])))
            if self.skin != data["skin"]:
                self.moves.reset()
                self.version += 1
                self.skin = data["skin"]
                self.wake.set()
        elif op == "compact":
            # Resize and set TopMost on the WinForms UI thread.
            from System import Action
            from System.Drawing import Size
            form = self.window.native

            def resize():
                if data["value"]:
                    self.previous_bounds = form.Bounds
                    self.previous_min = form.MinimumSize
                    form.MinimumSize = Size(340, 480)
                    form.TopMost = True
                    self.window.resize(420, 640)
                elif hasattr(self, "previous_bounds"):
                    form.TopMost = False
                    form.MinimumSize = self.previous_min
                    form.Bounds = self.previous_bounds
            form.BeginInvoke(Action(resize))
        elif op == "pick":
            self.moves.reset()
            self.choices = capture.targets()
            return [dict(id=key, title=win32gui.GetWindowText(value[0]))
                    for key, value in self.choices.items()]
        elif op == "follow":
            target = self.choices.pop(data["id"])
            capture.size(target)
            self.change(target=target, label=win32gui.GetWindowText(target[0]))
        elif op in ("photo", "clip"):
            if op == "photo":
                paths = self.window.create_file_dialog(webview.FileDialog.OPEN,
                            file_types=("图片 (*.jpg;*.jpeg;*.png;*.bmp;*.webp)",))
                if not paths:
                    return False
                with Image.open(paths[0]) as source:
                    image = ImageOps.exif_transpose(source).convert("RGB")
                label = Path(paths[0]).name
            else:
                image = ImageGrab.grabclipboard()
                if not isinstance(image, Image.Image):
                    raise ValueError("剪贴板中没有图片")
                image, label = image.convert("RGB"), "剪贴板"
            self.change(image=image, label=label)
        elif op == "end":
            self.change()
        elif op in ("pause", "region", "retry"):
            if op != "retry":
                self.moves.reset()
                self.version += 1
                self.paused = op == "pause" and data["value"]
                if op == "region":
                    rect = data["rect"]
                    if rect and (len(rect) != 4 or not all(0 <= v <= 1 for v in rect)
                                 or min(rect[2:]) <= 0 or max(rect[0]+rect[2], rect[1]+rect[3]) > 1.001):
                        raise ValueError("无效棋盘范围")
                    self.rect = rect
            self.wake.set()
        elif op == "preview":
            if not self.latest:
                raise ValueError("尚无画面")
            out = io.BytesIO()
            self.latest.save(out, "JPEG", quality=90)
            return "data:image/jpeg;base64," + base64.b64encode(out.getvalue()).decode()
        elif op == "samples":
            with self.samples.lock:
                return self.samples.status(data.get("enabled"))
        elif op in ("showArchive", "showSamples"):
            os.startfile(self.samples.archive if op == "showArchive" else self.samples.current)
        elif op == "sample":
            for frame, crop in list(self.recent):
                if self.target and not self.paused and data["id"] == frame["sampleID"]:
                    saved = self.samples.save(data, frame, crop)
                    with self.samples.lock:
                        status = self.samples.status()
                    self.emit("onSampleStatus", status)
                    return saved
            return False
        elif op == "arm":
            if self.paused:
                raise ValueError("跟随已暂停")
            return self.moves.arm(self.target, data["side"])
        elif op == "disarm":
            self.moves.reset()
        elif op in ("holdMove", "resumeMove"):
            return self.moves.round(self.target, data, op == "resumeMove")
        elif op == "recheck":
            target, epoch = self.target, self.moves.epoch
            self.moves.verify_key(target, data)
            if self.moves.posted and self.moves.posted == data["fen"]:
                return dict(sent=True)
            if win32gui.GetForegroundWindow() != target[0]:
                return dict(retry=True, waiting=True, reason="等待原投屏回到前台")
            if self.moves.held or self.moves.fen != data["fen"] or self.moves.best != data["move"]:
                return dict(retry=True, rebind=True, reason="引擎着法已过期")
            try:
                self.moves.check(target, data)
                started = time.monotonic()
                frame = self.scan(capture.grab(target), self.rect)
                self.moves.check(self.target, data)
            except (ValueError, win32gui.error):
                self.moves.verify_key(self.target, data)
                return dict(retry=True, reason="等待原窗口恢复")
            if epoch != self.moves.epoch or frame.get("error"):
                return dict(retry=True, reason="等待清晰的新棋盘")
            ticket = secrets.token_hex(16)
            self.moves.proof = (ticket, started, frame, epoch)
            return dict(frame=frame, ticket=ticket)
        elif op == "play":
            return self.moves.play(self.target, data)
        else:
            raise ValueError("未知操作")
        return True


def main(test=None):
    capture.user.SetProcessDpiAwarenessContext(-4)
    webview.settings["OPEN_EXTERNAL_LINKS_IN_BROWSER"] = False
    host = Host()
    dpi = capture.user.GetDpiForSystem() / 96
    width = min(1320, int(capture.user.GetSystemMetrics(0)/dpi)-40)
    height = min(920, int(capture.user.GetSystemMetrics(1)/dpi)-80)
    window = host.window = webview.create_window("棋眸 · QiMou", PAGE,
                            width=width, height=height, min_size=(min(width, 960), min(height, 680)))
    window.expose(host.request)

    def restrict(sender, args):
        if str(args.Uri) != PAGE:
            args.Cancel = True

    def configure():
        window.native.webview.NavigationStarting += restrict

    window.events.before_show += configure
    window.events.closed += host.close
    background(host.loop)
    background(host.moves.hotkey, host.closed)
    webview.start(test, (host,) if test else None, gui="edgechromium",
                  private_mode=False, storage_path=str(HOME / "WebView2"))


if __name__ == "__main__":
    main()
