import { tagToneStyle } from '../../shared/tag-tone';
import type { SourceRef } from '../state/project.model';

/** Gummifarben für Quellen ohne Tag-Farbe (Palette des Nacht-Kits) */
const TONE = {
  /** Mikrofonaufnahme: CABD-Rot */
  rec: '#93271F',
  /** importierte Datei: Putty */
  file: '#AA9D7C',
  drums: '#443E37',
  bass: '#43586E',
  synth: '#22635F',
  /** Beat-Kit (eigene Synthese): Moosgrün */
  beatkit: '#4D5D2A',
  acoustic: '#7A5230',
  bassReal: '#4A5A7A',
} as const;

/**
 * Inline-Style mit den Tastenfarben (`--nk-key-*`) für eine Quelle – Pad in der Schublade und
 * Clip auf dem Band tragen dieselbe Farbe: Pads die ihres ersten Tags, Aufnahmen Rot,
 * Instrumente je Gruppe.
 */
export function toneOf(ref: SourceRef | undefined): string {
  if (!ref) return tagToneStyle(null);
  if (ref.kind === 'pad') return tagToneStyle(ref.color ?? null);
  if (ref.kind === 'blob') return tagToneStyle(ref.origin === 'rec' ? TONE.rec : TONE.file);
  const group = ref.path.split('/')[0];
  return tagToneStyle(
    group === 'bass'
      ? TONE.bass
      : group === 'synth'
        ? TONE.synth
        : group === 'beatkit'
          ? TONE.beatkit
          : group === 'acoustic'
            ? TONE.acoustic
            : group === 'bass-real'
              ? TONE.bassReal
              : TONE.drums,
  );
}
