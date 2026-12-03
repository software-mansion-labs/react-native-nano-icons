import type { StaleSet } from '../../cli/index';

export function frozenScope(
  frozen: boolean | undefined
): 'all' | 'existing' | 'none' {
  if (frozen !== undefined) return frozen ? 'all' : 'none';
  const ci = process.env.CI?.toLowerCase();
  return ci && ci !== 'false' && ci !== '0' ? 'existing' : 'none';
}

export function failFrozenPrebuild(
  stale: StaleSet[],
  scope: 'all' | 'existing'
): void {
  if (!stale.length) return;
  const sets = stale
    .map(({ name, reason }) => `${name} (${reason})`)
    .join(', ');
  const count = stale.length === 1 ? '1 set is' : `${stale.length} sets are`;
  throw new Error(
    scope === 'existing'
      ? `[react-native-nano-icons] frozen is on because the CI environment variable is set, and ${count} out of date: ${sets}. Run "npx expo prebuild" locally and commit the generated files, or set frozen: false in the plugin options.`
      : `[react-native-nano-icons] frozen is on, but ${count} out of date: ${sets}. Rebuild them without frozen, e.g. with a local prebuild, and commit the generated files.`
  );
}
