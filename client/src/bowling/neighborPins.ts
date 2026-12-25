import * as T from "three";
import { deck } from "./game";

export const neighborLanes = [-2, -1, 1, 2];

// Keep the active rack independent. Batch the identical, stationary pins one
// lane at a time so Three can still cull lanes outside the camera frustum.
export function neighborPins(model: T.Group) {
  const meshes: T.Mesh[] = [];
  model.updateWorldMatrix(true, true);
  model.traverseVisible(o => {
    if ((o as T.Mesh).isMesh) meshes.push(o as T.Mesh);
  });
  const source = meshes[0];
  if (meshes.length !== 1 || Array.isArray(source.material) || source.material.transparent ||
      source.morphTargetInfluences || (source as T.SkinnedMesh).isSkinnedMesh ||
      source.matrixWorld.determinant() <= 0) return null;

  const material = source.material.clone() as T.MeshPhysicalMaterial;
  material.envMapIntensity = 1.25;
  if (material.map) material.map.anisotropy = 8;
  const group = new T.Group();
  const batches = neighborLanes.map(lane => {
    const batch = new T.InstancedMesh(source.geometry, material, deck.length);
    batch.position.x = lane * 6.25;
    batch.castShadow = batch.receiveShadow = true;
    const matrix = new T.Matrix4();
    deck.forEach(({ x, z }, i) => {
      batch.setMatrixAt(i, matrix.makeTranslation(x, 0, z).multiply(source.matrixWorld));
    });
    batch.computeBoundingSphere();
    group.add(batch);
    return batch;
  });
  return { group, dispose() {
    batches.forEach(batch => batch.dispose());
    material.dispose(); // The pin model still owns the geometry and maps.
  } };
}
