import * as THREE from 'three';
import { IntroSound } from './intro-sound';
import { DeckPower } from '../deck3d/deck-power';
import { DeckRelief } from '../deck3d/deck-relief';
import {
  DeckScene,
  DeckUnit,
  LampInfo,
  LocalPoint,
  OrbitPose,
  lerpPose,
} from '../deck3d/deck-scene';
import { makeDustSprite } from '../deck3d/deck-textures';
import {
  clamp01,
  easeInOutCubic,
  easeInOutSine,
  easeOutCubic,
  easeOutQuart,
  lerp,
  rand,
  seg,
} from '../deck3d/deck-util';

/**
 * 3D-Intro „Drop“: Die Geräte fallen aus dem Dunkel auf den Tisch, schalten sich ein, die Kamera
 * umkreist sie flach und steigt dann senkrecht über die Nervbox – dort geht die 3D-Szene nahtlos in
 * die echte Oberfläche über (siehe {@link DeckScene}: die Oberseite ist von Anfang an das echte DOM).
 *
 * Zwei Geräte, zwei Schläge: Zuerst fällt die Nervbox, kurz danach ({@link STAGGER}) der Mixer rechts
 * daneben – beide mit ihrer echten Oberfläche, jedes mit eigenem Aufprall (Ton, Staub, Wackler) und
 * eigenem Einschalt-Licht. Auf dem Handy fällt nur die Nervbox (der Mixer wäre außerhalb des Bilds).
 *
 * Dieses Modul enthält nur den Ablauf (Zeitplan, Flugbahn, Kamera, Staub, Ton); Szene, Tasten-Relief
 * und Einschalt-Licht teilt es sich mit der 3D-Ansicht (components/deck3d).
 *
 * Aufbau und Ablauf sind getrennt: {@link IntroEngine.prepare} baut die Szene (das blockiert kurz –
 * noch unter der Ladeanzeige), {@link IntroEngine.start} lässt das vorbereitete Intro loslaufen.
 */

// Zeitplan (Sekunden)
const T_IMPACT = 2.0; // langsamer Anflug: das 3D soll man wahrnehmen
/** Der Mixer schlägt so viel später auf als die Nervbox */
const STAGGER = 0.42;
/** mit zwei Geräten bleibt die Kamera so viel länger unten, bevor sie aufsteigt */
const LATE = 0.3;
const T_LIGHT0 = 2.2;
const LIGHT_SPAN = 0.85;
const LIGHT_RAMP = 0.16;
const T_CAM0 = 2.8; // bis hier flache Fahrt um die Geräte, dann Aufstieg
const T_CAM1 = 5.05;
const T_SHADE0 = 3.9;
const T_SHADE1 = 4.9;
const T_RAISE0 = 4.1;
const T_RAISE1 = 4.92;
const T_XFADE0 = 4.95;
const T_XFADE1 = 5.4;
/** Ende, wenn das Intro in der 3D-Ansicht stehen bleibt */
const T_END_3D = T_CAM1 + 0.1;

const FOV0 = 34;
const POLAR0 = THREE.MathUtils.degToRad(61);
const AZ0 = -0.4;
/** zwei Geräte: Die Kamera zeigt anfangs mehr und schaut zum Mixer hinüber, bis beide liegen */
const WIDE_PULL = 0.3;
const WIDE_SHIFT = 0.3;

interface Dust {
  p: THREE.Vector3;
  v: THREE.Vector3;
  size: number;
  grow: number;
  life: number;
  age: number;
  a: number;
  grav: number;
}

/** Staubkorn, das im Lichtkegel der Lampe schwebt */
interface Mote {
  p: THREE.Vector3;
  v: THREE.Vector3;
  size: number;
  a: number;
  ph: number;
}

export interface IntroCallbacks {
  onStarted: () => void;
  onDone: () => void;
  /**
   * Flaches Ende: Gleich entfällt die Projektion. Die Bühne zeigt vorher nur noch das bediente
   * Gerät (sonst läge der Mixer für ein Bild im Slot über der Nervbox).
   */
  onRest?: () => void;
  /** Intro endet in der 3D-Ansicht: Szene und Reliefs beider Geräte gehen an die Ansicht über */
  onHandover3d?: (scene: DeckScene, relief: DeckRelief, mixerRelief: DeckRelief | null) => void;
  /**
   * Intro endet flach: Die gebaute Szene (vom DOM gelöst) wird nicht verworfen, sondern für die
   * Kamerafahrt zum Mixer aufgehoben – der erste Wechsel startet dann ohne Aufbauzeit.
   */
  onSceneFree?: (scene: DeckScene) => void;
}

export interface IntroOptions {
  /** nicht in die flache Oberfläche übergehen, sondern in der 3D-Ansicht stehen bleiben */
  endIn3d: boolean;
  /** schon angelegter (ggf. per Einschalt-Taste freigegebener) Ton */
  sound?: IntroSound | null;
}

/** Schmaler Schirm (Handy): Dort fällt nur die Nervbox – der Mixer wäre außerhalb des Bilds. */
export function introIsSmall(): boolean {
  return window.innerWidth < 700;
}

export class IntroEngine {
  private readonly vw = window.innerWidth;
  private readonly vh = window.innerHeight;
  private readonly small = introIsSmall();
  private readonly endIn3d: boolean;

  private scene!: DeckScene;
  private relief!: DeckRelief;
  private poseEnd!: OrbitPose;
  /** der Mixer als zweites fallendes Gerät (nicht auf dem Handy) */
  private mixerUnit: DeckUnit | null = null;
  private relief2: DeckRelief | null = null;
  /** Kamera, Abblenden und Übergabe kommen um so viel später (zwei Geräte) */
  private late = 0;

  private power!: DeckPower;
  private power2: DeckPower | null = null;
  private dustCanvas!: HTMLCanvasElement;
  private catcher!: HTMLDivElement;
  private dustCtx!: CanvasRenderingContext2D;
  private dustSprite!: HTMLCanvasElement;
  private readonly q = this.small ? 0.6 : 0.5; // Auflösung der Licht-Overlays
  private readonly dpr = Math.min(window.devicePixelRatio || 1, 2);

  private dust: Dust[] = [];
  private motes: Mote[] = [];
  private impactDone = false;
  private impact2Done = false;

  private sound: IntroSound | null = null;
  private soundScheduled = false;

  private t = 0;
  private prepared = false;
  private clockRunning = false;
  private last = 0;
  private raf = 0;
  /** Relief des Mixers nur jedes zweite Bild (zwei Geräte kosten sonst doppelt) */
  private turn = 0;
  private finishing = false;
  private handedOver = false;
  private disposed = false;

  private readonly cam: LocalPoint = { u: 0, v: 0, n: 0 };
  private readonly lamp: LampInfo = { u: 0, v: 0, n: 0, au: 0, av: 0, radius: 1, cos: 1 };
  private readonly cam2: LocalPoint = { u: 0, v: 0, n: 0 };
  private readonly lamp2: LampInfo = { u: 0, v: 0, n: 0, au: 0, av: 0, radius: 1, cos: 1 };
  private readonly v3 = new THREE.Vector3();

  private readonly onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key)) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    this.skip();
  };
  /** Echte Größenänderung → überspringen (Mobile-Adressleiste ignorieren). */
  private readonly onResize = () => {
    if (window.innerWidth !== this.vw || Math.abs(window.innerHeight - this.vh) > 150) {
      this.skip();
    }
  };

  private readonly presetSound: IntroSound | null;

  constructor(
    private readonly device: HTMLElement,
    /** DOM-Oberseite des Mixers (schon geladen und im Slot), sonst fällt nur sein Gehäuse */
    private readonly mixer: HTMLElement | null,
    private readonly cb: IntroCallbacks,
    opts: IntroOptions = { endIn3d: false },
  ) {
    this.endIn3d = opts.endIn3d && !!cb.onHandover3d;
    this.presetSound = opts.sound ?? null;
  }

  /** die projizierten DOM-Oberseiten */
  private surfaces(): HTMLElement[] {
    return this.mixerUnit && this.mixer ? [this.device, this.mixer] : [this.device];
  }

  // ------------------------------------------------------------------ Aufbau

  /**
   * Szene, Relief und Overlays bauen und das erste Bild vorbereiten (Shader). Das blockiert einen
   * Moment; zu sehen ist danach noch nichts. false: Aufbau gescheitert, das Intro ist beendet
   * (`onDone` wurde gerufen).
   */
  prepare(): boolean {
    if (this.prepared) return true;
    try {
      // Handy: nur die Nervbox (der Mixer wäre ohnehin außerhalb des Bilds)
      this.scene = new DeckScene(
        this.small
          ? [{ id: 'nervbox', el: this.device }]
          : [
              { id: 'nervbox', el: this.device },
              { id: 'mixer', el: this.mixer },
            ],
        this.small,
      );
      this.mixerUnit = this.scene.unit('mixer') ?? null;
      this.late = this.mixerUnit ? LATE : 0;
      this.relief = new DeckRelief(this.device);
      if (this.mixerUnit && this.mixer) this.relief2 = new DeckRelief(this.mixer);
      this.poseEnd = this.endIn3d ? this.scene.viewPose() : this.scene.topPose();
      this.buildOverlays();
      this.spawnMotes();
    } catch (err) {
      console.warn('[Intro] Setup fehlgeschlagen:', err);
      this.finishNow();
      return false;
    }
    try {
      this.sound = this.presetSound ?? new IntroSound();
    } catch {
      this.sound = null;
    }
    // Erstes Bild vorbereiten (Shader kompilieren)
    this.update(0);
    this.scene.warmUp();
    this.prepared = true;
    return true;
  }

  /** Das (vorbereitete) Intro sichtbar schalten und loslaufen lassen. */
  start(): void {
    if (this.disposed || !this.prepare() || this.disposed) return;
    window.addEventListener('keydown', this.onKey, true);
    window.addEventListener('resize', this.onResize);
    document.documentElement.classList.remove('nb-intro-wait');
    this.cb.onStarted();
    // Fenster seit dem Aufbau anders groß: Die Szene passt nicht mehr – ohne Intro weiter
    if (this.scene.layoutChanged()) {
      this.finishNow();
      return;
    }

    // Debug/Screenshots: localStorage 'nervbox-intro-debug-t' = Sekunde → Standbild
    const freeze = parseFloat(readDebugT() ?? '');
    if (!Number.isNaN(freeze)) {
      while (this.t < freeze) {
        const dt = Math.min(1 / 60, freeze - this.t);
        this.t += dt;
        this.update(dt);
      }
      this.scene.render();
      return;
    }

    // Uhr erst starten, wenn der Browser die Geräte einmal gemalt hat
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (this.disposed || this.finishing) return;
        this.last = performance.now();
        this.clockRunning = true;
        this.raf = requestAnimationFrame(this.frame);
      });
    });
  }

  private buildOverlays(): void {
    const { width, height } = this.scene.rect;
    const mk = (w: number, h: number) => {
      const c = document.createElement('canvas');
      c.width = Math.max(2, Math.round(w));
      c.height = Math.max(2, Math.round(h));
      c.setAttribute('aria-hidden', 'true');
      return c;
    };
    const fade0 = T_SHADE0 + this.late;
    const fade1 = T_SHADE1 + this.late;
    this.power = new DeckPower(
      this.device,
      { width, height },
      { light0: T_LIGHT0, span: LIGHT_SPAN, ramp: LIGHT_RAMP, fade0, fade1 },
      this.q,
      (el) => this.relief.offsetOf(el),
    );
    if (this.mixerUnit && this.mixer) {
      // der Mixer schaltet sich nach seinem eigenen Aufprall ein
      this.power2 = new DeckPower(
        this.mixer,
        { width, height },
        { light0: T_LIGHT0 + STAGGER + 0.05, span: LIGHT_SPAN, ramp: LIGHT_RAMP, fade0, fade1 },
        this.q,
        (el) => this.relief2?.offsetOf(el),
      );
    }

    this.dustCanvas = mk(this.vw * this.dpr, this.vh * this.dpr);
    Object.assign(this.dustCanvas.style, {
      position: 'fixed',
      inset: '0',
      width: '100vw',
      height: '100vh',
      zIndex: '9998',
      pointerEvents: 'none',
    } as Partial<CSSStyleDeclaration>);
    document.body.appendChild(this.dustCanvas);
    this.dustCtx = this.dustCanvas.getContext('2d')!;
    this.dustSprite = makeDustSprite();

    this.catcher = document.createElement('div');
    this.catcher.title = 'Intro überspringen';
    Object.assign(this.catcher.style, {
      position: 'fixed',
      inset: '0',
      zIndex: '9999',
      cursor: 'pointer',
      background: 'transparent',
      touchAction: 'none',
    } as Partial<CSSStyleDeclaration>);
    this.catcher.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.sound?.unlock();
      this.skip();
    });
    document.body.appendChild(this.catcher);
  }

  // ------------------------------------------------------------------ Schleife

  /**
   * Zeit für Kamera, Abblenden und Übergabe. Mit zwei Geräten ist der Abschnitt zwischen dem ersten
   * Aufprall und dem Aufstieg der Kamera um `late` gestreckt, alles danach kommt um `late` später.
   */
  private warp(t: number): number {
    const late = this.late;
    if (!late || t <= T_IMPACT) return t;
    const end = T_CAM0 + late;
    if (t >= end) return t - late;
    return T_IMPACT + ((t - T_IMPACT) * (T_CAM0 - T_IMPACT)) / (end - T_IMPACT);
  }

  private readonly frame = (now: number) => {
    if (this.disposed) return;
    const dt = Math.min(0.066, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.t += dt;
    this.update(dt);
    this.scene.render();
    if (!this.finishing) {
      const tc = this.warp(this.t);
      if (this.endIn3d && tc >= T_END_3D) {
        this.handover3d();
        return;
      }
      if (!this.endIn3d && tc >= T_XFADE1 + 0.05) {
        this.handover();
        return;
      }
    }
    this.raf = requestAnimationFrame(this.frame);
  };

  private update(dt: number): void {
    const t = this.t;
    const tc = this.warp(t);
    const scene = this.scene;
    const mixer = this.mixerUnit;
    const t2 = T_IMPACT + STAGGER;
    // Sound erst planen, wenn die Uhr wirklich läuft (sonst kommt der Aufprall
    // um die Dauer des ersten Malens zu früh)
    if (this.sound && this.clockRunning && !this.soundScheduled && t >= -0.05) {
      this.soundScheduled = true;
      this.sound.whoosh(T_IMPACT - t - 0.55, 0.55);
      this.sound.impact(T_IMPACT - t);
      if (mixer) {
        // zweites Gerät: leiserer Luftzug, eigener (leichterer) Schlag
        this.sound.whoosh(t2 - t - 0.4, 0.4, 0.5);
        this.sound.impact2(t2 - t);
      }
    }

    const lamp = this.lampLevel(t);
    scene.setLamp(lamp, lamp * (1 - seg(tc, T_CAM0 + 0.3, T_SHADE1 - 0.2)));
    scene.setPower(easeInOutSine(seg(t, T_LIGHT0 - 0.05, T_LIGHT0 + 0.35)));
    if (mixer) {
      const on = T_LIGHT0 + STAGGER;
      scene.setPower(easeInOutSine(seg(t, on, on + 0.4)), mixer);
    }

    this.updateDevices(t);
    // Schatten: je höher das Gerät, desto weicher und blasser
    const hAbove = Math.max(0, scene.deviceGroup.position.y - scene.rest.y);
    scene.setShadowNear(clamp01(1 - hAbove / 3.5));
    this.updateCamera(t, tc);
    scene.applyCssMatrix();

    // Tasten-Relief: sinkt vor der Übergabe auf 0 (in der 3D-Ansicht bleibt es stehen)
    const k = this.endIn3d ? 1 : 1 - easeInOutSine(seg(tc, T_RAISE0, T_RAISE1));
    scene.main.cameraLocal(this.cam);
    scene.main.lampLocal(this.lamp);
    this.relief.setView({
      cu: this.cam.u,
      cv: this.cam.v,
      cn: this.cam.n,
      lu: this.lamp.u,
      lv: this.lamp.v,
      ln: this.lamp.n,
      k,
      sheen: clamp01(lamp) * clamp01(this.lamp.cos * 1.3),
    });
    if (mixer) {
      mixer.lampLocal(this.lamp2);
      this.turn ^= 1;
      // laufende Uhr: nur jedes zweite Bild; Standbild und Endlage immer
      if (this.relief2 && (dt === 0 || !this.clockRunning || this.turn === 0)) {
        mixer.cameraLocal(this.cam2);
        this.relief2.setView({
          cu: this.cam2.u,
          cv: this.cam2.v,
          cn: this.cam2.n,
          lu: this.lamp2.u,
          lv: this.lamp2.v,
          ln: this.lamp2.n,
          k,
          sheen: clamp01(lamp) * clamp01(this.lamp2.cos * 1.3),
        });
      }
    }

    if (!this.impactDone && t >= T_IMPACT) {
      this.impactDone = true;
      this.spawnDust(scene.rest, this.small ? 70 : 130);
      this.kickMotes(scene.rest, 1);
    }
    if (mixer && !this.impact2Done && t >= t2) {
      this.impact2Done = true;
      this.spawnDust(mixer.rest, 80);
      this.kickMotes(mixer.rest, 0.6);
    }
    this.power.draw(t, lamp, this.lamp);
    // Einschalt-Licht des Mixers: im Wechsel mit seinem Relief (jedes zweite Bild)
    if (this.power2 && (dt === 0 || !this.clockRunning || this.turn === 1)) {
      this.power2.draw(t, lamp, this.lamp2);
    }
    this.updateDust(dt, lamp, tc);

    // Übergabe: 3D-Hintergrund blendet aus, echter Schreibtisch erscheint
    if (!this.endIn3d && tc >= T_XFADE0 && scene.canvas.style.opacity !== '0') {
      scene.canvas.style.transition = scene.canvas.style.transition || 'opacity 0.44s ease';
      scene.canvas.style.opacity = '0';
      const root = document.documentElement.classList;
      root.add('nb-intro-handover');
      root.remove('nb-intro');
    }
  }

  private lampLevel(t: number): number {
    if (t < 0.04) return 0;
    if (t < 0.08) return 0.75;
    if (t < 0.15) return 0.06;
    if (t < 0.19) return 0.9;
    if (t < 0.25) return 0.25;
    let l = 0.55 + 0.45 * easeOutCubic(seg(t, 0.25, 0.48));
    // jeder Aufprall lässt die Lampe flackern (der zweite schwächer)
    if (t > T_IMPACT) {
      const k = t - T_IMPACT;
      l *= 1 - 0.32 * Math.exp(-k * 9) * Math.abs(Math.sin(k * 55));
    }
    const t2 = T_IMPACT + STAGGER;
    if (this.mixerUnit && t > t2) {
      const k = t - t2;
      l *= 1 - 0.18 * Math.exp(-k * 9) * Math.abs(Math.sin(k * 55));
    }
    return l;
  }

  private updateDevices(t: number): void {
    const scene = this.scene;
    const mixer = this.mixerUnit;
    this.drop(scene.main, t, false);
    if (!mixer) return;
    this.drop(mixer, t - STAGGER, true);
    // Die Nervbox liegt schon, wenn der Mixer aufschlägt – sie spürt den Schlag: kleiner Hüpfer
    const k = t - (T_IMPACT + STAGGER) - 0.03;
    if (k > 0) {
      const g = scene.main.group;
      g.position.y += 0.022 * Math.exp(-k * 13) * Math.abs(Math.sin(k * 29));
      g.rotation.z += 0.006 * Math.exp(-k * 12) * Math.sin(k * 33);
    }
  }

  /**
   * Flug und Aufprall eines Geräts. `t` ist seine eigene Zeit (Aufprall bei {@link T_IMPACT}); das
   * zweite Gerät dreht sich anders herum ein und springt etwas kürzer – man soll zwei Geräte sehen.
   */
  private drop(unit: DeckUnit, t: number, second: boolean): void {
    const scene = this.scene;
    const g = unit.group;
    const rest = unit.rest;
    const span = Math.max(scene.DW, scene.DH);
    if (t < T_IMPACT) {
      const u = seg(t, 0, T_IMPACT);
      const hz = easeOutQuart(u);
      const portrait = this.vw < this.vh;
      const offX = portrait ? span * 0.12 + 0.8 : span * 0.45 + 3.5;
      const offZ = portrait ? -(span * 0.5 + 3) : -(span * 0.45 + 3);
      // Hoch hinten oben starten (außerhalb des Bilds), dann Bogen + freier Fall
      // (zum Schluss beschleunigt: das Gerät setzt nicht auf, es schlägt auf)
      const fall =
        (span * 0.06 + 2.1) * (1 - Math.pow(u, 3.4)) + (span * 0.5 + 7) * Math.pow(1 - u, 4);
      g.position.set(rest.x + offX * (1 - hz), rest.y + fall, rest.z + offZ * (1 - hz));
      const r = easeOutCubic(u);
      g.rotation.set(
        lerp(second ? 0.5 : 0.42, 0.012, r), // Oberseite zur Kamera geneigt
        lerp(portrait ? 1.3 : second ? -1.75 : 2.35, 0, r),
        lerp(second ? 0.32 : -0.3, second ? -0.03 : 0.035, easeOutCubic(Math.min(1, u * 1.1))),
        'XZY',
      );
    } else {
      // Aufprall: kurzer Hüpfer, Kippeln, Setzen
      const k = t - T_IMPACT;
      const bounce =
        (second ? 0.06 : 0.075) * Math.exp(-k * 10) * Math.abs(Math.sin(k * (second ? 27 : 24)));
      g.position.set(rest.x, rest.y + bounce, rest.z);
      const damp = Math.exp(-k * 11);
      g.rotation.set(
        0.012 * damp * Math.cos(k * 31),
        0,
        (second ? -0.03 : 0.035) * damp * Math.cos(k * 27),
        'XZY',
      );
    }
  }

  private updateCamera(t: number, tc: number): void {
    const scene = this.scene;
    const portrait = this.vw < this.vh;
    const mixer = this.mixerUnit;
    const p = easeInOutCubic(seg(tc, T_CAM0, T_CAM1));
    const pPolar = easeInOutSine(seg(tc, T_CAM0, T_CAM1 - 0.08));
    // Flache, nahe Einstellung: leichter Push-in beim Anflug, langsame Fahrt um die Geräte
    const push = lerp(
      portrait ? 2.5 : 1.7,
      portrait ? 1.65 : 1.2,
      easeOutCubic(seg(tc, 0, T_CAM0 + 0.2)),
    );
    // zwei Geräte: weiteres Bild, zum Mixer hin versetzt – bis beide liegen, dann zur Nervbox
    const wide = mixer ? 1 - easeInOutSine(seg(tc, T_CAM0 - 0.25, T_CAM0 + 0.9)) : 0;
    const hero: OrbitPose = {
      fov: FOV0,
      polar: lerp(POLAR0 + 0.04, POLAR0 - 0.07, easeInOutSine(seg(tc, 0.3, T_CAM0 + 0.7))),
      az: lerp(AZ0, AZ0 * 0.3, easeInOutSine(seg(tc, 0.2, T_CAM0 + 0.6))),
      hh: (scene.viewH / 2) * push * (1 + WIDE_PULL * wide),
      tx: scene.rest.x * 0.9 + (mixer ? mixer.offsetX * WIDE_SHIFT * wide : 0),
      // Querformat: die Kamera schwenkt mit dem fallenden Gerät nach unten
      tz:
        scene.rest.z +
        scene.DH *
          (portrait ? 0.04 : lerp(-0.14, 0.2, easeInOutSine(seg(tc, 0.1, T_IMPACT + 0.25)))),
    };
    const pose = lerpPose(hero, this.poseEnd, p, pPolar);
    scene.setPose(pose);

    // Kamerawackler bei jedem Aufprall (der zweite schwächer)
    this.shake(t - T_IMPACT, 1, pose);
    if (mixer) this.shake(t - T_IMPACT - STAGGER, 0.55, pose);
  }

  private shake(k: number, gain: number, pose: OrbitPose): void {
    if (k <= 0 || k >= 0.6) return;
    const cam = this.scene.camera;
    const dist = pose.hh / Math.tan(THREE.MathUtils.degToRad(pose.fov / 2));
    const amp = gain * 0.11 * Math.exp(-k * 11) * (dist / 12);
    cam.position.x += amp * Math.sin(k * 71);
    cam.position.y += amp * 1.4 * Math.sin(k * 93 + 1.3);
    cam.position.z += amp * 0.6 * Math.sin(k * 57 + 0.4);
    cam.rotation.z += gain * 0.012 * Math.exp(-k * 11) * Math.sin(k * 63);
  }

  // ------------------------------------------------------------------ Staub

  /** Staubkörner, die im Lichtkegel schweben */
  private spawnMotes(): void {
    const scene = this.scene;
    const rnd = rand(41);
    const span = Math.max(scene.DW, scene.DH);
    const n = this.small ? 30 : 70;
    for (let i = 0; i < n; i++) {
      this.motes.push({
        p: new THREE.Vector3(
          scene.rest.x + (rnd() - 0.5) * span * 1.5,
          scene.topY + 0.4 + rnd() * span * 0.55,
          scene.rest.z + (rnd() - 0.35) * span * 1.3,
        ),
        v: new THREE.Vector3((rnd() - 0.5) * 0.12, (rnd() - 0.6) * 0.07, (rnd() - 0.5) * 0.12),
        size: 0.012 + rnd() * 0.022,
        a: 0.25 + rnd() * 0.55,
        ph: rnd() * 6.28,
      });
    }
  }

  /** Aufprall bei `rest`: Luftstoß wirbelt die schwebenden Körner auf */
  private kickMotes(rest: THREE.Vector3, strength: number): void {
    for (const m of this.motes) {
      const dx = m.p.x - rest.x;
      const dz = m.p.z - rest.z;
      const d = Math.hypot(dx, dz) + 0.5;
      const f = (2.4 * strength) / (1 + d * 0.25);
      m.v.x += (dx / d) * f * 0.5;
      m.v.z += (dz / d) * f * 0.5;
      m.v.y += f * 0.45;
    }
  }

  /** Staub rund um das Gerät, das bei `rest` aufschlägt */
  private spawnDust(rest: THREE.Vector3, n: number): void {
    const scene = this.scene;
    const W = scene.DW;
    const H = scene.DH;
    for (let i = 0; i < n; i++) {
      // Punkt auf dem Umfang
      const per = 2 * (W + H);
      let s = Math.random() * per;
      let x: number, z: number, nx: number, nz: number;
      if (s < W) {
        x = -W / 2 + s;
        z = H / 2;
        nx = 0;
        nz = 1;
      } else if ((s -= W) < H) {
        x = W / 2;
        z = H / 2 - s;
        nx = 1;
        nz = 0;
      } else if ((s -= H) < W) {
        x = W / 2 - s;
        z = -H / 2;
        nx = 0;
        nz = -1;
      } else {
        s -= W;
        x = -W / 2;
        z = -H / 2 + s;
        nx = -1;
        nz = 0;
      }
      // Jedes zweite Partikel: grobe Staubwolke, sonst feiner Grus (fällt zurück)
      const puff = i % 2 === 0;
      const speed = puff ? 0.5 + Math.random() * 1.5 : 1.4 + Math.random() * 2.6;
      this.dust.push({
        p: new THREE.Vector3(
          rest.x + x * 0.98,
          scene.tableY(rest.z + z * 0.98) + 0.04 + Math.random() * 0.1,
          rest.z + z * 0.98,
        ),
        v: new THREE.Vector3(
          nx * speed + (Math.random() - 0.5) * 0.7,
          puff ? 0.12 + Math.random() * 0.4 : 0.6 + Math.random() * 1.4,
          nz * speed + (Math.random() - 0.5) * 0.7,
        ),
        size: puff ? 0.3 + Math.random() * 0.4 : 0.03 + Math.random() * 0.04,
        grow: puff ? 0.7 + Math.random() * 1.3 : 0.02,
        life: puff ? 0.8 + Math.random() * 0.7 : 0.35 + Math.random() * 0.4,
        age: 0,
        a: puff ? 0.05 + Math.random() * 0.07 : 0.3 + Math.random() * 0.25,
        grav: puff ? 0.15 : 7.5,
      });
    }
  }

  private updateDust(dt: number, lampLevel: number, tc: number): void {
    const ctx = this.dustCtx;
    const c = this.dustCanvas;
    const scene = this.scene;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    const cam = scene.camera;
    const tanH = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const pxPerUnitAt1 = this.vh / 2 / tanH;
    const fade = 1 - seg(tc, T_SHADE0, T_XFADE0);
    if (fade <= 0) return;
    ctx.globalCompositeOperation = 'source-over';
    const v = this.v3;

    // Schwebende Körner im Lichtkegel
    const moteFade = fade * clamp01(lampLevel) * (1 - seg(tc, T_CAM0 + 0.5, T_SHADE1));
    if (moteFade > 0.01) {
      ctx.fillStyle = 'rgb(255,226,178)';
      const drag = Math.exp(-dt * 1.6);
      for (const m of this.motes) {
        m.v.x = m.v.x * drag + Math.sin(this.t * 0.7 + m.ph) * 0.004;
        m.v.z = m.v.z * drag + Math.cos(this.t * 0.6 + m.ph) * 0.004;
        m.v.y = m.v.y * drag - 0.004;
        m.p.addScaledVector(m.v, dt);
        // Helligkeit: nur innerhalb des Lichtkegels
        v.copy(m.p).sub(scene.lampPos);
        const len = v.length();
        const cos = len > 0 ? v.dot(scene.lampDir) / len : 0;
        const inCone = clamp01((cos - scene.lampCos) / ((1 - scene.lampCos) * 0.45));
        if (inCone <= 0) continue;
        v.copy(m.p).applyMatrix4(cam.matrixWorldInverse);
        const depth = -v.z;
        if (depth < 0.5) continue;
        v.copy(m.p).project(cam);
        const sx = ((v.x + 1) / 2) * this.vw;
        const sy = ((1 - v.y) / 2) * this.vh;
        const r = Math.max(0.55, (m.size * pxPerUnitAt1) / depth) * this.dpr;
        ctx.globalAlpha = m.a * inCone * moteFade * 0.55;
        ctx.beginPath();
        ctx.arc(sx * this.dpr, sy * this.dpr, r, 0, 6.2832);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    if (!this.dust.length) return;
    // Projizierte Oberseiten (für Verdeckung)
    const quad = scene.main.faceQuad();
    const quad2 = this.mixerUnit?.faceQuad() ?? null;
    const alive: Dust[] = [];
    for (const d of this.dust) {
      d.age += dt;
      if (d.age >= d.life) continue;
      alive.push(d);
      const drag = Math.exp(-dt * 3.2);
      d.v.multiplyScalar(drag);
      d.v.y -= dt * d.grav;
      d.p.addScaledVector(d.v, dt);
      const floor = scene.tableY(d.p.z) + 0.02;
      if (d.p.y < floor) d.p.y = floor;
      v.copy(d.p).applyMatrix4(cam.matrixWorldInverse);
      const depth = -v.z;
      if (depth < 0.2) continue;
      v.copy(d.p).project(cam);
      const sx = ((v.x + 1) / 2) * this.vw;
      const sy = ((1 - v.y) / 2) * this.vh;
      if (
        d.p.y < scene.topY - 0.02 &&
        (pointInQuad(sx, sy, quad) || (quad2 !== null && pointInQuad(sx, sy, quad2)))
      ) {
        continue;
      }
      const k = d.age / d.life;
      const size = (d.size + d.grow * easeOutCubic(k)) * (pxPerUnitAt1 / depth);
      const a = d.a * (k < 0.12 ? k / 0.12 : 1 - (k - 0.12) / 0.88) * fade;
      if (a < 0.005) continue;
      ctx.globalAlpha = a;
      const px = size * this.dpr;
      ctx.drawImage(this.dustSprite, sx * this.dpr - px / 2, sy * this.dpr - px / 2, px, px);
    }
    ctx.globalAlpha = 1;
    this.dust = alive;
  }

  // ------------------------------------------------------------------ Ende

  skip(): void {
    if (this.finishing || this.disposed) return;
    this.finishing = true;
    cancelAnimationFrame(this.raf);
    // Sofort in Endlage, Overlays weich weg
    const surfaces = this.surfaces();
    for (const el of surfaces) {
      el.style.transition = 'opacity 0.18s ease';
      el.style.opacity = '0';
    }
    const c = this.scene?.canvas;
    if (c && !this.endIn3d) c.style.transition = 'opacity 0.3s ease';
    setTimeout(() => {
      if (this.disposed) return;
      // Endzustand herstellen (Lampe an, Geräte an, Kamera in Endlage)
      this.dust = [];
      this.motes = [];
      this.t = T_XFADE1 + this.late + 1;
      this.update(0);
      this.scene.render();
      this.power.hide();
      this.power2?.hide();
      this.dustCanvas.style.opacity = '0';
      if (this.endIn3d) {
        for (const el of surfaces) el.style.opacity = '1';
        setTimeout(() => this.handover3d(), 200);
        return;
      }
      this.release();
      for (const el of surfaces) el.style.opacity = '1';
      setTimeout(() => this.finishNow(), 460);
    }, 180);
  }

  /**
   * Flaches Ende: Die Kamera steht senkrecht über der Nervbox, ihre Matrix ist die Identität. Erst
   * zeigt die Bühne nur noch das bediente Gerät, dann entfällt die Projektion.
   */
  private release(): void {
    this.cb.onRest?.();
    this.relief.flatten();
    this.relief2?.flatten();
    this.scene.clearCssMatrix();
  }

  /** Normale Übergabe an die flache Oberfläche. */
  private handover(): void {
    this.finishing = true;
    this.release();
    setTimeout(() => this.finishNow(), 120);
  }

  /** Das Intro bleibt in der Schrägansicht stehen: Szene und Reliefs an die 3D-Ansicht übergeben. */
  private handover3d(): void {
    if (this.disposed) return;
    this.finishing = true;
    this.handedOver = true;
    const scene = this.scene;
    const relief = this.relief;
    const relief2 = this.relief2;
    for (const el of this.surfaces()) {
      el.style.transition = '';
      el.style.opacity = '';
    }
    this.dispose();
    this.cb.onHandover3d?.(scene, relief, relief2);
    this.cb.onDone();
  }

  private finishNow(): void {
    if (this.disposed) return;
    this.dispose();
    this.cb.onDone();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKey, true);
    window.removeEventListener('resize', this.onResize);
    this.power?.dispose();
    this.power2?.dispose();
    this.dustCanvas?.remove();
    this.catcher?.remove();
    if (!this.handedOver) {
      // erst die Bühne (nur noch das bediente Gerät), dann die Projektion lösen
      this.cb.onRest?.();
      this.relief?.dispose();
      this.relief2?.dispose();
      const scene = this.scene;
      if (scene && this.cb.onSceneFree && scene.unit('mixer')) {
        // Szene mit beiden Geräten: aufheben statt abbauen
        for (const u of scene.units) u.setElement(null);
        scene.canvas.style.display = 'none';
        this.cb.onSceneFree(scene);
      } else {
        scene?.dispose();
      }
      for (const el of [this.device, this.mixer]) {
        if (!el) continue;
        const ds = el.style;
        ds.transform = '';
        ds.transformOrigin = '';
        ds.willChange = '';
        ds.transition = '';
        ds.opacity = '';
        ds.visibility = '';
      }
    }
    this.sound?.dispose();
    this.sound = null;
  }
}

// ---------------------------------------------------------------- Helfer

function readDebugT(): string | null {
  try {
    return localStorage.getItem('nervbox-intro-debug-t');
  } catch {
    return null;
  }
}

function pointInQuad(x: number, y: number, q: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    const [xi, yi] = q[i];
    const [xj, yj] = q[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
