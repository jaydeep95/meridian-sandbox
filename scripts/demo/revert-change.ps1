<#
.SYNOPSIS
  Undoes the demo change with a new commit, restoring the pre-demo state.

.DESCRIPTION
  Native PowerShell: no bash, no sed.

  IT FINDS THE COMMIT, IT DOES NOT ASSUME IT IS HEAD. A revert that only works
  while the demo commit is still the branch tip refuses the moment any other
  work lands on top -- which is the normal case, since a demo is usually
  followed by more commits before anyone resets.

  IT DECIDES FROM THE FILE, NOT FROM COMMIT SUBJECTS. An earlier version
  searched the log for a matching "Revert ..." subject and broke on the second
  run: every demo commit carries the same subject, so one revert looked like it
  had undone them all and the script refused while the change was still applied.
  What the file currently contains is unambiguous; subjects are not.

  A revert commit is used rather than a reset, so this stays safe if you have
  committed anything else during the demo.
#>

$ErrorActionPreference = 'Stop'

$repo = Resolve-Path (Join-Path $PSScriptRoot '..\..')
Set-Location $repo

$target  = 'src\shared\ExposureCalcService.ts'
$applied = "const EXPOSURE_STATES = ['Active'];"

$path = Join-Path $repo $target
if (-not (Test-Path $path)) { Write-Error "Target file not found: $target" }

$text = [System.IO.File]::ReadAllText($path)
if (-not $text.Contains($applied)) {
    Write-Host 'The demo change is not applied -- nothing to revert.' -ForegroundColor Yellow
    exit 0
}

$sha = (git log -1 --format=%H --grep='^demo: exclude Suspended facilities')
if ([string]::IsNullOrWhiteSpace($sha)) {
    Write-Host 'The change is applied but no demo commit was found to revert.' -ForegroundColor Red
    Write-Host "Undo it by hand:  git checkout -- $target"
    exit 1
}
$sha = $sha.Trim()

git revert --no-edit $sha
if ($LASTEXITCODE -ne 0) { Write-Error 'git revert failed' }

Write-Host ''
Write-Host "Reverted $(git rev-parse --short $sha). Working tree restored." -ForegroundColor Green
Write-Host 'Reload Impact Analysis -- the change list reads git log, so it updates'
Write-Host 'immediately. There is no cached graph state to resync.'
