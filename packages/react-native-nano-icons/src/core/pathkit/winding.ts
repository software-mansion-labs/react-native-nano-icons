import type { Cmd, PathKitModule, PathKitPath, Point, VerbMap } from './types';
import {
  cmdsToPathData,
  contourToPolyline,
  ensureClosed,
  fillTypes,
  orientedContours,
  pointInPolygon,
  reverseClosedContourKeepStart,
  splitContours,
  verbMap,
  type Contour,
} from './contours';

function conicsToCubics(cmds: readonly Cmd[], V: VerbMap): Cmd[] {
  let x = 0;
  let y = 0;
  return cmds.map((cmd) => {
    const verb = cmd[0]!;
    if (verb === V.CONIC) {
      const [, cx, cy, ex, ey, w] = cmd as number[];
      const k = (4 * w!) / (3 * (1 + w!));
      const out: Cmd = [
        V.CUBIC,
        x + k * (cx! - x),
        y + k * (cy! - y),
        ex! + k * (cx! - ex!),
        ey! + k * (cy! - ey!),
        ex!,
        ey!,
      ];
      x = ex!;
      y = ey!;
      return out;
    }
    if (verb !== V.CLOSE) {
      x = cmd[cmd.length - 2]!;
      y = cmd[cmd.length - 1]!;
    }
    return cmd;
  });
}

function orientedContoursOf(
  PathKit: PathKitModule,
  path: PathKitPath
): Contour[] {
  path.simplify();
  const V = verbMap(PathKit);
  return orientedContours(conicsToCubics(path.toCmds(), V), V);
}

export function orientedPathData(
  PathKit: PathKitModule,
  path: PathKitPath
): string {
  return cmdsToPathData(
    orientedContoursOf(PathKit, path).flatMap((c) => c.cmds),
    verbMap(PathKit)
  );
}

// Touch tolerance is the viewBox size divided by this.
const VIEWBOX_SIZES_PER_TOUCH_TOLERANCE = 12000;
const TOUCH_TOLERANCE_ON_24_UNIT_VIEWBOX =
  24 / VIEWBOX_SIZES_PER_TOUCH_TOLERANCE;

// Distance below which two contours count as touching.
export function touchTolerance(
  viewBox: readonly [number, number, number, number]
): number {
  return Math.max(viewBox[2], viewBox[3]) / VIEWBOX_SIZES_PER_TOUCH_TOLERANCE;
}

type Box = [minX: number, minY: number, maxX: number, maxY: number];

function boxOf(points: readonly Point[]): Box {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

// Signed area of a polygon; the sign follows its direction.
function polygonArea(polygon: readonly Point[]): number {
  let doubled = 0;
  for (const [i, [x, y]] of polygon.entries()) {
    const [nextX, nextY] = polygon[(i + 1) % polygon.length]!;
    doubled += x * nextY - nextX * y;
  }
  return doubled / 2;
}

function boxesOverlap(a: Box, b: Box, margin = 0): boolean {
  return (
    a[0] <= b[2] + margin &&
    b[0] <= a[2] + margin &&
    a[1] <= b[3] + margin &&
    b[1] <= a[3] + margin
  );
}

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSq = dx * dx + dy * dy;
  const t =
    lengthSq === 0
      ? 0
      : Math.max(
          0,
          Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lengthSq)
        );
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function cross(o: Point, a: Point, b: Point): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function segmentsTouch(
  a: Point,
  b: Point,
  c: Point,
  d: Point,
  tolerance: number
): boolean {
  if (
    Math.sign(cross(a, b, c)) * Math.sign(cross(a, b, d)) < 0 &&
    Math.sign(cross(c, d, a)) * Math.sign(cross(c, d, b)) < 0
  ) {
    return true;
  }
  return (
    distanceToSegment(a, c, d) <= tolerance ||
    distanceToSegment(b, c, d) <= tolerance ||
    distanceToSegment(c, a, b) <= tolerance ||
    distanceToSegment(d, a, b) <= tolerance
  );
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function ringOf(polyline: readonly Point[], tolerance: number): Point[] {
  const ring: Point[] = [];
  for (const p of polyline) {
    const last = ring[ring.length - 1];
    if (!last || distance(p, last) > tolerance) ring.push(p);
  }
  if (
    ring.length > 1 &&
    distance(ring[0]!, ring[ring.length - 1]!) <= tolerance
  ) {
    ring.pop();
  }
  return ring;
}

type Edge = { ring: number; index: number; a: Point; b: Point; box: Box };

function contoursTouch(rings: readonly Point[][], tolerance: number): boolean {
  const edges: Edge[] = [];
  for (const [ring, points] of rings.entries()) {
    if (points.length < 3) continue;
    for (const [index, a] of points.entries()) {
      const b = points[(index + 1) % points.length]!;
      edges.push({
        ring,
        index,
        a,
        b,
        box: [
          Math.min(a[0], b[0]),
          Math.min(a[1], b[1]),
          Math.max(a[0], b[0]),
          Math.max(a[1], b[1]),
        ],
      });
    }
  }
  edges.sort((e, f) => e.box[0] - f.box[0]);

  const adjacent = (e: Edge, f: Edge) => {
    if (e.ring !== f.ring) return false;
    const gap = Math.abs(e.index - f.index);
    return gap === 1 || gap === rings[e.ring]!.length - 1;
  };
  for (const [i, edge] of edges.entries()) {
    for (let j = i + 1; j < edges.length; j++) {
      const other = edges[j]!;
      if (other.box[0] > edge.box[2] + tolerance) break;
      if (
        boxesOverlap(edge.box, other.box, tolerance) &&
        !adjacent(edge, other) &&
        segmentsTouch(edge.a, edge.b, other.a, other.b, tolerance)
      ) {
        return true;
      }
    }
  }
  return false;
}

type Outline = { area: number; polygon: Point[]; box: Box };

function isInside(inner: Outline, outer: Outline): boolean {
  if (!boxesOverlap(inner.box, outer.box)) return false;
  const [x, y] = inner.polygon[0]!;
  return pointInPolygon(x, y, outer.polygon);
}

export type WindingAnalysis = {
  contours: Cmd[][];
  outerSigns: (-1 | 0 | 1)[];
};

export function analyzeWinding(
  PathKit: PathKitModule,
  d: string,
  tolerance = TOUCH_TOLERANCE_ON_24_UNIT_VIEWBOX
): WindingAnalysis | null {
  const path = PathKit.FromSVGString(d);
  if (!path) return null;
  const V = verbMap(PathKit);
  const contours = splitContours(conicsToCubics(path.toCmds(), V), V);
  path.delete?.();
  return windingOfContours(contours, V, tolerance);
}

// Direction of each contour, or null when contours touch or cross.
function windingOfContours(
  contours: Cmd[][],
  V: VerbMap,
  tolerance: number
): WindingAnalysis | null {
  const closed = contours.map((contour) => ensureClosed(contour, V));
  const rings = closed.map((contour) =>
    ringOf(contourToPolyline(contour, V), tolerance)
  );
  if (contoursTouch(rings, tolerance)) return null;

  const outlines = rings.map((polygon): Outline | null => {
    const area = polygonArea(polygon);
    if (area === 0) return null;
    return { area, polygon, box: boxOf(polygon) };
  });

  const outerSigns: (-1 | 0 | 1)[] = [];
  const parents: (number | null)[] = [];
  for (const [i, outline] of outlines.entries()) {
    if (!outline) {
      outerSigns.push(0);
      parents.push(null);
      continue;
    }
    let depth = 0;
    let parent: number | null = null;
    for (const [j, other] of outlines.entries()) {
      if (!other || j === i) continue;
      if (isInside(outline, other)) {
        depth++;
        if (
          parent === null ||
          Math.abs(other.area) < Math.abs(outlines[parent]!.area)
        ) {
          parent = j;
        }
      }
    }
    outerSigns.push(
      (Math.sign(outline.area) * (depth % 2 === 0 ? 1 : -1)) as -1 | 1
    );
    parents.push(parent);
  }

  for (const [i, parent] of parents.entries()) {
    if (parent !== null && outerSigns[i] !== outerSigns[parent]) return null;
  }
  if (outerSigns.every((sign) => sign === 0)) return null;
  return { contours, outerSigns };
}

export function reversedContour(contour: readonly Cmd[], V: VerbMap): Cmd[] {
  const drawn = contour.filter((cmd) => cmd[0] !== V.CLOSE);
  const ends = drawn.map((cmd) => cmd.slice(-2));
  const out: Cmd[] = [[V.MOVE, ...ends[ends.length - 1]!]];
  for (let i = drawn.length - 1; i >= 1; i--) {
    const cmd = drawn[i]!;
    const start = ends[i - 1]!;
    if (cmd[0] === V.LINE) out.push([V.LINE, ...start]);
    else if (cmd[0] === V.QUAD) out.push([V.QUAD, cmd[1]!, cmd[2]!, ...start]);
    else if (cmd[0] === V.CUBIC) {
      out.push([V.CUBIC, cmd[3]!, cmd[4]!, cmd[1]!, cmd[2]!, ...start]);
    }
  }
  if (drawn.length < contour.length) out.push([V.CLOSE]);
  return out;
}

export function pathDataWithWinding(
  PathKit: PathKitModule,
  d: string,
  analysis: WindingAnalysis,
  sign: -1 | 1
): string {
  if (analysis.outerSigns.every((s) => s === 0 || s === sign)) return d;
  return rewoundPathData(PathKit, analysis, sign);
}

// Path data with the contours drawn against `sign` reversed.
function rewoundPathData(
  PathKit: PathKitModule,
  { contours, outerSigns }: WindingAnalysis,
  sign: -1 | 1
): string {
  const V = verbMap(PathKit);
  return cmdsToPathData(
    contours.flatMap((contour, i) =>
      outerSigns[i] === -sign ? reversedContour(contour, V) : contour
    ),
    V
  );
}

// Resolution and tolerance of the fill check.
const FILL_CHECK_ROWS = 64;
const FILL_CHECK_CURVE_STEPS = 32;
const MAX_FILL_MISMATCH = 0.005;
// Sizes paths are scaled to before a PathKit op.
const RELIABLE_PATH_OPS_SIZE = 1024;
const PATH_OP_ATTEMPT_SIZES = [RELIABLE_PATH_OPS_SIZE, 4096, 256];

type Polygons = readonly Point[][];
type Windings = readonly number[];
type Crossing = [x: number, shape: number, direction: -1 | 1];

// Share of the `reference` fill where `wanted` and `got` differ.
function fillDisagreement(
  shapes: readonly Polygons[],
  rowsSpan: readonly Polygons[],
  wanted: (windings: Windings) => boolean,
  got: (windings: Windings) => boolean,
  reference: (windings: Windings) => boolean
): number {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const polygons of rowsSpan) {
    for (const polygon of polygons) {
      for (const [, y] of polygon) {
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    }
  }
  const rowHeight = (maxY - minY) / FILL_CHECK_ROWS;
  if (!(rowHeight > 0)) return 0;

  const rows: Crossing[][] = Array.from({ length: FILL_CHECK_ROWS }, () => []);
  shapes.forEach((polygons, shape) => {
    for (const polygon of polygons) {
      for (const [i, [x1, y1]] of polygon.entries()) {
        const [x2, y2] = polygon[(i + 1) % polygon.length]!;
        if (y1 === y2) continue;
        const first = Math.ceil((Math.min(y1, y2) - minY) / rowHeight - 0.5);
        const last = Math.ceil((Math.max(y1, y2) - minY) / rowHeight - 0.5) - 1;
        for (
          let row = Math.max(first, 0);
          row <= last && row < FILL_CHECK_ROWS;
          row++
        ) {
          const y = minY + (row + 0.5) * rowHeight;
          rows[row]!.push([
            x1 + ((y - y1) * (x2 - x1)) / (y2 - y1),
            shape,
            y2 > y1 ? 1 : -1,
          ]);
        }
      }
    }
  });

  let referenceLength = 0;
  let differing = 0;
  for (const crossings of rows) {
    crossings.sort((a, b) => a[0] - b[0]);
    const windings = shapes.map(() => 0);
    for (const [i, [x, shape, direction]] of crossings.entries()) {
      if (i > 0) {
        const length = x - crossings[i - 1]![0];
        if (reference(windings)) referenceLength += length;
        if (wanted(windings) !== got(windings)) differing += length;
      }
      windings[shape]! += direction;
    }
  }
  return differing === 0 ? 0 : differing / referenceLength;
}

// Share of the fill of `before` that differs in `after`.
function fillMismatch(before: Polygons, after: Polygons): number {
  const drawn = (windings: Windings) => windings[0] !== 0;
  return fillDisagreement(
    [before, after],
    [before, after],
    drawn,
    (windings) => windings[1] !== 0,
    drawn
  );
}

// Whether `after`, filled nonzero, matches the fill of `before`.
export function fillKept(
  PathKit: PathKitModule,
  before: PathKitPath,
  after: PathKitPath
): boolean {
  const V = verbMap(PathKit);
  const polygonsOf = (path: PathKitPath) =>
    splitContours(conicsToCubics(path.toCmds(), V), V).map((contour) =>
      contourToPolyline(ensureClosed(contour, V), V, FILL_CHECK_CURVE_STEPS)
    );
  const evenOdd = before.getFillType?.() === fillTypes(PathKit).EVENODD;
  const drawn = (windings: Windings) =>
    evenOdd ? windings[0]! % 2 !== 0 : windings[0] !== 0;
  const shapes = [polygonsOf(before), polygonsOf(after)];
  return (
    fillDisagreement(
      shapes,
      shapes,
      drawn,
      (windings) => windings[1] !== 0,
      drawn
    ) <= MAX_FILL_MISMATCH
  );
}

// Contours drawn one way and free of overlaps, with the fill kept.
function repairedContours(
  PathKit: PathKitModule,
  path: PathKitPath,
  tolerance: number,
  sign?: -1 | 1
): { contours: Cmd[][]; changed: boolean } {
  const V = verbMap(PathKit);
  const contours = splitContours(conicsToCubics(path.toCmds(), V), V);
  const analysis = windingOfContours(contours, V, tolerance);
  if (analysis !== null) {
    const wanted = sign ?? analysis.outerSigns.find((s) => s !== 0)!;
    const stray = analysis.outerSigns.map((s) => s === -wanted);
    return {
      contours: contours.map((contour, i) =>
        stray[i] ? reversedContour(contour, V) : contour
      ),
      changed: stray.some(Boolean),
    };
  }

  const polygonsOf = (shape: readonly Cmd[][]) =>
    shape.map((contour) =>
      contourToPolyline(ensureClosed(contour, V), V, FILL_CHECK_CURVE_STEPS)
    );
  const drawn = polygonsOf(contours);
  const enlargement = enlargementForPathOps([path]);
  const enlarged = (contour: readonly Cmd[]) =>
    scaledCmds(contour, enlargement);
  const attempts = [
    () => {
      const copy = path.copy();
      copy.transform(enlargement, 0, 0, 0, enlargement, 0, 0, 0, 1);
      return copy;
    },
    () => contourUnion(PathKit, contours.map(enlarged), V),
  ];
  for (const attempt of attempts) {
    const overlapFree = attempt();
    if (!overlapFree) continue;
    const merged = orientedContoursOf(PathKit, overlapFree).map((c) => ({
      ...c,
      cmds: scaledCmds(c.cmds, 1 / enlargement),
    }));
    overlapFree.delete?.();
    if (
      fillMismatch(drawn, polygonsOf(merged.map((c) => c.cmds))) <=
      MAX_FILL_MISMATCH
    ) {
      return {
        contours: merged.map((c) =>
          sign === -1
            ? reverseClosedContourKeepStart(c.cmds, c.explicitCloseWanted, V)
            : c.cmds
        ),
        changed: true,
      };
    }
  }
  return { contours, changed: false };
}

// Path data safe for glyph rasterizers, or null when unchanged.
export function rasterSafePathData(
  PathKit: PathKitModule,
  path: PathKitPath,
  tolerance: number
): string | null {
  const { contours, changed } = repairedContours(PathKit, path, tolerance);
  return changed && contours.length > 0
    ? cmdsToPathData(contours.flat(), verbMap(PathKit))
    : null;
}

// Path data of the repaired contours of `d`.
function repairedPathData(
  PathKit: PathKitModule,
  d: string,
  tolerance: number,
  sign: -1 | 1
): string {
  const path = PathKit.FromSVGString(d);
  if (!path) return d;
  const { contours } = repairedContours(PathKit, path, tolerance, sign);
  path.delete?.();
  return cmdsToPathData(contours.flat(), verbMap(PathKit));
}

// Outlines drawn one way, holes the other, no overlaps.
export function canonicalWinding(
  PathKit: PathKitModule,
  d: string,
  tolerance = TOUCH_TOLERANCE_ON_24_UNIT_VIEWBOX
): string {
  return repairedPathData(PathKit, d, tolerance, 1);
}

// canonicalWinding with every contour reversed.
export function reversedWinding(
  PathKit: PathKitModule,
  d: string,
  tolerance = TOUCH_TOLERANCE_ON_24_UNIT_VIEWBOX
): string {
  return repairedPathData(PathKit, d, tolerance, -1);
}

// Larger side of the bounding box around `paths`.
function extent(paths: readonly PathKitPath[]): number {
  const boxes = paths.map((path) => path.getBounds());
  return Math.max(
    Math.max(...boxes.map((box) => box.fRight)) -
      Math.min(...boxes.map((box) => box.fLeft)),
    Math.max(...boxes.map((box) => box.fBottom)) -
      Math.min(...boxes.map((box) => box.fTop))
  );
}

// Scale factor that brings `paths`, grown by `margin`, to RELIABLE_PATH_OPS_SIZE.
export function enlargementForPathOps(
  paths: readonly PathKitPath[],
  margin = 0
): number {
  const size = extent(paths) + margin;
  return size > 0 ? RELIABLE_PATH_OPS_SIZE / size : 1;
}

// Scale factors to try in turn, starting from `enlargement`.
export function pathOpAttemptScales(enlargement: number): number[] {
  return PATH_OP_ATTEMPT_SIZES.map(
    (size) => (enlargement * size) / RELIABLE_PATH_OPS_SIZE
  );
}

export type PathOpKind = 'union' | 'intersect' | 'difference';

// PathKit constant and expected fill of each boolean op.
const PATH_OPS: Record<
  PathOpKind,
  {
    constant: 'UNION' | 'INTERSECT' | 'DIFFERENCE';
    fills: (a: boolean, b: boolean) => boolean;
    within: (a: boolean, b: boolean) => boolean;
  }
> = {
  union: {
    constant: 'UNION',
    fills: (a, b) => a || b,
    within: (a, b) => a || b,
  },
  intersect: {
    constant: 'INTERSECT',
    fills: (a, b) => a && b,
    within: (a) => a,
  },
  difference: {
    constant: 'DIFFERENCE',
    fills: (a, b) => a && !b,
    within: (a) => a,
  },
};

// Verified boolean op as canonical path data, or null on failure.
export function pathOpData(
  PathKit: PathKitModule,
  a: string,
  b: string,
  kind: PathOpKind
): string | null {
  const { constant, fills, within } = PATH_OPS[kind];
  const op = PathKit.PathOp?.[constant];
  const pathA = PathKit.FromSVGString(a);
  const pathB = PathKit.FromSVGString(b);
  let data: string | null = null;
  if (pathA && pathB && op !== undefined) {
    const V = verbMap(PathKit);
    const polygonsOf = (contours: readonly Cmd[][]) =>
      contours.map((contour) =>
        contourToPolyline(ensureClosed(contour, V), V, FILL_CHECK_CURVE_STEPS)
      );
    const operands = [pathA, pathB].map((path) =>
      polygonsOf(splitContours(conicsToCubics(path.toCmds(), V), V))
    );
    const rowsSpan = kind === 'union' ? operands : [operands[0]!];
    const size = extent([pathA, pathB]);
    for (const opsSize of PATH_OP_ATTEMPT_SIZES) {
      const enlargement = size > 0 ? opsSize / size : 1;
      const [enlargedA, enlargedB] = [pathA, pathB].map((path) => {
        const copy = path.copy();
        copy.transform(enlargement, 0, 0, 0, enlargement, 0, 0, 0, 1);
        return copy;
      });
      const result = PathKit.MakeFromOp(enlargedA!, enlargedB!, op);
      enlargedA!.delete?.();
      enlargedB!.delete?.();
      if (!result) continue;
      const contours = orientedContoursOf(PathKit, result).map((c) =>
        scaledCmds(c.cmds, 1 / enlargement)
      );
      result.delete?.();
      const disagreement = fillDisagreement(
        [...operands, polygonsOf(contours)],
        rowsSpan,
        (windings) => fills(windings[0] !== 0, windings[1] !== 0),
        (windings) => windings[2] !== 0,
        (windings) => within(windings[0] !== 0, windings[1] !== 0)
      );
      if (disagreement <= MAX_FILL_MISMATCH) {
        data = cmdsToPathData(contours.flat(), V);
        break;
      }
    }
  }
  pathA?.delete?.();
  pathB?.delete?.();
  return data;
}

// Path commands with every coordinate multiplied by `factor`.
function scaledCmds(cmds: readonly Cmd[], factor: number): Cmd[] {
  return cmds.map((cmd) => [cmd[0]!, ...cmd.slice(1).map((n) => n * factor)]);
}

// PathKit path built from path commands.
function pathOf(
  PathKit: PathKitModule,
  cmds: readonly Cmd[],
  V: VerbMap
): PathKitPath | null {
  return PathKit.FromSVGString(cmdsToPathData(cmds, V));
}

// Union of the contours, each treated as filled.
function contourUnion(
  PathKit: PathKitModule,
  contours: readonly Cmd[][],
  V: VerbMap
): PathKitPath | null {
  let union: PathKitPath | null = null;
  for (const contour of contours) {
    const next = pathOf(PathKit, contour, V);
    if (!next) continue;
    if (union === null) {
      union = next;
      continue;
    }
    const joined = PathKit.MakeFromOp(union, next, PathKit.PathOp?.UNION ?? 1);
    union.delete?.();
    next.delete?.();
    if (!joined) return null;
    union = joined;
  }
  return union;
}
