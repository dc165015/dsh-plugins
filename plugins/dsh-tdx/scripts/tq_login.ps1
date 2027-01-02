$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$ids = @(Get-Process tdxw | Select-Object -ExpandProperty Id)
if ($ids.Count -eq 0) { exit 2 }
$root = [System.Windows.Automation.AutomationElement]::RootElement
$wcond = New-Object System.Windows.Automation.PropertyCondition(
  [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
  [System.Windows.Automation.ControlType]::Window)
$winCond = New-Object System.Windows.Automation.AndCondition($wcond, (New-Object System.Windows.Automation.PropertyCondition(
  [System.Windows.Automation.AutomationElement]::IsOffscreenProperty, $false)))
$wins = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $winCond)
foreach ($w in $wins) {
  if ($ids -notcontains $w.Current.ProcessId) { continue }
  $bcond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Button)
  $btns = $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, $bcond)
  foreach ($b in $btns) {
    if ($b.Current.Name -match '登录|登陆') {
      try {
        $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        Start-Sleep -Milliseconds 800
        exit 0
      } catch { }
    }
  }
}
$ws = New-Object -ComObject WScript.Shell
$title = (Get-Process tdxw | Where-Object { $_.MainWindowTitle } | Select-Object -First 1).MainWindowTitle
if ($title -and $ws.AppActivate($title)) {
  Start-Sleep -Milliseconds 500
  $ws.SendKeys('{ENTER}')
  exit 0
}
exit 3
