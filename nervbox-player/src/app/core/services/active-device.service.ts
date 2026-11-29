import { Injectable, signal } from '@angular/core';
import { Observable, Subject } from 'rxjs';

/** Welches Gerät auf dem Tisch gerade bedient wird. */
export type DeviceId = 'nervbox' | 'mixer';

const VIEW_PARAM = 'view';
const SOUNDS_PARAM = 'sounds';
/** History-Eintrag, den `openMixer()` in dieser Sitzung angelegt hat (Zurück führt zur Nervbox) */
const STATE_KEY = 'nbMixerPushed';
/** Sound-Hashes sind MD5 (hex); großzügig prüfen, aber nichts Fremdes durchlassen */
const HASH_RE = /^[A-Za-z0-9]{6,128}$/;

export interface OpenNervboxOptions {
  /** Sound-Hash: Die Nervbox scrollt nach der Fahrt zu diesem Pad und lässt es aufblinken. */
  highlight?: string;
}

/**
 * Schnittstelle zwischen Nervbox (Shell, 3D, Navigation) und Mixer-Gerät.
 *
 * VERTRAG (nicht ohne Absprache ändern):
 * - Shell (3D/Navigation) besitzt `active`, `openMixer()`, `openNervbox()` und
 *   die Umsetzung (Kamerafahrt, 2D-Wechsel, URL `/?view=mixer&sounds=h1,h2`).
 * - Mixer liest `pendingSounds` per `takePendingSounds()` (hintereinander auf eine Spur legen)
 *   und reagiert auf `active()`.
 * - Mixer-Komponente: `src/app/mixer/mixer-device.component.ts`, export `MixerDeviceComponent`,
 *   Selektor `app-mixer-device`, wird von der Shell lazy per `import()` geladen.
 *
 * Navigation: Der Dienst spiegelt das bediente Gerät in der Adresse (`/?view=mixer`, per
 * `pushState`). Browser-Zurück wechselt zur Nervbox, ein Link mit `view=mixer` öffnet beim Laden
 * direkt den Mixer. `sounds=h1,h2` ist nur der Einstieg: Sobald der Mixer die Sounds abgeholt hat,
 * verschwindet der Parameter (Neuladen legt sie nicht noch einmal aufs Band). Die alte Adresse
 * `/mixer?sounds=…` wird auf dieselbe Form umgeschrieben.
 */
@Injectable({ providedIn: 'root' })
export class ActiveDeviceService {
  private readonly _active = signal<DeviceId>('nervbox');
  private readonly _pendingSounds = signal<string[]>([]);
  private readonly _travelling = signal(false);
  private readonly _highlight = signal<string | null>(null);
  private readonly loginRequests = new Subject<void>();
  /** Dev-Seiten (/dev/…) haben keine Geräte und keine Navigation */
  private readonly enabled = !window.location.pathname.startsWith('/dev/');

  /** Aktuell bedientes Gerät */
  readonly active = this._active.asReadonly();
  /** Sound-Hashes, die beim nächsten Öffnen in den Mixer sollen */
  readonly pendingSounds = this._pendingSounds.asReadonly();
  /** Kamerafahrt bzw. Schiebe-Wechsel läuft (setzt die Shell) */
  readonly travelling = this._travelling.asReadonly();
  /** Pad, das die Nervbox nach der Rückkehr hervorheben soll (liest und leert die Shell) */
  readonly highlightSound = this._highlight.asReadonly();
  /** Der Mixer bittet um den Login-Dialog (die Shell öffnet ihn) */
  readonly loginRequested$: Observable<void> = this.loginRequests.asObservable();

  constructor() {
    if (!this.enabled) return;
    this.readInitialLocation();
    window.addEventListener('popstate', () => this.syncFromLocation());
  }

  /** Zum Mixer wechseln, optional mit Sounds (werden hintereinander auf eine Spur gelegt). */
  openMixer(hashes: string[] = []): void {
    const sounds = hashes.filter((h) => HASH_RE.test(h));
    if (sounds.length) this._pendingSounds.update((p) => [...p, ...sounds]);
    if (this._active() === 'mixer') return;
    this._active.set('mixer');
    this.writeUrl('mixer', this._pendingSounds(), 'push');
  }

  /** Zurück zur Nervbox. */
  openNervbox(opts: OpenNervboxOptions = {}): void {
    if (opts.highlight && HASH_RE.test(opts.highlight)) this._highlight.set(opts.highlight);
    if (this._active() === 'nervbox') return;
    this._active.set('nervbox');
    if (!this.enabled) return;
    if (this.historyState()[STATE_KEY]) {
      // Der Mixer-Eintrag stammt von openMixer(): zurückgehen, damit Zurück/Vor sauber bleiben
      window.history.back();
    } else {
      this.writeUrl('nervbox', [], 'replace');
    }
  }

  /** Mixer holt die wartenden Sounds ab (leert die Liste). */
  takePendingSounds(): string[] {
    const p = this._pendingSounds();
    if (p.length) {
      this._pendingSounds.set([]);
      if (this._active() === 'mixer') this.writeUrl('mixer', [], 'replace');
    }
    return p;
  }

  /** Login-Dialog der Nervbox öffnen (für den Hinweis „nur eingeloggt“ am Mixer). */
  requestLogin(): void {
    this.loginRequests.next();
  }

  /** Nur Shell: Kamerafahrt/Schiebe-Wechsel melden (dazu die Klasse `nb-travel` an `<html>`). */
  setTravelling(on: boolean): void {
    this._travelling.set(on);
    document.documentElement.classList.toggle('nb-travel', on);
  }

  /** Nur Shell: Hervorhebung erledigt. */
  clearHighlight(): void {
    this._highlight.set(null);
  }

  // ------------------------------------------------------------------ Adresse

  private historyState(): Record<string, unknown> {
    const s: unknown = window.history.state;
    return s && typeof s === 'object' ? (s as Record<string, unknown>) : {};
  }

  /** Beim Laden: Link direkt in den Mixer (auch die alte Adresse /mixer?sounds=…). */
  private readInitialLocation(): void {
    const url = new URL(window.location.href);
    const legacy = /^\/mixer(\/|$)/.test(url.pathname);
    if (!legacy && url.searchParams.get(VIEW_PARAM) !== 'mixer') return;
    const sounds = (url.searchParams.get(SOUNDS_PARAM) ?? '')
      .split(',')
      .map((h) => h.trim())
      .filter((h) => HASH_RE.test(h));
    if (sounds.length) this._pendingSounds.set(sounds);
    this._active.set('mixer');
    this.writeUrl('mixer', sounds, 'replace');
  }

  /** Browser-Zurück/Vor: Gerät aus der Adresse übernehmen. */
  private syncFromLocation(): void {
    const view = new URL(window.location.href).searchParams.get(VIEW_PARAM);
    this._active.set(view === 'mixer' ? 'mixer' : 'nervbox');
  }

  private writeUrl(device: DeviceId, sounds: string[], mode: 'push' | 'replace'): void {
    if (!this.enabled) return;
    const url = new URL(window.location.href);
    if (/^\/mixer(\/|$)/.test(url.pathname)) url.pathname = '/';
    const params = url.searchParams;
    params.delete(VIEW_PARAM);
    params.delete(SOUNDS_PARAM);
    // übrige Parameter (z. B. ?nointro) bleiben erhalten, die eigenen stehen vorn
    const parts: string[] = [];
    if (device === 'mixer') {
      parts.push(`${VIEW_PARAM}=mixer`);
      if (sounds.length) parts.push(`${SOUNDS_PARAM}=${sounds.join(',')}`);
    }
    const rest = params.toString();
    if (rest) parts.push(rest);
    const target = url.pathname + (parts.length ? `?${parts.join('&')}` : '') + url.hash;
    try {
      if (mode === 'push') {
        window.history.pushState({ ...this.historyState(), [STATE_KEY]: true }, '', target);
      } else {
        window.history.replaceState(window.history.state, '', target);
      }
    } catch {
      // Adresse lässt sich nicht ändern (z. B. eingebettet): Gerätewechsel funktioniert trotzdem
    }
  }
}
