/**
 * MP3 kodieren im Web Worker (LAME als reines JavaScript, `@breezystack/lamejs`). Eigene Datei,
 * damit die Bibliothek nur geladen wird, wenn wirklich jemand MP3 will – nicht mit dem Mixer und
 * nicht mit dem WAV-Export.
 * Auftrag: { id, channels: Float32Array[], sampleRate, kbps }
 * Antworten: { id, progress: 0…1 } (zwischendurch), { id, data: ArrayBuffer } oder { id, error }
 */
import { Mp3Encoder } from '@breezystack/lamejs';

interface Job {
  id: number;
  channels: Float32Array[];
  sampleRate: number;
  kbps: number;
}

// Die Datei wird als Worker gebündelt, aber mit den DOM-Typen geprüft: Worker-Seite benennen
const scope = self as unknown as {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  addEventListener(type: 'message', cb: (e: MessageEvent<Job>) => void): void;
};

/** MPEG-1 Layer III: 1152 Samples je Rahmen; in größeren Paketen geht es schneller */
const BLOCK = 1152 * 24;

function toInt16(x: Float32Array): Int16Array {
  const out = new Int16Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const v = x[i] < -1 ? -1 : x[i] > 1 ? 1 : x[i];
    out[i] = v < 0 ? Math.round(v * 32768) : Math.round(v * 32767);
  }
  return out;
}

scope.addEventListener('message', (e) => {
  const job = e.data;
  try {
    const left = toInt16(job.channels[0]);
    const right = toInt16(job.channels[1] ?? job.channels[0]);
    const encoder = new Mp3Encoder(2, job.sampleRate, job.kbps);
    const parts: Uint8Array[] = [];
    let total = 0;
    const keep = (chunk: Uint8Array): void => {
      if (chunk.length === 0) return;
      // kopieren: Der Encoder gibt einen Blick in seinen eigenen Puffer zurück
      const copy = new Uint8Array(chunk.length);
      copy.set(chunk);
      parts.push(copy);
      total += copy.length;
    };
    let lastReport = 0;
    for (let i = 0; i < left.length; i += BLOCK) {
      keep(encoder.encodeBuffer(left.subarray(i, i + BLOCK), right.subarray(i, i + BLOCK)));
      const fraction = Math.min(1, (i + BLOCK) / left.length);
      if (fraction - lastReport >= 0.04) {
        lastReport = fraction;
        scope.postMessage({ id: job.id, progress: fraction });
      }
    }
    keep(encoder.flush());
    const bytes = new Uint8Array(total);
    let at = 0;
    for (const p of parts) {
      bytes.set(p, at);
      at += p.length;
    }
    scope.postMessage({ id: job.id, data: bytes.buffer }, [bytes.buffer]);
  } catch (err) {
    scope.postMessage({ id: job.id, error: String(err) });
  }
});
