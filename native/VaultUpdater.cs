// VaultUpdater: replaces the app files from a zip after the app closes.
// No console window and no installer window: it runs hidden.
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Threading;

static class Program
{
    static string logPath = "";

    static void Note(string text)
    {
        try
        {
            if (logPath.Length == 0) return;
            string folder = Path.GetDirectoryName(logPath);
            if (!string.IsNullOrEmpty(folder)) Directory.CreateDirectory(folder);
            File.AppendAllText(logPath, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + text + Environment.NewLine);
        }
        catch
        {
            // A log is not important enough to stop the update.
        }
    }

    /** Write one file. A short lock, for example from a virus scanner, is fine: try again. */
    static void WriteEntry(ZipArchiveEntry entry, string target)
    {
        for (int attempt = 0; attempt < 25; attempt++)
        {
            try
            {
                entry.ExtractToFile(target, true);
                return;
            }
            catch (IOException)
            {
                Thread.Sleep(700);
            }
        }

        throw new IOException("Locked file: " + target);
    }

    static void Extract(string zip, string dir)
    {
        string root = Path.GetFullPath(dir);
        using (ZipArchive archive = ZipFile.OpenRead(zip))
        {
            foreach (ZipArchiveEntry entry in archive.Entries)
            {
                string target = Path.GetFullPath(Path.Combine(root, entry.FullName));
                if (!target.StartsWith(root, StringComparison.OrdinalIgnoreCase))
                {
                    throw new IOException("Bad path in the update: " + entry.FullName);
                }

                if (entry.Name.Length == 0)
                {
                    Directory.CreateDirectory(target);
                    continue;
                }

                string folder = Path.GetDirectoryName(target);
                if (!string.IsNullOrEmpty(folder)) Directory.CreateDirectory(folder);
                WriteEntry(entry, target);
            }
        }
    }

    static int Main(string[] args)
    {
        string pid = "";
        string zip = "";
        string dir = "";
        string exe = "";

        for (int index = 0; index + 1 < args.Length; index += 2)
        {
            switch (args[index])
            {
                case "--pid": pid = args[index + 1]; break;
                case "--zip": zip = args[index + 1]; break;
                case "--dir": dir = args[index + 1]; break;
                case "--exe": exe = args[index + 1]; break;
                case "--log": logPath = args[index + 1]; break;
            }
        }

        if (zip.Length == 0 || dir.Length == 0 || exe.Length == 0)
        {
            Note("Missing arguments.");
            return 2;
        }

        try
        {
            if (!File.Exists(zip))
            {
                Note("The update file is not there: " + zip);
                return 3;
            }

            if (pid.Length > 0)
            {
                try
                {
                    Process running = Process.GetProcessById(int.Parse(pid));
                    if (!running.WaitForExit(90000))
                    {
                        Note("The app did not close. The update stops.");
                        return 4;
                    }
                }
                catch
                {
                    // The app has already closed.
                }
            }

            Note("Update starts: " + zip);

            try
            {
                Extract(zip, dir);
            }
            catch (Exception error)
            {
                Note("The update failed: " + error.Message);
                return 5;
            }

            try
            {
                File.Delete(zip);
            }
            catch
            {
                // The app can remove the old update file later.
            }

            // Leave no empty updates folder behind.
            try
            {
                string zipFolder = Path.GetDirectoryName(zip);
                if (!string.IsNullOrEmpty(zipFolder) && Directory.Exists(zipFolder) && Directory.GetFileSystemEntries(zipFolder).Length == 0)
                {
                    Directory.Delete(zipFolder);
                }
            }
            catch
            {
                // A folder in use goes on the next start.
            }

            Note("Update done. Start the app again.");
            Thread.Sleep(1200);

            // The app changed its name. Start the new file and remove the old ones.
            string renamed = Path.Combine(dir, "Overseer.exe");
            if (File.Exists(renamed))
            {
                foreach (string oldFile in new[] { "Vault Manager.exe", "Vault-Tec Manager.exe" })
                {
                    try
                    {
                        string oldPath = Path.Combine(dir, oldFile);
                        if (File.Exists(oldPath)) File.Delete(oldPath);
                    }
                    catch { }
                }
                exe = renamed;
            }

            string startExe = Path.Combine(dir, exe);
            for (int attempt = 0; attempt < 5; attempt++)
            {
                try
                {
                    ProcessStartInfo start = new ProcessStartInfo(startExe);
                    start.WorkingDirectory = dir;
                    start.UseShellExecute = true;
                    Process.Start(start);
                    Note("App started.");
                    return 0;
                }
                catch (Exception error)
                {
                    Note("Start try " + attempt + ": " + error.Message);
                    Thread.Sleep(2000);
                }
            }

            Note("The app did not start. Open it by hand.");
            return 6;
        }
        catch (Exception error)
        {
            Note("Update error: " + error);
            return 1;
        }
    }
}
