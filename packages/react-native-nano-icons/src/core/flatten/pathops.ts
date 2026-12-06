import type { Cmd, PathKitModule, PathKitPath, Point } from '../pathkit/types';
import {
  canonicalContourCmds,
  contoursArea,
  fillTypes,
  mergeMoves,
  normPt,
  verbMap,
} from '../pathkit/contours';
import {
  enlargementForPathOps,
  fillKept,
  pathOpAttemptScales,
} from '../pathkit/winding';
import type { SvgCommand } from './path';
import type { Affine2D } from './transform';

export class PathOpsError extends Error {}

const STROKE_WORKING_SIZE = 96;

type TrackedPath = { p: PathKitPath; moves: Point[] };

export function createPathOps(PathKit: PathKitModule) {
  const V = verbMap(PathKit);
  const FILL = fillTypes(PathKit);
  const Caps = PathKit.StrokeCap ?? {};
  const Joins = PathKit.StrokeJoin ?? {};
  const Ops = PathKit.PathOp ?? {};

  const LINE_CAP: Record<string, number> = {
    butt: Caps.BUTT ?? 0,
    round: Caps.ROUND ?? 1,
    square: Caps.SQUARE ?? 2,
  };
  const LINE_JOIN: Record<string, number> = {
    miter: Joins.MITER ?? 0,
    round: Joins.ROUND ?? 1,
    bevel: Joins.BEVEL ?? 2,
  };
  const OP_UNION = Ops.UNION ?? 0;
  const OP_INTERSECT = Ops.INTERSECT ?? 1;

  function fillTypeFor(fillRule: string): number {
    if (fillRule === 'nonzero') return FILL.WINDING;
    if (fillRule === 'evenodd') return FILL.EVENODD;
    throw new Error(`Invalid fill rule: ${fillRule}`);
  }

  function dispose(h: TrackedPath): void {
    h.p.delete?.();
  }

  function fromCommands(
    cmds: Iterable<SvgCommand>,
    fillRule: string
  ): TrackedPath {
    const p = PathKit.NewPath();
    p.setFillType(fillTypeFor(fillRule));
    const moves: Point[] = [];
    for (const [cmd, args] of cmds) {
      switch (cmd) {
        case 'M':
          p.moveTo(args[0]!, args[1]!);
          moves.push(normPt([args[0]!, args[1]!]));
          break;
        case 'L':
          p.lineTo(args[0]!, args[1]!);
          break;
        case 'Q':
          p.quadTo(args[0]!, args[1]!, args[2]!, args[3]!);
          break;
        case 'C':
          p.cubicTo(args[0]!, args[1]!, args[2]!, args[3]!, args[4]!, args[5]!);
          break;
        case 'Z':
          p.close();
          break;
        default:
          p.delete?.();
          throw new Error(`No mapping to Skia for "${cmd} ${args}"`);
      }
    }
    return { p, moves };
  }

  // Skia's stroker and path ops are accurate to about one unit, so they run
  // on copies scaled up to a working size and the result is scaled back.
  // A power of two keeps the round trip exact in Skia's float32 coordinates.
  function workingScale(cmdSeqs: readonly (readonly SvgCommand[])[]): number {
    const paths = cmdSeqs.map((cmds) => fromCommands(cmds, 'nonzero'));
    const enlargement = enlargementForPathOps(paths.map((h) => h.p));
    paths.forEach(dispose);
    return 2 ** Math.round(Math.log2(enlargement));
  }

  // The stroker gains little past this size and emits far more segments,
  // which grows the font. `tolerance` is 0.1% of the viewBox.
  function strokeScale(tolerance: number): number {
    const viewBoxSize = tolerance * 1000;
    const enlargement = STROKE_WORKING_SIZE / viewBoxSize;
    return Math.max(1, 2 ** Math.round(Math.log2(enlargement)));
  }

  // simplify can fill a region at one scale and not at another, so the op
  // runs again at the other sizes until simplify keeps the fill.
  function atWorkingScale<T>(
    enlargement: number,
    run: (factor: number) => { result: T; kept: boolean }
  ): T {
    let first: { result: T } | null = null;
    for (const factor of pathOpAttemptScales(enlargement)) {
      const attempt = run(factor);
      if (attempt.kept) return attempt.result;
      first ??= attempt;
    }
    return first!.result;
  }

  function enlarge(h: TrackedPath, factor: number): void {
    if (factor === 1) return;
    h.p.transform(factor, 0, 0, 0, factor, 0, 0, 0, 1);
    h.moves = h.moves.map(([x, y]) => normPt([x * factor, y * factor]));
  }

  function normalizedCmds(h: TrackedPath): Cmd[] {
    const p2 = PathKit.FromSVGString(h.p.toSVGString());
    const cmds = p2 ? p2.toCmds() : [];
    p2?.delete?.();
    return cmds;
  }

  // whether the simplified path keeps the fill
  function simplifyToWinding(h: TrackedPath): boolean {
    const before = h.p.copy();
    let kept = true;
    try {
      h.p.simplify();
      const p2 = PathKit.FromSVGString(h.p.toSVGString());
      if (p2) {
        h.p.delete?.();
        h.p = p2;
      }
      kept = fillKept(PathKit, before, h.p);
    } catch {
    } finally {
      before.delete?.();
    }
    h.p.setFillType(FILL.WINDING);
    return kept;
  }

  function toCommands(h: TrackedPath, enlargement = 1): SvgCommand[] {
    const cmds = canonicalContourCmds(
      normalizedCmds(h),
      h.moves,
      h.moves.length === 0,
      V
    ).map((cmd) =>
      enlargement === 1
        ? cmd
        : [cmd[0]!, ...cmd.slice(1).map((n) => n / enlargement)]
    );
    const out: SvgCommand[] = [];
    for (const cmd of cmds) {
      const v = cmd[0]!;
      if (v === V.MOVE) out.push(['M', [cmd[1]!, cmd[2]!]]);
      else if (v === V.LINE) out.push(['L', [cmd[1]!, cmd[2]!]]);
      else if (v === V.QUAD)
        out.push(['Q', [cmd[1]!, cmd[2]!, cmd[3]!, cmd[4]!]]);
      else if (v === V.CUBIC)
        out.push(['C', [cmd[1]!, cmd[2]!, cmd[3]!, cmd[4]!, cmd[5]!, cmd[6]!]]);
      else if (v === V.CLOSE) out.push(['Z', []]);
      else throw new Error(`Unexpected verb in cmds: ${v}`);
    }
    return out;
  }

  function combine(
    a: TrackedPath,
    b: TrackedPath,
    op: number
  ): TrackedPath | null {
    try {
      const out = PathKit.MakeFromOp(a.p, b.p, op);
      if (!out) return null;
      return { p: out, moves: mergeMoves(a.moves, b.moves) };
    } catch {
      return null;
    }
  }

  function doPathop(
    op: number,
    cmdSeqs: readonly SvgCommand[][],
    fillRules: readonly string[]
  ): SvgCommand[] {
    if (!cmdSeqs.length) {
      return [];
    }
    return atWorkingScale(workingScale(cmdSeqs), (factor) => {
      const operands = cmdSeqs.map((cmds, i) => {
        const h = fromCommands(cmds, fillRules[i]!);
        enlarge(h, factor);
        return h;
      });
      let skPath = operands[0]!;
      try {
        for (let i = 1; i < operands.length; i++) {
          const merged = combine(skPath, operands[i]!, op);
          dispose(operands[i]!);
          if (merged === null) {
            operands.slice(i + 1).forEach(dispose);
            throw new PathOpsError('operation did not succeed');
          }
          // the result keeps its own fill rule until simplify resolves it
          // below: relabelling it nonzero here would leave hole contours
          // wound as if they still subtract, and simplify would discard them
          dispose(skPath);
          skPath = merged;
        }
        const kept = simplifyToWinding(skPath);
        return { result: toCommands(skPath, factor), kept };
      } finally {
        dispose(skPath);
      }
    });
  }

  return {
    union(
      cmdSeqs: readonly SvgCommand[][],
      fillRules: readonly string[]
    ): SvgCommand[] {
      return doPathop(OP_UNION, cmdSeqs, fillRules);
    },

    intersection(
      cmdSeqs: readonly SvgCommand[][],
      fillRules: readonly string[]
    ): SvgCommand[] {
      return doPathop(OP_INTERSECT, cmdSeqs, fillRules);
    },

    // simplified path filled using the "nonzero" winding rule
    removeOverlaps(cmds: Iterable<SvgCommand>, fillRule: string): SvgCommand[] {
      const seq = [...cmds];
      return atWorkingScale(workingScale([seq]), (factor) => {
        const h = fromCommands(seq, fillRule);
        enlarge(h, factor);
        try {
          const kept = simplifyToWinding(h);
          return { result: toCommands(h, factor), kept };
        } finally {
          dispose(h);
        }
      });
    },

    transformCmds(cmds: Iterable<SvgCommand>, affine: Affine2D): SvgCommand[] {
      const h = fromCommands(cmds, 'nonzero');
      const { a, b, c, d, e, f } = affine;
      const p = PathKit.NewPath(h.p);
      p.transform(a, c, e, b, d, f, 0, 0, 1);
      const transformed: TrackedPath = {
        p,
        moves: h.moves.map(([x, y]) =>
          normPt([a * x + c * y + e, b * x + d * y + f])
        ),
      };
      try {
        return toCommands(transformed);
      } finally {
        dispose(h);
        dispose(transformed);
      }
    },

    // a path that is a shape with its stroke applied; fill with nonzero
    strokeCmds(
      cmds: Iterable<SvgCommand>,
      svgLinecap: string,
      svgLinejoin: string,
      strokeWidth: number,
      strokeMiterlimit: number,
      tolerance: number,
      dashArray: readonly number[] = [],
      dashOffset = 0.0
    ): SvgCommand[] {
      const cap = LINE_CAP[svgLinecap];
      if (cap === undefined) {
        throw new Error(`Unsupported cap ${svgLinecap}`);
      }
      const join = LINE_JOIN[svgLinejoin];
      if (join === undefined) {
        throw new Error(`Unsupported join ${svgLinejoin}`);
      }
      // the input path's fill_rule doesn't affect the stroked result
      const seq = [...cmds];
      return atWorkingScale(strokeScale(tolerance), (factor) => {
        const h = fromCommands(seq, 'nonzero');
        enlarge(h, factor);
        const work = PathKit.NewPath(h.p);
        let strokedPath: PathKitPath;
        try {
          if (dashArray.length === 2 && typeof work.dash === 'function') {
            work.dash(
              Number(dashArray[0]) * factor,
              Number(dashArray[1]) * factor,
              (dashOffset || 0) * factor
            );
          }
          let stroked = work.stroke({
            width: strokeWidth * factor,
            cap,
            join,
            miter_limit: strokeMiterlimit,
          });
          if (!stroked || typeof stroked.toCmds !== 'function') stroked = work;
          if (stroked !== work) work.delete?.();
          strokedPath = stroked;
        } catch {
          strokedPath = work;
        }
        const result: TrackedPath = { p: strokedPath, moves: [] };
        try {
          const kept = simplifyToWinding(result);
          return { result: toCommands(result, factor), kept };
        } finally {
          dispose(h);
          dispose(result);
        }
      });
    },

    // the path's absolute area
    pathArea(cmds: Iterable<SvgCommand>, fillRule: string): number {
      const seq = [...cmds];
      return atWorkingScale(workingScale([seq]), (factor) => {
        const h = fromCommands(seq, fillRule);
        enlarge(h, factor);
        try {
          const kept = simplifyToWinding(h);
          let area = 0.0;
          try {
            area = contoursArea(normalizedCmds(h), V) / factor ** 2;
          } catch {}
          return { result: area, kept };
        } finally {
          dispose(h);
        }
      });
    },
  };
}

export type PathOps = ReturnType<typeof createPathOps>;
