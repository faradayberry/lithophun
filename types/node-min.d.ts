// The few Node.js calls this project uses, declared by hand so that no
// @types package is needed. Only what is used is declared; add to it when a
// new call is needed.

declare const process: {
  argv: string[];
  /** The running node executable. */
  execPath: string;
  exitCode: number | undefined;
  env: Record<string, string | undefined>;
  platform: string;
  versions: Record<string, string>;
  memoryUsage(): { rss: number; heapUsed: number; external: number; arrayBuffers: number };
  /** maxRSS is the peak resident set size of the process, in kilobytes. */
  resourceUsage(): { maxRSS: number };
  stdout: { write(text: string): boolean };
};

declare module 'node:test' {
  export function test(name: string, fn: () => void | Promise<void>): Promise<void>;
  /** `todo`: a known failure, reported on every run without failing it. */
  export function test(name: string, options: { todo?: boolean | string; skip?: boolean | string; timeout?: number }, fn: () => void | Promise<void>): Promise<void>;
}

declare module 'node:assert/strict' {
  interface Assert {
    (value: unknown, message?: string): asserts value;
    ok(value: unknown, message?: string): asserts value;
    equal<T>(actual: unknown, expected: T, message?: string): asserts actual is T;
    notEqual(actual: unknown, expected: unknown, message?: string): void;
    deepEqual<T>(actual: unknown, expected: T, message?: string): asserts actual is T;
    throws(fn: () => unknown, expected?: RegExp | ((error: unknown) => boolean), message?: string): void;
    rejects(promise: Promise<unknown>, expected?: RegExp | (abstract new (...args: never[]) => Error) | ((error: unknown) => boolean), message?: string): Promise<void>;
    fail(message?: string): never;
    match(value: string, pattern: RegExp, message?: string): void;
    doesNotMatch(value: string, pattern: RegExp, message?: string): void;
  }
  const assert: Assert;
  export default assert;
}

declare module 'node:fs/promises' {
  export interface FileHandle {
    write(buffer: Uint8Array): Promise<{ bytesWritten: number }>;
    close(): Promise<void>;
  }
  export function open(path: string, flags: string): Promise<FileHandle>;
  export function mkdir(path: string, options: { recursive: boolean }): Promise<string | undefined>;
  export function readFile(path: string): Promise<Uint8Array>;
  export function writeFile(path: string, data: string | Uint8Array): Promise<void>;
  export function rm(path: string, options: { force: boolean; recursive?: boolean }): Promise<void>;
  export function readdir(path: string): Promise<string[]>;
  export function stat(path: string): Promise<{ isDirectory(): boolean }>;
}

declare module 'node:child_process' {
  export function spawnSync(
    command: string,
    args: string[],
    options: { encoding: 'utf8'; cwd?: string; env?: Record<string, string | undefined> },
  ): { status: number | null; stdout: string; stderr: string; error?: Error };
}

declare module 'node:fs' {
  export function existsSync(path: string): boolean;
}

declare module 'node:path' {
  export function join(...parts: string[]): string;
  export function resolve(...parts: string[]): string;
  export function dirname(path: string): string;
  export function basename(path: string, suffix?: string): string;
  export function extname(path: string): string;
}

declare module 'node:zlib' {
  export function inflateSync(data: Uint8Array): Uint8Array;
  export function deflateSync(data: Uint8Array): Uint8Array;
  export function inflateRawSync(data: Uint8Array): Uint8Array;
  export function deflateRawSync(data: Uint8Array, options?: { level?: number }): Uint8Array;
}

declare module 'node:os' {
  export function tmpdir(): string;
  export function totalmem(): number;
  export function cpus(): { model: string }[];
}

declare module 'node:crypto' {
  export function createHash(algorithm: string): {
    update(data: Uint8Array | string): { digest(encoding: 'hex'): string };
  };
}
