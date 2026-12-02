/** @jest-environment node */

import path from 'node:path';

import type { PathKitModule } from '../src/core/pathkit/types';
import {
  analyzeWinding,
  pathDataWithWinding,
  rasterSafePathData,
  touchTolerance,
} from '../src/core/pathkit/winding';
import { prepareSvgLayers } from '../src/core/pipeline/prepare';
import {
  loadPathKit,
  flattenContours,
  signedArea,
  windingAt,
} from './helpers/geometry';

let PathKit: PathKitModule;

beforeAll(async () => {
  PathKit = await loadPathKit();
}, 60_000);

const SQUARE = 'M0 0 H100 V100 H0 Z';
const SQUARE_REVERSED = 'M0 0 V100 H100 V0 Z';
const HOLE = 'M25 25 V75 H75 V25 Z';
const HOLE_REVERSED = 'M25 25 H75 V75 H25 Z';
const SIDE_SQUARE_REVERSED = 'M200 0 V100 H300 V0 Z';

const signs = (d: string) => analyzeWinding(PathKit, d)?.outerSigns ?? null;

describe('analyzeWinding', () => {
  test('a contour has the sign of its direction', () => {
    const [sign] = signs(SQUARE)!;
    expect(sign).not.toBe(0);
    expect(signs(SQUARE_REVERSED)).toEqual([-sign!]);
  });

  test('a hole turning against its outline has the outline sign', () => {
    const [sign] = signs(SQUARE)!;
    expect(signs(`${SQUARE} ${HOLE}`)).toEqual([sign, sign]);
  });

  test('separate outlines keep their own signs', () => {
    const [sign] = signs(SQUARE)!;
    expect(signs(`${SQUARE} ${SIDE_SQUARE_REVERSED}`)).toEqual([sign, -sign!]);
  });

  test('a hole turning with its outline cannot be analysed', () => {
    expect(signs(`${SQUARE} ${HOLE_REVERSED}`)).toBeNull();
  });

  test('crossing contours cannot be analysed', () => {
    expect(signs(`${SQUARE} M50 50 H150 V150 H50 Z`)).toBeNull();
  });

  test('an empty path cannot be analysed', () => {
    expect(signs('')).toBeNull();
  });

  test('contours count as touching within a tolerance that follows the viewBox', () => {
    expect(touchTolerance([0, 0, 24, 24])).toBe(0.002);
    const nearlyTouching = 'M0 0 H400 V400 H0 Z M400.04 0 H800 V400 H400.04 Z';
    expect(analyzeWinding(PathKit, nearlyTouching)).not.toBeNull();
    expect(
      analyzeWinding(PathKit, nearlyTouching, touchTolerance([0, 0, 960, 960]))
    ).toBeNull();
  });
});

describe('pathDataWithWinding', () => {
  const areas = (d: string) => flattenContours(PathKit, d).map(signedArea);

  test('keeps a path that already has the sign', () => {
    const d = `${SQUARE} ${HOLE}`;
    const analysis = analyzeWinding(PathKit, d)!;
    expect(
      pathDataWithWinding(PathKit, d, analysis, analysis.outerSigns[0] as 1)
    ).toBe(d);
  });

  test('reverses every contour for the opposite sign', () => {
    const d = `${SQUARE} ${HOLE}`;
    const analysis = analyzeWinding(PathKit, d)!;
    const flipped = pathDataWithWinding(
      PathKit,
      d,
      analysis,
      -analysis.outerSigns[0]! as 1
    );
    expect(areas(flipped)).toEqual(areas(d).map((a) => -a));
  });

  test('reverses only the outlines with the other sign', () => {
    const d = `${SQUARE} ${SIDE_SQUARE_REVERSED}`;
    const analysis = analyzeWinding(PathKit, d)!;
    const sign = analysis.outerSigns[0] as 1;
    const out = pathDataWithWinding(PathKit, d, analysis, sign);
    expect(analyzeWinding(PathKit, out)!.outerSigns).toEqual([sign, sign]);
    expect(areas(out).map(Math.abs)).toEqual(areas(d).map(Math.abs));
  });
});

describe('rasterSafePathData', () => {
  const areas = (d: string) => flattenContours(PathKit, d).map(signedArea);
  const safe = (d: string) => {
    const parsed = PathKit.FromSVGString(d)!;
    const out = rasterSafePathData(PathKit, parsed, 0.002);
    parsed.delete?.();
    return out;
  };

  test('keeps separate outlines that turn one way', () => {
    expect(safe(`${SQUARE} M200 0 H300 V100 H200 Z`)).toBeNull();
  });

  test('keeps an outline with its hole', () => {
    expect(safe(`${SQUARE} ${HOLE}`)).toBeNull();
  });

  test('turns a stray outline the way of the others', () => {
    const d = `${SQUARE} ${SIDE_SQUARE_REVERSED}`;
    const out = safe(d)!;
    expect(new Set(areas(out).map(Math.sign)).size).toBe(1);
    expect(areas(out).map(Math.abs)).toEqual(areas(d).map(Math.abs));
  });

  test('merges a contour drawn twice into one', () => {
    expect(areas(safe(`${SQUARE} ${SQUARE}`)!).map(Math.abs)).toEqual([10000]);
  });

  test('merges overlapping contours into one outline with the same fill', () => {
    const out = safe(`${SQUARE} M50 50 H150 V150 H50 Z`)!;
    expect(areas(out).map(Math.abs)).toEqual([17500]);
  });

  test('keeps the fill of round-capped strokes that PathKit simplify breaks', async () => {
    const prepared = await prepareSvgLayers({
      filePath: path.join(
        __dirname,
        '../test_icons/swm_icons/broken/Flag3.svg'
      ),
      fileLabel: 'Flag3.svg',
      pathkit: PathKit,
    });
    const contours = flattenContours(PathKit, safe(prepared!.paths[0]!.d)!);
    expect(contours).toHaveLength(1);
    expect(windingAt(contours, [5, 8])).not.toBe(0);
    expect(windingAt(contours, [9, 10])).toBe(0);
  });
});
