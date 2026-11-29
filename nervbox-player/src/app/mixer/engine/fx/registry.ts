/**
 * Welche Fabrik baut welches Effektmodul. `speed` und `reverse` fehlen hier absichtlich: Sie
 * wirken an der Quelle des Clips (Abspielrate, umgedrehter Puffer), nicht als Knoten in der Kette.
 */
import type { FxType } from '../../state/project.model';
import { delayFx, phoneFx, reverbFx } from './box-fx';
import type { FxFactory } from './fx-node';
import { chorusFx, compFx, distFx, eq3Fx, filterFx } from './native-fx';
import { autotuneFx, pitchFx, robotFx } from './worklet-fx';

/** Effektarten, die an der Quelle wirken und deshalb keine Knoten haben. */
export const SOURCE_FX: readonly FxType[] = ['speed', 'reverse'];

export const FX_FACTORIES: Partial<Record<FxType, FxFactory>> = {
  delay: delayFx,
  reverb: reverbFx,
  phone: phoneFx,
  filter: filterFx,
  eq3: eq3Fx,
  dist: distFx,
  chorus: chorusFx,
  comp: compFx,
  pitch: pitchFx,
  autotune: autotuneFx,
  robot: robotFx,
};

/** Effektarten, die als AudioWorklet laufen (brauchen das geladene Modul, siehe worklet/loader). */
export const WORKLET_FX: readonly FxType[] = ['pitch', 'autotune', 'robot'];

/** Alle Effektarten, die als Knoten in einer Kette stehen können. */
const NODE_FX: readonly FxType[] = [
  'phone',
  'filter',
  'eq3',
  'delay',
  'reverb',
  'dist',
  'chorus',
  'pitch',
  'comp',
  'robot',
  'autotune',
];

/**
 * Effektarten, für die es (noch) keine Fabrik gibt. Solche Module werden in der Kette
 * übersprungen (Signal läuft unverändert durch). Muss leer sein, bevor die Engine fertig ist –
 * Tests geben die Liste aus, damit die Lücke sichtbar bleibt.
 */
export function missingFactories(): FxType[] {
  return NODE_FX.filter((t) => !FX_FACTORIES[t]);
}
