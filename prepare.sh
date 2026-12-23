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
tar -xzf vendor/ort.tgz -C vendor
(cd gui && npm ci --no-audit --no-fund)
# 经典揭棋评估不需要额外权重。
(cd res/source/src && make -j6 build ARCH=apple-silicon COMP=clang)
bash build.sh
