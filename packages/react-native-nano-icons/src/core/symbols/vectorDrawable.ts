import { parseColor } from '../../utils/parse';
import type { SymbolTemplateLayer } from './template';

/**
 * Android VectorDrawable emitter — the tab-bar counterpart to the iOS
 * `.symbolset`. `android:pathData` takes SVG path syntax verbatim (nonzero
 * winding by default), so prepared layers drop straight in. Each layer keeps
 * its fill; the bar paints every path in its tint when the icon is tinted.
 *
 * VectorDrawable's viewport always starts at (0,0), so a non-zero content origin
 * is absorbed by a translating `<group>`.
 */

// Intrinsic size (dp): height fixed to tab-icon size, width follows aspect
// ratio (capped).
const ICON_HEIGHT = 24;
const MAX_WIDTH = ICON_HEIGHT * 3;

function num(n: number): string {
  return Number(n.toFixed(3)).toString();
}

/** [r,g,b] (0–255) → `#rrggbb`. */
function hexColor(r: number, g: number, b: number): string {
  const h = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** Fill attrs from a source fill (null = default black). */
function fillAttrs(fill: string | null): string {
  if (fill === null) return 'android:fillColor="#000000"';
  const [r, g, b, a] = parseColor(fill);
  const color = `android:fillColor="${hexColor(r, g, b)}"`;
  return a < 1 ? `${color} android:fillAlpha="${Number(a.toFixed(4))}"` : color;
}

function scaledBox(
  box: [number, number, number, number],
  scale: number,
  ink?: [number, number, number, number]
): [number, number, number, number] {
  if (scale === 1) return box;
  const [x, y, w, h] = box;
  const cx = x + w / 2;
  const cy = y + h / 2;
  let s = scale;
  if (s > 1 && ink) {
    const [ix, iy, iw, ih] = ink;
    const inkHalfWidth = Math.max(cx - ix, ix + iw - cx);
    const inkHalfHeight = Math.max(cy - iy, iy + ih - cy);
    const largestScaleKeepingInk = Math.min(
      w / (2 * inkHalfWidth),
      h / (2 * inkHalfHeight)
    );
    s = Math.max(1, Math.min(s, largestScaleKeepingInk));
  }
  return [cx - w / s / 2, cy - h / s / 2, w / s, h / s];
}

/**
 * VectorDrawable XML from z-ordered layers. `contentBounds` (tight `[x,y,w,h]`,
 * defaults to viewBox) sets the viewport so padding doesn't shrink the icon.
 */
export function buildVectorDrawableXml(opts: {
  layers: SymbolTemplateLayer[];
  viewBox: [number, number, number, number];
  /** Tight content box `[x, y, w, h]`; used instead of the viewBox when given. */
  contentBounds?: [number, number, number, number];
  scale?: number;
  inkBounds?: [number, number, number, number];
}): string {
  const { layers, viewBox, contentBounds, scale = 1, inkBounds } = opts;
  const [bx, by, bw0, bh0] = scaledBox(
    contentBounds ?? viewBox,
    scale,
    inkBounds
  );
  const bw = bw0 === 0 ? 1 : bw0;
  const bh = bh0 === 0 ? 1 : bh0;

  // Size by height; width follows aspect ratio, capped at MAX_WIDTH.
  let ch = ICON_HEIGHT;
  let cw = ICON_HEIGHT * (bw / bh);
  if (cw > MAX_WIDTH) {
    cw = MAX_WIDTH;
    ch = MAX_WIDTH * (bh / bw);
  }

  const paths = layers
    .map(
      (layer) =>
        `    <path ${fillAttrs(layer.fill)} android:pathData="${layer.d}"/>`
    )
    .join('\n');

  // Translate group absorbs the viewport origin (VectorDrawable has none).
  return `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="${num(cw)}dp"
    android:height="${num(ch)}dp"
    android:viewportWidth="${num(bw)}"
    android:viewportHeight="${num(bh)}">
  <group android:translateX="${num(-bx)}" android:translateY="${num(-by)}">
${paths}
  </group>
</vector>
`;
}

/**
 * A resources file that keeps the given drawables through resource shrinking
 * (`shrinkResources` in release builds): react-native-screens' native tab bar
 * resolves them by name at runtime (`getIdentifier`), which the shrinker cannot see.
 */
export function buildDrawableKeepXml(resourceNames: string[]): string {
  const refs = resourceNames.map((name) => `@drawable/${name}`).join(',');
  return `<resources xmlns:tools="http://schemas.android.com/tools" tools:keep="${refs}" />\n`;
}
