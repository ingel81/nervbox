import type { DeckUnitId } from './deck-scene';

/**
 * Treffer-Fläche über dem Nachbargerät in der 3D-Ansicht.
 *
 * Das nicht bediente Gerät steht als Gehäuse am Bildrand. Ein Klick darauf wechselt dorthin – wie
 * die Deck-Taste. Dafür liegt ein unsichtbarer Knopf genau über dem Umriss des Gehäuses (Zuschnitt
 * per `clip-path`, je Bild nachgeführt). Er liegt über dem 3D-Canvas, aber unter den Geräten: Das
 * bediente Gerät und alles darin bekommt seine Klicks wie immer; Dialoge, Menüs und die Tour
 * liegen ohnehin darüber.
 *
 * Rückmeldung: Zeiger als Hand, ein kleines Schild am Zeiger („Zum Mixer“), und das Gehäuse hellt
 * sich auf (das macht die Ansicht, {@link NeighborCallbacks.onHover}). Der Knopf ist auch per
 * Tastatur erreichbar; statt eines Fokusrahmens (den der Zuschnitt abschneiden würde) zeigt er
 * dann dieselbe Rückmeldung.
 */

export interface NeighborCallbacks {
  /** Zeiger oder Tastaturfokus liegt auf dem Nachbargerät (bzw. nicht mehr) */
  onHover: (id: DeckUnitId, on: boolean) => void;
  /** Klick, Enter oder Leertaste: dorthin wechseln */
  onPick: (id: DeckUnitId) => void;
}

const LABEL: Record<DeckUnitId, string> = { nervbox: 'Zur Nervbox', mixer: 'Zum Mixer' };
/** Ragt das Gerät schmaler oder flacher ins Bild (px), gibt es keine Treffer-Fläche */
const MIN_W = 24;
const MIN_H = 48;
/** Abstand des Schilds vom Zeiger (px) */
const TAG_GAP = 14;
/** Solange sich der Umriss weniger bewegt hat (px), bleibt die Fläche stehen (außer `exact`) */
const DRIFT = 3;

export class DeckNeighbor {
  private readonly btn = document.createElement('button');
  private readonly tag = document.createElement('span');
  private id: DeckUnitId | null = null;
  private over = false;
  private focused = false;
  /** gemeldeter Zustand (Zeiger oder Fokus) */
  private on = false;
  /** sichtbarer Kasten der Fläche (Bildschirm-px) */
  private readonly box = { x: 0, y: 0, w: 0, h: 0 };
  private geo = '';
  /** Umriss, auf den die Fläche zuletzt zugeschnitten wurde */
  private applied: [number, number][] = [];
  private readonly tagSize = { w: 0, h: 0 };

  private readonly onEnter = (e: PointerEvent) => {
    this.over = true;
    this.sync();
    this.point(e.clientX, e.clientY);
  };
  private readonly onMove = (e: PointerEvent) => {
    if (this.on) this.point(e.clientX, e.clientY);
  };
  private readonly onLeave = () => {
    this.over = false;
    this.sync();
  };
  private readonly onFocus = () => {
    // nur Tastatur: Ein Mausklick soll nach dem Wechsel keine Rückmeldung stehen lassen
    this.focused = this.btn.matches(':focus-visible');
    this.sync();
    if (this.focused && !this.over) {
      this.point(this.box.x + this.box.w / 2, this.box.y + this.box.h / 2);
    }
  };
  private readonly onBlur = () => {
    this.focused = false;
    this.sync();
  };
  private readonly onClick = () => {
    if (this.id) this.cb.onPick(this.id);
  };

  constructor(private readonly cb: NeighborCallbacks) {
    const { btn, tag } = this;
    btn.type = 'button';
    btn.className = 'nb-deck-neighbor';
    btn.hidden = true;
    tag.className = 'nk-tooltip nb-deck-neighbor__tag';
    tag.setAttribute('aria-hidden', 'true');
    // hinter dem 3D-Canvas im Dokument: gleiche Ebene, also darüber
    document.body.append(btn, tag);
    btn.addEventListener('pointerenter', this.onEnter);
    btn.addEventListener('pointermove', this.onMove);
    btn.addEventListener('pointerleave', this.onLeave);
    btn.addEventListener('focus', this.onFocus);
    btn.addEventListener('blur', this.onBlur);
    btn.addEventListener('click', this.onClick);
  }

  /**
   * Fläche über den Umriss eines Geräts legen (`outline`: konvexes Vieleck in Bildschirm-px).
   * Ohne Gerät, oder wenn es kaum ins Bild ragt, gibt es keine Fläche.
   *
   * Solange die Kamera dem Zeiger folgt, wandert der Umriss in jedem Bild um Bruchteile eines
   * Pixels. Die Fläche zieht dann nur nach, wenn er sich merklich bewegt hat (das Umsetzen kostet
   * Stil und Layout); mit `exact` sitzt sie genau. Liefert false, wenn sie stehen geblieben ist.
   */
  place(
    id: DeckUnitId | null,
    outline: readonly (readonly [number, number])[] | null,
    vw: number,
    vh: number,
    exact = true,
  ): boolean {
    if (!id || !outline || outline.length < 3) {
      this.hide();
      return true;
    }
    if (!exact && id === this.id && !this.btn.hidden && outline.length === this.applied.length) {
      let drift = 0;
      for (let i = 0; i < outline.length; i++) {
        drift = Math.max(
          drift,
          Math.abs(outline[i][0] - this.applied[i][0]),
          Math.abs(outline[i][1] - this.applied[i][1]),
        );
      }
      if (drift < DRIFT) return drift === 0;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [x, y] of outline) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const x0 = Math.max(0, minX);
    const y0 = Math.max(0, minY);
    const w = Math.min(vw, maxX) - x0;
    const h = Math.min(vh, maxY) - y0;
    if (w < MIN_W || h < MIN_H) {
      this.hide();
      return true;
    }
    const { btn, box } = this;
    if (id !== this.id) {
      this.report(false);
      this.id = id;
      btn.setAttribute('aria-label', LABEL[id]);
      this.tag.textContent = LABEL[id];
      this.tagSize.w = 0;
    }
    box.x = x0;
    box.y = y0;
    box.w = w;
    box.h = h;
    const clip = outline.map(([x, y]) => `${(x - x0).toFixed(1)}px ${(y - y0).toFixed(1)}px`);
    const geo = `${x0.toFixed(1)}|${y0.toFixed(1)}|${w.toFixed(1)}|${h.toFixed(1)}|${clip.join()}`;
    if (geo !== this.geo) {
      this.geo = geo;
      const s = btn.style;
      s.left = `${x0.toFixed(1)}px`;
      s.top = `${y0.toFixed(1)}px`;
      s.width = `${w.toFixed(1)}px`;
      s.height = `${h.toFixed(1)}px`;
      s.clipPath = `polygon(${clip.join(', ')})`;
    }
    this.applied = outline.map(([x, y]) => [x, y]);
    btn.hidden = false;
    return true;
  }

  /** Keine Fläche (Fahrt, flache Ansicht, Gerät nicht im Bild). */
  hide(): void {
    this.report(false);
    this.over = false;
    this.focused = false;
    this.id = null;
    this.applied = [];
    this.btn.hidden = true;
  }

  private sync(): void {
    this.report(this.id !== null && (this.over || this.focused));
  }

  private report(on: boolean): void {
    if (on === this.on || !this.id) return;
    this.on = on;
    this.tag.toggleAttribute('data-on', on);
    this.cb.onHover(this.id, on);
  }

  /** Schild neben den Zeiger setzen – zur Bildmitte hin, damit es nie über den Rand hinausragt */
  private point(x: number, y: number): void {
    const { tag, tagSize } = this;
    if (!tagSize.w) {
      tagSize.w = tag.offsetWidth;
      tagSize.h = tag.offsetHeight;
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = x > vw / 2 ? x - tagSize.w - TAG_GAP : x + TAG_GAP;
    const top = Math.max(6, Math.min(vh - tagSize.h - 6, y - tagSize.h - TAG_GAP));
    tag.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }

  dispose(): void {
    this.report(false);
    this.id = null;
    this.btn.remove();
    this.tag.remove();
  }
}
