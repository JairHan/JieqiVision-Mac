param([string]$DistPath = 'vendor/dist/studio', [switch]$SkipTests)
$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot\.."
$python = 'vendor\venv\Scripts\python.exe'
$icon = (Resolve-Path 'res\icon.ico').Path
& $python -m pip install --disable-pip-version-check pyinstaller==6.22.3
if ($LASTEXITCODE) { throw 'PyInstaller installation failed' }
& $python -m PyInstaller --noconfirm --windowed --onedir --name QiMou `
    --specpath vendor --workpath vendor/pack --distpath $DistPath `
    --collect-data webview --collect-binaries onnxruntime `
    --add-data 'www;www' --add-data 'engines;engines' --add-data '*.onnx;.' `
    --add-binary 'reader.dll;.' --add-data 'PikaJieQi.exe;.' `
    --icon $icon windows/app.py
if ($LASTEXITCODE) { throw 'Packaging failed' }
$dest = (Join-Path $DistPath 'QiMou')
Copy-Item README.md, gui/LICENSE, res/models-license.txt, res/source/Copying.txt, res/source/AUTHORS, res/source/JieqiBox.patch $dest
Copy-Item gui/node_modules/@mdi/font/LICENSE "$dest\mdi-license.txt"
Copy-Item vendor/venv/Lib/site-packages/onnxruntime/LICENSE "$dest\onnx-license.txt"
Copy-Item vendor/venv/Lib/site-packages/onnxruntime/ThirdPartyNotices.txt $dest
foreach ($dir in 'engines','engines/pika-next','engines/abj','engines/eleeye','engines/fairy','engines/jqe','standard') {
    $licenseDir = Join-Path "$dest/licenses" $dir
    New-Item -ItemType Directory -Force $licenseDir | Out-Null
    Get-ChildItem "res/$dir" -File | Where-Object Name -Match '^(LICENSE|Copying|THIRD_PARTY|NNUE-License|AUTHORS|README)' | Copy-Item -Destination $licenseDir
}
if (!$SkipTests) {
    & $python -X utf8 windows/test_studio.py "$dest\_internal\www\index.html"
    if ($LASTEXITCODE) { throw 'Packaged WebView2 rendering check failed' }
}
Write-Host "Built $dest\QiMou.exe"
