param([switch]$Package)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
New-Item -ItemType Directory -Force vendor | Out-Null

function Get-VerifiedAsset($Path, $Hash, $Url) {
    if (!(Test-Path -LiteralPath $Path)) {
        & curl.exe -fLS --retry 3 --retry-delay 2 -o "$Path.part" $Url
        if ($LASTEXITCODE -or (Get-FileHash "$Path.part").Hash -ne $Hash) {
            throw "Download or checksum failed for $Path"
        }
        Move-Item -LiteralPath "$Path.part" -Destination $Path
    }
    if ((Get-FileHash $Path).Hash -ne $Hash) { throw "Wrong SHA-256 for $Path" }
}

# Reuse the model pins maintained by the macOS build.
$models = @{}
foreach ($line in Get-Content prepare.sh) {
    if ($line -match '^get_asset vendor/(jieqi|classifier|pieces)\.onnx ([0-9a-f]{64}) (https://\S+)$') {
        $models[$Matches[1]] = $true
        Get-VerifiedAsset "vendor/$($Matches[1]).onnx" $Matches[2] $Matches[3]
    }
}
if ($models.Count -ne 3) { throw 'Missing model definitions in prepare.sh' }

if (!(Test-Path vendor\venv\Scripts\python.exe)) {
    & py -3.14 -m venv vendor\venv
    if ($LASTEXITCODE) { throw 'Install Python 3.14 x64 and the Python launcher' }
}
$python = 'vendor\venv\Scripts\python.exe'
& $python -m pip install -r windows\requirements.txt
if ($LASTEXITCODE) { throw 'Python dependency installation failed' }
& .\windows\build.cmd
if ($LASTEXITCODE) { throw 'C++ build failed. Install Visual Studio with Desktop development with C++.' }

if (Get-Command npm.cmd -ErrorAction SilentlyContinue) {
    & npm.cmd --prefix gui ci --no-audit --no-fund
} else {
    Get-VerifiedAsset vendor/npm.tgz 585f95094ee5cb2788ee11d90f2a518a7c9ef6e083fa141d0b63ca3383675a20 https://registry.npmjs.org/npm/-/npm-11.6.2.tgz
    & tar.exe -xf vendor/npm.tgz -C vendor
    if ($LASTEXITCODE) { throw 'npm extraction failed' }
    & node vendor/package/bin/npm-cli.js --prefix gui ci --no-audit --no-fund
}
if ($LASTEXITCODE) { throw 'npm ci failed' }
Push-Location gui
try {
    & node node_modules/vite/bin/vite.js build --mode windows --outDir ../vendor/www --emptyOutDir
    if ($LASTEXITCODE) { throw 'Vite build failed' }
} finally {
    Pop-Location
}
& $python -X utf8 windows/test_windows.py
if ($LASTEXITCODE) { throw 'Windows tests failed' }
if ($Package) { & .\windows\package.ps1 }
Write-Host 'Ready. Run start-windows.cmd'
