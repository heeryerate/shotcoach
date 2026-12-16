/** Power bar <-> cue speed mapping (gamma curve: more resolution at the soft end). */
export const SPEED_MIN = 0.2;
/** Ordinary shots: bar top and the stroke every new shot starts with. */
export const SPEED_MAX_SHOT = 5;
export const DEFAULT_SPEED = 2.5;
/** 8-ball / 9-ball break. */
export const SPEED_MAX_BREAK = 11;
export const DEFAULT_BREAK_SPEED = 9;
const GAMMA = 1.6;

export const toFrac = (s: number, max = SPEED_MAX_SHOT) => Math.min(1, Math.pow(Math.max(0, (s - SPEED_MIN) / (max - SPEED_MIN)), 1 / GAMMA));
export const toSpeed = (f: number, max = SPEED_MAX_SHOT) => SPEED_MIN + (max - SPEED_MIN) * Math.pow(Math.min(1, Math.max(0, f)), GAMMA);
export const speedLabel = (s: number) => (s < 1 ? 'soft' : s < 2.5 ? 'medium' : s < 5 ? 'firm' : s < 7 ? 'hard' : 'break');
