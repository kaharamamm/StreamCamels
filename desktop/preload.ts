/** What the app's own pages (the starting and "could not start" screen) may ask of the app. */
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("camelbotApp", {
  /** The window has no system title bar; the page draws its own, this high (34 px plus the 2 px red line). */
  titleBar: 36,
  retry: () => ipcRenderer.invoke("app:retry"),
  /** The key that encrypts the sign-ins cannot be read: start with a new one (the app explains and asks first). */
  newKey: () => ipcRenderer.invoke("app:new-key"),
  openLog: () => ipcRenderer.invoke("app:open-log"),
  /** What StreamCamels is doing now and how far along it is (desktop/loadProgress.ts LoadState), and each change after. */
  step: () => ipcRenderer.invoke("app:step"),
  onStep: (fn: (state: unknown) => void) => ipcRenderer.on("app:step", (_e, state: unknown) => fn(state)),
});
