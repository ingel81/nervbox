/**
 * Beat-Generator: aus Stil, zwei Würfeln, Länge und Wildheit wird ein Plan – Spuren mit Noten,
 * jede Note mit Klang, Einsatz, Pegel und Tonhöhe. Den Plan legt `place.ts` als ganz normale
 * Clips aufs Band.
 *
 * Reine Rechnung: dieselben Angaben ergeben immer denselben Beat. In Node testbar.
 */
import { gainToFader } from '../state/project.model';
import { Score, unit } from './score';
import type { BeatParams, LaneFx, LaneId } from './score';
import type { BeatSound } from './sounds';
import { BEAT_STYLES, beatStyle } from './styles';
import type { BeatStyle } from './styles';

/** Längen, die der Generator anbietet (Takte) */
export const BEAT_BARS: readonly number[] = [4, 8, 16];
/** Wildheit in der Grundstellung */
export const BEAT_WILD_DEFAULT = 0.46;

export interface BeatNote {
  /** stabile Kennung innerhalb der Spur (bleibt, solange die Note an ihrer Stelle bleibt) */
  key: string;
  /** Einsatz in Schlägen (Vierteln) ab Blockanfang */
  at: number;
  sound: BeatSound;
  /** Clip-Pegel, linear */
  gain: number;
  /** Halbtöne über/unter dem Klang */
  semis: number;
  /** Höchstdauer in Schlägen; 0 = bis zur nächsten Note der Spur bzw. bis der Klang ausklingt */
  hold: number;
  /** rückwärts; der Anschlag sitzt dann am Ende der Dauer */
  reverse: boolean;
  /** vorwärts, aber vom Ende her gelegt: der Schluss des Klangs sitzt am Ende der Dauer */
  ending: boolean;
  /** Blenden als Anteil der Clip-Länge */
  fadeIn: number;
  fadeOut: number;
}

export interface BeatLane {
  id: LaneId;
  name: string;
  /** Faderstellung 0…1 */
  level: number;
  pan: number;
  fx: LaneFx[];
  notes: BeatNote[];
}

export interface BeatPlan {
  style: string;
  label: string;
  /** Name des gewürfelten Kits (leer, wenn der Stil keine Kits kennt) */
  kit: string;
  /** Länge in Takten und Schlägen des Projekts */
  bars: number;
  beats: number;
  lanes: BeatLane[];
}

/** Wie das Tempo eines Beats zustande kommt */
export interface BeatTempo {
  /** Tempo des Projekts, wenn der Beat liegt */
  bpm: number;
  /**
   * So viel schneller als das Projekt-Raster spielt der Stil: 1 = normal, 2 = doppelt (zwei
   * Stil-Takte je Projekt-Takt), 0,5 = halb. Nur ≠ 1, wenn das Tempo des Projekts feststeht und
   * weit neben dem des Stils liegt.
   */
  speed: number;
  /** das Projekt-Tempo wurde beibehalten */
  kept: boolean;
}

/**
 * Gesamtpegel des Beats in dB: Die Stile nennen ihre Spurpegel relativ zueinander, dieser Wert
 * schiebt die ganze Mischung dorthin, wo der Summen-Limiter die lautesten Schläge gerade eben
 * anfasst – laut genug neben den Pads, ohne zu pumpen (gemessen am gerenderten Mix).
 */
const MIX_DB = -1;

/** Wie stark die Anschläge einer Spur von Schlag zu Schlag schwanken (von Hand gespielt) */
const HUMAN: Record<LaneId, number> = {
  kick: 0.05,
  snare: 0.08,
  hat: 0.2,
  perc: 0.16,
  bass: 0.06,
  lead: 0,
  fx: 0,
};

/**
 * Tempo für einen Stil. Ist das Tempo des Projekts frei (`locked` false), gilt das des Stils.
 * Steht es fest (es liegen schon Instrumente im Takt auf dem Band), bleibt es – und der Stil wird
 * notfalls doppelt oder halb so schnell gespielt, damit er sich noch nach sich selbst anhört.
 */
export function beatTempo(style: BeatStyle, projectBpm: number, locked: boolean): BeatTempo {
  if (!locked) return { bpm: style.bpm, speed: 1, kept: false };
  let best = 1;
  let bestDist = Infinity;
  for (const speed of [1, 2, 0.5]) {
    const dist = Math.abs(Math.log((projectBpm * speed) / style.bpm));
    if (dist < bestDist - 1e-9) {
      best = speed;
      bestDist = dist;
    }
  }
  return { bpm: projectBpm, speed: best, kept: true };
}

/**
 * Den Beat bauen. `tempo` sagt, in welchem Tempo er liegen wird (Vorgabe: Tempo des Stils).
 * Unbekannter Stil: der erste der Liste.
 */
export function generateBeat(params: BeatParams, tempo?: BeatTempo): BeatPlan {
  const style = beatStyle(params.style) ?? BEAT_STYLES[0];
  const speed = tempo?.speed ?? 1;
  const bars = Math.max(1, Math.round(params.bars));
  // so viele Takte spielt der Stil in seinem eigenen Zeitmaß (mindestens zwei)
  const styleBars = Math.max(2, Math.round(bars * speed));
  const score = new Score({ ...params, bars: styleBars }, (tempo?.bpm ?? style.bpm) * speed);
  style.build(score);

  const lanes: BeatLane[] = [];
  for (const { def, notes } of score.result()) {
    const out: BeatNote[] = [];
    for (const n of notes) {
      const human = 1 + (unit(params.seed, `human.${def.id}.${n.key}`) - 0.5) * HUMAN[def.id];
      const gain = n.sound.gain * Math.pow(n.vel, 1.5) * human;
      const at = (n.bar * 16 + score.time(n.step)) / 4 / speed;
      if (at >= bars * 4) continue;
      out.push({
        key: n.key,
        at,
        sound: n.sound,
        gain: Math.round(Math.max(0.05, Math.min(2, gain)) * 100) / 100,
        semis: n.semis,
        hold: n.hold / 4 / speed,
        reverse: n.reverse,
        ending: n.ending,
        fadeIn: n.fadeIn,
        fadeOut: n.fadeOut,
      });
    }
    if (out.length === 0) continue;
    out.sort((a, b) => a.at - b.at);
    lanes.push({
      id: def.id,
      name: def.name,
      level:
        Math.round(gainToFader(Math.pow(10, (def.db + style.trim + MIX_DB) / 20)) * 1000) / 1000,
      pan: def.pan,
      fx: def.fx,
      notes: out,
    });
  }
  return { style: style.id, label: style.label, kit: score.kitName, bars, beats: bars * 4, lanes };
}

/**
 * Alle Klänge, die ein Beat mit diesen Würfeln brauchen kann – egal wie wild und wie lang. Die
 * Oberfläche lädt sie einmal vorab; danach wirken Wildheit und Länge ohne Wartezeit.
 */
export function beatSounds(params: BeatParams, tempo?: BeatTempo): BeatSound[] {
  const seen = new Map<string, BeatSound>();
  for (const wild of [0, 0.3, 0.6, 1]) {
    for (const lane of generateBeat({ ...params, wild, bars: 16 }, tempo).lanes) {
      for (const n of lane.notes) seen.set(n.sound.path, n.sound);
    }
  }
  return [...seen.values()];
}
