"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { palette } from "@leafygreen-ui/palette";
import { PATTERNS, PATTERN_ORDER } from "./patterns";

// Inject a GPS fix into a connected Genymotion device. Message format read from the
// player bundle: channel "gps", messages ["set latitude X", "set longitude Y", …, "enable"].
export function sendGps(renderer, lat, lng, opts = {}) {
  const send = renderer?.VM_communication?.sendData;
  if (typeof send !== "function") return false;
  const messages = [`set latitude ${lat}`, `set longitude ${lng}`];
  if (opts.altitude != null) messages.push(`set altitude ${opts.altitude}`);
  if (opts.accuracy != null) messages.push(`set accuracy ${opts.accuracy}`);
  if (opts.bearing != null) messages.push(`set bearing ${opts.bearing}`);
  if (opts.speed != null) messages.push(`set speed ${opts.speed}`);
  messages.push("enable");
  try {
    renderer.VM_communication.sendData({ channel: "gps", messages });
    return true;
  } catch (e) {
    console.warn("[gps] sendData failed:", e);
    return false;
  }
}

// `placed` says the device is already where it should be — the backend put it
// at `preset` before it was shown, and it may have moved since. `current` is
// where it was last seen, if known.
export default function GpsControl({ label, renderer, preset, placed = false, current = null, pattern = "wander", onPattern = null, others = [], onPosition = null }) {
  const active = !!renderer;
  const adoptedRef = useRef(false);
  const currentRef = useRef(current);
  useEffect(() => { currentRef.current = current; }, [current]);
  const [moving, setMoving] = useState(false);
  const moveRef = useRef(null);
  const walkRef = useRef({ lat: preset.lat, lng: preset.lng, bearing: 45 });
  // The pattern and the other devices change while a movement is running, and the
  // interval below must see the current ones rather than the ones from when it
  // started.
  const patternRef = useRef(pattern);
  const othersRef = useRef(others);
  useEffect(() => { patternRef.current = pattern; }, [pattern]);
  useEffect(() => { othersRef.current = others; }, [others]);

  const stopMoving = useCallback(() => {
    if (moveRef.current) clearInterval(moveRef.current);
    moveRef.current = null;
    setMoving(false);
  }, []);

  const placeAt = useCallback((lat, lng) => {
    walkRef.current = { lat, lng, bearing: walkRef.current.bearing };
    // A teleport starts a fresh pattern — the circle's anchor and the straight
    // line's heading should be measured from here, not from where it was.
    delete walkRef.current.anchor;
    delete walkRef.current.angle;
    // stationary placement → speed 0 (no course; marker stays put)
    sendGps(renderer, lat.toFixed(6), lng.toFixed(6), { accuracy: 5, speed: 0 });
    onPosition?.({ lat, lng });
  }, [renderer, onPosition]);

  // The effect below must run only when the device connects or its preset
  // changes. `placeAt` is rebuilt on every parent render, so it is reached
  // through a ref: as a dependency it re-ran the effect constantly, which reset
  // the walk to the preset before every step and kept a moving device pinned
  // to its start.
  const placeAtRef = useRef(placeAt);
  useEffect(() => { placeAtRef.current = placeAt; }, [placeAt]);
  const onPositionRef = useRef(onPosition);
  useEffect(() => { onPositionRef.current = onPosition; }, [onPosition]);
  const placedRef = useRef(placed);
  useEffect(() => { placedRef.current = placed; }, [placed]);

  // Drop the device onto its preset as soon as it connects, so ATAK gets a fix and
  // leaves the globe view. Also re-runs if the preset changes while connected.
  // The delay lets ATAK's map settle after connect.
  //
  // A device the backend has already placed is adopted where it is instead: the
  // first connect only notes its position, so a reload or a second browser
  // joining does not send it back to the start.
  useEffect(() => {
    if (!active) { stopMoving(); adoptedRef.current = false; return; }
    const first = !adoptedRef.current;
    adoptedRef.current = true;
    if (first && placedRef.current) {
      const at = currentRef.current ?? preset;
      walkRef.current = { ...walkRef.current, lat: at.lat, lng: at.lng };
      onPositionRef.current?.({ lat: at.lat, lng: at.lng });
      return;
    }
    walkRef.current = { ...walkRef.current, lat: preset.lat, lng: preset.lng };
    const t = setTimeout(() => placeAtRef.current(preset.lat, preset.lng), 2500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, preset.lat, preset.lng]);

  useEffect(() => () => { if (moveRef.current) clearInterval(moveRef.current); }, []);

  const toggleMove = useCallback(() => {
    if (moveRef.current) { stopMoving(); return; }
    if (!renderer) return;
    setMoving(true);
    moveRef.current = setInterval(() => {
      const step = PATTERNS[patternRef.current]?.step ?? PATTERNS.wander.step;
      const next = step(walkRef.current, othersRef.current);
      walkRef.current = next;
      // speed > 0 + bearing → ATAK treats it as travel and rotates the self-marker to course
      sendGps(renderer, next.lat.toFixed(6), next.lng.toFixed(6), { bearing: Math.round(next.bearing ?? 0), speed: 12, accuracy: 5 });
      onPosition?.({ lat: next.lat, lng: next.lng });
    }, 2000);
  }, [renderer, stopMoving, onPosition]);

  return (
    <div style={{
      backgroundColor: palette.gray.dark3,
      border: `1px solid ${palette.gray.dark2}`,
      borderRadius: 8,
      padding: "8px 10px",
      display: "flex",
      flexDirection: "column",
      gap: 6,
      opacity: active ? 1 : 0.5,
    }}>
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 4 }}>
        <span style={{ color: palette.gray.light1, fontFamily: "monospace", fontSize: 10, fontWeight: 700 }}>
          {label} GPS
        </span>
        <span style={{ color: active ? "#22c55e" : palette.gray.dark1, fontFamily: "monospace", fontSize: 10, marginRight: 4 }}>
          {active ? "●" : "○"}
        </span>
        {PATTERN_ORDER.map((key) => (
          <button
            key={key}
            onClick={() => onPattern?.(key)}
            disabled={!onPattern}
            style={{
              backgroundColor: pattern === key ? "#052e16" : palette.gray.dark2,
              border: `1px solid ${pattern === key ? "#22c55e" : palette.gray.dark1}`,
              borderRadius: 4,
              color: palette.gray.light1,
              fontFamily: "monospace",
              fontSize: 10,
              padding: "3px 8px",
              cursor: onPattern ? "pointer" : "default",
            }}
          >
            {PATTERNS[key].label}
          </button>
        ))}
      </div>

      <button
        onClick={toggleMove}
        disabled={!active}
        style={{
          backgroundColor: moving ? "#7f1d1d" : "#166534",
          border: `1px solid ${moving ? "#ef4444" : "#22c55e"}`,
          borderRadius: 4,
          color: palette.white,
          fontFamily: "monospace",
          fontSize: 11,
          fontWeight: 700,
          padding: "4px 12px",
          cursor: active ? "pointer" : "not-allowed",
          letterSpacing: "0.05em",
        }}
      >
        {moving ? "■ STOP MOVEMENT" : "▶ SIMULATE MOVEMENT"}
      </button>
    </div>
  );
}
