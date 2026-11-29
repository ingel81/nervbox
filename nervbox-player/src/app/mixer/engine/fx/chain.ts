/**
 * Eine Effektkette (Clip, Spur oder Master): die eingeschalteten Module in Reihe zwischen einem
 * festen Eingang und einem festen Ausgang. Wer die Kette benutzt, verbindet nur diese beiden.
 *
 * `sync()` unterscheidet zwei Fälle:
 * - nur Parameter geändert → gleitend übernehmen, kein Umbau (Drehregler wirken live)
 * - Aufbau geändert (Modul dazu/weg, an/aus, Reihenfolge) → Kette neu stecken
 */
import type { FxModule } from '../../state/project.model';
import { disconnectAll } from './fx-node';
import type { FxEnv, FxNode } from './fx-node';
import { workletsReady } from '../worklet/loader';
import { FX_FACTORIES, WORKLET_FX } from './registry';

interface Slot {
  module: FxModule;
  node: FxNode;
}

export class FxChain {
  readonly input: GainNode;
  readonly output: GainNode;
  private readonly env: FxEnv;
  private slots: Slot[] = [];
  private key = '';
  private disposed = false;

  constructor(env: FxEnv, modules: readonly FxModule[]) {
    this.env = env;
    this.input = new GainNode(env.ctx);
    this.output = new GainNode(env.ctx);
    this.build(modules);
  }

  /** Anzahl der Module, die gerade als Knoten in der Kette stecken. */
  get size(): number {
    return this.slots.length;
  }

  /** Neuen Stand übernehmen. Liefert true, wenn die Kette umgesteckt wurde. */
  sync(modules: readonly FxModule[]): boolean {
    if (this.disposed) return false;
    if (structureKey(modules, this.env.ctx) !== this.key) {
      this.build(modules);
      return true;
    }
    const active = activeModules(modules);
    for (let i = 0; i < this.slots.length; i++) {
      const m = active[i];
      if (m.p !== this.slots[i].module.p) this.slots[i].node.set(m.p);
      this.slots[i].module = m;
    }
    return false;
  }

  /** Nachklang der ganzen Kette in Sekunden (Module in Reihe: die Fahnen addieren sich). */
  tail(): number {
    let sum = 0;
    for (const s of this.slots) sum += s.node.tail(s.module.p);
    return sum;
  }

  /** Pegelminderung der Kompressoren in dieser Kette (dB ≤ 0), je Modul-Kennung. */
  reductions(): Map<string, number> {
    const out = new Map<string, number>();
    for (const s of this.slots) {
      if (s.node.reduction) out.set(s.module.id, s.node.reduction());
    }
    return out;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const s of this.slots) s.node.dispose();
    this.slots = [];
    disconnectAll([this.input, this.output]);
  }

  private build(modules: readonly FxModule[]): void {
    for (const s of this.slots) s.node.dispose();
    try {
      this.input.disconnect();
    } catch {
      // war noch nicht verbunden
    }
    this.slots = activeModules(modules).map((module) => ({
      module,
      node: FX_FACTORIES[module.type]!(this.env, module),
    }));
    let head: AudioNode = this.input;
    for (const s of this.slots) {
      head.connect(s.node.input);
      head = s.node.output;
    }
    head.connect(this.output);
    this.key = structureKey(modules, this.env.ctx);
  }
}

/** Module, die als Knoten in die Kette gehören: eingeschaltet und mit Fabrik. */
function activeModules(modules: readonly FxModule[]): FxModule[] {
  return modules.filter((m) => m.on && !!FX_FACTORIES[m.type]);
}

/**
 * Kennzeichnet den Aufbau: ändert er sich, muss umgesteckt werden. Bei Worklet-Effekten gehört
 * dazu, ob das Worklet-Modul geladen ist – vorher steckt dort nur eine Durchleitung.
 */
function structureKey(modules: readonly FxModule[], ctx: BaseAudioContext): string {
  const active = activeModules(modules);
  let key = active.map((m) => `${m.id}:${m.type}`).join('|');
  if (active.some((m) => WORKLET_FX.includes(m.type))) key += workletsReady(ctx) ? '#w1' : '#w0';
  return key;
}
