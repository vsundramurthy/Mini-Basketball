// No Three.js imports here: the worker can fetch and unpack selected models
// while Metro is still loading the renderer and GLTF parser.
type ImageData = { width: number; height: number; pixels: Uint8Array<ArrayBuffer> };
type Result = { transfer: number; unpackMs: number; glb: ArrayBuffer; images: Record<number, ImageData> };
type Manifest = { worker: string; models: Record<string, string> };
let worker: Worker | undefined;
let disabled = false;
let sequence = 0;
const pending = new Map<number, (result?: Result) => void>();

function stopWorker() {
  disabled = true;
  worker?.terminate();
  worker = undefined;
  for (const finish of pending.values()) finish();
}

function decode(script: string, url: string): Promise<Result | undefined> {
  if (!worker) {
    worker = new Worker(script, { type: "module" });
    worker.onerror = worker.onmessageerror = stopWorker;
    worker.onmessage = ({ data }) => pending.get(data.id)?.(data.failed ? undefined : data);
  }
  const id = ++sequence;
  return new Promise(resolve => {
    const timer = setTimeout(stopWorker, 20000);
    pending.set(id, result => {
      clearTimeout(timer);
      pending.delete(id);
      resolve(result);
    });
    try {
      worker!.postMessage({ id, url });
    } catch {
      stopWorker();
    }
  });
}

function locate(uri: string) {
  if (disabled || typeof window === "undefined" || typeof Worker === "undefined") return;
  const manifest = (window as Window & { __arenaModels?: Manifest }).__arenaModels;
  if (!manifest) return;
  const url = manifest.models[new URL(uri, window.location.href).pathname];
  if (url) return { script: manifest.worker, url };
}

function request({ script, url }: { script: string; url: string }) {
  return { start: performance.now(), result: decode(script, url) };
}

const staged = new Map<string, ReturnType<typeof request> & { owner: symbol }>();
// The parsed model cache owns repeat visits. A failed parse can still retry
// through takePack; only the speculative handoff is skipped.
const consumed = new Set<string>();

export function stagePacks(models: readonly unknown[]) {
  const owner = Symbol();
  for (const id of models) {
    // Metro web emits URL strings. Numeric native asset IDs use the normal loader.
    if (typeof id !== "string") continue;
    try {
      const pack = locate(id);
      if (!pack || consumed.has(pack.url) || staged.has(pack.url)) continue;
      staged.set(pack.url, { ...request(pack), owner });
    } catch { /* Worker unavailable: leave the normal GLB fallback intact. */ }
  }
  return () => {
    for (const [url, job] of staged) if (job.owner === owner) staged.delete(url);
  };
}

export function takePack(uri: string) {
  const pack = locate(uri);
  if (!pack) return;
  const job = staged.get(pack.url) ?? request(pack);
  staged.delete(pack.url);
  consumed.add(pack.url);
  return job;
}
