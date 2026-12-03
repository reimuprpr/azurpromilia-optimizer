import { describe, expect, it } from 'vitest';
import {
  applyAttributeClamp,
  bankersRound,
  bpsToRatio,
  clamp,
  f32,
  f32Add,
  f32Div,
  f32Mul,
  f32Prod,
  f32Sub,
  f32Sum,
  pctToRatio,
  truncToZero,
} from '../index';

describe('math primitives (strict IEEE-754 float32)', () => {
  it('enforces single-precision rounding on every binary operation', () => {
    // Classic f32 vs f64 divergence: 5197.4995 in f32 vs 5197.5+ in f64
    const base = f32(3000.0);
    const conflict = f32(1.0);
    const part = f32(1.1);
    const mastery = f32Add(1.0, f32Div(200.0, 4000));
    const breakZ = f32(1.5);
    const acc = f32Mul(f32Mul(f32Mul(f32Mul(base, conflict), part), mastery), breakZ);
    expect(acc).toBe(5197.49951171875);
    expect(bankersRound(acc)).toBe(5197);

    // f64 would have produced 5197.500000000001 -> 5198
    const f64Acc = 3000.0 * 1.0 * 1.1 * (1 + 200.0 / 4000) * 1.5;
    expect(f64Acc).toBeGreaterThan(5197.5);
  });

  it('implements f32 arithmetic helpers cleanly', () => {
    expect(f32Add(0.1, 0.2)).toBe(Math.fround(Math.fround(0.1) + Math.fround(0.2)));
    expect(f32Sub(1.0, 0.1)).toBe(Math.fround(1.0 - Math.fround(0.1)));
    expect(f32Mul(0.96, 0.96)).toBe(Math.fround(Math.fround(0.96) * Math.fround(0.96)));
    expect(f32Div(900, 1665)).toBe(0.5405405163764954);
    expect(f32Sum([0.1, 0.2, 0.3])).toBe(Math.fround(Math.fround(Math.fround(0.1) + Math.fround(0.2)) + Math.fround(0.3)));
    expect(f32Prod([4.2, 1.15])).toBe(Math.fround(Math.fround(4.2) * Math.fround(1.15)));
    expect(bpsToRatio(1500)).toBe(Math.fround(0.15));
    expect(pctToRatio(33.75)).toBe(Math.fround(0.3375));
  });

  it('implements IEEE 754 round-half-to-even (bankersRound)', () => {
    expect(bankersRound(0.5)).toBe(0);
    expect(bankersRound(1.5)).toBe(2);
    expect(bankersRound(2.5)).toBe(2);
    expect(bankersRound(3.5)).toBe(4);
    expect(bankersRound(4.5)).toBe(4);
    expect(bankersRound(-0.5)).toBe(0);
    expect(bankersRound(-1.5)).toBe(-2);
    expect(bankersRound(-2.5)).toBe(-2);
    expect(bankersRound(-0.2)).toBe(0);
    expect(Object.is(bankersRound(-0.2), -0)).toBe(false);
    expect(bankersRound(9968.6953125)).toBe(9969);
    expect(bankersRound(5197.49951171875)).toBe(5197);
    expect(bankersRound(NaN)).toBe(0);
    expect(bankersRound(Infinity)).toBe(0);
  });

  it('implements truncToZero toward zero', () => {
    expect(truncToZero(3947.4)).toBe(3947);
    expect(truncToZero(15966.0947265625)).toBe(15966);
    expect(truncToZero(-3.9)).toBe(-3);
    expect(truncToZero(-0.5)).toBe(0);
    expect(Object.is(truncToZero(-0.5), -0)).toBe(false);
    expect(truncToZero(NaN)).toBe(0);
  });

  it('clamps ranges and Stage 3 attribute boundaries per formulas-spec.md', () => {
    expect(clamp(1.2, 0, 1)).toBe(1);
    expect(clamp(-0.5, 0, 1)).toBe(0);

    // ATK/DEF/CR/CD/OD/BRK/OD_CR >= 0
    for (const id of ['1', '3', '7', '8', '229', '230', '231', '202', '222']) {
      expect(applyAttributeClamp(id, -10)).toBe(0);
      expect(applyAttributeClamp(id, 5000)).toBe(5000);
    }

    // Max HP ('5') has no hard clamp
    expect(applyAttributeClamp('5', 15966.0947)).toBe(f32(15966.0947));

    // Damage / heal bonus >= -1.0
    for (const id of ['21', '23', '51', '52', '60', '125', '127', '133']) {
      expect(applyAttributeClamp(id, -1.5)).toBe(-1.0);
      expect(applyAttributeClamp(id, 3.5)).toBe(3.5);
    }

    // Elem res / gen dmg red in [-1.0, +0.95]
    for (const id of ['22', '61', '62', '66', '70']) {
      expect(applyAttributeClamp(id, -1.5)).toBe(-1.0);
      expect(applyAttributeClamp(id, 1.2)).toBe(f32(0.95));
      expect(applyAttributeClamp(id, -0.35)).toBe(f32(-0.35));
    }

    // Crit res / Crit dmg red <= +0.95, unbounded below
    for (const id of ['101', '102']) {
      expect(applyAttributeClamp(id, 1.2)).toBe(f32(0.95));
      expect(applyAttributeClamp(id, -0.5)).toBe(f32(-0.5));
    }

    // Counter multipliers 232 / 233 unbounded (allow negative reduction)
    expect(applyAttributeClamp('232', -0.4)).toBe(f32(-0.4));
    expect(applyAttributeClamp('233', -0.5)).toBe(f32(-0.5));
  });
});
