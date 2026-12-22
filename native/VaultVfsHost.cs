// Overseer VFS host.
// Loads usvfs_x64.dll or usvfs_x86.dll, builds the virtual Data folder for one
// profile and starts a program inside it. The host stays alive while the
// program runs.
//
// Config file (one setting per line):
//   instance=Overseer
//   dll=C:\path\usvfs_x64.dll
//   executable=C:\path\game.exe
//   arguments=-something
//   cwd=C:\path
//   process=Fallout4
//   log=C:\path\host.log
//   map=<source folder>|<Data folder>|1     (1 = writes go to the source folder)
using System;
using System.Collections.Generic;
using System.Diagnostics;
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
    private const uint CREATE_SUSPENDED = 0x00000004;
    private const uint CREATE_UNICODE_ENVIRONMENT = 0x00000400;
    private const int JOB_BASIC_ACCOUNTING_INFORMATION = 1;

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

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr attributes, string name);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool QueryInformationJobObject(IntPtr job, int infoClass, IntPtr info, int length, out int returned);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint ResumeThread(IntPtr thread);

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_BASIC_ACCOUNTING_INFORMATION
    {
        public long TotalUserTime;
        public long TotalKernelTime;
        public long ThisPeriodTotalUserTime;
        public long ThisPeriodTotalKernelTime;
        public uint TotalPageFaultCount;
        public uint TotalProcesses;
        public uint ActiveProcesses;
        public uint TotalTerminatedProcesses;
    }

    /** How many processes are alive in the job. 0 when the query fails. */
    private static uint JobActiveProcesses(IntPtr job)
    {
        int size = Marshal.SizeOf(typeof(JOBOBJECT_BASIC_ACCOUNTING_INFORMATION));
        IntPtr buffer = Marshal.AllocHGlobal(size);
        try
        {
            int returned;
            if (!QueryInformationJobObject(job, JOB_BASIC_ACCOUNTING_INFORMATION, buffer, size, out returned)) return 0;
            var info = (JOBOBJECT_BASIC_ACCOUNTING_INFORMATION)Marshal.PtrToStructure(buffer, typeof(JOBOBJECT_BASIC_ACCOUNTING_INFORMATION));
            return info.ActiveProcesses;
        }
        finally
        {
            Marshal.FreeHGlobal(buffer);
        }
    }

    /** Fallback: wait for a game process that started with this launch. */
    private static void WaitForGameByName(string name, DateTime startedAt)
    {
        if (string.IsNullOrEmpty(name)) return;
        while (true)
        {
            bool alive = false;
            foreach (Process game in Process.GetProcessesByName(name))
            {
                try
                {
                    if (game.StartTime >= startedAt) alive = true;
                }
                catch
                {
                    // The process ended while it was read.
                }
                finally
                {
                    game.Dispose();
                }
            }
            if (!alive) return;
            Thread.Sleep(500);
        }
    }

#if X86
    private const string Usvfs = "usvfs_x86.dll";
#else
    private const string Usvfs = "usvfs_x64.dll";
#endif

    [DllImport(Usvfs, CharSet = CharSet.Ansi, CallingConvention = CallingConvention.Winapi)]
    private static extern IntPtr usvfsCreateParameters();

    [DllImport(Usvfs, CharSet = CharSet.Ansi, CallingConvention = CallingConvention.Winapi)]
    private static extern void usvfsSetInstanceName(IntPtr parameters, string name);

    [DllImport(Usvfs, CallingConvention = CallingConvention.Winapi)]
    private static extern bool usvfsCreateVFS(IntPtr parameters);

    [DllImport(Usvfs, CallingConvention = CallingConvention.Winapi)]
    private static extern void usvfsFreeParameters(IntPtr parameters);

    [DllImport(Usvfs, CallingConvention = CallingConvention.Winapi)]
    private static extern void usvfsClearVirtualMappings();

    [DllImport(Usvfs, CharSet = CharSet.Unicode, CallingConvention = CallingConvention.Winapi)]
    private static extern void usvfsAddSkipDirectory(string directory);

    [DllImport(Usvfs, CallingConvention = CallingConvention.Winapi)]
    private static extern void usvfsDisconnectVFS();

    [DllImport(Usvfs, CharSet = CharSet.Unicode, CallingConvention = CallingConvention.Winapi)]
    private static extern bool usvfsVirtualLinkDirectoryStatic(string source, string destination, uint flags);

    [DllImport(Usvfs, CharSet = CharSet.Unicode, CallingConvention = CallingConvention.Winapi)]
    private static extern bool usvfsVirtualLinkFile(string source, string destination, uint flags);

    [DllImport(Usvfs, CharSet = CharSet.Unicode, CallingConvention = CallingConvention.Winapi, SetLastError = true)]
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

    private static Dictionary<string, string> ReadConfig(string[] lines)
    {
        var values = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var raw in lines)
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

        string[] lines;
        Dictionary<string, string> config;
        try
        {
            lines = File.ReadAllLines(configPath, Encoding.UTF8);
            config = ReadConfig(lines);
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

        var instance = config.ContainsKey("instance") ? config["instance"] : "Overseer";
        var processName = config.ContainsKey("process") ? config["process"] : "";
        var arguments = config.ContainsKey("arguments") ? config["arguments"] : "";
        var workingDirectory = config.ContainsKey("cwd") && Directory.Exists(config["cwd"])
            ? config["cwd"]
            : Path.GetDirectoryName(executable);

        DateTime launchedAt = DateTime.Now;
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
            usvfsAddSkipDirectory(".root");

            int mapped = 0;
            int failed = 0;
            foreach (var raw in lines)
            {
                var line = raw.Trim();
                if (!line.StartsWith("map=", StringComparison.OrdinalIgnoreCase)) continue;
                var parts = line.Substring(4).Split('|');
                if (parts.Length < 2) { failed++; continue; }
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

            if (failed != 0 || mapped == 0)
            {
                Log("Launch cancelled because the virtual file system is incomplete.");
                usvfsDisconnectVFS();
                return 9;
            }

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
                CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED,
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

            // A loader such as f4se_loader.exe starts the game and then exits.
            // The job keeps the whole process tree, so the host stays alive until
            // the game itself ends and the VFS stays up for the whole session.
            IntPtr job = CreateJobObject(IntPtr.Zero, null);
            bool inJob = false;
            if (job != IntPtr.Zero)
            {
                inJob = AssignProcessToJobObject(job, process.hProcess);
                if (!inJob)
                {
                    Log("job assign failed, win32 error " + Marshal.GetLastWin32Error());
                    CloseHandle(job);
                    job = IntPtr.Zero;
                }
            }
            ResumeThread(process.hThread);

            Log("started pid " + process.dwProcessId + (inJob ? " in job" : " without job"));
            WaitForSingleObject(process.hProcess, 0xFFFFFFFF);
            uint exitCode;
            GetExitCodeProcess(process.hProcess, out exitCode);
            CloseHandle(process.hThread);
            CloseHandle(process.hProcess);
            Log("program ended with code " + exitCode);

            if (job != IntPtr.Zero)
            {
                while (JobActiveProcesses(job) > 0) Thread.Sleep(300);
                CloseHandle(job);
                Log("all child processes ended");
            }
            else
            {
                WaitForGameByName(processName, launchedAt);
                Log("fallback game wait done");
            }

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
