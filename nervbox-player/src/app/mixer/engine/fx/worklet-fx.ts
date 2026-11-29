/**
 * Effekte, die als AudioWorklet laufen: Tonhöhe, Autotune, Roboter. Die Rechenkerne liegen in
 * engine/dsp, das Worklet-Modul in engine/worklet. Ist das Modul in diesem Kontext (noch) nicht
 * geladen, liefert die Fabrik eine Durchleitung – die Kette wird neu gesteckt, sobald es da ist.
 */
import type { FxModule } from '../../state/project.model';
import { workletsReady } from '../worklet/loader';
import { FX_SMOOTH_SEC, disconnectAll } from './fx-node';
import type { FxEnv, FxFactory, FxNode } from './fx-node';
import { SHIFT_LATENCY_SEC } from './tails';

export { SHIFT_LATENCY_SEC };

function bypass(ctx: BaseAudioContext): FxNode {
  const node = new GainNode(ctx);
  return {
    input: node,
    output: node,
    set: () => undefined,
    tail: () => 0,
    dispose: () => disconnectAll([node]),
  };
}

function worklet(
  env: FxEnv,
  m: FxModule,
  name: string,
  keys: readonly string[],
  tailSec: number,
): FxNode {
  const { ctx } = env;
  if (!workletsReady(ctx)) return bypass(ctx);
  const parameterData: Record<string, number> = {};
  for (const key of keys) {
    if (key in m.p) parameterData[key] = m.p[key];
  }
  const node = new AudioWorkletNode(ctx, name, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    channelCount: 2,
    channelCountMode: 'explicit',
    channelInterpretation: 'speakers',
    parameterData,
  });
  return {
    input: node,
    output: node,
    set(p) {
      for (const key of keys) {
        const param = node.parameters.get(key);
        if (!param || !(key in p)) continue;
        if (ctx.currentTime === 0) param.value = p[key];
        else param.setTargetAtTime(p[key], ctx.currentTime, FX_SMOOTH_SEC);
      }
    },
    tail: () => tailSec,
    dispose: () => disconnectAll([node]),
  };
}

/** Tonhöhe ±12 Halbtöne, Dauer bleibt. */
export const pitchFx: FxFactory = (env, m) =>
  worklet(env, m, 'mx-shift', ['semis'], SHIFT_LATENCY_SEC + 0.03);

/** Autotune: Tonart, Tonleiter, Stärke, Tempo. */
export const autotuneFx: FxFactory = (env, m) =>
  worklet(env, m, 'mx-autotune', ['key', 'scale', 'amount', 'speed'], SHIFT_LATENCY_SEC + 0.03);

/** Roboter: Tonlage, Bänder, Träger, Mix. */
export const robotFx: FxFactory = (env, m) =>
  worklet(env, m, 'mx-vocoder', ['freq', 'bands', 'wave', 'mix'], 0.15);
