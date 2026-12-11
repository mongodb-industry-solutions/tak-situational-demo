// Where each simulated device starts a mission. Decided once, when the mission
// is created, and stored on it: the backend puts the device there before ATAK
// opens, and every dashboard that later joins reads the same positions.
//
// With a known command-center location the devices start there. Without one —
// a browser that has not been allowed to share its location — they start here.
const FALLBACK = { label: "Camp Pendleton", lat: 33.3772, lng: -117.5277 };
const SPREAD = { alpha: 0, bravo: 0.004 };

export function deviceStart(device, origin = null) {
  // A few hundred metres apart, or two devices on one coordinate read as one unit.
  const offset = SPREAD[device] ?? 0;
  const base = origin ?? FALLBACK;
  return {
    label: origin ? "Command center" : FALLBACK.label,
    lat: base.lat + offset,
    lng: base.lng + offset,
  };
}

export function deviceStarts(devices, origin = null) {
  return Object.fromEntries(
    devices.map((d) => {
      const { lat, lng } = deviceStart(d, origin);
      return [d, { lat, lng }];
    })
  );
}
