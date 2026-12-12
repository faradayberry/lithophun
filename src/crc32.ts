// CRC-32 as ZIP uses it: the reflected polynomial 0xEDB88320, starting from
// all ones and inverted at the end.

const TABLE = (() => {
  // TABLE[b] is the remainder of byte b, fed in lowest bit first.
  const table = new Uint32Array(256);
  for (let b = 0; b < 256; b++) {
    let r = b;
    for (let bit = 0; bit < 8; bit++) r = r & 1 ? (r >>> 1) ^ 0xedb88320 : r >>> 1;
    table[b] = r >>> 0;
  }
  return table;
})();

/** Running state; start with crc32Start(), feed bytes, finish with crc32End(). */
export function crc32Start(): number {
  return 0xffffffff;
}

export function crc32Update(state: number, bytes: Uint8Array): number {
  let r = state;
  for (let i = 0; i < bytes.length; i++) r = TABLE[(r ^ bytes[i]) & 0xff] ^ (r >>> 8);
  return r >>> 0;
}

export function crc32End(state: number): number {
  return (state ^ 0xffffffff) >>> 0;
}

export function crc32(bytes: Uint8Array): number {
  return crc32End(crc32Update(crc32Start(), bytes));
}
