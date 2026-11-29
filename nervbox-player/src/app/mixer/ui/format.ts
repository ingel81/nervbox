/**
 * Anzeigeformate des Mixers (LCD, Lineal, Etiketten). Reine Funktionen, in Node testbar.
 */
import { TICKS, ticksPerBeat } from '../state/project.model';

const MINUS = '−';

/** Bandzeit „0:06,4“ (Minuten:Sekunden,Zehntel). */
export function formatTime(ticks: number): string {
  const tenths = Math.max(0, Math.floor((ticks / TICKS) * 10 + 1e-6));
  const min = Math.floor(tenths / 600);
  const sec = Math.floor((tenths % 600) / 10);
  return `${min}:${String(sec).padStart(2, '0')},${tenths % 10}`;
}

/** Linealbeschriftung „0:06“. */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Dauer „4,0 s“ bzw. ab einer Minute „1:05“. */
export function formatDuration(ticks: number): string {
  const sec = ticks / TICKS;
  if (sec >= 60) return formatClock(sec);
  return `${sec.toFixed(1).replace('.', ',')} s`;
}

/** Änderung mit Vorzeichen „−0,42 s“ / „+0,10 s“. */
export function formatDelta(ticks: number): string {
  const sec = ticks / TICKS;
  const abs = Math.abs(sec).toFixed(2).replace('.', ',');
  return `${sec < 0 ? MINUS : '+'}${abs} s`;
}

/** Stelle im Takt „3.2.2“ (Takt.Schlag.Teil), Teilung in Sechzehnteln. */
export function formatBars(ticks: number, bpm: number, beatsPerBar: number): string {
  const beat = ticksPerBeat(bpm);
  const total = Math.max(0, ticks) / beat;
  const bar = Math.floor(total / beatsPerBar);
  const inBar = total - bar * beatsPerBar;
  const whole = Math.floor(inBar + 1e-9);
  const sub = Math.floor((inBar - whole) * 4 + 1e-9);
  return `${bar + 1}.${whole + 1}.${sub + 1}`;
}

/** Pegel in dB „−3 dB“, „+2 dB“, „−∞“. */
export function formatDb(gain: number): string {
  if (gain <= 0.0005) return `${MINUS}∞`;
  const db = Math.round(20 * Math.log10(gain) * 2) / 2;
  if (db === 0) return '0 dB';
  const text = String(Math.abs(db)).replace('.', ',');
  return `${db < 0 ? MINUS : '+'}${text} dB`;
}

/** Pegel in Prozent „100 %“. */
export function formatPercent(gain: number): string {
  return `${Math.round(gain * 100)} %`;
}

/** Text fürs LCD: Großbuchstaben, auf `max` Zeichen gekürzt (mit …). */
export function lcdText(text: string, max = 40): string {
  const up = text.toLocaleUpperCase('de-DE');
  return up.length > max ? up.slice(0, Math.max(1, max - 1)).trimEnd() + '…' : up;
}

/** Dateigröße „11,5 MB“. */
export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}
