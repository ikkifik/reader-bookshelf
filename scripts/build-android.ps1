# Builds the signed Android APK (arm64, for phones and tablets) on Windows.
#
# Uses the Java 17, Android SDK and NDK installed under %LOCALAPPDATA%\Android
# and sets them for this build only: system-wide settings (JAVA_HOME, PATH)
# are left alone. The signing key is read from android-signing\ (gitignored).
#
# Output: src-tauri\gen\android\app\build\outputs\apk\universal\release\app-universal-release.apk
$ErrorActionPreference = 'Stop'

$A = Join-Path $env:LOCALAPPDATA 'Android'
$env:JAVA_HOME = Join-Path $A 'jdk-17'
$env:ANDROID_HOME = Join-Path $A 'Sdk'
$ndk = Get-ChildItem (Join-Path $env:ANDROID_HOME 'ndk') -Directory |
  Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
if (-not $ndk) { throw "No Android NDK found in $env:ANDROID_HOME\ndk" }
$env:NDK_HOME = $ndk.FullName
$env:Path = "$env:USERPROFILE\.cargo\bin;$env:JAVA_HOME\bin;$env:Path"

Set-Location (Split-Path $PSScriptRoot -Parent)
node node_modules/@tauri-apps/cli/tauri.js android build --apk --target aarch64
exit $LASTEXITCODE
