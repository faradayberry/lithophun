// Mesh export (X1) for 3MF and binary STL: EX-01 to EX-07, EX-09, EX-11, EX-12.
// The validator has passed the mesh before this is called (EX-02).

import type { Mesh } from './mesh.js';
import type { ByteSink } from './sink.js';
import { MAX_PIECE_BYTES, PieceSink } from './sink.js';
import { write3mf, write3mfAssembly, type Metadata } from './threemf.js';
import { PRODUCT_HEADER, stlPieces, writeStl } from './stl.js';
import { ZipWriter } from './zip.js';
import type { Validation } from './validate.js';

export type ExportFormat = '3mf' | 'stl';

export class ExportRefused extends Error {}

/** EX-11: `<job>.3mf` or `<job>.stl`. */
export function exportFileName(job: string, format: ExportFormat): string {
  return `${job}.${format}`;
}

/** EX-04: the 3MF's metadata. The working name stays until the release name is cleared (WR open point 2). */
export function exportMetadata(job: string): Metadata {
  return [
    ['Title', job],
    ['Application', 'Lithophun'],
  ];
}

/** WR-21: binary STL is exactly 84 bytes plus 50 per triangle (EX-06). */
export function stlBytes(triangles: number): number {
  return 84 + 50 * triangles;
}

/** CO-70, CO-71: the colour panel's two exports. */
export type ColourExportFormat = '3mf' | 'stl-zip';

/** EX-11 for the colour panel: `<job>.3mf`, or `<job>.zip` for the four STL files. */
export function colourFileName(job: string, format: ColourExportFormat): string {
  return `${job}.${format === '3mf' ? '3mf' : 'zip'}`;
}

/** CO-71: a body's STL file name inside the zip, from its CO-70 name; characters other than letters, digits, space, hyphen and underscore become underscores. */
export function bodyFileName(name: string): string {
  return `${name.replace(/[^A-Za-z0-9 _-]/g, '_')}.stl`;
}

export interface ColourBodies {
  bodies: readonly Mesh[];
  names: readonly string[];
  colours: readonly string[];
}

/**
 * CO-70, CO-71: writes the colour panel. Refuses, before the sink is opened,
 * unless every body's validation passed (EX-02, CO-18).
 */
export async function exportColourPanel(
  panel: ColourBodies,
  validations: readonly Validation[],
  format: ColourExportFormat,
  job: string,
  openSink: () => Promise<ByteSink>,
): Promise<number> {
  if (validations.length !== panel.bodies.length) throw new Error('one validation per body');
  const failed = validations.findIndex((v) => !v.pass);
  if (failed >= 0) throw new ExportRefused(`Export refused. Failed check on body ${panel.names[failed]}: ${validations[failed].failed}`);
  const sink = await openSink();
  if (format === '3mf') {
    const parts = panel.names.map((name, k) => ({ name, colour: panel.colours[k] }));
    const result = await write3mfAssembly(panel.bodies, { name: job, parts }, new PieceSink(sink), exportMetadata(job));
    return result.bytes;
  }
  const zip = new ZipWriter(new PieceSink(sink));
  for (let b = 0; b < panel.bodies.length; b++) await zip.addStream(bodyFileName(panel.names[b]), stlPieces(panel.bodies[b], MAX_PIECE_BYTES, PRODUCT_HEADER));
  return zip.finish();
}

/**
 * Writes one body. Refuses, before the sink is opened, unless `validation`
 * passed for this exact mesh. `openSink` is called only after that check.
 */
export async function exportMesh(
  mesh: Mesh,
  validation: Validation,
  format: ExportFormat,
  job: string,
  openSink: () => Promise<ByteSink>,
): Promise<number> {
  if (!validation.pass) throw new ExportRefused(`Export refused. Failed check: ${validation.failed}`);
  const sink = await openSink();
  if (format === 'stl') return writeStl(mesh, sink, undefined, PRODUCT_HEADER);
  const result = await write3mf([mesh], new PieceSink(sink), exportMetadata(job));
  return result.bytes;
}
