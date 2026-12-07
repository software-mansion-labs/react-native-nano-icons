<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/software-mansion-labs/react-native-nano-icons/main/packages/react-native-nano-icons/docs/img/logo-nanoicons-inverted.svg">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/software-mansion-labs/react-native-nano-icons/main/packages/react-native-nano-icons/docs/img/logo-nanoicons-default.svg">
  <img alt="Nano Icons" src="https://raw.githubusercontent.com/software-mansion-labs/react-native-nano-icons/main/packages/react-native-nano-icons/docs/img/logo-nanoicons-default.svg">
</picture>

</div>
<br>

[![npm version](https://img.shields.io/npm/v/react-native-nano-icons.svg)](https://www.npmjs.com/package/react-native-nano-icons?activeTab=readme) [![main](https://img.shields.io/github/actions/workflow/status/software-mansion-labs/react-native-nano-icons/run-jest-tests.yml?branch=main&label=main)](https://github.com/software-mansion-labs/react-native-nano-icons/actions/workflows/run-jest-tests.yml?query=branch%3Amain) [![website](https://img.shields.io/badge/website-nano--icons.swmansion.com-blue)](https://nano-icons.swmansion.com/)

# High-performance icon rendering for React Native & Expo.

Nano Icons is the fastest way to render icons in React Native. Point it at a folder of SVGs and get **blazing-fast, native icon rendering with near-zero overhead**. It works great for any app that uses icons, and is at its best when the same small symbols appear many times on screen — row icons in a list, tab bars, inline badges. [See benchmarks →](#-performance)

## Why not just use…
`react-native-svg` — It works, but it wasn’t designed for icons. Every SVG component spins up a full React subtree that gets parsed, reconciled, and laid out on each mount. One icon is fine. Fifty in a scrollable list and your UI starts paying for it ([read more](https://swmansion.com/blog/you-might-not-need-react-native-svg-b5c65646d01f)).

`expo-image` and similar — A better choice for complex vector graphics, but each image goes through its own rasterization pipeline. That’s not optimized for drawing many copies of the same small symbol, and the per-image overhead makes it better suited for richer graphics than tiny repeated icons.

`react-native-vector-icons` — Already font-based, so rendering is fast. Great if you’re using a bundled icon pack like MaterialIcons or FontAwesome. But if you need your own custom icons, you’re back to managing font files manually with external tools — exactly the workflow Nano Icons eliminates.

## How Nano Icons works
At build time, your SVGs are automatically converted into an optimized icon font. At runtime, each icon renders as a single native text glyph stack — bypassing React’s component tree entirely. The result is dramatically less work per icon, especially in screens with many repeated symbols: lists, tab bars, buttons, inline badges.
Drop your SVGs in a folder. Use them as a fully typed component by name. 
That’s it 🔬⚡️

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/software-mansion-labs/react-native-nano-icons/main/packages/react-native-nano-icons/docs/img/nano-icons-platforms-inverted.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/software-mansion-labs/react-native-nano-icons/main/packages/react-native-nano-icons/docs/img/nano-icons-platforms-light.png">
  <img alt="Nano Icons Platforms Showcase" src="https://raw.githubusercontent.com/software-mansion-labs/react-native-nano-icons/main/packages/react-native-nano-icons/docs/img/nano-icons-platforms-light.png">
</picture>

---

## Table of Contents

- [🧩 Platforms Supported](#-platforms-supported)
- [🚀 Quick Start](#-quick-start)
- [📚 Guides](#-multicolor-icons)
  - [🎨 Multicolor Icons](#-multicolor-icons)
  - [🧭 Native Symbols](#-native-symbols)
  - [🌐 Web](#-web)
  - [☁️ OTA Updates & Dynamic Linking](#%EF%B8%8F-ota-updates--dynamic-linking)
  - [🔁 Rebuilds & Font Integrity](#-rebuilds--font-integrity)
- [📖 Reference](#-reference)
  - [`iconSets` options](#iconsets-options)
  - [`createNanoIconSet()`](#createnanoiconset)
  - [`<Icon>`](#icon)
  - [`addFontIntegrityListener()`](#addfontintegritylistener)
  - [`getFontIntegrityIssues()`](#getfontintegrityissues)
  - [`useFontIntegrityIssue()`](#usefontintegrityissue)
  - [`symbolSets` options](#symbolsets-options)
  - [`nativeNanoSymbol()`](#nativenanosymbol)
  - [`nanoIconsFingerprintSources()`](#nanoiconsfingerprintsources)
  - [CLI](#cli)
- [📊 Performance](#-performance)
- [⚠️ Known Limitations](#%EF%B8%8F-known-limitations)
- [🔧 Font Generation Pipeline](#-font-generation-pipeline)
- [🤝 Contributing](#-contributing)
- [License](#license)

---

## 🧩 Platforms Supported

- [x] React Native 0.81+ [(New Arch Only)](https://reactnative.dev/architecture/landing-page)
- [x] iOS 15.1+
- [x] Android API 24+
- [x] Web
- [x] Expo Go
- [x] tvOS 15.1+

---

## 🚀 Quick Start

### 1. Install

```bash
npm install react-native-nano-icons
```

### 2. Add your SVGs

Create a directory for your icon set and place your `.svg` files in it. Only `*.svg` format is supported.

```
assets/icons/my-icons/
├── heart.svg
├── search.svg
├── flag-us.svg
└── ...
```

File names become icon names: `heart.svg` is rendered with `<Icon name="heart" />`.

### 3. Configure

#### Expo (Development build)

The library uses an Expo Config Plugin to hook into the prebuild phase. This automatically generates the `.ttf` and `.glyphmap.json` files and links the font into the native iOS/Android projects.

`app.json`

```JSON
{
  "expo": {
    "plugins": [
      [
        "react-native-nano-icons",
        {
          "iconSets": [
            {
              "inputDir": "./assets/icons/my-icons"
            }
          ]
        }
      ]
    ]
  }
}
```

The plugin accepts an `iconSets` array, so one build can generate multiple distinct fonts. See [all `iconSets` options](#iconsets-options). In CI, prebuild fails on out-of-date generated files instead of regenerating them, see [`frozen`](#when-fonts-are-regenerated).

Then run `npx expo prebuild` and rebuild the app once (e.g. `npx expo run:ios`). After that, the [Metro plugin](#4-add-the-metro-plugin) picks up SVG edits without a rebuild.

#### Bare React Native / React Native Web / Expo Go

Bare apps don't have a prebuild step, so you run the same pipeline via the CLI:

1. **Config** – Add a `.nanoicons.json` with the same `iconSets` shape as the Expo plugin. Paths in it are relative to its own folder.

   `.nanoicons.json`

   ```JSON
   {
     "iconSets": [
       {
         "inputDir": "./assets/icons/my-icons"
       }
     ]
   }
   ```

2. **Build and link** – From the app root run:

   ```sh
   npx react-native-nano-icons
   ```

   If the config lives elsewhere in the app, pass it: `--path path/to/.nanoicons.json`. From outside the app (for example a monorepo root), pass the app folder: `--path apps/mobile`. If the config's folder has a `package.json`, the CLI links there. Otherwise it links in the current directory. See [all CLI flags](#cli).

   This works exactly like the config plugin, removing any necessity for manual Xcode/Android Studio font linking steps.

3. **Rebuild** – For iOS and Android, rebuild the native app once. On iOS, run `pod install` in `ios/` first (or `npx react-native spm` with SwiftPM). After that, the [Metro plugin](#4-add-the-metro-plugin) picks up SVG edits without a rebuild.

> [!NOTE]
> With `"web": true` on an icon set, the `my-icons` set also gets `assets/icons/nanoicons/my-icons.woff2` next to its `.ttf`. See [Web](#-web) for loading it.

> [!TIP]
> For detailed build logs, run `npx react-native-nano-icons --verbose`, or set `EXPO_DEBUG=1` before `npx expo prebuild` or before starting Metro.

### 4. Add the Metro plugin

Add the plugin to your Metro config to get hot reload for your icons: edit an SVG, and Metro rebuilds the font and sends it to the running dev app, with no native rebuild or CLI run. An SVG folder outside the app root must be in Metro's `watchFolders`.

```js
// metro.config.js
const { getDefaultConfig } = require('expo/metro-config');
// or require('@react-native/metro-config') by React Native Community
const { withNanoIcons } = require('react-native-nano-icons/metro');

const config = getDefaultConfig(__dirname);

// Your modifications to the config

module.exports = withNanoIcons(config);
```

The plugin runs only in development and does not link fonts into the native project. Run the font step before a release build, see [Rebuilds & Font Integrity](#-rebuilds--font-integrity). It reads the sets from `.nanoicons.json` in the app root or from the Expo plugin options. For a config elsewhere, pass the sets directly: `withNanoIcons(config, { iconSets, symbolSets })`.

> [!NOTE]
> On iOS and Android, hot reload needs a development build. Expo Go does not include the library's native font loader. Before a web export, run the font step as usual (CLI or `npx expo prebuild`).

### 5. Use

```TypeScript
import { View, Text } from 'react-native'
import { createNanoIconSet } from "react-native-nano-icons";
// auto-generated during build in outputDir
import glyphMap from "./assets/icons/nanoicons/my-icons.glyphmap.json";

export const Icon = createNanoIconSet(glyphMap);

export default function App() {
  return (
    <View>
      <Icon name="heart" size={24} color="tomato" />

      {/* Icons work inline with text */}
      <Text>
        Tap <Icon name="heart" size={12} color="tomato" /> to save
      </Text>
    </View>
  );
}
```

Icons without an `accessibilityLabel` are decorative, so screen readers skip them. Give a standalone icon a label, e.g. `<Icon name="heart" accessibilityLabel="Save" />`, to have it read as an image.

An icon is `size` tall, and its width keeps the proportions of its SVG: an SVG twice as wide as it is tall gives an icon `2 × size` wide. To line up icons of different widths, e.g. in a list, give them `frame="square"`: each icon then takes a `size` × `size` box, with the glyph scaled to fit and centered.

See [all `<Icon>` props](#props).

> [!NOTE]
> In [Expo Go](https://expo.dev/go), icons are rendered using a regular `<Text>` fallback so you can iterate quickly. Load the font yourself with the already included [`expo-font` library](https://docs.expo.dev/versions/latest/sdk/font/), keyed by the font family name in `glyphMap.m.f`:
>
> ```TypeScript
> import { useFonts } from 'expo-font';
>
> const [loaded] = useFonts({
>   [glyphMap.m.f]: require('./assets/icons/nanoicons/my-icons.ttf'),
> });
> ```
>
> [Once you move to a development build](https://docs.expo.dev/develop/development-builds/introduction/), the library automatically switches to the native component implementation. Remember to remove any `expo-font`-related icon font setup after the switch.

**Next:** color your icons with [Multicolor Icons](#-multicolor-icons), put them in native tab bars with [Native Symbols](#-native-symbols), or ship them over the air with [OTA Updates & Dynamic Linking](#%EF%B8%8F-ota-updates--dynamic-linking).

---

## 🎨 Multicolor Icons

At build time, each SVG is split by fill color — every distinct color becomes a separate glyph layer in the font. At render time, layers are stacked on top of each other to reconstruct the original image.

This makes the library well-suited for multicolor icons like country flags, brand logos, or any icon with distinct color regions:

```TypeScript
// Renders with the original SVG colors
<Icon name="person" size={52} />

// Override individual layer colors
<Icon name="person" size={52} color={['#DB227F', '#FDA780', '#231B25','#140E19']} />

<Text>
  Inline<Icon name="person" size={32} />person
</Text>
```

<div align="center">
  <img alt="Multicolor icon example showing per-layer color overrides" src="https://raw.githubusercontent.com/software-mansion-labs/react-native-nano-icons/main/packages/react-native-nano-icons/docs/img/nano-icon-color-showcase.png" height="250">
</div>
<br>

**Color prop behavior:**

- **Single string** — applies to all layers.
- **Array** — each element maps to a layer. If the array is shorter than the number of layers, the last color is repeated.
- **`tintMode="currentColor"`** — `color` applies only to layers drawn with `currentColor` in the SVG (e.g. `fill="currentColor"`), so hardcoded colors (flags, logos) are kept. An array maps onto those layers in order, with the last color repeated. An icon with no `currentColor` layers renders in its original colors.
- **Omitted** — uses the original SVG colors stored in the glyphmap. `currentColor` layers render black on iOS and Android. On web, an icon drawn only in black or `currentColor` follows the CSS text color.
- **Platform colors** — `PlatformColor(...)` and `DynamicColorIOS(...)` work as a single color and inside an array, and follow system appearance changes natively, without a re-render.
- **Invalid colors** — an unparseable color string falls back to black. In development an error names the icon and layer. Not checked in Expo Go or on web.

An SVG with many distinct colors (e.g., a detailed vector image with 50 colors) produces at least 50 glyph layers. Each layer is a lightweight text glyph, so this is fine for typical icons (3–10 colors). For highly complex illustrations with dozens of colors, consider using `expo-image` instead.

Since all of that is actually simple text, you can use your beautiful multicolor SVG designs **inline within a regular** `<Text>` **component** without fighting the layout engine.

> [!IMPORTANT]
> You should always verify your icons visually.

---

## 🧭 Native Symbols

Native tab bars can't render a React component like `<Icon>`. Nano Icons generates native tab bar icons from the same SVGs: custom SF Symbol `.symbolset`s in the iOS asset catalog and `VectorDrawable`s on Android.

Use them in react-navigation's native bottom tabs, material top tabs, drawer, and `@react-navigation/elements` components that take an icon, such as `Button` and `HeaderBackButton`.



### Setup

> [!NOTE]
> Displaying native symbols requires [`react-navigation`](https://reactnavigation.org/) and [`react-native-screens`](https://docs.swmansion.com/react-native-screens/). See the minimum versions below.

<details>
<summary>Minimum versions</summary>

- `react-native-screens` 4.29+
- `@react-navigation/native` 8.0.0-alpha.51+
- `@react-navigation/elements` 3.0.0-alpha.55+
- `@react-navigation/bottom-tabs` 8.0.0-alpha.57+, for native bottom tabs

</details>

1. **Configure** – add a `symbolSets` array next to `iconSets`, in `.nanoicons.json` or the Expo plugin options. See [all `symbolSets` options](#symbolsets-options).

   ```JSON
   {
     "symbolSets": [{ "inputDir": "./assets/tabicons" }]
   }
   ```

2. **Build** – run `npx react-native-nano-icons` or `npx expo prebuild`, then rebuild the native app.

3. **Use** – pass the SVG filename to `nativeNanoSymbol` in `tabBarIcon`:

   ```TypeScript
   import { nativeNanoSymbol } from 'react-native-nano-icons/symbols';

   tabBarIcon: () => nativeNanoSymbol('home'),
   ```

   On iOS, `<SFSymbol>` from `@react-navigation/native` also takes the symbol name, including symbol effects: `<SFSymbol name="nano.home" />`.

> [!IMPORTANT]
> Symbols are static assets that need an app binary rebuild. When you edit one of their input SVGs, the [Metro plugin](#4-add-the-metro-plugin) regenerates its symbol, relinks it into `ios/` and `android/`, and reminds you in the terminal.

### Symbol rendering modes

`'monochrome'` (default) draws one silhouette in the tab bar's tint color. `'multicolor'` keeps the SVG's own colors.

> [!NOTE]
> On both platforms, white and near-white shapes in `monochrome` cut a hole where they cover other shapes. To cut out other shapes instead, add `data-nano-knockout="true"` to them in the SVG.

Rendering mode is an iOS option. On Android, the same switch is the `tinted` option of react-navigation's image icon. `nativeNanoSymbol` sets it from its second argument.

One SVG covers both tab states:

- **Tint only** – keep `'monochrome'`. The tab bar colors the icon for the focused and unfocused states.
- **Switch modes** – pass `'multicolor'` when focused. A knocked-out inner shape is a hole in `'monochrome'` and keeps its own color in `'multicolor'`. Give it a visible color and mark it with `data-nano-knockout="true"` to get an outline when unfocused and a filled icon when focused.

```TypeScript
tabBarIcon: ({ focused }) =>
  nativeNanoSymbol('heart', focused ? 'multicolor' : 'monochrome'),
```

---

## 🌐 Web

Icons work in Expo web, Next.js (also in Server Components) and other React apps, without `react-native-web`.

### Loading the font

Set `"web": true` on the icon set and pass the URL of its `.woff2` to `createNanoIconSet`:

```TypeScript
// Icon.web.ts
import { createNanoIconSet } from "react-native-nano-icons";
import glyphMap from "./assets/icons/nanoicons/my-icons.glyphmap.json";

export const Icon = createNanoIconSet(
  glyphMap,
  require("./assets/icons/nanoicons/my-icons.woff2")
);
```

- **Expo:** `require()` gives the URL. Add `config.resolver.assetExts.push("woff2")` to `metro.config.js`.
- **Next.js:** set `"outputDir": "./public/nanoicons"` and pass `"/nanoicons/my-icons.woff2"`.

This works for static and dynamic sets. Keep it in a `.web.ts` file: on iOS and Android a static set ignores the font argument and warns. Icons stay empty until the font has loaded, instead of showing other characters. A font you load yourself, e.g. with `expo-font` or a stylesheet, works too when it is registered under `fontFamily`. A font that fails to load is reported as a [font integrity](#font-integrity-check) issue.

Server rendering needs React 19. With React 18, icons work in the browser only.

### Styling with CSS

- **Size:** without `size`, an icon follows the CSS `font-size`. `size` sets it in px. With `frame="square"`, it is as wide as it is tall.
- **Color:** without `color`, an icon drawn only in black or `currentColor` follows the CSS `color`. Other icons keep their colors.
- **`className`:** any CSS class applies, e.g. Tailwind, and overrides the default size and color.
- **`style`:** React Native styles work, including style arrays and `transform`.

```TypeScript
<Icon name="heart" className="text-2xl lg:text-4xl text-red-500" />
```

---

## ☁️ OTA Updates & Dynamic Linking

TL;DR the default static linking is best for most use cases: it ships the font inside the app binary, ready at launch. If you have an [over-the-air (OTA) updates workflow](https://expo.dev/solutions/eas-ota-updates) and make changes to your icons frequently, you can opt out of native bundling and register a particular iconSet font at runtime explicitly.

By default, generated TTFs are bundled into the native app at build/link time. Set `linking: 'dynamic'` to opt out: the build still produces the `.ttf` and `.glyphmap.json`, but the font ships outside the native binary. You deliver the file, and the library registers it at runtime.

**Config**

```JSON
{
  "iconSets": [
    {
      "inputDir": "./assets/icons/dynamic-ota-icons",
      "linking": "dynamic"
    }
  ]
}
```

> [!NOTE]
> You can mix both linking modes in the same config — some icon sets can be statically bundled and others delivered dynamically. Each entry in `iconSets` is independent.

**Runtime**

Pass the font as the second argument to `createNanoIconSet`. The library registers it under the family name at runtime.

```TypeScript
import { createNanoIconSet } from "react-native-nano-icons";
import glyphMap from "./dynamic-ota-icons.glyphmap.json";

export const Icon = createNanoIconSet(glyphMap, require("./dynamic-ota-icons.ttf"));
// or: createNanoIconSet(glyphMap, { uri: "https://cdn.example.com/remote-nano-icons.ttf" })
```

> [!NOTE]
> A remote `{ uri }` font is not cached. It downloads on every app start, and its icons stay blank until it loads.

> [!NOTE]
> In Expo Go, the `font` argument has no effect. Load the font with `expo-font` as shown in [Use](#5-use).

If a dynamic set gets no font, its icons render blank until you load one with [`Icon.loadFont(font)`](#methods). This is reported as a [font integrity](#font-integrity-check) issue.

### Regenerating dynamic fonts only

When your `dynamic` icons change and you want to ship them via OTA update, you don't need to run a full `npx expo prebuild` and native rebuild. Use `--dynamic` to regenerate only the dynamic sets:

```sh
# run from your app root
npx react-native-nano-icons --dynamic
```


> [!TIP]
> Using Expo [Continuous Native Generation (CNG)](https://docs.expo.dev/workflow/continuous-native-generation/) with the app config and expo plugin instead of `.nanoicons.json`? Use `--dynamic-app-config` instead of `--dynamic` to read your plugin setup:
> ```sh
> # run from your app root
> npx react-native-nano-icons --dynamic-app-config
> ```
> This reads your config directly from `app.json` / `app.config.js` / `app.config.ts` (no separate `.nanoicons.json` needed). In a monorepo, run it from the app's folder or point it there with `--path <app root>`.

The CLI rebuilds only the sets defined with `linking: "dynamic"`, and skips all native linking. Commit the updated `.ttf` and `.glyphmap.json` and push your OTA update as usual ☁️ 🚀

### EAS Update fingerprint

With EAS Update's `fingerprint` runtime version policy, add your icon sets to the [app fingerprint](https://docs.expo.dev/versions/latest/sdk/fingerprint/) in a `fingerprint.config.js` next to your app config:

```js
// fingerprint.config.js
const { nanoIconsFingerprintSources } = require('react-native-nano-icons/fingerprint');

/** @type {import('expo/fingerprint').Config} */
module.exports = {
  extraSources: nanoIconsFingerprintSources(__dirname),
};
```

The fingerprint then changes when the SVGs, options or library version of a static icon set or a symbol set change, so an update is not sent to binaries built with the old fonts. Dynamic sets are left out, because the update delivers them.

---

## 🔁 Rebuilds & Font Integrity

### When fonts are regenerated

Running `npx expo prebuild` or the CLI regenerates an icon set when its SVGs or config change, when the installed versions of the library or its font dependencies change, or when its generated files are deleted. Regeneration replaces the set's files completely. Builds are deterministic: the same SVGs, config, and installed versions always produce the same identifiable font. Unchanged sets are skipped.

> [!IMPORTANT]
> Regenerate the fonts before a release build:
> - **Bare React Native** – run `npx react-native-nano-icons`. The [Metro plugin](#4-add-the-metro-plugin) sends rebuilt fonts to the running dev app, but it does not link them into the native project.
> - **Expo** – EAS Build runs `npx expo prebuild` for you when `ios/` and `android/` are not committed. Otherwise, or without EAS, run `npx expo prebuild` yourself.

To fail CI when the committed files are out of date, run the CLI with `--check`. It names each set whose files a build would change or whose font copies in `ios/` and `android/` are out of date, and why, writes nothing, and exits with 1. When only the library or tool versions changed, it builds the set in a temp folder and compares, so an upgrade that builds the same files passes:

```sh
npx react-native-nano-icons --check
```

With Expo, prebuild in CI fails instead of regenerating out-of-date files, like a frozen lockfile install. It names each set and why. This applies when the `CI` environment variable is set and is not `false` or `0`, as on EAS Build, and only to sets whose generated files exist, e.g. are committed. Sets without generated files are built. To change it, set the plugin's `frozen` option: `true` checks every set, also outside CI, and `false` turns it off.

### Font integrity check

Each glyphmap refers to the exact font it was built with. On iOS and Android, at startup the library checks, once per icon set, that this font is available. If it is missing or comes from a different build, the set's icons render blank. A warning is printed in development, and the issue is recorded in every build. Read recorded issues with [`addFontIntegrityListener()`](#addfontintegritylistener) and [`getFontIntegrityIssues()`](#getfontintegrityissues).

On web, an issue is recorded when the set's font fails to load, e.g. a 404 or a file that is not a font. This covers the font passed to `createNanoIconSet`, a font from your own CSS, and [`Icon.loadFont()`](#methods). A set with no font at all is not reported. Sets rendered only in React Server Components are not checked.

**Example:** an OTA update changes icons in a set with `linking: 'static'`. The update delivers the new glyphmap, but the installed app still has the old font, so the check fails. Use `linking: 'dynamic'` for sets you update over the air: the update then delivers the font too. See [OTA Updates & Dynamic Linking](#%EF%B8%8F-ota-updates--dynamic-linking).

Forward `"found"` issues to your error monitoring (e.g. Sentry) to catch a bad OTA update. A font registered another way, e.g. with `expo-font`, never resolves an issue.

```TypeScript
import { addFontIntegrityListener } from 'react-native-nano-icons';

addFontIntegrityListener((issue, status) => {
  if (status === 'found') {
    reportToErrorMonitoring(issue.message);
  }
});
```

In release builds, a static set is checked synchronously by `createNanoIconSet`, so `getFontIntegrityIssues()` already lists its issue before the first render. Dynamic sets, and static sets in development builds, where a missing font is first fetched from Metro, are checked asynchronously. To render a fallback when an issue is found, use [`useFontIntegrityIssue()`](#usefontintegrityissue):

```tsx
import { useFontIntegrityIssue } from 'react-native-nano-icons';

function AppIcon(props: IconProps) {
  const issue = useFontIntegrityIssue(glyphMap.m.f);
  return issue ? <SvgIcon {...props} /> : <Icon {...props} />;
}
```

For every scenario and its message, see [FONT_INTEGRITY.md](packages/react-native-nano-icons/docs/FONT_INTEGRITY.md).

---

## 📖 Reference

### `iconSets` options

Each entry of `iconSets` (in the Expo plugin options or `.nanoicons.json`) generates one font.

| Property       | Type     | Required | Default        | Description                                                                                                                |
| :------------- | :------- | :------- | :------------- | :------------------------------------------------------------------------------------------------------------------------- |
| `inputDir`     | `string` | **Yes**  | —              | Path to the directory containing your `.svg` files (e.g., `./assets/icons/ui`), relative to the folder of `.nanoicons.json` or the app config. Subfolders are not read. |
| `fontFamily`   | `string` | No       | Folder Name    | The file name of the generated `.ttf` and `.glyphmap.json`. If omitted, the name of the `inputDir` folder is used (e.g., `ui`). On iOS and Android, the font family registered at runtime is `glyphMap.m.f`: this name plus a hash of the built font (e.g. `ui-1a2b3c4d`), so each change to the font gets a new family. On web, you can also register the font yourself under this name. |
| `outputDir`    | `string` | No       | Sibling `nanoicons` folder | Path where the `.ttf` and `.glyphmap.json` files are saved, relative to the folder of `.nanoicons.json` or the app config. Defaults to a `nanoicons` folder next to `inputDir`. |
| `upm`          | `number` | No       | `1024`         | Units Per Em. Defines the resolution of the font grid.                                                                     |
| `safeZone`     | `number` | No       | `upm`          | Height, in font units, that each icon's `viewBox` is scaled to. The rest of the em square is padding. Must not exceed `upm`. |
| `curveTolerance` | `number` | No     | `1/512` (≈ `0.002`) | How far a curve in the font may be from the curve in the SVG, as a fraction of the em (the `size` prop). Fonts store curves as quadratic Béziers, so cubic curves are approximated. At `size={512}` the default allows 1 px. Lower values store more points. |
| `startUnicode` | `string \| number` | No | `0xe900` | The first Unicode codepoint for the icon glyphs. A string is parsed as hex (`"e900"` or `"0xe900"`). |
| `linking`      | `'static' \| 'dynamic'` | No | `'static'` | Delivery mode for the generated TTF. `'static'` bundles it into the native app. `'dynamic'` excludes it from native linking so the host app can deliver it at runtime (e.g. via an OTA update). See [OTA Updates & Dynamic Linking](#%EF%B8%8F-ota-updates--dynamic-linking). |
| `web`          | `boolean` | No      | `false`        | Also emit `<fontFamily>.woff2` into `outputDir`, rebuilt together with the `.ttf` on every change. It is never linked natively. On web, pass its URL to `createNanoIconSet`, see [Web](#-web). |

<details>
<summary>Default Dir Path Behavior</summary>

If you do not specify an `outputDir`, the library attempts to keep your project organized by creating a sibling folder.

- **Input:** `./assets/icons/user`
- **Resulting Output:** `./assets/icons/nanoicons/user.ttf` & `user.glyphmap.json`
</details>

### `createNanoIconSet()`

```TypeScript
createNanoIconSet(glyphMap, font?)
```

| Argument   | Default        | Description                                                                                                                                                                  |
| :--------- | :------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `glyphMap` | **(required)** | The generated `.glyphmap.json`. Icon names are typed from it.                                                                                                                |
| `font`     | `undefined`    | Font source for a set with `linking: 'dynamic'`: `require('./icons.ttf')`, `{ uri }`, or a path string. Ignored for static sets. See [OTA Updates & Dynamic Linking](#%EF%B8%8F-ota-updates--dynamic-linking). On web, the font URL for any set, see [Web](#-web). |

Returns the [`<Icon>`](#icon) component.

The glyphmap types are exported as `NanoGlyphMap`, `NanoGlyphMapInput`, `GlyphEntry` and `GlyphLayer`:

```TypeScript
import type { GlyphEntry } from 'react-native-nano-icons';

const [advanceWidth, layers] = glyphMap.i.heart as GlyphEntry;
```

### `<Icon>`

The component returned by [`createNanoIconSet()`](#createnanoiconset).

#### Props

| Prop                 | Type                         | Default           | Description                                                                                                                                  |
| -------------------- | ---------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`               | `string`                     | **(required)**    | Icon name — corresponds to the original SVG filename. Fully typed from the glyphmap.                                                         |
| `size`               | `number`                     | `12`              | Icon size in points. On web the default is `1em`, so the icon follows the CSS `font-size`.                                                   |
| `color`              | `ColorValue \| ColorValue[]` | Glyphmap defaults | Single color applied to all layers, or per-layer color array. If the array is shorter than the number of layers, the last color is repeated. |
| `tintMode`           | `'all' \| 'currentColor'`    | `'all'`           | Which layers `color` applies to: every layer, or only those drawn with `currentColor` (an icon without any keeps its original colors).                             |
| `allowFontScaling`   | `boolean`                    | `true`            | Whether the icon size respects the system accessibility font scale.                                                       |
| `frame`              | `'fit-glyph' \| 'square'`    | `'fit-glyph'`     | The box the icon is drawn in. `'fit-glyph'`: `size` tall, with the width following the SVG's proportions. `'square'`: `size` tall and wide, with the glyph scaled to fit and centered, like `resizeMode="contain"`. |
| `style`              | `StyleProp<ViewStyle>`       | `undefined`       | Style applied to the icon container.                                                                                                         |
| `className` | `string` | `undefined` | Web only. CSS classes for the icon, e.g. Tailwind. |
| `accessible`         | `boolean`                    | `false` without a label | Set `true` to expose an icon without a label to screen readers. `accessibilityRole`, `importantForAccessibility="yes"` and `accessibilityElementsHidden={false}` expose it too. On web, its label is then the icon `name`. |
| `accessibilityLabel` | `string`                     | `undefined`       | Label announced by screen readers. Without it, the icon is decorative and hidden from screen readers.                                       |
| `accessibilityRole`  | `AccessibilityRole`          | `"image"` with a label | Accessibility role. Defaults to `"image"` so the icon is not misinterpreted as text.                                                  |
| `accessibilityElementsHidden` | `boolean` | `true` without a label | iOS and web only. Hides the icon from screen readers. |
| `importantForAccessibility` | `'auto' \| 'yes' \| 'no' \| 'no-hide-descendants'` | `'no-hide-descendants'` without a label | Android only. Controls whether screen readers reach the icon. |
| `testID`             | `string`                     | `undefined`       | Test identifier for e2e testing frameworks.                                                                                                  |
| `ref`                | `Ref<View>`                  | `undefined`       | Ref to the underlying native view. On web, the container `<span>`.                                                                         |

#### Methods

```TypeScript
Icon.loadFont(font?): Promise<void>
```

| Argument | Default                                  | Description                                                          |
| :------- | :--------------------------------------- | :------------------------------------------------------------------- |
| `font`   | The `font` passed to `createNanoIconSet` | Font source: `require('./icons.ttf')`, `{ uri }`, or a path string. |

Registers a dynamic set's font again, for example to retry a failed remote load when the network comes back (e.g. in a [NetInfo](https://github.com/react-native-netinfo/react-native-netinfo) listener), or to load the font later. A successful load resolves the set's [font integrity](#font-integrity-check) issue. The promise rejects if the font cannot be loaded. For static sets on iOS and Android, it is a no-op. On web, it registers the font under `fontFamily` for any set, and a failed load is recorded as an issue.

### `addFontIntegrityListener()`

```TypeScript
addFontIntegrityListener(listener): () => void
```

| Argument   | Default        | Description                                                                                       |
| :--------- | :------------- | :------------------------------------------------------------------------------------------------ |
| `listener` | **(required)** | `(issue, status) => void`. `issue` has the [`getFontIntegrityIssues()`](#getfontintegrityissues) shape. |

`status` is one of:

- `"found"`: the set's font is missing or out of date, so its icons render blank. A listener added later receives the current issues immediately.
- `"resolved"`: the library loaded a dynamic set's font after the issue was found, through the `createNanoIconSet` font argument or [`Icon.loadFont()`](#methods). On web, a successful `Icon.loadFont()` resolves the issue of any set. Its icons render again, and the issue is removed from `getFontIntegrityIssues()`.

Returns a function that removes the listener.

### `getFontIntegrityIssues()`

```TypeScript
getFontIntegrityIssues(): FontIntegrityIssue[]
```

Returns the current issues. Each issue has:

- `fontFamily`: the set's configured font family.
- `family`: the font family the glyphmap refers to (`glyphMap.m.f`).
- `linking`: `'static'` or `'dynamic'`.
- `message`: the warning text.
- `cause`: the load error behind a dynamic font failure, or a web font load failure, when there is one.

### `useFontIntegrityIssue()`

```TypeScript
useFontIntegrityIssue(family: string): FontIntegrityIssue | undefined
```

| Argument | Default        | Description                                          |
| :------- | :------------- | :--------------------------------------------------- |
| `family` | **(required)** | The font family the glyphmap refers to: `glyphMap.m.f`. |

Returns the set's current issue, with the [`getFontIntegrityIssues()`](#getfontintegrityissues) shape, or `undefined`. The component re-renders when an issue is found or resolved. During server rendering it returns `undefined`.

### `symbolSets` options

Each entry of `symbolSets` generates one set of [native symbols](#-native-symbols).

| Property     | Type      | Required | Default        | Description                                                                                              |
| :----------- | :-------- | :------- | :------------- | :------------------------------------------------------------------------------------------------------- |
| `inputDir`   | `string`  | **Yes**  | —              | Path to the directory containing your `.svg` files, relative to the folder of `.nanoicons.json` or the app config. Subfolders are not read. |
| `name`       | `string`  | No       | Folder name    | Set name, used for output filenames and the generated typed manifest.                                    |
| `prefix`     | `string`  | No       | `nano`         | Symbol-name prefix: `home.svg` → `nano.home` (iOS) / `nano_home` (Android). On Android, names are lowercased and other characters become `_`. Sets that share a prefix and a file name overwrite each other. |
| `fit`        | `'content' \| 'viewBox'` | No | `'content'` | How each icon fills its symbol and drawable. `'content'` scales the drawn shapes to the full height. `'viewBox'` keeps the padding of the SVG's `viewBox`, so a set drawn on one grid (for example 24×24) keeps its relative sizes, and sizes the `viewBox` like an SF Symbol's em square (iOS) or a 24 dp Material icon (Android). |
| `scale`      | `number`  | No       | `1`            | Size of every icon in the set. With `fit: 'viewBox'`, `1` matches the size of SF Symbols and `0.9` draws icons 10% smaller. On Android an icon can't grow past its 24 dp box, so values above `1` only use the padding around the drawing. |
| `outputDir`  | `string`  | No       | Sibling `nanoicons` folder | Path where the generated artifacts are written, relative to the folder of `.nanoicons.json` or the app config. Defaults to a `nanoicons` folder next to `inputDir`. |

### `nativeNanoSymbol()`

```TypeScript
nativeNanoSymbol(name, renderingMode?, prefix?)
```

| Argument        | Default        | Description                                                                                                                                           |
| :-------------- | :------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`          | **(required)** | The SVG filename without `.svg`, typed from the generated manifest.                                                                                                  |
| `renderingMode` | `'monochrome'` | `'monochrome'` renders the silhouette in the consumer's tint; `'multicolor'` renders the icon's own colors. See [Symbol rendering modes](#symbol-rendering-modes). |
| `prefix`        | `'nano'`       | The set's `prefix`.                                                                                                                                   |

Returns a react-navigation `Icon`: `{ type: 'sfSymbol', name, renderingMode }` on iOS and `{ type: 'image', source: { uri }, tinted }` on Android.

> [!NOTE]
> Using `nativeNanoSymbol` is optional. You can pass a plain `Icon` object with the symbol name instead. In that case, only `sfSymbol` names are typed.
>
> ```TypeScript
> import { Platform } from 'react-native';
>
> tabBarIcon: () =>
>   Platform.OS === 'ios'
>     ? { type: 'sfSymbol', name: 'nano.home' }
>     : { type: 'image', source: { uri: 'nano_home' } },
> ```
>
> For `'multicolor'`, use `{ type: 'sfSymbol', name: 'nano.home', renderingMode: 'multicolor' }` on iOS and `{ type: 'image', source: { uri: 'nano_home_original' }, tinted: false }` on Android.

### `nanoIconsFingerprintSources()`

```TypeScript
import { nanoIconsFingerprintSources } from 'react-native-nano-icons/fingerprint';

nanoIconsFingerprintSources(projectRoot: string): FingerprintSource[]
```

Returns `extraSources` for `fingerprint.config.js`, read from the plugin options in the app config. `projectRoot` is the folder of the app config: pass `__dirname` from a `fingerprint.config.js` next to it.

Each icon set with `linking: 'static'` and each symbol set adds one source, a hash of its SVGs, its options and the installed library versions. Dynamic sets are left out. Returns no sources when the plugin is not configured, and warns and returns none when the sets can't be read. See [EAS Update fingerprint](#eas-update-fingerprint).

### CLI

```sh
npx react-native-nano-icons [--path <dir|file>] [--verbose] [--dynamic] [--dynamic-app-config] [--check] [--help]
```

| Flag                | Description                                                                                                                         |
| :------------------ | :---------------------------------------------------------------------------------------------------------------------------------- |
| `--path <dir\|file>` | Where to read `.nanoicons.json`: a folder, or the `.nanoicons.json` file itself. Any other file is rejected. Paths in the config resolve against its folder. If that folder has a `package.json`, the CLI links there. Otherwise it links in the current directory. Default: current directory. |
| `--verbose`         | Show per-SVG processing details and extra build and linking notes.                                                                  |
| `--dynamic`         | Rebuild only icon sets with `linking: 'dynamic'` and skip native linking. See [Regenerating dynamic fonts only](#regenerating-dynamic-fonts-only). |
| `--dynamic-app-config` | Like `--dynamic`, but reads the sets from the Expo app config (`app.json` / `app.config.js` / `app.config.ts`) instead of `.nanoicons.json`. |
| `--check`           | Report the sets whose files a build would change or whose font copies in `ios/` and `android/` are out of date, with the reason, and exit with 1 if there are any. Writes and links nothing in the project. Checks the sets the same command without `--check` would build, so `--check --dynamic` checks only the dynamic sets. |
| `-h`, `--help`      | Print the usage and exit without building. |

---

## 📊 Performance

Native text engines are among the most optimized rendering pipelines in any OS. Rendering a glyph from a `.ttf` is synchronous and memory-efficient — unlike SVG, which requires XML parsing, native view tree creation, and Yoga layout calculation per icon instance.

We measured the average time to render a screen with identical set of 1,000 different multicolor icons in a ScrollView on iOS (release build).

| Library                                                                         | What it is                | Rendering approach               | Multicolor                                                                                                                           |
| :------------------------------------------------------------------------------ | :------------------------ | :------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------- |
| [`react-native-svg`](https://github.com/software-mansion/react-native-svg)      | Full SVG renderer         | Native view tree per icon        | Yes (full SVG spec)                                                                                                                  |
| [`expo-image`](https://docs.expo.dev/versions/latest/sdk/image/)                | Universal image component | Async image decode + cache       | N/A (raster)                                                                                                                         |
| [`@expo/vector-icons`](https://docs.expo.dev/versions/latest/sdk/vector-icons/) | Icon fonts via IcoMoon    | Color Table Font glyph rendering | Limited - [not supported on Android API level below 33](https://developer.android.com/about/versions/13/features#color-vector-fonts) |
| `react-native-nano-icons`                                                       | Build-time SVG-to-font    | Font glyph rendering (layered)   | Yes (full API support)                                                                                                               |

> [!NOTE]
> These libraries serve different primary purposes. `expo-image` is the go-to image library for photos and remote assets. `@expo/vector-icons` ships with many popular icon sets built in. `react-native-svg` handles the full SVG specification with fine-grained attribute control. We compare them here specifically on the use case of rendering many small, static icons.

<div align="center">
  <img alt="Performance benchmark: time to render 1k icons" src="https://raw.githubusercontent.com/software-mansion-labs/react-native-nano-icons/main/packages/react-native-nano-icons/docs/img/nano-icons-benchmarks.png" width="900">
</div>
<br>

The chart shows time in milliseconds across three phases: **JS Thread** (JavaScript execution), **UI Thread** (native rendering on the main thread), and **Microhang** (main thread stall during initial load that can cause visible UI freezes — see [Apple's documentation on hangs](https://developer.apple.com/documentation/xcode/understanding-hangs-in-your-app)).

> [!NOTE]
> For full methodology, device specifications, and reproduction steps see [BENCHMARKS.md](packages/react-native-nano-icons/docs/BENCHMARKS.md).

---

## ⚠️ Known Limitations

- SVG `<filter>`, `<mask>`, `<text>`, `<style>`, `<foreignObject>`, `<a>` and `<switch>` elements are not supported.
- Embedded raster images (`<image>` elements, e.g. base64-encoded bitmaps inside an SVG) are not supported — only vector geometry can be converted to glyphs.
- An SVG with any of these elements is skipped with a warning. The rest of the set still builds.
- Only `*.svg` input files are supported. Subfolders of `inputDir` are not read.

---

## 🔧 Font Generation Pipeline

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/software-mansion-labs/react-native-nano-icons/main/packages/react-native-nano-icons/docs/img/nano-icons-graph-inverted.png">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/software-mansion-labs/react-native-nano-icons/main/packages/react-native-nano-icons/docs/img/nano-icons-graph-light.png">
  <img alt="Nano Icons Pipeline" src="https://raw.githubusercontent.com/software-mansion-labs/react-native-nano-icons/main/packages/react-native-nano-icons/docs/img/nano-icons-graph-light.png">
</picture>

At build time, the pipeline processes your SVG directory through five stages:

1. **SVG optimization** - Simplifies the SVG structure removing unnecessary tags for further processing.
2. **Geometry flattening** — Transforms, clip paths, and overlapping shapes are resolved into simple path-only geometry using a WebAssembly build of [`Skia/pathops`](https://github.com/google/skia/tree/main/src/pathops).
3. **Color layer extraction** — Each distinct fill color in an SVG is separated into its own layer.
4. **Font compilation** — Layers are compiled into a standard `.ttf` font file, with each layer mapped to a private-use Unicode codepoint.
5. **Glyphmap generation** — A compact `.glyphmap.json` is created, mapping icon names to their codepoints, default colors, and metrics.

At runtime, the native component stacks glyph layers at the same position — one `drawGlyphs` call per layer via [CoreText](https://developer.apple.com/documentation/coretext/) (iOS) or `drawText` via [Canvas](<https://developer.android.com/reference/android/graphics/Canvas#drawText(java.lang.String,%20float,%20float,%20android.graphics.Paint)>) (Android). On the web, icons render as stacked inline `<span>` elements. In Expo Go, a pure `react-native` fallback uses stacked `<Text>` elements.

---

## 🤝 Contributing

We want to make contributing to this project as easy and transparent as possible, and we are grateful to the community for contributing bug fixes and improvements. Read below to learn how you can take part in improving `react-native-nano-icons`.

<details>
<summary>Repo Navigation</summary>
<br>
This repository is a yarn workspaces monorepo containing the library package and example apps.

#### Package

- **Library source:** [`packages/react-native-nano-icons/`](packages/react-native-nano-icons/)

#### Examples

- **Bare React Native app:** [`examples/BareReactNativeExample/`](examples/BareReactNativeExample/)
- **Expo app:** [`examples/ExpoExample/`](examples/ExpoExample/)
- **Next.js app (web only):** [`examples/NextExample/`](examples/NextExample/)
</details>

#### Code of Conduct

We adopted a Code of Conduct that we expect project participants to adhere to. Please read the [full text](CODE_OF_CONDUCT.md) so that you can understand what actions will and will not be tolerated.

---

## License

`react-native-nano-icons` is released under the **MIT License**. See [LICENSE](LICENSE) for the full text.

---

## Nano Icons are created by Software Mansion

[![swm](https://logo.swmansion.com/logo?color=white&variant=desktop&width=150&tag=react-native-nano-icons-github 'Software Mansion')](https://swmansion.com)

Since 2012 [Software Mansion](https://swmansion.com) is a software agency with
experience in building web and mobile apps. We are Core React Native
Contributors and experts in dealing with all kinds of React Native issues. We
can help you build your next dream product –
[Hire us](https://swmansion.com/contact/projects?utm_source=react-native-nano-icons&utm_medium=readme).

<!-- automd:contributors author="software-mansion" -->

Made by [@software-mansion](https://github.com/software-mansion) 💙
<br><br>
<a href="https://github.com/software-mansion-labs/react-native-nano-icons/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=software-mansion-labs/react-native-nano-icons" />
</a>
