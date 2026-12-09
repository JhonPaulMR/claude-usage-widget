const { execFile } = require('child_process');
const path = require('path');

const WIN32_TYPE_DEF = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Win32Focus {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
}
"@
`;

function runPowerShell(script) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve(false);
      return;
    }
    try {
      const encoded = Buffer.from(script, 'utf16le').toString('base64');
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
        { windowsHide: true, timeout: 5000 },
        (err, stdout) => {
          if (err) {
            resolve(false);
            return;
          }
          resolve(String(stdout || '').trim() === 'FOCUSED');
        }
      );
    } catch {
      resolve(false);
    }
  });
}

function escapePsString(str) {
  return String(str || '').replace(/'/g, "''");
}

function buildDesktopFocusScript() {
  return `
${WIN32_TYPE_DEF}
$procs = Get-Process -ErrorAction SilentlyContinue | Where-Object {
  $_.MainWindowHandle -ne [IntPtr]::Zero -and ($_.ProcessName -eq 'Claude' -or $_.MainWindowTitle -like '*Claude*')
}
$target = $procs | Select-Object -First 1
if ($target) {
  $hwnd = $target.MainWindowHandle
  if ([Win32Focus]::IsIconic($hwnd)) { [Win32Focus]::ShowWindowAsync($hwnd, 9) | Out-Null }
  [Win32Focus]::SetForegroundWindow($hwnd) | Out-Null
  Write-Output 'FOCUSED'
  exit 0
}
$exe = Join-Path $env:LOCALAPPDATA 'AnthropicClaude\\claude.exe'
if (Test-Path $exe) {
  Start-Process -FilePath $exe
  Write-Output 'FOCUSED'
  exit 0
}
$appx = Get-StartApps -ErrorAction SilentlyContinue | Where-Object { $_.Name -like '*Claude*' } | Select-Object -First 1
if ($appx) {
  Start-Process 'explorer.exe' ("shell:AppsFolder\\" + $appx.AppID)
  Write-Output 'FOCUSED'
  exit 0
}
`;
}

function buildCodeFocusScript(cwd) {
  const cwdBase = cwd ? path.basename(String(cwd).replace(/[\\/]+$/, '')) : '';
  const escapedBase = escapePsString(cwdBase);
  return `
${WIN32_TYPE_DEF}
$names = @('WindowsTerminal', 'Code', 'Cursor', 'powershell', 'pwsh', 'cmd', 'alacritty', 'wezterm-gui', 'mintty')
$cwdBase = '${escapedBase}'
$procs = Get-Process -ErrorAction SilentlyContinue | Where-Object {
  $_.MainWindowHandle -ne [IntPtr]::Zero -and ($names -contains $_.ProcessName)
}
$match = $procs | Where-Object {
  $_.MainWindowTitle -match '(?i)claude' -or ($cwdBase -ne '' -and $_.MainWindowTitle -like "*$cwdBase*")
} | Select-Object -First 1
if (-not $match) {
  $match = $procs | Select-Object -First 1
}
if ($match) {
  $hwnd = $match.MainWindowHandle
  if ([Win32Focus]::IsIconic($hwnd)) { [Win32Focus]::ShowWindowAsync($hwnd, 9) | Out-Null }
  [Win32Focus]::SetForegroundWindow($hwnd) | Out-Null
  Write-Output 'FOCUSED'
  exit 0
}
`;
}

async function focusClaudeTarget(target, { cwd } = {}) {
  try {
    if (process.platform !== 'win32') return false;
    if (target === 'desktop') {
      return await runPowerShell(buildDesktopFocusScript());
    }
    if (target === 'code') {
      return await runPowerShell(buildCodeFocusScript(cwd));
    }
    return false;
  } catch {
    return false;
  }
}

module.exports = {
  focusClaudeTarget,
};
