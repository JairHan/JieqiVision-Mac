from pathlib import Path
import concurrent.futures, os, subprocess, shutil, sys, zipfile, hashlib

root = Path(__file__).resolve().parents[1]
vendor = root / "vendor"
out = vendor / "engines"
src = root / "res/engines"
compiler = vendor / "llvm-mingw-20250613-ucrt-x86_64/bin/clang++.exe"
jobs = max(1, min(64, int(os.environ.get("JIEQI_BUILD_JOBS", str(os.cpu_count() or 1)))))
out.mkdir(exist_ok=True)

def build(name, folder, files, options):
    if sys.argv[1:] and name not in sys.argv[1:]:
        return
    with (vendor / (name+".log")).open("w") as log:
        def run(args):
            subprocess.run([compiler, *args], cwd=folder, stdout=log, stderr=log, check=True)
        def compile_file(file):
            obj = vendor / (name + "-" + file.stem + ".o")
            run(["-O3", "-DNDEBUG", "-I.", "-mpopcnt", *options.split(), "-c", file, "-o", obj])
            return obj
        with concurrent.futures.ThreadPoolExecutor(jobs) as pool:
            objs = list(pool.map(compile_file, files))
        run(["-static", "-s", *objs, "-o", (latest if name == "PikafishNext" else out)/(name+".exe"), "-ladvapi32", "-lpsapi", "-lbcrypt", "-lwinpthread"])
    print(name, flush=True)

with zipfile.ZipFile(vendor / "ab.zip") as z:
    for f, dest in [("abjchess-20261215.nnue","abjchess-20261215.nnue"),("abjchess-windows-x86-64.exe","ABJChess.exe")]:
        (out/dest).write_bytes(z.read("AB-JChess-20261215/"+f))
subprocess.run(["tar.exe","-xf",vendor/"Pikafish.2026-09-06.7z","-C",out,"pikafish.nnue","Pikafish-Windows-x86-64-universal.exe"],check=True)
(out/"Pikafish-Windows-x86-64-universal.exe").replace(out/"Pikafish.exe")
if hashlib.sha256((out/"pikafish.nnue").read_bytes()).hexdigest() != "7d13d73569a9b571ba0eb20cf1596247bc2a42738967e61afef6482b231e900e":
    raise ValueError("Pikafish NNUE mismatch")
for f in ("it014.jqn","xiangqi-c07e94a5c7cb.nnue"):
    shutil.copy(vendor/f,out/f)
latest = out/"Latest"
latest.mkdir(exist_ok=True)
shutil.copy(vendor/"master.nnue",latest/"pikafish.nnue")
failed = []
for name, folder, files, options in [
    ("JQE","jqe/engine/src","*", "-std=c++20"),
    ("ElephantEye","eleeye/eleeye","../base/pipe ucci pregen position genmoves hash book movesort preeval evaluate search eleeye","-std=c++14"),
    ("PikafishNext","pika-next/src","*", "-std=c++17 -DIS_64BIT -DUSE_POPCNT -DUSE_SSE2 -DUSE_SSSE3 -DUSE_SSE41 -msse4.1 -DZSTD_DISABLE_ASM"),
    ("FairyStockfish","fairy/src","benchmark bitbase bitboard endgame evaluate main material misc movegen movepick pawns position psqt search thread timeman tt uci ucioption tune syzygy/tbprobe nnue/evaluate_nnue nnue/features/half_ka_v2 partner parser piece variant xboard nnue/features/half_ka_v2_variants","-std=c++17 -DIS_64BIT -DUSE_POPCNT -DLARGEBOARDS -DPRECOMPUTED_MAGICS -DUSE_SSE2 -DNNUE_EMBEDDING_OFF")]:
    path = src/folder
    sources = ([f for f in path.rglob("*.cpp") if "universal" not in f.parts] if files == "*" else [path/(f+".cpp") for f in files.split()])
    try:
        build(name,path,sources,options)
    except subprocess.CalledProcessError:
        failed.append(name)
if failed:
    sys.exit("Check vendor/*.log for "+str(failed))
