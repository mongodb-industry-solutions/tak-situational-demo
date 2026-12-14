// Movement patterns for a simulated device. Each one is a pure step: given where
// the device is and what it can see, it returns the next fix. Nothing here talks
// to a device — GpsControl does that — so the geometry can be reasoned about on
// its own.
//
// Coordinates are degrees. A step is small enough that a 2-second tick reads as
// walking pace rather than a teleport.

const STEP = 0.0006; // ~65 m per tick
const CIRCLE_RADIUS = 0.002; // ~220 m

function destination(lat, lng, bearingDeg, distance) {
  const rad = (bearingDeg * Math.PI) / 180;
  return {
    lat: lat + distance * Math.cos(rad),
    lng: lng + distance * Math.sin(rad),
  };
}

function bearingBetween(from, to) {
  const dLat = to.lat - from.lat;
  const dLng = to.lng - from.lng;
  return (Math.atan2(dLng, dLat) * 180) / Math.PI;
}

function distanceBetween(a, b) {
  const dLat = b.lat - a.lat;
  const dLng = b.lng - a.lng;
  return Math.hypot(dLat, dLng);
}

// Walk in a circle around the point the device was at when the pattern started.
function circle(state) {
  const center = state.anchor ?? { lat: state.lat, lng: state.lng };
  const angle = (state.angle ?? 0) + 20;
  const next = destination(center.lat, center.lng, angle, CIRCLE_RADIUS);
  return { ...state, ...next, anchor: center, angle, bearing: (angle + 90) % 360 };
}

// Hold one heading. The heading is fixed when the pattern starts, so "straight"
// stays straight instead of drifting with each tick.
function straight(state) {
  const bearing = state.bearing ?? 0;
  const next = destination(state.lat, state.lng, bearing, STEP);
  return { ...state, ...next, bearing };
}

// Close on the nearest other device. Stops short of it, so the two don't end up
// on the same coordinate and read as one unit.
function approach(state, others) {
  const here = { lat: state.lat, lng: state.lng };
  let nearest = null;
  let best = Infinity;
  for (const other of others) {
    if (other.lat == null || other.lng == null) continue;
    const d = distanceBetween(here, other);
    if (d < best) {
      best = d;
      nearest = other;
    }
  }
  if (!nearest || best < STEP) return state;
  const bearing = bearingBetween(here, nearest);
  const next = destination(state.lat, state.lng, bearing, STEP);
  return { ...state, ...next, bearing };
}

// The original behaviour: a gentle random wander.
function wander(state) {
  const bearing = ((state.bearing ?? 0) + (Math.random() - 0.5) * 30 + 360) % 360;
  const next = destination(state.lat, state.lng, bearing, STEP);
  return { ...state, ...next, bearing };
}

export const PATTERNS = {
  circle: { label: "Circle", step: (state) => circle(state) },
  straight: { label: "Straight line", step: (state) => straight(state) },
  approach: { label: "Approach nearest", step: (state, others) => approach(state, others) },
  wander: { label: "Wander", step: (state) => wander(state) },
};

export const PATTERN_ORDER = ["circle", "straight", "approach", "wander"];
