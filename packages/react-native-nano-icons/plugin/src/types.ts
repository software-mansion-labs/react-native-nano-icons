/**
 * Config for one icon set: input SVGs → one TTF + glyphmap.
 */
export interface IconSetConfig {
  /** Path to folder of SVG files (relative to project root). */
  inputDir: string;
  /** Font family name (used for TTF and glyphmap filenames). */
  fontFamily: string;
  /** Path where .ttf and .glyphmap.json will be saved. Defaults to a sibling nanoicons folder relative to inputDir. */
  outputDir?: string;
  /** Units per em (default 1024). */
  upm?: number;
  /** Safe zone inside UPM for glyphs (default upm * 1020 / 1024, i.e. 1020 at the default upm). Must not exceed upm. */
  safeZone?: number;
  /** Max distance between the font's quadratic curves and the SVG curves, as a fraction of the em (default 1/512). Must be positive. */
  curveTolerance?: number;
  /** First Unicode codepoint for glyphs (default 0xe900). Hex string or number. */
  startUnicode?: number | string;
  /**
   * Delivery mode for the generated TTF. Defaults to `'static'`.
   *
   * - `'static'`: TTF is bundled into the native app.
   * - `'dynamic'`: TTF is excluded from native bundling - the host app is responsible for
   *   delivering it (e.g. via OTA) and registering it under the same font family name.
   */
  linking?: 'static' | 'dynamic';
  /**
   * Also emit `<fontFamily>.woff2` into `outputDir` for web. Defaults to `false`.
   *
   * The file is rebuilt together with the TTF on every change and is never linked
   * natively; the host app links it like any other web font, under `fontFamily`.
   */
  web?: boolean;
}

/**
 * Config for one symbol set: input SVGs → `.symbolset`, linked into the iOS
 * asset catalog for `UIImage(named:)`.
 */
export interface SymbolSetConfig {
  /** Folder of SVG files (relative to project root). */
  inputDir: string;
  /** Set's name; defaults to the inputDir basename. */
  name?: string;
  /** Symbol name prefix (default "nano"): home.svg → "nano.home". */
  prefix?: string;
  /**
   * How each icon fills the symbol: `'content'` (default) scales its drawn shapes to
   * the full height; `'viewBox'` keeps the padding of its SVG viewBox.
   */
  fit?: 'content' | 'viewBox';
  /**
   * Size of every icon in the set (default 1). With `fit: 'viewBox'`, 1 matches the size
   * of SF Symbols. On Android an icon can't grow past its 24 dp box, so values above 1
   * only use the padding around the drawing.
   */
  scale?: number;
  /** Output dir; defaults to a sibling nanoicons folder next to inputDir. */
  outputDir?: string;
}

/** Result of building one symbol set. */
export interface BuiltSymbolSet {
  name: string;
  prefix: string;
  /** Directory containing the generated asset folders. */
  symbolsDir: string;
  /** The generated `.symbolset` folders. */
  assetDirs: string[];
  /** Directory containing the generated Android VectorDrawable `.xml` files. */
  drawablesDir: string;
  /** The generated VectorDrawable `.xml` file paths. */
  drawableFiles: string[];
  /** The generated types-only `.d.ts` (icon-name + iOS-symbol-name unions). */
  dtsPath: string;
  symbolmapPath: string;
  symbols: Record<string, string>;
  /** Icon → Android drawable resource name (e.g. "home" → "nano_home"). */
  drawables: Record<string, string>;
}

/** plugins: [ [ "react-native-nano-icons", { iconSets: [...], symbolSets: [...] } ] ] */
export interface NanoIconsPluginOptions {
  iconSets?: IconSetConfig[];
  symbolSets?: SymbolSetConfig[];
  /**
   * Fail prebuild when a set's generated files are out of date, instead of regenerating them.
   *
   * - unset: on in CI (`CI` is set and not `false` or `0`) for the sets whose generated files exist; the others are built.
   * - `true`: on for every set, also outside CI.
   * - `false`: off.
   */
  frozen?: boolean;
}

/**
 * Result of building one icon set.
 */
export interface BuiltFont {
  fontFamily: string;
  family: string;
  ttfPath: string;
  glyphmapPath: string;
  linking: 'static' | 'dynamic';
  woff2Path?: string;
}
