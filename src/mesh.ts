// An indexed triangle mesh held in typed arrays. Lengths are in millimetres.

export interface Mesh {
  /** x, y, z for each point. */
  positions: Float64Array;
  /** Three point indices per triangle, counter-clockwise seen from outside (D-06). */
  indices: Uint32Array;
}

export function pointCount(mesh: Mesh): number {
  return mesh.positions.length / 3;
}

export function triangleCount(mesh: Mesh): number {
  return mesh.indices.length / 3;
}
