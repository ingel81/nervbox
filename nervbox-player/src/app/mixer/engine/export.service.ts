import { Injectable, inject, signal } from '@angular/core';
import { AudioContextService } from '../../core/audio/audio-context.service';
import { UploadService } from '../../core/services/upload.service';
import type { UploadResponse } from '../../core/services/upload.service';
import { ProjectStore } from '../state/project.store';
import { renderProject } from './render';
import type { RenderResult } from './render';
import { SourceStore } from './sources.service';

/** Was der Export gerade tut (für Taste und LCD) */
export interface ExportProgress {
  phase: 'render' | 'encode' | 'upload';
  /** 0…1 */
  fraction: number;
}

export interface ExportedFile {
  blob: Blob;
  /** Länge in Sekunden */
  seconds: number;
  /** `loop` = nur der Loop-Bereich */
  range: 'all' | 'loop';
  /** Clips, deren Quelle fehlte */
  skipped: number;
}

/** Bitrate der MP3-Ausgabe (Stereo, 48 kHz) */
export const MP3_KBPS = 192;

/** Tag, unter dem Remixe auf der Box landen (das Backend druckt dafür den Chat-Bon) */
export const REMIX_TAG = 'remixes';

/**
 * Ausgabe des Mixers: Projekt rendern (derselbe Graph wie beim Hören), als Datei kodieren (im
 * Worker), herunterladen oder als neues Pad auf die Box laden.
 */
@Injectable({ providedIn: 'root' })
export class MixExport {
  private readonly store = inject(ProjectStore);
  private readonly sources = inject(SourceStore);
  private readonly audio = inject(AudioContextService);
  private readonly uploads = inject(UploadService);

  /** null = es läuft nichts */
  readonly progress = signal<ExportProgress | null>(null);

  get busy(): boolean {
    return this.progress() !== null;
  }

  /** Projekt rendern und als WAV (16 Bit, 48 kHz, Stereo) kodieren. */
  async wav(): Promise<ExportedFile> {
    const rendered = await this.render();
    this.progress.set({ phase: 'encode', fraction: 0 });
    const data = await this.encodeWav(rendered);
    return {
      blob: new Blob([data], { type: 'audio/wav' }),
      seconds: rendered.seconds,
      range: rendered.range,
      skipped: rendered.skipped,
    };
  }

  /**
   * Projekt rendern und als MP3 kodieren (LAME im Worker, 192 kbit/s). So liegen auch die Pads
   * der Box vor: kleine Dateien, und die Box kann ihre Lautheit messen.
   */
  async mp3(): Promise<ExportedFile> {
    const rendered = await this.render();
    this.progress.set({ phase: 'encode', fraction: 0 });
    const data = await this.encodeMp3(rendered);
    return {
      blob: new Blob([data], { type: 'audio/mpeg' }),
      seconds: rendered.seconds,
      range: rendered.range,
      skipped: rendered.skipped,
    };
  }

  /** Datei im Browser speichern lassen. */
  download(file: Blob, fileName: string): void {
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  /**
   * Als neues Pad auf die Box laden (Tag `remixes`). Der Pad-Name ist der Dateiname ohne Endung.
   * Liefert die Antwort der Box (Hash und Name des neuen Sounds); wirft bei Fehlern, z. B. wenn
   * es genau diese Datei schon gibt (HTTP 409).
   */
  async upload(file: Blob, name: string, extension: string): Promise<UploadResponse> {
    this.progress.set({ phase: 'upload', fraction: 0 });
    try {
      const upload = new File([file], `${safeFileName(name)}.${extension}`, { type: file.type });
      return await new Promise<UploadResponse>((resolve, reject) => {
        let result: UploadResponse | undefined;
        // uploadSound() startet die Übertragung sofort, meldet Fortschritt und zuletzt das Ergebnis
        this.uploads.uploadSound(upload, [REMIX_TAG]).subscribe({
          next: (e) => {
            this.progress.set({ phase: 'upload', fraction: e.progress / 100 });
            if (e.result) result = e.result;
          },
          error: (err: unknown) => reject(err),
          complete: () =>
            result ? resolve(result) : reject(new Error('Die Box hat den Upload nicht bestätigt.')),
        });
      });
    } finally {
      this.progress.set(null);
    }
  }

  /** Fortschrittsanzeige beenden (nach Download/Fehler). */
  finish(): void {
    this.progress.set(null);
  }

  private async render(): Promise<RenderResult> {
    this.progress.set({ phase: 'render', fraction: 0 });
    const project = this.store.project();
    // alles laden, was auf dem Band liegt – sonst fehlte es im Export
    await this.sources.loadAll(project);
    return renderProject(project, {
      buffer: (id, reversed) => this.sources.buffer(id, reversed),
      loudness: (id) => this.sources.gain(id),
      reverbImpulse: (ctx, size) => this.audio.reverbImpulse(ctx, size),
      onProgress: (fraction) => this.progress.set({ phase: 'render', fraction }),
    });
  }

  private encodeWav(rendered: RenderResult): Promise<ArrayBuffer> {
    const worker = new Worker(new URL('./encode.worker', import.meta.url), { type: 'module' });
    return this.runEncoder(worker, rendered, { kind: 'wav' });
  }

  private encodeMp3(rendered: RenderResult): Promise<ArrayBuffer> {
    // eigener Worker: Die MP3-Bibliothek wird erst hier geladen
    const worker = new Worker(new URL('./mp3.worker', import.meta.url), { type: 'module' });
    return this.runEncoder(worker, rendered, { kbps: MP3_KBPS });
  }

  /** Auftrag an einen Kodier-Worker schicken; Zwischenmeldungen gehen in `progress`. */
  private runEncoder(
    worker: Worker,
    rendered: RenderResult,
    job: Record<string, unknown>,
  ): Promise<ArrayBuffer> {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      worker.onmessage = (
        e: MessageEvent<{ id: number; progress?: number; data?: ArrayBuffer; error?: string }>,
      ) => {
        if (e.data.progress !== undefined) {
          this.progress.set({ phase: 'encode', fraction: e.data.progress });
          return;
        }
        worker.terminate();
        if (e.data.data) resolve(e.data.data);
        else reject(new Error(e.data.error ?? 'Kodieren fehlgeschlagen'));
      };
      worker.onerror = (e) => {
        worker.terminate();
        reject(new Error(e.message || 'Kodieren fehlgeschlagen'));
      };
      // Kopien übergeben: Die gerenderten Kanäle gehören zum AudioBuffer und bleiben hier nutzbar
      const channels = rendered.channels.map((c) => c.slice());
      worker.postMessage(
        { id: 1, ...job, channels, sampleRate: rendered.sampleRate },
        channels.map((c) => c.buffer),
      );
    });
  }
}

/** Dateiname aus dem Pad-Namen: Zeichen, die in Dateinamen nicht gehen, werden zu Leerzeichen. */
export function safeFileName(name: string): string {
  let cleaned = '';
  for (const ch of name) {
    // Steuerzeichen und alles, was Windows/Linux in Dateinamen nicht erlauben
    cleaned += ch.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(ch) ? ' ' : ch;
  }
  cleaned = cleaned.replace(/\s+/g, ' ').trim().slice(0, 80);
  return cleaned || 'Remix';
}
