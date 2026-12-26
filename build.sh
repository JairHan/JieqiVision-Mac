#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
ort=vendor/onnxruntime-osx-arm64-1.32.0
a="$PWD/棋眸.app/Contents"
mkdir -p "$a"/{Resources,MacOS,Frameworks}
clang++ -std=c++17 -mmacosx-version-min=14.4 -fobjc-arc -O2 -I"$ort/include" -L"$ort/lib" -Wl,-rpath,@executable_path/../Frameworks -lonnxruntime -lsqlite3 -framework Cocoa -framework AVFoundation -framework Carbon -framework ApplicationServices -framework QuartzCore -framework WebKit -framework ScreenCaptureKit -framework CoreImage -framework CoreVideo -framework CoreMedia -framework UniformTypeIdentifiers Main.mm -o "$a/MacOS/QiMou"
cp "$ort/lib/libonnxruntime.1.32.0.dylib" "$a/Frameworks/libonnxruntime.1.dylib"
cp res/source/src/PikaJieQi "$a/MacOS/"
# 普通象棋走标准版 Pikafish，模型路径固定在应用资源目录，换机后也不依赖开发机。
cp res/standard/src/pikafish "$a/MacOS/Pikafish"
cp res/standard/src/pikafish.nnue "$a/Resources/"
extras=(PikafishNext FairyStockfish ElephantEye ABJChess JQE)
for name in "${extras[@]}"; do cp "vendor/engines/$name" "$a/MacOS/"; done
mkdir -p "$a/Resources/Latest" "$a/Resources/Engine-Licenses"
cp vendor/master.nnue "$a/Resources/Latest/pikafish.nnue"
cp vendor/it014.jqn vendor/xiangqi-c07e94a5c7cb.nnue vendor/engines/abjchess-20261215.nnue "$a/Resources/"
for name in pika-next fairy abj jqe eleeye; do
  dst="$a/Resources/Engine-Licenses/$name"
  mkdir -p "$dst"
  for f in AUTHORS Copying.txt LICENSE THIRD_PARTY_NOTICES.md THIRD_PARTY.md README.md; do
    if test -f "res/engines/$name/$f"; then cp "res/engines/$name/$f" "$dst/"; fi
  done
done
cp res/engines/abj/abjchess/{AUTHORS,LICENSE-jqe-MIT.txt} "$a/Resources/Engine-Licenses/abj/"
cp res/engines/README.md "$a/Resources/Engine-Licenses/"
cp res/standard/NNUE-License.md "$a/Resources/"
cp res/standard/Copying.txt "$a/Resources/Standard-GPL.txt"
cp res/standard/AUTHORS "$a/Resources/Standard-AUTHORS"
cp res/icon.icns "$a/Resources/"
cp vendor/jieqi.onnx "$a/Resources/jieqi.onnx"
cp vendor/classifier.onnx vendor/pieces.onnx vendor/pose.onnx vendor/xiangqi.onnx "$a/Resources/"
cp res/Recognition-{MIT.txt,upstream.md} "$a/Resources/"
cp Info.plist "$a/"
cp gui/LICENSE "$a/Resources/JieqiBox-LICENSE"
cp res/models-license.txt "$a/Resources/JieqiModels-LICENSE"
cp "$ort/LICENSE" "$a/Resources/ONNX-LICENSE"
cp "$ort/ThirdPartyNotices.txt" "$a/Resources/"
cp res/source/{Copying.txt,AUTHORS,JieqiBox.patch} README.md "$a/Resources/"
mkdir -p "$a/Resources/docs"
cp docs/*.md "$a/Resources/docs/"
cp gui/node_modules/@mdi/font/LICENSE "$a/Resources/mdi-license.txt"
if [ "${SKIP_WEB:-}" != 1 ]; then (cd gui; node_modules/.bin/vite build ); fi
if [ -d "$a/Resources/www" ]; then mv "$a/Resources/www" "$(mktemp -d "$PWD/vendor/prev-XXXXXX")/www"; fi
cp -R gui/dist "$a/Resources/www"
sed -i '' 's/type="module" crossorigin/defer/g; s/rel="stylesheet" crossorigin/rel="stylesheet"/g' "$a/Resources/www/index.html"
# 仅在构建者明确指定身份时使用证书签名。不把本机身份写入项目。
identity="${JIEQI_SIGN_IDENTITY:--}"
for name in "${extras[@]}"; do codesign --force --sign "$identity" "$a/MacOS/$name"; done
codesign --force --sign "$identity" "$a/MacOS/Pikafish"
codesign --force --sign "$identity" "$a/Frameworks/libonnxruntime.1.dylib"
codesign --force --sign "$identity" "$a/MacOS/PikaJieQi"
codesign --force --sign "$identity" "$a/.."
codesign --verify --strict --deep "$a/.."
