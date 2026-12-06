"use client";

/** Calls the API through the same-origin proxy (the staff token rides in an httpOnly cookie the page can't read). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    readonly body: Record<string, unknown> | null,
  ) {
    super(code ?? `HTTP ${status}`);
  }
}

export async function call<T>(path: string, opts: { method?: "GET" | "POST" | "PUT"; json?: unknown; raw?: BodyInit; contentType?: string } = {}): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    method: opts.method ?? "GET",
    headers: { ...(opts.json !== undefined ? { "content-type": "application/json" } : opts.contentType ? { "content-type": opts.contentType } : {}) },
    body: opts.json !== undefined ? JSON.stringify(opts.json) : opts.raw,
    cache: "no-store",
  });
  if (res.status === 401 && typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
    window.location.href = "/login";
    throw new ApiError(401, "UNAUTHENTICATED", null);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    const inner = (body?.message && typeof body.message === "object" ? (body.message as Record<string, unknown>) : body) ?? null;
    throw new ApiError(res.status, (inner?.code as string | undefined) ?? (body?.code as string | undefined), inner);
  }
  return (await res.json()) as T;
}

/** Download a file through the proxy (exports, PDFs), keeping the server's file name. */
export async function download(path: string, fallbackName: string): Promise<void> {
  const res = await fetch(`/api/${path}`, { cache: "no-store" });
  if (!res.ok) throw new ApiError(res.status, undefined, null);
  const name = /filename="?([^"]+)"?/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function openPdf(path: string): Promise<void> {
  const res = await fetch(`/api/${path}`, { cache: "no-store" });
  if (!res.ok) throw new ApiError(res.status, undefined, null);
  window.open(URL.createObjectURL(await res.blob()), "_blank", "noopener");
}

/** Human wording for API error codes that staff can act on. */
export function explain(e: unknown): string {
  if (!(e instanceof ApiError)) return "Something went wrong. Please try again.";
  const b = e.body ?? {};
  switch (e.code) {
    case "BUS_CONFLICT": return `${b.plate ?? "That bus"} is already on an overlapping trip (${String(b.departsAt ?? "").slice(0, 16).replace("T", " ")} UTC) and needs 2 h turnaround.`;
    case "CREW_CONFLICT": return `${b.name ?? "That person"} (${String(b.role ?? "").toLowerCase()}) is already on an overlapping trip — crew need 8 h rest between trips.`;
    case "BUS_CLASS_MISMATCH": return `${b.plate} is the wrong class — this trip needs ${String(b.need).toLowerCase()}.`;
    case "BUS_INACTIVE": return `${b.plate} is out of service.`;
    case "CREW_INACTIVE": return `${b.name} is not active.`;
    case "BAD_CREW_ROLE": return "That person can't fill this role.";
    case "NO_DOCUMENT": return "There is no passport image to verify yet.";
    case "REASON_REQUIRED": return "A reason is required to reject a passport.";
    case "SEAT_HELD": return `Seat ${b.seat} is being held by someone else.`;
    case "SEAT_SOLD": return `Seat ${b.seat} was just sold.`;
    case "HOLD_EXPIRED": return "The seat hold expired — please select the seats again.";
    case "INVALID_PASSENGERS": return "Check the passenger details — see the highlighted fields.";
    case "FORBIDDEN": return "Your role doesn't allow this.";
    case "NOT_RETRYABLE": return "That message can't be retried (it is already queued, or its recipient was erased by the retention policy).";
    case "NOT_CANCELLABLE": return "That message is no longer waiting in the queue.";
    case "FX_OUT_OF_RANGE": return "The rate must be between 1,000 and 100,000 IDR per USD.";
    case "FX_FAR_FROM_MARKET": return `That is ${b.deviationPct}% away from the market rate (${Number(b.market).toLocaleString("en-US")}). Tick the box to confirm it is intended.`;
    case "BAD_BODY": return "Please enter a valid number.";
    case "UNSUPPORTED_FILE_TYPE": return "Only JPEG, PNG, WebP or PDF files are accepted.";
    case "BAD_FILE_SIZE": return "That file is empty or larger than 10 MB.";
    case "BUFFER_OUT_OF_RANGE": return "Border time must be between 0 and 360 minutes.";
    case "LEG_OUT_OF_RANGE": return "Leg time must be between 5 and 1500 minutes.";
    case "FARE_OUT_OF_RANGE": return "Fares must be between $5 and $500.";
    case "TRIPS_HAVE_BOOKINGS": return `That would remove ${b.count} trip${Number(b.count) === 1 ? "" : "s"} that already ${Number(b.count) === 1 ? "has" : "have"} live bookings${Array.isArray(b.trips) && b.trips[0] ? ` (e.g. ${String(b.trips[0])})` : ""}. Move or cancel those bookings first, or choose a later start date.`;
    case "DUPLICATE_DEPARTURE": return `There is already a ${b.time ?? ""} departure in that direction on overlapping days.`;
    case "BAD_TIME": return "Enter the departure time as HH:MM, for example 07:30.";
    case "NO_WEEKDAYS": return "Pick at least one day of the week.";
    case "UNKNOWN_BUS": return "That bus does not exist.";
    case "DATE_IN_PAST": return "The date can't be in the past.";
    case "BAD_DATE": return "That date is not valid.";
    case "DATE_OUT_OF_RANGE": return `That departure already ends on ${b.validTo}. Choose an earlier date.`;
    case "NOT_A_SERVICE_DAY": return `This departure does not run on ${b.date}, so there is nothing to cancel.`;
    case "NO_CHANGE": return "Nothing was changed.";
    case "TEMPLATE_ENDED": return "That departure has already ended.";
    case "UNKNOWN_TEMPLATE": return "That departure no longer exists. Refresh the page.";
    case "CREW_EXISTS": return `${b.name ?? "That person"} is already on the list in this role.`;
    case "CREW_HAS_TRIPS": return `${b.name} is still assigned to ${b.trips} upcoming trip${Number(b.trips) === 1 ? "" : "s"}. Reassign ${Number(b.trips) === 1 ? "it" : "them"} in Schedules & crew first.`;
    case "BAD_NAME": return "Enter a name between 2 and 80 characters.";
    case "BAD_PLATE": return "Enter a plate of 2–12 letters, numbers, spaces or dashes, for example BDK-04.";
    case "PLATE_TAKEN": return `${b.plate ?? "That plate"} is already used by another bus.`;
    case "GPS_TAKEN": return "That GPS device is already fitted to another bus.";
    case "BUS_IN_USE": return `${b.plate} is still the default coach of ${b.defaults} departure${Number(b.defaults) === 1 ? "" : "s"} and on ${b.trips} upcoming trip${Number(b.trips) === 1 ? "" : "s"}. Move them to another coach first (Timetable, Schedules & crew).`;
    case "UNKNOWN_LOGIN": return "That login does not exist or is not a conductor-app account.";
    case "LOGIN_TAKEN": return "That login is already linked to someone else.";
    case "UNKNOWN_CREW": return "That person no longer exists. Refresh the page.";
    case "TOO_MANY_ATTEMPTS": return "Too many attempts. Please wait a few minutes.";
    case "INVALID_CREDENTIALS": return "Email or password is incorrect.";
    case "API_UNREACHABLE": return "The server can't be reached right now.";
    default: return e.status === 403 ? "Your role doesn't allow this." : "Something went wrong. Please try again.";
  }
}
