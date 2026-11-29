import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ViewEncapsulation,
  afterNextRender,
  inject,
  signal,
} from '@angular/core';
import { BootService } from '../../core/services/boot.service';
import { DeckViewService } from '../../core/services/deck-view.service';
import { decideIntroMode, IntroMode } from './intro.config';
import { IntroSound } from './intro-sound';

/** Ist das Modul des Intros nach dem Laden noch nicht da, geht es nach so langer Zeit ohne 3D weiter */
const ENGINE_GRACE_MS = 1500;
const FADE_MS = 450;

type IntroModule = typeof import('./intro-engine');

/**
 * Start der Oberfläche nach dem Laden – mit oder ohne Lade-Intro.
 *
 * Solange die App lädt (Sounds, 3D-Modul, Mixer), steht die Ladeanzeige aus index.html
 * ({@link BootService}). Erst wenn alles da ist, geht es los:
 * - 3D-Intro: Nervbox und Mixer fallen kurz nacheinander auf den Tisch und werden nahtlos zur
 *   echten Oberfläche (das Intro bewegt die echten `.app-device` per CSS-Transform). Ein
 *   Klick/Tap/Taste überspringt. Ist die 3D-Ansicht eingeschaltet, bleiben die Geräte am Ende schräg
 *   auf dem Tisch stehen. Sperrt der Browser Ton ohne Geste, zeigt die Ladeanzeige eine
 *   Einschalt-Taste; das Intro startet, sobald geladen UND eingeschaltet ist.
 * - ohne 3D-Intro (WebKit, schwache Geräte, Link in den Mixer): kurzes Einblenden.
 * - ganz ohne Intro (`?nointro`, reduzierte Bewegung, Tests): Die Oberfläche steht auf einmal da.
 * In allen Fällen wird die 3D-Szene, wo es sie gibt, schon unter der Ladeanzeige gebaut.
 */
@Component({
  selector: 'app-intro',
  standalone: true,
  template: `
    @if (curtain()) {
      <div class="nb-intro-curtain" [class.nb-intro-curtain--out]="fading()"></div>
    }
  `,
  // Globale Regeln: greifen auf das Geräte-Markup in app.ts zu
  encapsulation: ViewEncapsulation.None,
  styles: `
    .nb-intro-curtain {
      position: fixed;
      inset: 0;
      z-index: 0;
      background: #050403;
      pointer-events: none;
      transition: opacity ${FADE_MS}ms ease;
    }
    .nb-intro-curtain--out {
      opacity: 0;
    }
    html.nb-intro .app-device,
    html.nb-intro-handover .app-device {
      position: relative;
      z-index: 1;
    }
    html.nb-intro .app-device {
      pointer-events: none;
      box-shadow:
        inset 0 2px 0 rgb(var(--nk-lamp-rgb) / 0.3),
        inset 2px 0 0 rgb(var(--nk-lamp-rgb) / 0.18),
        inset 0 -4px 0 rgb(0 0 0 / 0.45),
        inset -3px 0 0 rgb(0 0 0 / 0.3);
    }
    html.nb-intro-wait .app-device {
      visibility: hidden;
    }
    html.nb-intro-handover .app-device {
      transition: box-shadow 0.42s ease;
    }
    html.nb-intro-fade .app-device {
      opacity: 0;
      transform: translateY(10px) scale(0.985);
    }
    html.nb-intro-fadein .app-device {
      transition:
        opacity ${FADE_MS}ms ease,
        transform ${FADE_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IntroComponent {
  private readonly destroyRef = inject(DestroyRef);
  private readonly deckView = inject(DeckViewService);
  private readonly boot = inject(BootService);
  private readonly mode: IntroMode = decideIntroMode();
  readonly curtain = signal(this.mode !== 'none');
  readonly fading = signal(false);
  private sound: IntroSound | null = null;
  /** die Einschalt-Taste wartet noch auf den Klick */
  private gateOpen = false;
  private engineLoad: Promise<IntroModule> | null = null;
  private stopEngine: (() => void) | null = null;

  constructor() {
    if (this.mode !== 'none') {
      document.documentElement.classList.add('nb-intro', 'nb-intro-wait');
    }
    if (this.mode === '3d') {
      // das Modul des Intros gehört zum Laden (zählt in der Ladeanzeige mit)
      this.engineLoad = import('./intro-engine');
      this.engineLoad.catch(() => undefined);
      this.boot.add('modul', this.engineLoad);
    }
    afterNextRender(() => void this.start());
    this.destroyRef.onDestroy(() => {
      if (this.stopEngine) this.stopEngine();
      else this.sound?.dispose();
      this.cleanupClasses();
    });
  }

  private async start(): Promise<void> {
    // Die Einschalt-Taste (Ton) wartet neben dem Laden her, nicht danach
    const unlocked = this.mode === '3d' ? this.ensureSound() : Promise.resolve();
    await this.boot.loaded;
    const device = document.querySelector<HTMLElement>('.app-device--nervbox');
    if (this.mode === '3d' && device && this.engineLoad) {
      let running = false;
      try {
        const mod = await Promise.race([
          this.engineLoad,
          new Promise<never>((_, rej) =>
            setTimeout(() => rej(new Error('timeout')), ENGINE_GRACE_MS),
          ),
        ]);
        const endIn3d = this.deckView.wants3d();
        // Handy: nur die Nervbox fällt, der Mixer bleibt ausgeblendet
        const two = !mod.introIsSmall();
        this.deckView.setIntroRunning(true, two);
        running = true;
        const engine = new mod.IntroEngine(
          device,
          two ? this.deckView.mixerElement() : null,
          {
            onStarted: () => {
              this.curtain.set(false);
              this.boot.done();
            },
            onDone: () => {
              this.stopEngine = null;
              this.curtain.set(false);
              this.cleanupClasses();
              this.deckView.setIntroRunning(false);
              this.boot.done();
            },
            onRest: () => this.deckView.introRelease(),
            onHandover3d: (scene, relief, mixerRelief) =>
              void this.deckView.adopt(scene, relief, mixerRelief),
            onSceneFree: (scene) => this.deckView.keepScene(scene),
          },
          { endIn3d, sound: this.sound },
        );
        this.stopEngine = () => engine.dispose();
        // Szene bauen (blockiert kurz) – noch unter der Ladeanzeige
        await this.boot.build();
        if (!engine.prepare()) return;
        this.boot.ready(this.gateOpen ? 'BEREIT · EINSCHALTEN' : 'BEREIT');
        await unlocked;
        engine.start();
        return;
      } catch (err) {
        console.warn('[Intro] 3D nicht verfügbar, nutze Fade:', err);
        this.stopEngine = null;
        if (running) {
          this.deckView.introRelease();
          this.deckView.setIntroRunning(false);
        }
        this.sound?.dispose();
        this.sound = null;
      }
    }
    // ohne 3D-Intro: Szene für die gespeicherte 3D-Ansicht bzw. die erste Kamerafahrt jetzt bauen
    // (nur wenn das 3D-Modul da ist – auf ein hängendes Laden wartet der Start nicht)
    if (this.deckView.available() && this.deckView.moduleReady) {
      await this.boot.build();
      await this.deckView.warmUp();
    }
    this.boot.ready();
    this.boot.done();
    if (this.mode === 'none' || !device) {
      this.cleanupClasses();
      this.curtain.set(false);
      return;
    }
    this.runFade();
  }

  /**
   * Der Aufprall-Sound soll sicher kommen: Sperrt der Browser Ton ohne Nutzergeste, zeigt die
   * Ladeanzeige eine Einschalt-Taste (die Geste gibt den Ton frei). Ist er schon frei oder gibt es
   * kein Web Audio, geht es ohne Halt weiter.
   */
  private async ensureSound(): Promise<void> {
    try {
      this.sound = new IntroSound();
    } catch {
      this.sound = null;
    }
    if (!this.sound?.available || (await this.sound.canPlay())) return;
    this.gateOpen = true;
    await new Promise<void>((resolve) => {
      this.boot.gate(() => {
        // noch innerhalb der Geste: Ton freigeben
        this.sound?.unlock();
        this.gateOpen = false;
        resolve();
      });
    });
  }

  /** Fallback: kurzer 2D-Fade der echten Oberfläche. */
  private runFade(): void {
    const root = document.documentElement.classList;
    root.add('nb-intro-fade');
    root.remove('nb-intro-wait');
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        root.add('nb-intro-fadein');
        root.remove('nb-intro-fade');
        this.fading.set(true);
        setTimeout(() => {
          this.curtain.set(false);
          this.cleanupClasses();
          this.deckView.restore();
        }, FADE_MS + 50);
      });
    });
  }

  private cleanupClasses(): void {
    document.documentElement.classList.remove(
      'nb-intro',
      'nb-intro-wait',
      'nb-intro-fade',
      'nb-intro-fadein',
      'nb-intro-handover',
    );
  }
}
