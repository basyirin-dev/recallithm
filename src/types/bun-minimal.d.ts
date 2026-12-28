// Minimal ambient declarations so `tsc --noEmit` runs cleanly with zero node_modules.
declare module "../app/public/*.js";
declare module "../../app/public/*.js";

interface ImportMeta {
  readonly dir: string;
  readonly main: boolean;
  readonly path: string;
}

declare const process: {
  readonly env: Record<string, string | undefined>;
  exit(code?: number): never;
};

declare module "node:fs" {
  export function existsSync(p: string): boolean;
  export function mkdirSync(p: string, opts?: { recursive?: boolean }): void;
  export function rmSync(p: string, opts?: { recursive?: boolean; force?: boolean }): void;
  export function cpSync(src: string, dest: string, opts?: { recursive?: boolean }): void;
  export function readFileSync(p: string, enc: "utf8"): string;
  export function writeFileSync(p: string, data: string, enc?: "utf8"): void;
  export function readdirSync(p: string): string[];
  export function statSync(p: string): { size: number; isFile(): boolean; isDirectory(): boolean };
}

declare module "node:path" {
  const pathMod: {
    join(...paths: string[]): string;
    resolve(...paths: string[]): string;
    dirname(p: string): string;
    basename(p: string): string;
    extname(p: string): string;
    readonly sep: string;
  };
  export default pathMod;
}

declare module "node:os" {
  export function tmpdir(): string;
}

declare namespace Bun {
  interface BunFile {
    text(): Promise<string>;
    json(): Promise<unknown>;
    arrayBuffer(): Promise<ArrayBuffer>;
    exists(): Promise<boolean>;
    readonly size: number;
    readonly type: string;
  }
  interface BuildArtifact {
    path: string;
    hash: string | null;
    kind: "entry-point" | "chunk" | "asset" | "sourcemap" | "bytecode";
    size: number;
    text(): Promise<string>;
    arrayBuffer(): Promise<ArrayBuffer>;
  }
  interface BuildOutput {
    success: boolean;
    outputs: BuildArtifact[];
    logs: Array<{ message: string; level?: string }>;
  }
  interface BuildConfig {
    entrypoints: string[];
    outdir?: string;
    target?: "browser" | "bun" | "node";
    format?: "esm" | "cjs" | "iife";
    splitting?: boolean;
    minify?: boolean;
    naming?: string | { entry?: string; chunk?: string; asset?: string };
    define?: Record<string, string>;
    external?: string[];
  }
  interface Server {
    port: number;
    hostname: string;
    stop(closeActiveConnections?: boolean): void;
  }
  function file(path: string): BunFile;
  function write(path: string, data: string | Uint8Array | ArrayBuffer | BunFile): Promise<number>;
  function build(config: BuildConfig): Promise<BuildOutput>;
  function gzipSync(data: string | Uint8Array): Uint8Array;
  function serve(opts: {
    port?: number;
    hostname?: string;
    fetch: (req: Request) => Response | Promise<Response>;
  }): Server;
}

declare module "bun:test" {
  export function describe(name: string, fn: () => void): void;
  export function test(name: string, fn: () => void | Promise<void>): void;
  export function expect(actual: unknown): {
    toBe(expected: unknown): void;
    toEqual(expected: unknown): void;
    toBeGreaterThan(n: number): void;
    toBeGreaterThanOrEqual(n: number): void;
    toBeLessThan(n: number): void;
    toBeLessThanOrEqual(n: number): void;
    toContain(item: unknown): void;
    toMatch(pattern: RegExp | string): void;
    toBeTruthy(): void;
    toBeFalsy(): void;
    toThrow(msg?: string | RegExp): void;
    not: {
      toBe(expected: unknown): void;
      toContain(item: unknown): void;
      toMatch(pattern: RegExp | string): void;
    };
  };
}
