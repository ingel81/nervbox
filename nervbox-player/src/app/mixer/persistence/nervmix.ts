/**
 * `.nervmix`: ein Projekt als eine Datei, inklusive eigener Tonaufnahmen und importierter Dateien.
 * Pads der Box stehen nur mit ihrem Hash drin (die Datei bleibt klein); fehlt ein Pad beim
 * Öffnen, bleibt sein Clip stumm auf dem Band liegen.
 *
 * Aufbau (alles Little Endian):
 *   8 Byte   Kennung "NERVMIX1"
 *   4 Byte   Länge des JSON-Kopfs (uint32)
 *   n Byte   JSON (UTF-8): { format, project, blobs: [{ id, name, type, size }] }
 *   Rest     die Blobs hintereinander, in der Reihenfolge des Kopfs
 *
 * Reine Funktionen ohne Browser-Abhängigkeit (Tests laufen in Node).
 */
import type { Project } from '../state/project.model';

const MAGIC = 'NERVMIX1';
/** Version des Datei-Aufbaus (nicht des Projektschemas) */
const FORMAT = 1;
const HEAD = MAGIC.length + 4;
/** Schutz vor Unsinn: größerer JSON-Kopf gilt als kaputte Datei */
const MAX_JSON = 32 * 1024 * 1024;

/** Eine eingebettete Tondatei (Aufnahme oder Import). */
export interface NervmixBlob {
  id: string;
  name: string;
  /** MIME-Typ, z. B. audio/wav */
  type: string;
  data: Uint8Array;
}

export interface NervmixFile {
  project: Project;
  blobs: NervmixBlob[];
}

/** Fehler beim Lesen einer .nervmix-Datei; `message` ist für den Benutzer gedacht. */
export class NervmixError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NervmixError';
  }
}

interface Header {
  format: number;
  project: Project;
  blobs: { id: string; name: string; type: string; size: number }[];
}

/** Projekt und Blobs zu einer Datei zusammensetzen. */
export function encodeNervmix(file: NervmixFile): Uint8Array<ArrayBuffer> {
  const header: Header = {
    format: FORMAT,
    project: file.project,
    blobs: file.blobs.map((b) => ({
      id: b.id,
      name: b.name,
      type: b.type,
      size: b.data.byteLength,
    })),
  };
  const json = new TextEncoder().encode(JSON.stringify(header));
  let total = HEAD + json.byteLength;
  for (const b of file.blobs) total += b.data.byteLength;

  const out = new Uint8Array(total);
  for (let i = 0; i < MAGIC.length; i++) out[i] = MAGIC.charCodeAt(i);
  new DataView(out.buffer).setUint32(MAGIC.length, json.byteLength, true);
  out.set(json, HEAD);
  let pos = HEAD + json.byteLength;
  for (const b of file.blobs) {
    out.set(b.data, pos);
    pos += b.data.byteLength;
  }
  return out;
}

/**
 * Datei lesen und prüfen. `maxProjectVersion` ist die höchste Schema-Version, die diese
 * App-Version versteht. Wirft `NervmixError` mit einer verständlichen Meldung.
 */
export function decodeNervmix(bytes: Uint8Array, maxProjectVersion: number): NervmixFile {
  if (bytes.byteLength < HEAD) throw new NervmixError('Das ist keine Mixer-Datei.');
  for (let i = 0; i < MAGIC.length; i++) {
    if (bytes[i] !== MAGIC.charCodeAt(i)) throw new NervmixError('Das ist keine Mixer-Datei.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jsonLen = view.getUint32(MAGIC.length, true);
  if (jsonLen === 0 || jsonLen > MAX_JSON || HEAD + jsonLen > bytes.byteLength) {
    throw new NervmixError('Die Datei ist beschädigt (Kopf unvollständig).');
  }

  let header: Header;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(
      bytes.subarray(HEAD, HEAD + jsonLen),
    );
    header = JSON.parse(text) as Header;
  } catch {
    throw new NervmixError('Die Datei ist beschädigt (Kopf nicht lesbar).');
  }
  if (!header || typeof header !== 'object' || typeof header.format !== 'number') {
    throw new NervmixError('Die Datei ist beschädigt (Kopf nicht lesbar).');
  }
  if (header.format > FORMAT) {
    throw new NervmixError('Die Datei stammt aus einer neueren Mixer-Version.');
  }

  const project = header.project;
  if (!isProjectShape(project)) {
    throw new NervmixError('Die Datei ist beschädigt (kein Projekt enthalten).');
  }
  if (project.version > maxProjectVersion) {
    throw new NervmixError('Das Projekt stammt aus einer neueren Mixer-Version.');
  }

  const index = Array.isArray(header.blobs) ? header.blobs : [];
  let pos = HEAD + jsonLen;
  const blobs: NervmixBlob[] = [];
  for (const entry of index) {
    const size = entry?.size;
    if (typeof entry?.id !== 'string' || !Number.isInteger(size) || size < 0) {
      throw new NervmixError('Die Datei ist beschädigt (Tonspur-Verzeichnis).');
    }
    if (pos + size > bytes.byteLength) {
      throw new NervmixError('Die Datei ist unvollständig (Tonaufnahmen fehlen).');
    }
    blobs.push({
      id: entry.id,
      name: typeof entry.name === 'string' ? entry.name : entry.id,
      type: typeof entry.type === 'string' ? entry.type : 'application/octet-stream',
      // Kopie: unabhängig vom (oft großen) Dateipuffer
      data: bytes.slice(pos, pos + size),
    });
    pos += size;
  }
  if (pos !== bytes.byteLength) {
    throw new NervmixError('Die Datei ist beschädigt (überzählige Daten am Ende).');
  }
  return { project, blobs };
}

/** Grobe Formprüfung: genug, um ein fremdes JSON nicht als Projekt zu laden. */
function isProjectShape(p: unknown): p is Project {
  if (!p || typeof p !== 'object') return false;
  const x = p as Record<string, unknown>;
  return (
    typeof x['id'] === 'string' &&
    typeof x['name'] === 'string' &&
    typeof x['version'] === 'number' &&
    Array.isArray(x['tracks']) &&
    !!x['sources'] &&
    typeof x['sources'] === 'object' &&
    !!x['master'] &&
    typeof x['master'] === 'object'
  );
}
