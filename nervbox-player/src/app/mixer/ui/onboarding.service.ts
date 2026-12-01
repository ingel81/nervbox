import { Injectable, inject, signal } from '@angular/core';
import { AuthService } from '../../core/services/auth.service';
import { SoundService } from '../../core/services/sound.service';
import { SourceStore } from '../engine/sources.service';
import { TICKS, newProject } from '../state/project.model';
import type { Project, SourceRef } from '../state/project.model';
import { addClip, makeClip, setFade, setTrack } from '../state/project.ops';
import { ProjectStore } from '../state/project.store';
import { MixerActions } from './actions.service';
import { MixerUi } from './mixer-ui.service';

const TOUR_KEY = 'nervbox-mixer-tour';
/** gesetzt, sobald das Beispielprojekt einmal auf dem Band lag */
const EXAMPLE_KEY = 'nervbox-mixer-example';

interface TourStep {
  target: string;
  title: string;
  text: string;
  on: 'top' | 'bottom' | 'left' | 'right';
}

/** Die vier Schritte der Tour – am mitgelieferten Beispielprojekt */
const STEPS: readonly TourStep[] = [
  {
    target: '[data-tour="mx-drawer"]',
    on: 'right',
    title: 'Pad aufs Band ziehen',
    text: 'Hier liegen dieselben Pads wie auf der Nervbox. Klick = anhören (nur du hörst es), ziehen = aufs Band, Doppelklick = an den Leuchtfaden.',
  },
  {
    target: '.nk-tape .nk-clip',
    on: 'bottom',
    title: 'Kante ziehen = kürzen',
    text: 'Jeder Clip hat links und rechts einen Griff. Zieh ihn nach innen, bis nur noch das Beste übrig ist. Verloren geht dabei nichts.',
  },
  {
    target: '[data-tour="mx-fx"]',
    on: 'top',
    title: 'Effekt drücken',
    text: 'Clip antippen, dann eine Effekttaste: kurz drücken = bleibt drin, gedrückt halten = nur vorhören.',
  },
  {
    target: '[data-tour="mx-send"]',
    on: 'left',
    title: 'AUF DIE BOX',
    text: 'Fertig? Dann wird dein Mix ein neues Pad auf der Nervbox. Alles lässt sich rückgängig machen, gesichert wird von selbst.',
  },
];

/**
 * Einstieg beim ersten Besuch: ein Beispielprojekt aus Sounds, die es auf der Box gibt, und eine
 * kurze Tour in vier Schritten (Shepherd wie bei der Nervbox, eigener Merker im Browser).
 */
@Injectable({ providedIn: 'root' })
export class MixerOnboarding {
  private readonly auth = inject(AuthService);
  private readonly sounds = inject(SoundService);
  private readonly sources = inject(SourceStore);
  private readonly store = inject(ProjectStore);
  private readonly actions = inject(MixerActions);
  private readonly ui = inject(MixerUi);

  private tour: { cancel(): void; isActive(): boolean } | null = null;
  /** Läuft gerade eine Tour? (Der Anmelde-Hinweis tritt dann zurück.) */
  readonly touring = signal(false);
  /** Die Tour lief in dieser Sitzung schon für einen nicht eingeloggten Besucher */
  private guestSeen = false;

  private key(): string {
    const user = this.auth.currentUser()?.username;
    return user ? `${TOUR_KEY}-${user}` : TOUR_KEY;
  }

  /** Tour schon gesehen (oder abgebrochen)? */
  tourSeen(): boolean {
    try {
      return localStorage.getItem(this.key()) === '1';
    } catch {
      return true;
    }
  }

  private markSeen(): void {
    try {
      localStorage.setItem(this.key(), '1');
    } catch {
      /* privater Modus: dann kommt die Tour beim nächsten Mal wieder */
    }
  }

  /**
   * Gab es das Beispielprojekt in diesem Browser schon? Der Merker wird erst gesetzt, wenn es
   * wirklich auf dem Band lag – wird das erste Öffnen unterbrochen (Seite neu geladen, Sounds
   * noch nicht da), kommt es beim nächsten Mal.
   */
  exampleSeen(): boolean {
    try {
      return localStorage.getItem(EXAMPLE_KEY) === '1';
    } catch {
      return true;
    }
  }

  /**
   * Beispielprojekt aufs leere Band legen: drei kurze Sounds auf Spur 1, zwei auf Spur 2 und ein
   * langer leise darunter – genommen werden die meistgespielten der Box. Fehlt ein Sound oder
   * lässt er sich nicht laden, wird er übersprungen. Liefert, ob etwas auf dem Band liegt.
   *
   * `guest`: Vorführstück für nicht eingeloggte Besucher. Es liegt nur im Speicher (ohne
   * Rückgängig-Schritt) und hinterlässt keinen Merker – nach dem Login kommt das echte Projekt.
   */
  async buildExample(opts: { guest?: boolean } = {}): Promise<boolean> {
    const pool = this.sounds
      .sounds()
      .filter((s) => s.enabled && s.durationMs > 300)
      .sort((a, b) => (b.playCount ?? 0) - (a.playCount ?? 0));
    const shorts = pool.filter((s) => s.durationMs >= 700 && s.durationMs <= 3500).slice(0, 5);
    const bed = pool.find((s) => s.durationMs >= 8000 && s.durationMs <= 25000);
    if (shorts.length === 0 && !bed) return false;

    const load = async (hash: string): Promise<{ id: string; ref: SourceRef } | null> => {
      const sound = pool.find((s) => s.hash === hash);
      if (!sound) return null;
      const src = this.actions.padSource(sound);
      const buffer = await this.sources.load(src.id, src.ref);
      return buffer
        ? { id: src.id, ref: { ...src.ref, ticks: this.sources.ticksOf(buffer) } }
        : null;
    };

    // Das Laden dauert: Wird inzwischen etwas am Band getan oder das Projekt gewechselt, bleibt
    // das Beispiel weg (es darf nie fremde Arbeit überschreiben).
    const base = this.store.project();
    let project: Project = { ...newProject(base.name), id: base.id, createdAt: base.createdAt };
    const [voices, noises, music] = project.tracks;
    project = setTrack(project, voices.id, { name: 'Stimmen' });
    project = setTrack(project, noises.id, { name: 'Geräusche' });
    project = setTrack(project, music.id, { name: 'Musik', gain: 0.55 });

    let placed = 0;
    // Spur 1: drei Sounds mit Lücken · Spur 2: zwei Sounds dazwischen
    const plan: { hash: string | undefined; track: string; at: number }[] = [
      { hash: shorts[0]?.hash, track: voices.id, at: 0.3 },
      { hash: shorts[3]?.hash, track: noises.id, at: 2.0 },
      { hash: shorts[1]?.hash, track: voices.id, at: 3.4 },
      { hash: shorts[4]?.hash, track: noises.id, at: 5.8 },
      { hash: shorts[2]?.hash, track: voices.id, at: 8.4 },
    ];
    let cursor = 0;
    for (const step of plan) {
      if (!step.hash) continue;
      const src = await load(step.hash);
      if (!src) continue;
      // nie in den vorigen Clip derselben Spur hinein
      const start = Math.max(step.at * TICKS, step.track === voices.id ? cursor : 0);
      const clip = makeClip(src.id, src.ref, start);
      project = addClip(project, step.track, clip, src.id, src.ref);
      if (step.track === voices.id) cursor = start + src.ref.ticks + 0.4 * TICKS;
      placed++;
    }
    if (bed) {
      const src = await load(bed.hash);
      if (src) {
        const clip = makeClip(src.id, src.ref, 0);
        project = addClip(project, music.id, clip, src.id, src.ref);
        project = setFade(project, clip.id, 'in', 1.2 * TICKS);
        project = setFade(project, clip.id, 'out', 2.2 * TICKS);
        placed++;
      }
    }
    if (placed === 0 || this.store.project() !== base) return false;
    const example = project;
    if (opts.guest) {
      this.store.load({ ...example, name: 'Beispiel' });
      this.ui.zoomAll();
      return true;
    }
    this.store.apply('BEISPIEL', () => example);
    this.ui.zoomAll();
    try {
      localStorage.setItem(EXAMPLE_KEY, '1');
    } catch {
      /* privater Modus */
    }
    return true;
  }

  /**
   * Sah der Besucher die Tour schon ausgeloggt (in dieser Sitzung)? Dann gilt sie nach dem Login
   * als gesehen und wird für den Benutzer gemerkt, statt gleich noch einmal zu laufen.
   */
  adoptGuestTour(): boolean {
    if (!this.guestSeen) return false;
    this.markSeen();
    return true;
  }

  /**
   * Tour starten (einmal). `onStep` meldet den Schritt fürs LCD. `guest`: für nicht eingeloggte
   * Besucher auf der gesperrten Oberfläche – gemerkt wird das nur bis zum Neuladen, nichts landet
   * im localStorage.
   */
  async startTour(
    onStep: (index: number, total: number, title: string) => void,
    opts: { guest?: boolean } = {},
  ): Promise<void> {
    if (this.tour?.isActive()) return;
    const { default: Shepherd } = await import('shepherd.js');
    const tour = new Shepherd.Tour({
      useModalOverlay: true,
      defaultStepOptions: {
        classes: 'nervbox-tour-step',
        cancelIcon: { enabled: false },
        canClickTarget: false,
        modalOverlayOpeningPadding: 7,
        modalOverlayOpeningRadius: 10,
      },
    });
    const total = STEPS.length;
    STEPS.forEach((step, i) => {
      // Ziel fehlt (z. B. kein Clip auf dem Band): Schritt auslassen
      if (!document.querySelector(step.target)) return;
      tour.addStep({
        id: `mixer-${i}`,
        title: step.title,
        text: `${step.text}<br><span class="nk-tour__step">${i + 1} / ${total}</span>`,
        attachTo: { element: step.target, on: step.on },
        when: { show: () => onStep(i, total, step.title) },
        buttons: [
          { text: 'Tour beenden', secondary: true, action: () => tour.cancel() },
          {
            text: i === total - 1 ? 'FERTIG' : 'WEITER',
            action: () => (i === total - 1 ? tour.complete() : tour.next()),
          },
        ],
      });
    });
    const finish = () => {
      if (opts.guest) this.guestSeen = true;
      else this.markSeen();
      this.tour = null;
      this.touring.set(false);
      this.ui.gesture.set(null);
    };
    tour.on('complete', finish);
    tour.on('cancel', finish);
    this.tour = tour;
    this.touring.set(true);
    tour.start();
  }

  /** Tour abbrechen (Gerät wird verlassen, Esc). Liefert true, wenn eine lief. */
  cancelTour(): boolean {
    if (!this.tour?.isActive()) return false;
    this.tour.cancel();
    return true;
  }

  /** Weiter zum nächsten Schritt (Enter). */
  nextTourStep(): boolean {
    const tour = this.tour as unknown as { isActive(): boolean; next(): void } | null;
    if (!tour?.isActive()) return false;
    tour.next();
    return true;
  }
}
