/**
 * Kodieren im Web Worker: Der Hauptthread bleibt beim Schreiben großer Dateien frei.
 * Auftrag: { id, kind: 'wav', channels: Float32Array[], sampleRate }
 * Antwort: { id, data: ArrayBuffer } oder { id, error: string }
 */
import { encodeWav } from './wav';

interface Job {
  id: number;
  kind: 'wav';
  channels: Float32Array[];
  sampleRate: number;
}

// Die Datei wird als Worker gebündelt, aber mit den DOM-Typen geprüft: Worker-Seite benennen
const scope = self as unknown as {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  addEventListener(type: 'message', cb: (e: MessageEvent<Job>) => void): void;
};

scope.addEventListener('message', (e) => {
  const job = e.data;
  try {
    const bytes = encodeWav(job.channels, job.sampleRate);
    scope.postMessage({ id: job.id, data: bytes.buffer }, [bytes.buffer]);
  } catch (err) {
    scope.postMessage({ id: job.id, error: String(err) });
  }
});
