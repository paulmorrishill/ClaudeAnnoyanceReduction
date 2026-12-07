# The Windows helper of the chime daemon. One long-lived Windows PowerShell 5.1 process owns the idle time, the chime,
# the speech, the balloon and the tray icon.
#
# stdin: one JSON command per line from the daemon.
#   {"cmd":"chime","id":1,"path":"C:\\...\\chime.wav"}   plays the .wav file, then sends done
#   {"cmd":"speak","id":2,"text":"Auth service deploy waiting"}   speaks the text, then sends done
#   {"cmd":"balloon","title":"Claude is waiting","text":"..."}
#   {"cmd":"state","count":2,"paused":false,"resume_at":"14:30","queue":["..."],"playing":"..."}
# stdout: one JSON event per line to the daemon.
#   {"ev":"ready","speech":true}   {"ev":"idle","ms":1234}   {"ev":"done","id":1}
#   {"ev":"menu","action":"pause|pause_for|resume|clear|clear_all|test|exit","minutes":30,"title":"..."}
#
# The text of a command is data. It goes to SpeakAsync as plain text and to WinForms as a label, never to a shell.
#
# Environment: CHIME_HELPER_TRAY (1 shows the tray icon), CHIME_HELPER_VOLUME (0-100), CHIME_VOICE, CHIME_LOG_FILE.

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ChimeNative {
  [StructLayout(LayoutKind.Sequential)]
  private struct LastInputInfo { public uint Size; public uint Time; }
  [DllImport("user32.dll")]
  private static extern bool GetLastInputInfo(ref LastInputInfo info);
  [DllImport("user32.dll")]
  public static extern bool DestroyIcon(IntPtr handle);
  public static long IdleMs() {
    var info = new LastInputInfo();
    info.Size = (uint)Marshal.SizeOf(info);
    if (!GetLastInputInfo(ref info)) return -1;
    return unchecked((uint)Environment.TickCount - info.Time);
  }
}
'@

$utf8 = New-Object System.Text.UTF8Encoding($false)
$script:writer = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), $utf8)
$script:writer.AutoFlush = $true
$script:reader = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $utf8)

function Send-Event([hashtable]$event) {
  $script:writer.WriteLine(($event | ConvertTo-Json -Compress -Depth 4))
}

# Speech. Keep one synthesizer for the life of the process: the first call of a new one is slow.
$script:speech = $null
try {
  Add-Type -AssemblyName System.Speech
  $script:speech = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $script:speech.SetOutputToDefaultAudioDevice()
  $volume = 100
  if ([int]::TryParse("$env:CHIME_HELPER_VOLUME", [ref]$volume)) { $script:speech.Volume = [Math]::Max(0, [Math]::Min(100, $volume)) }
  if ($env:CHIME_VOICE) { try { $script:speech.SelectVoice($env:CHIME_VOICE) } catch { } }
} catch {
  $script:speech = $null
}

function Get-WavMs([string]$path) {
  $bytes = [System.IO.File]::ReadAllBytes($path)
  if ($bytes.Length -lt 44) { return 0 }
  $rate = [Math]::Max(1, [BitConverter]::ToInt32($bytes, 28))
  $pos = 12
  while ($pos + 8 -le $bytes.Length) {
    $id = [System.Text.Encoding]::ASCII.GetString($bytes, $pos, 4)
    $size = [BitConverter]::ToInt32($bytes, $pos + 4)
    if ($id -eq 'data') { return [Math]::Min(30000, [int]([double]$size * 1000 / $rate)) }
    $pos += 8 + $size + ($size % 2)
  }
  return 1500
}

# Work: chime and speak commands run one at a time, in order. The tray stays responsive while they play.
$script:work = New-Object System.Collections.Queue
$script:current = $null

function Start-Work($job) {
  try {
    if ($job.kind -eq 'chime') {
      $player = New-Object System.Media.SoundPlayer([string]$job.path)
      $player.Load()
      $player.Play()
      $job.player = $player
      $job.until = [DateTime]::UtcNow.AddMilliseconds((Get-WavMs ([string]$job.path)) + 50)
    } elseif ($null -ne $script:speech) {
      $job.prompt = $script:speech.SpeakAsync([string]$job.text)
    } else {
      $job.until = [DateTime]::UtcNow
    }
    $script:current = $job
  } catch {
    Send-Event @{ ev = 'done'; id = $job.id; error = "$_" }
  }
}

function Step-Work {
  if ($null -ne $script:current) {
    $job = $script:current
    $done = if ($null -ne $job.prompt) { $job.prompt.IsCompleted } else { [DateTime]::UtcNow -ge $job.until }
    if (-not $done) { return }
    Send-Event @{ ev = 'done'; id = $job.id }
    $script:current = $null
  }
  if ($script:work.Count -gt 0) { Start-Work $script:work.Dequeue() }
}

# Tray icon.
$script:showTray = "$env:CHIME_HELPER_TRAY" -eq '1'
$script:icon = $null
$script:iconImage = $null
$script:menu = $null
$script:state = @{ count = 0; paused = $false; resume_at = $null; queue = @(); playing = $null }

function New-BellIcon([int]$count, [bool]$paused) {
  $size = [System.Windows.Forms.SystemInformation]::SmallIconSize.Width
  $bitmap = New-Object System.Drawing.Bitmap($size, $size)
  $g = [System.Drawing.Graphics]::FromImage($bitmap)
  try {
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $g.Clear([System.Drawing.Color]::Transparent)
    $s = $size / 16.0
    $fill = if ($paused) { [System.Drawing.Color]::FromArgb(90, 120, 170) }
            elseif ($count -gt 0) { [System.Drawing.Color]::FromArgb(240, 160, 20) }
            else { [System.Drawing.Color]::FromArgb(150, 150, 150) }
    $brush = New-Object System.Drawing.SolidBrush($fill)
    $white = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
    $body = New-Object System.Drawing.Drawing2D.GraphicsPath
    $body.AddArc([float](4 * $s), [float](1.5 * $s), [float](8 * $s), [float](8 * $s), 180, 180)
    $body.AddLine([float](12 * $s), [float](5.5 * $s), [float](13.5 * $s), [float](12 * $s))
    $body.AddLine([float](2.5 * $s), [float](12 * $s), [float](4 * $s), [float](5.5 * $s))
    $body.CloseFigure()
    $g.FillPath($brush, $body)
    $g.FillRectangle($brush, [float](1.5 * $s), [float](11.5 * $s), [float](13 * $s), [float](1.8 * $s))
    $g.FillEllipse($brush, [float](6.5 * $s), [float](13 * $s), [float](3 * $s), [float](2.6 * $s))
    if ($paused) {
      $g.FillRectangle($white, [float](5.6 * $s), [float](5 * $s), [float](1.6 * $s), [float](5 * $s))
      $g.FillRectangle($white, [float](8.8 * $s), [float](5 * $s), [float](1.6 * $s), [float](5 * $s))
    } elseif ($count -gt 0) {
      $text = if ($count -gt 9) { '9+' } else { "$count" }
      $em = if ($count -gt 9) { 5.5 * $s } else { 7 * $s }
      $font = New-Object System.Drawing.Font('Segoe UI', [float]$em, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
      $format = New-Object System.Drawing.StringFormat
      $format.Alignment = [System.Drawing.StringAlignment]::Center
      $format.LineAlignment = [System.Drawing.StringAlignment]::Center
      $box = New-Object System.Drawing.RectangleF([float](2.5 * $s), [float](3.5 * $s), [float](11 * $s), [float](8.5 * $s))
      $g.DrawString($text, $font, $white, $box, $format)
      $font.Dispose()
      $format.Dispose()
    }
    $brush.Dispose()
    $white.Dispose()
    $body.Dispose()
  } finally {
    $g.Dispose()
  }
  $icon = [System.Drawing.Icon]::FromHandle($bitmap.GetHicon())
  $bitmap.Dispose()
  return $icon
}

function Add-MenuItem([string]$text, [hashtable]$event, [bool]$enabled = $true) {
  $item = New-Object System.Windows.Forms.ToolStripMenuItem($text)
  $item.Enabled = $enabled
  if ($null -ne $event) {
    $item.Tag = ($event | ConvertTo-Json -Compress)
    $item.Add_Click({ param($sender, $e) $script:writer.WriteLine([string]$sender.Tag) })
  }
  [void]$script:menu.Items.Add($item)
  return $item
}

function Update-Menu {
  $st = $script:state
  $script:menu.Items.Clear()
  $waiting = @($st.queue)
  $header = if ($st.paused) { if ($st.resume_at) { "Paused until $($st.resume_at)" } else { 'Paused' } } else { 'Notifications on' }
  [void](Add-MenuItem $header $null $false)
  if ($st.playing) { [void](Add-MenuItem "Playing: $($st.playing)" $null $false) }
  if ($waiting.Count -eq 0) {
    [void](Add-MenuItem 'No chats waiting' $null $false)
  } else {
    $list = Add-MenuItem "$($waiting.Count) waiting (click one to remove)" $null
    foreach ($title in $waiting) {
      $sub = New-Object System.Windows.Forms.ToolStripMenuItem([string]$title)
      $sub.Tag = (@{ ev = 'menu'; action = 'clear'; title = [string]$title } | ConvertTo-Json -Compress)
      $sub.Add_Click({ param($sender, $e) $script:writer.WriteLine([string]$sender.Tag) })
      [void]$list.DropDownItems.Add($sub)
    }
  }
  [void]$script:menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
  if ($st.paused) {
    [void](Add-MenuItem 'Resume (play the queue)' @{ ev = 'menu'; action = 'resume' })
  } else {
    [void](Add-MenuItem 'Pause' @{ ev = 'menu'; action = 'pause' })
    [void](Add-MenuItem 'Pause for 30 minutes' @{ ev = 'menu'; action = 'pause_for'; minutes = 30 })
    [void](Add-MenuItem 'Pause for 1 hour' @{ ev = 'menu'; action = 'pause_for'; minutes = 60 })
    [void](Add-MenuItem 'Pause for 2 hours' @{ ev = 'menu'; action = 'pause_for'; minutes = 120 })
  }
  [void](Add-MenuItem 'Clear the queue' @{ ev = 'menu'; action = 'clear_all' } ($waiting.Count -gt 0))
  [void](Add-MenuItem 'Test the chime' @{ ev = 'menu'; action = 'test' })
  $log = Add-MenuItem 'Open the log' $null
  $log.Add_Click({
    if ($env:CHIME_LOG_FILE -and (Test-Path -LiteralPath $env:CHIME_LOG_FILE)) {
      $info = New-Object System.Diagnostics.ProcessStartInfo($env:CHIME_LOG_FILE)
      $info.UseShellExecute = $true
      [void][System.Diagnostics.Process]::Start($info)
    }
  })
  [void]$script:menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
  [void](Add-MenuItem 'Exit chime' @{ ev = 'menu'; action = 'exit' })
}

function Update-Tray {
  if ($null -eq $script:icon) { return }
  $st = $script:state
  $waiting = @($st.queue)
  $tip = if ($st.paused) {
    "Claude chime: paused, $($waiting.Count) waiting" + $(if ($st.resume_at) { ", resumes $($st.resume_at)" } else { '' })
  } elseif ([int]$st.count -eq 0) { 'Claude chime: nothing waiting' } else { "Claude chime: $([int]$st.count) waiting" }
  if ($waiting.Count -gt 0) { $tip += "`n" + (($waiting | Select-Object -First 3) -join "`n") }
  # NotifyIcon.Text takes at most 63 characters on .NET Framework.
  if ($tip.Length -gt 63) { $tip = $tip.Substring(0, 60) + '...' }
  $script:icon.Text = $tip

  $old = $script:iconImage
  $script:iconImage = New-BellIcon ([int]$st.count) ([bool]$st.paused)
  $script:icon.Icon = $script:iconImage
  if ($null -ne $old) {
    [void][ChimeNative]::DestroyIcon($old.Handle)
    $old.Dispose()
  }
  if (-not $script:menu.Visible) { Update-Menu } else { $script:menuDirty = $true }
}

if ($script:showTray) {
  [System.Windows.Forms.Application]::EnableVisualStyles()
  $script:menuDirty = $false
  $script:menu = New-Object System.Windows.Forms.ContextMenuStrip
  $script:menu.Add_Closed({ if ($script:menuDirty) { $script:menuDirty = $false; Update-Menu } })
  $script:icon = New-Object System.Windows.Forms.NotifyIcon
  $script:icon.ContextMenuStrip = $script:menu
  $script:icon.Add_DoubleClick({
    $action = if ($script:state.paused) { 'resume' } else { 'pause' }
    Send-Event @{ ev = 'menu'; action = $action }
  })
  Update-Tray
  $script:icon.Visible = $true
}

function Invoke-Command-Line([string]$line) {
  $c = $line | ConvertFrom-Json
  switch ([string]$c.cmd) {
    'chime' { $script:work.Enqueue(@{ id = $c.id; kind = 'chime'; path = [string]$c.path }) }
    'speak' { $script:work.Enqueue(@{ id = $c.id; kind = 'speak'; text = [string]$c.text }) }
    'balloon' {
      if ($null -ne $script:icon -and $c.text) {
        $script:icon.ShowBalloonTip(6000, [string]$c.title, [string]$c.text, [System.Windows.Forms.ToolTipIcon]::Info)
      }
    }
    'state' {
      $script:state = @{
        count = [int]$c.count; paused = [bool]$c.paused; resume_at = $c.resume_at
        queue = @($c.queue | Where-Object { $null -ne $_ }); playing = $c.playing
      }
      Update-Tray
    }
    'exit' { Stop-Helper }
  }
}

function Stop-Helper {
  $script:timer.Stop()
  if ($null -ne $script:icon) {
    $script:icon.Visible = $false
    $script:icon.Dispose()
  }
  [System.Windows.Forms.Application]::Exit()
}

$script:pending = $script:reader.ReadLineAsync()
$script:ticks = 0
$script:timer = New-Object System.Windows.Forms.Timer
$script:timer.Interval = 100
$script:timer.Add_Tick({
  try {
    while ($script:pending.IsCompleted) {
      if ($script:pending.IsFaulted) { Stop-Helper; return }
      $line = $script:pending.Result
      if ($null -eq $line) { Stop-Helper; return } # The daemon closed stdin.
      $script:pending = $script:reader.ReadLineAsync()
      if ($line.Trim()) {
        try { Invoke-Command-Line $line } catch { Send-Event @{ ev = 'error'; message = "$_" } }
      }
    }
    Step-Work
    if (($script:ticks++ % 5) -eq 0) { Send-Event @{ ev = 'idle'; ms = [ChimeNative]::IdleMs() } }
  } catch {
    try { Send-Event @{ ev = 'error'; message = "$_" } } catch { Stop-Helper }
  }
})

Send-Event @{ ev = 'ready'; speech = ($null -ne $script:speech) }
$script:timer.Start()
[System.Windows.Forms.Application]::Run()
