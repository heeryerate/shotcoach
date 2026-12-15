/** Power bar <-> cue speed mapping (gamma curve: more resolution at the soft end). */
export const SPEED_MIN = 0.2;
export const SPEED_MAX = 9;
const GAMMA = 1.6;

export const toFrac = (s: number) => Math.pow(Math.max(0, (s - SPEED_MIN) / (SPEED_MAX - SPEED_MIN)), 1 / GAMMA);
export const toSpeed = (f: number) => SPEED_MIN + (SPEED_MAX - SPEED_MIN) * Math.pow(Math.min(1, Math.max(0, f)), GAMMA);
export const speedLabel = (s: number) => (s < 1 ? 'soft' : s < 2.5 ? 'medium' : s < 5 ? 'firm' : s < 7 ? 'hard' : 'break');

/** Speed at the middle of the power bar (the stroke after each shot). */
export const MID_SPEED = Math.round(toSpeed(0.5) * 100) / 100;
