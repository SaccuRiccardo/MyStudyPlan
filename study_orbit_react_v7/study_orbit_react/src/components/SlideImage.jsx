import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Download, PictureInPicture2 } from "lucide-react";

// Render independently of the reader zoom and PDF.js's recycled page canvases.
export function SlideImage({ pdf, page, download = false }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let alive = true, task, objectUrl;
    async function render() {
      const slide = await pdf.getPage(page);
      if (!alive) return;
      const { width, height } = slide.getViewport({ scale: 1 });
      const viewport = slide.getViewport({ scale: 1920 / Math.max(width, height) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      task = slide.render({ canvas, viewport });
      await task.promise;
      canvas.toBlob(blob => {
        if (!alive) return;
        if (blob) objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl || "");
      });
    }
    render().catch(() => { if (alive) setUrl(""); });
    return () => {
      alive = false;
      task?.cancel();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [pdf, page]);

  if (!url) return <p role="status">{url === null ? "Preparing slide…" : "Could not render this slide."}</p>;
  if (download) return <a href={url} download={`slide-${page}.png`}><Download size={15} /> Download slide image</a>;
  return <img style={{ width: "100%", height: "100%", objectFit: "contain" }} src={url} alt={`Page ${page}`} />;
}

export function FloatSlide({ pdf, page }) {
  const [pip, setPip] = useState(null);
  const [failed, setFailed] = useState(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => () => pip?.close(), [pip]);

  if (!window.documentPictureInPicture) return null;
  async function toggle() {
    if (pip) { pip.close(); return; }
    setFailed(false);
    try {
      const win = await window.documentPictureInPicture.requestWindow({ width: 520, height: 330 });
      if (!mounted.current) { win.close(); return; }
      win.document.title = "Study Orbit";
      win.document.body.style.cssText = "margin:0;background:#172939;color:white;height:100dvh;display:flex;align-items:center;justify-content:center";
      win.addEventListener("pagehide", () => setPip(null), { once: true });
      setPip(win);
    } catch { setFailed(true); }
  }
  const label = pip ? "Close floating slide" : "Float current slide above other windows";
  return <>
    <button className="secondary-button pdf-float" type="button" onClick={toggle} aria-pressed={!!pip} aria-label={label} title={label}>
      <PictureInPicture2 size={16} /> {pip ? "Stop floating" : "Float slide"}
    </button>
    {failed && <span role="alert">Floating slide unavailable.</span>}
    {pip && createPortal(<SlideImage key={page} pdf={pdf} page={page} />, pip.document.body)}
  </>;
}
