<#
.SYNOPSIS
  Applies the demo code change and commits it, so Impact Analysis has a real
  commit to analyse.

.DESCRIPTION
  Native PowerShell: no bash, no sed, nothing that needs a POSIX shell on PATH.
  The .sh versions beside this one do the same thing for anyone on a Unix shell.

  THE TARGET WAS CHOSEN, NOT PICKED AT RANDOM. ExposureCalcService is reached by
  33 code nodes across M2, M4, M5 and M6 with 13 inbound edges, and carries FIVE
  historical defects (DEF-001, DEF-007, DEF-010, DEF-018, DEF-021) -- so the QA
  Impact Assessment's historical indicator has real rows to point at rather than
  an empty list. AuditService has wider reach (57) and was rejected for having
  no defect history at all.

  WHAT THE CHANGE MEANS. EXPOSURE_STATES decides which facility states count
  toward a borrower's group exposure. Dropping 'Suspended' means a suspended
  facility stops contributing -- the same class of regression DEF-018 ("undrawn
  committed excluded from group exposure") already records against this file.
  One array literal; wide consequences.

  The file is written back WITHOUT a BOM. Set-Content -Encoding utf8 adds one on
  Windows PowerShell 5.1, and a BOM in a .ts file shows up as a stray character
  at the top of the diff.
#>

$ErrorActionPreference = 'Stop'

$repo = Resolve-Path (Join-Path $PSScriptRoot '..\..')
Set-Location $repo

$target  = 'src\shared\ExposureCalcService.ts'
$before  = "const EXPOSURE_STATES = ['Active', 'Suspended'];"
$after   = "const EXPOSURE_STATES = ['Active'];"
$message = 'demo: exclude Suspended facilities from group exposure (PBI-017)'

$path = Join-Path $repo $target
if (-not (Test-Path $path)) {
    Write-Error "Target file not found: $target"
}

$text = [System.IO.File]::ReadAllText($path)

if ($text.Contains($after) -and -not $text.Contains($before)) {
    Write-Host 'The demo change is already applied.' -ForegroundColor Yellow
    Write-Host 'Run scripts\demo\revert-change.ps1 first if you want to re-apply it.'
    exit 0
}
if (-not $text.Contains($before)) {
    Write-Error "$target does not contain the expected line:`n  $before"
}

# Contains/Replace on the literal string -- not -replace, whose regex would
# treat the square brackets as a character class and silently match nothing.
$text = $text.Replace($before, $after)
[System.IO.File]::WriteAllText($path, $text, (New-Object System.Text.UTF8Encoding($false)))

git add -- $target
git commit -q -m $message
if ($LASTEXITCODE -ne 0) { Write-Error 'git commit failed' }

$sha = (git rev-parse --short HEAD).Trim()
Write-Host ''
Write-Host "Demo change committed as $sha" -ForegroundColor Green
Write-Host 'Open Impact Analysis and click Analyze Impact -- the commit is already'
Write-Host 'selected, because the change list reads git log rather than a fixture.'
