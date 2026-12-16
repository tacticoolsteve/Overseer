import { contextBridge, ipcRenderer, webUtils } from "electron";

type Reply = { ok: boolean; data?: unknown; error?: string };

contextBridge.exposeInMainWorld("vault", {
  invoke: async (channel: string, payload?: Record<string, unknown>) => {
    const reply = (await ipcRenderer.invoke(channel, payload ?? {})) as Reply;
    if (!reply || reply.ok !== true) {
      throw new Error(reply?.error ?? "The app could not do that.");
    }
    return reply.data;
  },
  /** The real path of a file the user drops on the window. */
  pathForFile: (file: File): string => webUtils.getPathForFile(file),
  pickFolder: async (current: string, title?: string): Promise<string> => {
    const reply = (await ipcRenderer.invoke("dialog:pickFolder", { current, title })) as Reply;
    if (!reply?.ok) return "";
    return String(reply.data ?? "");
  },
  /** A right click on the title bar. Main sends the pointer place in the page. */
  onTitlebarMenu: (handler: (place: { x: number; y: number }) => void) => {
    ipcRenderer.on("titlebar:menu", (_event, place: { x: number; y: number }) => handler(place));
  },
  onStateChanged: (handler: () => void) => {
    ipcRenderer.on("state:changed", () => handler());
  },
  onLaunchEnded: (handler: (info: { code: number }) => void) => {
    ipcRenderer.on("launch:ended", (_event, info: { code: number }) => handler(info));
  },
  onLaunchStatus: (handler: (info: { text: string }) => void) => {
    ipcRenderer.on("launch:status", (_event, info: { text: string }) => handler(info));
  },
  onNxmStart: (handler: () => void) => {
    ipcRenderer.on("nxm:start", () => handler());
  },
  onDownloadJobs: (handler: (jobs: unknown) => void) => {
    ipcRenderer.on("downloads:jobs", (_event, jobs: unknown) => handler(jobs));
  },
  onNxmDone: (handler: (info: { name: string; failed?: boolean; error?: string }) => void) => {
    ipcRenderer.on("nxm:done", (_event, info: { name: string; failed?: boolean; error?: string }) => handler(info));
  },
  onUpdateProgress: (handler: (info: { received: number; total: number; percent: number }) => void) => {
    ipcRenderer.on("update:progress", (_event, info: { received: number; total: number; percent: number }) =>
      handler(info),
    );
  },
});
