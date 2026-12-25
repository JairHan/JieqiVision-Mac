#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
base="$PWD"
out="$base/vendor/engines"
src="$base/res/engines"
mkdir -p "$out"
# 构建产物写入 vendor，避免上游 Makefile 生成的文件混入可发布源码。
work="$(mktemp -d "$base/vendor/compile-XXXXXX")"
trap 'rm -rf "$work"' EXIT
cp -R "$src/pika-next" "$src/fairy" "$work/"
cp vendor/master.nnue "$work/pika-next/src/pikafish.nnue"
# 官方 Apple Silicon 配置打开 NEON 点积，使用上游 bench 的采样结果完成 PGO。
(cd "$work/pika-next/src" && make -j4 profile-build ARCH=apple-silicon COMP=clang MACOSX_VERSION_MIN=14.4 GIT_SHA=74587598 GIT_DATE=20261224 GIT_DIFFINDEX= LLVM_PROFDATA="$(xcrun --find llvm-profdata)")
cp "$work/pika-next/src/pikafish" "$out/PikafishNext"
(cd "$work/fairy/src" && make -j4 build ARCH=apple-silicon COMP=clang largeboards=yes nnue=no)
cp "$work/fairy/src/stockfish" "$out/FairyStockfish"
(cd "$src/eleeye/eleeye" && clang++ -std=c++14 -DNDEBUG -O3 -mmacosx-version-min=14.4 -Wno-deprecated-declarations \
    ../base/pipe.cpp ucci.cpp pregen.cpp position.cpp genmoves.cpp hash.cpp book.cpp movesort.cpp preeval.cpp evaluate.cpp search.cpp eleeye.cpp -o "$out/ElephantEye")
flags=(-std=c++20 -DNDEBUG -O3 -pthread -arch arm64 -mcpu=apple-m1 -mmacosx-version-min=14.4 -I.)
(cd "$src/jqe/engine/src" && clang++ "${flags[@]}" tables.cpp position.cpp eval.cpp nnue.cpp search.cpp main.cpp uci.cpp selfplay.cpp -o "$out/JQE")
(cd "$src/abj/abjchess/src" && clang++ "${flags[@]}" -ffp-contract=off -include nobmi.h tables.cpp position.cpp eval.cpp nnue_small.cpp hnnue.cpp threats.cpp search.cpp uci.cpp selfplay.cpp bitboard.cpp position_ref.cpp main.cpp -o "$out/ABJChess")
# 只取发布包的官方权重，不运行其中预编译的程序。构建时无损展开，避免每次切换重新解压。
unzip -p vendor/ab.zip AB-JChess-20261215/abjchess-20261215.nnue > "$work/network.bin"
clang++ -O3 -std=c++20 -I"$src/abj/abjchess/src" "$src/abj/abjchess/tools/jqnz_tool.cpp" -o "$work/decode"
"$work/decode" d "$work/network.bin" "$out/abjchess-20261215.nnue"
echo "bcccff7fa80fdea4d1d9dff28a1fb6a47480dc2c43555eb84ada658fbe5a8ed6  $out/abjchess-20261215.nnue" | shasum -a 256 -c -

