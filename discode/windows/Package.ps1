# Run from Build Discode.cmd --package after a desktop-mode frontend build.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$frontend = Join-Path $repo 'apps\web\dist'
foreach ($name in 'index.html', 'discode.svg', 'discode.webmanifest') {
    if (-not [IO.File]::Exists((Join-Path $frontend $name))) {
        throw 'Build the Discode desktop frontend before packaging.'
    }
}

$release = Join-Path $repo 'release'
[IO.Directory]::CreateDirectory($release) | Out-Null
$bundle = Join-Path $release ('Discode-Frontend-Windows-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.zip')
$staging = Join-Path ([IO.Path]::GetTempPath()) ('Discode-' + [guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($staging) | Out-Null
try {
    foreach ($name in 'Install.cmd', 'Install.ps1', 'README.md') {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $staging
    }
    Copy-Item -LiteralPath (Join-Path $repo 'LICENSE') -Destination $staging
    Copy-Item -LiteralPath (Join-Path $repo 'third-party-licenses') -Destination $staging -Recurse
    Copy-Item -LiteralPath $frontend -Destination (Join-Path $staging 'frontend') -Recurse -Force
    [IO.Compression.ZipFile]::CreateFromDirectory($staging, $bundle)
    Write-Host "Unofficial Discode frontend bundle written to $bundle"
    Write-Host 'Extract all files and run Install.cmd on a PC with the matching T3 Code desktop host.'
} finally {
    Remove-Item -LiteralPath $staging -Recurse -Force
}
