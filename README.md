# paseo-scad-viewer

Paseo plugin that shows OpenSCAD (`.scad`) files as interactive 3D models in a tab. OpenSCAD runs in the panel as WebAssembly ([openscad-wasm-prebuilt](https://www.npmjs.com/package/openscad-wasm-prebuilt)) and [three.js](https://threejs.org) draws the result.

## Develop

```bash
npm ci
npm run build       # bundles the viewer into server/runtime.gen.ts
npm run typecheck
npm test
paseo plugin install "$PWD"
```

## Share a view (Paseo 0.18+)

Position the model, then choose **Draw** to freeze the view and mark it with a mouse, pen or touch. Pick any of eight colors from the floating palette. The arrow moves it between the top and bottom edges. The palette stays out of screenshots. **Undo** removes one stroke. **Clear** removes all strokes. **Exit drawing** discards the marks and returns to the live model.

In the floating palette, **Share to conversation** saves the current view, including any marks, as a private PNG in the Paseo daemon’s temporary directory. It inserts the absolute path into an existing conversation without sending the message. Use the arrow beside **Share to conversation** to pick a conversation if several are open. The agent needs access to the daemon’s filesystem. Temporary files remain until you or the system remove them.
