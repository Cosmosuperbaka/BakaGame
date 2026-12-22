[CmdletBinding()]
param(
    [ValidateRange(1, 120)]
    [int] $TtlMinutes = 30,

    [ValidateSet(2, 3, 4)]
    [int] $Teams = 2,

    [string] $BunPath
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$runner = Join-Path $root 'Server/scripts/CEEPrivateTournamentPreview.ts'

if (-not (Test-Path -LiteralPath $runner -PathType Leaf)) {
    throw 'The local preview launcher is missing from this checkout.'
}

if ($BunPath) {
    $bun = (Resolve-Path -LiteralPath $BunPath).Path
    if (-not (Test-Path -LiteralPath $bun -PathType Leaf)) {
        throw 'BunPath is not an executable file.'
    }
} else {
    $command = Get-Command bun.exe -CommandType Application -ErrorAction SilentlyContinue
    if (-not $command -and (Test-Path (Join-Path $root "node_modules/.bin/bun.CMD"))) { $command = Get-Item (Join-Path $root "node_modules/.bin/bun.CMD"); $bun = $command.FullName }
    if (-not $command) {
        throw 'Bun is not in PATH. Install Bun or pass -BunPath to the existing bun.exe.'
    }
    if (-not $bun) { $bun = $command.Source }
}

Push-Location -LiteralPath $root
try {
    & $bun --no-env-file run $runner --ttl-minutes $TtlMinutes --teams $Teams
    $code = $LASTEXITCODE
} finally {
    Pop-Location
}
exit $code
