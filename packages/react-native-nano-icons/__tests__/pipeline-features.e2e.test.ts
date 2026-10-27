/** @jest-environment node */

import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { runFontPipeline } from '../src/core/pipeline/index';
import type { NanoGlyphMap, NanoLogger } from '../src/core/types';

// ---------------------------------------------------------------------------
// Shared harness
// ---------------------------------------------------------------------------

const ROOT = path.resolve(__dirname, '..');
const TEST_ICONS = path.join(ROOT, 'test_icons');
const PIPELINE = {
  upm: 1000,
  safeZone: 800,
  startUnicode: 0xe000,
  linking: 'static',
} as const;

type Icon = { srcDir: string; name: string };

type RunResult = {
  glyphmap: NanoGlyphMap;
  ttfPath: string;
  outputDir: string;
  tempDir: string;
};

function quietLogger(onWarn: (msg: string) => void): NanoLogger {
  return {
    start: () => {},
    update: () => {},
    succeed: () => {},
    fail: () => {},
    info: () => {},
    warn: onWarn,
  };
}

/**
 * Copy a specific subset of fixture SVGs into a fresh temp dir, run the real
 * pipeline, and return the parsed glyphmap + artifact paths. The input dir is
 * removed immediately; callers clean output/temp via cleanup() in afterAll.
 */
async function runOnSubset(opts: {
  fontFamily: string;
  icons: Icon[];
  onWarn?: (msg: string) => void;
}): Promise<RunResult> {
  const inputDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'nano-feat-in-'));
  const outputDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'nano-feat-out-'));
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'nano-feat-tmp-'));

  try {
    for (const { srcDir, name } of opts.icons) {
      await fsp.copyFile(path.join(srcDir, name), path.join(inputDir, name));
    }

    await runFontPipeline(
      { ...PIPELINE, fontFamily: opts.fontFamily },
      { inputDir, outputDir, tempDir },
      opts.onWarn ? { logger: quietLogger(opts.onWarn) } : undefined
    );

    const glyphmap = JSON.parse(
      await fsp.readFile(
        path.join(outputDir, `${opts.fontFamily}.glyphmap.json`),
        'utf8'
      )
    ) as NanoGlyphMap;

    return {
      glyphmap,
      ttfPath: path.join(outputDir, `${opts.fontFamily}.ttf`),
      outputDir,
      tempDir,
    };
  } finally {
    await fsp.rm(inputDir, { recursive: true, force: true });
  }
}

function cleanup(...dirs: string[]): void {
  for (const dir of dirs) {
    if (dir && fs.existsSync(dir))
      fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// Duotone — multiple colour layers per icon
// ---------------------------------------------------------------------------

describe('Pipeline E2E — duotone (multi-layer)', () => {
  const srcDir = path.join(TEST_ICONS, 'swm_icons', 'duotone');
  const names = ['Alarm.svg', 'Dislike.svg', 'EyeOpen.svg'];
  let res: RunResult;

  beforeAll(async () => {
    res = await runOnSubset({
      fontFamily: 'FeatDuotone',
      icons: names.map((name) => ({ srcDir, name })),
    });
  }, 180_000);

  afterAll(() => cleanup(res?.outputDir, res?.tempDir));

  test('every duotone icon compiles to an entry with a positive advance', () => {
    for (const name of names) {
      const entry = res.glyphmap.i[path.parse(name).name];
      expect(entry).toBeDefined();
      expect(entry![0]).toBeGreaterThan(0);
    }
  });

  test('at least one icon keeps multiple layers with distinct colours', () => {
    const multi = Object.values(res.glyphmap.i).filter(
      ([, layers]) => layers.length >= 2
    );
    expect(multi.length).toBeGreaterThan(0);

    const [, layers] = multi[0]!;
    const distinctColors = new Set(layers.map(([, color]) => color));
    expect(distinctColors.size).toBeGreaterThanOrEqual(2);
  });
});

// ---------------------------------------------------------------------------
// Even-odd — holes survive winding conversion (multi-contour geometry)
// ---------------------------------------------------------------------------

describe('Pipeline E2E — evenodd holes', () => {
  const srcDir = path.join(TEST_ICONS, 'material_icons', 'baseline');
  const names = ['barcode.svg', 'qrcode.svg'];
  let res: RunResult;

  beforeAll(async () => {
    res = await runOnSubset({
      fontFamily: 'FeatEvenodd',
      icons: names.map((name) => ({ srcDir, name })),
    });
  }, 180_000);

  afterAll(() => cleanup(res?.outputDir, res?.tempDir));

  test('evenodd icons survive conversion (present with ≥1 layer)', () => {
    for (const name of names) {
      const entry = res.glyphmap.i[path.parse(name).name];
      expect(entry).toBeDefined();
      expect(entry![0]).toBeGreaterThan(0);
      expect(entry![1].length).toBeGreaterThanOrEqual(1);
    }
  });

  test('compiled font contains a multi-contour glyph (holes/bars preserved)', () => {
    const { Font } =
      require('fonteditor-core') as typeof import('fonteditor-core');
    const font = Font.create(fs.readFileSync(res.ttfPath), { type: 'ttf' });
    const glyf = font.get().glyf ?? [];

    const maxContours = Math.max(
      0,
      ...glyf.map((g) => (g.contours ? g.contours.length : 0))
    );
    expect(maxContours).toBeGreaterThanOrEqual(2);
  });
});

// ---------------------------------------------------------------------------
// Nonzero winding — contours oriented regardless of how the SVG drew them
// ---------------------------------------------------------------------------

describe('Pipeline E2E — nonzero contour orientation', () => {
  const srcDir = path.join(TEST_ICONS, 'winding');
  const names = ['mixed_direction.svg', 'opposite_overlap.svg'];
  let res: RunResult;

  type Point = [number, number];

  beforeAll(async () => {
    res = await runOnSubset({
      fontFamily: 'FeatWinding',
      icons: names.map((name) => ({ srcDir, name })),
    });
  }, 180_000);

  afterAll(() => cleanup(res?.outputDir, res?.tempDir));

  // the fixtures are all straight lines, so the points are the outline
  function contoursOf(iconName: string): Point[][] {
    const { Font } =
      require('fonteditor-core') as typeof import('fonteditor-core');
    const font = Font.create(fs.readFileSync(res.ttfPath), { type: 'ttf' });
    const codepoint = res.glyphmap.i[iconName]![1][0]![0];
    const glyph = (font.get().glyf ?? []).find((g) =>
      g.unicode?.includes(codepoint)
    );
    return (glyph?.contours ?? []).map((c) => c.map((p): Point => [p.x, p.y]));
  }

  function signedArea(poly: Point[]): number {
    let a = 0;
    for (let i = 0; i < poly.length; i++) {
      const [x1, y1] = poly[i]!;
      const [x2, y2] = poly[(i + 1) % poly.length]!;
      a += x1 * y2 - x2 * y1;
    }
    return a / 2;
  }

  function windingAt(contours: Point[][], [px, py]: Point): number {
    let w = 0;
    for (const poly of contours) {
      for (let i = 0; i < poly.length; i++) {
        const [x1, y1] = poly[i]!;
        const [x2, y2] = poly[(i + 1) % poly.length]!;
        if (y1 <= py !== y2 <= py) {
          const x = x1 + ((py - y1) * (x2 - x1)) / (y2 - y1);
          if (x > px) w += y2 > y1 ? 1 : -1;
        }
      }
    }
    return w;
  }

  test('contours drawn in opposite directions come out in one direction', () => {
    const contours = contoursOf('mixed_direction');
    expect(contours).toHaveLength(2);
    const directions = new Set(contours.map((c) => Math.sign(signedArea(c))));
    expect(directions.size).toBe(1);
  });

  test('same-colour paths of opposite winding stay filled where they overlap', () => {
    const contours = contoursOf('opposite_overlap');
    const xs = contours.flat().map(([x]) => x);
    const ys = contours.flat().map(([, y]) => y);
    // the squares span 2..22 and overlap around 12, the middle of the glyph
    const middle: Point = [
      (Math.min(...xs) + Math.max(...xs)) / 2,
      (Math.min(...ys) + Math.max(...ys)) / 2,
    ];
    expect(windingAt(contours, middle)).not.toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Mask rejection — unsupported icon skipped, valid sibling kept
// ---------------------------------------------------------------------------

describe('Pipeline E2E — mask rejection', () => {
  let res: RunResult;
  const warnings: string[] = [];

  beforeAll(async () => {
    res = await runOnSubset({
      fontFamily: 'FeatMask',
      icons: [
        { srcDir: path.join(TEST_ICONS, 'mask'), name: 'Avatar.svg' },
        {
          srcDir: path.join(TEST_ICONS, 'swm_icons', 'outline'),
          name: 'Key.svg',
        },
      ],
      onWarn: (msg) => warnings.push(msg),
    });
  }, 180_000);

  afterAll(() => cleanup(res?.outputDir, res?.tempDir));

  test('masked icon is skipped while the valid icon is kept', () => {
    expect(res.glyphmap.i).not.toHaveProperty('Avatar');
    expect(res.glyphmap.i).toHaveProperty('Key');
  });

  test('a warning explains the mask rejection', () => {
    expect(warnings.some((w) => /mask/i.test(w))).toBe(true);
  });
});

describe('Pipeline E2E — failure reporting', () => {
  const SVG = (body: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${body}</svg>`;

  async function runBroken(files: Record<string, string>) {
    const inputDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'nano-bad-in-'));
    const outputDir = await fsp.mkdtemp(
      path.join(os.tmpdir(), 'nano-bad-out-')
    );
    const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'nano-bad-tmp-'));
    for (const [name, content] of Object.entries(files)) {
      await fsp.writeFile(path.join(inputDir, name), content);
    }
    const failures: string[] = [];
    const warnings: string[] = [];
    const infos: string[] = [];
    const logger: NanoLogger = {
      ...quietLogger((w) => warnings.push(w)),
      fail: (m) => failures.push(m),
      info: (m) => infos.push(m),
    };
    let error: Error | null = null;
    try {
      await runFontPipeline(
        { ...PIPELINE, fontFamily: 'BrokenSet' },
        { inputDir, outputDir, tempDir },
        { logger }
      );
    } catch (err) {
      error = err as Error;
    }
    const ttfWritten = fs.existsSync(path.join(outputDir, 'BrokenSet.ttf'));
    await fsp.rm(inputDir, { recursive: true, force: true });
    await fsp.rm(outputDir, { recursive: true, force: true });
    await fsp.rm(tempDir, { recursive: true, force: true });
    return { error, failures, warnings, infos, ttfWritten };
  }

  test('every per-file message leads with the [Set: file] label', async () => {
    const { failures, warnings } = await runBroken({
      'em.svg': SVG('<rect width="10em" height="10"/>'),
      'textEl.svg': SVG('<text x="1" y="1">hi</text>'),
      'masked.svg': SVG(
        '<mask id="m"><rect width="24" height="12" fill="white"/></mask><rect width="24" height="24" mask="url(#m)"/>'
      ),
      'blank.svg': SVG('<rect width="24" height="24" fill="none"/>'),
    });
    expect(failures).toEqual([
      expect.stringMatching(
        /^\[BrokenSet: em\.svg\] failed to flatten: width="10em" on <rect>/
      ),
    ]);
    expect(warnings).toContain(
      '[BrokenSet: textEl.svg] skipped: <text> is not supported yet'
    );
    expect(warnings).toContain(
      '[BrokenSet: masked.svg] skipped: <mask> is not supported yet'
    );
    expect(warnings).toContain(
      '[BrokenSet: blank.svg] produced no glyphs: nothing in it paints'
    );
  }, 120_000);

  test('every broken icon is reported, then the set fails listing them all', async () => {
    const { error, failures, ttfWritten } = await runBroken({
      'ok.svg': SVG('<rect width="10" height="10"/>'),
      'em.svg': SVG('<rect width="10em" height="4"/>'),
      'badRef.svg': SVG(
        '<rect width="24" height="24" clip-path="url(#nope)"/>'
      ),
    });
    expect(failures).toHaveLength(2);
    expect(failures.find((f) => f.includes('[BrokenSet: em.svg]'))).toMatch(
      /width="10em" on <rect> is not a number/
    );
    expect(failures.find((f) => f.includes('[BrokenSet: badRef.svg]'))).toMatch(
      /url\(#nope\) references <clipPath> with id "nope", but no such element exists/
    );
    expect(error?.message).toBe(
      '2 of 3 icons in [BrokenSet] could not be converted: badRef.svg, em.svg'
    );
    expect(ttfWritten).toBe(false);
  }, 120_000);

  test('px lengths are accepted instead of failing', async () => {
    const { error, failures } = await runBroken({
      'px.svg': SVG('<rect x="1" y="1" width="10px" height="10" fill="red"/>'),
    });
    expect(failures).toEqual([]);
    expect(error).toBeNull();
  }, 120_000);

  test('a unit other than px names the attribute and element', async () => {
    const { failures } = await runBroken({
      'em.svg': SVG('<rect x="1" y="1" width="10em" height="10"/>'),
    });
    expect(failures[0]).toMatch(
      /width="10em" on <rect> is not a number \(units other than px are not supported\)/
    );
  }, 120_000);

  test('a missing viewBox warns and uses width/height', async () => {
    const { error, warnings } = await runBroken({
      'novb.svg':
        '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="16"><rect width="10" height="10"/></svg>',
    });
    expect(error).toBeNull();
    expect(warnings).toContain(
      '[BrokenSet: novb.svg] has no viewBox; assuming [0 0 32 16]'
    );
  }, 120_000);

  test('<use> resolves an SVG2 href like an xlink:href', async () => {
    const { error, failures, ttfWritten } = await runBroken({
      'use.svg': SVG(
        '<defs><rect id="box" width="10" height="10"/></defs><use href="#box" x="2" y="2"/>'
      ),
    });
    expect(failures).toEqual([]);
    expect(error).toBeNull();
    expect(ttfWritten).toBe(true);
  }, 120_000);

  test('<use> with no href says so instead of quoting an empty string', async () => {
    const { failures } = await runBroken({
      'nohref.svg': SVG('<use x="2" y="2"/>'),
    });
    expect(failures[0]).toMatch(/<use> has no href attribute to resolve/);
  }, 120_000);

  test('verbose per-file detail lines lead with the label too', async () => {
    const fixture = (rel: string) =>
      fs.readFileSync(path.join(TEST_ICONS, rel), 'utf8');
    const { error, infos } = await runBroken({
      'elephant.svg': fixture('sanatize_examples/elephant.svg'),
    });
    expect(error).toBeNull();
    expect(infos).toContain(
      '  ⚠ [BrokenSet: elephant.svg] sanitized path: path was missing initial moveto (prepended M from endpoint)'
    );
  }, 120_000);

  test('an icon that paints nothing warns', async () => {
    const { error, warnings } = await runBroken({
      'ok.svg': SVG('<rect width="10" height="10"/>'),
      'blank.svg': SVG('<rect width="24" height="24" fill="none"/>'),
    });
    expect(error).toBeNull();
    expect(warnings).toContain(
      '[BrokenSet: blank.svg] produced no glyphs: nothing in it paints'
    );
  }, 120_000);
});

describe('Pipeline E2E — font identity', () => {
  const HASH = 'c'.repeat(64);
  const SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="10" height="10"/></svg>';

  async function build(
    linking: 'static' | 'dynamic',
    inputHash?: string,
    svg = SVG
  ) {
    const inputDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'nano-id-in-'));
    const outputDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'nano-id-out-'));
    await fsp.writeFile(path.join(inputDir, 'a.svg'), svg);
    const res = await runFontPipeline(
      { ...PIPELINE, linking, fontFamily: 'IdSet' },
      { inputDir, outputDir, tempDir: outputDir },
      { inputHash }
    );
    const { Font } =
      require('fonteditor-core') as typeof import('fonteditor-core');
    const ttf = fs.readFileSync(res.ttfPath);
    const data = Font.create(ttf, { type: 'ttf' }).get();
    const glyphmap = JSON.parse(
      fs.readFileSync(res.glyphmapPath, 'utf8')
    ) as NanoGlyphMap;
    await fsp.rm(inputDir, { recursive: true, force: true });
    await fsp.rm(outputDir, { recursive: true, force: true });
    return {
      names: data.name!,
      glyphmap,
      ttf,
      ttfPath: path.basename(res.ttfPath),
    };
  }

  test.each(['static', 'dynamic'] as const)(
    '%s font family carries the short hash of the font built under the configured name, file name stays',
    async (linking) => {
      const unnamed = await build(linking);
      const family = `IdSet-${crypto
        .createHash('sha256')
        .update(unnamed.ttf)
        .digest('hex')
        .slice(0, 8)}`;
      const { names, glyphmap, ttfPath } = await build(linking, HASH);
      expect(glyphmap.m.f).toBe(family);
      expect(names.postScriptName).toBe(family);
      expect(names.fontFamily).toBe(family);
      expect(glyphmap.m.h).toBe(HASH);
      expect(ttfPath).toBe('IdSet.ttf');
    },
    120_000
  );

  test('another input hash that builds the same font keeps the family', async () => {
    const before = await build('static', HASH);
    const after = await build('static', 'd'.repeat(64));
    expect(after.glyphmap.m.f).toBe(before.glyphmap.m.f);
    expect(after.ttf.equals(before.ttf)).toBe(true);
    expect(after.glyphmap.m.h).not.toBe(before.glyphmap.m.h);
  }, 120_000);

  test('a changed glyph changes the family', async () => {
    const before = await build('static', HASH);
    const after = await build(
      'static',
      HASH,
      SVG.replace('width="10"', 'width="12"')
    );
    expect(after.glyphmap.m.f).not.toBe(before.glyphmap.m.f);
  }, 120_000);

  test('without an input hash the configured name is used as is', async () => {
    const { names, glyphmap } = await build('dynamic');
    expect(glyphmap.m.f).toBe('IdSet');
    expect(names.postScriptName).toBe('IdSet');
  }, 120_000);
});
