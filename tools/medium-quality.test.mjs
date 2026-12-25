import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";

// Medium quality: its asset copies, and that High keeps the post-processing Medium and Low drop.
const CLIENT = new URL("../client/", import.meta.url);
const read = (path) => readFileSync(new URL(path, CLIENT), "utf8");
const size = (path) => statSync(new URL(path, CLIENT)).size;
const names = (file, folder) =>
  [...read(file).matchAll(new RegExp('models/([\\w-]+)\\.glb"\\) as number, require\\("\\.\\./assets/models/' + folder + '/([\\w-]+)\\.glb', "g"))];

test("every medium model sits between the full model and the Low copy", () => {
  const medium = names("src/mediumModels.ts", "medium");
  const low = new Set(names("src/lowModels.ts", "low").map((pair) => pair[1]));
  assert.ok(medium.length >= 30);
  for (const [, full, copy] of medium) {
    assert.equal(copy, full);
    const bytes = size("assets/models/medium/" + full + ".glb");
    assert.ok(bytes <= size("assets/models/" + full + ".glb"), full);
    if (low.has(full)) assert.ok(bytes >= size("assets/models/low/" + full + ".glb"), full);
  }
});

test("every model a game waits for has a Medium copy unless it is tiny", () => {
  const wanted = new Set([...read("src/gameAssets.ts").matchAll(/models\/([\w-]+)\.glb/g)].map((m) => m[1]));
  const have = new Set(names("src/mediumModels.ts", "medium").map((pair) => pair[1]));
  for (const name of wanted) assert.ok(have.has(name) || size("assets/models/" + name + ".glb") < 150_000, name);
});

test("medium artwork and textures are smaller than the originals", () => {
  for (const [full, copy] of [
    ["winter/night-backdrop.webp"], ["winter/title.webp"], ["winter/snow-beam.webp"],
    ["arena/fast-hoops.webp"], ["arena/hyper-puck.webp"],
    ["cricket/outfield.jpg"], ["cricket/pitch.png", "cricket/medium/pitch.webp"], ["galaxy/space.jpg"],
  ]) {
    const [folder, file] = full.split("/");
    assert.ok(size("assets/" + (copy ?? folder + "/medium/" + file)) < size("assets/" + full), full);
  }
});

test("post-processing and mirrors run in High only", () => {
  for (const [file, gate] of [
    ["src/CourtWorld.tsx", "{high ? <ArenaPostFx /> : null}"],
    ["src/cricket/World.tsx", "{high?<Effects/>:null}"],
    ["src/BullseyeStage.web.tsx", "{high ? <BullseyeBloom /> : null}"],
    ["src/TurboStage.web.tsx", "{high ? <TurboEffects /> : null}"],
    ["src/hyperpuck/Stage.web.tsx", "{high ? <Bloom /> : null}"],
    ["src/bowling/Lane.tsx", 'Platform.OS==="web" && high && <Studio moving={!!roll}/>'],
    ["src/GalaxyWorld.tsx", "if (!high) return;"],
  ]) assert.ok(read(file).includes(gate), file);
});
