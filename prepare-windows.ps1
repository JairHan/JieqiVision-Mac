# Compatibility entry point. The real Windows build entry is build-windows.ps1.
[CmdletBinding()]
param(
    [switch]$Package,
    [switch]$Clean,
    [switch]$SkipTests,
    [ValidateRange(0, 64)]
    [int]$Jobs = 0,
    [string]$DistPath = 'vendor\dist\studio'
)

$forward = @{
    Package = $Package
    Clean = $Clean
    SkipTests = $SkipTests
    Jobs = $Jobs
    DistPath = $DistPath
}
& (Join-Path $PSScriptRoot 'build-windows.ps1') @forward
exit $LASTEXITCODE
