# Discode is an unofficial custom frontend. The shortcut runs this copy in -Launch mode.
param(
    [string] $Frontend = (Join-Path $PSScriptRoot 'frontend'),
    [switch] $Launch
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$caption = 'Discode - unofficial frontend'
$utf8 = [Text.UTF8Encoding]::new($false)
$localAppData = [Environment]::GetFolderPath('LocalApplicationData')
$root = Join-Path $localAppData 'Discode-T3'
$marker = Join-Path $root 'installation.json'
$launcher = Join-Path $root 'Discode.ps1'
$assets = Join-Path $root 'frontend'
$roaming = Join-Path $root 'roaming'
$data = Join-Path $root 'home'
$userdata = Join-Path $data 'userdata'
$settings = Join-Path $userdata 'desktop-settings.json'

function Assert-DiscodeDirectory {
    param([string] $Path)
    $entry = Get-Item -LiteralPath $Path -Force
    if (-not $entry.PSIsContainer -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Expected a regular directory at $Path. Refusing to follow a link or junction."
    }
}

function Test-DesktopHost {
    param([string] $Path)
    if (-not $Path -or -not [IO.File]::Exists($Path)) { return $false }
    $folder = [IO.Path]::GetDirectoryName($Path)
    if (-not [IO.File]::Exists((Join-Path $folder 'resources\server.asar'))) { return $false }
    $version = [Diagnostics.FileVersionInfo]::GetVersionInfo($Path)
    return [version]::new($version.FileMajorPart, $version.FileMinorPart, $version.FileBuildPart) -ge [version]'0.1.18'
}

function Find-DesktopHost {
    param([string] $Previous)
    if (Test-DesktopHost $Previous) { return $Previous }
    foreach ($candidate in @(
        (Join-Path $localAppData 'Programs\T3 Code\T3 Code.exe'),
        (Join-Path $localAppData 'Programs\t3code\T3 Code.exe'),
        (Join-Path $env:ProgramFiles 'T3 Code\T3 Code.exe')
    )) {
        if (Test-DesktopHost $candidate) { return $candidate }
    }
    $picker = [Windows.Forms.OpenFileDialog]::new()
    try {
        $picker.Title = 'Choose the installed T3 Code desktop executable (0.1.18 or newer)'
        $picker.Filter = 'T3 Code desktop|T3 Code.exe|Application|*.exe'
        if ($picker.ShowDialog() -ne 'OK') { return $null }
        if (-not (Test-DesktopHost $picker.FileName)) {
            throw 'Select the installed T3 Code executable with a matching packaged server, version 0.1.18 or newer.'
        }
        return $picker.FileName
    } finally {
        $picker.Dispose()
    }
}

function Install-DiscodeFrontend {
    param([string] $Executable, [bool] $Fresh)
    Assert-DiscodeDirectory $Frontend
    foreach ($name in 'index.html', 'discode.svg', 'discode.webmanifest') {
        if (-not [IO.File]::Exists((Join-Path $Frontend $name))) {
            throw "Missing $name. Extract the entire Discode archive or rebuild the frontend."
        }
    }
    $shortcutPath = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Discode (isolated).lnk'
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($shortcutPath)
    if ([IO.File]::Exists($shortcutPath) -and -not $shortcut.Arguments.Contains($launcher)) {
        throw "Another shortcut already uses $shortcutPath. Rename it before installing."
    }
    $prompt = @"
Only install Discode from a source you trust. A custom frontend can read conversations, access connected environments and run commands with your permissions.

Frontend: $Frontend
Desktop host: $Executable
Isolated local profile: $root

Save your work and quit any existing Discode window before continuing. Install this frontend, create the Discode (isolated) desktop shortcut and launch now?
"@
    if ([Windows.Forms.MessageBox]::Show($prompt, $caption, 'YesNo', 'Warning', 'Button2') -ne 'Yes') {
        return $false
    }

    if ($Fresh) {
        New-Item -ItemType Directory -Path $root | Out-Null
        [IO.Directory]::CreateDirectory($userdata) | Out-Null
        [IO.Directory]::CreateDirectory($roaming) | Out-Null
    }

    # Stage the whole build first. The host watches this path and expects an intact index.
    $id = [guid]::NewGuid().ToString('N')
    $next = Join-Path $root "incoming-$id"
    $previous = Join-Path $root "previous-$id"
    Copy-Item -LiteralPath $Frontend -Destination $next -Recurse -Force
    if (-not $Fresh) { [IO.Directory]::Move($assets, $previous) }
    try {
        [IO.Directory]::Move($next, $assets)
    } catch {
        if (-not $Fresh) { [IO.Directory]::Move($previous, $assets) }
        throw
    }

    # Only seed the new profile. Keep the user's native/custom frontend choice on update.
    if ($Fresh) {
        $initial = @{
            customFrontend = @{ directory = $assets }
            serverExposureMode = 'local-only'
            localEnvironmentEnabled = $true
            wslBackendEnabled = $false
            wslOnly = $false
        }
        [IO.File]::WriteAllText($settings, ($initial | ConvertTo-Json), $utf8)
    }
    [IO.File]::WriteAllText($launcher, [IO.File]::ReadAllText($PSCommandPath), $utf8)
    $state = @{ format = 'discode-frontend-v1'; executable = $Executable }
    [IO.File]::WriteAllText($marker, ($state | ConvertTo-Json), $utf8)

    $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $shortcut.Arguments = '-NoProfile -STA -ExecutionPolicy RemoteSigned -File "' + $launcher + '" -Launch'
    $shortcut.WorkingDirectory = $root
    $shortcut.WindowStyle = 7
    $shortcut.Description = 'Launch Discode with a separate local host and desktop profile'
    $shortcut.IconLocation = (Join-Path $env:SystemRoot 'System32\shell32.dll') + ',14'
    $shortcut.Save()
    if (-not $Fresh) { Remove-Item -LiteralPath $previous -Recurse -Force -ErrorAction Continue }
    return $true
}

try {
    $fresh = -not (Test-Path -LiteralPath $root)
    $executable = $null
    if (-not $fresh) {
        Assert-DiscodeDirectory $root
        if (-not [IO.File]::Exists($marker)) {
            throw "The folder $root is not managed by this installer. Back it up and move it aside before continuing."
        }
        foreach ($file in $marker, $launcher, $settings) {
            if ((Get-Item -LiteralPath $file -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
                throw "Refusing to use a linked file at $file"
            }
        }
        $state = [IO.File]::ReadAllText($marker) | ConvertFrom-Json
        if ($state.format -ne 'discode-frontend-v1') { throw "Unrecognized installation in $root" }
        foreach ($path in $data, $userdata, $roaming, $assets) { Assert-DiscodeDirectory $path }
        $executable = $state.executable
    }
    if ($Launch) {
        if ($fresh -or -not (Test-DesktopHost $executable)) {
            throw 'The saved desktop host is unavailable or incompatible. Run Discode Install.cmd again.'
        }
    } else {
        $executable = Find-DesktopHost $executable
        if (-not $executable) { exit 0 }
        if (-not (Install-DiscodeFrontend $executable $fresh)) { exit 0 }
    }

    # Packaged Electron reads APPDATA for Chromium and T3CODE_HOME for host data.
    # Use a child-specific environment, even when invoked from a configured T3 terminal.
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.UseShellExecute = $false
    $start.FileName = $executable
    $start.WorkingDirectory = [IO.Path]::GetDirectoryName($executable)
    foreach ($key in 'ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'T3CODE_PORT', 'T3CODE_DESKTOP_USER_DATA_DIR', 'T3CODE_DESKTOP_LAUNCHER_PATH') {
        $start.EnvironmentVariables.Remove($key)
    }
    $start.EnvironmentVariables['APPDATA'] = $roaming
    $start.EnvironmentVariables['T3CODE_HOME'] = $data
    $start.EnvironmentVariables['T3CODE_DESKTOP_APP_USER_MODEL_ID'] = 'local.discode.desktop'
    $start.EnvironmentVariables['T3CODE_DISABLE_AUTO_UPDATE'] = 'true'
    [Diagnostics.Process]::Start($start) | Out-Null
} catch {
    [Windows.Forms.MessageBox]::Show($_.Exception.Message, $caption, 'OK', 'Error') | Out-Null
    exit 1
}
