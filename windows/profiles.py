"""Windows counterparts of the engine profiles in EngineProfiles.hpp."""
import re

PROFILES = {
    "jieqi": ("jieqi", "PikaJieQi.exe"),
    "jqe": ("jieqi", "engines/JQE.exe"),
    "abj": ("jieqi", "engines/ABJChess.exe"),
    "pika-next": ("xiangqi", "engines/Latest/PikafishNext.exe"),
    "pika": ("xiangqi", "engines/Pikafish.exe"),
    "fairy": ("xiangqi", "engines/FairyStockfish.exe"),
    "eleeye": ("xiangqi", "engines/ElephantEye.exe"),
}


def fairy(text, delta):
    def shift(m):
        return f"{m[1]}{int(m[2])+delta}{m[3]}{int(m[4])+delta}"
    rank = r"(10|[1-9])" if delta < 0 else r"([0-9])"
    return re.sub(r"(?<!\S)" + ("([a-i])" + rank)*2 + r"(?!\S)", shift, text)


class Profile:
    def __init__(self, model, variant, session):
        if not isinstance(session, str) or not session:
            raise ValueError("缺少引擎会话")
        if model not in PROFILES or PROFILES[model][0] != variant:
            raise ValueError("棋种和引擎不匹配")
        self.binary = PROFILES[model][1]
        self.model, self.session = model, session
        self.timing = ""

    def command(self, cmd):
        if self.model == "jqe":
            if cmd == "uci":
                return "uci\nsetoption name EvalFile value it014.jqn"
            if cmd.startswith("position fen "):
                fields = cmd[13:].split()
                if len(fields) != 6:
                    raise ValueError("揭棋 FEN 格式错误")
                del fields[3]
                return "position fen " + " ".join(fields)
        if self.model == "fairy":
            if cmd == "uci":
                return ("uci\nsetoption name UCI_Variant value xiangqi\n"
                        "setoption name EvalFile value xiangqi-c07e94a5c7cb.nnue")
            if cmd.startswith("go ") and " searchmoves " in cmd:
                return fairy(cmd, 1)
        if self.model == "eleeye":
            if cmd == "uci":
                return "ucci\nsetoption usemillisec true\nsetoption usebook false"
            if cmd == "ucinewgame":
                return "setoption newgame"
            if cmd.startswith("setoption name Hash value "):
                return "setoption hashsize " + str(max(16, min(1024, int(cmd.split()[-1]))))
            if cmd.startswith("setoption "):
                return ""
            if cmd.startswith("go movetime "):
                return f"go time {max(100, min(120000, int(cmd.split()[2])))} movestogo 1"
            if cmd == "go infinite":
                return "go depth 64"
        return cmd

    def response(self, line):
        if self.model == "fairy" and (line.startswith("bestmove ") or " pv " in line):
            return fairy(line, -1)
        if self.model == "eleeye":
            if line == "ucciok":
                return "uciok"
            if line.startswith("nobestmove"):
                return "bestmove 0000"
            if line.startswith("info time "):
                self.timing = line[5:]
            m = re.fullmatch(r"info depth (\d+) score (-?\d+)(.*)", line)
            if m:
                value = int(m[2])
                score = f"cp {value}"
                if abs(value) > 9800:
                    score = "mate " + str(max(1, (10001-abs(value))//2) * (1 if value > 0 else -1))
                return f"info depth {m[1]} score {score} {self.timing}{m[3]}"
        return line
