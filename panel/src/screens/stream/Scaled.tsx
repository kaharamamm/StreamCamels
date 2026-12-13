import { useEffect, useRef, useState } from "react";

/**
 * The design being edited on the Overlays tab, shown in every preview before it is saved (the overlay pages take it
 * by postMessage, src/overlay/common.ts); null shows the saved design again.
 */
let draft: unknown = null;
export function showDraft(design: unknown): void {
  draft = design;
  for (const f of document.querySelectorAll<HTMLIFrameElement>("iframe[data-overlay]")) f.contentWindow?.postMessage({ scDesign: draft }, location.origin);
}

/**
 * An overlay page scaled down to fit its box, like OBS shows it (transparent over a dark stage). It loads only while
 * on screen: each live page holds a connection to StreamCamels, and the browser allows six per site, so the Overlays
 * tab never holds more than the few previews in view.
 */
export function Scaled({ src, width, height, title }: { src: string; width: number; height: number; title: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.3);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / width));
    ro.observe(el);
    const io = new IntersectionObserver(([e]) => setSeen(Boolean(e?.isIntersecting)));
    io.observe(el);
    return () => {
      ro.disconnect();
      io.disconnect();
    };
  }, [width]);
  return (
    <div ref={box} className="overlay-preview" style={{ aspectRatio: `${width} / ${height}` }}>
      {seen ? (
        <iframe
          data-overlay=""
          title={title}
          src={src}
          width={width}
          height={height}
          style={{ transform: `scale(${scale})` }}
          onLoad={(e) => {
            if (draft) e.currentTarget.contentWindow?.postMessage({ scDesign: draft }, location.origin);
          }}
        />
      ) : null}
    </div>
  );
}
