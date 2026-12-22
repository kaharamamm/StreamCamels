import { useEffect, useRef, useState } from "react";
import { findZones, pcZone, zoneNote } from "../../zones";

/** Rows drawn at once: typing narrows the rest down. */
const SHOWN = 60;

/** The time zone: press it, type a city ("istanbul", "new york") and pick. Only a real one can be picked. */
export function ZonePicker({ value, onChange }: { value: string; onChange: (zone: string) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const pc = pcZone();
  const found = open ? findZones(text) : [];
  // Before anything is typed, the zone in use and the PC's own come first.
  const first = [...new Set([value, pc])];
  const zones = (text.trim() ? found : [...first, ...found.filter((z) => !first.includes(z))]).slice(0, SHOWN);
  useEffect(() => {
    list.current?.querySelector('[data-at="true"]')?.scrollIntoView({ block: "nearest" });
  }, [at]);
  const close = () => {
    setOpen(false);
    setText("");
    setAt(0);
  };
  const pick = (zone: string | undefined) => {
    if (!zone) return;
    onChange(zone);
    close();
  };
  const now = Date.now();
  return (
    <div className="zone-pick">
      <input
        className="field mono"
        role="combobox"
        aria-label="Time zone"
        aria-expanded={open}
        aria-controls="zone-list"
        spellCheck={false}
        autoComplete="off"
        placeholder={open ? "Type a city" : ""}
        value={open ? text : value}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={close}
        onChange={(e) => {
          setOpen(true);
          setText(e.target.value);
          setAt(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") close();
          else if (e.key === "Enter") {
            e.preventDefault();
            if (open) pick(zones[at]);
          } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
            setAt((i) => Math.max(0, Math.min(zones.length - 1, i + (e.key === "ArrowDown" ? 1 : -1))));
          }
        }}
      />
      {open ? (
        <div className="options" id="zone-list" role="listbox" aria-label="Time zones" ref={list} onMouseDown={(e) => e.preventDefault()}>
          {zones.map((z, i) => (
            <button key={z} type="button" role="option" tabIndex={-1} aria-selected={z === value} data-at={i === at} onClick={() => pick(z)}>
              <span>{z.replace(/_/g, " ")}</span>
              <span className="faint mono">
                {z === pc ? "this PC · " : ""}
                {zoneNote(z, now)}
              </span>
            </button>
          ))}
          {zones.length ? null : <span className="zone-none faint">No time zone like that. Try the biggest city near you.</span>}
        </div>
      ) : null}
    </div>
  );
}
