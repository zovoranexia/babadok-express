import { recordPosition } from "./actions";
import { kv } from "./db";

/**
 * Live telematics from the phone: a GPS fix is queued every 30 s (into the same offline outbox, so a tunnel or a dead zone
 * just means the points arrive later, in order, with their original timestamps).
 *
 * Honest limit: a web app can only read GPS while it is on screen. Browsers pause geolocation in the background, so the app
 * keeps the screen awake while tracking. For uninterrupted tracking the bus's own GPS unit can feed the same endpoint.
 */
export interface TrackerState {
  running: boolean;
  error?: "denied" | "unavailable" | "timeout" | "unsupported";
  lastFixAt?: string;
  lastQueuedAt?: string;
  accuracyM?: number;
  speedKmh?: number;
  wakeLock: boolean;
}

const INTERVAL_MS = 30_000;
const MAX_FIX_AGE_MS = 90_000;

export class Tracker {
  private watchId: number | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private last: GeolocationPosition | null = null;
  private wake: WakeLockSentinel | null = null;
  private state: TrackerState = { running: false, wakeLock: false };
  private readonly onVis = () => {
    if (document.visibilityState === "visible" && this.state.running) void this.acquireWake();
  };

  constructor(
    private readonly tripId: string,
    private readonly plate: string,
    private readonly emit: (s: TrackerState) => void,
  ) {}

  private set(patch: Partial<TrackerState>) {
    this.state = { ...this.state, ...patch };
    this.emit(this.state);
  }

  async start() {
    if (this.state.running) return;
    if (!("geolocation" in navigator)) return this.set({ error: "unsupported" });
    this.set({ running: true, error: undefined });
    await kv.set("tracking", { tripId: this.tripId });

    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const first = this.last === null;
        this.last = pos;
        this.set({ lastFixAt: new Date(pos.timestamp).toISOString(), accuracyM: Math.round(pos.coords.accuracy), speedKmh: pos.coords.speed != null ? Math.round(pos.coords.speed * 3.6) : undefined, error: undefined });
        if (first) void this.queue(); // don't wait 30 s for the first point
      },
      (err) => this.set({ error: err.code === err.PERMISSION_DENIED ? "denied" : err.code === err.TIMEOUT ? "timeout" : "unavailable" }),
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 25_000 },
    );
    this.timer = setInterval(() => void this.queue(), INTERVAL_MS);
    document.addEventListener("visibilitychange", this.onVis);
    await this.acquireWake();
  }

  async stop() {
    if (this.watchId !== null) navigator.geolocation.clearWatch(this.watchId);
    if (this.timer) clearInterval(this.timer);
    document.removeEventListener("visibilitychange", this.onVis);
    this.watchId = null;
    this.timer = null;
    await this.wake?.release().catch(() => undefined);
    this.wake = null;
    await kv.del("tracking");
    this.set({ running: false, wakeLock: false });
  }

  private async queue() {
    const p = this.last;
    if (!p || Date.now() - p.timestamp > MAX_FIX_AGE_MS) return; // a stale fix would put the bus where it WAS
    await recordPosition(
      this.tripId,
      this.plate,
      { lat: p.coords.latitude, lng: p.coords.longitude, speedKmh: p.coords.speed != null ? Math.max(0, p.coords.speed * 3.6) : undefined, headingDeg: p.coords.heading != null && !Number.isNaN(p.coords.heading) ? p.coords.heading : undefined, accuracyM: p.coords.accuracy },
      new Date(p.timestamp).toISOString(),
    );
    this.set({ lastQueuedAt: new Date().toISOString() });
  }

  private async acquireWake() {
    try {
      this.wake = (await (navigator as Navigator & { wakeLock?: { request(t: "screen"): Promise<WakeLockSentinel> } }).wakeLock?.request("screen")) ?? null;
      this.set({ wakeLock: !!this.wake });
    } catch {
      this.set({ wakeLock: false });
    }
  }
}
