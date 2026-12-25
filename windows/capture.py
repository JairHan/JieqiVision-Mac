"""Capture a single Win32 client area and address clicks only to its visible controls."""
import ctypes as ct
import os
import re
import secrets
import time
import threading
from ctypes import wintypes

from PIL import Image
import win32api
import win32con
import win32gui as gui
import win32process
import win32ui

user = ct.windll.user32
user.SetProcessDpiAwarenessContext.argtypes = [ct.c_void_p]
user.PrintWindow.argtypes = [wintypes.HWND, wintypes.HDC, wintypes.UINT]


def identity(hwnd):
    return win32process.GetWindowThreadProcessId(hwnd), gui.GetClassName(hwnd)


def targets():
    choices = {}

    def add(hwnd, _):
        if gui.IsWindowVisible(hwnd) and not gui.IsIconic(hwnd) and gui.GetWindowText(hwnd):
            owner = identity(hwnd)
            if owner[0][1] != os.getpid() and owner[1] not in ("Progman", "WorkerW", "Shell_TrayWnd"):
                choices[secrets.token_hex(12)] = (hwnd, owner)

    gui.EnumWindows(add, None)
    return choices


def size(target):
    hwnd, owner = target
    if (not gui.IsWindow(hwnd) or identity(hwnd) != owner or gui.IsIconic(hwnd)
            or not gui.IsWindowVisible(hwnd)):
        raise ValueError("窗口已关闭或最小化，请还原或重新选择")
    w, h = gui.GetClientRect(hwnd)[2:]
    if min(w, h) < 100 or w*h > 33000000:
        raise ValueError("请调整窗口尺寸")
    return w, h


def grab(target):
    w, h = size(target)
    hwnd = target[0]
    source = win32ui.CreateDCFromHandle(gui.CreateDC("DISPLAY", None, None))
    dest = source.CreateCompatibleDC()
    bitmap = win32ui.CreateBitmap()
    try:
        bitmap.CreateCompatibleBitmap(source, w, h)
        dest.SelectObject(bitmap)
        # PW_CLIENTONLY | PW_RENDERFULLCONTENT. Never fall back to a desktop grab.
        if not user.PrintWindow(hwnd, dest.GetSafeHdc(), 3) or size(target) != (w, h):
            raise ValueError("窗口无法采集或尺寸有变")
        return Image.frombytes("RGB", (w, h), bitmap.GetBitmapBits(True), "raw", "BGRX")
    finally:
        dest.DeleteDC()
        source.DeleteDC()
        if bitmap.GetHandle():
            gui.DeleteObject(bitmap.GetHandle())


def points(frame, grid, move, flipped):
    x, y, dx, dy = grid
    gx, gy, gw, gh = frame["grid"]
    ox, oy, w, h = frame["source"]
    if not (dx >= 8 and dy >= 8 and abs(x-gx) <= .46*dx and abs(y-gy) <= .46*dy
            and abs(x+8*dx-gx-gw) <= .53*dx and abs(y+9*dy-gy-gh) <= .53*dy
            and 0 <= x+ox < x+ox+8*dx < w and 0 <= y+oy < y+oy+9*dy < h):
        raise ValueError("复核网格不一致")
    pair = []
    for i in (0, 2):
        c, r = ord(move[i])-97, 9-int(move[i+1])
        if flipped:
            c, r = 8-c, 9-r
        # 普通象棋四角模型提供每个交点的透视坐标。只有与复核网格一致才允许使用。
        u, v = x+c*dx, y+r*dy
        if len(frame.get("points", ())) == 90:
            px, py = frame["points"][r*9+c]
            if not (abs(px-u) <= .36*dx and abs(py-v) <= .36*dy):
                raise ValueError("棋盘角度变化过大，等待稳定")
            u, v = px, py
        pair.append((round(ox+u), round(oy+v)))
    return pair


class Moves:
    def __init__(self, emit):
        self.emit = emit
        self.ready = False
        self.input_lock = threading.Lock()
        self.epoch = 0
        self.reset()
        self.fen = self.best = None
        self.searching = False

    def reset(self):
        self.epoch += 1
        self.key = self.proof = self.target = self.posted = None
        self.held = False

    def invalidate_search(self):
        # 引擎可以独立重启，旧搜索和复核凭据随进程失效，同一窗口的授权与去重记录仍然有效。
        self.epoch += 1
        self.proof = self.fen = self.best = None
        self.searching = False

    def verify_key(self, target, data):
        if not (self.ready and target and target == self.target and self.key and self.key == data.get("key")):
            raise ValueError("原窗口授权已结束")

    def round(self, target, data, resume):
        self.verify_key(target, data)
        if not resume:
            self.held = True
            self.invalidate_search()
            return True
        if data.get("side") not in ("red", "black"):
            raise ValueError("无法确定原窗口下方的颜色")
        # 仅在用户手动确认轮次时请求焦点，重连和后台检查不改变前台应用。
        if data.get("focus") and gui.GetForegroundWindow() != target[0]:
            try:
                gui.SetForegroundWindow(target[0])
            except gui.error:
                pass
        if self.input_lock.locked() or gui.GetForegroundWindow() != target[0]:
            return dict(waiting=True)
        try:
            size(target)
        except (ValueError, gui.error):
            return dict(waiting=True)
        self.verify_key(target, data)
        self.invalidate_search()
        if data.get("newGame"):
            self.posted = None
        self.side = "w" if data["side"] == "red" else "b"
        self.held = False
        return dict(ready=True)

    def hotkey(self, closed):
        if not user.RegisterHotKey(None, 1, 0x4003, 0xBE):
            return
        self.ready = True
        msg = wintypes.MSG()
        try:
            while not closed.wait(.025):
                if user.PeekMessageW(ct.byref(msg), None, 0x312, 0x312, 1) and self.key:
                    self.reset()
                    self.emit("onMoveDisabled", "已紧急停止自动走棋")
        finally:
            self.ready = False
            user.UnregisterHotKey(None, 1)

    def command(self, line):
        if line.startswith("position "):
            self.fen = line[13:] if line.startswith("position fen ") else None
        if line.split()[0] in ("position", "stop", "ucinewgame", "quit", "go"):
            self.searching = line.startswith("go ")
            self.best = self.proof = None

    def result(self, line):
        if line.startswith("bestmove ") and self.searching:
            self.best = line.split()[1]
            self.searching = False

    def arm(self, target, side):
        if not target or not self.ready or side not in ("red", "black"):
            raise ValueError("请检查所选窗口和 Ctrl+Alt+. 快捷键是否可用")
        size(target)
        self.reset()
        self.side = "w" if side == "red" else "b"
        if gui.GetForegroundWindow() != target[0]:
            try:
                gui.SetForegroundWindow(target[0])
            except gui.error:
                pass
        if gui.GetForegroundWindow() != target[0]:
            raise ValueError("无法激活投屏，请还原窗口并重试")
        self.target = target
        self.key = secrets.token_hex(16)
        return self.key

    def check(self, target, data):
        self.verify_key(target, data)
        if not (not self.held and self.fen
                and self.fen == data["fen"] and self.fen.split()[1:2] == [self.side]
                and self.best == data["move"] and re.fullmatch("[a-i][0-9][a-i][0-9]", self.best)
                and gui.GetForegroundWindow() == target[0]):
            raise ValueError("局面或前台窗口已变化，已停止")

    def play(self, target, data):
        # WebView2 调用可以并发。复核凭据只消费一次，急停和切换窗口无需等待落子间隔。
        self.verify_key(target, data)
        with self.input_lock:
            self.verify_key(target, data)
            if self.posted and data["fen"] == self.posted:
                return True
            try:
                self._send_pair(target, data)
                return True
            except (ValueError, gui.error) as exc:
                self.verify_key(target, data)
                if data["fen"] == self.posted:
                    return dict(partial="选子已发出，正在等待投屏回读")
                return dict(defer=str(exc))

    def _send_pair(self, target, data):
        self.check(target, data)
        proof, self.proof = self.proof, None
        if not proof or proof[0] != data["ticket"] or time.monotonic()-proof[1] > .8 or proof[3] != self.epoch:
            raise ValueError("复核已过期")
        frame = proof[2]
        pair = points(frame, data["grid"], data["move"], data["flipped"])
        hwnd = target[0]

        def locate(point):
            if size(target) != tuple(frame["source"][2:]):
                raise ValueError("窗口大小已变化")
            screen = gui.ClientToScreen(hwnd, point)
            child = gui.WindowFromPoint(screen)
            if child != hwnd and not gui.IsChild(hwnd, child):
                raise ValueError("投屏被遮挡")
            x, y = gui.ScreenToClient(child, screen)
            w, h = gui.GetClientRect(child)[2:]
            if not (0 <= x < w and 0 <= y < h):
                raise ValueError("点击位置超出窗口")
            return child, win32api.MAKELONG(x, y)

        controls = [locate(p) for p in pair]
        if controls[0][0] != controls[1][0] or pair[0] == pair[1]:
            raise ValueError("棋盘不在同一控件内")
        for i, point in enumerate(pair):
            if i:
                time.sleep(min(550, max(160, int(data.get("gap", 210)))) / 1000)
            child, pos = locate(point)
            if (child, pos) != controls[i]:
                raise ValueError("投屏已变化")
            self.check(target, data)
            if proof[3] != self.epoch:
                raise ValueError("棋盘或引擎已变化")
            gui.PostMessage(child, win32con.WM_MOUSEMOVE, 0, pos)
            gui.PostMessage(child, win32con.WM_LBUTTONDOWN, 1, pos)
            self.posted = data["fen"]
            try:
                time.sleep(.042)
            finally:
                gui.PostMessage(child, win32con.WM_LBUTTONUP, 0, pos)
