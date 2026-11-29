/**
 * Layout-Maße trotz 3D-Projektion.
 *
 * Das virtuelle Scrollen der Pad-Liste (Angular CDK) berechnet den sichtbaren Bereich aus
 * `getBoundingClientRect()` von Scroll-Container und Viewport. Unter der 3D-Projektion eines Geräts
 * sind diese Rechtecke gestaucht und perspektivisch verzerrt – die Liste würde falsche Zeilen
 * rendern (leere Flächen beim Scrollen). Solange ein Gerät projiziert ist, bekommen deshalb genau
 * diese Elemente ihr unverzerrtes Layout-Rechteck zurück; alle anderen Aufrufe (Menüs, Tooltips,
 * Tour …) sehen weiterhin die tatsächliche Lage auf dem Bildschirm.
 *
 * Mehrere Geräte (Nervbox, Mixer) können gleichzeitig projiziert sein: Jedes Element wird gegen das
 * Gerät gerechnet, in dem es liegt. Eigene Elemente lassen sich mit dem Attribut `data-nb-layout`
 * anmelden; für Einzelfälle gibt es {@link layoutRectOf}.
 */

const LAYOUT_CLASSES = ['cdk-virtual-scroll-viewport', 'cdk-virtual-scrollable'];
const LAYOUT_ATTR = 'data-nb-layout';

/** projizierte Geräte (mit Zähler: Intro und 3D-Ansicht dürfen sich überlappen) */
const roots = new Map<HTMLElement, number>();
let original: (() => DOMRect) | null = null;

function rootOf(el: Element): HTMLElement | null {
  for (const dev of roots.keys()) {
    if (dev !== el && dev.contains(el)) return dev;
  }
  return null;
}

function wantsLayoutRect(el: Element): boolean {
  const cl = el.classList;
  if (!cl) return false;
  for (const c of LAYOUT_CLASSES) {
    if (cl.contains(c)) return true;
  }
  return el.hasAttribute(LAYOUT_ATTR);
}

/** Rechteck ohne die Projektion des Geräts messen. */
function measureFlat(el: Element, dev: HTMLElement, measure: () => DOMRect): DOMRect {
  const t = dev.style.transform;
  if (!t || t === 'none') return measure.call(el);
  // Transform-Wechsel kostet kein Layout; es entsteht kein Bild dazwischen
  dev.style.transform = 'none';
  const r = measure.call(el);
  dev.style.transform = t;
  return r;
}

/** Aktivieren; gibt die Funktion zum Abschalten zurück. */
export function installLayoutShim(device: HTMLElement): () => void {
  roots.set(device, (roots.get(device) ?? 0) + 1);
  if (!original) {
    const proto = Element.prototype;
    const orig = proto.getBoundingClientRect;
    original = orig;
    proto.getBoundingClientRect = function (this: Element): DOMRect {
      if (roots.size && wantsLayoutRect(this)) {
        const dev = rootOf(this);
        if (dev) return measureFlat(this, dev, orig);
      }
      return orig.call(this);
    };
  }
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const n = (roots.get(device) ?? 1) - 1;
    if (n > 0) roots.set(device, n);
    else roots.delete(device);
    if (roots.size === 0 && original) {
      Element.prototype.getBoundingClientRect = original;
      original = null;
    }
  };
}

/**
 * Unverzerrtes Layout-Rechteck eines Elements (dort, wo es ohne 3D-Projektion läge). Ohne aktive
 * Projektion identisch mit `getBoundingClientRect()`.
 */
export function layoutRectOf(el: Element): DOMRect {
  const measure = original ?? Element.prototype.getBoundingClientRect;
  if (roots.size) {
    for (const dev of roots.keys()) {
      if (dev === el || dev.contains(el)) return measureFlat(el, dev, measure);
    }
  }
  return measure.call(el);
}
