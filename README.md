# Lithophun

Lithophun turns your photos into lithophanes you can 3D print. A lithophane is a thin print that shows the picture when light shines through it: thicker where the photo is dark, thinner where it is light. Lithophun writes each one as a 3MF or STL file, ready for your slicer.

Use it at https://lithophun.com, with nothing to install.

It makes:

- a cylinder lamp shade, with a fitter for a lamp socket and with a Great Wave preset;
- a nightlight shade that clips onto a plug-in night light, with a Mona Lisa preset;
- a dome light, a sphere on a lamp holder, with Moon and planet presets made from public maps;
- a calibration strip, which measures how much light your filament lets through, so the prints come out right.

Coming soon: a color panel, printed flat in four filaments, with a color strip to measure them.

Everything runs in your browser, and your photos stay on your device: the page sends nothing anywhere.

## Run it with Docker

From this folder:

```
docker build -t lithophun .
docker run --rm -p 127.0.0.1:8080:8080 lithophun
```

Then open http://localhost:8080/. Stop it with Ctrl+C.

The `-p 127.0.0.1:8080:8080` part makes the page reachable from this computer only. If you leave out `127.0.0.1:`, writing `-p 8080:8080`, the page is reachable from other devices on your local network too.

The build needs nothing from the network but the base image named in the `Dockerfile`, which Docker downloads once if you do not have it. Every step after that runs with networking off.

## Run it with Node.js alone

With Node.js 22:

```
npm ci --offline
npm start
```

Then open http://127.0.0.1:8080/. `npm ci --offline` installs the two packages stored in `vendor/` (see `vendor/PACKAGES.md`) and fetches nothing. `npm start` compiles the code and starts a small local server that only this computer can reach.

## The Node command

The Node command makes the same files from the command line, from PNG photos. For every option and its default:

```
node build/src/cli/lithophun.js --help
```

With Node.js, after `npm ci --offline` and `npm run build`:

```
node build/src/cli/lithophun.js dome my-photo.png --out out
node build/src/cli/lithophun.js cylinder my-photo.png --diameter 90 --format 3mf --out out
node build/src/cli/lithophun.js strip --out out
```

In the container, mount the folder that holds your photos and run the command there. The files are written back to that folder:

```
docker run --rm -v "$PWD:/work" -w /work lithophun node /app/build/src/cli/lithophun.js dome my-photo.png --out out
```

In Windows PowerShell, write `-v "${PWD}:/work"`. On Linux, add `--user "$(id -u):$(id -g)"` after `--rm`, so that the container can write to your folder and the files belong to you.

A project saved from the page with Save project runs the same way: `--project my-job.lthp --out out`.

## Changing it

- `src/` holds the core: the shapes, the photo pipeline, the mesh checks and the file writers. `src/cli/` holds the Node command.
- `web/` holds the page and its workers.
- `test/` holds the tests, and `tools/` the build command, the local server and the random-settings run.
- `library/` holds the filament library's entries, which the site carries (see `library/README.md`).

To change something:

```
npm run build
npm test
```

`npm run site` is the whole build: it checks the stored packages against `vendor/PACKAGES.md`, installs them offline, compiles, runs every test, and writes the site to `site/`, with `site/files.sha256` listing every file. `node tools/serve.mjs 8080 site` serves that site.

`docker build --target test .` runs every test in the container. It has no Python, so the few tests that read the files back with `tools/readback.py` are skipped there, each saying why.

## Status

Lithophun is published as it is. It is not maintained, and issues and pull requests are not accepted. You are welcome to copy it and change it for yourself under its license.

## Licenses

Lithophun is licensed under the Apache License, version 2.0: see `LICENSE` and `NOTICE`.

It includes manifold-3d 3.2.1, under the Apache License 2.0, with Clipper2, under the Boost Software License 1.0, inside its WebAssembly.

The preset maps under `inputs/` are not covered by Lithophun's license. Each map's credit and terms are in its `SOURCE.txt` and on the page's Licenses page. The Great Wave picture in `inputs/P6/` is in the public domain, as its `SOURCE.txt` says. The Mona Lisa pictures in `inputs/P5/` and the test photo in `inputs/P1/` are under CC0 1.0, as each one's `SOURCE.txt` says.
