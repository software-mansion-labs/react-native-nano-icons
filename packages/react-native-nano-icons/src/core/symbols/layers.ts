import { parseColor } from '../../utils/parse';
import {
  approxSignedAreaFromContourCmds,
  cmdsToPathData,
  type Contour,
  contourToPolyline,
  orientedContours,
  verbMap,
} from '../pathkit/contours';
import type { Cmd, PathKitModule, VerbMap } from '../pathkit/types';
import {
  canonicalWinding,
  orientedPathData,
  reversedWinding,
} from '../pathkit/winding';

/**
 * Resolve stacked layers into SF Symbol template layers. Monochrome joins every
 * layer into one nonzero-filled path, multicolor paints each layer on its own:
 * 1. Knockouts: layers annotated with `data-nano-knockout`, or (when nothing is
 *    annotated) near-white layers over ink. Their part over ink is emitted with
 *    reversed winding, so it cancels the ink beneath it in monochrome while
 *    multicolor still paints it in its own fill. Their part over nothing is
 *    drawn in both modes.
 * 2. Occlusion: subtract layers above from each layer; ink is never cut by a
 *    knockout, so the winding under every knockout is exactly one.
 * In: back→front layers with fills. Out: visible layers in z-order plus the
 * monochrome silhouette.
 */
export type SymbolLayerInput = {
  d: string;
  fill: string | null;
  knockout?: boolean;
};

export type SymbolLayer = { d: string; fill: string | null };

export type ResolvedSymbolLayers = {
  layers: SymbolLayer[];
  monochrome: string;
};

const OPAQUE_ALPHA = 0.999;
const MAX_GAP_WIDTH_PER_SIZE = 0.001;

export function isKnockoutFill(fill: string | null): boolean {
  if (fill === null) return false;
  const [r, g, b, a] = parseColor(fill);
  return a >= 0.9 && r >= 240 && g >= 240 && b >= 240;
}

function isOpaque(fill: string | null): boolean {
  return fill === null || parseColor(fill)[3] >= OPAQUE_ALPHA;
}

function knockoutFlags(layers: SymbolLayerInput[]): boolean[] {
  if (layers.some((l) => l.knockout)) return layers.map((l) => !!l.knockout);
  const whiteFlags = layers.map((l) => isKnockoutFill(l.fill));
  return whiteFlags.some((w) => !w) ? whiteFlags : layers.map(() => false);
}

function pathOps(PathKit: PathKitModule) {
  const Ops = PathKit.PathOp ?? {};
  const run = (a: string, b: string, op: number): string => {
    if (a.trim() === '') return op === (Ops.UNION ?? 1) ? b : '';
    if (b.trim() === '') return op === (Ops.INTERSECT ?? 2) ? '' : a;
    const pa = PathKit.FromSVGString(a);
    const pb = PathKit.FromSVGString(b);
    const out = pa && pb ? PathKit.MakeFromOp(pa, pb, op) : null;
    pa?.delete?.();
    pb?.delete?.();
    if (!out) return a;
    const d = orientedPathData(PathKit, out);
    out.delete?.();
    return d;
  };
  return {
    difference: (a: string, b: string) => run(a, b, Ops.DIFFERENCE ?? 0),
    union: (a: string, b: string) => run(a, b, Ops.UNION ?? 1),
    intersect: (a: string, b: string) => run(a, b, Ops.INTERSECT ?? 2),
  };
}

function resolveWithKnockouts(
  PathKit: PathKitModule,
  layers: SymbolLayerInput[],
  flags: boolean[],
  onKnockoutLayer?: (index: number) => void
): ResolvedSymbolLayers {
  const ops = pathOps(PathKit);
  const visible: string[] = new Array(layers.length).fill('');
  const knockoutFootprint = layers.reduce(
    (footprint, layer, i) =>
      flags[i] ? ops.union(footprint, layer.d) : footprint,
    ''
  );

  let aboveAll = '';
  let knockoutsAbove = '';
  let opaqueInkAbove = '';
  let translucentInkAbove = '';

  for (let i = layers.length - 1; i >= 0; i--) {
    const { d, fill } = layers[i]!;
    if (flags[i]) {
      visible[i] = ops.difference(
        d,
        translucentInkAbove === ''
          ? aboveAll
          : ops.union(opaqueInkAbove, knockoutsAbove)
      );
      knockoutsAbove = ops.union(knockoutsAbove, d);
      aboveAll = ops.union(aboveAll, d);
      continue;
    }
    aboveAll = ops.union(aboveAll, d);
    const covered =
      translucentInkAbove === ''
        ? opaqueInkAbove
        : ops.union(
            opaqueInkAbove,
            ops.intersect(translucentInkAbove, knockoutFootprint)
          );
    visible[i] = ops.difference(d, covered);
    if (isOpaque(fill)) {
      opaqueInkAbove = ops.union(opaqueInkAbove, d);
    } else {
      translucentInkAbove = ops.union(translucentInkAbove, d);
    }
  }

  const emitted: SymbolLayer[] = [];
  let monochrome = '';
  layers.forEach((layer, i) => {
    const region = visible[i]!;
    if (region.trim() === '') return;
    if (!flags[i]) {
      emitted.push({ d: canonicalWinding(PathKit, region), fill: layer.fill });
      monochrome = ops.union(monochrome, region);
      return;
    }
    const inside = ops.intersect(region, monochrome);
    const outside = ops.difference(region, monochrome);
    const parts = [
      inside.trim() === '' ? '' : reversedWinding(PathKit, inside),
      outside.trim() === '' ? '' : canonicalWinding(PathKit, outside),
    ].filter((part) => part !== '');
    if (inside.trim() !== '') onKnockoutLayer?.(i);
    emitted.push({ d: parts.join(' '), fill: layer.fill });
    monochrome = ops.union(ops.difference(monochrome, inside), outside);
  });

  return { layers: emitted, monochrome: canonicalWinding(PathKit, monochrome) };
}

function contoursOf(PathKit: PathKitModule, d: string): Contour[] {
  const path = PathKit.FromSVGString(d);
  if (!path) return [];
  const contours = orientedContours(path.toCmds(), verbMap(PathKit));
  path.delete?.();
  return contours;
}

function perimeter(cmds: readonly Cmd[], V: VerbMap): number {
  const points = contourToPolyline(cmds, V);
  return points.reduce((sum, [x, y], i) => {
    const [nextX, nextY] = points[(i + 1) % points.length]!;
    return sum + Math.hypot(nextX - x, nextY - y);
  }, 0);
}

function backLayerFillingGaps(
  PathKit: PathKitModule,
  layers: SymbolLayer[]
): SymbolLayer[] {
  const [back, ...front] = layers;
  const bounds = contentBounds(
    PathKit,
    layers.map((layer) => layer.d)
  );
  if (!back || !bounds || !front.every((layer) => isOpaque(layer.fill))) {
    return layers;
  }
  const V = verbMap(PathKit);
  const area = ({ cmds }: Contour) => approxSignedAreaFromContourCmds(cmds, V);
  const maxGapWidth = MAX_GAP_WIDTH_PER_SIZE * Math.max(bounds[2], bounds[3]);
  const isGap = (piece: Contour) =>
    (2 * area(piece)) / perimeter(piece.cmds, V) < maxGapWidth;
  const pathData = ({ cmds }: Contour) => cmdsToPathData(cmds, V);
  const ops = pathOps(PathKit);
  const ink = canonicalWinding(
    PathKit,
    layers.map((layer) => layer.d).join(' ')
  );
  const filledBack = layers
    .flatMap((layer) => contoursOf(PathKit, layer.d))
    .filter((contour) => area(contour) < 0)
    .map(pathData)
    .reduce((backD, hole) => {
      const uncovered = contoursOf(PathKit, ops.difference(hole, ink)).filter(
        (piece) => area(piece) > 0
      );
      const realHoles = uncovered.filter((piece) => !isGap(piece));
      if (realHoles.length === uncovered.length) return backD;
      const holeExceptReal = ops.difference(
        hole,
        realHoles.map(pathData).join(' ')
      );
      if (realHoles.length > 0 && holeExceptReal === hole) return backD;
      return ops.union(backD, holeExceptReal);
    }, back.d);
  return filledBack === back.d
    ? layers
    : [{ ...back, d: filledBack }, ...front];
}

function resolveStacked(
  PathKit: PathKitModule,
  layers: SymbolLayerInput[]
): ResolvedSymbolLayers {
  const emitted: SymbolLayer[] = [];
  for (const { d, fill } of layers) {
    const oriented = canonicalWinding(PathKit, d);
    if (oriented.trim() !== '') emitted.push({ d: oriented, fill });
  }
  const closed = backLayerFillingGaps(PathKit, emitted);
  return {
    layers: closed,
    monochrome: closed.map((layer) => layer.d).join(' '),
  };
}

export function resolveSymbolLayers(
  PathKit: PathKitModule,
  layers: SymbolLayerInput[],
  options?: { onKnockoutLayer?: (index: number) => void }
): ResolvedSymbolLayers {
  const flags = knockoutFlags(layers);
  if (flags.some(Boolean)) {
    return resolveWithKnockouts(
      PathKit,
      layers,
      flags,
      options?.onKnockoutLayer
    );
  }
  if (layers.length <= 1) {
    return {
      layers: layers.map((l) => ({ d: l.d, fill: l.fill })),
      monochrome: layers[0]?.d ?? '',
    };
  }
  return resolveStacked(PathKit, layers);
}

/**
 * Tight bounding box [x, y, w, h] of path `d` strings in source coords, or null.
 * Used to fit icon content (not the padded viewBox) to the cap band.
 */
export function contentBounds(
  PathKit: PathKitModule,
  ds: string[]
): [number, number, number, number] | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const d of ds) {
    const p = PathKit.FromSVGString(d);
    if (!p) continue;
    const b = p.getBounds();
    p.delete?.();
    if (
      !Number.isFinite(b.fLeft) ||
      !Number.isFinite(b.fTop) ||
      !Number.isFinite(b.fRight) ||
      !Number.isFinite(b.fBottom)
    ) {
      continue;
    }
    if (b.fLeft < minX) minX = b.fLeft;
    if (b.fTop < minY) minY = b.fTop;
    if (b.fRight > maxX) maxX = b.fRight;
    if (b.fBottom > maxY) maxY = b.fBottom;
  }
  if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return null;
  return [minX, minY, maxX - minX, maxY - minY];
}
