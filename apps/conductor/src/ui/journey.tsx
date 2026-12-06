import { busStageIndex, reconcile } from "@babadok/shared";
import { useState } from "react";
import { useApp } from "../app/context";
import { recordCheckpoint } from "../lib/actions";
import { cn } from "../lib/util";
import type { ViewPassenger } from "../lib/view";
import type { ConsoleData } from "./console";

/**
 * The border journey. The bus moves through four stages per direction; at every stage the app answers "is everyone who
 * boarded accounted for?". A passenger is either at the stage, or explicitly marked HELD AT CUSTOMS — nobody can silently
 * be left behind at a border post. People who never boarded are marked NO-SHOW.
 */
export function Journey({ data }: { data: ConsoleData }) {
  const { t, bump } = useApp();
  const { trip } = data.manifest;
  const stages = trip.stages;
  const busStage = busStageIndex(data.view);
  const next = busStage + 1;
  const [confirm, setConfirm] = useState<number | null>(null);
  const rec = reconcile(data.view, Math.max(busStage, 0));
  const onBoard = data.view.filter((p) => p.journey.boarded && !p.journey.noShow);

  const mark = async (stage: string, people: ViewPassenger[]) => {
    await recordCheckpoint(trip.id, stage, people.map((p) => p.id));
    await data.reload();
    bump();
  };

  /** Advance the bus to a stage: everyone on board who isn't held and is behind it. */
  const advance = async (idx: number) => {
    const behind = onBoard.filter((p) => !p.journey.held && p.journey.stageIndex < idx);
    await mark(stages[idx]!, behind);
    setConfirm(null);
  };

  const stageName = (i: number) => t(`conductor.stage.${stages[i]}` as never);
  // Who is behind the CURRENT bus stage (they missed it) — only meaningful once the bus has reached one.
  const unaccounted = busStage >= 0 ? rec.unaccounted : [];
  const held = rec.held;

  return (
    <div className="space-y-4 p-3">
      <h2 className="text-lg font-extrabold uppercase text-ink-950">{t("conductor.journeyTitle")}</h2>

      <ol className="space-y-2">
        {stages.map((s, i) => {
          const done = i <= busStage;
          const isNext = i === next;
          const count = data.view.filter((p) => p.journey.boarded && !p.journey.noShow && !p.journey.held && p.journey.stageIndex >= i).length;
          return (
            <li key={s} className={cn("rounded-xl p-3 ring-1", done ? "bg-emerald-50 ring-emerald-200" : isNext ? "bg-white ring-2 ring-flame-500" : "bg-ink-100/60 ring-ink-900/5")}>
              <div className="flex items-center gap-3">
                <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-full text-sm font-black", done ? "bg-emerald-600 text-white" : isNext ? "bg-flame-500 text-ink-950" : "bg-ink-300 text-white")}>{done ? "✓" : i + 1}</span>
                <p className={cn("min-w-0 flex-1 text-sm font-bold", !done && !isNext && "text-ink-500")}>{stageName(i)}</p>
                {done ? <span className="text-xs font-extrabold tabular-nums text-emerald-800">{count}/{onBoard.length}</span> : null}
              </div>
              {isNext ? (
                confirm === i ? (
                  <div className="mt-3 space-y-2">
                    <p className="text-sm font-semibold">{t("conductor.confirmStage", { stage: stageName(i) })}</p>
                    {i > 0 && unaccounted.length > 0 ? <p role="alert" className="rounded-lg bg-orange-100 p-2 text-sm font-bold text-orange-800">{t("conductor.unaccountedWarn", { count: unaccounted.length })}</p> : null}
                    <div className="flex gap-2">
                      <button onClick={() => void advance(i)} className="h-12 flex-1 rounded-xl bg-emerald-600 text-sm font-extrabold uppercase text-white">{t("common.confirm")}</button>
                      <button onClick={() => setConfirm(null)} className="h-12 flex-1 rounded-xl bg-white text-sm font-bold ring-1 ring-ink-900/15">{t("common.cancel")}</button>
                    </div>
                  </div>
                ) : (
                  <button onClick={() => setConfirm(i)} disabled={onBoard.length === 0} className="mt-3 h-12 w-full rounded-xl bg-flame-500 text-sm font-extrabold uppercase text-ink-950 disabled:opacity-40">{t("conductor.markAll")}</button>
                )
              ) : null}
            </li>
          );
        })}
      </ol>

      {/* ── reconciliation ── */}
      <section aria-label="reconciliation" className="space-y-3">
        {unaccounted.length === 0 && held.length === 0 && rec.notBoarded.length === 0 ? <p className="rounded-xl bg-emerald-50 p-3 text-center text-sm font-bold text-emerald-800">{t("conductor.allAccounted")}</p> : null}

        {unaccounted.length > 0 ? (
          <List title={`${t("conductor.unaccounted")} (${unaccounted.length})`} tone="red">
            {unaccounted.map((p) => (
              <Row key={p.id} p={p}>
                <Btn onClick={() => void mark(stages[busStage]!, [p])} tone="green">{t("conductor.markCleared")}</Btn>
                <Btn onClick={() => void mark("HELD_AT_CUSTOMS", [p])} tone="orange">{t("conductor.markHeld")}</Btn>
              </Row>
            ))}
          </List>
        ) : null}

        {held.length > 0 ? (
          <List title={`${t("conductor.held")} (${held.length})`} tone="orange">
            {held.map((p) => (
              <Row key={p.id} p={p}>
                <Btn onClick={() => void mark(stages[Math.max(busStage, 0)]!, [p])} tone="green">{t("conductor.markCleared")}</Btn>
              </Row>
            ))}
          </List>
        ) : null}

        {rec.notBoarded.length > 0 ? (
          <List title={`${t("conductor.notBoarded")} (${rec.notBoarded.length})`} tone="gray">
            {rec.notBoarded.map((p) => (
              <Row key={p.id} p={p}>
                <Btn onClick={() => void mark("NO_SHOW", [p])} tone="red">{t("conductor.markNoShow")}</Btn>
              </Row>
            ))}
          </List>
        ) : null}

        {rec.noShow.length > 0 ? <List title={`${t("conductor.noShow")} (${rec.noShow.length})`} tone="gray">{rec.noShow.map((p) => <Row key={p.id} p={p} />)}</List> : null}
      </section>
    </div>
  );
}

const TONES = { red: "border-danger-600 bg-danger-50", orange: "border-orange-500 bg-orange-50", gray: "border-ink-300 bg-white" } as const;
function List({ title, tone, children }: { title: string; tone: keyof typeof TONES; children: React.ReactNode }) {
  return (
    <div className={cn("overflow-hidden rounded-xl border-l-4 ring-1 ring-ink-900/5", TONES[tone])}>
      <h3 className="px-3 pt-3 text-xs font-extrabold uppercase tracking-wider">{title}</h3>
      <ul className="divide-y divide-ink-900/5 p-1">{children}</ul>
    </div>
  );
}
function Row({ p, children }: { p: ViewPassenger; children?: React.ReactNode }) {
  return (
    <li className="flex items-center gap-2 p-2">
      <span className="grid h-9 w-10 shrink-0 place-items-center rounded-lg bg-ink-900 text-sm font-black text-flame-400">{p.seat}</span>
      <p className="min-w-0 flex-1 truncate text-sm font-bold">{p.name}</p>
      <div className="flex gap-1.5">{children}</div>
    </li>
  );
}
const BTN = { green: "bg-emerald-600 text-white", orange: "bg-orange-500 text-white", red: "bg-danger-600 text-white" } as const;
function Btn({ tone, onClick, children }: { tone: keyof typeof BTN; onClick: () => void; children: React.ReactNode }) {
  return <button onClick={onClick} className={cn("h-10 rounded-lg px-3 text-xs font-extrabold uppercase", BTN[tone])}>{children}</button>;
}
