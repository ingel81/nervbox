import { Injectable, inject, signal, computed } from '@angular/core';
import { Observable, tap } from 'rxjs';
import { ApiService } from './api.service';
import { Sound, SoundUpdateRequest, Tag, TopSound, TopUser } from '../models';
import { CreditService } from './credit.service';
import { ConfigService } from './config.service';
import { LoudnessService } from './loudness.service';
import { AudioEngineService } from './audio-engine.service';
import { VoiceControlService } from './voice-control.service';
import { SoundEffectId } from '../audio/sound-fx';

interface PlaySoundResponse {
  creditsRemaining: number;
  /** Stimmen-ID (Stopp/Live-Steuerung), fehlt bei alten Backends */
  voiceId?: number;
}

function yearQuery(year?: number | null): string {
  return year ? `?year=${year}` : '';
}

@Injectable({
  providedIn: 'root',
})
export class SoundService {
  private readonly api = inject(ApiService);
  private readonly creditService = inject(CreditService);
  private readonly configService = inject(ConfigService);
  private readonly loudness = inject(LoudnessService);
  private readonly engine = inject(AudioEngineService);
  private readonly voiceControl = inject(VoiceControlService);

  // State
  readonly sounds = signal<Sound[]>([]);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  loadSounds(): Observable<Sound[]> {
    this.loading.set(true);
    this.error.set(null);

    return this.api.get<Sound[]>('/sound').pipe(
      tap({
        next: (sounds) => {
          this.sounds.set(sounds);
          this.loading.set(false);
        },
        error: (err) => {
          this.error.set(err.message || 'Failed to load sounds');
          this.loading.set(false);
        },
      }),
    );
  }

  /**
   * Spielt einen Sound (Pi oder – im Browser-Modus – hier im Browser über die Web-Audio-Kette).
   * effect: optionaler Ein-Klick-Effekt; ohne Angabe greift ein per Pad-Menü „scharf
   * geschalteter“ Effekt (VoiceControlService.armEffect).
   */
  playSound(hash: string, effect?: SoundEffectId | null): Observable<PlaySoundResponse> {
    const fx = effect ?? this.voiceControl.takeArmedEffect(hash);
    const browser = this.configService.isBrowserPlayback();
    if (browser) {
      // noch im Klick: AudioContext freischalten, Datei parallel zur Anfrage laden
      this.engine.unlock();
      this.engine.prefetch(hash, fx === 'reverse');
    }
    const query = fx ? `?effect=${encodeURIComponent(fx)}` : '';
    return this.api.get<PlaySoundResponse>(`/sound/${hash}/play${query}`).pipe(
      tap((response) => {
        if (response?.creditsRemaining !== undefined) {
          this.creditService.updateCreditsFromPlayResponse(response.creditsRemaining);
        }
        const voiceId = response?.voiceId ?? this.engine.nextLocalId();

        // In Browser playback mode, also play the sound locally in the browser
        // (the server only logs usage and deducts credits, doesn't play locally)
        if (browser) {
          void this.engine.play({ voiceId, hash, gain: this.loudness.gain(hash), effect: fx });
        }
        this.voiceControl.registerOwnPlay(hash, voiceId);
      }),
    );
  }

  /**
   * Plays a sound in the browser using the file endpoint.
   * Does NOT play on the Pi system, only locally in the browser.
   * Useful for games, previews, etc.
   */
  playInBrowser(hash: string): void {
    const audio = new Audio(this.api.getFullUrl(`/sound/${hash}/file`));
    audio.volume = this.loudness.gain(hash);
    audio.play().catch((err) => console.warn('Browser audio playback failed:', err));
  }

  /**
   * Returns the URL for streaming a sound file in the browser.
   */
  getBrowserAudioUrl(hash: string): string {
    return this.api.getFullUrl(`/sound/${hash}/file`);
  }

  /**
   * Preloads a sound for faster browser playback.
   * Returns the Audio element for later use.
   */
  preloadForBrowser(hash: string): HTMLAudioElement {
    const audio = new Audio(this.api.getFullUrl(`/sound/${hash}/file`));
    audio.volume = this.loudness.gain(hash);
    audio.preload = 'auto';
    audio.load();
    return audio;
  }

  killAll(): Observable<void> {
    return this.api.get<void>('/sound/killAll');
  }

  /** Jahre mit Abspielungen, neuestes zuerst */
  getStatisticYears(): Observable<number[]> {
    return this.api.get<number[]>('/sound/statistics/years');
  }

  /** Ohne Jahr: Gesamtstatistik */
  getTopSounds(year?: number | null): Observable<TopSound[]> {
    return this.api.get<TopSound[]>(`/sound/statistics/topsounds${yearQuery(year)}`);
  }

  getTopUsers(year?: number | null): Observable<TopUser[]> {
    return this.api.get<TopUser[]>(`/sound/statistics/topusers${yearQuery(year)}`);
  }

  getTopFavorites(year?: number | null): Observable<TopSound[]> {
    return this.api.get<TopSound[]>(`/sound/statistics/topfavorites${yearQuery(year)}`);
  }

  // Helper to get unique tags from all sounds
  getAllTags(): string[] {
    const tagSet = new Set<string>();
    this.sounds().forEach((sound) => {
      sound.tags?.forEach((tag) => tagSet.add(tag));
    });
    return Array.from(tagSet).sort();
  }

  // === Admin: Sound Management ===

  loadAllSounds(): Observable<Sound[]> {
    this.loading.set(true);
    this.error.set(null);

    return this.api.get<Sound[]>('/sound/all').pipe(
      tap({
        next: (sounds) => {
          this.sounds.set(sounds);
          this.loading.set(false);
        },
        error: (err) => {
          this.error.set(err.message || 'Failed to load sounds');
          this.loading.set(false);
        },
      }),
    );
  }

  updateSound(hash: string, data: SoundUpdateRequest): Observable<Sound> {
    return this.api.put<Sound>(`/sound/${hash}`, data).pipe(
      tap((updatedSound) => {
        this.sounds.update((sounds) => sounds.map((s) => (s.hash === hash ? updatedSound : s)));
      }),
    );
  }

  toggleSound(hash: string): Observable<{ hash: string; enabled: boolean }> {
    return this.api.put<{ hash: string; enabled: boolean }>(`/sound/${hash}/toggle`, {}).pipe(
      tap((result) => {
        this.sounds.update((sounds) =>
          sounds.map((s) => (s.hash === hash ? { ...s, enabled: result.enabled } : s)),
        );
      }),
    );
  }

  deleteSound(hash: string): Observable<void> {
    return this.api.delete<void>(`/sound/${hash}`).pipe(
      tap(() => {
        this.sounds.update((sounds) => sounds.filter((s) => s.hash !== hash));
      }),
    );
  }

  /**
   * Update vote data for a sound (called after voting)
   */
  updateSoundVotes(hash: string, upVotes: number, downVotes: number, score: number): void {
    this.sounds.update((sounds) =>
      sounds.map((s) => (s.hash === hash ? { ...s, upVotes, downVotes, score } : s)),
    );
  }

  // === Admin: Tag Management ===

  readonly tags = signal<Tag[]>([]);
  readonly tagColorMap = computed(() => {
    const map: Record<string, string> = {};
    for (const tag of this.tags()) {
      map[tag.name] = tag.color;
    }
    return map;
  });
  readonly pinnedTagNames = computed(() =>
    this.tags()
      .filter((t) => t.isPinned)
      .map((t) => t.name),
  );

  loadTags(): Observable<Tag[]> {
    return this.api.get<Tag[]>('/tag').pipe(
      tap((tags) => {
        this.tags.set(tags);
      }),
    );
  }

  createTag(name: string, color?: string, isPinned?: boolean): Observable<Tag> {
    return this.api.post<Tag>('/tag', { name, color, isPinned }).pipe(
      tap((newTag) => {
        this.tags.update((tags) => this.sortTags([...tags, newTag]));
      }),
    );
  }

  updateTag(id: number, name: string, color?: string, isPinned?: boolean): Observable<Tag> {
    return this.api.put<Tag>(`/tag/${id}`, { name, color, isPinned }).pipe(
      tap((updatedTag) => {
        this.tags.update((tags) => this.sortTags(tags.map((t) => (t.id === id ? updatedTag : t))));
      }),
    );
  }

  private sortTags(tags: Tag[]): Tag[] {
    return tags.sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  deleteTag(id: number): Observable<void> {
    return this.api.delete<void>(`/tag/${id}`).pipe(
      tap(() => {
        this.tags.update((tags) => tags.filter((t) => t.id !== id));
      }),
    );
  }
}
