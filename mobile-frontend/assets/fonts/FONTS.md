# Required Font Files

Download the following font files and place them in this directory (`assets/fonts/`).
Then run `npx react-native-asset` from `mobile-frontend/` to link them.

## IBM Plex Sans (interface text)

Download from: https://github.com/IBM/plex/releases

Required files:
- `IBMPlexSans-Regular.ttf`
- `IBMPlexSans-Medium.ttf`
- `IBMPlexSans-SemiBold.ttf`
- `IBMPlexSans-Bold.ttf`

License: SIL Open Font License 1.1

## JetBrains Mono (identifiers, numeric readouts)

Download from: https://github.com/JetBrains/JetBrainsMono/releases

Required files:
- `JetBrainsMono-Regular.ttf`
- `JetBrainsMono-Medium.ttf`

License: SIL Open Font License 1.1

## After placing fonts

```bash
# From mobile-frontend/
npx react-native-asset

# Verify iOS: check ios/AtmpMobile/Info.plist for UIAppFonts entries
# Verify Android: check android/app/src/main/assets/fonts/
```
