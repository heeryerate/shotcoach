import { DEFAULT_PARAMS, type PhysicsParams } from './physics/params';

export interface PhysicsPreset {
  name: string;
  builtin?: boolean;
  /** only the values that differ from DEFAULT_PARAMS */
  params: Partial<PhysicsParams>;
}

/** Approximate starting points; calibrate against your own table. */
export const BUILTIN_PRESETS: PhysicsPreset[] = [
  { name: 'Standard', builtin: true, params: {} },
  { name: 'Tournament fast cloth', builtin: true, params: { muRoll: 0.007, muSlide: 0.18 } },
  { name: 'Bar box slow cloth', builtin: true, params: { muRoll: 0.013, muSlide: 0.22, eCushion: 0.8 } },
  { name: 'Dirty balls (more throw)', builtin: true, params: { ballFrictionB: 0.15 } },
];

export const STORE_KEY = 'shotcoach.physicsPresets';

export function diffFromDefault(p: PhysicsParams): Partial<PhysicsParams> {
  const d: Partial<PhysicsParams> = {};
  for (const k of Object.keys(DEFAULT_PARAMS) as (keyof PhysicsParams)[]) if (p[k] !== DEFAULT_PARAMS[k]) d[k] = p[k];
  return d;
}

export function resolve(preset: PhysicsPreset): PhysicsParams {
  return { ...DEFAULT_PARAMS, ...preset.params };
}

export function sameParams(a: PhysicsParams, b: PhysicsParams): boolean {
  return (Object.keys(DEFAULT_PARAMS) as (keyof PhysicsParams)[]).every((k) => Math.abs(a[k] - b[k]) < 1e-12);
}

export function allPresets(user: PhysicsPreset[]): PhysicsPreset[] {
  return [...BUILTIN_PRESETS, ...user];
}

/** Add or replace a user preset. Built-in names are reserved. */
export function upsertPreset(user: PhysicsPreset[], name: string, params: PhysicsParams): PhysicsPreset[] {
  const n = name.trim();
  if (!n) throw new Error('Preset needs a name');
  if (BUILTIN_PRESETS.some((b) => b.name.toLowerCase() === n.toLowerCase())) throw new Error(`"${n}" is a built-in preset`);
  const entry: PhysicsPreset = { name: n, params: diffFromDefault(params) };
  const i = user.findIndex((u) => u.name === n);
  if (i >= 0) return user.map((u, k) => (k === i ? entry : u));
  return [...user, entry];
}

export function removePreset(user: PhysicsPreset[], name: string): PhysicsPreset[] {
  return user.filter((u) => u.name !== name);
}

export function loadUserPresets(storage: Pick<Storage, 'getItem'>): PhysicsPreset[] {
  try {
    const raw = storage.getItem(STORE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((p) => p && typeof p.name === 'string' && typeof p.params === 'object')
      .map((p) => ({ name: p.name, params: p.params }));
  } catch {
    return [];
  }
}

export function saveUserPresets(storage: Pick<Storage, 'setItem'>, user: PhysicsPreset[]) {
  storage.setItem(STORE_KEY, JSON.stringify(user.map((u) => ({ name: u.name, params: u.params }))));
}
