<#
.SYNOPSIS
Synchronise the vendored instruction-fidelity skill with its upstream repository.

.DESCRIPTION
Clones the upstream repository, copies the skill's content files over the vendored
copy as LF-only UTF-8, runs the skill's own validator and commits only that
directory. Upstream packaging files intended for the standalone repository
(.gitignore) are skipped so a nested ignore file cannot silently hide files here.

BOM-free UTF-8 and LF line endings are written explicitly: a plain `git clone`
on Windows checks files out as CRLF because of core.autocrlf, which would turn a
no-op sync into a whole-file diff.

.PARAMETER SourcePath
Reuse an existing clone instead of fetching over the network.

.PARAMETER TargetPath
Vendored skill directory to update. Defaults to .agents/skills/instruction-fidelity.

.PARAMETER Check
Report drift without writing anything. Exit 0 when in sync, 2 when drift exists.

.PARAMETER NoCommit
Copy and validate, but leave the result unstaged for review.

.EXAMPLE
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/sync-instruction-fidelity.ps1 -Check

.EXAMPLE
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/sync-instruction-fidelity.ps1
#>
[CmdletBinding()]
param(
    [string]$SourcePath = '',
    [string]$TargetPath = '',
    [string]$RepoUrl = 'https://github.com/RudyCity/instruction-fidelity',
    [switch]$Check,
    [switch]$NoCommit
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$skillPath = '.agents/skills/instruction-fidelity'
if (-not $TargetPath) { $TargetPath = Join-Path $repoRoot $skillPath }
if (-not (Test-Path -LiteralPath $TargetPath)) { throw "Vendored skill directory not found: $TargetPath" }
$TargetPath = (Resolve-Path -LiteralPath $TargetPath).Path

function Read-NormalizedText {
    param([Parameter(Mandatory)][string]$Path)
    return ([System.IO.File]::ReadAllText($Path)) -replace "`r`n", "`n"
}

function Get-SkillVersion {
    param([Parameter(Mandatory)][string]$SkillFile)
    if (-not (Test-Path -LiteralPath $SkillFile)) { throw "SKILL.md not found: $SkillFile" }
    $match = Select-String -LiteralPath $SkillFile -Pattern '^version:\s*(\S+)\s*$' | Select-Object -First 1
    if (-not $match) { throw "No 'version:' frontmatter found in $SkillFile" }
    return $match.Matches[0].Groups[1].Value
}

$tempClone = ''
if (-not $SourcePath) {
    $tempClone = Join-Path ([System.IO.Path]::GetTempPath()) ('instruction-fidelity-' + [guid]::NewGuid().ToString('N'))
    Write-Host "Cloning $RepoUrl"
    & git -c core.autocrlf=false -c core.eol=lf clone --depth 1 --quiet $RepoUrl $tempClone
    if ($LASTEXITCODE -ne 0) { throw 'git clone failed' }
    $SourcePath = $tempClone
}
if (-not (Test-Path -LiteralPath $SourcePath)) { throw "Upstream source not found: $SourcePath" }
$SourcePath = (Resolve-Path -LiteralPath $SourcePath).Path

try {
    $upstreamFiles = @(
        Get-ChildItem -LiteralPath $SourcePath -Recurse -File -Force |
            Where-Object { $_.FullName -notmatch '\\\.git\\' -and $_.Name -ne '.gitignore' }
    )
    if ($upstreamFiles.Count -eq 0) { throw "No content files found under $SourcePath" }

    $drift = New-Object System.Collections.ArrayList
    foreach ($file in $upstreamFiles) {
        $relative = $file.FullName.Substring($SourcePath.Length).TrimStart('\')
        $destination = Join-Path $TargetPath $relative
        if (-not (Test-Path -LiteralPath $destination)) {
            [void]$drift.Add([pscustomobject]@{ Relative = $relative; Text = (Read-NormalizedText -Path $file.FullName) })
            continue
        }
        $upstreamText = Read-NormalizedText -Path $file.FullName
        $localText = Read-NormalizedText -Path $destination
        if ([string]::CompareOrdinal($upstreamText, $localText) -ne 0) {
            [void]$drift.Add([pscustomobject]@{ Relative = $relative; Text = $upstreamText })
        }
    }

    $upstreamVersion = Get-SkillVersion -SkillFile (Join-Path $SourcePath 'SKILL.md')
    $localVersion = Get-SkillVersion -SkillFile (Join-Path $TargetPath 'SKILL.md')

    if ($drift.Count -eq 0) {
        Write-Host "Already in sync at v$localVersion ($($upstreamFiles.Count) content files)."
        exit 0
    }

    Write-Host "Drift detected: $($drift.Count) of $($upstreamFiles.Count) file(s) differ (v$localVersion -> v$upstreamVersion)."
    foreach ($item in $drift) { Write-Host "  $($item.Relative)" }
    if ($Check) { exit 2 }

    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    foreach ($item in $drift) {
        $destination = Join-Path $TargetPath $item.Relative
        $parent = Split-Path -Parent $destination
        if (-not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
        [System.IO.File]::WriteAllText($destination, $item.Text, $utf8NoBom)
        Write-Host "  updated $($item.Relative)"
    }

    $validator = Join-Path $TargetPath 'scripts\validate.py'
    if (-not (Test-Path -LiteralPath $validator)) { throw "Validator missing: $validator" }
    if (-not (Get-Command python -ErrorAction SilentlyContinue)) { throw 'python not found on PATH; cannot validate.' }

    Write-Host 'Validating...'
    $validatorOutput = @(& python $validator 2>&1)
    $validatorExit = $LASTEXITCODE
    $validatorOutput | Select-Object -Last 1
    if ($validatorExit -ne 0) { throw "Validator failed with exit code $validatorExit" }
    $summary = @($validatorOutput | Where-Object { $_ -match '^SUMMARY' } | Select-Object -Last 1)
    if ($summary.Count -eq 0 -or $summary[0] -notmatch 'failures=0') { throw "Validator did not report failures=0 (got: $($summary -join '; '))" }

    if ($NoCommit) {
        Write-Host "Synced to v$upstreamVersion; changes left unstaged (-NoCommit)."
        exit 0
    }

    & git -C $repoRoot add -- $skillPath
    if ($LASTEXITCODE -ne 0) { throw 'git add failed' }
    $staged = @(& git -C $repoRoot diff --cached --name-only)
    $outside = @($staged | Where-Object { $_ -notlike "$skillPath/*" })
    if ($outside.Count -gt 0) { throw "Refusing to commit unrelated staged paths: $($outside -join ', ')" }

    & git -C $repoRoot commit --quiet -m "docs(skills): sync instruction-fidelity to v$upstreamVersion" -- $skillPath
    if ($LASTEXITCODE -ne 0) { throw 'git commit failed' }
    Write-Host "Committed v$upstreamVersion."
    exit 0
}
finally {
    if ($tempClone -and (Test-Path -LiteralPath $tempClone)) {
        Remove-Item -LiteralPath $tempClone -Recurse -Force -ErrorAction SilentlyContinue
    }
}
