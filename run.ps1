# Convenience launcher for HerdGuard on Windows PowerShell
$python = "C:\Users\Yashas P\AppData\Local\Python\bin\python.exe"
if (-not (Test-Path $python)) {
    $python = "python"
}
& $python "$PSScriptRoot\server.py"
