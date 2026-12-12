// camera preview. the backend does the capturing, we just show frames from it

import { useEffect, useRef, useState } from "react";
import { Camera, CameraOff, Expand, ImageDown, RefreshCw } from "lucide-react";
import { useStation } from "../hooks/useStation";
import { usePreferences } from "../hooks/usePreferences";
import { api } from "../services/api";
import { Segmented } from "./ui";

// grabs one jpeg at a time instead of an mjpeg stream.
// we used to use <img src=stream> but chrome doesn't always close the stream when
// the img gets swapped out, after ~6 of those every other request queues up and
// the page thinks the server is down ("server unreachable" bug)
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

export function CameraPanel() {
  const { state, config, run, setNotice } = useStation();
  const { prefs, set } = usePreferences();
  const cam = state?.camera;
  const [cameras, setCameras] = useState<{ index: number; label: string }[] | null>(null);
  const [index, setIndex] = useState<number>(config?.camera.index ?? 0);
  const frameRef = useRef<HTMLDivElement>(null);
  const running = !!cam && ["starting", "warming_up", "live"].includes(cam.status);
  const src = useFrameLoop(running && (cam?.status === "live" || cam?.status === "warming_up"));

  useEffect(() => {
    if (config) setIndex(config.camera.index);
  }, [config]);

  const statusText =
    !cam ? "—" :
    cam.status === "live" ? `Live · ${cam.fps} fps` :
    cam.status === "warming_up" ? `Warming up · ${cam.warmup_left_s}s` :
    cam.status === "starting" ? "Opening…" :
    cam.status === "error" ? "Error" :
    cam.status === "unavailable" ? "Unavailable" : "Off";
  const tone = cam?.status === "live" ? "ok" : cam?.status === "error" ? "bad" : cam?.status === "warming_up" || cam?.status === "starting" ? "warn" : "idle";

  const probe = async () => {
    setNotice("Looking for cameras…");
    try {
      const r = await api.get<{ cameras: { index: number; label: string }[] }>("/api/camera/probe");
      setCameras(r.cameras);
      setNotice(r.cameras.length ? `Found ${r.cameras.length} camera(s)` : "No cameras found", r.cameras.length ? "success" : "warn");
    } catch (e) {
      setNotice((e as Error).message, "error");
    }
  };

  const overlay = (patch: Record<string, boolean>) => run("Camera overlay updated", () => api.post("/api/camera/overlay", patch), { quiet: true });

  return (
    <section className={`panel camera camera-${prefs.cameraSize}`} aria-label="Workspace camera">
      <header className="panel-head" data-shortcuts="off">
        <h2>
          <span className="panel-tag" aria-hidden>CAM</span>
          Camera
        </h2>
        <span className="panel-meta" role="status"><span className={`dot dot-${tone}`} aria-hidden />{statusText}</span>
        <div className="panel-actions">
          <label className="sr-only" htmlFor="cam-select">Camera device</label>
          <select id="cam-select" className="select-sm" value={index} onChange={(e) => setIndex(Number(e.target.value))} disabled={running}>
            {(cameras ?? [0, 1, 2, 3].map((i) => ({ index: i, label: `Camera ${i}` }))).map((c) => (
              <option key={c.index} value={c.index}>{c.label}</option>
            ))}
          </select>
          <button type="button" className="icon-btn sm" onClick={probe} disabled={running} aria-label="Find cameras" title="Find cameras">
            <RefreshCw size={15} aria-hidden />
          </button>
          {running ? (
            <button type="button" className="btn btn-sm" onClick={() => run("Camera stopped", () => api.post("/api/camera/stop", {}))}>
              <CameraOff size={14} aria-hidden /> Stop
            </button>
          ) : (
            <button type="button" className="btn btn-sm btn-primary" onClick={() => run("Camera starting", () => api.post("/api/camera/start", { index }))}>
              <Camera size={14} aria-hidden /> Start
            </button>
          )}
        </div>
      </header>

      <div className="panel-body">
        <div className={`camera-frame ${running ? "" : "is-off"}`} ref={frameRef}>
          {running && src ? (
            <img src={src} alt={`Live view of the workspace from camera ${cam?.index}`} />
          ) : (
            <div className="camera-empty">
              <CameraOff size={22} aria-hidden />
              <p>{cam?.status === "error" ? cam.error : running ? "Waiting for the first image…" : "Camera is off."}</p>
            </div>
          )}
          {cam?.status === "warming_up" && <span className="frame-badge">Warming up, picture may be dark</span>}
        </div>

        <div className="camera-toolbar" data-shortcuts="off">
          <Segmented label="Preview size" size="sm" value={prefs.cameraSize} onChange={(v) => set("cameraSize", v)}
            options={[{ value: "s", label: "S" }, { value: "m", label: "M" }, { value: "l", label: "L" }]} />
          {/* the main switch. boxes / confidence are just options for how it's drawn,
              so they only show up once detection is actually on */}
          <label className="switch switch-main">
            <input type="checkbox" checked={!!cam?.overlay.detections} onChange={(e) => overlay({ detections: e.target.checked })} />
            <span>Detect objects</span>
          </label>
          {cam?.overlay.detections && (
            <>
              <label className="switch">
                <input type="checkbox" checked={!!cam.overlay.boxes} onChange={(e) => overlay({ boxes: e.target.checked })} />
                <span>Boxes</span>
              </label>
              <label className="switch">
                <input type="checkbox" checked={!!cam.overlay.confidence} disabled={!cam.overlay.boxes} onChange={(e) => overlay({ confidence: e.target.checked })} />
                <span>Confidence %</span>
              </label>
              <span className={`det-status det-${cam.detector.status}`} role="status">
                {cam.detector.status === "loading" ? "Loading model…"
                  : cam.detector.status === "error" ? cam.detector.error
                  : cam.status !== "live" ? "Start the camera to detect"
                  : `${cam.detector.count} object${cam.detector.count === 1 ? "" : "s"}`}
              </span>
            </>
          )}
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
            <ImageDown size={15} aria-hidden />
          </button>
          <button type="button" className="icon-btn sm" aria-label="Full screen camera" title="Full screen" onClick={() => frameRef.current?.requestFullscreen?.()}>
            <Expand size={15} aria-hidden />
          </button>
        </div>
        <p className="fine-print">Detection boxes are only drawn on the picture. Nothing is saved unless you take a screenshot.</p>
      </div>
    </section>
  );
}
