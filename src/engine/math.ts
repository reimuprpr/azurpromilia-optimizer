/**
 * Strict IEEE 754 single-precision (`float32`) arithmetic, rounding, truncation,
 * and attribute clamping primitives matching C#/Unity runtime semantics.
 *
 * Zero Vue / DOM dependencies — safe in Node/Vitest, browser, and Web Workers.
 */

/** Cast any JS number to IEEE 754 float32. */
export function f32(x: number): number {
  return Math.fround(x);
}

/** float32 addition: f32(f32(a) + f32(b)). */
export function f32Add(a: number, b: number): number {
  return Math.fround(Math.fround(a) + Math.fround(b));
}

/** float32 subtraction: f32(f32(a) - f32(b)). */
export function f32Sub(a: number, b: number): number {
  return Math.fround(Math.fround(a) - Math.fround(b));
}

/** float32 multiplication: f32(f32(a) * f32(b)). */
export function f32Mul(a: number, b: number): number {
  return Math.fround(Math.fround(a) * Math.fround(b));
}

/** float32 division: f32(f32(a) / f32(b)). */
export function f32Div(a: number, b: number): number {
  return Math.fround(Math.fround(a) / Math.fround(b));
}

/** Left-associative float32 sum starting from 0. */
export function f32Sum(values: readonly number[]): number {
  let acc = 0;
  for (let i = 0; i < values.length; i++) {
    acc = Math.fround(acc + Math.fround(values[i]));
  }
  return acc;
}

/** Left-associative float32 product starting from 1. */
export function f32Prod(values: readonly number[]): number {
  let acc = 1;
  for (let i = 0; i < values.length; i++) {
    acc = Math.fround(acc * Math.fround(values[i]));
  }
  return acc;
}

/** Convert basis points (e.g. 1500 -> 0.15) to float32 ratio. */
export function bpsToRatio(bps: number): number {
  return Math.fround(Math.fround(bps) / 10000);
}

/** Convert percentage points (e.g. 33.75 -> 0.3375) to float32 ratio. */
export function pctToRatio(pct: number): number {
  return Math.fround(Math.fround(pct) / 100);
}

/**
 * IEEE 754 round-half-to-even (Banker's rounding) on a float32 value.
 * Used for damage/heal/poise outputs and non-HP panel display.
 */
export function bankersRound(x: number): number {
  const f = Math.fround(x);
  if (!Number.isFinite(f)) return 0;
  if (f === 0) return 0;
  const sign = f < 0 ? -1 : 1;
  const abs = Math.abs(f);
  const floorVal = Math.floor(abs);
  const frac = abs - floorVal;
  let roundedAbs: number;
  if (frac > 0.5) {
    roundedAbs = floorVal + 1;
  } else if (frac < 0.5) {
    roundedAbs = floorVal;
  } else {
    roundedAbs = floorVal % 2 === 0 ? floorVal : floorVal + 1;
  }
  const result = sign * roundedAbs;
  return result === 0 ? 0 : result;
}

/**
 * Truncate toward zero on a float32 value.
 * Used for Max HP Stage 1 write & Stage 3 real-time read, equip quality scaling,
 * pure shield damage, lifesteal, and thorns.
 */
export function truncToZero(x: number): number {
  const f = Math.fround(x);
  if (!Number.isFinite(f)) return 0;
  const result = Math.trunc(f);
  return result === 0 ? 0 : result;
}

/** Clamp a float32 value into [min, max]. */
export function clamp(x: number, min: number, max: number): number {
  let f = Math.fround(x);
  if (Number.isFinite(min)) {
    const fMin = Math.fround(min);
    if (f < fMin) f = fMin;
  }
  if (Number.isFinite(max)) {
    const fMax = Math.fround(max);
    if (f > fMax) f = fMax;
  }
  return f;
}

/**
 * Apply Stage 3 attribute clamping bounds per formulas-spec.md §1.4.
 */
export function applyAttributeClamp(attrId: string, rawValue: number): number {
  const f = Math.fround(rawValue);
  switch (attrId) {
    // Non-negative attributes (no upper cap)
    case '1': // ATK
    case '3': // DEF
    case '7': // Crit Rate
    case '8': // Crit Damage
    case '202': // Received poise break efficiency
    case '222': // Poise break efficiency
    case '229': // Overdrive intensity
    case '230': // Break value
    case '231': // Overdrive crit rate
      return f < 0 ? 0 : f;

    // Max HP has no hard clamp (truncated toward zero when read in combat)
    case '5':
      return f;

    // Damage / Heal bonuses: floor -1.0 (-100%), no upper cap
    case '21':
    case '23':
    case '24':
    case '51':
    case '52':
    case '53':
    case '54':
    case '55':
    case '56':
    case '57':
    case '58':
    case '59':
    case '60':
    case '125':
    case '127':
    case '129':
    case '131':
    case '133':
      return f < -1.0 ? -1.0 : f;

    // Damage reductions / Elemental resistances: [-1.0, +0.95]
    case '22':
    case '61':
    case '62':
    case '63':
    case '64':
    case '65':
    case '66':
    case '67':
    case '68':
    case '69':
    case '70':
      return clamp(f, -1.0, 0.95);

    // Crit resistance / Crit damage reduction: upper cap +0.95, no lower bound
    case '101':
    case '102': {
      const maxVal = Math.fround(0.95);
      return f > maxVal ? maxVal : f;
    }

    // Counter multipliers (232, 233) & other unbounded attributes: no clamp
    case '232':
    case '233':
    default:
      return f;
  }
}
