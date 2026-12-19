$ErrorActionPreference = 'Stop'
$taskName = 'WakeBattle Auto Publish'
$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($task) {
  Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
  Write-Host 'WakeBattle automatic publishing is turned off.'
} else {
  Write-Host 'WakeBattle automatic publishing is already off.'
}
