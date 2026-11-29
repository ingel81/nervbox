import { Injectable, inject } from '@angular/core';
import { ApiService } from '../services/api.service';
import { AudioContextService } from './audio-context.service';

/** So viele decodierte Sounds bleiben im Speicher (LRU). */
const BUFFER_CACHE = 40;

/**
 * Decodierte Sound-Dateien der Box, gemeinsam für Pad-Stimmen und Mixer.
 * LRU über den Hash; die Rückwärts-Fassung hängt am selben Eintrag und fliegt mit ihm raus.
 * Der Mixer hält die Puffer seines Projekts zusätzlich selbst fest (sie dürfen nicht verdrängt
 * werden, solange ein Clip sie braucht).
 */
@Injectable({ providedIn: 'root' })
export class SoundBufferCacheService {
  private readonly api = inject(ApiService);
  private readonly audio = inject(AudioContextService);

  private readonly buffers = new Map<string, Promise<AudioBuffer>>();
  private readonly reversed = new Map<string, Promise<AudioBuffer>>();

  /** Sound laden und decodieren (oder aus dem Cache holen). */
  get(hash: string): Promise<AudioBuffer> {
    const hit = this.buffers.get(hash);
    if (hit) {
      // LRU: ans Ende
      this.buffers.delete(hash);
      this.buffers.set(hash, hit);
      return hit;
    }
    const ctx = this.audio.ensure();
    const p = fetch(this.api.getFullUrl(`/sound/${hash}/file`))
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.arrayBuffer();
      })
      .then((data) => ctx.decodeAudioData(data));
    p.catch(() => this.buffers.delete(hash));
    this.buffers.set(hash, p);
    while (this.buffers.size > BUFFER_CACHE) {
      const first = this.buffers.keys().next().value;
      if (first === undefined) break;
      this.buffers.delete(first);
      this.reversed.delete(first);
    }
    return p;
  }

  /** Rückwärts = komplett decodieren, dann umgedreht abspielen (wie im Backend). */
  getReversed(hash: string): Promise<AudioBuffer> {
    const hit = this.reversed.get(hash);
    if (hit) return hit;
    const p = this.get(hash).then((src) => reverseBuffer(this.audio.ensure(), src));
    p.catch(() => this.reversed.delete(hash));
    this.reversed.set(hash, p);
    return p;
  }
}

/** Kopie eines Puffers mit umgekehrter Abspielrichtung. */
export function reverseBuffer(ctx: BaseAudioContext, src: AudioBuffer): AudioBuffer {
  const out = ctx.createBuffer(src.numberOfChannels, src.length, src.sampleRate);
  for (let c = 0; c < src.numberOfChannels; c++) {
    const data = src.getChannelData(c).slice();
    data.reverse();
    out.copyToChannel(data, c);
  }
  return out;
}
