import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { takePack } from "./packRequests.ts";

// Preserve the ordinary GLB path on native, missing packs or worker failures.
export async function loadPackedModel(uri: string): Promise<GLTF | undefined> {
  try {
    const job = takePack(uri);
    if (!job) return;
    const { start } = job;
    const result = await job.result;
    if (!result) return;
    const loader = new GLTFLoader();
    // Retain GLTFLoader's sampler, color-space, mipmap and texture-cache logic.
    loader.register(parser => ({
      name: "ArenaLosslessTextures",
      loadTexture(index) {
        const source = parser.json.textures[index].source;
        const image = result.images[source];
        if (!image) return null;
        const raw = Object.assign(new THREE.Loader(), {
          isKTX2Loader: true,
          parse(_: ArrayBuffer, done: (texture: THREE.Texture) => void) {
            const texture = new THREE.DataTexture(image.pixels, image.width, image.height);
            texture.needsUpdate = true;
            done(texture);
          },
        });
        return parser.loadTextureImage(index, source, raw);
      },
    }));
    const model = await loader.parseAsync(result.glb, "");
    window.dispatchEvent?.(new CustomEvent("arena:model", {
      detail: { start, bytes: result.transfer, ms: result.unpackMs },
    }));
    return model;
  } catch {
    return undefined;
  }
}
