$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName PresentationFramework
  Add-Type -AssemblyName PresentationCore
  Add-Type -AssemblyName WindowsBase
  Add-Type -AssemblyName System.Xaml
  Add-Type -AssemblyName System.Web.Extensions
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  $codePath = Join-Path $PSScriptRoot 'PatrolWindow.cs'
  $source = Get-Content -LiteralPath $codePath -Raw -Encoding UTF8
  Add-Type -TypeDefinition $source -Language CSharp -ReferencedAssemblies @('PresentationCore','PresentationFramework','WindowsBase','System.Xaml','System.Web.Extensions','System.Windows.Forms','System.Drawing','System.Core')
  [Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
  [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
  $exitCode = [PatrolWindow.Program]::Run()
  exit $exitCode
} catch {
  [Console]::Error.WriteLine($_.Exception.ToString())
  exit 1
}
