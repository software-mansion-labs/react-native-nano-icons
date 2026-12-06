/** @jest-environment node */

import { createPathOps, type PathOps } from '../src/core/flatten/pathops';
import {
  parseSvgPath,
  buildD,
  asCmdSeq,
  type SvgCommand,
} from '../src/core/flatten/path';
import { Affine2D } from '../src/core/flatten/transform';
import { loadPathKit } from './helpers/geometry';
import { flattenSvg } from '../src/core/flatten/index';

let ops: PathOps;

const extent = (cmds: SvgCommand[], axis: 0 | 1): [number, number] => {
  const values = cmds.flatMap(([, args]) =>
    args.filter((_, i) => i % 2 === axis)
  );
  return [Math.min(...values), Math.max(...values)];
};
const xs = (cmds: SvgCommand[]) => extent(cmds, 0);
const ys = (cmds: SvgCommand[]) => extent(cmds, 1);

// points along every segment, for measuring how far an outline drifts
const samplePoints = (cmds: SvgCommand[]): [number, number][] => {
  const points: [number, number][] = [];
  let current: [number, number] = [0, 0];
  let start: [number, number] = [0, 0];
  for (const [cmd, args] of cmds) {
    if (cmd === 'M') {
      current = start = [args[0]!, args[1]!];
      continue;
    }
    const controls: [number, number][] = [current];
    if (cmd === 'Z') controls.push(start);
    for (let i = 0; i < args.length; i += 2) {
      controls.push([args[i]!, args[i + 1]!]);
    }
    for (let step = 1; step <= 16; step++) {
      const t = step / 16;
      let level = controls;
      while (level.length > 1) {
        level = level
          .slice(1)
          .map(([x, y], i): [number, number] => [
            level[i]![0] + (x - level[i]![0]) * t,
            level[i]![1] + (y - level[i]![1]) * t,
          ]);
      }
      points.push(level[0]!);
    }
    current = controls[controls.length - 1]!;
  }
  return points;
};

beforeAll(async () => {
  ops = createPathOps(await loadPathKit());
}, 60_000);

const rect = (x: number, y: number, w: number, h: number) =>
  parseSvgPath(
    `M${x},${y} L${x + w},${y} L${x + w},${y + h} L${x},${y + h} Z`,
    true
  );

describe('boolean ops', () => {
  test('union of overlapping rects', () => {
    const merged = ops.union(
      [rect(0, 0, 10, 10), rect(5, 0, 10, 10)],
      ['nonzero', 'nonzero']
    );
    expect(ops.pathArea(merged, 'nonzero')).toBeCloseTo(150, 6);
    expect(xs(merged)).toEqual([0, 15]);
  });

  test('intersection of overlapping rects', () => {
    const clipped = ops.intersection(
      [rect(0, 0, 10, 10), rect(5, 0, 10, 10)],
      ['nonzero', 'nonzero']
    );
    expect(ops.pathArea(clipped, 'nonzero')).toBeCloseTo(50, 6);
    expect(xs(clipped)).toEqual([5, 10]);
  });

  test('single input still gets simplified', () => {
    // two identical overlapping subpaths collapse to one
    const doubled = [...rect(0, 0, 10, 10), ...rect(0, 0, 10, 10)];
    const merged = ops.union([doubled], ['nonzero']);
    expect(ops.pathArea(merged, 'nonzero')).toBeCloseTo(100, 6);
    const moveCount = merged.filter(([c]) => c === 'M').length;
    expect(moveCount).toBe(1);
  });

  test('empty input yields empty output', () => {
    expect(ops.union([], [])).toEqual([]);
  });
});

describe('removeOverlaps', () => {
  test('evenodd ring keeps its hole contour', () => {
    // outer 10x10 with inner 4x4, both CW: evenodd -> ring with hole.
    // pathArea sums |area| per contour, so a preserved ring reads 100 + 16.
    const ring = [...rect(0, 0, 10, 10), ...rect(3, 3, 4, 4)];
    const simplified = ops.removeOverlaps(ring, 'evenodd');
    expect(ops.pathArea(simplified, 'nonzero')).toBeCloseTo(116, 6);
    const moveCount = simplified.filter(([c]) => c === 'M').length;
    expect(moveCount).toBe(2);
  });

  test('nonzero same-winding rects merge instead', () => {
    const ring = [...rect(0, 0, 10, 10), ...rect(3, 3, 4, 4)];
    const simplified = ops.removeOverlaps(ring, 'nonzero');
    expect(ops.pathArea(simplified, 'nonzero')).toBeCloseTo(100, 6);
  });
});

describe('transformCmds', () => {
  test('scale and translate', () => {
    const moved = ops.transformCmds(
      rect(0, 0, 10, 10),
      Affine2D.fromString('translate(5 5) scale(2)')
    );
    expect(xs(moved)).toEqual([5, 25]);
    expect(ys(moved)).toEqual([5, 25]);
  });
});

describe('strokeCmds', () => {
  test('stroked line has area, unstroked has none', () => {
    const line = asCmdSeq('M0,5 L10,5');
    expect(ops.pathArea(line, 'nonzero')).toBe(0);
    const stroked = ops.strokeCmds(line, 'butt', 'miter', 2, 4, 0.1);
    expect(ops.pathArea(stroked, 'nonzero')).toBeCloseTo(20, 1);
    const [minY, maxY] = ys(stroked);
    expect(minY).toBeCloseTo(4, 6);
    expect(maxY).toBeCloseTo(6, 6);
  });

  test('stroked circles on a 24-unit viewBox stay round', () => {
    for (const [r, width] of [
      [10, 1.5],
      [3, 1.5],
      [1, 0.5],
    ] as const) {
      const circle = asCmdSeq(
        `M${12 - r},12 A${r},${r} 0 1 0 ${12 + r},12 A${r},${r} 0 1 0 ${
          12 - r
        },12 Z`
      );
      const stroked = ops.strokeCmds(circle, 'round', 'round', width, 4, 0.024);
      const worst = Math.max(
        ...samplePoints(stroked).map(([x, y]) => {
          const d = Math.hypot(x - 12, y - 12);
          return Math.min(
            Math.abs(d - (r - width / 2)),
            Math.abs(d - (r + width / 2))
          );
        })
      );
      expect(worst).toBeLessThan(0.05);
    }
  });

  test('keeps an open outline hollow where simplify fills it at one scale', () => {
    const cloud = asCmdSeq(
      'M17.4776 8.69731C17.485 8.69727 17.4925 8.69726 17.5 8.69726C19.9853 8.69726 22 10.6103 22 12.9702C22 14.8307 20.7478 16.4134 19 17M17.4776 8.69731C17.4924 8.54092 17.5 8.38254 17.5 8.22248C17.5 5.33819 15.0376 3 12 3C9.12324 3 6.76233 5.09718 6.52042 7.76927M17.4776 8.69731C17.3753 9.77451 16.9286 10.7574 16.2428 11.5459M6.52042 7.76927C3.98398 7.99846 2 10.0269 2 12.4954C2 14.0487 2.78555 15.4278 4 16.2939M6.52042 7.76927C6.67826 7.75501 6.83823 7.74771 7 7.74771C8.12582 7.74771 9.16474 8.10103 10.0005 8.69726'
    );
    // this tolerance strokes at 64x, where simplify fills the inside
    const stroked = ops.strokeCmds(cloud, 'round', 'round', 1.5, 4, 0.0015);
    // about 73 when hollow, about 98 with the inside filled
    expect(ops.pathArea(stroked, 'nonzero')).toBeLessThan(80);
  });

  test('unknown cap rejects', () => {
    expect(() =>
      ops.strokeCmds(asCmdSeq('M0,0 L1,1'), 'weird', 'miter', 1, 4, 0.1)
    ).toThrow('Unsupported cap');
  });

  test('round-trips through buildD/parseSvgPath', () => {
    const stroked = ops.strokeCmds(
      asCmdSeq('M0,5 L10,5'),
      'round',
      'round',
      2,
      4,
      0.1
    );
    const d = buildD(stroked);
    expect(parseSvgPath(d, true).length).toBe(stroked.length);
  });
});

describe('defs ordering', () => {
  test('gradients are sorted by id regardless of document order', async () => {
    const PathKit = await loadPathKit();
    const grad = (id: string, color: string) =>
      `<linearGradient id="${id}"><stop offset="0" stop-color="${color}"/></linearGradient>`;
    const path = (id: string, d: string) =>
      `<path d="${d}" fill="url(#${id})"/>`;
    // document order is descending so a naive insert would keep it reversed
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><defs>' +
      grad('ccc', 'blue') +
      grad('bbb', 'green') +
      grad('aaa', 'red') +
      '</defs>' +
      path('ccc', 'M0 0L10 0L10 10Z') +
      path('bbb', 'M10 10L20 10L20 20Z') +
      path('aaa', 'M0 10L5 10L5 20Z') +
      '</svg>';
    const out = flattenSvg(svg, PathKit);
    const ids = [...out.matchAll(/Gradient id="(\w+)"/g)].map((m) => m[1]);
    expect(ids).toEqual(['aaa', 'bbb', 'ccc']);
  });
});
