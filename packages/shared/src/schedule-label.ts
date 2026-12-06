/**
 * The departure time(s) as running text on the marketing pages ("around {time}"), taken from the timetable so it stays
 * true when the timetable is edited. The same on both sides -> "07:00" (or "07:00 / 13:00" with two a day); different
 * on each side -> "Kupang 07:00 · Dili 08:00". Indonesian writes the clock with a dot ("07.00").
 */
export function departureTimeLabel(times: { ID_TO_TL: readonly string[]; TL_TO_ID: readonly string[] }, locale: string): string {
  const fmt = (list: readonly string[]) => list.map((t) => (locale === "id" ? t.replace(":", ".") : t)).join(" / ");
  const same = times.ID_TO_TL.length === times.TL_TO_ID.length && times.ID_TO_TL.every((t, i) => t === times.TL_TO_ID[i]);
  return same || times.TL_TO_ID.length === 0 ? fmt(times.ID_TO_TL) : `Kupang ${fmt(times.ID_TO_TL)} · Dili ${fmt(times.TL_TO_ID)}`;
}