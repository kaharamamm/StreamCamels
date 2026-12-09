/** What the app's own pages (the starting and "could not start" screen) may ask of the app. */
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("camelbotApp", {
  retry: () => ipcRenderer.invoke("app:retry"),
  openLog: () => ipcRenderer.invoke("app:open-log"),
  /** What StreamCamels is doing now and how far along it is (desktop/loadProgress.ts LoadState), and each change after. */
  step: () => ipcRenderer.invoke("app:step"),
  onStep: (fn: (state: unknown) => void) => ipcRenderer.on("app:step", (_e, state: unknown) => fn(state)),
});
