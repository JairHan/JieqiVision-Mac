import io
import json
import os
from pathlib import Path
import shutil
import threading
import time

# 沿用原有识别样本、设置和 WebView2 用户配置目录。
HOME = Path(os.environ["LOCALAPPDATA"]) / "JieqiVision"
MIB = 1024**2


class Samples:
    def __init__(self, home=HOME):
        self.current = home / "识别样本"
        self.archive = home / "识别样本归档"
        self.disabled = home / "sampling.off"
        self.lock = threading.Lock()
        for folder in (self.current, self.archive):
            folder.mkdir(parents=True, exist_ok=True)

    def status(self, enabled=None, message=""):
        if enabled is not None:
            if enabled:
                self.disabled.unlink(missing_ok=True)
            else:
                self.disabled.touch()
        self.batch = 0
        total = 0
        counts = []
        for folder in (self.current, self.archive):
            count = 0
            for path in folder.rglob("*"):
                if path.is_file():
                    count += path.suffix == ".png"
                    total += path.stat().st_size
            counts.append(count)
            if folder == self.current:
                self.batch = total
        self.total = total
        low = shutil.disk_usage(self.current).free < 2048*MIB
        return dict(enabled=not self.disabled.exists(), count=counts[0], archived=counts[1],
                    used=total//MIB, full=low or total >= 4032*MIB,
                    manualFull=low or total >= 4096*MIB, status=message or ("可用空间不足" if low else ""))

    def save(self, item, frame, crop):
        with self.lock:
            status = self.status()
            manual = item.get("manual", False)
            if not manual and not status["enabled"]:
                return False
            png = io.BytesIO()
            crop.save(png, "PNG")
            data = json.dumps(dict(item=item, frame=frame), ensure_ascii=False).encode()
            amount = len(data)+png.tell()
            if (self.total+amount > (4096 if manual else 4032)*MIB
                    or shutil.disk_usage(self.current).free-amount < 2048*MIB):
                return False
            name = str(time.time_ns())
            if not manual and (status["count"] >= 500 or self.batch+amount > 512*MIB):
                dest = self.archive / name
                for image in self.current.glob("auto-*.png"):
                    meta = image.with_suffix(".json")
                    if meta.is_file() and not image.with_suffix(".corrected").exists():
                        dest.mkdir(exist_ok=True)
                        image.rename(dest / image.name)
                        meta.rename(dest / meta.name)
            base = self.current / (("manual-" if manual else "auto-")+name)
            base.with_suffix(".png").write_bytes(png.getvalue())
            base.with_suffix(".json").write_bytes(data)
            return True
