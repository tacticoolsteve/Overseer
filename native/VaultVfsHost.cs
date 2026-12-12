// Vault Manager VFS host.
// Loads usvfs_x64.dll, builds the virtual Data folder for one profile and starts
// a program inside it. The host stays alive while the program runs.
//
// Config file (one setting per line):
//   instance=VaultManager
//   dll=C:\path\usvfs_x64.dll
//   executable=C:\path\game.exe
//   arguments=-something
//   cwd=C:\path
//   log=C:\path\host.log
//   map=<source folder>|<Data folder>|1     (1 = writes go to the source folder)
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

internal static class VaultVfsHost
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct STARTUPINFO
    {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX;
        public int dwY;
        public int dwXSize;
        public int dwYSize;
        public int dwXCountChars;
        public int dwYCountChars;
        public int dwFillAttribute;
        public int dwFlags;
        public short wShowWindow;
        public short cbReserved2;
        public IntPtr lpReserved2;
        public IntPtr hStdInput;
        public IntPtr hStdOutput;
        public IntPtr hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PROCESS_INFORMATION
    {
        public IntPtr hProcess;
        public IntPtr hThread;
        public int dwProcessId;
        public int dwThreadId;
    }

    private const uint LINKFLAG_CREATETARGET = 0x00000004;
    private const uint LINKFLAG_RECURSIVE = 0x00000008;
    private const uint CREATE_UNICODE_ENVIRONMENT = 0x00000400;

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool SetDllDirectory(string path);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GetModuleHandle(string name);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr LoadLibrary(string path);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool WaitForSingleObject(IntPtr handle, uint milliseconds);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(IntPtr process, out uint exitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr handle);

    [DllImport("usvfs_x64.dll", CharSet = CharSet.Ansi, CallingConvention = CallingConvention.Winapi)]
    private static extern IntPtr usvfsCreateParameters();

    [DllImport("usvfs_x64.dll", CharSet = CharSet.Ansi, CallingConvention = CallingConvention.Winapi)]
    private static extern void usvfsSetInstanceName(IntPtr parameters, string name);

    [DllImport("usvfs_x64.dll", CallingConvention = CallingConvention.Winapi)]
    private static extern bool usvfsCreateVFS(IntPtr parameters);

    [DllImport("usvfs_x64.dll", CallingConvention = CallingConvention.Winapi)]
    private static extern void usvfsFreeParameters(IntPtr parameters);

    [DllImport("usvfs_x64.dll", CallingConvention = CallingConvention.Winapi)]
    private static extern void usvfsClearVirtualMappings();

    [DllImport("usvfs_x64.dll", CallingConvention = CallingConvention.Winapi)]
    private static extern void usvfsDisconnectVFS();

    [DllImport("usvfs_x64.dll", CharSet = CharSet.Unicode, CallingConvention = CallingConvention.Winapi)]
    private static extern bool usvfsVirtualLinkDirectoryStatic(string source, string destination, uint flags);

    [DllImport("usvfs_x64.dll", CharSet = CharSet.Unicode, CallingConvention = CallingConvention.Winapi)]
    private static extern bool usvfsVirtualLinkFile(string source, string destination, uint flags);

    [DllImport("usvfs_x64.dll", CharSet = CharSet.Unicode, CallingConvention = CallingConvention.Winapi, SetLastError = true)]
    private static extern bool usvfsCreateProcessHooked(
        string applicationName,
        StringBuilder commandLine,
        IntPtr processAttributes,
        IntPtr threadAttributes,
        bool inheritHandles,
        uint creationFlags,
        IntPtr environment,
        string currentDirectory,
        ref STARTUPINFO startupInfo,
        out PROCESS_INFORMATION processInformation);

    private static string configPath;
    private static string logPath;

    private static void Log(string message)
    {
        try
        {
            if (string.IsNullOrEmpty(logPath)) return;
            File.AppendAllText(logPath, DateTime.Now.ToString("HH:mm:ss", CultureInfo.InvariantCulture) + " " + message + Environment.NewLine);
        }
        catch
        {
            // logging must never stop the launch
        }
    }

    private static Dictionary<string, string> ReadConfig(string path)
    {
        var values = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var raw in File.ReadAllLines(path, Encoding.UTF8))
        {
            var line = raw.Trim();
            if (line.Length == 0 || line.StartsWith("#", StringComparison.Ordinal)) continue;
            var split = line.IndexOf('=');
            if (split <= 0) continue;
            values[line.Substring(0, split).Trim()] = line.Substring(split + 1);
        }
        return values;
    }

    public static int Main(string[] args)
    {
        configPath = args.Length > 0 ? args[0] : "";
        if (configPath.Length == 0 || !File.Exists(configPath))
        {
            Console.Error.WriteLine("VaultVfsHost: no config file");
            return 2;
        }

        Dictionary<string, string> config;
        try
        {
            config = ReadConfig(configPath);
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("VaultVfsHost: bad config: " + error.Message);
            return 2;
        }

        logPath = config.ContainsKey("log") ? config["log"] : "";
        Log("host start, config " + configPath);

        string dllPath = config.ContainsKey("dll") ? config["dll"] : "";
        string executable = config.ContainsKey("executable") ? config["executable"] : "";
        if (dllPath.Length == 0 || !File.Exists(dllPath))
        {
            Log("usvfs dll not found: " + dllPath);
            return 3;
        }
        if (executable.Length == 0 || !File.Exists(executable))
        {
            Log("program not found: " + executable);
            return 4;
        }

        SetDllDirectory(Path.GetDirectoryName(dllPath));
        if (LoadLibrary(dllPath) == IntPtr.Zero)
        {
            Log("LoadLibrary failed for " + dllPath);
            return 5;
        }

        var instance = config.ContainsKey("instance") ? config["instance"] : "VaultManager";
        var arguments = config.ContainsKey("arguments") ? config["arguments"] : "";
        var workingDirectory = config.ContainsKey("cwd") && Directory.Exists(config["cwd"])
            ? config["cwd"]
            : Path.GetDirectoryName(executable);

        try
        {
            IntPtr parameters = usvfsCreateParameters();
            usvfsSetInstanceName(parameters, instance);
            bool created = usvfsCreateVFS(parameters);
            usvfsFreeParameters(parameters);
            if (!created)
            {
                Log("usvfsCreateVFS failed");
                return 6;
            }
            Log("vfs created: " + instance);

            usvfsClearVirtualMappings();

            int mapped = 0;
            int failed = 0;
            foreach (var raw in File.ReadAllLines(configPath, Encoding.UTF8))
            {
                var line = raw.Trim();
                if (!line.StartsWith("map=", StringComparison.OrdinalIgnoreCase)) continue;
                var parts = line.Substring(4).Split('|');
                if (parts.Length < 2) continue;
                var source = parts[0];
                var destination = parts[1];
                var createTarget = parts.Length > 2 && parts[2].Trim() == "1";
                var flags = LINKFLAG_RECURSIVE | (createTarget ? LINKFLAG_CREATETARGET : 0);

                bool ok;
                if (Directory.Exists(source))
                {
                    ok = usvfsVirtualLinkDirectoryStatic(source, destination, flags);
                }
                else if (File.Exists(source))
                {
                    ok = usvfsVirtualLinkFile(source, destination, 0);
                }
                else
                {
                    Log("mapping source missing: " + source);
                    failed++;
                    continue;
                }

                if (ok) mapped++;
                else
                {
                    failed++;
                    Log("mapping failed: " + source + " -> " + destination);
                }
            }
            Log("mappings: " + mapped + " ok, " + failed + " failed");

            var startup = new STARTUPINFO();
            startup.cb = Marshal.SizeOf(typeof(STARTUPINFO));
            var commandLine = new StringBuilder("\"" + executable + "\"");
            if (arguments.Trim().Length > 0) commandLine.Append(' ').Append(arguments);

            PROCESS_INFORMATION process;
            bool started = usvfsCreateProcessHooked(
                executable,
                commandLine,
                IntPtr.Zero,
                IntPtr.Zero,
                false,
                CREATE_UNICODE_ENVIRONMENT,
                IntPtr.Zero,
                workingDirectory,
                ref startup,
                out process);

            if (!started)
            {
                int error = Marshal.GetLastWin32Error();
                Log("usvfsCreateProcessHooked failed, win32 error " + error);
                return 7;
            }

            Log("started pid " + process.dwProcessId);
            WaitForSingleObject(process.hProcess, 0xFFFFFFFF);
            uint exitCode;
            GetExitCodeProcess(process.hProcess, out exitCode);
            CloseHandle(process.hThread);
            CloseHandle(process.hProcess);
            Log("program ended with code " + exitCode);

            usvfsDisconnectVFS();
            Log("host done");
            return 0;
        }
        catch (Exception error)
        {
            Log("host error: " + error.Message);
            return 8;
        }
    }
}
