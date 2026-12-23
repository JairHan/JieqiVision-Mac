#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
ort=vendor/onnxruntime-osx-arm64-1.32.0
a="$PWD/JieqiVision.app/Contents"
mkdir -p "$a"/{Resources,MacOS,Frameworks}
clang++ -std=c++17 -mmacosx-version-min=14.4 -fobjc-arc -O2 -I"$ort/include" -L"$ort/lib" -Wl,-rpath,@executable_path/../Frameworks -lonnxruntime -framework Cocoa -framework Carbon -framework ApplicationServices -framework QuartzCore -framework WebKit -framework ScreenCaptureKit -framework CoreImage -framework CoreVideo -framework CoreMedia -framework UniformTypeIdentifiers Main.mm -o "$a/MacOS/JieqiVision"
cp "$ort/lib/libonnxruntime.1.32.0.dylib" "$a/Frameworks/libonnxruntime.1.dylib"
cp res/source/src/PikaJieQi "$a/MacOS/"
cp res/icon.icns "$a/Resources/"
cp vendor/jieqi.onnx "$a/Resources/jieqi.onnx"
cp vendor/classifier.onnx vendor/pieces.onnx "$a/Resources/"
cp Info.plist "$a/"
cp gui/LICENSE "$a/Resources/JieqiBox-LICENSE"
cp res/models-license.txt "$a/Resources/JieqiModels-LICENSE"
cp "$ort/LICENSE" "$a/Resources/ONNX-LICENSE"
cp "$ort/ThirdPartyNotices.txt" "$a/Resources/"
cp res/source/{Copying.txt,AUTHORS,JieqiBox.patch} README.md "$a/Resources/"
cp gui/node_modules/@mdi/font/LICENSE "$a/Resources/mdi-license.txt"
if [ "${SKIP_WEB:-}" != 1 ]; then (cd gui; node_modules/.bin/vite build ); fi
if [ -d "$a/Resources/www" ]; then mv "$a/Resources/www" "$(mktemp -d "$PWD/vendor/prev-XXXXXX")/www"; fi
cp -R gui/dist "$a/Resources/www"
sed -i '' 's/type="module" crossorigin/defer/g; s/rel="stylesheet" crossorigin/rel="stylesheet"/g' "$a/Resources/www/index.html"
codesign --force -s - "$a/Frameworks/libonnxruntime.1.dylib"
codesign --force -s - "$a/MacOS/PikaJieQi"
codesign --force -s - "$a/.."
codesign --verify --strict --deep "$a/.."
