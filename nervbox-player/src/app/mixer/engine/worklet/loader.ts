/**
 * Lädt das AudioWorklet-Modul des Mixers (dsp.worklet.ts) in einen Audio-Kontext.
 *
 * AudioWorklets gibt es nur in sicherem Kontext (HTTPS oder localhost). Fehlen sie, bleiben
 * Tonhöhe, Autotune und Roboter ohne Wirkung (das Signal läuft unverändert durch) und die
 * Oberfläche sagt es an – alles andere funktioniert weiter.
 */

let cachedUrl: URL | string | null = null;

/**
 * Adresse des gebündelten Worklet-Moduls.
 *
 * Der Angular-Builder bündelt eigene Einstiege nur für das Muster
 * `new Worker(new URL('./datei', import.meta.url))` und ersetzt dabei die Adresse durch die der
 * fertigen Datei. Für AudioWorklets gibt es kein eigenes Muster. Deshalb steht hier genau dieser
 * Ausdruck, während `Worker` für einen Augenblick durch eine Attrappe ersetzt ist, die nur die
 * Adresse festhält: Es entsteht kein Worker, aber wir kennen die Adresse der gebündelten Datei.
 */
function moduleUrl(): URL | string {
  if (cachedUrl) return cachedUrl;
  const scope = globalThis as unknown as { Worker: unknown };
  const real = scope.Worker;
  let captured: URL | string | null = null;
  scope.Worker = class {
    constructor(url: URL | string) {
      captured = url;
    }
  };
  try {
    new Worker(new URL('./dsp.worklet', import.meta.url), { type: 'module' });
  } finally {
    scope.Worker = real;
  }
  if (!captured) throw new Error('Adresse des Worklet-Moduls nicht ermittelbar');
  cachedUrl = captured;
  return captured;
}

const loading = new WeakMap<BaseAudioContext, Promise<boolean>>();
const ready = new WeakSet<BaseAudioContext>();

/** Unterstützt dieser Kontext AudioWorklets? (nur in sicherem Kontext) */
export function workletsSupported(ctx: BaseAudioContext): boolean {
  return typeof AudioWorkletNode !== 'undefined' && !!ctx.audioWorklet;
}

/** Sind die Prozessoren in diesem Kontext schon geladen? */
export function workletsReady(ctx: BaseAudioContext): boolean {
  return ready.has(ctx);
}

/**
 * Modul in den Kontext laden (einmal je Kontext). Liefert false, wenn es nicht geht – der
 * Aufrufer kann dann ohne die Worklet-Effekte weiterarbeiten.
 */
export function loadWorklets(ctx: BaseAudioContext): Promise<boolean> {
  const running = loading.get(ctx);
  if (running) return running;
  const p = (async (): Promise<boolean> => {
    if (!workletsSupported(ctx)) return false;
    try {
      await ctx.audioWorklet.addModule(moduleUrl());
      ready.add(ctx);
      return true;
    } catch (err) {
      console.warn('[Mixer] AudioWorklet lässt sich nicht laden:', err);
      return false;
    }
  })();
  loading.set(ctx, p);
  return p;
}
