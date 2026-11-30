<#
.SYNOPSIS
    Installs the Mirage-BitChord theme, the Mirage DJ extension and the
    Mirage Lyrics custom app into Spicetify, then applies the build.

.DESCRIPTION
    Copies every component into the Spicetify data directory, registers the
    theme, extension and custom app, and runs `spicetify apply`.
    Existing copies of these three components are replaced.

.PARAMETER SpicetifyData
    Override the Spicetify data directory (the folder that holds Themes,
    Extensions and CustomApps). Defaults to the directory of `spicetify -c`.

.PARAMETER NoApply
    Copy and configure only. Skips `spicetify apply`.

.EXAMPLE
    .\install.ps1

.EXAMPLE
    .\install.ps1 -SpicetifyData "$env:APPDATA\spicetify" -NoApply
#>

#Requires -Version 5.1
[CmdletBinding()]
param(
    [string]$SpicetifyData = "",
    [switch]$NoApply
)

$ErrorActionPreference = "Stop"
$script:Root = Split-Path -Parent $MyInvocation.MyCommand.Path

function Write-Step {
    param([string]$Message)
    Write-Host "  -> $Message" -ForegroundColor Cyan
}

function Write-Ok {
    param([string]$Message)
    Write-Host "  ok $Message" -ForegroundColor Green
}

function Resolve-SpicetifyData {
    if ($SpicetifyData) {
        if (-not (Test-Path -LiteralPath $SpicetifyData)) {
            throw "SpicetifyData path does not exist: $SpicetifyData"
        }
        return (Resolve-Path -LiteralPath $SpicetifyData).Path
    }

    $command = Get-Command spicetify -ErrorAction SilentlyContinue
    if (-not $command) {
        throw "spicetify was not found on PATH. Install Spicetify CLI first: https://spicetify.app/docs/getting-started"
    }

    try {
        $configPath = (& spicetify -c 2>$null | Select-Object -First 1)
        if ($LASTEXITCODE -eq 0 -and $configPath) {
            $configPath = $configPath.Trim()
            if (Test-Path -LiteralPath $configPath) {
                return Split-Path -Parent $configPath
            }
        }
    } catch {
        # fall through to the standard location
    }

    if ($env:APPDATA) {
        $fallback = Join-Path $env:APPDATA "spicetify"
        if (Test-Path -LiteralPath $fallback) {
            return $fallback
        }
    }

    throw "Could not locate the Spicetify data directory. Pass -SpicetifyData <path>."
}

function Invoke-Spicetify {
    param(
        [Parameter(Mandatory = $true)][string[]]$Arguments,
        [switch]$AllowFailure
    )

    & spicetify @Arguments
    if ($LASTEXITCODE -ne 0 -and -not $AllowFailure) {
        throw "spicetify $($Arguments -join ' ') failed with exit code $LASTEXITCODE"
    }
}

function Get-ConfigValue {
    param([Parameter(Mandatory = $true)][string]$Key)

    $file = Join-Path $data "config-xpui.ini"
    if (-not (Test-Path -LiteralPath $file)) { return "" }

    $pattern = "^\s*" + [regex]::Escape($Key) + "\s*=\s*(.*)$"
    foreach ($line in Get-Content -LiteralPath $file) {
        if ($line -match $pattern) {
            return $Matches[1].Trim().Trim('"')
        }
    }
    return ""
}

function Add-ConfigListEntry {
    param(
        [Parameter(Mandatory = $true)][string]$Key,
        [Parameter(Mandatory = $true)][string]$Entry
    )

    # Read the ini directly: `spicetify config <key>` prints a decorated list,
    # and splitting that output wrote quotes back into the config file.
    $raw = Get-ConfigValue -Key $Key

    $entries = @()
    if ($raw) {
        $entries = @($raw -split '\|' | ForEach-Object { $_.Trim().Trim('"') } | Where-Object { $_ })
    }

    if ($entries -contains $Entry) {
        Write-Ok "$Key already contains $Entry"
        return
    }

    $entries += $Entry
    Invoke-Spicetify -Arguments @("config", $Key, ($entries -join "|"))
    Write-Ok "$Key -> $($entries -join '|')"
}

function Install-Directory {
    param(
        [Parameter(Mandatory = $true)][string]$Source,
        [Parameter(Mandatory = $true)][string]$Destination
    )

    if (-not (Test-Path -LiteralPath $Source)) {
        throw "Missing source directory: $Source"
    }
    if (Test-Path -LiteralPath $Destination) {
        Remove-Item -LiteralPath $Destination -Recurse -Force
    }
    New-Item -ItemType Directory -Path (Split-Path -Parent $Destination) -Force | Out-Null
    Copy-Item -LiteralPath $Source -Destination $Destination -Recurse -Force
}

function Install-File {
    param(
        [Parameter(Mandatory = $true)][string]$Source,
        [Parameter(Mandatory = $true)][string]$Destination
    )

    if (-not (Test-Path -LiteralPath $Source)) {
        throw "Missing source file: $Source"
    }
    New-Item -ItemType Directory -Path (Split-Path -Parent $Destination) -Force | Out-Null
    Copy-Item -LiteralPath $Source -Destination $Destination -Force
}

Write-Host ""
Write-Host "Mirage-BitChord installer" -ForegroundColor White
Write-Host "-------------------------" -ForegroundColor DarkGray

$data = Resolve-SpicetifyData
Write-Step "Spicetify data: $data"

$themeSource = Join-Path $script:Root "Themes\Mirage-BitChord"
$extensionSource = Join-Path $script:Root "Extensions\mirage-dj.js"
$appSource = Join-Path $script:Root "CustomApps\mirage-lyrics"

Install-Directory -Source $themeSource -Destination (Join-Path $data "Themes\Mirage-BitChord")
Write-Ok "theme installed"

Install-File -Source $extensionSource -Destination (Join-Path $data "Extensions\mirage-dj.js")
Write-Ok "extension installed"

Install-Directory -Source $appSource -Destination (Join-Path $data "CustomApps\mirage-lyrics")
Write-Ok "custom app installed"

Invoke-Spicetify -Arguments @("config", "current_theme", "Mirage-BitChord")
Invoke-Spicetify -Arguments @("config", "color_scheme", "Base")
Write-Ok "theme selected"

Invoke-Spicetify -Arguments @("config", "inject_css", "1")
Invoke-Spicetify -Arguments @("config", "replace_colors", "1") -AllowFailure
Invoke-Spicetify -Arguments @("config", "overwrite_config", "1") -AllowFailure
Write-Ok "css injection enabled"

Add-ConfigListEntry -Key "extensions" -Entry "mirage-dj.js"
Add-ConfigListEntry -Key "custom_apps" -Entry "mirage-lyrics"

if ($NoApply) {
    Write-Host ""
    Write-Host "Skipped apply (-NoApply)." -ForegroundColor Yellow
    Write-Host "Run: spicetify apply" -ForegroundColor Yellow
    exit 0
}

Write-Step "applying"
try {
    Invoke-Spicetify -Arguments @("apply")
} catch {
    Write-Host "  apply failed, running a backup first" -ForegroundColor Yellow
    Invoke-Spicetify -Arguments @("backup")
    Invoke-Spicetify -Arguments @("apply")
}

Write-Host ""
Write-Host "Done." -ForegroundColor Green
Write-Host "  theme     : Mirage-BitChord / Base"
Write-Host "  extension : mirage-dj.js  (Ctrl+J)"
Write-Host "  app       : mirage-lyrics"
Write-Host "  restart Spotify if the changes do not appear." -ForegroundColor DarkGray
Write-Host ""
