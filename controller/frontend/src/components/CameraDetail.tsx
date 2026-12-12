// camera, in the bottom corner of the sheet under the drawing.
// the backend does the capturing; we fetch one jpeg at a time (see useFrameLoop)

import { useEffect, useRef, useState } from "react";
import { Camera, CameraOff, Expand, ImageDown, RefreshCw } from "lucide-react";
import { useStation } from "../hooks/useStation";
import { api } from "../services/api";

// one jpeg at a time instead of an mjpeg stream. chrome doesn't always close an
// mjpeg <img> when it gets swapped out, after ~6 of those every other request
// queues up and the page thinks the server is down
function useFrameLoop(active: boolean, fps = 12) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!active) {
      setSrc(null);
      return;
    }
    let alive = true;
    let current: string | null = null;
    const ctrl = new AbortController();
    (async () => {
      while (alive) {
        const t0 = performance.now();
        if (document.visibilityState === "visible") {
          try {
            const r = await fetch(`/api/camera/frame.jpg?t=${Date.now()}`, { signal: ctrl.signal, cache: "no-store" });
            if (r.ok) {
              const next = URL.createObjectURL(await r.blob());
              if (!alive) {
                URL.revokeObjectURL(next);
                return;
              }
              setSrc(next);
              if (current) URL.revokeObjectURL(current);
              current = next;
            }
          } catch {
            if (!alive) return;
          }
        }
        await new Promise((res) => setTimeout(res, Math.max(15, 1000 / fps - (performance.now() - t0))));
      }
    })();
    return () => {
      alive = false;
      ctrl.abort();
      if (current) URL.revokeObjectURL(current);
    };
  }, [active, fps]);
  return src;
}

export function CameraDetail() {
  const { state, config, run, setNotice } = useStation();
  const cam = state?.camera;
  const [cameras, setCameras] = useState<{ index: number; label: string }[] | null>(null);
  const [index, setIndex] = useState<number>(config?.camera.index ?? 0);
  const frameRef = useRef<HTMLDivElement>(null);
  const running = !!cam && ["starting", "warming_up", "live"].includes(cam.status);
  const src = useFrameLoop(running && (cam?.status === "live" || cam?.status === "warming_up"));
  const detecting = !!cam?.overlay.detections;

  useEffect(() => {
    if (config) setIndex(config.camera.index);
  }, [config]);

  const status =
    !cam ? "" :
    cam.status === "live" ? `${cam.fps} fps` :
    cam.status === "warming_up" ? `warming up ${cam.warmup_left_s}s` :
    cam.status === "starting" ? "opening" :
    cam.status === "error" ? "error" : "off";

  const detStatus = !detecting ? null
    : cam!.detector.status === "loading" ? "loading model"
    : cam!.detector.status === "error" ? (cam!.detector.error ?? "detector error")
    : `${cam!.detector.count} found`;

  const start = () => run("Camera starting", () => api.post("/api/camera/start", { index }));

  const probe = async () => {
    try {
      const r = await api.get<{ cameras: { index: number; label: string }[] }>("/api/camera/probe");
      setCameras(r.cameras);
      setNotice(r.cameras.length ? `Found ${r.cameras.length} camera${r.cameras.length === 1 ? "" : "s"}` : "No cameras found", r.cameras.length ? "success" : "warn");
    } catch (e) {
      setNotice((e as Error).message, "error");
    }
  };

  return (
    <section className={`detail ${running ? "" : "is-off"}`} aria-label="Camera">
      <header className="detail-head" data-shortcuts="off">
        <span className="detail-title">CAMERA</span>
        <span className={`detail-status cam-${cam?.status ?? "off"}`} role="status">{status}</span>
        <span className="spacer" />
        {!running && (
          <>
            <label className="sr-only" htmlFor="cam-select">Camera device</label>
            <select id="cam-select" className="select-sm" value={index} onChange={(e) => setIndex(Number(e.target.value))}>
              {(cameras ?? [0, 1, 2, 3].map((i) => ({ index: i, label: `Camera ${i}` }))).map((c) => (
                <option key={c.index} value={c.index}>{c.label}</option>
              ))}
            </select>
            <button type="button" className="icon-btn sm" onClick={probe} aria-label="Find cameras" title="Find cameras">
              <RefreshCw size={14} aria-hidden />
            </button>
          </>
        )}
        {running ? (
          <button type="button" className="btn btn-sm" onClick={() => run("Camera stopped", () => api.post("/api/camera/stop", {}))}>
            <CameraOff size={14} aria-hidden /> Stop
          </button>
        ) : (
          // only shown on small screens, where the empty picture box is hidden
          <button type="button" className="btn btn-sm cam-start-head" onClick={start}>
            <Camera size={14} aria-hidden /> Start camera
          </button>
        )}
      </header>
      <div className={`detail-frame ${running ? "" : "is-off"}`} ref={frameRef}>
        {running && src ? (
          <img src={src} alt={`Live view of the workspace from camera ${cam?.index}`} />
        ) : (
          <div className="detail-empty">
            {running ? <p>Waiting for a picture…</p> : (
              <>
                {cam?.status === "error" && <p className="cam-error-text">{cam.error}</p>}
                <button type="button" className="btn cam-start" onClick={start}>
                  <Camera size={16} aria-hidden /> Start camera
                </button>
              </>
            )}
          </div>
        )}
        {cam?.status === "warming_up" && <span className="frame-badge">Warming up</span>}
      </div>
      <div className="detail-tools" data-shortcuts="off">
        <label className="switch">
          <input type="checkbox" checked={detecting}
            onChange={(e) => run("Detection " + (e.target.checked ? "on" : "off"), () => api.post("/api/camera/overlay", { detections: e.target.checked, boxes: true, confidence: true }), { quiet: true })} />
          <span>Detect objects</span>
        </label>
        {detStatus && <span className={`det-status det-${cam!.detector.status}`} role="status">{cam?.status !== "live" && cam!.detector.status !== "error" ? "starts with the camera" : detStatus}</span>}
        <span className="spacer" />
        <button type="button" className="icon-btn sm" disabled={cam?.status !== "live"} aria-label="Save screenshot" title="Save screenshot"
          onClick={async () => {
            try {
              const r = await api.post<{ file: string; folder: string }>("/api/camera/screenshot", {});
              setNotice(`Screenshot saved: ${r.folder}/${r.file}`, "success");
            } catch (e) {
              setNotice((e as Error).message, "error");
            }
          }}>
          <ImageDown size={14} aria-hidden />
        </button>
        <button type="button" className="icon-btn sm" disabled={!running} aria-label="Full screen camera" title="Full screen" onClick={() => frameRef.current?.requestFullscreen?.()}>
          <Expand size={14} aria-hidden />
        </button>
      </div>
    </section>
  );
}
