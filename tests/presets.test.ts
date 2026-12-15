import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from '../src/physics/params';
import { loadUserPresets, removePreset, resolve, saveUserPresets, upsertPreset } from '../src/physicsPresets';

function memStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe('physics presets', () => {
  it('save / update / remove round trip through storage', () => {
    const s = memStorage();
    let user = upsertPreset([], 'My table', { ...DEFAULT_PARAMS, muRoll: 0.009 });
    expect(user[0].params).toEqual({ muRoll: 0.009 });
    user = upsertPreset(user, 'My table', { ...DEFAULT_PARAMS, muRoll: 0.008, eCushion: 0.8 });
    expect(user.length).toBe(1);
    saveUserPresets(s, user);
    const loaded = loadUserPresets(s);
    expect(resolve(loaded[0]).muRoll).toBe(0.008);
    expect(resolve(loaded[0]).eCushion).toBe(0.8);
    expect(removePreset(loaded, 'My table')).toEqual([]);
  });

  it('built-in names are reserved and names must be non-empty', () => {
    expect(() => upsertPreset([], 'standard', DEFAULT_PARAMS)).toThrow();
    expect(() => upsertPreset([], '  ', DEFAULT_PARAMS)).toThrow();
  });

  it('corrupt storage yields no presets', () => {
    expect(loadUserPresets({ getItem: () => '{bad' })).toEqual([]);
  });
});
