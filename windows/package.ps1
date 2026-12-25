param([string]$DistPath = 'vendor/dist')
$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot\.."
$python = 'vendor\venv\Scripts\python.exe'
& $python -m pip install pyinstaller==6.22.3
if ($LASTEXITCODE) { throw 'PyInstaller installation failed' }
& $python -m PyInstaller --noconfirm --windowed --onedir --name JieqiVision `
    --specpath vendor --workpath vendor/pack --distpath $DistPath `
    --collect-data webview --collect-binaries onnxruntime `
    --add-data 'www;www' --add-data '*.onnx;.' `
    --add-binary 'reader.dll;.' --add-data 'PikaJieQi.exe;.' windows/app.py
if ($LASTEXITCODE) { throw 'Packaging failed' }
$dest = (Join-Path $DistPath 'JieqiVision')
Copy-Item README.md, gui/LICENSE, res/models-license.txt, res/source/Copying.txt, res/source/AUTHORS, res/source/JieqiBox.patch $dest
Copy-Item gui/node_modules/@mdi/font/LICENSE "$dest\mdi-license.txt"
Copy-Item vendor/venv/Lib/site-packages/onnxruntime/LICENSE "$dest\onnx-license.txt"
Copy-Item vendor/venv/Lib/site-packages/onnxruntime/ThirdPartyNotices.txt $dest
& $python -X utf8 windows/test_ui.py "$dest\_internal\www\index.html"
if ($LASTEXITCODE) { throw 'Packaged WebView2 rendering check failed' }
Write-Host "Built $dest\JieqiVision.exe"
