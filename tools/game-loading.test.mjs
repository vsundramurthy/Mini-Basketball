import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const ts = createRequire(new URL("../client/package.json", import.meta.url))("typescript");

function load(name, modules, globals = {}) {
  const source = readFileSync(new URL("../client/src/" + name, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    fileName: name,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports, ...globals,
    require(path) {
      if (path.startsWith("../assets/")) return { __esModule: true, default: path };
      assert.ok(path in modules, path);
      return modules[path];
    },
  });
  return exports;
}

test("tile previews warm code only and leave model downloads to GameGate", async () => {
  const events = {}, code = [];
  let timer;
  const game = load("preloadGames.ts", {
    "react-native": { Platform: { OS: "web" } },
    "./gameScreens": { warmGameCode: key => code.push(key) },
    "./graphicsQuality": { isLowQualityMode: () => false },
  }, {
    window: {}, navigator: {},
    document: { addEventListener: (name, fn) => { events[name] = fn; } },
    setTimeout: fn => { timer = fn; },
    clearTimeout: () => { timer = undefined; },
  });
  game.installGamePreloading();
  const target = { closest: () => ({ id: "arena-tile-bullseye" }) };
  events.pointermove({ target, pointerType: "mouse" });
  timer();
  events.pointerleave();
  events.focusin({ target });
  timer();
  events.pointerdown({ target, pointerType: "touch" });
  events.touchstart?.({ target });
  await new Promise(setImmediate);
  assert.deepEqual(code, ["bullseye", "bullseye"]);
  events.click({ target });
  assert.equal(timer, undefined);
  assert.equal(code.length, 2);
});

test("Data Saver caps resolution and shadows, then restores game settings", () => {
  let low = false;
  const { Canvas } = load("ArenaCanvas.tsx", {
    "react/jsx-runtime": { jsx: (_, props) => props },
    "@react-three/fiber": { Canvas: "canvas" },
    "./graphicsQuality": { useGraphicsQuality: () => ({ low }) },
  });
  const props = { dpr: [1, 2], shadows: "percentage" };
  assert.equal(Canvas(props).shadows, "percentage");
  low = true;
  assert.equal(Canvas(props).dpr, 1);
  assert.equal(Canvas({ ...props, dpr: 0.66 }).dpr, 0.66);
  assert.equal(Canvas(props).shadows, false);
  low = false;
  assert.equal(Canvas(props).dpr, props.dpr);
  assert.equal(Canvas(props).shadows, "percentage");
});

test("music checks steady playback four times per second and stops when muted", () => {
  let now = 0, delay, tick, volume = 1, sync, cleanup, count = 0;
  const events = {};
  const { LobbyMusic } = load("LobbyMusic.tsx", {
    "./graphicsQuality": { isLowQualityMode: () => false, subscribeGraphicsQuality: () => () => {} },
    react: { useRef: current => ({ current }), useEffect: effect => { cleanup = effect(); } },
    "expo-asset": { Asset: { fromModule: uri => ({ uri }) } },
    "react-native": { Platform: { OS: "web" } },
    "./audioSettings": {
      getMusicVolume: () => volume,
      subscribeAudioSettings: callback => { sync = callback; return () => {}; },
    },
  }, {
    window: { addEventListener: (name, fn) => { events[name] = fn; }, removeEventListener() {} },
    performance: { now: () => now },
    Audio: class {
      constructor() { count++; }
      paused = true;
      async play() { this.paused = false; }
      pause() { this.paused = true; }
      removeAttribute() {}
    },
    setTimeout(fn, ms) { tick = fn; delay = ms; return 1; },
    clearTimeout() { tick = undefined; },
  });
  LobbyMusic();
  assert.equal(count, 0);
  events.click();
  tick();
  assert.equal(delay, 32);
  now = 1000;
  tick();
  assert.equal(delay, 250);
  volume = 0;
  sync();
  assert.equal(tick, undefined);
  volume = 1;
  sync();
  assert.equal(count, 1);
  cleanup();
  assert.equal(tick, undefined);
});

test("scene readiness waits for assets and stable rendered frames, and stops on exit", () => {
  let start, check, cleanup, meshes = 0, ready = 0, lost = false;
  const wrapper = { style: { opacity: "0" } };
  const gl = {
    domElement: { parentElement: { parentElement: wrapper } },
    info: { render: { frame: 0 } },
    getContext: () => ({ isContextLost: () => lost }),
  };
  const scene = { traverse(fn) { for (let i = 0; i < meshes; i++) fn({ isMesh: true }); } };
  const gate = {
    whenAssetsReady(fn) { start = fn; return () => { start = null; }; },
    sceneReady() { ready++; },
  };
  const { WarmShaders } = load("warmShaders.tsx", {
    "./LowDetail": { LowDetail: () => null },
    "react/jsx-runtime": { jsx: () => null },
    react: { useContext: () => gate, useEffect: fn => { cleanup = fn(); } },
    "@react-three/fiber": { useFrame: () => {}, useThree: fn => fn({ gl, scene }) },
    "./gameGateContext": { GameGateContext: {} },
  }, {
    requestAnimationFrame(fn) { check = fn; return 1; },
    cancelAnimationFrame() { check = null; },
  });
  WarmShaders();
  assert.equal(check, undefined);
  start();
  const draw = () => { gl.info.render.frame++; check(); };
  draw();
  meshes = 1;
  draw();
  check();
  meshes = 24;
  draw();
  lost = true;
  draw();
  assert.equal(ready, 0);
  assert.equal(wrapper.style.opacity, "0");
  lost = false;
  draw();
  assert.equal(ready, 1);
  assert.equal(wrapper.style.opacity, "1");
  cleanup();
  WarmShaders();
  start();
  const stale = check;
  cleanup();
  stale();
  assert.equal(check, null);
  assert.equal(ready, 1);
});

test("only the Galaxy boss and bowling alley wait for play, never the ball or pins", () => {
  const { GAME_ASSETS } = load("gameAssets.ts", {});
  const deferred = Object.values(GAME_ASSETS).flatMap(game => game.deferred ?? []);
  assert.deepEqual(deferred.map(asset => asset.default.split("/").pop()).sort(),
    ["galaxy-boss.glb", "strike-zone-alley.glb"]);
  for (const game of Object.values(GAME_ASSETS)) {
    for (const model of game.models) assert(!deferred.some(asset => asset.default === model.default));
  }
  assert.equal(GAME_ASSETS.cricket.sceneOnDemand, true);
});

test("worker failure and missing packs fall back to the original model", async () => {
  let attempts = 0;
  class Worker {
    postMessage({ id }) {
      attempts++;
      this.onmessage({ data: { id, failed: true } });
    }
  }
  const requests = load("packRequests.ts", {}, {
    Worker, URL, performance, setTimeout, clearTimeout,
    window: {
      location: { href: "http://localhost/" },
      __arenaModels: { worker: "/worker.mjs", models: { "/full.glb": "/full.bin" } },
    },
  });
  const { loadPackedModel } = load("packedModels.ts", {
    three: {},
    "three/examples/jsm/loaders/GLTFLoader.js": {},
    "./packRequests.ts": requests,
  });
  assert.equal(await loadPackedModel("/low.glb"), undefined);
  assert.equal(attempts, 0);
  assert.equal(await loadPackedModel("/full.glb"), undefined);
  assert.equal(attempts, 1);
});

test("all eight game selections hand off each essential pack once, never deferred packs", async () => {
  const { GAME_ASSETS } = load("gameAssets.ts", {});
  for (const game of Object.values(GAME_ASSETS)) {
    const paths = Array.from(game.models, id => "/" + id.default.split("/").pop());
    const posted = [];
    class Worker {
      postMessage({ id, url }) {
        posted.push(url);
        this.onmessage({ data: { id, url } });
      }
    }
    const { stagePacks, takePack } = load("packRequests.ts", {}, {
      Worker, URL, performance, setTimeout, clearTimeout,
      window: { location: { href: "https://example.org/" }, __arenaModels: {
        worker: "/worker.mjs", models: Object.fromEntries(paths.map(path => [path, path + ".bin"])),
      } },
    });
    const cancel = stagePacks([...paths, paths[0], 42, "/unknown.glb"]);
    assert.deepEqual(posted, paths.map(path => path + ".bin"));
    for (const path of paths) assert.equal((await takePack(path).result).url, path + ".bin");
    cancel();
    stagePacks(paths)();
    assert.equal(posted.length, paths.length);
  }
});

test("neighbor racks preserve every transform and share the original geometry", () => {
  const T = createRequire(new URL("../client/package.json", import.meta.url))("three");
  const game = load("bowling/game.ts", {});
  const { neighborPins } = load("bowling/neighborPins.ts", {three: T, "./game": game});
  const pin = new T.Group();
  const mesh = new T.Mesh(new T.BoxGeometry(), new T.MeshPhysicalMaterial());
  mesh.position.y = 0.25;
  mesh.rotation.x = 0.4;
  pin.add(mesh);
  const result = neighborPins(pin);
  assert.equal(result.group.children.length, 4);
  result.group.children.forEach((batch, lane) => {
    assert.equal(batch.position.x, [-2,-1,1,2][lane] * 6.25);
    assert.equal(batch.geometry, mesh.geometry);
    assert.equal(batch.count, 10);
    assert(batch.receiveShadow && batch.castShadow);
    game.deck.forEach(({x,z}, i) => {
      const actual = new T.Matrix4();
      batch.getMatrixAt(i, actual);
      const expected = new T.Matrix4().makeTranslation(x, 0, z).multiply(mesh.matrixWorld);
      actual.elements.forEach((n, j) => assert(Math.abs(n - expected.elements[j]) < 1e-6));
    });
  });
  result.dispose();
  mesh.material.transparent = true;
  assert.equal(neighborPins(pin), null);
});

test("abandoned worker requests cannot replace a retry or retain a stale model", async () => {
  const pending = [];
  class Worker {
    postMessage({ id }) {
      pending.push(() => this.onmessage({ data: { id } }));
    }
  }
  const { stagePacks, takePack } = load("packRequests.ts", {}, {
    Worker, URL, performance, setTimeout, clearTimeout,
    window: { location: { href: "https://example.org/" }, __arenaModels: {
      worker: "/worker.mjs", models: { "/pin.glb": "/pin.bin" },
    } },
  });
  const cancel = stagePacks(["/pin.glb"]);
  cancel();
  const retry = stagePacks(["/pin.glb"]);
  cancel();
  const job = takePack("/pin.glb");
  assert.equal(pending.length, 2);
  pending[1]();
  pending[0]();
  assert.equal((await job.result).id, 2);
  retry();
});
