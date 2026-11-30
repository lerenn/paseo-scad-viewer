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
