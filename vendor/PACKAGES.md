# Stored packages

Every package Lithophun installs is stored here, in `vendor/`, and installed from here only, with `npm ci --offline` and scripts ignored (`.npmrc`). Nothing is fetched. Before installing them, the build command (`tools/build-site.mjs`) checks each file below against its size and SHA-256; `npm ci` then checks the sha512 that `package-lock.json` gives it.

| File | Package | Version | License | Source | Size, bytes | SHA-256 | Ships? |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `manifold-3d-3.2.1.tgz` | manifold-3d | 3.2.1 | Apache-2.0 (Clipper2 inside the WebAssembly: BSL-1.0) | https://registry.npmjs.org/manifold-3d/-/manifold-3d-3.2.1.tgz | 233,208 | `cc174a94c1a63cde7e782d8360d2dca77239f6a702b6f1d741c71e2414f60e23` | Yes: `manifold.js` and `manifold.wasm`, on the site and in the container |
| `typescript-5.9.3.tgz` | typescript | 5.9.3 | Apache-2.0 | https://registry.npmjs.org/typescript/-/typescript-5.9.3.tgz | 4,377,468 | `10e108c9cf7d5f2879053dff18515fb405abf2ccef63eaaf017d9c571687a1d3` | No, build only |

## The container's base image

The `Dockerfile` builds on one image, named by its tag and pinned by its digest, which is the image's multi-platform index. It is not stored here: Docker takes it from the computer's own image store, or downloads it once when it is missing. Every build step after it runs with networking off.

| Image | Tag | Digest | Contents | License |
| --- | --- | --- | --- | --- |
| `node` | `22.23.1-alpine3.24` | `sha256:16e22a550f3863206a3f701448c45f7912c6896a62de43add43bb9c86130c3e2` | Node.js 22.23.1 on Alpine Linux 3.24 | Node.js: MIT. The image's other contents carry their own licenses. |
