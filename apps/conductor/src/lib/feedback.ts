import type { CheckinResult } from "./types";

/**
 * Sound + vibration for each scan result: a conductor at a dark bus door should not have to read the screen.
 * One rising chirp = boarded; two low buzzes = stop (invalid / not verified); one mid tone = already boarded.
 */
let ctx: AudioContext | null = null;

function tone(freq: number, startMs: number, durMs: number, type: OscillatorType = "sine", gain = 0.18) {
  try {
    ctx ??= new (window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.value = gain;
    o.connect(g).connect(ctx.destination);
    const t = ctx.currentTime + startMs / 1000;
    o.start(t);
    g.gain.setTargetAtTime(0, t + durMs / 1000 - 0.03, 0.015);
    o.stop(t + durMs / 1000);
  } catch {
    /* audio blocked until the first tap — vibration and colour still work */
  }
}

export function feedback(result: CheckinResult) {
  if (result === "CHECKED_IN") {
    tone(660, 0, 90);
    tone(990, 100, 140);
    navigator.vibrate?.(60);
  } else if (result === "DUPLICATE") {
    tone(520, 0, 220, "triangle");
    navigator.vibrate?.([80, 60, 80]);
  } else {
    tone(180, 0, 200, "square", 0.12);
    tone(150, 260, 260, "square", 0.12);
    navigator.vibrate?.([200, 80, 200]);
  }
}
