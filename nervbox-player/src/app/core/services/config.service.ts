import { Injectable, computed, inject, signal } from '@angular/core';
import { ApiService } from './api.service';
import { lanCountdown } from '../../shared/lan-countdown';
import { tap, catchError, of } from 'rxjs';

export interface AppConfig {
  playbackMode: 'Local' | 'Browser';
  version: string;
  /** Commit-Kürzel und Build-Datum (yyyy-MM-dd) des Servers */
  commit?: string;
  buildDate?: string;
  /** Erster und letzter Tag der nächsten LAN (yyyy-MM-dd) */
  lanStart?: string;
  lanEnd?: string;
}

@Injectable({
  providedIn: 'root',
})
export class ConfigService {
  private readonly api = inject(ApiService);

  // Config state
  readonly config = signal<AppConfig | null>(null);
  readonly loaded = signal(false);

  // Convenience getters
  readonly isBrowserPlayback = signal(false);

  private readonly now = signal(new Date());

  /** Zeile unter der Wortmarke: Countdown zur LAN + Version des Servers */
  readonly brandLine = computed(() => {
    const c = this.config();
    const lan = lanCountdown(c?.lanStart, c?.lanEnd, this.now());
    return c?.version?.startsWith('v') ? `${lan} · ${c.version}` : lan;
  });

  /** Tooltip der Zeile: Version, Build-Datum, Commit */
  readonly versionInfo = computed(() => {
    const c = this.config();
    if (!c?.version?.startsWith('v')) return '';
    const built = c.buildDate ? ` · gebaut am ${c.buildDate.split('-').reverse().join('.')}` : '';
    return `Nervbox ${c.version}${built}${c.commit ? ` · ${c.commit}` : ''}`;
  });

  constructor() {
    // Tageswechsel bei offener Seite
    setInterval(() => this.now.set(new Date()), 60_000);
  }

  /**
   * Load configuration from server.
   * Should be called once on app startup.
   */
  loadConfig() {
    return this.api.get<AppConfig>('/config').pipe(
      tap((config) => {
        this.config.set(config);
        this.isBrowserPlayback.set(config.playbackMode === 'Browser');
        this.loaded.set(true);
        console.log(`[Config] PlaybackMode: ${config.playbackMode}`);
      }),
      catchError((err) => {
        console.warn('[Config] Failed to load config, using defaults:', err);
        // Default values if config endpoint fails (backward compatibility)
        this.config.set({ playbackMode: 'Local', version: 'unknown' });
        this.isBrowserPlayback.set(false);
        this.loaded.set(true);
        return of(null);
      }),
    );
  }
}
