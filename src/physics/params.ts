/**
 * Physical parameters. SI units throughout (m, s, kg, rad).
 *
 * Defaults follow WPA equipment specs and the measured values collected by
 * Alciatore ("Technical Proofs"), Han (2005) and the pooltool project.
 * Every value here is a calibration knob: real tables differ, mainly in cloth
 * speed (muRoll), ball-ball friction (clean vs dirty balls) and cushion response.
 */
export interface PhysicsParams {
  g: number;
  /** ball mass (kg) */
  m: number;
  /** ball radius (m) */
  R: number;
  /** ball-cloth sliding friction */
  muSlide: number;
  /** ball-cloth rolling resistance (cloth "speed": lower = faster cloth) */
  muRoll: number;
  /** spin (z-axis) friction coefficient */
  muSpin: number;
  /** ball-ball coefficient of restitution */
  eBall: number;
  /** ball-ball friction  mu(v) = a + b * exp(-c * v)  (Alciatore, TP A.14) */
  ballFrictionA: number;
  ballFrictionB: number;
  ballFrictionC: number;
  /** ball-cushion restitution */
  eCushion: number;
  /** ball-cushion friction */
  muCushion: number;
  /** cushion nose contact height above the slate (m) */
  cushionHeight: number;
  /** cue stick mass (kg) */
  cueMass: number;
  /** cue tip / ball collision restitution */
  eTip: number;
  /** effective shaft end-mass (kg); governs squirt. ~8 g standard, ~5 g low-deflection */
  endMass: number;
  /** ball-slate (through the cloth) restitution, for jumps and landings */
  eSlate: number;
  /** ball-cloth friction during a bounce on the slate */
  muSlate: number;
  /**
   * ball-cloth friction during the slate reaction that comes with an elevated
   * cue hit. The standard massé model (Alciatore; pooltool) takes it as 0, so
   * the ball keeps its massé spin and curves on a parabola afterwards.
   */
  muSlateStrike: number;
}

export const DEFAULT_PARAMS: PhysicsParams = {
  g: 9.81,
  m: 0.170,
  R: 0.028575, // 2.25 in diameter
  muSlide: 0.2,
  muRoll: 0.01,
  muSpin: 0.01,
  eBall: 0.95,
  ballFrictionA: 9.951e-3,
  ballFrictionB: 0.108,
  ballFrictionC: 1.088,
  eCushion: 0.85,
  muCushion: 0.2,
  cushionHeight: 0.0365, // ~63.5% of ball diameter
  cueMass: 0.54, // 19 oz
  eTip: 0.75,
  endMass: 0.008,
  eSlate: 0.5,
  muSlate: 0.2,
  muSlateStrike: 0,
};
