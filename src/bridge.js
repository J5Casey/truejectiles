// Hands a built VPK to Deadlock Mod Manager running on this computer.
// The manager listens on 127.0.0.1 (ports 43120-43124) for sites it trusts; this is the
// same "forge bridge" protocol DeadlockForge uses. The manager asks the user before installing.

const PORTS = [43120, 43121, 43122, 43123, 43124];
const PROTOCOL = 1;

// The first port that answers as Deadlock Mod Manager and accepts this site, or null.
// A manager that doesn't trust this site answers without CORS headers, which fetch reports
// as a network error, so it is skipped like a closed port.
export async function findManager() {
  for (const port of PORTS) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/forge/v1/ping`, { signal: AbortSignal.timeout(800) });
      if (!r.ok) continue;
      const info = await r.json();
      if (info?.app === "deadlock-mod-manager" && info?.protocol === PROTOCOL) return port;
    } catch { /* closed, or not trusting this site */ }
  }
  return null;
}

const REASONS = {
  BUSY: "the manager is still waiting on your answer to the last install",
  TOO_LARGE: "the file is too large for the manager",
  NO_WINDOW: "the manager's window isn't open",
};

export async function sendToManager(port, vpk, name) {
  const r = await fetch(`http://127.0.0.1:${port}/forge/v1/install`, {
    method: "POST",
    headers: {
      "content-type": "application/octet-stream",
      "x-forge-protocol": String(PROTOCOL),
      "x-forge-name": encodeURIComponent(name),
      "x-forge-author": encodeURIComponent("TRUEjectiles"),
    },
    body: vpk,
  });
  if (r.status === 202) return;
  const reason = (await r.json().catch(() => ({})))?.error;
  throw new Error(REASONS[reason] ?? `the manager refused it (${reason ?? r.status})`);
}
