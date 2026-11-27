"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { palette } from "@leafygreen-ui/palette";

// CDN load of the Genymotion device-web-player (CSS + JS), shared across instances so
// the script is injected once. If the CDN path/global differs, this is the spot to fix.
// Pin an exact version + SRI integrity so a future package/CDN change or supply-chain
// compromise can't execute arbitrary code in the dashboard.
const PLAYER_VERSION = "4.3.1";
const PLAYER_CSS = `https://cdn.jsdelivr.net/npm/@genymotion/device-web-player@${PLAYER_VERSION}/dist/css/device-renderer.min.css`;
const PLAYER_CSS_INTEGRITY = "sha384-YMmZtr76B8nC8JAE7VX2mRXoLgHI4X0TOX1aO9ocGNYzWIfpCEvy5ez9cxn+hGH";
const PLAYER_JS = `https://cdn.jsdelivr.net/npm/@genymotion/device-web-player@${PLAYER_VERSION}/dist/js/device-renderer.min.js`;
const PLAYER_JS_INTEGRITY = "sha384-c4BKcz5JHxFOEo7+NnufTsouFF7DOVUowYvo2IVXge2BnnnSZpLohzmzT41jaMU/";

let _playerReady = null;
function ensurePlayer() {
  if (_playerReady) return _playerReady;
  _playerReady = new Promise((resolve, reject) => {
    if (typeof window !== "undefined" && window.genyDeviceWebPlayer) {
      resolve();
      return;
    }
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = PLAYER_CSS;
    css.integrity = PLAYER_CSS_INTEGRITY;
    css.crossOrigin = "anonymous";
    document.head.appendChild(css);

    const script = document.createElement("script");
    script.src = PLAYER_JS;
    script.integrity = PLAYER_JS_INTEGRITY;
    script.crossOrigin = "anonymous";
    script.async = true;
    // Verify the bundle actually set the global — loading the file is not enough.
    // If the CDN path changes, or it loads but fails to attach the global, reject
    // explicitly instead of letting connect() crash on an undefined constructor.
    script.onload = () => {
      if (window.genyDeviceWebPlayer) resolve();
      else {
        _playerReady = null; // allow a retry — don't cache a permanent rejection
        reject(new Error("device-web-player loaded but genyDeviceWebPlayer global is missing"));
      }
    };
    script.onerror = () => {
      _playerReady = null; // a transient CDN failure must not poison every later attempt
      reject(new Error("failed to load device-web-player from CDN"));
    };
    document.head.appendChild(script);
  });
  return _playerReady;
}

const STATUS = {
  idle: { color: palette.gray.base, label: "IDLE" },
  starting: { color: "#facc15", label: "STARTING…" },
  booting: { color: "#facc15", label: "DEVICE BOOTING…" },
  connecting: { color: "#facc15", label: "CONNECTING…" },
  active: { color: "#22c55e", label: "ACTIVE" },
  stopping: { color: "#f97316", label: "STOPPING…" },
  error: { color: "#ef4444", label: "ERROR" },
};

const POLL_MS = 5000;
const MAX_POLLS = 48; // ~4 min ceiling waiting for ONLINE

export default function GenymotionEmulator({
  label = "device",
  title,           // optional display name shown in the status row (e.g. "FIELD DEVICE — ALPHA")
  size,            // { width, height } — defaults to 640×360. Ignored when `fluid` is set.
  fluid = false,   // fill the parent flex box instead of a fixed pixel size — the parent
                   // controls how much room this device gets (e.g. an equal flex share).
  autoStart = false,
  startSignal = 0, // increment from a parent to boot this device (e.g. "Start Simulation")
  onReady,
}) {
  const W = size?.width ?? 640;
  const H = size?.height ?? 360;
  const containerRef = useRef(null);
  const wrapRef = useRef(null); // the centering box we fit the device box into (fluid mode)
  const rendererRef = useRef(null);
  const instanceRef = useRef(null); // running instance UUID (for stop)
  const pollRef = useRef(null);
  const statusRef = useRef("idle");
  const ratioPollRef = useRef(null);
  const generationRef = useRef(0); // bumped on stop()/unmount so stale async continuations abort
  const [status, setStatus] = useState("idle");
  const [msg, setMsg] = useState(null);
  const [ratio, setRatio] = useState(null); // actual stream aspect ratio, detected once connected
  const [box, setBox] = useState(null); // { w, h } px — the device box's fitted size (fluid mode)

  const setBoth = (s) => {
    statusRef.current = s;
    setStatus(s);
  };

  const teardownPlayer = () => {
    try {
      rendererRef.current?.disconnect?.();
      rendererRef.current?.VM_communication?.disconnect?.();
    } catch {
      /* ignore */
    }
    rendererRef.current = null;
  };

  const stop = useCallback(async () => {
    generationRef.current += 1; // invalidate any in-flight start()/connect() continuation
    clearInterval(pollRef.current);
    pollRef.current = null;
    clearInterval(ratioPollRef.current);
    ratioPollRef.current = null;
    setRatio(null);
    teardownPlayer();
    onReady?.(null); // tell the page the renderer is gone
    const running = instanceRef.current;
    instanceRef.current = null;
    if (running) {
      setBoth("stopping");
      try {
        await fetch(`/api/genymotion/device?label=${running}`, { method: "DELETE", keepalive: true });
      } catch (e) {
        console.warn(`[Genymotion:${label}] stop failed:`, e);
      }
    }
    setMsg(null);
    setBoth("idle");
  }, [label, onReady]);

  const connect = useCallback(async (webrtcAddress, token) => {
    setBoth("connecting");
    await ensurePlayer();
    if (!containerRef.current || statusRef.current !== "connecting") return;
    const factory = new window.genyDeviceWebPlayer.DeviceRendererFactory();
    rendererRef.current = factory.setupRenderer(containerRef.current, webrtcAddress, {
      token,
      // Clean demo surface: hide every device-control widget (right toolbar + the
      // floating controls below the device). This is a viewer, not a console.
      displayToolbar: false,
      floatingToolbar: false,
      fileUpload: false,
    });
    setBoth("active");
    onReady?.(rendererRef.current);

    // The player's own CSS wraps the video/canvas in elements that center it with
    // padding/max-width rather than filling their parent — that's what leaves a gap
    // between the video and the box edges even once the box's own ratio matches.
    // Walk from the video up to our container and force every ancestor to fill 100%.
    const forceFill = (el) => {
      let node = el;
      while (node && node !== containerRef.current) {
        node.style.margin = "0";
        node.style.padding = "0";
        node.style.width = "100%";
        node.style.height = "100%";
        node.style.maxWidth = "none";
        node.style.maxHeight = "none";
        node = node.parentElement;
      }
      if (el.tagName === "VIDEO" || el.tagName === "CANVAS") {
        el.style.objectFit = "fill"; // safe: the box ratio already matches the stream's own ratio
      }
    };

    // The box only avoids letterboxing if its shape matches the stream's real
    // resolution, which we don't know ahead of time — so read it off the actual
    // <video>/<canvas> the player inserts once it's available, and size to that.
    const detectRatio = () => {
      const el = containerRef.current;
      const video = el?.querySelector("video");
      if (video?.videoWidth && video?.videoHeight) {
        setRatio(video.videoWidth / video.videoHeight);
        forceFill(video);
        return true;
      }
      const canvas = el?.querySelector("canvas");
      if (canvas?.width && canvas?.height) {
        setRatio(canvas.width / canvas.height);
        forceFill(canvas);
        return true;
      }
      return false;
    };
    if (!detectRatio()) {
      ratioPollRef.current = setInterval(() => {
        if (detectRatio()) {
          clearInterval(ratioPollRef.current);
          ratioPollRef.current = null;
        }
      }, 250);
      setTimeout(() => {
        clearInterval(ratioPollRef.current);
        ratioPollRef.current = null;
      }, 15000);
    }
  }, [onReady]);

  const start = useCallback(async () => {
    if (statusRef.current !== "idle" && statusRef.current !== "error") return;
    const gen = generationRef.current; // capture — abort if a stop() lands mid-flight
    setMsg(null);
    setBoth("starting");
    try {
      const res = await fetch("/api/genymotion/device", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label }),
      });
      if (gen !== generationRef.current) return; // stop() happened while POST was in flight
      const data = await res.json();
      if (!res.ok || !data.label) {
        console.error(`[Genymotion:${label}] start failed:`, data);
        setMsg(data?.error || "start failed (see console _raw)");
        setBoth("error");
        return;
      }
      instanceRef.current = data.label;
      setBoth("booting");

      let attempts = 0;
      pollRef.current = setInterval(async () => {
        if (gen !== generationRef.current) { clearInterval(pollRef.current); return; }
        if (++attempts > MAX_POLLS) {
          clearInterval(pollRef.current);
          pollRef.current = null;
          setMsg("timed out waiting for ONLINE");
          setBoth("error");
          return;
        }
        try {
          const r = await fetch(`/api/genymotion/device?label=${instanceRef.current}`);
          const d = await r.json();
          if (gen !== generationRef.current) { clearInterval(pollRef.current); return; }
          if (d.state === "OFFLINE" || d.state === "STOPPED") {
            // OFFLINE: configured but not reachable, and this deployment does not
            // manage the instance, so waiting will not help. STOPPED: we do manage
            // it, but it is powered off and a start was not issued — same outcome
            // for the viewer. Fail immediately instead of polling to the timeout.
            clearInterval(pollRef.current);
            pollRef.current = null;
            setMsg("instance is not running — start it, then retry");
            setBoth("error");
          } else if (d.state === "ONLINE" && d.webrtcAddress && d.token) {
            clearInterval(pollRef.current);
            pollRef.current = null;
            try {
              await connect(d.webrtcAddress, d.token);
            } catch (e) {
              // connect() rejected (player/renderer error beyond a successful ONLINE poll):
              // the interval is already cleared, so clean up and land in an actionable error
              // state instead of hanging in CONNECTING with no retry.
              console.error(`[Genymotion:${label}] connect failed:`, e);
              teardownPlayer();
              onReady?.(null);
              setMsg(String(e?.message ?? e) || "failed to connect to the device session");
              setBoth("error");
            }
          } else if (d.state === "ONLINE") {
            console.warn(`[Genymotion:${label}] ONLINE but missing connection fields:`, d);
          } else if (["STOPPING", "DELETING", "ERROR", "UNKNOWN"].includes(d.state)) {
            clearInterval(pollRef.current);
            pollRef.current = null;
            setMsg(`instance state: ${d.state}`);
            setBoth("error");
          }
          // CREATING / BOOTING → keep polling
        } catch (e) {
          console.warn(`[Genymotion:${label}] poll error:`, e);
        }
      }, POLL_MS);
    } catch (e) {
      console.error(`[Genymotion:${label}] start error:`, e);
      setMsg(String(e?.message ?? e));
      setBoth("error");
    }
  }, [label, connect, onReady]);

  // External boot trigger: a parent increments `startSignal` to launch this device
  // (e.g. a single "Start Simulation" button starting both). start() self-guards
  // against double-starts, so this is safe.
  useEffect(() => {
    if (startSignal > 0) start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startSignal]);

  // Auto-start (off by default to stay cost-safe and avoid dev StrictMode double-starts).
  useEffect(() => {
    if (autoStart) start();
    // Best-effort stop if the tab is closed while a device is running.
    const onUnload = () => {
      if (instanceRef.current) {
        fetch(`/api/genymotion/device?label=${instanceRef.current}`, {
          method: "DELETE",
          keepalive: true,
        }).catch(() => {});
      }
    };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      clearInterval(pollRef.current);
      clearInterval(ratioPollRef.current);
      teardownPlayer();
      if (instanceRef.current) {
        // keepalive lets this DELETE complete after unmount/navigation
        fetch(`/api/genymotion/device?label=${instanceRef.current}`, {
          method: "DELETE",
          keepalive: true,
        }).catch(() => {});
        instanceRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart]);

  // Fit the device box to whatever space wrapRef actually has, in pixels, rather than
  // relying on CSS aspect-ratio + max-width/max-height auto-sizing: that combo can
  // resolve to 0×0 on first paint in this nested-flex context (no stretch, no content
  // yet to size against), which is exactly why the idle placeholder was invisible.
  useEffect(() => {
    if (!fluid || !wrapRef.current) return;
    const el = wrapRef.current;
    const compute = () => {
      const availW = el.clientWidth;
      const availH = el.clientHeight;
      if (!availW || !availH) return;
      const r = ratio || 16 / 9;
      let w = availW;
      let h = availW / r;
      if (h > availH) {
        h = availH;
        w = availH * r;
      }
      setBox({ w: Math.floor(w), h: Math.floor(h) });
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fluid, ratio]);

  const running = ["starting", "booting", "connecting", "active"].includes(status);
  const s = STATUS[status];

  return (
    <div style={{
      display: "flex", flexDirection: "column", alignItems: fluid ? "stretch" : "center", gap: 8,
      ...(fluid ? { flex: 1, minHeight: 0 } : {}),
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        {title && (
          <span style={{ color: palette.white, fontFamily: "monospace", fontSize: 12, fontWeight: 700 }}>
            {title}
          </span>
        )}

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <div style={{
            width: 8, height: 8, borderRadius: "50%",
            backgroundColor: s.color,
            boxShadow: status === "active" ? `0 0 6px ${s.color}` : "none",
          }} />
          <span style={{ color: s.color, fontFamily: "monospace", fontSize: 11, fontWeight: 700 }}>
            {s.label}
          </span>
        </div>

        <button
          onClick={running ? stop : start}
          disabled={status === "stopping"}
          style={{
            backgroundColor: running ? "#7f1d1d" : "#166534",
            border: `1px solid ${running ? "#ef4444" : "#22c55e"}`,
            borderRadius: 4,
            color: palette.white,
            fontFamily: "monospace",
            fontSize: 10,
            fontWeight: 700,
            padding: "3px 12px",
            cursor: status === "stopping" ? "not-allowed" : "pointer",
            letterSpacing: "0.05em",
            opacity: status === "stopping" ? 0.5 : 1,
          }}
        >
          {running ? "STOP" : "START"}
        </button>
      </div>

      <div ref={wrapRef} style={{
        position: "relative",
        display: "flex", alignItems: "center", justifyContent: "center",
        width: fluid ? "100%" : W,
        height: fluid ? "100%" : H,
        ...(fluid ? { flex: 1, minHeight: 0 } : {}),
      }}>
        {/* Sized in JS to the stream's real aspect ratio (detected on connect) so this
            box hugs the video exactly — no letterboxing, no gray dead space. Falls back
            to 16:9 before that's known. Pixel-fitted via ResizeObserver (`box`) rather
            than CSS aspect-ratio auto-sizing, which can collapse to 0×0 on first paint
            in this nested-flex, no-stretch context. */}
        <div style={{
          position: "relative",
          ...(fluid
            ? { width: box ? box.w : "100%", height: box ? box.h : "100%" }
            : { width: "100%", height: "100%" }),
          backgroundColor: "#000",
          borderRadius: 12,
          overflow: "hidden",
          boxShadow: "0 0 0 1px #333, 0 8px 40px rgba(0,0,0,0.7)",
        }}>
          {/* The web player takes over this node's DOM entirely. React must NEVER render
              children into it (doing so throws removeChild NotFoundError). The status
              overlay is a sibling layered on top, not a child. */}
          <div ref={containerRef} style={{ width: "100%", height: "100%" }} />

          {status !== "active" && (
            <div style={{
              position: "absolute", inset: 0, display: "flex", flexDirection: "column",
              alignItems: "center", justifyContent: "center", gap: 8, padding: 16,
              textAlign: "center", pointerEvents: "none",
            }}>
              <span style={{ color: palette.gray.light1, fontFamily: "monospace", fontSize: 12 }}>
                {status === "idle" ? "Press START to launch a device" : s.label}
              </span>
              {status === "booting" && (
                <span style={{ color: palette.gray.base, fontFamily: "monospace", fontSize: 10 }}>
                  the instance is still booting — the screen connects once it answers
                </span>
              )}
              {msg && (
                <span style={{ color: palette.gray.base, fontFamily: "monospace", fontSize: 10, wordBreak: "break-all" }}>
                  {msg}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
