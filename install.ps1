#Requires -Version 5.1
<#
.SYNOPSIS
  Installs Loom Scribe from this folder on Windows.

.DESCRIPTION
  Checks for Bun, installs the dependencies, builds the web UI, puts a `loom-scribe`
  command on your PATH, then checks LM Studio and its models.

  Nothing outside this folder is touched except the `loom-scribe` command itself,
  which is two small files in Bun's bin folder. `.\install.ps1 -Uninstall` removes them.

.PARAMETER Yes
  Do not ask questions. Bun is not installed and no model is downloaded without an answer,
  so with -Yes those steps are reported and skipped.

.PARAMETER NoCommand
  Leave your PATH alone: do not create the `loom-scribe` command.

.PARAMETER Uninstall
  Remove the `loom-scribe` command. Your stories in the data folder are left where they are.
#>
param([switch]$Yes, [switch]$NoCommand, [switch]$Uninstall)

$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$binDir = if ($env:BUN_INSTALL) { Join-Path $env:BUN_INSTALL "bin" } else { Join-Path $env:USERPROFILE ".bun\bin" }
$shims = @((Join-Path $binDir "loom-scribe.cmd"), (Join-Path $binDir "loom-scribe"))

function Ask([string]$question) {
  if ($Yes) { return $false }
  return (Read-Host "$question [y/N]") -match '^(y|yes)$'
}
function Have([string]$name) { return [bool](Get-Command $name -ErrorAction SilentlyContinue) }
function Step([string]$text) { Write-Host "`n== $text" -ForegroundColor Cyan }

if ($Uninstall) {
  foreach ($shim in $shims) {
    if (Test-Path $shim) { Remove-Item $shim -Confirm:$false; Write-Host "Removed $shim" }
  }
  Write-Host "The loom-scribe command is gone. This folder and your data in it are untouched."
  exit 0
}

Step "Bun"
if (-not (Have "bun")) {
  Write-Host "Loom Scribe runs on Bun (https://bun.sh), and Bun is not installed."
  if (Ask "Install Bun now with its official installer?  (irm bun.sh/install.ps1 | iex)") {
    Invoke-RestMethod "https://bun.sh/install.ps1" | Invoke-Expression
    $env:Path = "$binDir;$env:Path"
  }
  if (-not (Have "bun")) {
    Write-Host "Install Bun from https://bun.sh, open a new terminal, and run this script again."
    exit 1
  }
}
Write-Host "Bun $(bun --version)"

Push-Location $root
try {
  Step "Dependencies"
  bun install
  if ($LASTEXITCODE -ne 0) { throw "bun install failed" }

  Step "Web UI"
  bun run build
  if ($LASTEXITCODE -ne 0) { throw "The build failed" }

  if (-not $NoCommand) {
    Step "The loom-scribe command"
    New-Item -ItemType Directory -Force $binDir | Out-Null
    $cli = Join-Path $root "src\cli.ts"
    # One for PowerShell and cmd, one for Git Bash and other POSIX shells.
    Set-Content -Path $shims[0] -Encoding ASCII -Value "@echo off`r`nbun `"$cli`" %*"
    [System.IO.File]::WriteAllText($shims[1], "#!/bin/sh`nexec bun `"$($cli -replace '\\', '/')`" `"`$@`"`n")
    Write-Host "Created $($shims[0])"
    $onPath = ($env:Path -split ";") | Where-Object { $_.TrimEnd("\") -ieq $binDir.TrimEnd("\") }
    if (-not $onPath) {
      Write-Host "$binDir is not on your PATH. Add it, or run Loom Scribe with: bun `"$cli`" start" -ForegroundColor Yellow
    }
  }

  Step "LM Studio and models"
  $setupArgs = @("src/cli.ts", "setup")
  if ($Yes) { $setupArgs += "--yes" }
  bun @setupArgs
  $healthy = $LASTEXITCODE -eq 0
}
finally {
  Pop-Location
}

Write-Host ""
if ($healthy) { Write-Host "Loom Scribe is installed. Start it with:  loom-scribe open" -ForegroundColor Green }
else { Write-Host "Loom Scribe is installed, with something left to fix (see above). Check again any time with:  loom-scribe doctor" -ForegroundColor Yellow }
