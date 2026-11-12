import { parseColor } from '../../utils/parse';
import type { PathKitModule, PathKitPath } from '../pathkit/types';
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

function silhouette(PathKit: PathKitModule, ds: string[]): string {
  const UNION = PathKit.PathOp?.UNION ?? 1;
  let joined: PathKitPath | null = null;
  for (const d of ds) {
    const p = PathKit.FromSVGString(d);
    if (!p) continue;
    p.simplify();
    if (!joined) {
      joined = p;
      continue;
    }
    const next = PathKit.MakeFromOp(joined, p, UNION);
    p.delete?.();
    if (next) {
      joined.delete?.();
      joined = next;
    }
  }
  if (!joined) return '';
  const d = orientedPathData(PathKit, joined);
  joined.delete?.();
  return d;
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
  return {
    layers: emitted,
    monochrome: silhouette(
      PathKit,
      layers.map((layer) => layer.d)
    ),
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
