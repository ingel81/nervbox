import { DeckNeighbor } from './deck-neighbor';
import { DeckRelief } from './deck-relief';
import {
  DeckScene,
  DeckUnit,
  DeckUnitId,
  LampInfo,
  LocalPoint,
  OrbitPose,
  lerpPose,
} from './deck-scene';
import { clamp01, easeInOutCubic, easeInOutSine, lerp, smoothstep } from './deck-util';

/**
 * 3D-Ansicht und Kamerafahrt zwischen den Geräten.
 *
 * 3D-Ansicht: Das bediente Gerät steht dauerhaft in Schrägansicht auf dem Tisch und bleibt voll
 * bedienbar (das echte DOM ist per `matrix3d` auf das Gehäuse projiziert – Klicks, Scrollen, Eingaben
 * und Hotkeys funktionieren unverändert). Nutzt dieselbe Szene und dasselbe Tasten-Relief wie das Intro.
 *
 * Kamerafahrt: Nervbox und Mixer stehen nebeneinander auf dem Tisch. Beim Wechsel fährt die Kamera
 * in etwa einer Sekunde hinüber, in der Mitte leicht zurückgezogen. Das gilt auch in der flachen
 * Ansicht: Dort startet und endet die Fahrt senkrecht über dem Gerät (Matrix = Identität, nahtlos
 * flach) und kippt unterwegs nur leicht an. Während der Fahrt sind beide Oberflächen projiziert, in
 * Ruhe nur die des bedienten Geräts – das andere bleibt als Gehäuse stehen, sein DOM ist ausgeblendet.
 *
 * Nachbargerät: In der 3D-Ansicht ragt das andere Gerät am Bildrand ins Bild – mit seiner echten
 * Oberfläche (das DOM bleibt projiziert, ist aber nicht bedienbar; die Bühne setzt es `inert`).
 * Es ist anklickbar und löst den Wechsel dorthin aus ({@link DeckNeighbor}); unter dem Zeiger hellt
 * sich sein Gehäuse auf. Sein Tasten-Relief ruht, solange nur die Kamera dem Zeiger folgt, und wird
 * einmal genau nachgezogen, sobald das Bild steht (beim Hinein- und Herausfahren jedes vierte Bild).
 * In der flachen Ansicht ist nur das bediente Gerät projiziert.
 *
 * Maus-Parallaxe: Die Kamera folgt dem Mauszeiger um wenige Grad, weich gefedert – so bleibt das
 * 3D-Gefühl beim Bedienen dauerhaft da. Solange eine Maustaste gedrückt ist, steht das Bild still
 * (Klicks treffen exakt, Ziehgesten wie das XY-Pad bleiben ruhig); bei `prefers-reduced-motion`
 * ebenfalls.
 *
 * Leistung: Es läuft KEINE Dauerschleife. Gerendert wird nur, solange sich etwas bewegt (Umschalten,
 * Fahrt, Parallaxe bis zum Einschwingen, Tastendruck, Fenstergröße); im Ruhezustand kostet die
 * Ansicht nichts. Steht die Kamera flach und still, „parkt“ die Ansicht: Sie löst sich vollständig
 * vom DOM (keine Transform, kein Relief, keine Listener, Canvas aus), behält aber die gebaute Szene –
 * der nächste Wechsel startet dann ohne Aufbauzeit ({@link DeckViewEngine.activate}).
 * Das Tasten-Relief gibt es nur in der 3D-Ansicht: Die Fahrt der flachen Ansicht kippt die Kamera
 * kaum an und bleibt ohne Relief flüssig (kein Vermessen und Markieren hunderter Tasten). In der
 * 3D-Ansicht wird während der Fahrt je Bild nur das Relief eines Geräts nachgeführt (abwechselnd).
 */

export interface DeckViewCallbacks {
  /** Ansicht ist wieder flach und steht still: geparkt, nichts hängt mehr am DOM */
  onExited: () => void;
  /** Kamerafahrt ist am Gerät angekommen */
  onArrived: (id: DeckUnitId) => void;
  /** Szene verloren (WebGL-Kontext weg): alles abgebaut, Ansicht ist flach */
  onLost: () => void;
  /** Klick auf das Nachbargerät am Bildrand (3D-Ansicht): dorthin wechseln */
  onNeighbor: (id: DeckUnitId) => void;
  /** Zeiger liegt auf dem Nachbargerät (bzw. nicht mehr): Gelegenheit, es vorab zu laden */
  onNeighborHover: (id: DeckUnitId, on: boolean) => void;
}

/** DOM-Oberseiten der Geräte; der Mixer kann fehlen, solange er noch nie geöffnet wurde */
export interface DeckViewElements {
  nervbox: HTMLElement;
  mixer: HTMLElement | null;
}

const ENTER_S = 1.25;
const EXIT_S = 0.95;
/** Kamerafahrt zwischen zwei Geräten (Sekunden) */
const TRAVEL_S = 1.0;
/** in der Mitte der Fahrt: so weit zieht sich die Kamera zurück (Anteil der Bildhöhe) */
const TRAVEL_PULL = 0.26;
/** flache Ansicht: so weit kippt die Kamera unterwegs in Richtung Schrägansicht (0…1) */
const TRAVEL_TILT = 0.42;
/** Maus-Parallaxe: maximale Kameradrehung (rad) – seitlich ±2,3°, in der Neigung ±1,5° */
const PAR_AZ = 0.04;
const PAR_POLAR = 0.026;
/** Eigenfrequenz der kritisch gedämpften Feder (1/s): weiches An- und Ausschwingen in ~0,6 s */
const PAR_OMEGA = 8;
/** Nachbargerät unter dem Zeiger: so schnell hellt sich sein Gehäuse auf und wieder ab (Sekunden) */
const HOVER_S = 0.16;
/** Hinein- und Herausfahren: Das Nachbargerät führt sein Relief nur in jedem so vielten Bild nach */
const NEIGHBOR_RELIEF_EVERY = 4;
/** Body-Klasse während einer XY-Pad-Geste (core/services/voice-control.service.ts) */
const LIVE_DRAG_CLASS = 'nk-live-drag';

interface Travel {
  from: number;
  to: number;
  /** Fortschritt 0…1 */
  t: number;
  /** Dauer in Sekunden */
  dur: number;
  /** Bogen beim Start (Umkehr mitten in einer Fahrt): klingt ab, damit nichts springt */
  arc0: number;
}

/** localStorage 'nervbox-3d-debug' = '1': Aufbauzeiten in die Konsole */
function debugOn(): boolean {
  try {
    return localStorage.getItem('nervbox-3d-debug') === '1';
  } catch {
    return false;
  }
}

export class DeckViewEngine {
  private readonly scene: DeckScene;
  private readonly reliefs = new Map<DeckUnit, DeckRelief>();
  private poseTop!: OrbitPose;
  private pose3d!: OrbitPose;
  /** geparkt: Szene gebaut, aber nichts hängt am DOM */
  private parked = true;
  /** 0 = flache Draufsicht, 1 = Schrägansicht */
  private p = 0;
  private target = 0;
  /** bedientes Gerät (Ziel der Fahrt) */
  private active: DeckUnit;
  /** Kameralage zwischen den Geräten: Index des Geräts, über dem sie steht (0…n−1, gleitend) */
  private f = 0;
  private travel: Travel | null = null;
  /** Parallaxe: Lage (−1…1), Geschwindigkeit und Ziel aus der Mausposition */
  private readonly par = { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0 };
  /** eine Zeigertaste ist gedrückt → Bild steht still */
  private held = false;
  private raf = 0;
  private last = 0;
  private sceneDirty = true;
  private layoutDirty = false;
  private lastLayout = 0;
  private scrollTimer: ReturnType<typeof setTimeout> | null = null;
  /** Fahrt: welches Gerät in diesem Bild sein Relief nachführt */
  private reliefTurn = 0;
  /** Ruhe: Zähler für das gedrosselte Relief des Nachbargeräts */
  private restTurn = 0;
  /** das Relief des Nachbargeräts hinkt dem Bild hinterher (wird nachgeholt, sobald es steht) */
  private neighborStale = false;
  /** ebenso seine Treffer-Fläche */
  private hitStale = false;
  private flushNeighbor = false;
  /** apply() läuft gerade aus der Bildschleife (dort darf der Nachbar nachhinken) */
  private inFrame = false;
  /** Treffer-Fläche über dem Nachbargerät (nur solange die Ansicht am DOM hängt) */
  private neighbor: DeckNeighbor | null = null;
  /** Nachbargerät unter dem Zeiger: Sein Gehäuse hellt sich auf */
  private hoverUnit: DeckUnit | null = null;
  private disposed = false;
  private readonly motion = window.matchMedia('(prefers-reduced-motion: reduce)');

  private readonly cam: LocalPoint = { u: 0, v: 0, n: 0 };
  private readonly lamp: LampInfo = { u: 0, v: 0, n: 0, au: 0, av: 0, radius: 1, cos: 1 };

  private readonly onResize = () => {
    this.layoutDirty = true;
    this.request();
  };
  private readonly onMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    if (e.buttons === 0) this.held = false; // Loslassen außerhalb des Fensters verpasst
    if (e.buttons !== 0 || this.frozen()) return;
    this.aim(e.clientX, e.clientY);
  };
  private readonly onDown = (e: PointerEvent) => {
    // Bild anhalten: Der Klick soll genau das treffen, was unter dem Zeiger liegt
    this.held = true;
    this.hold();
    const unit = this.unitOf(e.target);
    const relief = unit && this.reliefs.get(unit);
    if (unit && relief) {
      const pt = unit.unproject(e.clientX, e.clientY);
      relief.press(e.target, true, pt.x - this.scene.rect.left, pt.y - this.scene.rect.top);
      this.request();
    }
  };
  private readonly onUp = (e: Event) => {
    this.held = false;
    for (const r of this.reliefs.values()) r.press(null, false);
    if (e instanceof PointerEvent && e.pointerType === 'mouse' && !this.frozen()) {
      this.aim(e.clientX, e.clientY);
    }
    this.request();
  };
  /** Maus verlässt das Fenster: zurück in die Mittellage */
  private readonly onLeave = () => {
    if (this.frozen()) return;
    this.par.tx = 0;
    this.par.ty = 0;
    this.request();
  };
  private readonly onScroll = (e: Event) => {
    const unit = this.unitOf(e.target);
    const relief = unit && this.reliefs.get(unit);
    if (!relief) return;
    relief.onScroll(e.target);
    if (this.scrollTimer) clearTimeout(this.scrollTimer);
    this.scrollTimer = setTimeout(() => {
      this.scrollTimer = null;
      if (this.disposed) return;
      for (const r of this.reliefs.values()) r.settle();
    }, 140);
  };
  private readonly onContextLost = (e: Event) => {
    e.preventDefault();
    this.lose();
  };

  /**
   * Baut die Szene (oder übernimmt die des Intros) und parkt sie. Das dauert einen Moment
   * (Texturen, Gehäuse, Shader) – deshalb vorab, nicht erst beim Klick. Sichtbar wird nichts;
   * los geht es mit {@link activate}.
   */
  constructor(
    els: DeckViewElements,
    private readonly cb: DeckViewCallbacks,
    /** Szene des Intros (statt eine neue zu bauen) */
    adopt?: DeckScene,
  ) {
    const t0 = performance.now();
    this.scene =
      adopt ??
      new DeckScene(
        [
          { id: 'nervbox', el: els.nervbox },
          { id: 'mixer', el: els.mixer },
        ],
        false,
      );
    const scene = this.scene;
    this.active = scene.main;
    scene.canvas.addEventListener('webglcontextlost', this.onContextLost);
    this.resetScene();
    this.computePoses();
    const t1 = performance.now();
    if (!adopt) {
      // Shader übersetzen und Schattenkarte rechnen, ohne etwas zu zeigen
      scene.canvas.style.opacity = '0';
      scene.setPose(this.pose3d);
      scene.warmUp();
    }
    // geparkt: nichts hängt am DOM (bei der Übergabe vom Intro folgt sofort activate())
    for (const u of scene.units) u.setElement(null);
    scene.canvas.style.display = 'none';
    if (debugOn()) {
      console.info(
        `[3D] Szene ${adopt ? 'übernommen' : 'gebaut'}: ${(t1 - t0).toFixed(0)} ms, ` +
          `Shader/erstes Bild: ${(performance.now() - t1).toFixed(0)} ms`,
      );
    }
  }

  /** Licht, Gehäuse und Schatten in den Ruhezustand der Ansicht bringen. */
  private resetScene(): void {
    const scene = this.scene;
    scene.setLamp(1, 0);
    scene.setPower(1);
    scene.setShadowNear(1);
    for (const u of scene.units) {
      u.group.position.copy(u.rest);
      u.group.rotation.set(0, 0, 0);
    }
    scene.setStaticShadows(true);
    scene.canvas.style.transition = '';
    this.hoverUnit = null;
    for (const u of scene.units) u.setHover(0);
  }

  /** Hängt die Ansicht am DOM (nicht geparkt)? */
  get live(): boolean {
    return !this.parked && !this.disposed;
  }

  /**
   * Geparkte Ansicht in Betrieb nehmen: Oberflächen anhängen, Kamera über `focus` stellen.
   * Sichtbar ändert sich dabei nichts (flach: Matrix = Identität) – außer `tilted`: Dann steht die
   * Szene bereits in der Schrägansicht (Übergabe vom Intro, mit dessen Relief).
   */
  activate(
    els: DeckViewElements,
    focus: DeckUnitId,
    opts: { tilted?: boolean; relief?: DeckRelief; mixerRelief?: DeckRelief | null } = {},
  ): void {
    if (this.disposed) return;
    const scene = this.scene;
    if (!this.parked) {
      this.setElement('mixer', els.mixer);
      return;
    }
    this.parked = false;
    scene.main.setElement(els.nervbox);
    scene.unit('mixer')?.setElement(els.mixer);
    if (scene.layoutChanged()) {
      scene.layout();
      this.computePoses();
    }
    this.resetScene();
    this.active = scene.unit(focus) ?? scene.main;
    this.f = this.active.index;
    this.travel = null;
    this.p = this.target = opts.tilted ? 1 : 0;
    Object.assign(this.par, { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0 });
    this.held = false;
    this.last = 0;
    this.layoutDirty = false;
    if (opts.relief) this.reliefs.set(scene.main, opts.relief);
    const mixer = scene.unit('mixer');
    if (opts.mixerRelief && mixer?.el) this.reliefs.set(mixer, opts.mixerRelief);
    else opts.mixerRelief?.dispose();
    this.settleUnits();

    scene.canvas.style.display = '';
    this.neighbor = new DeckNeighbor({
      onHover: (id, on) => this.hoverNeighbor(id, on),
      onPick: (id) => this.cb.onNeighbor(id),
    });
    document.documentElement.classList.add('nb-3d');
    window.addEventListener('resize', this.onResize);
    window.addEventListener('pointermove', this.onMove, { passive: true });
    window.addEventListener('pointerdown', this.onDown, true);
    window.addEventListener('pointerup', this.onUp, true);
    window.addEventListener('pointercancel', this.onUp, true);
    window.addEventListener('blur', this.onUp);
    document.documentElement.addEventListener('mouseleave', this.onLeave);
    document.addEventListener('scroll', this.onScroll, { capture: true, passive: true });
    this.apply();
  }

  private get reduced(): boolean {
    return this.motion.matches;
  }

  /** Gerät, in dessen Oberfläche das Ziel eines Ereignisses liegt */
  private unitOf(target: EventTarget | null): DeckUnit | undefined {
    if (!(target instanceof Node)) return undefined;
    return this.scene.units.find((u) => u.el?.contains(target));
  }

  /** Parallaxe eingefroren: Taste gedrückt, XY-Pad-Geste oder reduzierte Bewegung */
  private frozen(): boolean {
    return this.held || this.reduced || document.body.classList.contains(LIVE_DRAG_CLASS);
  }

  /** Ziel der Parallaxe aus der Mausposition (Bildmitte = Mittellage) */
  private aim(clientX: number, clientY: number): void {
    this.par.tx = Math.max(-1, Math.min(1, (clientX / this.scene.vw - 0.5) * 2));
    this.par.ty = Math.max(-1, Math.min(1, (clientY / this.scene.vh - 0.5) * 2));
    this.request();
  }

  /** Bewegung sofort anhalten (bleibt in der aktuellen Lage) */
  private hold(): void {
    const p = this.par;
    p.tx = p.x;
    p.ty = p.y;
    p.vx = 0;
    p.vy = 0;
  }

  /**
   * Parallaxe einen Zeitschritt weiterführen (kritisch gedämpfte Feder, exakt integriert: kein
   * Überschwingen, kein Zittern). false = eingeschwungen.
   */
  private stepParallax(dt: number): boolean {
    const p = this.par;
    const dx = p.x - p.tx;
    const dy = p.y - p.ty;
    if (
      Math.abs(dx) < 0.0012 &&
      Math.abs(dy) < 0.0012 &&
      Math.abs(p.vx) < 0.004 &&
      Math.abs(p.vy) < 0.004
    ) {
      p.vx = 0;
      p.vy = 0;
      return false;
    }
    const w = PAR_OMEGA;
    const e = Math.exp(-w * dt);
    let t = (p.vx + w * dx) * dt;
    p.x = p.tx + (dx + t) * e;
    p.vx = (p.vx - w * t) * e;
    t = (p.vy + w * dy) * dt;
    p.y = p.ty + (dy + t) * e;
    p.vy = (p.vy - w * t) * e;
    return true;
  }

  private computePoses(): void {
    this.poseTop = this.scene.topPose();
    this.pose3d = this.scene.viewPose();
  }

  // ------------------------------------------------------------------ Geräte

  /** Tasten-Relief nur in der 3D-Ansicht (auch beim Hinein- und Herausfahren) */
  private get reliefWanted(): boolean {
    return this.p > 0 || this.target > 0;
  }

  /** Relief eines projizierten Geräts (bei Bedarf anlegen) */
  private reliefOf(unit: DeckUnit): DeckRelief | null {
    let r = this.reliefs.get(unit);
    if (!r && unit.el) {
      r = new DeckRelief(unit.el);
      this.reliefs.set(unit, r);
    }
    return r ?? null;
  }

  /** Gerät wird (wieder) projiziert bzw. ruht ausgeblendet. */
  private setLive(unit: DeckUnit, live: boolean): void {
    if (live) {
      unit.projecting = true;
      if (this.reliefWanted) this.reliefOf(unit)?.setPaused(false);
    } else {
      this.reliefs.get(unit)?.setPaused(true);
      unit.projecting = false;
      unit.clearCssMatrix();
    }
  }

  /**
   * Bleibt das nicht bediente Gerät sichtbar? In der 3D-Ansicht (auch beim Hinein- und
   * Herausfahren) steht es mit echter Oberfläche am Bildrand; flach ist es ausgeblendet.
   */
  get keepsNeighbor(): boolean {
    return this.live && (this.p > 0 || this.target > 0);
  }

  /** Ruhezustand: flach ist nur das bediente Gerät projiziert, in der 3D-Ansicht beide. */
  private settleUnits(): void {
    const both = this.keepsNeighbor;
    for (const u of this.scene.units) this.setLive(u, both || u === this.active);
  }

  /**
   * DOM-Oberseite eines Geräts setzen oder tauschen (Mixer: Platzhalter → nachgeladenes Gerät).
   * Die neue Oberfläche ist sofort projiziert – es entsteht kein Bild dazwischen.
   */
  setElement(id: DeckUnitId, el: HTMLElement | null): void {
    if (this.disposed || this.parked) return;
    const unit = this.scene.unit(id);
    if (!unit || unit.el === el) return;
    this.reliefs.get(unit)?.dispose();
    this.reliefs.delete(unit);
    unit.setElement(el);
    this.setLive(unit, !!el && (unit === this.active || !!this.travel || this.keepsNeighbor));
    this.sceneDirty = false;
    this.apply();
  }

  /** Betriebs-LED eines Geräts (0 = aus, 1 = an) */
  setPower(id: DeckUnitId, level: number): void {
    if (this.disposed) return;
    this.scene.unit(id)?.setPower(level);
    if (this.parked) return;
    this.sceneDirty = true;
    this.request();
  }

  /** aktuelle Verschiebung einer angehobenen Taste (für das Einschalt-Licht) */
  offsetOf(el: HTMLElement): { ox: number; oy: number } | undefined {
    const unit = this.unitOf(el);
    return unit ? this.reliefs.get(unit)?.offsetOf(el) : undefined;
  }

  // ------------------------------------------------------------------ Nachbargerät

  /** Zeiger (oder Tastaturfokus) liegt auf dem Nachbargerät bzw. nicht mehr. */
  private hoverNeighbor(id: DeckUnitId, on: boolean): void {
    const unit = this.scene.unit(id) ?? null;
    if (on) this.hoverUnit = unit;
    else if (this.hoverUnit === unit) this.hoverUnit = null;
    this.cb.onNeighborHover(id, on);
    this.request();
  }

  /**
   * Treffer-Fläche über das Gerät legen, das gerade nicht bedient wird – nur in der ruhenden
   * 3D-Ansicht. Ragt es nicht (genug) ins Bild, gibt es keine Fläche.
   */
  private placeNeighbor(): void {
    const neighbor = this.neighbor;
    if (!neighbor) return;
    const scene = this.scene;
    const resting = this.p >= 1 && this.target === 1 && !this.travel;
    const other = resting ? scene.units.find((u) => u !== this.active) : undefined;
    // in der Bildschleife (Kamera folgt dem Zeiger) darf die Fläche bis zu 3 px nachhinken
    const exact = !this.inFrame || this.flushNeighbor;
    this.hitStale = !neighbor.place(
      other?.id ?? null,
      other ? other.silhouette() : null,
      scene.vw,
      scene.vh,
      exact,
    );
  }

  /** Aufhellen des Gehäuses unter dem Zeiger weich nachführen. true = noch in Bewegung. */
  private stepHover(dt: number): boolean {
    let busy = false;
    for (const u of this.scene.units) {
      const want = u === this.hoverUnit ? 1 : 0;
      if (u.hover === want) continue;
      const step = this.reduced ? 1 : dt / HOVER_S;
      u.setHover(want > u.hover ? Math.min(1, u.hover + step) : Math.max(0, u.hover - step));
      this.sceneDirty = true;
      if (u.hover !== want) busy = true;
    }
    return busy;
  }

  // ------------------------------------------------------------------ Steuerung

  /** In die Schrägansicht fahren (bzw. ein laufendes Verlassen umkehren). */
  enter(animate: boolean): void {
    if (!this.live) return;
    this.target = 1;
    if (!animate || this.reduced) this.p = 1;
    // ab jetzt steht auch das Nachbargerät da – sofort projiziert, bevor die Bühne es zeigt
    if (!this.travel) this.settleUnits();
    this.sceneDirty = false;
    this.apply();
    this.request();
  }

  /** Zurück in die flache Ansicht; steht die Kamera dort still, parkt die Ansicht. */
  exit(animate: boolean): void {
    if (!this.live) return;
    this.target = 0;
    if (!animate || this.reduced) {
      this.p = 0;
      if (!this.travel) {
        this.park();
        return;
      }
    }
    this.sceneDirty = true;
    this.request();
  }

  /**
   * Kamera zu einem Gerät fahren. Während der Fahrt sind beide Oberflächen projiziert (sofort, noch
   * in diesem Aufruf); am Ziel meldet `onArrived`, danach ruht das andere Gerät.
   */
  travelTo(id: DeckUnitId, animate: boolean): void {
    if (!this.live) return;
    const unit = this.scene.unit(id);
    if (!unit) return;
    this.active = unit;
    const from = this.currentF();
    const to = unit.index;
    const dist = Math.abs(to - from);
    if (!animate || this.reduced || dist < 1e-4) {
      this.travel = null;
      this.f = to;
      this.arrive();
      return;
    }
    const arc0 = this.arcNow();
    for (const u of this.scene.units) this.setLive(u, true);
    this.travel = { from, to, t: 0, dur: TRAVEL_S * Math.max(0.4, dist), arc0 };
    this.last = 0;
    this.sceneDirty = false;
    this.apply();
    this.request();
  }

  private currentF(): number {
    const tr = this.travel;
    return tr ? lerp(tr.from, tr.to, easeInOutCubic(tr.t)) : this.f;
  }

  /** „Bogen“ der Fahrt: 0 an beiden Enden, in der Mitte 1 (Rückzug und Ankippen der Kamera) */
  private arcNow(): number {
    const tr = this.travel;
    if (!tr) return 0;
    const bell = Math.pow(Math.sin(Math.PI * tr.t), 2) * Math.min(1, Math.abs(tr.to - tr.from));
    return tr.arc0 * (1 - smoothstep(tr.t)) + bell;
  }

  private arrive(): void {
    this.settleUnits();
    this.sceneDirty = true;
    this.cb.onArrived(this.active.id);
    if (!this.live) return;
    this.request();
  }

  /** Bildschirmpunkt → Punkt im unverzerrten Layout (Gerät von `within`, sonst das bediente) */
  unproject(x: number, y: number, within?: Element | null): { x: number; y: number } {
    if (!this.live) return { x, y };
    const unit = (within && this.unitOf(within)) || this.active;
    return unit.unproject(x, y);
  }

  // ------------------------------------------------------------------ Schleife (nur bei Bedarf)

  private request(): void {
    if (!this.raf && this.live) this.raf = requestAnimationFrame(this.frame);
  }

  private readonly frame = (now: number) => {
    this.raf = 0;
    if (!this.live) return;
    const dt = this.last ? Math.min(0.05, Math.max(0, (now - this.last) / 1000)) : 1 / 60;
    this.last = now;
    let busy = false;

    if (this.layoutDirty) {
      // Fenstergröße: Gehäuse neu aufbauen (gedrosselt – während des Ziehens reicht ~12×/s)
      if (now - this.lastLayout > 80) {
        this.layoutDirty = false;
        this.lastLayout = now;
        this.scene.layout();
        this.computePoses();
        for (const r of this.reliefs.values()) r.refresh();
        this.sceneDirty = true;
      } else {
        busy = true;
      }
    }

    if (this.p !== this.target) {
      const up = this.target > this.p;
      const step = dt / (up ? ENTER_S : EXIT_S);
      this.p = up ? Math.min(this.target, this.p + step) : Math.max(this.target, this.p - step);
      this.sceneDirty = true;
      if (this.p !== this.target) busy = true;
    }

    const tr = this.travel;
    if (tr) {
      tr.t = Math.min(1, tr.t + dt / tr.dur);
      this.sceneDirty = true;
      if (tr.t >= 1) {
        this.f = tr.to;
        this.travel = null;
        this.arrive();
        if (!this.live) return;
      } else {
        busy = true;
      }
    }

    // Maus-Parallaxe: weich nachführen, bis sie eingeschwungen ist
    if (this.frozen()) {
      this.hold();
    } else if (this.stepParallax(dt)) {
      this.sceneDirty = true;
      busy = true;
    }

    if (this.stepHover(dt)) busy = true;

    if (this.sceneDirty) {
      this.sceneDirty = false;
      this.inFrame = true;
      this.apply();
      this.inFrame = false;
    }
    for (const r of this.reliefs.values()) {
      if (r.tick(dt, this.reduced)) busy = true;
    }
    if (!busy && (this.neighborStale || this.hitStale)) {
      // das Bild steht: Relief und Treffer-Fläche des Nachbargeräts einmal genau nachziehen
      this.flushNeighbor = true;
      this.apply();
      this.flushNeighbor = false;
    }

    if (busy) {
      this.request();
    } else {
      this.last = 0;
      if (this.p === 0 && this.target === 0 && !this.travel) this.park();
    }
  };

  /** Kamera, DOM-Projektion, Relief und 3D-Bild für den aktuellen Zustand setzen. */
  private apply(): void {
    const scene = this.scene;
    // Fahrt: Lage zwischen den Geräten und „Bogen“ (0 an beiden Enden, weich)
    const f = this.currentF();
    const arc = this.arcNow();
    const last = scene.units.length - 1;
    const fx = last > 0 ? (f / last) * scene.units[last].offsetX : 0;

    // Schrägstellung: eigene Lage der 3D-Ansicht oder – flach – das leichte Ankippen unterwegs
    const e = Math.max(easeInOutCubic(this.p), TRAVEL_TILT * arc);
    const tilt = Math.max(easeInOutSine(this.p), TRAVEL_TILT * arc);
    const top: OrbitPose = { ...this.poseTop, tx: this.poseTop.tx + fx };
    const view: OrbitPose = {
      ...this.pose3d,
      tx: this.pose3d.tx + fx,
      az: this.pose3d.az + this.par.x * PAR_AZ,
      polar: this.pose3d.polar + this.par.y * PAR_POLAR,
    };
    const pose = lerpPose(top, view, e, tilt);
    pose.hh *= 1 + TRAVEL_PULL * arc;

    scene.setFocus(fx);
    scene.setPose(pose);
    scene.applyCssMatrix();
    this.placeNeighbor();
    // Tasten wachsen heraus, sobald die Kamera in die 3D-Ansicht kippt
    const k = this.reliefWanted ? smoothstep(clamp01(e / 0.6)) : 0;
    const travelling = !!this.travel;
    this.reliefTurn = (this.reliefTurn + 1) % scene.units.length;
    this.restTurn = (this.restTurn + 1) % NEIGHBOR_RELIEF_EVERY;
    for (const unit of scene.units) {
      if (!unit.projecting) continue;
      const fresh = !this.reliefs.has(unit);
      const relief = k > 0 ? this.reliefOf(unit) : this.reliefs.get(unit);
      if (!relief) continue;
      // Fahrt: je Bild nur ein Gerät (das Relief ist eine kleine Parallaxe – halbe Rate fällt nicht auf)
      if (travelling && k > 0 && unit.index !== this.reliefTurn) continue;
      if (!travelling && unit !== this.active) {
        // Ruhe: Das Nachbargerät am Bildrand steht still, solange nur die Kamera dem Zeiger folgt
        // (wenige Grad – sein Relief wäre das Teuerste im Bild), und kommt beim Hinein- und
        // Herausfahren nur jedes vierte Bild dran. Sobald das Bild steht, einmal genau.
        const settled = this.p === this.target;
        if (k > 0 && !fresh && !this.flushNeighbor && (settled || this.restTurn !== 0)) {
          this.neighborStale = true;
          continue;
        }
        this.neighborStale = false;
      }
      relief.setPaused(false);
      unit.cameraLocal(this.cam);
      unit.lampLocal(this.lamp);
      relief.setView({
        cu: this.cam.u,
        cv: this.cam.v,
        cn: this.cam.n,
        lu: this.lamp.u,
        lv: this.lamp.v,
        ln: this.lamp.n,
        k,
        sheen: 1,
      });
    }
    // 3D-Tisch blendet über den CSS-Tisch (und beim Verlassen bzw. am Ziel wieder aus)
    scene.canvas.style.opacity = clamp01(Math.max(this.p / 0.3, arc / 0.1)).toFixed(3);
    scene.render();
  }

  /** Vom DOM lösen: Listener, Relief, Projektion. Die Szene bleibt gebaut. */
  private detach(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.scrollTimer) clearTimeout(this.scrollTimer);
    this.scrollTimer = null;
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerdown', this.onDown, true);
    window.removeEventListener('pointerup', this.onUp, true);
    window.removeEventListener('pointercancel', this.onUp, true);
    window.removeEventListener('blur', this.onUp);
    document.documentElement.removeEventListener('mouseleave', this.onLeave);
    document.removeEventListener('scroll', this.onScroll, true);
    for (const r of this.reliefs.values()) r.dispose();
    this.reliefs.clear();
    this.neighbor?.dispose();
    this.neighbor = null;
    this.hoverUnit = null;
    for (const u of this.scene.units) {
      u.setHover(0);
      u.setElement(null);
    }
    document.documentElement.classList.remove('nb-3d');
  }

  /** Flach und still: parken (Szene behalten, DOM freigeben). */
  private park(): void {
    if (!this.live) return;
    const root = document.documentElement.classList;
    // Schlagschatten des flachen Geräts weich zurückholen
    root.add('nb-3d-out');
    setTimeout(() => root.remove('nb-3d-out'), 450);
    this.detach();
    this.scene.canvas.style.display = 'none';
    this.parked = true;
    this.cb.onExited();
  }

  /** WebGL-Kontext verloren: sofort flach, alles abbauen. */
  private lose(): void {
    if (this.disposed) return;
    const travelling = this.live && !!this.travel;
    const active = this.active.id;
    this.dispose();
    if (travelling) this.cb.onArrived(active);
    this.cb.onLost();
  }

  dispose(): void {
    if (this.disposed) return;
    if (!this.parked) this.detach();
    this.disposed = true;
    this.scene.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.scene.dispose();
  }
}
