/**
 * Nachklang der Effektmodule als reine Rechnung (ohne Audio-Knoten): Daraus ergibt sich, wie viel
 * länger als der letzte Clip der Export sein muss und wann das Band von selbst anhält.
 * Die Werte entsprechen `FxNode.tail()` der jeweiligen Fabrik.
 */
import { FX, REVERB_ROOMS } from '../../../core/audio/sound-fx';
import type { FxModule } from '../../state/project.model';

/** Zusatz je Echo-Runde, den der Browser für die Rückkopplung braucht (128 Samples, großzügig) */
const LOOP_BLOCK_SEC = 0.003;

/** Verzögerung von Tonhöhe und Autotune (GrainShifter: mittlerer Leseabstand), in Sekunden */
export const SHIFT_LATENCY_SEC = 0.021;

/** Nachklang des Echos, bis die Wiederholungen unter −60 dB liegen (höchstens 12 s). */
export function echoTail(time: number, feedback: number): number {
  if (feedback <= 0.001) return time;
  const repeats = Math.ceil(Math.log(0.001) / Math.log(Math.min(0.95, feedback)));
  return Math.min(12, (time + LOOP_BLOCK_SEC) * (repeats + 1));
}

/**
 * Verzögerung, die ein Modul dem Signal mitgibt. Nur die Tonhöhen-Effekte haben eine (sie lesen
 * aus einem Ringpuffer), und nur, wenn ihr Worklet wirklich arbeitet (`worklets`) – sonst steckt
 * an der Stelle eine Durchleitung. Der Roboter ist eine Filterbank ohne Verzögerung.
 */
export function moduleLatencySec(m: FxModule, worklets: boolean): number {
  if (!m.on || !worklets) return 0;
  return m.type === 'pitch' || m.type === 'autotune' ? SHIFT_LATENCY_SEC : 0;
}

/** Verzögerung einer Kette (Module in Reihe addieren sich). */
export function chainLatencySec(modules: readonly FxModule[], worklets: boolean): number {
  let sum = 0;
  for (const m of modules) sum += moduleLatencySec(m, worklets);
  return sum;
}

/** Nachklang eines Moduls in Sekunden (0 bei ausgeschalteten und bei Quell-Effekten). */
export function moduleTailSec(m: FxModule): number {
  if (!m.on) return 0;
  switch (m.type) {
    case 'delay':
      return echoTail(m.p['time'] ?? FX.echoDelaySec, m.p['fb'] ?? FX.echoFeedback);
    case 'reverb': {
      const size = Math.max(0, Math.min(REVERB_ROOMS.length - 1, Math.round(m.p['size'] ?? 1)));
      return REVERB_ROOMS[size].tailSec;
    }
    case 'phone':
      return 0.02;
    case 'filter':
    case 'eq3':
    case 'dist':
      return 0.05;
    case 'chorus':
      return 0.06;
    case 'comp':
    case 'robot':
      return 0.15;
    case 'pitch':
    case 'autotune':
      return 0.051;
    default:
      return 0;
  }
}

/** Nachklang einer Kette (Module in Reihe: die Fahnen addieren sich). */
export function chainTail(modules: readonly FxModule[]): number {
  let sum = 0;
  for (const m of modules) sum += moduleTailSec(m);
  return sum;
}
