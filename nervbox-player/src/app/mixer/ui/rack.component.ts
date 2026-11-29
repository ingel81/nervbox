import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  afterNextRender,
  computed,
  inject,
} from '@angular/core';
import { DeckViewService } from '../../core/services/deck-view.service';
import { MixerEngine } from '../engine/engine.service';
import { FX_DEFS, paramToPct, pctToParam } from '../engine/fx-defs';
import type { FxParamDef } from '../engine/fx-defs';
import { WORKLET_FX } from '../engine/fx/registry';
import type { FxModule } from '../state/project.model';
import { busFx, moveFx, removeFx, setFxParam, toggleFx } from '../state/project.ops';
import type { FxBus } from '../state/project.ops';
import { ProjectStore } from '../state/project.store';
import { MixerActions } from './actions.service';
import { KnobComponent } from './knob.component';
import { MixerUi } from './mixer-ui.service';

interface ModuleView {
  module: FxModule;
  label: string;
  sub: string;
  color: string;
  width: number;
  knobs: { def: FxParamDef; pct: number; value: string }[];
  /** Wahlschalter im Fuß des Moduls */
  seg: { def: FxParamDef; index: number } | null;
  /** Kompressor: Anzeige „Drückt“ */
  meter: boolean;
  /** Worklet-Modul, aber AudioWorklets gehen hier nicht (kein HTTPS) */
  unavailable: boolean;
}

/**
 * Effekt-Rack (STUDIO): links die Wahl, worauf es wirkt (Auswahl · Spur · Summe), rechts die
 * Steckmodule der gewählten Kette. Regler wirken live; ein Dreh ist ein Rückgängig-Schritt.
 * Sind mehrere Clips gewählt, zeigt das Rack die Kette des ersten und überträgt jede Änderung
 * auf die gleichen Module der anderen.
 */
@Component({
  selector: 'app-mx-rack',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [KnobComponent],
  host: { style: 'display: contents' },
  template: `
    <div class="nk-panel mx-rack" aria-label="Effekt-Rack" data-tour="mx-rack">
      <div class="nk-bus">
        <span class="nk-label mx-rack__label"
          >Effekt-Rack<span class="mx-rack__label-more"> · wirkt auf</span></span
        >
        @for (b of buses(); track b.kind; let i = $index) {
          @if (i > 0) {
            <span class="nk-bus__arrow" aria-hidden="true">▼</span>
          }
          <button
            type="button"
            class="nk-bus__item"
            [class.nk-bus__item--on]="b.on"
            [class.nk-bus__item--none]="!b.bus"
            [attr.aria-pressed]="b.on"
            (click)="pick(b.bus)"
          >
            <span class="nk-bus__kind">{{ b.kind }}</span>
            <span class="nk-bus__name">{{ b.name }}</span>
            <span class="nk-bus__count">{{ b.count }} FX</span>
          </button>
        }
      </div>
      <div class="mx-rack__bay">
        @for (v of modules(); track v.module.id; let i = $index) {
          <div
            class="nk-mod"
            [class.nk-mod--off]="!v.module.on || v.unavailable"
            [style.--nk-mod-c]="v.color"
            [style.width.px]="v.width"
            [attr.data-mod]="v.module.id"
          >
            <div class="nk-mod__top">
              <span class="nk-mod__pos">{{ i + 1 }}</span>
              <span
                class="nk-mod__grip"
                title="Ziehen = Reihenfolge ändern"
                (pointerdown)="gripDown($event, v.module.id)"
                (pointermove)="gripMove($event)"
                (pointerup)="gripUp($event)"
                (pointercancel)="gripUp($event)"
              ></span>
              <button
                type="button"
                class="nk-mod__eject"
                [attr.aria-label]="v.label + ' aus dem Rack ziehen'"
                (click)="eject(v.module.id)"
              >
                ×
              </button>
              <button
                type="button"
                class="nk-mod__power"
                role="switch"
                [attr.aria-checked]="v.module.on"
                [attr.aria-label]="v.label + (v.module.on ? ' ausschalten' : ' einschalten')"
                (click)="power(v.module.id)"
              ></button>
            </div>
            <div class="nk-mod__face">
              <div class="nk-mod__title">
                <span>{{ v.label }}</span>
                <small>{{ v.unavailable ? 'BRAUCHT HTTPS' : v.sub }}</small>
              </div>
              <div class="nk-mod__knobs">
                @for (k of v.knobs; track k.def.key) {
                  <app-mx-knob
                    [label]="k.def.label"
                    [value]="k.value"
                    [pct]="k.pct"
                    (gestureStart)="store.begin(v.label + ' · ' + k.def.label.toLocaleUpperCase())"
                    (turn)="turn(v, k.def, $event)"
                    (gestureEnd)="end()"
                    (resetValue)="reset(v, k.def)"
                  />
                }
                @if (v.knobs.length === 0) {
                  <span class="nk-mod__plain">ohne Regler</span>
                }
                @if (v.meter) {
                  <div class="nk-gr" [attr.data-gr]="v.module.id">
                    <span class="nk-knob__label">Drückt</span>
                    <span class="nk-meter nk-gr__meter" aria-hidden="true">
                      @for (s of grSegs; track s) {
                        <span class="nk-meter__seg"></span>
                      }
                    </span>
                    <span class="nk-knob__value">0 dB</span>
                  </div>
                }
              </div>
              <div class="nk-mod__foot">
                @if (v.seg; as seg) {
                  <span class="nk-seg" role="radiogroup" [attr.aria-label]="seg.def.label">
                    @for (o of seg.def.options; track o; let oi = $index) {
                      <button
                        type="button"
                        class="nk-seg__opt"
                        [class.nk-seg--on]="seg.index === oi"
                        role="radio"
                        [attr.aria-checked]="seg.index === oi"
                        (click)="choose(v, seg.def, oi)"
                      >
                        {{ o }}
                      </button>
                    }
                  </span>
                }
              </div>
            </div>
          </div>
        }
        <button type="button" class="nk-mod-slot" (click)="openModules()">
          <b>+</b>Modul<br />stecken
        </button>
      </div>
    </div>
  `,
})
export class RackComponent implements OnDestroy {
  private readonly deck = inject(DeckViewService);
  private readonly engine = inject(MixerEngine);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly actions = inject(MixerActions);
  protected readonly store = inject(ProjectStore);
  protected readonly ui = inject(MixerUi);

  protected readonly grSegs = [0, 1, 2, 3, 4, 5];

  /** Spur, auf die sich der mittlere Knopf bezieht: die gewählte Kette, sonst die angefasste Spur */
  private readonly trackId = computed(() => {
    const chosen = this.ui.rackBus();
    if (chosen?.kind === 'track') return chosen.trackId;
    const p = this.store.project();
    const focus = this.actions.focusTrack();
    return p.tracks.some((t) => t.id === focus) ? focus : (p.tracks[0]?.id ?? null);
  });

  /** Kette, die das Rack zeigt */
  protected readonly bus = computed<FxBus>(() => {
    const p = this.store.project();
    const chosen = this.ui.rackBus();
    if (chosen?.kind === 'master') return chosen;
    if (chosen?.kind === 'track' && p.tracks.some((t) => t.id === chosen.trackId)) return chosen;
    const sel = this.store.selectedClips()[0];
    if (sel && chosen?.kind !== 'track') return { kind: 'clip', clipId: sel.id };
    const track = this.trackId();
    return track ? { kind: 'track', trackId: track } : { kind: 'master' };
  });

  protected readonly buses = computed(() => {
    const p = this.store.project();
    const current = this.bus();
    const sel = this.store.selectedClips();
    const track = p.tracks.find((t) => t.id === this.trackId());
    const ti = track ? p.tracks.indexOf(track) : -1;
    const count = (fx: readonly FxModule[]) => fx.filter((m) => m.on).length;
    return [
      {
        kind: 'Auswahl',
        name:
          sel.length === 0 ? 'kein Clip' : sel.length === 1 ? sel[0].name : `${sel.length} Clips`,
        count: sel[0] ? count(sel[0].fx) : 0,
        on: current.kind === 'clip',
        bus: sel[0] ? ({ kind: 'clip', clipId: sel[0].id } as FxBus) : null,
      },
      {
        kind: track ? `Spur ${ti + 1}` : 'Spur',
        name: track ? track.name.toLocaleUpperCase('de-DE') : '–',
        count: track ? count(track.fx) : 0,
        on: current.kind === 'track',
        bus: track ? ({ kind: 'track', trackId: track.id } as FxBus) : null,
      },
      {
        kind: 'Summe',
        name: 'MASTER',
        count: count(p.master.fx),
        on: current.kind === 'master',
        bus: { kind: 'master' } as FxBus,
      },
    ];
  });

  protected readonly modules = computed<ModuleView[]>(() => {
    const off = this.engine.worklets() === 'off';
    return busFx(this.store.project(), this.bus()).map((module) => {
      const def = FX_DEFS[module.type];
      const knobDefs = def.params.filter((p) => !p.options);
      const segDef = def.params.find((p) => p.options);
      const meter = module.type === 'comp';
      return {
        module,
        label: def.label,
        sub: def.sub,
        color: def.color,
        width: Math.max(104, 26 + knobDefs.length * 54 + (meter ? 44 : 0), segDef ? 186 : 0),
        knobs: knobDefs.map((d) => {
          const value = module.p[d.key] ?? d.def;
          return { def: d, pct: paramToPct(d, value), value: d.format(value) };
        }),
        seg: segDef ? { def: segDef, index: Math.round(module.p[segDef.key] ?? segDef.def) } : null,
        meter,
        unavailable: off && WORKLET_FX.includes(module.type),
      };
    });
  });

  private offFrame: (() => void) | null = null;
  private drag: { pointer: number; moduleId: string } | null = null;

  constructor() {
    afterNextRender(() => {
      this.offFrame = this.engine.onFrame(() => this.paintReduction());
    });
  }

  ngOnDestroy(): void {
    this.offFrame?.();
    if (this.drag) this.store.cancel();
  }

  /** Alle Ketten, auf die eine Änderung wirkt (bei Mehrfachauswahl jede gewählte Clip-Kette). */
  private targets(): FxBus[] {
    const bus = this.bus();
    if (bus.kind !== 'clip') return [bus];
    return this.store.selectedClips().map((c) => ({ kind: 'clip', clipId: c.id }) as FxBus);
  }

  /**
   * Änderung an einem Modul auf alle Ziele übertragen: Im gezeigten Clip das Modul selbst, in den
   * anderen gewählten Clips das Modul gleicher Art an gleicher Stelle.
   */
  private each(moduleId: string, fn: (bus: FxBus, id: string) => void): void {
    const shown = this.bus();
    const chain = busFx(this.store.project(), shown);
    const index = chain.findIndex((m) => m.id === moduleId);
    if (index < 0) return;
    const type = chain[index].type;
    for (const bus of this.targets()) {
      const other = busFx(this.store.project(), bus)[index];
      if (other && other.type === type) fn(bus, other.id);
    }
  }

  protected pick(bus: FxBus | null): void {
    if (!bus) {
      this.ui.say('EFFEKT-RACK', 'ERST EINEN CLIP WÄHLEN', 'DANN WIRKT DAS RACK AUF DIE AUSWAHL');
      return;
    }
    // „Auswahl“ folgt der Auswahl (kein fester Clip), Spur und Summe bleiben stehen
    this.ui.rackBus.set(bus.kind === 'clip' ? null : bus);
    if (bus.kind === 'clip') this.actions.focusTrack.set(this.actions.focusTrack());
  }

  protected turn(v: ModuleView, def: FxParamDef, pct: number): void {
    const value = pctToParam(def, pct);
    this.store.patch((p) => {
      let next = p;
      this.each(v.module.id, (bus, id) => (next = setFxParam(next, bus, id, def.key, value)));
      return next;
    });
    this.ui.gesture.set({
      top: `${v.label} · ${def.label.toLocaleUpperCase('de-DE')}`,
      main: def.format(value).toLocaleUpperCase('de-DE'),
      big: true,
      hint: 'DOPPELKLICK = GRUNDSTELLUNG · UMSCHALT = FEIN',
    });
  }

  protected end(): void {
    this.store.commit();
    this.ui.gesture.set(null);
  }

  protected reset(v: ModuleView, def: FxParamDef): void {
    this.store.apply(`${v.label} · ${def.label.toLocaleUpperCase('de-DE')}`, (p) => {
      let next = p;
      this.each(v.module.id, (bus, id) => (next = setFxParam(next, bus, id, def.key, def.def)));
      return next;
    });
  }

  protected choose(v: ModuleView, def: FxParamDef, index: number): void {
    this.store.apply(`${v.label} · ${def.options?.[index] ?? ''}`, (p) => {
      let next = p;
      this.each(v.module.id, (bus, id) => (next = setFxParam(next, bus, id, def.key, index)));
      return next;
    });
    this.ui.say(v.label, def.format(index).toLocaleUpperCase('de-DE'), '');
  }

  protected power(moduleId: string): void {
    const m = busFx(this.store.project(), this.bus()).find((x) => x.id === moduleId);
    if (!m) return;
    const label = FX_DEFS[m.type].label;
    this.store.apply(`${label} ${m.on ? 'AUS' : 'AN'}`, (p) => {
      let next = p;
      this.each(moduleId, (bus, id) => (next = toggleFx(next, bus, id)));
      return next;
    });
    this.ui.say('MODUL', `${label} ${m.on ? 'AUS' : 'AN'}`, '');
  }

  protected eject(moduleId: string): void {
    const m = busFx(this.store.project(), this.bus()).find((x) => x.id === moduleId);
    if (!m) return;
    const label = FX_DEFS[m.type].label;
    this.store.apply(`${label} GEZOGEN`, (p) => {
      let next = p;
      this.each(moduleId, (bus, id) => (next = removeFx(next, bus, id)));
      return next;
    });
    this.ui.say('MODUL', `${label} GEZOGEN`, 'RÜCKGÄNGIG STECKT ES WIEDER');
  }

  protected openModules(): void {
    if (!this.ui.drawerOpen()) this.ui.toggleDrawer();
    this.ui.setDrawerTab('mods');
    this.ui.say('MODUL STECKEN', 'IN DER SCHUBLADE WÄHLEN', 'REITER MODULE · KLICK = INS RACK');
  }

  // ------------------------------------------------------------------ Reihenfolge per Griff

  protected gripDown(e: PointerEvent, moduleId: string): void {
    if (e.button > 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    this.drag = { pointer: e.pointerId, moduleId };
    this.store.begin('REIHENFOLGE');
  }

  protected gripMove(e: PointerEvent): void {
    const d = this.drag;
    if (!d || d.pointer !== e.pointerId) return;
    const x = this.deck.unproject(e.clientX, e.clientY).x;
    const mods = [...this.host.nativeElement.querySelectorAll<HTMLElement>('.nk-mod')];
    // Zielstelle: so viele Module liegen mit ihrer Mitte links vom Zeiger
    let index = 0;
    for (const el of mods) {
      if (el.dataset['mod'] === d.moduleId) continue;
      const r = this.deck.layoutRect(el);
      if (x > r.left + r.width / 2) index++;
    }
    this.store.patch((p) => {
      let next = p;
      this.each(d.moduleId, (bus, id) => (next = moveFx(next, bus, id, index)));
      return next;
    });
    this.ui.gesture.set({
      top: 'EFFEKT-RACK',
      main: `AN STELLE ${index + 1}`,
      big: true,
      hint: 'DIE REIHENFOLGE BESTIMMT DEN KLANG',
    });
  }

  protected gripUp(e: PointerEvent): void {
    if (!this.drag || this.drag.pointer !== e.pointerId) return;
    this.drag = null;
    this.store.commit();
    this.ui.gesture.set(null);
  }

  // ------------------------------------------------------------------ Anzeige „Drückt“

  private paintReduction(): void {
    const els = this.host.nativeElement.querySelectorAll<HTMLElement>('[data-gr]');
    if (els.length === 0) return;
    const bus = this.bus();
    // Clip-Ketten laufen je Stimme: dort gibt es keinen einzelnen Wert
    const values =
      bus.kind === 'clip'
        ? null
        : this.engine.reductions(bus.kind === 'track' ? { trackId: bus.trackId } : {});
    els.forEach((el) => {
      const db = Math.min(0, values?.get(el.dataset['gr'] ?? '') ?? 0);
      const lit = Math.max(0, Math.min(6, Math.round(-db / 3)));
      if (el.dataset['lit'] === String(lit)) return;
      el.dataset['lit'] = String(lit);
      const segs = el.querySelectorAll<HTMLElement>('.nk-meter__seg');
      // die Kette füllt sich von oben nach unten (Pegel wird weggedrückt)
      segs.forEach((seg, i) => {
        seg.className = i >= 6 - lit ? 'nk-meter__seg nk-meter__seg--y' : 'nk-meter__seg';
      });
      const text = el.querySelector<HTMLElement>('.nk-knob__value');
      if (text) text.textContent = lit === 0 ? '0 dB' : `−${Math.round(-db)} dB`;
    });
  }
}
