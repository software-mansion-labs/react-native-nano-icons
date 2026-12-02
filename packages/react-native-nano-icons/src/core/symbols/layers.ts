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
  pathOpData,
  reversedContour,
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
// Widest misalignment gap, as a share of the icon size.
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

// Boolean ops on path data; a failed op returns its first operand.
function pathOps(PathKit: PathKitModule) {
  return {
    difference: (a: string, b: string) =>
      a.trim() === '' || b.trim() === ''
        ? a
        : (pathOpData(PathKit, a, b, 'difference') ?? a),
    intersect: (a: string, b: string) =>
      a.trim() === '' || b.trim() === ''
        ? ''
        : (pathOpData(PathKit, a, b, 'intersect') ?? a),
  };
}

// Joins canonically wound paths into one path filling their union.
function joined(...ds: string[]): string {
  return ds.filter((d) => d.trim() !== '').join(' ');
}

// Resolves icons that have knockout layers.
function resolveWithKnockouts(
  PathKit: PathKitModule,
  layers: SymbolLayerInput[],
  flags: boolean[],
  touchTolerance: number | undefined,
  onKnockoutLayer?: (index: number) => void
): ResolvedSymbolLayers {
  const ops = pathOps(PathKit);
  const drawn = layers.map((layer) =>
    canonicalWinding(PathKit, layer.d, touchTolerance)
  );
  const visible: string[] = new Array(layers.length).fill('');
  const knockoutFootprint = joined(...drawn.filter((_, i) => flags[i]));

  let aboveAll = '';
  let knockoutsAbove = '';
  let opaqueInkAbove = '';
  let translucentInkAbove = '';

  for (let i = layers.length - 1; i >= 0; i--) {
    const d = drawn[i]!;
    if (flags[i]) {
      visible[i] = ops.difference(
        d,
        translucentInkAbove === ''
          ? aboveAll
          : joined(opaqueInkAbove, knockoutsAbove)
      );
      knockoutsAbove = joined(knockoutsAbove, d);
      aboveAll = joined(aboveAll, d);
      continue;
    }
    aboveAll = joined(aboveAll, d);
    const covered =
      translucentInkAbove === ''
        ? opaqueInkAbove
        : joined(
            opaqueInkAbove,
            ops.intersect(translucentInkAbove, knockoutFootprint)
          );
    visible[i] = ops.difference(d, covered);
    if (isOpaque(layers[i]!.fill)) {
      opaqueInkAbove = joined(opaqueInkAbove, d);
    } else {
      translucentInkAbove = joined(translucentInkAbove, d);
    }
  }

  const emitted: SymbolLayer[] = [];
  layers.forEach((layer, i) => {
    const region = visible[i]!;
    if (region.trim() === '') return;
    if (!flags[i]) {
      emitted.push({
        d: canonicalWinding(PathKit, region, touchTolerance),
        fill: layer.fill,
      });
      return;
    }
    const emit = (d: string) => emitted.push({ d, fill: layer.fill });
    const ink = joined(...emitted.map((below) => below.d));
    if (ink === '') {
      emit(canonicalWinding(PathKit, region, touchTolerance));
      return;
    }
    const inside = pathOpData(PathKit, region, ink, 'intersect');
    const outside = pathOpData(PathKit, region, ink, 'difference');
    if (inside === null || outside === null) {
      onKnockoutLayer?.(i);
      emit(reversedWinding(PathKit, region, touchTolerance));
      return;
    }
    if (inside !== '') onKnockoutLayer?.(i);
    emit(
      joined(
        reversedWinding(PathKit, inside, touchTolerance),
        canonicalWinding(PathKit, outside, touchTolerance)
      )
    );
  });

  return { layers: emitted, monochrome: joined(...emitted.map((l) => l.d)) };
}

// Contours of a path: outlines positive area, holes negative.
function contoursOf(PathKit: PathKitModule, d: string): Contour[] {
  const path = PathKit.FromSVGString(d);
  if (!path) return [];
  const contours = orientedContours(path.toCmds(), verbMap(PathKit));
  path.delete?.();
  return contours;
}

// Length of a contour.
function perimeter(cmds: readonly Cmd[], V: VerbMap): number {
  const points = contourToPolyline(cmds, V);
  return points.reduce((sum, [x, y], i) => {
    const [nextX, nextY] = points[(i + 1) % points.length]!;
    return sum + Math.hypot(nextX - x, nextY - y);
  }, 0);
}

// Extends the back layer over misalignment gaps between layers.
function backLayerFillingGaps(
  PathKit: PathKitModule,
  layers: SymbolLayer[],
  touchTolerance: number | undefined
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
  const pathData = ({ cmds }: Contour) => cmdsToPathData(cmds, V);
  const reversed = ({ cmds }: Contour) =>
    cmdsToPathData(reversedContour(cmds, V), V);
  const ops = pathOps(PathKit);
  const ink = canonicalWinding(
    PathKit,
    layers.map((layer) => layer.d).join(' '),
    touchTolerance
  );
  const patches: string[] = [];
  for (const layer of layers) {
    for (const hole of contoursOf(PathKit, layer.d)) {
      if (area(hole) >= 0) continue;
      const uncovered = ops.difference(pathData(hole), ink);
      const realHoles: string[] = [];
      let hasGap = false;
      for (const piece of contoursOf(PathKit, uncovered)) {
        const pieceArea = area(piece);
        if (pieceArea <= 0) continue;
        if ((2 * pieceArea) / perimeter(piece.cmds, V) < maxGapWidth) {
          hasGap = true;
        } else {
          realHoles.push(reversed(piece));
        }
      }
      if (hasGap) patches.push(reversed(hole), ...realHoles);
    }
  }
  return patches.length === 0
    ? layers
    : [{ ...back, d: [back.d, ...patches].join(' ') }, ...front];
}

// Resolves icons without knockouts.
function resolveStacked(
  PathKit: PathKitModule,
  layers: SymbolLayerInput[],
  touchTolerance: number | undefined
): ResolvedSymbolLayers {
  const emitted: SymbolLayer[] = [];
  for (const { d, fill } of layers) {
    const oriented = canonicalWinding(PathKit, d, touchTolerance);
    if (oriented.trim() !== '') emitted.push({ d: oriented, fill });
  }
  const closed = backLayerFillingGaps(PathKit, emitted, touchTolerance);
  return {
    layers: closed,
    monochrome: closed.map((layer) => layer.d).join(' '),
  };
}

export function resolveSymbolLayers(
  PathKit: PathKitModule,
  layers: SymbolLayerInput[],
  options?: {
    onKnockoutLayer?: (index: number) => void;
    touchTolerance?: number;
  }
): ResolvedSymbolLayers {
  const flags = knockoutFlags(layers);
  if (flags.some(Boolean)) {
    return resolveWithKnockouts(
      PathKit,
      layers,
      flags,
      options?.touchTolerance,
      options?.onKnockoutLayer
    );
  }
  if (layers.length <= 1) {
    return {
      layers: layers.map((l) => ({ d: l.d, fill: l.fill })),
      monochrome: layers[0]?.d ?? '',
    };
  }
  return resolveStacked(PathKit, layers, options?.touchTolerance);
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
