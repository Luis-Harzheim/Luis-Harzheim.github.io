$ErrorActionPreference = 'Stop'

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$watcher = Join-Path $PSScriptRoot 'publish-watch.mjs'
$node = (Get-Command node -ErrorAction Stop).Source
$taskName = 'WakeBattle Auto Publish'

if (-not (Test-Path -LiteralPath (Join-Path $projectRoot '.git'))) {
  throw 'WakeBattle needs its GitHub repository connected before automatic publishing can start.'
}
if (-not (git -C $projectRoot remote get-url origin 2>$null)) {
  throw 'WakeBattle has no GitHub remote yet. Connect the repository first.'
}

$action = New-ScheduledTaskAction -Execute $node -Argument "`"$watcher`"" -WorkingDirectory $projectRoot
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Description 'Publish stable WakeBattle edits and deploy the phone app.' -Force | Out-Null
Start-ScheduledTask -TaskName $taskName
Write-Host 'WakeBattle Auto Publish is running and will start again at your next Windows sign-in.'
