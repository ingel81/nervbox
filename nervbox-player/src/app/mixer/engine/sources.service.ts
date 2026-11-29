import { Injectable, inject, signal } from '@angular/core';
import { AudioContextService } from '../../core/audio/audio-context.service';
import { SoundBufferCacheService, reverseBuffer } from '../../core/audio/sound-buffer-cache';
import { LoudnessService } from '../../core/services/loudness.service';
import { ProjectRepo } from '../persistence/project-repo';
import { TICKS, uid } from '../state/project.model';
import type { Project, SourceRef } from '../state/project.model';
import { buildPeaks } from './peaks';
import type { Peaks } from './peaks';

export type SourceState = 'loading' | 'ready' | 'missing';

interface Entry {
  state: SourceState;
  buffer: AudioBuffer | null;
  reversed: AudioBuffer | null;
  peaks: Peaks | null;
  loading: Promise<AudioBuffer | null> | null;
}

/** Kennung einer Quelle im Projekt (`Project.sources`). */
export const padSourceId = (hash: string) => `pad:${hash}`;
export const instSourceId = (path: string) => `inst:${path}`;
export const blobSourceId = (blobId: string) => `blob:${blobId}`;

/**
 * Tonquellen des Mixers: decodierte Puffer, Rückwärts-Fassungen und Wellenform-Spitzenwerte,
 * je Quelle einmal. Pads kommen über den gemeinsamen Cache der Nervbox (ein Download, eine
 * Decodierung), Instrumente von `/instruments/…`, eigene Aufnahmen und Importe aus IndexedDB.
 *
 * Der Mixer hält seine Puffer hier selbst fest – der LRU-Cache der Pads darf sie verdrängen,
 * ohne dass ein Clip verstummt. Fehlt eine Quelle (Pad gelöscht, Datei weg), gilt sie als
 * `missing`: Ihr Clip bleibt stumm auf dem Band liegen, nichts stürzt ab.
 */
@Injectable({ providedIn: 'root' })
export class SourceStore {
  private readonly audio = inject(AudioContextService);
  private readonly cache = inject(SoundBufferCacheService);
  private readonly repo = inject(ProjectRepo);
  private readonly loudness = inject(LoudnessService);

  private readonly entries = new Map<string, Entry>();
  /** eben importierte Blobs, falls IndexedDB nicht zur Verfügung steht */
  private readonly memoryBlobs = new Map<string, Blob>();

  /** Zählt hoch, sobald eine Quelle fertig geladen ist oder fehlt (Band neu zeichnen, neu planen). */
  readonly version = signal(0);

  state(id: string): SourceState | undefined {
    return this.entries.get(id)?.state;
  }

  /** Decodierter Puffer, falls schon da (sonst null – der Clip bleibt solange stumm). */
  buffer(id: string, reversed = false): AudioBuffer | null {
    const e = this.entries.get(id);
    if (!e?.buffer) return null;
    if (!reversed) return e.buffer;
    e.reversed ??= reverseBuffer(this.audio.ensure(), e.buffer);
    return e.reversed;
  }

  peaks(id: string): Peaks | null {
    return this.entries.get(id)?.peaks ?? null;
  }

  /** Lautheitsausgleich einer Quelle (wie an der Box; nur Pads haben einen). */
  gain(id: string): number {
    return id.startsWith('pad:') ? this.loudness.gain(id.slice(4)) : 1;
  }

  /** Länge eines Puffers in Projekt-Ticks. */
  ticksOf(buffer: AudioBuffer): number {
    return Math.round(buffer.duration * TICKS);
  }

  /** Quelle laden (einmal). Liefert null, wenn sie fehlt. */
  load(id: string, ref: SourceRef): Promise<AudioBuffer | null> {
    const hit = this.entries.get(id);
    if (hit?.buffer) return Promise.resolve(hit.buffer);
    if (hit?.loading) return hit.loading;
    const entry: Entry = {
      state: 'loading',
      buffer: null,
      reversed: null,
      peaks: null,
      loading: null,
    };
    this.entries.set(id, entry);
    entry.loading = this.fetchBuffer(ref)
      .then((buffer) => {
        entry.buffer = buffer;
        const channels: Float32Array[] = [];
        for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
        entry.peaks = buildPeaks(channels, buffer.sampleRate);
        entry.state = 'ready';
        return buffer as AudioBuffer | null;
      })
      .catch((err) => {
        console.warn('[Mixer] Quelle fehlt:', ref.name, err);
        entry.state = 'missing';
        return null;
      })
      .finally(() => {
        entry.loading = null;
        this.version.update((v) => v + 1);
      });
    return entry.loading;
  }

  /** Alle Quellen laden, die Clips des Projekts benutzen. */
  async loadAll(project: Project): Promise<void> {
    const used = new Set<string>();
    for (const t of project.tracks) for (const c of t.clips) used.add(c.src);
    await Promise.all(
      [...used].map((id) => {
        const ref = project.sources[id];
        return ref ? this.load(id, ref) : Promise.resolve(null);
      }),
    );
  }

  /** Noch einmal versuchen (z. B. nach Netzfehler). */
  retry(id: string, ref: SourceRef): Promise<AudioBuffer | null> {
    if (this.entries.get(id)?.state === 'missing') this.entries.delete(id);
    return this.load(id, ref);
  }

  /**
   * Eigene Tondatei aufnehmen (Mikrofonaufnahme oder importierte Datei): in IndexedDB ablegen,
   * decodieren, als Quelle bereitstellen. Wirft, wenn sich die Datei nicht decodieren lässt.
   */
  async importBlob(
    blob: Blob,
    name: string,
    origin: 'rec' | 'file',
  ): Promise<{ id: string; ref: SourceRef; buffer: AudioBuffer }> {
    const data = await blob.arrayBuffer();
    // erst decodieren: Unlesbares landet gar nicht erst in der Ablage
    const buffer = await this.audio.ensure().decodeAudioData(data.slice(0));
    const blobId = uid();
    this.memoryBlobs.set(blobId, blob);
    try {
      await this.repo.putBlob({
        id: blobId,
        name,
        type: blob.type || 'application/octet-stream',
        blob,
        createdAt: Date.now(),
      });
    } catch (err) {
      console.warn('[Mixer] Tondatei nur für diese Sitzung gespeichert:', err);
    }
    const id = blobSourceId(blobId);
    const ref: SourceRef = { kind: 'blob', blobId, name, origin, ticks: this.ticksOf(buffer) };
    const channels: Float32Array[] = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
    this.entries.set(id, {
      state: 'ready',
      buffer,
      reversed: null,
      peaks: buildPeaks(channels, buffer.sampleRate),
      loading: null,
    });
    this.version.update((v) => v + 1);
    return { id, ref, buffer };
  }

  /** Rohdaten einer eigenen Tondatei (für den .nervmix-Export). */
  async blobOf(blobId: string): Promise<Blob | null> {
    const mem = this.memoryBlobs.get(blobId);
    if (mem) return mem;
    try {
      return (await this.repo.getBlob(blobId))?.blob ?? null;
    } catch {
      return null;
    }
  }

  private async fetchBuffer(ref: SourceRef): Promise<AudioBuffer> {
    if (ref.kind === 'pad') return this.cache.get(ref.hash);
    const ctx = this.audio.ensure();
    if (ref.kind === 'inst') {
      const url = '/instruments/' + ref.path.split('/').map(encodeURIComponent).join('/');
      const r = await fetch(url);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return ctx.decodeAudioData(await r.arrayBuffer());
    }
    const blob = await this.blobOf(ref.blobId);
    if (!blob) throw new Error('Tondatei nicht in der lokalen Ablage');
    return ctx.decodeAudioData(await blob.arrayBuffer());
  }
}
