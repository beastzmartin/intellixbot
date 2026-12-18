# Fonts

The app bundles **no font files**. `src/design/typography.ts` uses the platform system faces:

| Role | iOS | Android | Web preview |
| --- | --- | --- | --- |
| Interface text | San Francisco (`System`) | Roboto (`sans-serif`, `sans-serif-medium`) | Inter → system UI stack |
| Identifiers, changing numbers | Menlo | `monospace` | JetBrains Mono → system monospace |

Why: this folder used to ask for IBM Plex Sans and JetBrains Mono `.ttf` files that were never added,
so every text style named a font that did not exist (iOS logged a warning and fell back; Android fell
back silently). System faces need no licence review, add no bundle weight, follow the person's
accessibility text settings, and render Hindi (Devanagari) and Bengali through the OS fallback fonts
(Noto on Android, Kohinoor on iOS).

Weights travel in `fontWeight`; use `fontFaces.*` from `typography.ts` (family + weight) when styling
text outside the `Text` component.

If a brand font is adopted later: add the files with their licence (SIL OFL 1.1 for Inter / IBM Plex /
JetBrains Mono), register them with `expo-font` or `react-native.config.js` `assets`, and change only
`fontFamilies` in `typography.ts`. Check that the chosen family has Devanagari and Bengali coverage or
keeps the system fallback.
