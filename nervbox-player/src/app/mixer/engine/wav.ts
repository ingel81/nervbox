/**
 * WAV schreiben und Aufnahmen normalisieren. Reine Rechnung (läuft im Worker, im Hauptthread und
 * in Node-Tests).
 */

/** PCM 16 Bit, Kanäle verschachtelt. Werte außerhalb ±1 werden begrenzt. */
export function encodeWav(
  channels: readonly Float32Array[],
  sampleRate: number,
): Uint8Array<ArrayBuffer> {
  const ch = Math.max(1, channels.length);
  const frames = channels[0]?.length ?? 0;
  const bytes = frames * ch * 2;
  const out = new Uint8Array(44 + bytes);
  const view = new DataView(out.buffer);
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i);
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + bytes, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, ch, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * ch * 2, true);
  view.setUint16(32, ch * 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, bytes, true);
  let at = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < ch; c++) {
      const v = channels[c]?.[i] ?? 0;
      // üblich: negative Werte ×32768, positive ×32767 (−1 → −32768, +1 → 32767)
      const s = v <= -1 ? -32768 : v >= 1 ? 32767 : Math.round(v < 0 ? v * 32768 : v * 32767);
      view.setInt16(at, s, true);
      at += 2;
    }
  }
  return out;
}

/** Höchste Verstärkung beim Normalisieren einer Aufnahme (+24 dB) */
const MAX_BOOST = 15.85;
/** Zielpegel der lautesten Stelle (−1 dB) */
const TARGET_PEAK = 0.891;

/**
 * Aufnahme normalisieren: lauteste Stelle auf −1 dB, höchstens +24 dB Verstärkung (sonst würde
 * bei fast stiller Aufnahme nur das Rauschen aufgeblasen). Verändert `data` und liefert den
 * angewandten Faktor.
 */
export function normalize(data: Float32Array): number {
  let peak = 0;
  for (const v of data) {
    const a = v < 0 ? -v : v;
    if (a > peak) peak = a;
  }
  if (peak < 1e-5) return 1;
  const gain = Math.min(MAX_BOOST, TARGET_PEAK / peak);
  for (let i = 0; i < data.length; i++) data[i] *= gain;
  return gain;
}

/** Stille am Ende abschneiden (unter −80 dB), aber nie kürzer als `minFrames`. */
export function trimmedLength(channels: readonly Float32Array[], minFrames: number): number {
  const frames = channels[0]?.length ?? 0;
  let last = frames;
  while (last > minFrames) {
    let loud = false;
    for (const ch of channels) {
      const v = ch[last - 1];
      if (v > 1e-4 || v < -1e-4) {
        loud = true;
        break;
      }
    }
    if (loud) break;
    last--;
  }
  return Math.max(Math.min(frames, minFrames), last);
}
