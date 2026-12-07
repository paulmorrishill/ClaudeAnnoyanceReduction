# Starts the chime daemon on Windows outside the job object of the chat, so the daemon keeps running when the chat
# that started it closes. Node cannot set CREATE_BREAKAWAY_FROM_JOB, so this script calls CreateProcessW.
# The daemon inherits the environment of this script, so the CHIME_* values of the MCP entry reach the daemon.
#
# Environment: CHIME_LAUNCH_NODE (node.exe), CHIME_LAUNCH_SCRIPT (daemon.js), CHIME_LAUNCH_CWD (working folder).
# Exit code 0: started (with breakaway, or without when the job does not allow it). Exit code 1: not started.

$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class ChimeLaunch {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private struct StartupInfo {
    public int Cb; public string Reserved; public string Desktop; public string Title;
    public int X, Y, XSize, YSize, XCountChars, YCountChars, FillAttribute, Flags;
    public short ShowWindow, Reserved2; public IntPtr Reserved2Ptr, StdInput, StdOutput, StdError;
  }
  [StructLayout(LayoutKind.Sequential)]
  private struct ProcessInformation { public IntPtr Process, Thread; public int ProcessId, ThreadId; }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool CreateProcessW(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit,
    uint flags, IntPtr env, string cwd, ref StartupInfo si, out ProcessInformation pi);
  [DllImport("kernel32.dll")]
  private static extern bool CloseHandle(IntPtr h);
  private const uint Breakaway = 0x01000000, NoWindow = 0x08000000, NewGroup = 0x00000200, Unicode = 0x00000400;
  public static string Start(string node, string script, string cwd) {
    uint flags = NoWindow | NewGroup | Unicode;
    // The daemon reads CHIME_LAUNCHED and writes it to its log.
    Environment.SetEnvironmentVariable("CHIME_LAUNCHED", "breakaway");
    if (TryStart(node, script, cwd, flags | Breakaway)) return "breakaway";
    Environment.SetEnvironmentVariable("CHIME_LAUNCHED", "in-job");
    if (TryStart(node, script, cwd, flags)) return "in-job";
    return "failed: " + Marshal.GetLastWin32Error();
  }
  private static bool TryStart(string node, string script, string cwd, uint flags) {
    var si = new StartupInfo(); si.Cb = Marshal.SizeOf(si);
    ProcessInformation pi;
    var cmd = new StringBuilder("\"" + node + "\" \"" + script + "\"");
    if (!CreateProcessW(null, cmd, IntPtr.Zero, IntPtr.Zero, false, flags, IntPtr.Zero, cwd, ref si, out pi)) return false;
    CloseHandle(pi.Thread); CloseHandle(pi.Process);
    return true;
  }
}
'@
$result = [ChimeLaunch]::Start($env:CHIME_LAUNCH_NODE, $env:CHIME_LAUNCH_SCRIPT, $env:CHIME_LAUNCH_CWD)
[Console]::Out.WriteLine($result)
if ($result.StartsWith('failed')) { exit 1 }
exit 0
