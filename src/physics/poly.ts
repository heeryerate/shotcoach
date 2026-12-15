/**
 * Real-root isolation for low-degree polynomials on an interval.
 * Coefficients are ascending: c[0] + c[1] t + c[2] t^2 + ...
 *
 * Strategy: the roots of p' split [a,b] into monotone pieces; each piece holds
 * at most one root, found by bisection. Recursing on p' down to degree 1 makes
 * this exact up to floating point and immune to the conditioning problems of
 * closed-form quartic formulas.
 */
export function evalPoly(c: number[], t: number): number {
  let r = 0;
  for (let i = c.length - 1; i >= 0; i--) r = r * t + c[i];
  return r;
}

export function derivative(c: number[]): number[] {
  const d: number[] = [];
  for (let i = 1; i < c.length; i++) d.push(c[i] * i);
  return d;
}

function trim(c: number[]): number[] {
  let n = c.length;
  while (n > 0 && c[n - 1] === 0) n--;
  return c.slice(0, n);
}

function bisect(c: number[], a: number, b: number, fa: number): number {
  let lo = a;
  let hi = b;
  let flo = fa;
  for (let i = 0; i < 80; i++) {
    const mid = 0.5 * (lo + hi);
    if (mid === lo || mid === hi) break;
    const fm = evalPoly(c, mid);
    if (fm === 0) return mid;
    if (fm > 0 === flo > 0) {
      lo = mid;
      flo = fm;
    } else hi = mid;
  }
  return 0.5 * (lo + hi);
}

export function rootsInInterval(coeffs: number[], a: number, b: number): number[] {
  const c = trim(coeffs);
  if (c.length <= 1) return [];
  if (c.length === 2) {
    const r = -c[0] / c[1];
    return r >= a && r <= b ? [r] : [];
  }
  const crit = rootsInInterval(derivative(c), a, b);
  const pts = [a, ...crit, b];
  const roots: number[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const x0 = pts[i];
    const x1 = pts[i + 1];
    const f0 = evalPoly(c, x0);
    const f1 = evalPoly(c, x1);
    if (f0 === 0) {
      if (roots.length === 0 || roots[roots.length - 1] !== x0) roots.push(x0);
      continue;
    }
    if (f0 > 0 !== f1 > 0 && f1 !== 0) roots.push(bisect(c, x0, x1, f0));
    else if (f1 === 0 && i === pts.length - 2) roots.push(x1);
  }
  return roots;
}

/**
 * Earliest t in [0, tmax] where p goes from positive to non-positive
 * (a "gap" closing). Returns 0 if already overlapping and still approaching.
 */
export function firstClosing(c: number[], tmax: number): number | null {
  const d = derivative(c);
  const f0 = evalPoly(c, 0);
  if (f0 <= 0 && evalPoly(d, 0) < 0) return 0;
  for (const r of rootsInInterval(c, 0, tmax)) {
    if (r <= 1e-12) continue;
    if (evalPoly(d, r) < 0) return r;
  }
  return null;
}
