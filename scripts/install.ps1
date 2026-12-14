# Sqiril Copilot installer for Windows (PowerShell 5.1 or newer).
#
#   irm https://devaraj764.github.io/sqiril-copilot-site/install.ps1 | iex
#
# 1. Looks for Node.js 24 or newer. If it is missing or too old, it downloads the official
#    Node.js build from nodejs.org, checks its SHA-256 checksum, and keeps it in
#    %LOCALAPPDATA%\Sqiril\node. Nothing is installed system-wide and no administrator rights are needed.
# 2. Downloads the latest release from GitHub (about 1 MB) and installs it. If GitHub cannot be reached, it uses npm instead.
# 3. Puts the `sqiril-copilot` command on your PATH (for new windows).
# 4. Starts it (unless $env:SQIRIL_NO_START = '1').
#
# Run it again at any time to update.
#   $env:SQIRIL_TAG = 'beta'         install from npm instead of GitHub, using this npm tag or version
#   $env:SQIRIL_SOURCE = '<url|file>' install from this address or .tgz file instead of the latest GitHub release
#   $env:SQIRIL_NO_START = '1'       install only, do not start it
#   $env:SQIRIL_PRIVATE_NODE = '1'   always use the private Node.js

function Install-SqirilCopilot {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'   # the progress bar makes downloads very slow in Windows PowerShell 5.1
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}

  $Pkg = '@sqiril/copilot'
  $Tag = if ($env:SQIRIL_TAG) { $env:SQIRIL_TAG } else { '' }
  $Source = if ($env:SQIRIL_SOURCE) { $env:SQIRIL_SOURCE } else { 'https://github.com/devaraj764/SqirilCopilot/releases/latest/download/sqiril-copilot.tgz' }
  $NodeMajor = 24
  $Root = Join-Path $env:LOCALAPPDATA 'Sqiril'
  $NodeDir = Join-Path $Root 'node'

  function Say($t) { Write-Host $t }
  function Step($t) { Write-Host ''; Write-Host "==> $t" -ForegroundColor Green }
  function Fail($t) {
    Write-Host ''
    Write-Host "The install stopped: $t" -ForegroundColor Red
    Write-Host 'Nothing is broken. You can run the same command again.'
    Write-Host 'Help: https://devaraj764.github.io/sqiril-copilot-site/user/troubleshooting/'
    throw 'Sqiril Copilot install stopped.'
  }
  function Node-Ok {
    $n = Get-Command node -ErrorAction SilentlyContinue
    $m = Get-Command npm -ErrorAction SilentlyContinue
    if (-not $n -or -not $m) { return $false }
    $v = (& node -p 'process.versions.node.split(".")[0]') 2>$null
    return ($v -match '^\d+$' -and [int]$v -ge $NodeMajor)
  }

  Step 'Checking your computer'
  if ($PSVersionTable.PSVersion.Major -lt 5) { Fail 'This needs Windows PowerShell 5.1 or newer.' }
  if ($env:OS -ne 'Windows_NT') { Fail 'This installer is for Windows. On macOS or Linux use install.sh.' }
  $arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
  switch ($arch) {
    'AMD64' { $cpu = 'x64' }
    'ARM64' { $cpu = 'arm64' }
    default { Fail "Sqiril Copilot needs a 64-bit computer (this one reports '$arch')." }
  }
  Say "Windows $cpu"

  Step "Looking for Node.js $NodeMajor or newer"
  $usePrivate = $false
  if ($env:SQIRIL_PRIVATE_NODE -ne '1' -and (Node-Ok)) {
    Say "Found Node.js $(& node -v) with npm $(& npm -v). Using it."
  } else {
    $usePrivate = $true
    Say "Getting a private copy of Node.js $NodeMajor (nothing is installed system-wide)."
    $base = "https://nodejs.org/dist/latest-v$NodeMajor.x"
    try { $sums = (Invoke-WebRequest -UseBasicParsing -Uri "$base/SHASUMS256.txt").Content } catch { Fail 'Cannot reach nodejs.org. Check your internet connection (and any proxy or VPN), then run this again.' }
    $line = ($sums -split "`n" | Where-Object { $_ -match "  node-v$NodeMajor\.\d+\.\d+-win-$cpu\.zip\s*$" } | Select-Object -First 1)
    if (-not $line) { Fail "nodejs.org has no Node.js $NodeMajor build for win-$cpu." }
    $parts = $line.Trim() -split '\s+'
    $want = $parts[0].ToLower(); $file = $parts[1]

    New-Item -ItemType Directory -Force -Path $Root | Out-Null
    $tmp = Join-Path $Root ('install-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
    New-Item -ItemType Directory -Force -Path $tmp | Out-Null
    try {
      Say "Downloading $file (about 30 MB)..."
      try { Invoke-WebRequest -UseBasicParsing -Uri "$base/$file" -OutFile (Join-Path $tmp $file) } catch { Fail 'The Node.js download failed. Check your internet connection and run this again.' }
      $got = (Get-FileHash -Algorithm SHA256 -Path (Join-Path $tmp $file)).Hash.ToLower()
      if ($got -ne $want) { Fail 'The Node.js download did not match its checksum, so it was thrown away. Run this again.' }
      Say 'Checksum matches.'
      try { Expand-Archive -Path (Join-Path $tmp $file) -DestinationPath $tmp -Force } catch { Fail 'Cannot unpack the Node.js download (the disk may be full).' }
      $src = Join-Path $tmp ($file -replace '\.zip$', '')
      if (-not (Test-Path (Join-Path $src 'node.exe'))) { Fail 'The Node.js download did not contain what was expected.' }
      if (Test-Path $NodeDir) { Remove-Item -Recurse -Force $NodeDir }
      Move-Item -Path $src -Destination $NodeDir
    } finally {
      Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
    }
    $env:Path = "$NodeDir;$env:Path"
    if (-not (Node-Ok)) { Fail 'The private Node.js does not run on this computer.' }
    Say "Installed Node.js $(& node -v) in $NodeDir"
  }

  Step "Installing Sqiril Copilot"
  # npm needs its global folder to be one we can write to; with the private Node.js it is its own folder
  if (-not $usePrivate) {
    $prefix = (& npm prefix -g 2>$null)
    $writable = $false
    try { $probe = Join-Path $prefix ('.w' + [guid]::NewGuid().ToString('N').Substring(0, 6)); New-Item -ItemType File -Path $probe -ErrorAction Stop | Out-Null; Remove-Item $probe -Force; $writable = $true } catch {}
    if (-not $writable) {
      $prefix = Join-Path $Root 'npm'
      New-Item -ItemType Directory -Force -Path $prefix | Out-Null
      Say "npm's global folder needs administrator rights, so installing into $prefix instead."
    }
  } else {
    $prefix = $NodeDir
  }
  $spec = if ($Tag) { "$Pkg@$Tag" } else { $Source }
  & npm install -g --no-fund --no-audit --loglevel=error --prefix $prefix $spec
  if ($LASTEXITCODE -ne 0) {
    if (-not $Tag -and -not $env:SQIRIL_SOURCE) {
      Say 'The GitHub download did not work. Trying npm instead.'
      & npm install -g --no-fund --no-audit --loglevel=error --prefix $prefix "$Pkg@beta"
      if ($LASTEXITCODE -ne 0) { Fail "Could not install Sqiril Copilot, from GitHub or from npm. Scroll up for the message. A common cause is no internet connection." }
    } else { Fail "Could not install $spec. Scroll up for npm's message. A common cause is no internet connection." }
  }

  Step 'Setting up the sqiril-copilot command'
  $cmdPath = Join-Path $prefix 'sqiril-copilot.cmd'
  if (-not (Test-Path $cmdPath)) { Fail "The package installed, but its command is not in $prefix." }
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $entries = @(); if ($userPath) { $entries = $userPath -split ';' | Where-Object { $_ } }
  $dirs = @($prefix); if ($usePrivate) { $dirs = @($NodeDir) }
  foreach ($d in $dirs) {
    if (-not ($entries | Where-Object { $_.TrimEnd('\') -ieq $d.TrimEnd('\') })) { $entries += $d }
  }
  [Environment]::SetEnvironmentVariable('Path', ($entries -join ';'), 'User')
  foreach ($d in $dirs) { if (-not (($env:Path -split ';') -contains $d)) { $env:Path = "$d;$env:Path" } }

  $ver = (& $cmdPath --version) 2>$null
  if (-not $ver) { Fail "The command was installed but does not run. Try: $cmdPath --version" }
  Say "sqiril-copilot $ver is ready."

  if ($env:SQIRIL_NO_START -eq '1') {
    Step 'Done'
    Say 'Start it with:  sqiril-copilot start'
  } else {
    Step 'Starting it'
    & $cmdPath start
    if ($LASTEXITCODE -eq 0) {
      Step 'Done'
      Say 'The control panel opens in your browser and walks you through adding the Chrome extension.'
    } else {
      Step 'Installed, but it did not start'
      Write-Host 'Try again with:  sqiril-copilot start    (more help: sqiril-copilot logs)' -ForegroundColor Yellow
    }
  }
  Say ''
  Say 'Open a new PowerShell window before using the sqiril-copilot command.'
  Say 'Next:   sqiril-copilot extension   (shows the folder to load in chrome://extensions)'
  Say 'Update: run the install command again.'
}

Install-SqirilCopilot
