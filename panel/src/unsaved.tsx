import { useEffect, useState } from "react";
import { Confirm } from "./components";

/** The forms on screen with changes nobody saved yet. */
const open = new Set<object>();
let ask: ((go: () => void) => void) | null = null;

/** A form with unsaved changes: closing the window, and leaving its screen inside the panel, ask first. */
export function useUnsaved(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    const form = {};
    open.add(form);
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => {
      open.delete(form);
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty]);
}

export const hasUnsaved = (): boolean => open.size > 0;

/** Goes on (another screen or tab) at once, or after the streamer says the unsaved changes may go. */
export function leave(go: () => void): void {
  if (!open.size || !ask) go();
  else ask(go);
}

/** The question itself; App shows it once. */
export function LeaveGuard() {
  const [go, setGo] = useState<(() => void) | null>(null);
  useEffect(() => {
    ask = (next) => setGo(() => next);
    return () => {
      ask = null;
    };
  }, []);
  if (!go) return null;
  return (
    <Confirm
      title="Leave without saving?"
      text="You changed something here that is not saved yet. Leaving drops it."
      action="Leave without saving"
      onCancel={() => setGo(null)}
      onConfirm={() => {
        setGo(null);
        open.clear();
        go();
      }}
    />
  );
}
