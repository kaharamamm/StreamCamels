/** What the app's own pages (the starting and "could not start" screen) may ask of the app. */
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("camelbotApp", {
  retry: () => ipcRenderer.invoke("app:retry"),
  openLog: () => ipcRenderer.invoke("app:open-log"),
  /** What StreamCamels is doing now, and each change after. */
  step: () => ipcRenderer.invoke("app:step"),
  onStep: (fn: (text: string) => void) => ipcRenderer.on("app:step", (_e, text: unknown) => fn(String(text))),
});
