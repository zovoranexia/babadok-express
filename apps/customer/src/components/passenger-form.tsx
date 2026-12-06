"use client";

import { Camera, FileImage, Loader2, Lock, TriangleAlert, UploadCloud, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { createT, earliestAcceptableExpiry, passengerIntakeSchema, type Locale } from "@babadok/shared";
import { Button } from "@/components/ui/button";
import { API_URL } from "@/lib/api";
import { ApiError, api, holdTokenFor, saveBooking } from "@/lib/bookings";
import { cn } from "@/lib/utils";

const NATIONALITIES: ReadonlyArray<[string, string]> = [
  ["IDN", "Indonesia"], ["TLS", "Timor-Leste"], ["PRT", "Portugal"], ["AUS", "Australia"], ["SGP", "Singapore"], ["MYS", "Malaysia"],
  ["PHL", "Philippines"], ["CHN", "China"], ["JPN", "Japan"], ["KOR", "South Korea"], ["IND", "India"], ["NZL", "New Zealand"],
  ["USA", "United States"], ["GBR", "United Kingdom"], ["BRA", "Brazil"], ["OTH", "Other"],
];
// "OTH" isn't a real ISO code; staff pick the real one at review. Accepted by the schema's 3-letter rule.

const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPT = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

interface Row {
  fullName: string;
  passportNumber: string;
  nationality: string;
  passportExpiry: string;
  file: File | null;
  preview: string | null;
}
type Errors = Partial<Record<"fullName" | "passportNumber" | "nationality" | "passportExpiry" | "file", string>>;

const ERR_KEY = {
  name_required: "passenger.errName",
  invalid_passport_number: "passenger.errPassport",
  passport_expires_too_soon: "passenger.errExpiry",
  invalid_nationality: "passenger.errNationality",
  invalid_date: "passenger.errExpiry",
} as const;

const input =
  "h-12 w-full rounded-xl border bg-white px-3 text-[15px] font-medium text-ink-900 outline-none transition focus:border-gold-500 focus:ring-4 focus:ring-gold-400/30";

interface Props {
  locale: Locale;
  seats: string[];
  travelDate: string;
  tripId: string;
  fromCode: string;
  toCode: string;
}

export function PassengerForm({ locale, seats, travelDate, tripId, fromCode, toCode }: Props) {
  const t = createT(locale);
  const router = useRouter();
  const schema = passengerIntakeSchema(travelDate);
  const minExpiry = earliestAcceptableExpiry(travelDate);

  const [rows, setRows] = useState<Row[]>(() => seats.map(() => ({ fullName: "", passportNumber: "", nationality: "", passportExpiry: "", file: null, preview: null })));
  const [errors, setErrors] = useState<Errors[]>(() => seats.map(() => ({})));
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [contactError, setContactError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<{ text: string; expired?: boolean } | null>(null);
  const [created, setCreated] = useState<{ ref: string; token: string; ids: Record<string, string>; uploaded: string[] } | null>(null);

  const patch = (i: number, p: Partial<Row>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...p } : x)));

  function setFile(i: number, file: File | null) {
    if (rows[i]?.preview) URL.revokeObjectURL(rows[i]!.preview!);
    if (file && (!ACCEPT.includes(file.type) || file.size > MAX_BYTES)) {
      setErrors((e) => e.map((x, j) => (j === i ? { ...x, file: t("common.error") } : x)));
      return;
    }
    setErrors((e) => e.map((x, j) => (j === i ? { ...x, file: undefined } : x)));
    patch(i, { file, preview: file && file.type.startsWith("image/") ? URL.createObjectURL(file) : null });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    let cErr: string | null = null;
    if (!email.trim() && !phone.trim()) cErr = t("booking.errContact");
    else if (email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) cErr = t("booking.errEmail");
    setContactError(cErr);

    const next: Errors[] = rows.map((r) => {
      const out: Errors = {};
      const res = schema.safeParse({ fullName: r.fullName, passportNumber: r.passportNumber, nationality: r.nationality, passportExpiry: r.passportExpiry });
      if (!res.success) {
        for (const issue of res.error.issues) {
          const field = issue.path[0] as keyof Errors;
          const key = ERR_KEY[issue.message as keyof typeof ERR_KEY];
          if (field && key && !out[field]) out[field] = t(key);
        }
      }
      if (!r.file) out.file = t("common.required");
      return out;
    });
    setErrors(next);
    if (cErr || !next.every((x) => Object.keys(x).length === 0)) return;

    const holdToken = holdTokenFor(tripId);
    if (!holdToken) {
      setFormError({ text: t("booking.holdMissing"), expired: true });
      return;
    }

    setBusy(true);
    try {
      // Create the booking once; if a photo upload fails we retry only the uploads (never a duplicate booking).
      let c = created;
      if (!c) {
        const res = await api<{ accessToken: string; booking: { reference: string; passengers: Array<{ id: string; seat: string }> } }>("/bookings", {
          method: "POST",
          body: {
            tripId, from: fromCode, to: toCode, holdToken, locale,
            contact: { ...(email.trim() ? { email: email.trim() } : {}), ...(phone.trim() ? { phone: phone.trim() } : {}) },
            passengers: rows.map((r, i) => ({ seat: seats[i], fullName: r.fullName, passportNumber: r.passportNumber, nationality: r.nationality, passportExpiry: r.passportExpiry })),
          },
        });
        saveBooking(res.booking.reference, res.accessToken);
        c = { ref: res.booking.reference, token: res.accessToken, ids: Object.fromEntries(res.booking.passengers.map((p) => [p.seat, p.id])), uploaded: [] };
        setCreated(c);
      }
      for (let i = 0; i < rows.length; i++) {
        const seat = seats[i]!;
        const file = rows[i]!.file;
        if (!file || c.uploaded.includes(seat)) continue;
        const up = await fetch(`${API_URL}/bookings/${c.ref}/passengers/${c.ids[seat]}/passport`, {
          method: "POST",
          headers: { "content-type": file.type, "x-booking-token": c.token, "x-file-name": encodeURIComponent(file.name) },
          body: file,
        });
        if (!up.ok) {
          setFormError({ text: t("passenger.uploadFailed") });
          setBusy(false);
          return;
        }
        c.uploaded.push(seat);
      }
      router.push(`/${locale}/booking/${c.ref}/pay`);
    } catch (err) {
      if (err instanceof ApiError && err.code === "HOLD_EXPIRED") setFormError({ text: t("booking.holdMissing"), expired: true });
      else if (err instanceof ApiError && err.code === "INVALID_PASSENGERS") {
        const issues = ((err.body as { issues?: Array<{ index: number; field: string; code: string }> } | null)?.issues ?? []);
        setErrors((cur) => cur.map((x, i) => {
          const o: Errors = { ...x };
          for (const is of issues.filter((q) => q.index === i)) {
            const key = ERR_KEY[is.code as keyof typeof ERR_KEY];
            if (key) o[is.field as keyof Errors] = t(key);
          }
          return o;
        }));
      } else setFormError({ text: t("common.error") });
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-6">
      {rows.map((r, i) => (
        <PassengerCard
          key={seats[i]}
          seat={seats[i]!}
          index={i}
          row={r}
          error={errors[i] ?? {}}
          minExpiry={minExpiry}
          patch={(p) => patch(i, p)}
          setFile={(f) => setFile(i, f)}
          t={t}
        />
      ))}
      <fieldset className="overflow-hidden rounded-2xl bg-white shadow-card ring-1 ring-ink-900/5">
        <legend className="sr-only">{t("booking.contactTitle")}</legend>
        <div className="bg-ink-950 px-5 py-3 font-display text-xl font-bold uppercase text-cream-50">{t("booking.contactTitle")}</div>
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <Field id="contact-email" label={t("booking.email")}>
            <input id="contact-email" type="email" inputMode="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={cn(input, contactError ? "border-crimson-500" : "border-ink-900/10")} />
          </Field>
          <Field id="contact-phone" label={t("booking.phone")} hint={t("booking.phoneHint")}>
            <input id="contact-phone" type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className={cn(input, contactError ? "border-crimson-500" : "border-ink-900/10")} />
          </Field>
          {contactError ? <p role="alert" className="text-sm font-semibold text-crimson-600 sm:col-span-2">{contactError}</p> : null}
        </div>
      </fieldset>

      <p className="flex items-center gap-2 text-sm font-medium text-ink-500">
        <Lock className="h-4 w-4 shrink-0 text-gold-600" aria-hidden />
        {t("passenger.privacy")}
      </p>

      {formError ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl bg-crimson-50 px-4 py-3 text-sm font-semibold text-crimson-700">
          <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden />
          <span>{formError.text}</span>
          {formError.expired ? (
            <Link href={`/${locale}/trips/${encodeURIComponent(tripId)}/seats?pax=${seats.length}&from=${fromCode}&to=${toCode}`} className="underline">
              {t("trip.selectSeats")}
            </Link>
          ) : null}
        </div>
      ) : null}

      <Button type="submit" size="lg" className="w-full sm:w-auto" disabled={busy}>
        {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : null}
        {busy ? t("booking.creating") : t("booking.toPayment")}
      </Button>
    </form>
  );
}

function PassengerCard({
  seat, index, row, error, minExpiry, patch, setFile, t,
}: {
  seat: string;
  index: number;
  row: Row;
  error: Errors;
  minExpiry: string;
  patch: (p: Partial<Row>) => void;
  setFile: (f: File | null) => void;
  t: ReturnType<typeof createT>;
}) {
  const uid = useId();
  const [drag, setDrag] = useState(false);
  const browse = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const bad = (k: keyof Errors) => (error[k] ? "border-crimson-500" : "border-ink-900/10");

  return (
    <fieldset className="overflow-hidden rounded-2xl bg-white shadow-card ring-1 ring-ink-900/5">
      <legend className="sr-only">{seat}</legend>
      <div className="flex items-center justify-between bg-ink-950 px-5 py-3 text-cream-50">
        <span className="font-display text-xl font-bold uppercase">
          {t("search.passengers")} {index + 1}
        </span>
        <span className="rounded-lg bg-gold-500 px-3 py-1 font-display text-lg font-extrabold text-ink-950">{seat}</span>
      </div>

      <div className="grid gap-4 p-5 sm:grid-cols-2">
        <Field id={`${uid}-name`} label={t("passenger.fullName")} error={error.fullName} className="sm:col-span-2">
          <input id={`${uid}-name`} autoComplete="name" value={row.fullName} onChange={(e) => patch({ fullName: e.target.value })} className={cn(input, bad("fullName"))} aria-invalid={!!error.fullName} />
        </Field>
        <Field id={`${uid}-pp`} label={t("passenger.passportNumber")} error={error.passportNumber}>
          <input id={`${uid}-pp`} autoCapitalize="characters" spellCheck={false} value={row.passportNumber} onChange={(e) => patch({ passportNumber: e.target.value.toUpperCase() })} className={cn(input, "tracking-widest", bad("passportNumber"))} aria-invalid={!!error.passportNumber} />
        </Field>
        <Field id={`${uid}-nat`} label={t("passenger.nationality")} error={error.nationality}>
          <select id={`${uid}-nat`} value={row.nationality} onChange={(e) => patch({ nationality: e.target.value })} className={cn(input, bad("nationality"))} aria-invalid={!!error.nationality}>
            <option value="" />
            {NATIONALITIES.map(([code, name]) => (
              <option key={code} value={code}>{name} ({code})</option>
            ))}
          </select>
        </Field>
        <Field id={`${uid}-exp`} label={t("passenger.expiry")} error={error.passportExpiry} hint={`≥ ${minExpiry}`}>
          <input id={`${uid}-exp`} type="date" value={row.passportExpiry} onChange={(e) => patch({ passportExpiry: e.target.value })} className={cn(input, bad("passportExpiry"))} aria-invalid={!!error.passportExpiry} />
        </Field>

        <div className="sm:col-span-2">
          <p className="mb-1 text-xs font-bold uppercase tracking-wider text-ink-500">{t("passenger.upload")}</p>
          <div
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); setFile(e.dataTransfer.files[0] ?? null); }}
            className={cn("flex flex-col items-center gap-3 rounded-xl border-2 border-dashed p-5 text-center transition", drag ? "border-gold-500 bg-gold-100" : error.file ? "border-crimson-500 bg-crimson-50" : "border-ink-900/20 bg-cream-50")}
          >
            {row.file ? (
              <div className="flex w-full items-center gap-3 text-left">
                {row.preview ? <img src={row.preview} alt="" className="h-16 w-24 rounded-lg object-cover ring-1 ring-ink-900/10" /> : <FileImage className="h-10 w-10 text-ink-500" aria-hidden />}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{row.file.name}</p>
                  <p className="text-xs text-ink-500">{(row.file.size / 1024).toFixed(0)} KB</p>
                </div>
                <button type="button" onClick={() => setFile(null)} aria-label="Remove" className="rounded-lg p-2 hover:bg-ink-900/5"><X className="h-4 w-4" /></button>
              </div>
            ) : (
              <>
                <UploadCloud className="h-8 w-8 text-gold-600" aria-hidden />
                <p className="text-sm font-semibold text-ink-700">{t("passenger.dragDrop")}</p>
                <div className="flex flex-wrap justify-center gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => browse.current?.click()}><FileImage className="h-4 w-4" />JPG · PNG · PDF</Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => camera.current?.click()}><Camera className="h-4 w-4" />{t("passenger.camera")}</Button>
                </div>
              </>
            )}
            <input ref={browse} type="file" accept={ACCEPT.join(",")} className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} tabIndex={-1} />
            <input ref={camera} type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} tabIndex={-1} />
          </div>
          {error.file ? <p role="alert" className="mt-1 text-sm font-semibold text-crimson-600">{error.file}</p> : null}
        </div>
      </div>
    </fieldset>
  );
}

function Field({ id, label, error, hint, className, children }: { id: string; label: string; error?: string; hint?: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 text-xs font-bold uppercase tracking-wider text-ink-500">
        <span>{label}</span>
        {hint ? <span className="font-medium normal-case tracking-normal text-ink-500/80">{hint}</span> : null}
      </label>
      {children}
      {error ? <p role="alert" className="mt-1 text-sm font-semibold text-crimson-600">{error}</p> : null}
    </div>
  );
}
