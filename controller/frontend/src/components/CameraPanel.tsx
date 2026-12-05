import { useEffect, useRef, useState } from "react";
import { Camera, CameraOff, Expand, ImageDown, RefreshCw, ScanSearch, Video } from "lucide-react";
import { useStation } from "../hooks/useStation";
import { usePreferences } from "../hooks/usePreferences";
import { api } from "../services/api";
import { Segmented } from "./ui";

export function CameraPanel() {
  const { state, config, run, setNotice } = useStation();
  const { prefs, set } = usePreferences();
  const cam = state?.camera;
  const [cameras, setCameras] = useState<{ index: number; label: string }[] | null>(null);
  const [index, setIndex] = useState<number>(config?.camera.index ?? 0);
  const [streamKey, setStreamKey] = useState(0);
  const [imgError, setImgError] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const running = cam && ["starting", "warming_up", "live"].includes(cam.status);

  useEffect(() => {
    if (config) setIndex(config.camera.index);
  }, [config]);

  useEffect(() => {
    if (cam?.status === "live" || cam?.status === "warming_up") {
      setImgError(false);
      setStreamKey((k) => k + 1);
    }
  }, [cam?.status]);

  const statusText =
    !cam ? "Unknown" :
    cam.status === "live" ? `Live · camera ${cam.index} · ${cam.fps} fps` :
    cam.status === "warming_up" ? `Warming up (${cam.warmup_left_s}s) — image may look dark` :
    cam.status === "starting" ? "Opening camera…" :
    cam.status === "error" ? `Error: ${cam.error}` :
    cam.status === "unavailable" ? "OpenCV not installed" : "Camera off";

  const probe = async () => {
    setNotice("Looking for cameras… (this can take a few seconds)");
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
    <section className={`camera camera-${prefs.cameraSize}`} aria-label="Workspace camera">
      <div className="camera-toolbar" data-shortcuts="off">
        <span className={`cam-status cam-${cam?.status ?? "off"}`} role="status">
          <Video size={16} aria-hidden /> {statusText}
        </span>
        <div className="camera-controls">
          <label className="field-inline">
            <span>Camera</span>
            <select value={index} onChange={(e) => setIndex(Number(e.target.value))}>
              {(cameras ?? [0, 1, 2, 3].map((i) => ({ index: i, label: `Camera ${i}` }))).map((c) => (
                <option key={c.index} value={c.index}>{c.label}</option>
              ))}
            </select>
          </label>
          <button type="button" className="icon-btn" onClick={probe} aria-label="Find cameras" title="Find cameras">
            <RefreshCw size={18} aria-hidden />
          </button>
          {running ? (
            <button type="button" className="btn" onClick={() => run("Camera stopped", () => api.post("/api/camera/stop", {}))}>
              <CameraOff size={16} aria-hidden /> Stop
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => run("Camera starting — warming up", () => api.post("/api/camera/start", { index }))}>
              <Camera size={16} aria-hidden /> Start
            </button>
          )}
        </div>
      </div>

      <div className="camera-frame" ref={frameRef}>
        {running && !imgError ? (
          <img key={streamKey} src={`/api/camera/stream?k=${streamKey}`} alt={`Live view of the workspace from camera ${cam?.index}`} onError={() => setImgError(true)} />
        ) : (
          <div className="camera-empty">
            <CameraOff size={34} aria-hidden />
            <p>{cam?.status === "error" ? cam.error : "Camera is off. The controller works without it."}</p>
          </div>
        )}
      </div>

      <div className="camera-toolbar" data-shortcuts="off">
        <Segmented label="Preview size" size="sm" value={prefs.cameraSize} onChange={(v) => set("cameraSize", v)}
          options={[{ value: "s", label: "S" }, { value: "m", label: "M" }, { value: "l", label: "L" }]} />
        <label className="check">
          <input type="checkbox" checked={!!cam?.overlay.detections} onChange={(e) => overlay({ detections: e.target.checked })} />
          <ScanSearch size={16} aria-hidden /> Object detection
        </label>
        <label className="check">
          <input type="checkbox" checked={!!cam?.overlay.boxes} disabled={!cam?.overlay.detections} onChange={(e) => overlay({ boxes: e.target.checked })} />
          Boxes
        </label>
        <label className="check">
          <input type="checkbox" checked={!!cam?.overlay.confidence} disabled={!cam?.overlay.detections} onChange={(e) => overlay({ confidence: e.target.checked })} />
          Confidence
        </label>
        {cam?.overlay.detections && (
          <span className="muted small">{cam.detector.status === "loading" ? "Loading model…" : cam.detector.status === "error" ? cam.detector.error : `${cam.detector.count} objects`}</span>
        )}
        <span className="spacer" />
        <button type="button" className="icon-btn" disabled={cam?.status !== "live"} aria-label="Save screenshot" title="Save screenshot"
          onClick={async () => {
            try {
              const r = await api.post<{ file: string; folder: string }>("/api/camera/screenshot", {});
              setNotice(`Screenshot saved: ${r.folder}/${r.file}`, "success");
            } catch (e) {
              setNotice((e as Error).message, "error");
            }
          }}>
          <ImageDown size={18} aria-hidden />
        </button>
        <button type="button" className="icon-btn" aria-label="Full screen camera" title="Full screen" onClick={() => frameRef.current?.requestFullscreen?.()}>
          <Expand size={18} aria-hidden />
        </button>
      </div>
      <p className="fine-print">Detections are display-only and never move the arm. Nothing is recorded unless you press the screenshot button.</p>
    </section>
  );
}
