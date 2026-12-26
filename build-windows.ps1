<#
.SYNOPSIS
Builds QiMou from source on Windows 10/11 x64.

.DESCRIPTION
Checks the native toolchain, restores checksum-verified assets and dependencies,
builds the C++ host, reader and chess engines, builds the WebView2 frontend,
runs the tests and by default creates the standalone directory, portable ZIP
and setup.exe from the same build. Both release files get SHA-256 sidecars.

.PARAMETER SourceOnly
Build and test the local version for start-windows.cmd without packaging.

.PARAMETER Package
Build the local version and vendor\dist\studio\QiMou without ZIP or setup.exe.

.PARAMETER Installer
Explicitly select the default full build, including ZIP and Inno Setup installer.
Implies -Package. The compiler is downloaded to vendor\toolchain and verified
against its pinned SHA-256 on first use; set JIEQI_ISCC to use another ISCC.exe.

.PARAMETER InstallerOutput
Output directory for setup.exe. Defaults to vendor\dist\installer. Relative
paths are resolved from the repository root.

.PARAMETER RefreshDeps
Run pip install and npm ci even when the dependency manifests have not changed.

.PARAMETER Clean
Remove compiled outputs and previous packages before building. Downloaded assets,
virtual environments and node_modules are kept.

.PARAMETER SkipTests
Skip the Python and Node.js tests. When packaging, also skip the WebView2
rendering check.

.PARAMETER Jobs
Parallel compile jobs. 0 uses all logical processors automatically (up to 64).

.PARAMETER DistPath
Package output directory. Relative paths are resolved from the repository root.
#>
[CmdletBinding()]
param(
    [switch]$SourceOnly,
    [switch]$Package,
    [switch]$Installer,
    [switch]$Clean,
    [switch]$SkipTests,
    [switch]$RefreshDeps,
    [ValidateRange(0, 64)]
    [int]$Jobs = 0,
    [string]$DistPath = 'vendor\dist\studio',
    [string]$InstallerOutput = 'vendor\dist\installer'
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# A .cmd launched from PowerShell 7 can pass incompatible modules to Windows
# PowerShell 5.1. Prefer this host's own utility module (including Get-FileHash).
if ($PSVersionTable.PSEdition -eq 'Desktop') {
    $env:PSModulePath = "$PSHOME\Modules;$env:PSModulePath"
}

if ($SourceOnly -and ($Package -or $Installer)) {
    throw '-SourceOnly cannot be combined with -Package or -Installer.'
}
$buildRelease = !$SourceOnly -and ($Installer -or !$Package)
$launcher = Join-Path $PSScriptRoot 'start-windows.cmd'

$Root = (Resolve-Path -LiteralPath $PSScriptRoot).Path
$Vendor = Join-Path $Root 'vendor'
$LogDir = Join-Path $Vendor 'logs'

# Keep this toolchain local to the repository so the build does not modify the
# machine or depend on a particular Node.js installation being on PATH.
$NodeVersion = '22.24.0'
$NodeSha256 = '4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366'
$NodeArchive = "vendor\node-v$NodeVersion-win-x64.zip"
$NodeFolder = "vendor\toolchain\node-v$NodeVersion-win-x64"
$NpmSha256 = '585f95094ee5cb2788ee11d90f2a518a7c9ef6e083fa141d0b63ca3383675a20'
$NpmUrl = 'https://registry.npmjs.org/npm/-/npm-11.6.2.tgz'
$InnoVersion = '7.1.1'
$InnoSha256 = '8A5A6711C3766A6E5FB74F280BA0E3551E719CE94538D901FDBD1F8F9920B3F0'
$InnoInstallerRelative = "vendor\toolchain\innosetup\innosetup-$InnoVersion-x64.exe"
$InnoUrl = "https://github.com/jrsoftware/issrc/releases/download/is-$($InnoVersion.Replace('.', '_'))/innosetup-$InnoVersion-x64.exe"

$script:StartedAt = Get-Date
$script:LogPath = $null
$script:TranscriptStarted = $false
$script:Stage = 'initialization'
$script:StageStart = $null
$script:StageTimings = @()
$script:CurlExe = $null
$script:TarExe = $null
$script:NodeExe = $null
$script:NpmCli = $null
$script:ArtifactPath = $null
$script:PortablePath = $null
$script:PortableSha256 = $null
$script:InstallerPath = $null
$script:InstallerSha256 = $null

function Write-ReleaseChecksum {
    param([Parameter(Mandatory = $true)][string]$Path)
    $hash = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
    Set-Content -LiteralPath "$Path.sha256" -Value ("{0}  {1}" -f $hash, (Split-Path -Leaf $Path)) -Encoding ASCII
    return $hash
}

function Write-Stage {
    param([Parameter(Mandatory = $true)][string]$Title)
    Complete-StageTiming
    $script:Stage = $Title
    $script:StageStart = Get-Date
    Write-Host ''
    Write-Host ("== {0} ==" -f $Title) -ForegroundColor Cyan
}

function Complete-StageTiming {
    if ($null -ne $script:StageStart) {
        $seconds = ((Get-Date) - $script:StageStart).TotalSeconds
        $script:StageTimings += ('{0}: {1:N1}s' -f $script:Stage, $seconds)
        $script:StageStart = $null
    }
}

function Invoke-Native {
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [Parameter(Mandatory = $true)][AllowEmptyCollection()][string[]]$ArgumentList,
        [Parameter(Mandatory = $true)][string]$Activity,
        [string]$Hint = ''
    )
    Write-Host ("--> {0}" -f $Activity)
    # Merge stderr so compiler errors and test failures are kept in the
    # transcript too (Start-Transcript alone does not capture native stderr).
    # Temporarily relaxing ErrorActionPreference prevents Windows PowerShell
    # from turning redirected stderr into a terminating NativeCommandError.
    $oldPreference = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & $FilePath @ArgumentList 2>&1 | ForEach-Object {
            if ($_ -is [System.Management.Automation.ErrorRecord]) {
                Write-Host ("[stderr] " + $_.Exception.Message) -ForegroundColor DarkYellow
            } else {
                Write-Host ([string]$_)
            }
        }
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $oldPreference
    }
    if ($code -ne 0) {
        $message = "{0} failed with exit code {1}." -f $Activity, $code
        if ($Hint) { $message = "$message $Hint" }
        throw $message
    }
}

function Test-Sha256 {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Expected
    )
    if (!(Test-Path -LiteralPath $Path -PathType Leaf)) { return $false }
    $actual = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
    return ($actual -ieq $Expected)
}

function Get-AssetDownloadUrls {
    param([Parameter(Mandatory = $true)][string]$Url)
    $urls = @($Url)
    # Some networks block or throttle raw.githubusercontent.com, huggingface.co
    # and GitHub releases. These public mirrors are tried after the pinned
    # origin by default (or first with JIEQI_PREFER_MIRRORS=1); every result
    # still has to match the SHA-256 pin before it is accepted.
    if ($Url -match '^https?://raw\.githubusercontent\.com/([^/]+)/([^/]+)/([^/]+)/(.+)$') {
        $urls += ('https://gh-proxy.org/{0}' -f $Url)
        $urls += ('https://gh-proxy.com/{0}' -f $Url)
        $urls += ('https://ghproxy.net/{0}' -f $Url)
        $urls += ('https://cdn.jsdelivr.net/gh/{0}/{1}@{2}/{3}' -f $Matches[1], $Matches[2], $Matches[3], $Matches[4])
    } elseif ($Url -match '^https?://huggingface\.co/(.+)$') {
        $urls += ('https://hf-mirror.com/{0}' -f $Matches[1])
    } elseif ($Url -match '^https://github\.com/[^/]+/[^/]+/releases/download/') {
        $urls += ('https://gh-proxy.org/{0}' -f $Url)
        $urls += ('https://gh-proxy.com/{0}' -f $Url)
        $urls += ('https://ghproxy.net/{0}' -f $Url)
    }
    if ($urls.Count -gt 1 -and $env:JIEQI_PREFER_MIRRORS -eq '1') {
        $urls = @($urls[1..($urls.Count - 1)] + $urls[0])
    }
    return $urls
}

function Get-VerifiedAsset {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Sha256,
        [Parameter(Mandatory = $true)][string]$Url
    )
    $full = Join-Path $Root $Path
    if (Test-Sha256 -Path $full -Expected $Sha256) {
        Write-Host ("Asset ready: {0}" -f $Path)
        return
    }
    if (Test-Path -LiteralPath $full) {
        Write-Warning ("Cached file failed SHA-256 verification and will be downloaded again: {0}" -f $Path)
        Remove-Item -LiteralPath $full -Force
    }

    $parent = Split-Path -Parent $full
    if ($parent -and !(Test-Path -LiteralPath $parent)) {
        New-Item -ItemType Directory -Path $parent -Force | Out-Null
    }
    $part = "$full.part"
    $urls = @(Get-AssetDownloadUrls -Url $Url)
    $curlCode = -1
    for ($i = 0; $i -lt $urls.Count; $i++) {
        $currentUrl = $urls[$i]
        $hasFallback = $i -lt ($urls.Count - 1)
        $resume = (Test-Path -LiteralPath $part -PathType Leaf) -and ((Get-Item -LiteralPath $part).Length -gt 0)
        $baseArgs = @(
            '-fL', '--progress-bar', '--retry', '5', '--retry-delay', '2',
            '--connect-timeout', '20', '--max-time', '1800',
            '--speed-limit', '1024', '--speed-time', '30'
        )
        if ($hasFallback) {
            # Fail over quickly when the original host is unreachable; the
            # fallback attempt still gets the full retry budget below.
            $baseArgs[3] = '1'
            $baseArgs[7] = '8'
        }
        if ($resume) {
            Write-Host ("Resuming {0} from {1:N1} MiB; interrupted downloads can be resumed by rerunning the build." -f $Path, ((Get-Item -LiteralPath $part).Length / 1MB))
            $attemptArgs = [string[]]($baseArgs + @('-C', '-'))
        } else {
            Write-Host ("Downloading {0}; this can take several minutes on a slow connection." -f $Path)
            $attemptArgs = [string[]]$baseArgs
        }
        Write-Host ("Source: {0}" -f $currentUrl)
        & $script:CurlExe @attemptArgs -o $part $currentUrl
        $curlCode = $LASTEXITCODE
        if ($curlCode -ne 0 -and $resume) {
            Write-Warning ("Could not resume {0} (curl exit code {1}); restarting this download from zero." -f $Path, $curlCode)
            if (Test-Path -LiteralPath $part) { Remove-Item -LiteralPath $part -Force }
            & $script:CurlExe @baseArgs -o $part $currentUrl
            $curlCode = $LASTEXITCODE
        }
        if ($curlCode -eq 0) { break }
        if ($hasFallback) {
            Write-Warning ("Download source failed (curl exit code {0}); trying a checksum-verified fallback mirror." -f $curlCode)
        }
    }
    if ($curlCode -ne 0) {
        throw ("Download failed with exit code {0}. Tried: {1}. Partial data is kept; rerun the build to resume." -f $curlCode, ($urls -join ', '))
    }
    if (!(Test-Sha256 -Path $part -Expected $Sha256)) {
        $actual = if (Test-Path -LiteralPath $part) {
            (Get-FileHash -LiteralPath $part -Algorithm SHA256).Hash
        } else {
            '(no file)'
        }
        if (Test-Path -LiteralPath $part) { Remove-Item -LiteralPath $part -Force }
        throw ("SHA-256 mismatch for {0}. Expected {1}, got {2}." -f $Path, $Sha256.ToUpperInvariant(), $actual)
    }
    Move-Item -LiteralPath $part -Destination $full -Force
    if (!(Test-Sha256 -Path $full -Expected $Sha256)) {
        throw ("SHA-256 verification failed after saving {0}." -f $Path)
    }
    Write-Host ("Downloaded and verified: {0}" -f $Path)
}

function Expand-TarIfNeeded {
    param(
        [Parameter(Mandatory = $true)][string]$ArchiveRelative,
        [Parameter(Mandatory = $true)][string]$DestinationRelative,
        [Parameter(Mandatory = $true)][string]$MarkerRelative,
        [Parameter(Mandatory = $true)][string]$Label
    )
    $marker = Join-Path $Root $MarkerRelative
    if (Test-Path -LiteralPath $marker -PathType Leaf) { return }
    $archive = Join-Path $Root $ArchiveRelative
    $destination = Join-Path $Root $DestinationRelative
    if (!(Test-Path -LiteralPath $destination)) {
        New-Item -ItemType Directory -Path $destination -Force | Out-Null
    }
    Invoke-Native -FilePath $script:TarExe -ArgumentList @('-xf', $archive, '-C', $destination) -Activity ("Extract {0}" -f $Label)
    if (!(Test-Path -LiteralPath $marker -PathType Leaf)) {
        throw ("{0} extraction did not produce {1}." -f $Label, $MarkerRelative)
    }
}

function Resolve-InnoSetup {
    if ($env:JIEQI_ISCC) {
        if (!(Test-Path -LiteralPath $env:JIEQI_ISCC -PathType Leaf)) {
            throw ("JIEQI_ISCC does not point to an ISCC.exe file: {0}" -f $env:JIEQI_ISCC)
        }
        return (Resolve-Path -LiteralPath $env:JIEQI_ISCC).Path
    }
    $vendorCompiler = Join-Path $Vendor 'toolchain\innosetup\app\ISCC.exe'
    if (Test-Path -LiteralPath $vendorCompiler -PathType Leaf) {
        return $vendorCompiler
    }
    Get-VerifiedAsset -Path $InnoInstallerRelative -Sha256 $InnoSha256 -Url $InnoUrl
    $setup = Join-Path $Root $InnoInstallerRelative
    $appDir = Join-Path $Vendor 'toolchain\innosetup\app'
    Invoke-Native -FilePath $setup -ArgumentList @(
        '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-',
        '/CURRENTUSER', '/NOICONS', ("/DIR={0}" -f $appDir)
    ) -Activity ("Install Inno Setup {0} compiler" -f $InnoVersion) -Hint 'Check network access or set JIEQI_ISCC to an existing ISCC.exe.'
    if (!(Test-Path -LiteralPath $vendorCompiler -PathType Leaf)) {
        throw ("Inno Setup {0} was installed but ISCC.exe was not found at {1}." -f $InnoVersion, $vendorCompiler)
    }
    return $vendorCompiler
}

function Test-Python314 {
    param([string]$Exe)
    if (!$Exe -or !(Test-Path -LiteralPath $Exe -PathType Leaf)) { return $false }
    $oldPreference = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & $Exe -c 'import sys; raise SystemExit(0 if sys.version_info[:2] == (3, 14) and sys.maxsize > 2**32 else 1)' *> $null
        return ($LASTEXITCODE -eq 0)
    } catch {
        return $false
    } finally {
        $ErrorActionPreference = $oldPreference
    }
}

function Find-Python314 {
    $py = Get-Command py.exe -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($py) {
        $oldPreference = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try {
            & $py.Source -3.14 -c 'import sys; raise SystemExit(0 if sys.version_info[:2] == (3, 14) and sys.maxsize > 2**32 else 1)' *> $null
            $valid = ($LASTEXITCODE -eq 0)
        } catch {
            $valid = $false
        } finally {
            $ErrorActionPreference = $oldPreference
        }
        if ($valid) {
            return [pscustomobject]@{ File = $py.Source; Prefix = @('-3.14') }
        }
    }

    foreach ($name in @('python.exe', 'python3.exe')) {
        $cmd = Get-Command $name -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($cmd -and ($cmd.Source -notmatch '\\Microsoft\\WindowsApps\\') -and (Test-Python314 $cmd.Source)) {
            return [pscustomobject]@{ File = $cmd.Source; Prefix = @() }
        }
    }

    $candidates = @(
        (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python314\python.exe'),
        (Join-Path $env:ProgramFiles 'Python314\python.exe'),
        (Join-Path ${env:ProgramFiles(x86)} 'Python314\python.exe'),
        'C:\Python314\python.exe',
        (Join-Path $env:LOCALAPPDATA 'Python\pythoncore-3.14-64\python.exe')
    )
    foreach ($candidate in $candidates) {
        if (Test-Python314 $candidate) {
            return [pscustomobject]@{ File = $candidate; Prefix = @() }
        }
    }
    return $null
}

function Initialize-PythonEnvironment {
    param([object]$BasePython)
    $venvDir = Join-Path $Vendor 'venv'
    $python = Join-Path $venvDir 'Scripts\python.exe'
    if (Test-Path -LiteralPath $python) { return $python }
    if (Test-Path -LiteralPath $venvDir) {
        throw "vendor\venv exists but does not contain Scripts\python.exe. Remove vendor\venv and build again."
    }
    if ($null -eq $BasePython) {
        throw "Python 3.14 x64 is required. Install it from https://www.python.org/downloads/windows/ and run the build again."
    }
    $venvArgs = [string[]](@($BasePython.Prefix) + @('-m', 'venv', $venvDir))
    Invoke-Native -FilePath $BasePython.File -ArgumentList $venvArgs -Activity 'Create Python 3.14 virtual environment'
    if (!(Test-Path -LiteralPath $python -PathType Leaf) -or !(Test-Python314 $python)) {
        throw "The Python virtual environment was not created correctly. Remove vendor\venv and try again."
    }
    return $python
}

function Resolve-NodeToolchain {
    $nodeExe = $null
    if ($env:JIEQI_NODE) {
        $requested = $env:JIEQI_NODE
        if (![System.IO.Path]::IsPathRooted($requested)) {
            $requested = Join-Path $Root $requested
        }
        if (!(Test-Path -LiteralPath $requested -PathType Leaf)) {
            throw ("JIEQI_NODE does not point to an existing node.exe: {0}" -f $env:JIEQI_NODE)
        }
        $nodeExe = (Resolve-Path -LiteralPath $requested).Path
        Write-Host ("Using Node.js from JIEQI_NODE: {0}" -f $nodeExe)
    } else {
        Get-VerifiedAsset -Path $NodeArchive -Sha256 $NodeSha256 -Url ("https://nodejs.org/dist/v{0}/node-v{0}-win-x64.zip" -f $NodeVersion)
        Expand-TarIfNeeded -ArchiveRelative $NodeArchive -DestinationRelative 'vendor\toolchain' -MarkerRelative (Join-Path $NodeFolder 'node.exe') -Label ("Node.js {0}" -f $NodeVersion)
        $nodeExe = Join-Path $Root (Join-Path $NodeFolder 'node.exe')
    }

    # Do not pipe the native process into Select-Object -First: stopping the
    # pipeline early can change LASTEXITCODE and hide the real exit status.
    $versionOutput = & $nodeExe --version
    $versionExit = $LASTEXITCODE
    $versionText = @($versionOutput) | Select-Object -First 1
    if ($versionExit -ne 0 -or !$versionText) {
        throw ("Could not run Node.js: {0}" -f $nodeExe)
    }
    $versionText = ([string]$versionText).Trim()
    if ($versionText -notmatch '^v(\d+)\.(\d+)\.(\d+)$') {
        throw ("Unrecognized Node.js version '{0}' from {1}." -f $versionText, $nodeExe)
    }
    $major = [int]$Matches[1]
    $minor = [int]$Matches[2]
    if (($major -lt 22) -or (($major -eq 22) -and ($minor -lt 12))) {
        throw ("Node.js 22.12 or newer is required; found {0} at {1}." -f $versionText, $nodeExe)
    }

    $nodeDir = Split-Path -Parent $nodeExe
    $npmCli = Join-Path $nodeDir 'node_modules\npm\bin\npm-cli.js'
    if (!(Test-Path -LiteralPath $npmCli -PathType Leaf)) {
        Get-VerifiedAsset -Path 'vendor\npm.tgz' -Sha256 $NpmSha256 -Url $NpmUrl
        Expand-TarIfNeeded -ArchiveRelative 'vendor\npm.tgz' -DestinationRelative 'vendor' -MarkerRelative 'vendor\package\bin\npm-cli.js' -Label 'npm'
        $npmCli = Join-Path $Root 'vendor\package\bin\npm-cli.js'
    }

    $script:NodeExe = $nodeExe
    $script:NpmCli = $npmCli
    $nodePathEntry = $nodeDir + [System.IO.Path]::PathSeparator
    if (!($env:Path.StartsWith($nodePathEntry, [System.StringComparison]::OrdinalIgnoreCase))) {
        $env:Path = "$nodeDir$([System.IO.Path]::PathSeparator)$env:Path"
    }
    Write-Host ("Node.js {0}: {1}" -f $versionText, $nodeExe)
}

function Remove-BuildOutputs {
    $relativePaths = @(
        'gui\dist',
        'vendor\www',
        'vendor\engines',
        'vendor\dist\studio\QiMou',
        'vendor\dist\installer',
        'vendor\pack',
        'vendor\QiMou.spec',
        'vendor\PikaJieQi.exe',
        'vendor\reader.dll',
        'vendor\reader.lib',
        'vendor\reader.exp'
    )
    foreach ($relative in $relativePaths) {
        $full = [System.IO.Path]::GetFullPath((Join-Path $Root $relative))
        if (!$full.StartsWith($Root + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) {
            throw ("Refusing to clean a path outside the repository: {0}" -f $full)
        }
        if (Test-Path -LiteralPath $full) {
            Remove-Item -LiteralPath $full -Recurse -Force
            Write-Host ("Removed {0}" -f $relative)
        }
    }
    $studio = Join-Path $Vendor 'dist\studio'
    if (Test-Path -LiteralPath $studio -PathType Container) {
        Get-ChildItem -LiteralPath $studio -File -Filter 'QiMou-Portable-*-win64.zip*' |
            Where-Object { $_.Name -match '^QiMou-Portable-\d+\.\d+\.\d+[\w.-]*-win64\.zip(\.sha256)?$' } |
            ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force }
    }
    foreach ($pattern in @('*.obj', '*.o')) {
        $generated = @(Get-ChildItem -LiteralPath $Vendor -File -Filter $pattern -ErrorAction SilentlyContinue)
        foreach ($item in $generated) {
            Remove-Item -LiteralPath $item.FullName -Force
        }
    }
}

function Get-RepoCommit {
    $git = Get-Command git.exe -ErrorAction SilentlyContinue | Select-Object -First 1
    if (!$git) { return 'unknown' }
    $oldPreference = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $value = & $git.Source -C $Root rev-parse --short HEAD 2>$null
        if ($LASTEXITCODE -eq 0 -and $value) { return ([string]$value).Trim() }
    } catch {
        # Git is optional for building.
    } finally {
        $ErrorActionPreference = $oldPreference
    }
    return 'unknown'
}

function Write-BuildResult {
    param(
        [Parameter(Mandatory = $true)][string]$Status,
        [Parameter(Mandatory = $true)][string]$Message,
        [int]$ExitCode = 0
    )
    $now = Get-Date
    $singleLineMessage = $Message -replace '\r?\n', ' '
    $lines = @(
        'status=' + $Status,
        'exit_code=' + $ExitCode,
        'stage=' + $script:Stage,
        'started=' + $script:StartedAt.ToString('o'),
        'finished=' + $now.ToString('o'),
        ('elapsed_seconds={0:N1}' -f ($now - $script:StartedAt).TotalSeconds),
        'commit=' + (Get-RepoCommit),
        'log=' + $script:LogPath,
        'message=' + $singleLineMessage
    )
    if ($script:StageTimings.Count -gt 0) {
        $lines += ('stages=' + ($script:StageTimings -join '; '))
    }
    if ($Status -eq 'succeeded') { $lines += ('launcher=' + $launcher) }
    if ($script:PortablePath) {
        $lines += ('portable=' + $script:PortablePath)
        $lines += ('portable_sha256=' + $script:PortableSha256)
    }
    if ($script:ArtifactPath) {
        $lines += ('artifact=' + $script:ArtifactPath)
    }
    if ($script:InstallerPath) {
        $lines += ('installer=' + $script:InstallerPath)
        if ($script:InstallerSha256) {
            $lines += ('installer_sha256=' + $script:InstallerSha256)
        }
    }
    Set-Content -LiteralPath (Join-Path $LogDir 'last-build.txt') -Value $lines -Encoding UTF8
}

$buildLock = $null
if (!(Test-Path -LiteralPath $Vendor)) {
    New-Item -ItemType Directory -Path $Vendor -Force | Out-Null
}
try {
    # Keep the lock file in place; the exclusive file handle, not its
    # existence, prevents two builds from corrupting the same .part file.
    $buildLock = [System.IO.File]::Open(
        (Join-Path $Vendor 'build.lock'),
        [System.IO.FileMode]::OpenOrCreate,
        [System.IO.FileAccess]::ReadWrite,
        [System.IO.FileShare]::None
    )
} catch {
    Write-Host 'Another build is already running. Wait for it to finish, then retry.' -ForegroundColor Red
    exit 1
}

$exitCode = 0
$failureMessage = $null
try {
    if (!(Test-Path -LiteralPath $LogDir)) {
        New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
    }
    $stamp = $script:StartedAt.ToString('yyyyMMdd-HHmmss')
    $script:LogPath = Join-Path $LogDir ("build-{0}-{1}.log" -f $stamp, $PID)
    try {
        Start-Transcript -LiteralPath $script:LogPath -Force | Out-Null
        $script:TranscriptStarted = $true
    } catch {
        Write-Warning ("Could not start the build transcript: {0}" -f $_.Exception.Message)
    }

    if ($Jobs -eq 0) {
        $Jobs = [Math]::Min(64, [Math]::Max(1, [Environment]::ProcessorCount))
    }
    $env:JIEQI_BUILD_JOBS = [string]$Jobs

    Write-Stage 'Check Windows build prerequisites'
    Write-Host ("Repository: {0}" -f $Root)
    Write-Host ("Parallel compile jobs: {0}" -f $Jobs)
    $target = if ($SourceOnly) { 'Local only' } elseif ($buildRelease) { 'Local + standalone + portable ZIP + installer' } else { 'Local + standalone' }
    Write-Host ("Build targets: {0}" -f $target)
    $problems = @()
    if ([IntPtr]::Size -ne 8 -or $env:PROCESSOR_ARCHITECTURE -ne 'AMD64') {
        $problems += 'A 64-bit x64 Windows process is required (Windows 10/11 x64).'
    }

    $requiredFiles = @(
        'prepare.sh',
        'gui\package.json',
        'gui\package-lock.json',
        'windows\requirements.txt',
        'windows\build.cmd',
        'windows\build_engines.py',
        'windows\test_windows.py',
        'start-windows.cmd',
        'res\icon.ico',
        'windows\app.py'
    )
    if (!$SourceOnly) { $requiredFiles += 'windows\package.ps1' }
    if ($buildRelease) { $requiredFiles += 'windows\installer.iss' }
    foreach ($file in $requiredFiles) {
        if (!(Test-Path -LiteralPath (Join-Path $Root $file) -PathType Leaf)) {
            $problems += ("Required repository file is missing: {0}" -f $file)
        }
    }

    foreach ($toolName in @('curl.exe', 'tar.exe')) {
        $tool = Get-Command $toolName -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($tool) {
            if ($toolName -eq 'curl.exe') { $script:CurlExe = $tool.Source } else { $script:TarExe = $tool.Source }
        } else {
            $problems += ("{0} was not found on PATH. Windows 10 1803 or newer is required." -f $toolName)
        }
    }

    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    if (!(Test-Path -LiteralPath $vswhere -PathType Leaf)) {
        $problems += 'Visual Studio Installer was not found. Install Visual Studio 2022 or newer with the "Desktop development with C++" workload and the Windows SDK.'
    } else {
        $vsOutput = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
        $vsExit = $LASTEXITCODE
        $vsPath = @($vsOutput) | Select-Object -First 1
        if ($vsExit -ne 0 -or !$vsPath) {
            $problems += 'A Visual Studio C++ x64 toolchain was not found. Install the "Desktop development with C++" workload with the Windows SDK.'
        } else {
            Write-Host ("Visual C++ tools: {0}" -f ([string]$vsPath).Trim())
        }
    }

    $sdkInclude = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\Include'
    $sdkVersions = @(Get-ChildItem -LiteralPath $sdkInclude -Directory -ErrorAction SilentlyContinue)
    if ($sdkVersions.Count -eq 0) {
        $problems += 'Windows SDK headers were not found under Windows Kits\10\Include. Add the Windows SDK to the Visual Studio installation.'
    }

    $basePython = Find-Python314
    $venvPython = Join-Path $Vendor 'venv\Scripts\python.exe'
    if (Test-Path -LiteralPath $venvPython) {
        if (Test-Python314 $venvPython) {
            Write-Host ("Python 3.14 x64: {0}" -f $venvPython)
        } else {
            $problems += 'vendor\venv is not a working Python 3.14 x64 environment. Remove vendor\venv and build again.'
        }
    } elseif ($null -eq $basePython) {
        $problems += 'Python 3.14 x64 was not found. Install it from https://www.python.org/downloads/windows/ (the py launcher is optional).'
    } else {
        Write-Host ("Python 3.14 x64: {0}" -f $basePython.File)
    }

    if ($problems.Count -gt 0) {
        throw ("Prerequisites are missing or invalid:`n  - " + ($problems -join "`n  - "))
    }

    if ($Clean) {
        Write-Stage 'Clean previous build outputs'
        Remove-BuildOutputs
    }

    Write-Stage 'Restore pinned assets and local toolchain'
    if (Test-Path -LiteralPath $script:CurlExe) {
        # Asset pins are maintained once in prepare.sh and shared with macOS.
        $prepareLines = @(Get-Content -LiteralPath (Join-Path $Root 'prepare.sh') -Encoding UTF8)
        $modelCount = 0
        foreach ($line in $prepareLines) {
            if ($line -match '^get_asset vendor/(jieqi|classifier|pieces|pose|xiangqi)\.onnx ([0-9a-fA-F]{64}) (https://\S+)$') {
                $assetName = $Matches[1]
                $assetSha = $Matches[2]
                $assetUrl = $Matches[3]
                Get-VerifiedAsset -Path ("vendor\{0}.onnx" -f $assetName) -Sha256 $assetSha -Url $assetUrl
                $modelCount++
            }
        }
        if ($modelCount -ne 5) { throw ("Expected 5 ONNX model pins in prepare.sh, found {0}." -f $modelCount) }

        $assetCount = 0
        foreach ($line in $prepareLines) {
            if ($line -match '^get_asset vendor/([\w.-]+\.(?:nnue|jqn|zip|7z)) ([0-9a-fA-F]{64}) (https://\S+)$') {
                $assetName = $Matches[1]
                $assetSha = $Matches[2]
                $assetUrl = $Matches[3]
                Get-VerifiedAsset -Path ("vendor\{0}" -f $assetName) -Sha256 $assetSha -Url $assetUrl
                $assetCount++
            }
        }
        if ($assetCount -ne 5) { throw ("Expected 5 engine asset pins in prepare.sh, found {0}." -f $assetCount) }
    }

    $llvmSha = '45145C035D9246E1DE16F1873AA9AFA863D93909F4A8F363E2EB38A04031D3C3'
    Get-VerifiedAsset -Path 'vendor\llvm.zip' -Sha256 $llvmSha -Url 'https://github.com/mstorsjo/llvm-mingw/releases/download/20250613/llvm-mingw-20250613-ucrt-x86_64.zip'
    Expand-TarIfNeeded -ArchiveRelative 'vendor\llvm.zip' -DestinationRelative 'vendor' -MarkerRelative 'vendor\llvm-mingw-20250613-ucrt-x86_64\bin\clang++.exe' -Label 'LLVM-MinGW'

    Resolve-NodeToolchain

    Write-Stage 'Install Python and web dependencies'
    $python = Initialize-PythonEnvironment -BasePython $basePython
    $requirements = Join-Path $Root 'windows\requirements.txt'
    $requirementsHash = (Get-FileHash -LiteralPath $requirements -Algorithm SHA256).Hash
    $pythonStamp = Join-Path $Vendor '.python-deps.sha256'
    $reusePython = !$RefreshDeps -and (Test-Path -LiteralPath $python) -and (Test-Path -LiteralPath $pythonStamp) -and ((Get-Content -LiteralPath $pythonStamp -Raw).Trim() -eq $requirementsHash)
    if ($reusePython) {
        Write-Host 'Python dependencies unchanged; reusing vendor\venv.'
    } else {
        Invoke-Native -FilePath $python -ArgumentList @('-m', 'pip', 'install', '--disable-pip-version-check', '--retries', '3', '--timeout', '60', '-r', $requirements) -Activity 'Install pinned Python dependencies' -Hint 'Check network access and the pip index configuration.'
        Set-Content -LiteralPath $pythonStamp -Value $requirementsHash -Encoding ASCII
    }

    $packageJson = Join-Path $Root 'gui\package.json'
    $packageLock = Join-Path $Root 'gui\package-lock.json'
    $npmHash = (Get-FileHash -LiteralPath $packageJson -Algorithm SHA256).Hash + ':' + (Get-FileHash -LiteralPath $packageLock -Algorithm SHA256).Hash
    $nodeStamp = Join-Path $Vendor '.node-deps.sha256'
    $vite = Join-Path $Root 'gui\node_modules\vite\bin\vite.js'
    $reuseNode = !$RefreshDeps -and (Test-Path -LiteralPath $vite) -and (Test-Path -LiteralPath $nodeStamp) -and ((Get-Content -LiteralPath $nodeStamp -Raw).Trim() -eq $npmHash)
    if ($reuseNode) {
        Write-Host 'Web dependencies unchanged; reusing gui\node_modules.'
    } else {
        Push-Location -LiteralPath (Join-Path $Root 'gui')
        try {
            Invoke-Native -FilePath $script:NodeExe -ArgumentList @($script:NpmCli, 'ci', '--no-audit', '--no-fund') -Activity 'Install pinned web dependencies (npm ci)' -Hint 'Check network access, proxy settings and the npm registry.'
        } finally {
            Pop-Location
        }
        Set-Content -LiteralPath $nodeStamp -Value $npmHash -Encoding ASCII
    }

    Write-Stage 'Build Windows host and capture reader'
    Invoke-Native -FilePath (Join-Path $Root 'windows\build.cmd') -ArgumentList @() -Activity 'Compile PikaJieQi.exe and reader.dll with MSVC' -Hint 'Open a Developer Command Prompt if you need the full compiler diagnostics, or inspect the messages above.'

    Write-Stage 'Build chess engines'
    Invoke-Native -FilePath $python -ArgumentList @('-X', 'utf8', (Join-Path $Root 'windows\build_engines.py')) -Activity 'Build engines and unpack pinned Windows releases' -Hint 'The failing engine log is in vendor\<Engine>.log.'

    Write-Stage 'Build Studio web interface'
    $www = Join-Path $Root 'vendor\www'
    Push-Location -LiteralPath (Join-Path $Root 'gui')
    try {
        Invoke-Native -FilePath $script:NodeExe -ArgumentList @($vite, 'build', '--mode', 'windows', '--outDir', $www, '--emptyOutDir') -Activity 'Build Windows WebView2 frontend with Vite'
    } finally {
        Pop-Location
    }
    if (!(Test-Path -LiteralPath (Join-Path $www 'index.html') -PathType Leaf)) {
        throw 'The Vite build completed without producing vendor\www\index.html.'
    }

    if (!$SkipTests) {
        Write-Stage 'Run automated tests'
        Invoke-Native -FilePath $python -ArgumentList @('-X', 'utf8', (Join-Path $Root 'windows\test_windows.py')) -Activity 'Run Windows Python tests'

        $testFiles = @(Get-ChildItem -LiteralPath (Join-Path $Root 'gui\tests') -File -Filter '*.test.mjs' | Sort-Object Name | ForEach-Object { $_.FullName })
        if ($testFiles.Count -eq 0) { throw 'No Node.js test files were found under gui\tests.' }
        $testArgs = [string[]](@('--test') + $testFiles)
        Push-Location -LiteralPath (Join-Path $Root 'gui')
        try {
            Invoke-Native -FilePath $script:NodeExe -ArgumentList $testArgs -Activity 'Run frontend Node.js tests'
        } finally {
            Pop-Location
        }
    } else {
        Write-Host 'Tests skipped (-SkipTests).'
    }

    $artifactPath = $null
    $installerPath = $null
    if (!$SourceOnly) {
        Write-Stage 'Create standalone Windows package'
        if ([System.IO.Path]::IsPathRooted($DistPath)) {
            $distFull = [System.IO.Path]::GetFullPath($DistPath)
        } else {
            $distFull = [System.IO.Path]::GetFullPath((Join-Path $Root $DistPath))
        }
        $packageScript = Join-Path $Root 'windows\package.ps1'
        $packageArgs = [string[]]@('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $packageScript, '-DistPath', $distFull)
        if ($SkipTests) { $packageArgs += '-SkipTests' }
        Invoke-Native -FilePath 'powershell.exe' -ArgumentList $packageArgs -Activity 'Build the PyInstaller onedir package and run its WebView2 check'
        $artifactPath = Join-Path $distFull 'QiMou\QiMou.exe'
        if (!(Test-Path -LiteralPath $artifactPath -PathType Leaf)) {
            throw ("Packaging completed without producing {0}." -f $artifactPath)
        }
        $script:ArtifactPath = $artifactPath
    }
    if ($buildRelease) {
        Write-Stage 'Create portable Windows ZIP'
        $appVersion = [string]((Get-Content -LiteralPath (Join-Path $Root 'gui\package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version)
        if ($appVersion -notmatch '^\d+\.\d+\.\d+') {
            throw ("gui\package.json has an invalid installer version: {0}" -f $appVersion)
        }
        $portable = Join-Path $distFull ("QiMou-Portable-{0}-win64.zip" -f $appVersion)
        $tempZip = "$portable.$PID.tmp"
        try {
            Invoke-Native -FilePath $python -ArgumentList @('-m', 'zipfile', '-c', $tempZip, (Join-Path $distFull 'QiMou')) -Activity 'Archive the complete standalone directory'
            Move-Item -LiteralPath $tempZip -Destination $portable -Force
        } finally {
            if (Test-Path -LiteralPath $tempZip) { Remove-Item -LiteralPath $tempZip -Force }
        }
        $script:PortableSha256 = Write-ReleaseChecksum -Path $portable
        $script:PortablePath = $portable

        Write-Stage 'Create Windows installer (setup.exe)'
        $iscc = Resolve-InnoSetup
        if ([System.IO.Path]::IsPathRooted($InstallerOutput)) {
            $installerDir = [System.IO.Path]::GetFullPath($InstallerOutput)
        } else {
            $installerDir = [System.IO.Path]::GetFullPath((Join-Path $Root $InstallerOutput))
        }
        if (!(Test-Path -LiteralPath $installerDir)) {
            New-Item -ItemType Directory -Path $installerDir -Force | Out-Null
        }
        $isccArgs = [string[]]@(
            ("/DMyAppVersion={0}" -f $appVersion),
            ("/DMySourceDir={0}" -f (Join-Path $distFull 'QiMou')),
            ("/DMyOutputDir={0}" -f $installerDir),
            ("/DMyIconFile={0}" -f (Join-Path $Root 'res\icon.ico')),
            (Join-Path $Root 'windows\installer.iss')
        )
        Invoke-Native -FilePath $iscc -ArgumentList $isccArgs -Activity ("Compile QiMou {0} setup.exe with Inno Setup" -f $appVersion) -Hint 'Inspect the ISCC output above for the installer script line that failed.'
        $installerPath = Join-Path $installerDir ("QiMou-Setup-{0}-win64.exe" -f $appVersion)
        if (!(Test-Path -LiteralPath $installerPath -PathType Leaf)) {
            throw ("Installer compilation completed without producing {0}." -f $installerPath)
        }
        $script:InstallerPath = $installerPath
        $script:InstallerSha256 = Write-ReleaseChecksum -Path $installerPath
    }

    $elapsed = (Get-Date) - $script:StartedAt
    Complete-StageTiming
    Write-Host ''
    Write-Host ("BUILD SUCCEEDED in {0:N1}s" -f $elapsed.TotalSeconds) -ForegroundColor Green
    foreach ($timing in $script:StageTimings) { Write-Host ("  {0}" -f $timing) }
    Write-Host ("Local testing: {0}" -f $launcher)
    if ($artifactPath) { Write-Host ("Standalone application: {0}" -f $artifactPath) }
    if ($buildRelease) {
        Write-Host ("Portable ZIP: {0}" -f $script:PortablePath)
        Write-Host ("Windows installer: {0}" -f $installerPath)
        Write-Host 'Each release file has a matching .sha256 checksum.'
    }
    Write-BuildResult -Status 'succeeded' -Message 'Build completed.' -ExitCode 0
    Write-Host ("Build log: {0}" -f $script:LogPath)
} catch {
    $exitCode = 1
    $failureMessage = $_.Exception.Message
    if (!$failureMessage) { $failureMessage = [string]$_ }
    Write-Host ''
    Write-Host ("BUILD FAILED during stage: {0}" -f $script:Stage) -ForegroundColor Red
    Write-Host $failureMessage -ForegroundColor Red
    Write-Host ''
    Complete-StageTiming
    try {
        if (Test-Path -LiteralPath $LogDir) {
            Write-BuildResult -Status 'failed' -Message $failureMessage -ExitCode 1
        }
    } catch {
        Write-Warning ("Could not write last-build.txt: {0}" -f $_.Exception.Message)
    }
    if ($script:LogPath) { Write-Host ("Build log: {0}" -f $script:LogPath) }
    Write-Host ("Last result: {0}" -f (Join-Path $LogDir 'last-build.txt'))
} finally {
    if ($null -ne $buildLock) {
        $buildLock.Dispose()
        $buildLock = $null
    }
    if ($script:TranscriptStarted) {
        try { Stop-Transcript | Out-Null } catch { }
    }
}
exit $exitCode
