import {
  Injectable,
  Injector,
  Type,
  afterNextRender,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import type { DeckRelief } from '../../components/deck3d/deck-relief';
import type { DeckScene } from '../../components/deck3d/deck-scene';
import type {
  DeckViewCallbacks,
  DeckViewElements,
  DeckViewEngine,
} from '../../components/deck3d/deck-view-engine';
import { layoutRectOf } from '../../components/deck3d/deck-layout-shim';
import { DeckPower, PowerLamp, PowerTiming } from '../../components/deck3d/deck-power';
import { DeviceSlide, slideDevices } from '../../components/deck3d/deck-slide';
import { hasWebGL, isWeakDevice, isWebKitEngine } from '../../components/deck3d/deck-support';
import { ActiveDeviceService, DeviceId } from './active-device.service';

/** localStorage: '1' = Gerät in 3D auf dem Tisch */
const STORAGE_KEY = 'nervbox-view-3d';
/** am ausgeblendeten Gerät (CSS: styles/nacht/_20-view3d.scss) */
const AWAY_ATTR = 'data-nb-away';
/** am sichtbaren, aber nicht bedienten Gerät (Nachbar in der 3D-Ansicht, Fahrt, Intro) */
const REST_ATTR = 'data-nb-rest';
/** dazu: Zeiger liegt auf dem Nachbargerät */
const HOVER_ATTR = 'data-nb-hover';
const DEVICES: DeviceId[] = ['nervbox', 'mixer'];
/** Einschalt-Licht des Mixers beim ersten Öffnen (Sekunden ab Ankunft) */
const POWER_ON: PowerTiming = { light0: 0.1, span: 0.7, ramp: 0.16, fade0: 0.9, fade1: 1.45 };
/** Schiebe-Wechsel der flachen Ansicht (ms) */
const SLIDE_MS = 460;
const SLIDE_MS_MOBILE = 340;
/** geparkte 3D-Szene (flach, an der Nervbox) nach so langer Ruhe abbauen: gibt Grafikspeicher frei */
const IDLE_DISPOSE_MS = 10 * 60_000;

type EngineModule = typeof import('../../components/deck3d/deck-view-engine');

function readStored(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * Bühne der Geräte: welche Oberfläche im Slot zu sehen ist, wie zwischen Nervbox und Mixer
 * gewechselt wird, und der Umschalter 2D/3D.
 *
 * - Beide Geräte liegen im Layout im selben Slot (`.app-desk`). In Ruhe ist nur das bediente Gerät
 *   sichtbar und bedienbar; das andere bleibt aufgebaut (Zustand, Ton), ist aber ausgeblendet
 *   und `inert`.
 * - Wechsel: mit 3D-Fähigkeit eine Kamerafahrt über den Tisch (components/deck3d, auch in der
 *   flachen Ansicht), sonst ein seitliches Schieben im Slot (Safari/WebKit, schwache Geräte, Handy);
 *   bei `prefers-reduced-motion` ohne Bewegung.
 * - Der Mixer wird schon beim Start geladen und unbedient in den Slot gehängt ({@link preloadMixer},
 *   unter der Ladeanzeige): Er fällt im Intro mit auf den Tisch und ist danach sofort da. Nur wenn
 *   das Laden scheitert oder zu lange dauert, steht ein dunkles Gehäuse im Slot; kommt das Gerät
 *   später, schaltet es sich beim ersten Öffnen sichtbar ein (Einschalt-Licht wie im Intro).
 * - In der 3D-Ansicht ragt das andere Gerät am Bildrand ins Bild – mit seiner echten Oberfläche,
 *   aber nicht bedienbar. Ein Klick darauf wechselt dorthin (components/deck3d/deck-neighbor.ts).
 * - Umschalter 2D/3D: flache Oberfläche oder das bediente Gerät in Schrägansicht auf dem Tisch.
 *   Nur auf dem Desktop mit Maus und WebGL; der Zustand bleibt im Browser gespeichert und gilt für
 *   beide Geräte.
 * - Die 3D-Szene wird erst bei Bedarf nachgeladen und gebaut. In der flachen Ansicht bleibt sie
 *   danach „geparkt“ (gebaut, aber unsichtbar und vom DOM gelöst), damit die nächste Fahrt ohne
 *   Aufbauzeit startet; das Intro übergibt seine Szene dafür gleich mit.
 */
@Injectable({ providedIn: 'root' })
export class DeckViewService {
  private readonly devices = inject(ActiveDeviceService);
  private readonly injector = inject(Injector);
  private readonly desktop = window.matchMedia('(min-width: 769px) and (pointer: fine)');
  private readonly mobile = window.matchMedia('(max-width: 768px)');
  private readonly reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  private readonly capable = hasWebGL() && !isWeakDevice() && !isWebKitEngine();
  /** Umschalter anbieten? (zugleich: Gerätewechsel als Kamerafahrt) */
  readonly available = signal(this.capable && this.desktop.matches);
  /** 3D-Ansicht eingeschaltet */
  readonly is3d = signal(false);
  /** Mixer-Slot im DOM (ab dem ersten Öffnen dauerhaft) */
  readonly mixerMounted = signal(false);
  /** nachgeladene Mixer-Komponente; bis dahin zeigt die Shell das dunkle Gehäuse */
  readonly mixerComponent = signal<Type<unknown> | null>(null);
  /** Nachladen des Mixers fehlgeschlagen (offline, Deploy während der Sitzung) */
  readonly mixerFailed = signal(false);

  /** 3D-Ansicht; kann geparkt sein (`live` = hängt am DOM) */
  private engine: DeckViewEngine | null = null;
  private module: EngineModule | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private prepareTimer: ReturnType<typeof setTimeout> | null = null;
  /** solange das Intro läuft, gehört das Gerät ihm */
  private introRunning = false;
  /** Gerät, das im Slot zu sehen ist bzw. zu dem die Fahrt gerade führt */
  private shown: DeviceId = 'nervbox';
  private started = false;
  private seq = 0;
  private slide: DeviceSlide | null = null;
  /** je Gerät das Element, das zuletzt den Fokus hatte */
  private readonly lastFocus: Partial<Record<DeviceId, HTMLElement>> = {};
  private mixerLoad: Promise<void> | null = null;
  /** das eingehängte Gerät hat seine Daten (Projekt, Tonmaterial) – meldet das Mixer-Modul */
  private mixerReady: Promise<void> = Promise.resolve();
  /** Start der App läuft: Der Mixer wird vorgeladen, noch bevor ihn jemand sieht */
  private booting = false;
  private mixerEl: HTMLElement | null = null;
  /** Einschalt-Licht über dem Mixer, solange er noch nicht eingeschaltet ist */
  private power: DeckPower | null = null;
  private powerLamp: PowerLamp = { au: 0, av: 0, radius: 1, cos: 1 };
  private powering = false;
  private mixerPowered = false;

  constructor() {
    this.desktop.addEventListener('change', (e) => {
      this.available.set(this.capable && e.matches);
      // Handybreite: sofort flach – der gespeicherte Wunsch bleibt erhalten und gilt wieder,
      // sobald das Fenster breit genug ist
      if (!e.matches) {
        if (this.is3d()) this.leave(false);
        this.dropParkedEngine();
      } else {
        this.restore();
      }
    });
    // Gerätewechsel (Deck-Taste, Pad-Menü, Browser-Zurück, Link): Bühne nachführen
    effect(() => {
      const id = this.devices.active();
      const animate = this.started;
      this.started = true;
      untracked(() => void this.show(id, animate));
    });
  }

  /** Gespeicherter Wunsch (und hier überhaupt möglich)? */
  wants3d(): boolean {
    return this.available() && readStored() === '1';
  }

  toggle(): void {
    const on = !this.is3d();
    try {
      localStorage.setItem(STORAGE_KEY, on ? '1' : '0');
    } catch {
      /* privater Modus: dann eben nur für diese Sitzung */
    }
    if (on) void this.enter(true);
    else this.leave(true);
  }

  /** App-Start ohne 3D-Intro: gespeicherte Ansicht direkt herstellen. */
  restore(): void {
    if (this.wants3d() && !this.is3d()) void this.enter(false);
  }

  /**
   * Das Intro meldet Anfang und Ende. Währenddessen bewegt es das Gerät selbst; die Ansicht wird
   * schon vorab geladen, damit die Übergabe der Szene ohne Lücke gelingt.
   */
  setIntroRunning(on: boolean, withMixer = true): void {
    this.introRunning = on;
    if (on && this.available()) void this.load().catch(() => undefined);
    // im Intro fallen beide Geräte auf den Tisch: Der Mixer ist zu sehen, aber nicht bedienbar.
    // Auf dem Handy fällt nur die Nervbox (`withMixer` false) – der Mixer bleibt ausgeblendet,
    // sonst läge er unprojiziert im Slot über ihr.
    if (on) this.stage(this.shown, withMixer);
    else this.restore();
  }

  /**
   * Das Intro gibt die Geräte frei und endet flach: nur noch das bediente Gerät zeigen – bevor die
   * Projektion entfällt (sonst läge der Mixer für ein Bild im Slot über der Nervbox).
   */
  introRelease(): void {
    this.stage(this.shown, false);
  }

  /** Das Intro endet in der Schrägansicht und übergibt seine Szene samt Reliefs beider Geräte. */
  async adopt(
    scene: DeckScene,
    relief: DeckRelief,
    mixerRelief: DeckRelief | null = null,
  ): Promise<void> {
    const nervbox = scene.main.el;
    this.is3d.set(true);
    // sofort: das Gerät muss über dem 3D-Canvas bleiben, auch falls das Modul noch lädt
    document.documentElement.classList.add('nb-3d');
    try {
      if (!nervbox || !scene.unit('mixer')) throw new Error('Szene ohne Geräte');
      const mod = this.module ?? (await this.load());
      this.dropParkedEngine();
      const els: DeckViewElements = { nervbox, mixer: this.elements().mixer };
      this.engine = new mod.DeckViewEngine(els, this.callbacks(), scene);
      this.engine.activate(els, 'nervbox', { tilted: true, relief, mixerRelief });
      this.engine.setPower('mixer', this.mixerPowered ? 1 : 0);
      this.stage(this.shown, true);
      // während des Nachladens schon wieder abgewählt?
      if (!this.is3d()) this.engine.exit(true);
    } catch (err) {
      console.warn('[3D-Ansicht] Übernahme fehlgeschlagen:', err);
      relief.dispose();
      mixerRelief?.dispose();
      scene.dispose();
      document.documentElement.classList.remove('nb-3d');
      this.is3d.set(false);
      this.stage(this.shown, false);
    }
  }

  /**
   * Das Intro endet flach: Seine gebaute Szene (schon vom DOM gelöst) parken, statt sie abzubauen –
   * die erste Kamerafahrt zum Mixer startet dann sofort.
   */
  keepScene(scene: DeckScene): void {
    const nervbox = this.elements().nervbox;
    if (!this.available() || this.engine || !nervbox) {
      scene.dispose();
      return;
    }
    void this.load().then(
      (mod) => {
        if (this.engine || !this.available()) {
          scene.dispose();
          return;
        }
        this.engine = new mod.DeckViewEngine(
          { nervbox, mixer: this.elements().mixer },
          this.callbacks(),
          scene,
        );
        this.engine.setPower('mixer', this.mixerPowered ? 1 : 0);
        this.scheduleIdleDispose();
      },
      () => scene.dispose(),
    );
  }

  /**
   * Der Benutzer steuert die Mixer-Taste an (Zeiger darüber, Fokus): Mixer und 3D-Modul laden und
   * die Szene schon bauen, damit der Wechsel ohne Wartezeit startet. Das Bauen blockiert kurz –
   * deshalb erst, wenn der Zeiger `dwellMs` auf der Taste ruht (nicht beim bloßen Überfahren).
   */
  prepare(dwellMs = 0): void {
    void this.loadMixer();
    if (this.available()) void this.load().catch(() => undefined);
    this.cancelPrepare();
    this.prepareTimer = setTimeout(() => {
      this.prepareTimer = null;
      void this.prewarm();
    }, dwellMs);
  }

  /** Zeiger hat die Mixer-Taste wieder verlassen. */
  cancelPrepare(): void {
    if (this.prepareTimer) clearTimeout(this.prepareTimer);
    this.prepareTimer = null;
  }

  /** DOM-Oberseite des Mixers im Slot (auch das dunkle Gehäuse), solange er eingehängt ist. */
  mixerElement(): HTMLElement | null {
    return this.elements().mixer;
  }

  /** Ist das 3D-Modul schon geladen? */
  get moduleReady(): boolean {
    return !!this.module;
  }

  /** Start der App: 3D-Modul laden (ohne 3D-Fähigkeit sofort fertig). Löst immer auf. */
  preload3d(): Promise<void> {
    if (!this.available()) return Promise.resolve();
    return this.load().then(
      () => undefined,
      () => undefined,
    );
  }

  /**
   * Start der App: Mixer laden und unbedient in den Slot hängen – unter der Ladeanzeige, bevor
   * irgendetwas zu sehen ist. Er ist dann von Anfang an da (Intro, Nachbar in der 3D-Ansicht, erster
   * Wechsel ohne Wartezeit). Unbedient liest er nur: kein Ton, keine Tour, kein Speichern.
   * Löst immer auf, auch wenn das Laden scheitert (dann bleibt das dunkle Gehäuse mit „Neu laden“).
   */
  async preloadMixer(): Promise<void> {
    this.booting = true;
    try {
      this.mountMixer();
      await this.mixerLoad;
      if (this.mixerFailed()) return;
      await this.mixerReady;
      await this.rendered();
      this.syncMixerElement();
      await this.warmPaint();
    } finally {
      this.booting = false;
    }
  }

  /**
   * Das ausgeblendete Gerät (beim Start der frisch eingehängte Mixer, bei einem Link in den Mixer
   * die Nervbox) einmal malen lassen, solange die Ladeanzeige alles verdeckt. Sonst baut der Browser
   * seine Oberfläche erst beim ersten Wechsel auf – das stockte sichtbar (rund 350 ms mitten im
   * Schieben bzw. zu Beginn der Kamerafahrt).
   */
  private async warmPaint(): Promise<void> {
    const el = this.elements()[this.shown === 'mixer' ? 'nervbox' : 'mixer'];
    const screen = document.getElementById('nb-boot');
    if (!el || !screen || screen.classList.contains('nb-boot--out')) return;
    if (!el.hasAttribute(AWAY_ATTR)) return;
    el.removeAttribute(AWAY_ATTR);
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      setTimeout(resolve, 400);
    });
    // zurück in den Zustand der Bühne (unbedient: ausgeblendet)
    this.stage(this.shown, this.devices.travelling() || this.introBoth() || this.neighborShown());
  }

  /**
   * Start ohne 3D-Intro: gespeicherte 3D-Ansicht herstellen bzw. die Szene für die erste
   * Kamerafahrt schon bauen – unter der Ladeanzeige, damit später nichts ruckelt.
   */
  async warmUp(): Promise<void> {
    if (this.wants3d() && !this.is3d()) await this.enter(false);
    else await this.prewarm();
  }

  /**
   * Nachladen des Mixers ist fehlgeschlagen (Taste am dunklen Gehäuse): Seite neu laden. Ein
   * gescheitertes `import()` merkt sich der Browser für die ganze Sitzung – ein zweiter Versuch
   * käme nie beim Server an. Die Adresse steht schon auf `/?view=mixer`, man landet also wieder hier
   * (und bekommt nach einem Deploy gleich die neue Version).
   */
  retryMixer(): void {
    window.location.reload();
  }

  /**
   * Bildschirmpunkt → Punkt im unverzerrten Layout (in der flachen Ansicht unverändert). Gilt für
   * das bediente Gerät; mit `within` für das Gerät, in dem dieses Element liegt.
   */
  unproject(x: number, y: number, within?: Element | null): { x: number; y: number } {
    return this.engine ? this.engine.unproject(x, y, within) : { x, y };
  }

  /**
   * Unverzerrtes Layout-Rechteck eines Elements (dort, wo es ohne 3D-Projektion läge) – das
   * Gegenstück zu {@link unproject} für Zeigermathematik. Flach: `getBoundingClientRect()`.
   */
  layoutRect(el: Element): DOMRect {
    return layoutRectOf(el);
  }

  // ------------------------------------------------------------------ Bühne

  private elements(): Record<DeviceId, HTMLElement | null> {
    return {
      nervbox: document.querySelector<HTMLElement>('.app-desk .app-device--nervbox'),
      mixer: document.querySelector<HTMLElement>('.app-desk .app-device--mixer'),
    };
  }

  /** Angular hat den Slot gerendert (mit Rückfall, falls gerade nichts zu rendern ist). */
  private rendered(): Promise<void> {
    return new Promise((resolve) => {
      let done = false;
      const finish = (): void => {
        if (done) return;
        done = true;
        resolve();
      };
      afterNextRender({ read: finish }, { injector: this.injector });
      requestAnimationFrame(() => requestAnimationFrame(finish));
      // Tab im Hintergrund: Bilder stehen still
      setTimeout(finish, 300);
    });
  }

  /** Bühne auf ein Gerät stellen – als Kamerafahrt, Schiebe-Wechsel oder direkt. */
  private async show(target: DeviceId, animate: boolean): Promise<void> {
    const seq = ++this.seq;
    if (target === 'mixer') this.mountMixer();
    await this.rendered();
    if (seq !== this.seq) return;
    this.syncMixerElement();

    const motion =
      animate &&
      !this.reduced.matches &&
      !this.introRunning &&
      document.visibilityState === 'visible' &&
      this.shown !== target;
    let mod: EngineModule | null = null;
    if (motion && this.available()) {
      try {
        mod = this.module ?? (await this.load());
      } catch (err) {
        console.warn('[3D-Ansicht] nicht verfügbar, wechsle flach:', err);
      }
      if (seq !== this.seq) return;
    }

    const els = this.elements();
    const from = this.shown;
    const fromEl = els[from];
    const toEl = els[target];
    this.slide?.finish();
    // Fokus merken: Nach der Rückkehr steht er wieder dort (Tastaturbedienung)
    const focused = document.activeElement;
    if (from !== target && focused instanceof HTMLElement && fromEl?.contains(focused)) {
      this.lastFocus[from] = focused;
    }
    this.shown = target;
    if (!motion || !fromEl || !toEl) {
      // ohne Bewegung: eine laufende 3D-Ansicht springt mit, sonst nur die Bühne
      if (this.engine?.live) this.engine.travelTo(target, false);
      else this.settle(target);
      return;
    }

    this.devices.setTravelling(true);
    if (mod && this.available()) {
      try {
        // erst projizieren, dann zeigen: Das Ziel erscheint nie unprojiziert im Slot
        this.liveEngine(mod, from).travelTo(target, true);
        this.stage(target, true);
        return;
      } catch (err) {
        console.warn('[3D-Ansicht] Kamerafahrt nicht möglich, wechsle flach:', err);
        this.dropEngine();
      }
    }
    this.stage(target, true);
    this.slide = slideDevices(
      fromEl,
      toEl,
      target === 'mixer' ? 1 : -1,
      this.mobile.matches ? SLIDE_MS_MOBILE : SLIDE_MS,
      () => {
        this.slide = null;
        this.settle(target);
      },
    );
  }

  /**
   * Sichtbarkeit und Bedienbarkeit der Geräte setzen. `both`: Wechsel läuft, beide sind zu sehen;
   * bedienbar ist immer nur das Ziel.
   */
  private stage(active: DeviceId, both: boolean): void {
    const els = this.elements();
    for (const id of DEVICES) {
      const el = els[id];
      if (!el) continue;
      const on = id === active;
      el.toggleAttribute(AWAY_ATTR, !on && !both);
      el.toggleAttribute(REST_ATTR, !on && both);
      if (on || !both) el.removeAttribute(HOVER_ATTR);
      el.inert = !on;
    }
  }

  /** Läuft das Intro mit beiden Geräten (das andere ist dann zu sehen, aber nicht bedienbar)? */
  private introBoth(): boolean {
    const other = this.elements()[this.shown === 'mixer' ? 'nervbox' : 'mixer'];
    return this.introRunning && !!other?.hasAttribute(REST_ATTR);
  }

  /** Zeigt die 3D-Ansicht gerade auch das nicht bediente Gerät (als Nachbar am Bildrand)? */
  private neighborShown(): boolean {
    return !!this.engine?.keepsNeighbor;
  }

  /**
   * Wechsel beendet (oder ohne Bewegung): Flach ist nur noch das bediente Gerät da, in der
   * 3D-Ansicht bleibt das andere als Nachbar sichtbar (nicht bedienbar).
   */
  private settle(id: DeviceId): void {
    this.stage(id, this.neighborShown());
    this.devices.setTravelling(false);
    this.focusDevice(id);
    this.powerOnIfReady();
  }

  /**
   * Der Fokus lag im Gerät, das jetzt ruht (`inert` nimmt ihn weg): ins bediente Gerät holen – an
   * die Stelle, wo er dort zuletzt stand, sonst auf das Gerät selbst. Einem Dialog oder Menü wird
   * er nie weggenommen.
   */
  private focusDevice(id: DeviceId): void {
    const els = this.elements();
    const el = els[id];
    if (!el) return;
    const active = document.activeElement;
    const lost =
      !active ||
      active === document.body ||
      DEVICES.some((d) => d !== id && !!els[d]?.contains(active));
    if (!lost) return;
    const last = this.lastFocus[id];
    if (last?.isConnected && el.contains(last)) {
      last.focus({ preventScroll: true });
      return;
    }
    if (!el.hasAttribute('tabindex')) el.tabIndex = -1;
    el.focus({ preventScroll: true });
  }

  // ------------------------------------------------------------------ Mixer nachladen, einschalten

  private mountMixer(): void {
    if (!this.mixerMounted()) this.mixerMounted.set(true);
    void this.loadMixer();
  }

  private loadMixer(): Promise<void> {
    this.mixerLoad ??= import('../../mixer/mixer-device.component').then(
      (m) => {
        this.mixerFailed.set(false);
        // beim Start vorgeladen: Das Gerät ist an, bevor es jemand sieht (kein Einschalt-Licht)
        if (this.booting) this.mixerPowered = true;
        this.mixerReady = m.mixerDeviceReady;
        this.mixerComponent.set(m.MixerDeviceComponent);
        // sobald das Gerät im Slot steht: Bühne, Projektion und Einschalt-Licht übernehmen
        void this.rendered().then(() => this.syncMixerElement());
      },
      (err: unknown) => {
        console.warn('[Mixer] Nachladen fehlgeschlagen:', err);
        this.mixerLoad = null;
        this.mixerFailed.set(true);
      },
    );
    return this.mixerLoad;
  }

  /**
   * Das Mixer-Element im Slot hat gewechselt (dunkles Gehäuse → nachgeladenes Gerät): Zustand der
   * Bühne, Projektion und Einschalt-Licht auf das neue Element übertragen.
   */
  private syncMixerElement(): void {
    const el = this.elements().mixer;
    if (el === this.mixerEl) return;
    const old = this.mixerEl;
    this.mixerEl = el;
    this.power?.dispose();
    this.power = null;
    if (!el) return;
    // erst projizieren bzw. in die laufende Bewegung einhängen, dann einblenden (siehe show)
    this.engine?.setElement('mixer', el);
    if (old) this.slide?.replace(old, el);
    this.stage(this.shown, this.devices.travelling() || this.introBoth() || this.neighborShown());
    if (!this.mixerPowered && !this.reduced.matches) {
      // ausgeschaltet: dunkler Schleier im Licht der Lampe
      const r = layoutRectOf(el);
      this.powerLamp = {
        au: r.width * 0.52,
        av: r.height * 0.52,
        radius: r.width * 0.62 + 260,
        cos: 0.85,
      };
      this.power = new DeckPower(el, { width: r.width, height: r.height }, POWER_ON, 0.5, (e) =>
        this.engine?.offsetOf(e),
      );
      this.power.draw(0, 1, this.powerLamp);
    }
    this.powerOnIfReady();
  }

  /** Der Mixer ist geladen und die Kamera angekommen: Gerät sichtbar einschalten. */
  private powerOnIfReady(): void {
    if (this.mixerPowered || this.powering) return;
    if (this.shown !== 'mixer' || this.devices.travelling() || !this.mixerComponent()) return;
    if (this.mixerEl !== this.elements().mixer) return; // Tausch steht noch aus
    const power = this.power;
    if (!power) {
      this.mixerPowered = true;
      this.engine?.setPower('mixer', 1);
      return;
    }
    this.powering = true;
    let t0 = 0;
    const step = (now: number): void => {
      if (this.power !== power) {
        this.powering = false;
        return;
      }
      t0 ||= now;
      const t = (now - t0) / 1000;
      power.draw(t, 1, this.powerLamp);
      this.engine?.setPower('mixer', Math.min(1, t / 0.35));
      if (t < POWER_ON.fade1) {
        requestAnimationFrame(step);
        return;
      }
      power.dispose();
      this.power = null;
      this.powering = false;
      this.mixerPowered = true;
      this.engine?.setPower('mixer', 1);
    };
    // dem Gerät zwei Bilder geben, um seine Oberfläche aufzubauen
    requestAnimationFrame(() => requestAnimationFrame(step));
  }

  // ------------------------------------------------------------------ 3D

  private async load(): Promise<EngineModule> {
    this.module ??= await import('../../components/deck3d/deck-view-engine');
    return this.module;
  }

  private callbacks(): DeckViewCallbacks {
    return {
      onExited: () => this.onExited(),
      onArrived: (id) => {
        if (id === this.shown) this.settle(id);
      },
      onLost: () => {
        // WebGL-Kontext weg: flach weiter, nicht von selbst neu aufbauen
        this.engine = null;
        this.is3d.set(false);
        this.stage(this.shown, false);
      },
      // 3D-Ansicht: Klick auf das Gerät am Bildrand wechselt dorthin – wie die Deck-Taste
      onNeighbor: (id) => {
        if (id === 'mixer') this.devices.openMixer();
        else this.devices.openNervbox();
      },
      // Zeiger auf dem Nachbargerät: Seine Oberfläche hellt sich auf (CSS). Ist der Mixer noch
      // nicht da (Laden gescheitert), wie über der Mixer-Taste einen neuen Versuch vorbereiten
      onNeighborHover: (id, on) => {
        this.elements()[id]?.toggleAttribute(HOVER_ATTR, on);
        if (id !== 'mixer') return;
        if (on) this.prepare(140);
        else this.cancelPrepare();
      },
    };
  }

  /** 3D-Szene vorab bauen und parken (kostet einen Moment – deshalb vor dem Klick). */
  private async prewarm(): Promise<void> {
    // ohne Bewegung gibt es keine Kamerafahrt – dann lohnt der Aufbau vorab nicht
    if (!this.available() || this.engine || this.introRunning || this.reduced.matches) return;
    try {
      const mod = await this.load();
      const els = this.elements();
      if (this.engine || !this.available() || this.introRunning || !els.nervbox) return;
      this.engine = new mod.DeckViewEngine(
        { nervbox: els.nervbox, mixer: els.mixer },
        this.callbacks(),
      );
      this.engine.setPower('mixer', this.mixerPowered ? 1 : 0);
      this.scheduleIdleDispose();
    } catch (err) {
      console.warn('[3D-Ansicht] Vorbereiten fehlgeschlagen:', err);
    }
  }

  /** Ansicht in Betrieb (bei Bedarf bauen bzw. die geparkte aufwecken); die Kamera steht über `focus`. */
  private liveEngine(mod: EngineModule, focus: DeviceId): DeckViewEngine {
    const els = this.elements();
    if (!els.nervbox) throw new Error('Gerät nicht gefunden');
    const view: DeckViewElements = { nervbox: els.nervbox, mixer: els.mixer };
    this.engine ??= new mod.DeckViewEngine(view, this.callbacks());
    if (!this.engine.live) {
      this.engine.activate(view, focus);
      this.engine.setPower('mixer', this.mixerPowered ? 1 : 0);
    }
    this.cancelIdleDispose();
    return this.engine;
  }

  private dropEngine(): void {
    this.cancelIdleDispose();
    this.engine?.dispose();
    this.engine = null;
  }

  private dropParkedEngine(): void {
    if (this.engine && !this.engine.live) this.dropEngine();
  }

  private cancelIdleDispose(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  /**
   * Geparkte Szene nach langer Ruhe abbauen. Am Mixer bleibt sie (die Rückfahrt kommt bestimmt);
   * in der 3D-Ansicht ist sie ohnehin in Betrieb.
   */
  private scheduleIdleDispose(): void {
    this.cancelIdleDispose();
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (!this.engine || this.engine.live) return;
      if (this.shown === 'mixer') this.scheduleIdleDispose();
      else this.dropEngine();
    }, IDLE_DISPOSE_MS);
  }

  private async enter(animate: boolean): Promise<void> {
    if (!this.available() || this.introRunning) return;
    this.is3d.set(true);
    if (this.engine?.live) {
      // läuft gerade aus oder fährt flach zwischen den Geräten → Schrägansicht dazu
      this.engine.enter(animate);
      this.stage(this.shown, true);
      return;
    }
    try {
      const mod = await this.load();
      // inzwischen wieder abgewählt oder Intro gestartet?
      if (!this.is3d() || this.introRunning) return;
      // erst projizieren, dann zeigen: Das Nachbargerät erscheint nie unprojiziert im Slot
      this.liveEngine(mod, this.shown).enter(animate);
      this.stage(this.shown, true);
    } catch (err) {
      console.warn('[3D-Ansicht] nicht verfügbar:', err);
      this.dropEngine();
      this.is3d.set(false);
    }
  }

  private leave(animate: boolean): void {
    this.is3d.set(false);
    this.engine?.exit(animate);
  }

  /** Ansicht ist flach und geparkt: Das Nachbargerät verschwindet mit ihr. */
  private onExited(): void {
    this.stage(this.shown, this.devices.travelling());
    // während des Ausblendens wieder eingeschaltet → zurück in die Schrägansicht
    if (this.is3d()) void this.enter(true);
    else this.scheduleIdleDispose();
  }
}
