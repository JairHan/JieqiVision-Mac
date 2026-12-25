#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
# 只下载指定版本的推理库与模型。重新编译时校验内容，防止类别索引与代码不一致。
get_asset() {
  local name="$1" digest="$2" url="$3"
  if ! test -f "$name"; then
    curl -fLS --retry 3 --retry-delay 2 "$url" -o "$name.part"
    echo "$digest  $name.part" | shasum -a 256 -c -
    mv "$name.part" "$name"
  fi
  echo "$digest  $name" | shasum -a 256 -c -
}
mkdir -p vendor
get_asset vendor/ort.tgz 8ddca23f532b9d4fbb279ba9b08dab6c0ac94fdc9aec2eb44a1db7049216c043 https://github.com/microsoft/onnxruntime/releases/download/v1.32.0/onnxruntime-osx-arm64-1.32.0.tgz
get_asset vendor/jieqi.onnx a5b2908042b28037dc9524705381fac915b7e8b3d13cb0e794589a18146ad141 https://github.com/Velithia/JieqiModels/releases/download/yolo-models/best.onnx
get_asset vendor/classifier.onnx f8f41504fb6057a125815e51ccbf9a9640e1161559d4e713e8b531f7c0ae6d29 https://raw.githubusercontent.com/wangyiming1628/jieqi_ai/39d63a884e4eb39b34e711f2347e12b5f789bd11/engines/online_xiangqi_classifier.onnx
get_asset vendor/pieces.onnx 843cf2601a6414d83a2fff6ac95cab175fa677d66463928a837fc83686f68fd1 https://raw.githubusercontent.com/wangyiming1628/jieqi_ai/39d63a884e4eb39b34e711f2347e12b5f789bd11/engines/online_xiangqi_piece_detector.onnx
# 棋盘四角与明棋分类权重来自同一发布快照，和揭棋分类器使用不同的类别顺序。
get_asset vendor/pose.onnx fbd895d40ab81b41b8188f881866485678b7871775821aa50cfe74004a1dc796 https://huggingface.co/spaces/yolo12138/Chinese_Chess_Recognition/resolve/4bcaf91777effa645040ee76d008d45c2ffc03f3/onnx/pose/4_v6-0301.onnx
get_asset vendor/xiangqi.onnx da66ba9809f15127f8ae729b1755e42ee61c100c4f9979ce0ef13602ac471298 https://huggingface.co/spaces/yolo12138/Chinese_Chess_Recognition/resolve/4bcaf91777effa645040ee76d008d45c2ffc03f3/onnx/layout_recognition/nano_v3-0319.onnx
# 固定神经网络及其校验值。上游 master-net 是滚动地址，替换权重后不可与旧模型混用。
get_asset vendor/master.nnue 071aefc0730e124876a97609a4a75624d62fa5d3155858c9646a1a8272e9e458 https://github.com/official-pikafish/Networks/releases/download/master-net/pikafish.nnue
get_asset vendor/xiangqi-c07e94a5c7cb.nnue c07e94a5c7cbeae443ed79a8fa412875d833a7f8e04333815e39729c59d52e11 https://raw.githubusercontent.com/fairy-stockfish/Fairy-Stockfish-NNUE/10c8772b966745a727a17a56f6647914137643a3/xiangqi-c07e94a5c7cb.nnue
get_asset vendor/it014.jqn f90bd44e8ee244405eb08eb4f784e3f156900f0691f651b5124d50032f8ba160 https://raw.githubusercontent.com/devinokeefe/jieqi/331a6e612a038c4a04cf980f7b9482910fd50078/engine/nets/it014.jqn
get_asset vendor/ab.zip c74fb415cc990d39dd15ffa55bc36458e478099f17df9444fb3fc6b925885a94 https://github.com/lxsgx23/AB-JChess/releases/download/AB-JChess-20261215/AB-JChess-20261215.zip
tar -xzf vendor/ort.tgz -C vendor
(cd gui && npm ci --no-audit --no-fund)
# 固定标准版的发布包和权重双重校验，避免编译时静默切换到上游每日网络。
get_asset vendor/Pikafish.2026-09-06.7z 41952bbfe2520faceb5902c69e6ab4845cc999841d2b49a95cc1be7867a25e5b https://github.com/official-pikafish/Pikafish/releases/download/Pikafish-2026-09-06/Pikafish.2026-09-06.7z
/usr/bin/bsdtar -xf vendor/Pikafish.2026-09-06.7z -C res/standard/src pikafish.nnue
echo '7d13d73569a9b571ba0eb20cf1596247bc2a42738967e61afef6482b231e900e  res/standard/src/pikafish.nnue' | shasum -a 256 -c -
(cd res/standard/src && make -j6 build ARCH=apple-silicon COMP=clang)
# 经典揭棋评估不需要额外权重。
(cd res/source/src && make -j6 build ARCH=apple-silicon COMP=clang)
bash build-engines.sh
bash build.sh
