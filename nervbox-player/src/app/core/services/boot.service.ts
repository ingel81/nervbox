import { Injectable, Injector, afterNextRender, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ConfigService } from './config.service';
import { DeckViewService } from './deck-view.service';
import { SoundService } from './sound.service';

/** Ladeanzeige aus index.html (dort als Inline-Skript, steht schon vor dem Start der App) */
interface BootScreen {
  set(value: number, next: number, label?: string, now?: boolean): void;
  gate(onPower: () => void): void;
  done(): void;
}

declare global {
  interface Window {
    nbBoot?: BootScreen;
  }
}

export type BootStep = 'daten' | 'modul' | 'mixer';

interface Step {
  id: BootStep;
  /** Text im LCD, solange dieser Schritt läuft */
  label: string;
  /** Anteil am Balken (relativ zu den anderen Schritten) */
  weight: number;
  /** so lange darf er höchstens dauern – danach geht es ohne ihn weiter */
  timeoutMs: number;
  pending: number;
  used: boolean;
}

/** Anteil des Balkens, den das Laden des Programms selbst belegt (zählt index.html) */
const PROGRAM = 0.3;
/** Gewicht des letzten Schritts „Tisch aufstellen“ (3D-Szene bauen), relativ zu den Schritten */
const BUILD_WEIGHT = 0.1;

/**
 * Start der App: Alles, was man zum Bedienen braucht, lädt VOR dem ersten Bild der Oberfläche –
 * Sounds und Tags, das 3D-Modul und der Mixer. Solange zeigt index.html die Ladeanzeige; dieser
 * Dienst meldet ihr den echten Fortschritt und sagt, wann alles da ist ({@link loaded}).
 *
 * Danach gibt es keine Nachlader mehr: Das Intro lässt beide Geräte mit echter Oberfläche auf den
 * Tisch fallen, ohne Intro steht alles auf einmal da.
 *
 * Fehler halten den Start nicht auf: Scheitert ein Schritt (oder dauert er zu lange), geht es ohne
 * ihn weiter – die Nervbox zeigt dann ihre eigene Fehlermeldung bzw. der Mixer sein dunkles Gehäuse
 * mit „Neu laden“.
 */
@Injectable({ providedIn: 'root' })
export class BootService {
  private readonly injector = inject(Injector);
  private readonly config = inject(ConfigService);
  private readonly sounds = inject(SoundService);
  private readonly deckView = inject(DeckViewService);

  private readonly steps: Step[] = [
    {
      id: 'daten',
      label: 'LADE SOUNDS …',
      weight: 0.34,
      timeoutMs: 20_000,
      pending: 0,
      used: false,
    },
    {
      id: 'modul',
      label: 'LADE 3D-TISCH …',
      weight: 0.3,
      timeoutMs: 20_000,
      pending: 0,
      used: false,
    },
    {
      id: 'mixer',
      label: 'LADE MIXER …',
      weight: 0.26,
      timeoutMs: 14_000,
      pending: 0,
      used: false,
    },
  ];
  private started = false;
  private building = false;
  private built = false;
  private finished = false;
  private resolveLoaded!: () => void;

  /** Alle Lade-Schritte sind erledigt (auch gescheiterte) und die Nervbox ist gerendert. */
  readonly loaded = new Promise<void>((resolve) => (this.resolveLoaded = resolve));

  /**
   * Bilder (Avatare, GIFs im Chat) dürfen laden. Bis alles Nötige da ist, halten sie sich zurück:
   * Auf einer langsamen Leitung nähmen sie den Bundles sonst die Bandbreite weg (gemessen mit
   * „Fast 3G“: Das 3D-Modul lud neben GIFs und einem Avatar 16 s lang, ohne sie 2,6 s).
   */
  readonly images = signal(false);

  constructor() {
    void this.loaded.then(() => this.images.set(true));
  }

  /** Laden anstoßen (einmal, beim Start der App). */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.add(
      'daten',
      Promise.all([
        firstValueFrom(this.config.loadConfig()),
        firstValueFrom(this.sounds.loadSounds()),
        firstValueFrom(this.sounds.loadTags()).catch(() => undefined),
      ]).then(
        // die Pads stehen im DOM, bevor die Anzeige verschwindet
        () => this.rendered(),
        () => this.rendered(),
      ),
    );
    if (this.deckView.available()) this.add('modul', this.deckView.preload3d());
    this.add('mixer', this.deckView.preloadMixer());
    this.report();
  }

  /** Weiteren Ladevorgang zu einem Schritt zählen (z. B. das Modul des Intros). */
  add(step: BootStep, work: Promise<unknown>): void {
    const s = this.steps.find((x) => x.id === step);
    if (!s || this.finished) return;
    s.used = true;
    s.pending++;
    let open = true;
    const settle = (): void => {
      if (!open) return;
      open = false;
      s.pending--;
      this.report();
    };
    work.then(settle, settle);
    setTimeout(settle, s.timeoutMs);
  }

  /**
   * Letzter Schritt nach dem Laden: Die 3D-Szene wird gebaut. Das blockiert kurz – deshalb erst den
   * Text setzen und ein Bild malen lassen. Danach {@link ready} aufrufen.
   */
  async build(label = 'STELLE TISCH AUF …'): Promise<void> {
    this.building = true;
    this.report(label);
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      setTimeout(resolve, 250);
    });
  }

  /** Alles steht: 100 %. Mit `label` z. B. der Hinweis auf die Einschalt-Taste. */
  ready(label = 'BEREIT'): void {
    this.built = true;
    this.report(label);
  }

  /**
   * Einschalt-Taste in der Ladeanzeige zeigen (Browser sperrt Ton ohne Geste). `onPower` läuft noch
   * im Klick bzw. Tastendruck. Ohne Ladeanzeige (z. B. Tests einzelner Seiten) sofort.
   */
  gate(onPower: () => void): void {
    if (window.nbBoot) window.nbBoot.gate(onPower);
    else onPower();
  }

  /** Ladeanzeige ausblenden: Die Oberfläche bzw. das Intro übernimmt. */
  done(): void {
    this.finished = true;
    this.images.set(true);
    window.nbBoot?.done();
  }

  /** erledigter Anteil 0…1 und der Schritt, der gerade läuft */
  private report(label?: string): void {
    const used = this.steps.filter((s) => s.used);
    const wantsBuild = this.deckView.available();
    const total = used.reduce((sum, s) => sum + s.weight, 0) + (wantsBuild ? BUILD_WEIGHT : 0) || 1;
    const doneWeight = used.reduce((sum, s) => sum + (s.pending === 0 ? s.weight : 0), 0);
    const current = used.find((s) => s.pending > 0);
    if (!current && this.started && !this.finished) this.resolveLoaded();
    if (this.finished) return;
    const share = (w: number): number => PROGRAM + (1 - PROGRAM) * (w / total);
    if (this.built || (!current && !wantsBuild && this.started)) {
      window.nbBoot?.set(1, 1, label ?? 'BEREIT');
    } else if (current) {
      window.nbBoot?.set(share(doneWeight), share(doneWeight + current.weight), current.label);
    } else {
      // alles geladen, die Szene wird gebaut: Stand sofort zeigen – gleich steht das Bild kurz
      window.nbBoot?.set(
        share(doneWeight),
        1,
        label ?? (this.building ? undefined : 'STELLE TISCH AUF …'),
        this.building,
      );
    }
  }

  /** Angular hat gerendert (mit Rückfall, falls der Tab im Hintergrund liegt). */
  private rendered(): Promise<void> {
    return new Promise((resolve) => {
      afterNextRender({ read: () => resolve() }, { injector: this.injector });
      setTimeout(resolve, 400);
    });
  }
}
