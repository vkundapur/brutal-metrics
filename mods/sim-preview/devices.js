// Pure logic of the Simulator tab: `simctl list devices booted -j` to picker entries, the default device, the text
// each no-picture state shows. No Herdr imports, so it runs under `node --test` (see tests/sim.test.mjs).

export const NEEDS_MAC = "Simulator needs macOS with Xcode";
export const NO_DEVICE = "No booted simulator";

export const connectingText = (name) => `Connecting to ${name}…`;

// com.apple.CoreSimulator.SimRuntime.iOS-26-0 -> iOS 26.0
export function runtimeLabel(id) {
  const rest = id.replace(/^com\.apple\.CoreSimulator\.SimRuntime\./, "");
  const [os, ...versions] = rest.split("-");
  return versions.length ? `${os} ${versions.join(".")}` : rest;
}

// The stdout of `simctl list devices booted -j` -> one entry per booted device, in runtime order.
// A runtime with an empty list yields nothing.
export function parseDevices(json) {
  const runtimes = JSON.parse(json).devices ?? {};
  return Object.entries(runtimes).flatMap(([id, devices]) => {
    const runtime = runtimeLabel(id);
    return (devices ?? [])
      .filter((d) => d.state === "Booted")
      .map((d) => ({ udid: d.udid, name: d.name, runtime, label: `${d.name} · ${runtime}` }));
  });
}

// The device to show and the text to show instead when there is none. `devices` is null when xcrun is missing or
// this is not macOS; a stale stored UDID falls back to the first booted device.
export function deviceState(devices, storedUdid) {
  if (!devices) return { device: null, text: NEEDS_MAC };
  const device = devices.find((d) => d.udid === storedUdid) ?? devices[0] ?? null;
  return { device, text: device ? null : NO_DEVICE };
}
