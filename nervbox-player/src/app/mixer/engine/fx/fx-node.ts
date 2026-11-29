/**
 * Gemeinsame Form aller Effektmodule im Graphen. Jedes Modul ist ein kleines Teilnetz mit einem
 * Eingang und einem Ausgang; dieselbe Fabrik baut es im Live- und im Offline-Kontext.
 */
import type { FxModule } from '../../state/project.model';

/** Zeitkonstante, mit der Parameter auf neue Werte gleiten (kein Knacken beim Drehen). */
export const FX_SMOOTH_SEC = 0.02;

/** Was eine Fabrik aus der Umgebung braucht. */
export interface FxEnv {
  ctx: BaseAudioContext;
  /** Impulsantwort des Halls für diese Größe (0 Raum · 1 Halle = Box · 2 Dom) */
  reverbImpulse(size: number): AudioBuffer;
}

export interface FxNode {
  readonly input: AudioNode;
  readonly output: AudioNode;
  /** Parameter live übernehmen (gleitend). */
  set(p: Record<string, number>): void;
  /** So lange klingt das Modul nach, nachdem der Eingang verstummt ist (Sekunden). */
  tail(p: Record<string, number>): number;
  /** Nur Kompressor: aktuelle Pegelminderung in dB (≤ 0) für die Anzeige „Drückt“. */
  reduction?(): number;
  /** Alles trennen. */
  dispose(): void;
}

export type FxFactory = (env: FxEnv, m: FxModule) => FxNode;

/** Parameter gleitend setzen; im noch nicht gestarteten Kontext sofort. */
export function glide(param: AudioParam, value: number, ctx: BaseAudioContext): void {
  if (ctx.currentTime === 0) param.value = value;
  else param.setTargetAtTime(value, ctx.currentTime, FX_SMOOTH_SEC);
}

/** Knoten trennen, Fehler (schon getrennt) ignorieren. */
export function disconnectAll(nodes: readonly AudioNode[]): void {
  for (const n of nodes) {
    try {
      n.disconnect();
    } catch {
      // schon getrennt
    }
  }
}

/** Mono-Summe (wie im Backend: Telefon und Hall-Send arbeiten in Mono). */
export function monoGain(ctx: BaseAudioContext, gain = 1): GainNode {
  return new GainNode(ctx, {
    gain,
    channelCount: 1,
    channelCountMode: 'explicit',
    channelInterpretation: 'speakers',
  });
}
