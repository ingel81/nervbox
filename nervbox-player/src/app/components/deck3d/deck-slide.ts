/**
 * Flacher Gerätewechsel (ohne 3D: Safari/WebKit, schwache Geräte, Handy): Die beiden Oberflächen
 * liegen im selben Slot und schieben seitlich durch – der Mixer steht rechts neben der Nervbox,
 * also kommt er von rechts und geht nach rechts.
 */

const GAP_PX = 56;
const EASING = 'cubic-bezier(0.32, 0.72, 0.18, 1)';

export interface DeviceSlide {
  /** sofort in die Endlage springen (ruft `done` auf) */
  finish(): void;
  /**
   * Eines der beiden Elemente wurde im DOM ersetzt (Mixer: dunkles Gehäuse → nachgeladenes Gerät):
   * Das neue Element übernimmt die laufende Bewegung an derselben Stelle.
   */
  replace(old: HTMLElement, next: HTMLElement): void;
}

/**
 * `from` schiebt hinaus, `to` herein. `dir` = +1: `to` kommt von rechts (zum Mixer), −1: von links
 * (zurück zur Nervbox). `done` läuft genau einmal, wenn `to` an seinem Platz liegt.
 */
export function slideDevices(
  from: HTMLElement,
  to: HTMLElement,
  dir: 1 | -1,
  durationMs: number,
  done: () => void,
): DeviceSlide {
  const shift = (sign: number): string => `translateX(calc(${sign} * (100% + ${GAP_PX}px)))`;
  const opts: KeyframeAnimationOptions = { duration: durationMs, easing: EASING, fill: 'both' };
  const outFrames = [{ transform: 'translateX(0)' }, { transform: shift(-dir) }];
  const inFrames = [{ transform: shift(dir) }, { transform: 'translateX(0)' }];
  let outEl = from;
  let inEl = to;
  let out = outEl.animate(outFrames, opts);
  let inn = inEl.animate(inFrames, opts);
  let finished = false;
  const finish = (): void => {
    if (finished) return;
    finished = true;
    // erst den Endzustand herstellen (ausgeblendet/eingeblendet), dann die Animationen lösen
    done();
    out.cancel();
    inn.cancel();
  };
  const watch = (anim: Animation): void => {
    anim.finished.then(
      () => {
        if (anim === inn) finish();
      },
      () => undefined,
    );
  };
  watch(inn);
  return {
    finish,
    replace(old: HTMLElement, next: HTMLElement): void {
      if (finished) return;
      if (old === inEl) {
        const t = inn.currentTime;
        inn.cancel();
        inEl = next;
        inn = next.animate(inFrames, opts);
        inn.currentTime = t;
        watch(inn);
      } else if (old === outEl) {
        const t = out.currentTime;
        out.cancel();
        outEl = next;
        out = next.animate(outFrames, opts);
        out.currentTime = t;
      }
    },
  };
}
