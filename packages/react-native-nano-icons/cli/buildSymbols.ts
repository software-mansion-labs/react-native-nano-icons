import path from 'path';
import fs from 'fs';
import {
  runSymbolPipeline,
  type SymbolsPipelineResult,
  type NanoSymbolMap,
} from '../src/core/pipeline/runSymbolPipeline';
import type { SvgWorkerPool } from '../src/core/pipeline/iconPool';
import type { SymbolTask } from '../src/core/pipeline/prepareSymbol';
import type { PreparedSvgCache } from '../src/core/pipeline/preparedSvgCache';
import type { NanoLogger } from './logger';
import type { StaleSet } from './build';
import { buildsSameOutputs } from './sameOutputs';
import { fingerprintSymbolDirSync } from '../src/utils/fingerPrint';
import { toOriginalDrawableResourceName } from '../src/utils/naming';
import {
  fontToolchainVersions,
  packageVersion,
} from '../src/utils/packageVersion';

export type SymbolFit = 'content' | 'viewBox';

export type SymbolSetConfig = {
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
  fit?: SymbolFit;
  /**
   * Size of every icon in the set (default 1). With `fit: 'viewBox'`, 1 matches the size
   * of SF Symbols. On Android an icon can't grow past its 24 dp box, so values above 1
   * only use the padding around the drawing.
   */
  scale?: number;
  /** Output dir; defaults to a sibling nanoicons folder next to inputDir. */
  outputDir?: string;
};

export type BuiltSymbolSet = SymbolsPipelineResult;

export class SymbolSetBuildError extends Error {
  built: BuiltSymbolSet[];

  constructor(message: string, built: BuiltSymbolSet[]) {
    super(message);
    this.built = built;
  }
}

const DEFAULT_PREFIX = 'nano';
const STALE_REASON = {
  missing: (file: string) => `${file} is missing`,
  invalidJson: (file: string) => `${file} is not valid JSON`,
  inputsChanged: 'its SVGs, options or installed versions changed',
} as const;

type SymbolOutputState = { built: BuiltSymbolSet } | { staleBecause: string };

function currentSymbolOutput(
  inputHash: string,
  outputDir: string,
  name: string,
  logger?: NanoLogger
): SymbolOutputState {
  const symbolmapPath = path.join(outputDir, `${name}.symbolmap.json`);
  const dtsPath = path.join(outputDir, `${name}.symbols.d.ts`);
  const symbolsDir = path.join(outputDir, `${name}.symbols`);
  const drawablesDir = path.join(outputDir, `${name}.drawables`);

  const missing = [symbolmapPath, dtsPath, symbolsDir, drawablesDir].find(
    (file) => !fs.existsSync(file)
  );
  if (missing) {
    return { staleBecause: STALE_REASON.missing(path.basename(missing)) };
  }

  let symbolmap: NanoSymbolMap;
  try {
    symbolmap = JSON.parse(fs.readFileSync(symbolmapPath, 'utf8'));
  } catch {
    return {
      staleBecause: STALE_REASON.invalidJson(path.basename(symbolmapPath)),
    };
  }

  if (!symbolmap?.m?.h || symbolmap.m.h !== inputHash) {
    return { staleBecause: STALE_REASON.inputsChanged };
  }

  const symbols = symbolmap.s ?? {};
  const drawables = symbolmap.d ?? {};
  const assetDirs = Object.values(symbols).map((assetName) =>
    path.join(symbolsDir, `${assetName}.symbolset`)
  );
  const drawableFiles = Object.values(drawables).flatMap((resourceName) => [
    path.join(drawablesDir, `${resourceName}.xml`),
    path.join(
      drawablesDir,
      `${toOriginalDrawableResourceName(resourceName)}.xml`
    ),
  ]);
  const missingAsset = [...assetDirs, ...drawableFiles].find(
    (file) => !fs.existsSync(file)
  );
  if (missingAsset) {
    return {
      staleBecause: STALE_REASON.missing(path.basename(missingAsset)),
    };
  }

  logger?.info(`${name}: SVG fingerprint unchanged, skipping build.`);
  return {
    built: {
      name,
      prefix: symbolmap.m.p,
      symbolsDir,
      assetDirs,
      drawablesDir,
      drawableFiles,
      dtsPath,
      symbolmapPath,
      symbols,
      drawables,
    },
  };
}

function resolveSymbolSet(
  set: SymbolSetConfig,
  projectRoot: string,
  versions: { version: string; toolchain: readonly string[] }
) {
  const inputDir = path.resolve(projectRoot, set.inputDir);
  const name = set.name ?? path.basename(inputDir);
  const prefix = set.prefix ?? DEFAULT_PREFIX;
  const fit = set.fit ?? 'content';
  if (fit !== 'content' && fit !== 'viewBox') {
    throw new Error(
      `[react-native-nano-icons] "${name}": "fit" must be "content" or "viewBox", got ${JSON.stringify(set.fit)}`
    );
  }
  const scale = set.scale ?? 1;
  if (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0) {
    throw new Error(
      `[react-native-nano-icons] "${name}": "scale" must be a positive number, got ${JSON.stringify(set.scale)}`
    );
  }

  if (!fs.existsSync(inputDir)) {
    throw new Error(
      `[react-native-nano-icons] Input directory does not exist: ${inputDir} (from "${set.inputDir}")`
    );
  }

  const outputDir = set.outputDir
    ? path.resolve(projectRoot, set.outputDir)
    : path.join(path.dirname(inputDir), 'nanoicons');
  const { hash: inputHash, svgHashByFile } = fingerprintSymbolDirSync(
    inputDir,
    { prefix, fit, scale, ...versions }
  );

  return {
    inputDir,
    name,
    prefix,
    fit,
    scale,
    outputDir,
    inputHash,
    svgHashByFile,
  };
}

/**
 * The input fingerprint of each symbol set: the value a build stores in its symbolmap as `m.h`.
 */
export function fingerprintSymbolSets(
  symbolSets: SymbolSetConfig[],
  projectRoot: string
): { name: string; hash: string }[] {
  const versions = {
    version: packageVersion(),
    toolchain: fontToolchainVersions(),
  };
  return symbolSets.map((set) => {
    const { name, inputHash } = resolveSymbolSet(set, projectRoot, versions);
    return { name, hash: inputHash };
  });
}

/**
 * Report the symbol sets whose generated files are out of date, without writing anything to the project.
 * A set is out of date when a build would change its generated files. When only its input fingerprint changed,
 * the set is built into a temp dir and compared with them. With `existingOnly`, sets without a symbolmap are skipped.
 */
export async function checkAllSymbols(
  symbolSets: SymbolSetConfig[],
  projectRoot: string,
  options?: { logger?: NanoLogger; existingOnly?: boolean }
): Promise<StaleSet[]> {
  const versions = {
    version: packageVersion(),
    toolchain: fontToolchainVersions(),
  };
  const stale: StaleSet[] = [];
  for (const set of symbolSets) {
    const {
      inputDir,
      name,
      prefix,
      fit,
      scale,
      outputDir,
      inputHash,
      svgHashByFile,
    } = resolveSymbolSet(set, projectRoot, versions);
    if (
      options?.existingOnly &&
      !fs.existsSync(path.join(outputDir, `${name}.symbolmap.json`))
    ) {
      continue;
    }
    const state = currentSymbolOutput(inputHash, outputDir, name);
    if (
      'staleBecause' in state &&
      state.staleBecause === STALE_REASON.inputsChanged &&
      (await buildsSameOutputs(outputDir, `${name}.symbolmap.json`, (dir) =>
        runSymbolPipeline(
          { name, prefix, fit, scale },
          { inputDir, outputDir: dir },
          { inputHash, svgHashByFile }
        )
      ))
    ) {
      options?.logger?.succeed(
        `${name} symbols are up to date: their inputs changed, but they build the same`
      );
    } else if ('staleBecause' in state) {
      options?.logger?.fail(
        `${name} symbols are out of date: ${state.staleBecause}`
      );
      stale.push({ name, reason: state.staleBecause });
    } else {
      options?.logger?.succeed(`${name} symbols are up to date`);
    }
  }
  return stale;
}

// Build all symbol sets. Output goes in a "nanoicons" folder next to each
// inputDir, matching the font pipeline's convention.
export async function buildAllSymbols(
  symbolSets: SymbolSetConfig[],
  projectRoot: string,
  options?: {
    logger?: NanoLogger;
    keepOutputsOnFailure?: boolean;
    preparedSvgCache?: PreparedSvgCache<SymbolTask>;
    svgWorkerPool?: SvgWorkerPool;
  }
): Promise<BuiltSymbolSet[]> {
  const logger = options?.logger;
  const versions = {
    version: packageVersion(),
    toolchain: fontToolchainVersions(),
  };
  const results: BuiltSymbolSet[] = [];
  const failures: string[] = [];

  for (let i = 0; i < symbolSets.length; i++) {
    const set = symbolSets[i]!;
    const {
      inputDir,
      name,
      prefix,
      fit,
      scale,
      outputDir,
      inputHash,
      svgHashByFile,
    } = resolveSymbolSet(set, projectRoot, versions);

    if ('multicolor' in set) {
      logger?.warn(
        `${name}: "multicolor" is no longer needed — every symbol now carries both rendering modes; remove it from the config.`
      );
    }

    const current = currentSymbolOutput(inputHash, outputDir, name, logger);
    if ('built' in current) {
      results.push(current.built);
      continue;
    }

    logger?.start(`Building ${name} (${i + 1}/${symbolSets.length})…`);

    let out;
    try {
      out = await runSymbolPipeline(
        { name, prefix, fit, scale },
        { inputDir, outputDir },
        {
          logger,
          inputHash,
          preparedSvgCache: options?.preparedSvgCache,
          svgWorkerPool: options?.svgWorkerPool,
          svgHashByFile,
        }
      );
    } catch (err) {
      if (!options?.keepOutputsOnFailure) removeOutputs(outputDir, name);
      logger?.fail(err instanceof Error ? err.message : String(err));
      failures.push(name);
      continue;
    }

    results.push(out);
  }

  if (failures.length) {
    throw new SymbolSetBuildError(
      `${failures.length} symbol set${
        failures.length === 1 ? '' : 's'
      } failed to build: ${failures.join(', ')}`,
      results
    );
  }

  return results;
}

function removeOutputs(outputDir: string, name: string): void {
  for (const output of [
    `${name}.symbolmap.json`,
    `${name}.symbols.d.ts`,
    `${name}.symbols`,
    `${name}.drawables`,
  ]) {
    fs.rmSync(path.join(outputDir, output), { recursive: true, force: true });
  }
}
