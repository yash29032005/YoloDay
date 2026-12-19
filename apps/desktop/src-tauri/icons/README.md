# Icons

Add app icons here before a release bundle, then list them in
`tauri.conf.json` under `bundle.icon`.

Generate from the duck mascot (1024x1024 PNG):

```bash
npm run tauri icon path/to/duck-1024.png
```

This creates `32x32.png`, `128x128.png`, `128x128@2x.png`, `icon.icns`, `icon.ico`.
