/**
 * Panorama-Gesetz des Mixers. Jede Spur ist ab dem Fader zweikanalig; das Panorama ist eine
 * Balance mit gleichbleibender Leistung:
 *
 *   links  = √2 · cos((pan + 1) · π/4)
 *   rechts = √2 · sin((pan + 1) · π/4)
 *
 * - Mitte (pan 0): beide Seiten unverändert (1,0). Ein Pad klingt im Mixer damit so laut wie auf
 *   der Nervbox – der StereoPannerNode von Web Audio wäre in der Mitte 3 dB leiser.
 * - Ganz zur Seite: Gegenseite stumm, die eigene Seite +3 dB. Die Lautheit bleibt beim Drehen
 *   gleich (links² + rechts² = 2), und es wird nichts von der Gegenseite herübergefaltet.
 * - Gilt gleich für Mono- und Stereo-Signale. Ein Stereo-Effekt (Hall) ändert deshalb den Pegel
 *   des trockenen Anteils nicht.
 */
export function panGains(pan: number): { left: number; right: number } {
  const p = Math.max(-1, Math.min(1, Number.isFinite(pan) ? pan : 0));
  if (p === 0) return { left: 1, right: 1 };
  if (p === -1) return { left: Math.SQRT2, right: 0 };
  if (p === 1) return { left: 0, right: Math.SQRT2 };
  const a = ((p + 1) * Math.PI) / 4;
  return { left: Math.SQRT2 * Math.cos(a), right: Math.SQRT2 * Math.sin(a) };
}
