// Lighting atmosphere for the alley: studio environment, oiled-lane mirror, neon bloom and pin-impact sparks.
import { useLayoutEffect, useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as T from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import type { Roll } from "./game";

// A boutique-alley light box: warm ceiling troughs, cyan and violet neon walls and the lit masking wall.
function alleyEnvironment() {
  const scene = new T.Scene();
  const geometry = new T.BoxGeometry(1, 1, 1);
  const materials: T.Material[] = [];
  const add = (color: string, power: number, at: [number, number, number], size: [number, number, number]) => {
    const material = new T.MeshBasicMaterial({ color: new T.Color(color).multiplyScalar(power), side: T.BackSide });
    materials.push(material);
    const mesh = new T.Mesh(geometry, material);
    mesh.position.set(...at);
    mesh.scale.set(...size);
    scene.add(mesh);
  };
  add("#1b1630", 1, [0, 2, 0], [24, 12, 40]);
  for (const x of [-6, 0, 6]) for (const z of [-12, -4, 4, 12]) add("#ffe4bd", 7, [x, 7.4, z], [2.6, 0.15, 0.7]);
  add("#38d9ff", 4, [-11.5, 4.6, 0], [0.15, 0.3, 34]);
  add("#9b4dff", 4.5, [11.5, 4.6, 0], [0.15, 0.3, 34]);
  add("#ffae55", 2.2, [-11.5, 0.2, 0], [0.15, 0.25, 34]);
  add("#ffae55", 2.2, [11.5, 0.2, 0], [0.15, 0.25, 34]);
  add("#7ab8ff", 2.6, [0, 2.6, -19.5], [14, 1.8, 0.15]);
  add("#ff4fa8", 2, [0, 5.6, -19.5], [10, 0.4, 0.15]);
  add("#fff1dc", 2.4, [-7, 4, 16], [1.4, 3.4, 0.15]);
  add("#cfe2ff", 1.6, [8, 3, 16], [1, 2.4, 0.15]);
  return { scene, dispose: () => { geometry.dispose(); materials.forEach(m => m.dispose()); } };
}

export function LaneEnvironment() {
  const gl = useThree(state => state.gl);
  const scene = useThree(state => state.scene);
  useEffect(() => {
    let target: T.WebGLRenderTarget | null = null;
    const prevTone = gl.toneMapping, prevExposure = gl.toneMappingExposure;
    gl.toneMapping = T.ACESFilmicToneMapping;
    gl.toneMappingExposure = 0.98;
    try {
      const generator = new T.PMREMGenerator(gl);
      const room = alleyEnvironment();
      target = generator.fromScene(room.scene, 0.025);
      scene.environment = target.texture;
      scene.environmentIntensity = 0.7;
      room.dispose();
      generator.dispose();
    } catch {
      // Reflections are optional on devices without float render targets.
    }
    return () => {
      scene.environment = null;
      target?.dispose();
      gl.toneMapping = prevTone;
      gl.toneMappingExposure = prevExposure;
    };
  }, [gl, scene]);
  return null;
}

// Shared by the lane shader and the mirror pass that feeds it.
export const laneMirror = {
  map: { value: null as T.Texture | null },
  matrix: { value: new T.Matrix4() },
  strength: { value: 0 },
};

/**
 * Turns the baked maple boards into a conditioned lane: glassy oil through the heads and mid-lane,
 * a drier, warmer backend, inlaid splice tone changes and a live mirror of everything above it.
 */
export function oilLane(material: T.MeshPhysicalMaterial) {
  material.envMapIntensity = 0.2;
  material.clearcoat = 1;
  material.clearcoatRoughness = 0.07;
  material.clearcoat = 0.7;
  material.roughness = 1;
  for (const map of [material.map, material.normalMap, material.roughnessMap]) if (map) map.anisotropy = 16;
  material.onBeforeCompile = shader => {
    shader.uniforms.mirrorMap = laneMirror.map;
    shader.uniforms.mirrorMatrix = laneMirror.matrix;
    shader.uniforms.mirrorStrength = laneMirror.strength;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vLane;")
      .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvLane=(modelMatrix*vec4(transformed,1.)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", [
        "#include <common>",
        "varying vec3 vLane;",
        "uniform sampler2D mirrorMap;",
        "uniform mat4 mirrorMatrix;",
        "uniform float mirrorStrength;",
        "float laneOil(){ return smoothstep(9.,30.,vLane.z)*(1.-smoothstep(72.4,73.,vLane.z)); }",
      ].join("\n"))
      .replace("#include <map_fragment>", [
        "#include <map_fragment>",
        // Pine backend and mid-lane run deeper and redder than the maple heads and pin deck.
        "float pine=smoothstep(2.6,3.4,vLane.z)*(1.-smoothstep(56.5,57.,vLane.z));",
        "diffuseColor.rgb*=mix(vec3(1.),vec3(.86,.72,.58),pine);",
        "float home=1.-smoothstep(3.05,3.2,abs(vLane.x));",
        "diffuseColor.rgb*=mix(vec3(.55,.5,.62),vec3(1.),home);",
      ].join("\n"))
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor=clamp(roughnessFactor*mix(2.3,1.,laneOil()),.07,1.);")
      .replace("#include <opaque_fragment>", [
        "if(mirrorStrength>0.){",
        "  vec4 projected=mirrorMatrix*vec4(vLane,1.);",
        "  vec2 at=projected.xy/projected.w;",
        "  float oil=laneOil();",
        "  float lod=mix(3.4,.4,oil);",
        "  float spread=mix(.012,.0045,oil);",
        // The grain nudges the reflection so it reads as boards, not glass.
        "  at.x+=(normal.x)*.006;",
        "  vec3 mirrored=vec3(0.); float total=0.;",
        "  for(int i=-4;i<=4;i++){",
        "    float k=float(i); float w=exp(-k*k/7.);",
        "    mirrored+=textureLod(mirrorMap,at+vec2(k*spread*.12,k*spread),lod).rgb*w; total+=w;",
        "  }",
        "  mirrored/=total;",
        "  float facing=clamp(dot(normalize(vViewPosition),normalize(vNormal)),0.,1.);",
        "  float fresnel=.045+.955*pow(1.-facing,5.);",
        "  float amount=clamp(fresnel*mix(.45,.95,oil)*mirrorStrength,0.,.46);",
        "  outgoingLight=outgoingLight*(1.-amount*.3)+mirrored*vec3(1.,.9,.78)*amount;",
        "}",
        "#include <opaque_fragment>",
      ].join("\n"));
  };
  material.customProgramCacheKey = () => "strike-oiled-lane";
  material.needsUpdate = true;
}

/** Renders the mirrored scene for the lane, then the frame with a selective neon bloom. */
export function Studio({ moving }: { moving: boolean }) {
  const gl = useThree(state => state.gl);
  const scene = useThree(state => state.scene);
  const camera = useThree(state => state.camera) as T.PerspectiveCamera;
  const size = useThree(state => state.size);
  const dpr = useThree(state => state.viewport.dpr);

  const rig = useMemo(() => {
    const mirror = new T.WebGLRenderTarget(4, 4, {
      type: T.HalfFloatType, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter,
    });
    const frame = new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, samples: 4 });
    const composer = new EffectComposer(gl, frame);
    composer.addPass(new RenderPass(scene, camera));
    // Threshold above paper white, so only neon, lamps and hard glints bloom.
    const bloom = new UnrealBloomPass(new T.Vector2(4, 4), 0.38, 0.45, 1.2);
    composer.addPass(bloom);
    const output = new OutputPass();
    composer.addPass(output);
    return { mirror, composer, bloom, output, frame, virtual: new T.PerspectiveCamera() };
  }, [gl, scene, camera]);

  useEffect(() => () => {
    laneMirror.map.value = null;
    laneMirror.strength.value = 0;
    rig.mirror.dispose();
    rig.bloom.dispose();
    rig.output.dispose();
    rig.composer.dispose();
    rig.frame.dispose();
  }, [rig]);

  useEffect(() => {
    rig.composer.setPixelRatio(dpr);
    rig.composer.setSize(size.width, size.height);
    const scale = Math.min(1, 1100 / (size.width * dpr)) * dpr;
    rig.mirror.setSize(Math.max(4, Math.round(size.width * scale)), Math.max(4, Math.round(size.height * scale)));
  }, [rig, size, dpr]);

  // Ball, rack and lights are stationary between rolls. A Lane commit
  // (aim, rack, model attachment, replay, etc.) invalidates both maps.
  // Allow an extra frame for the tracking light to follow the ball.
  const dirty = useRef(2);
  useLayoutEffect(() => { dirty.current = 2; });
  useEffect(() => {
    const refresh = () => { dirty.current = 2; };
    gl.domElement.addEventListener("webglcontextrestored", refresh);
    return () => gl.domElement.removeEventListener("webglcontextrestored", refresh);
  }, [gl]);

  const scratch = useMemo(() => ({
    plane: new T.Plane(), clip: new T.Vector4(), q: new T.Vector4(), forward: new T.Vector3(),
    normal: new T.Vector3(0, 1, 0), origin: new T.Vector3(0, 0.012, 0), hidden: [] as T.Object3D[],
  }), []);

  useFrame(() => {
    const { virtual, mirror } = rig;
    camera.updateMatrixWorld();
    camera.getWorldDirection(scratch.forward);
    virtual.position.set(camera.position.x, -camera.position.y, camera.position.z);
    virtual.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    virtual.up.y *= -1;
    virtual.lookAt(
      camera.position.x + scratch.forward.x, -(camera.position.y + scratch.forward.y), camera.position.z + scratch.forward.z);
    virtual.far = camera.far;
    virtual.updateMatrixWorld();
    virtual.projectionMatrix.copy(camera.projectionMatrix);
    laneMirror.matrix.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(virtual.projectionMatrix).multiply(virtual.matrixWorldInverse);
    // Oblique near plane: nothing below the boards may appear in their reflection.
    scratch.plane.setFromNormalAndCoplanarPoint(scratch.normal, scratch.origin).applyMatrix4(virtual.matrixWorldInverse);
    const { clip, q, plane } = scratch;
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const m = virtual.projectionMatrix.elements;
    q.set((Math.sign(clip.x) + m[8]) / m[0], (Math.sign(clip.y) + m[9]) / m[5], -1, (1 + m[10]) / m[14]);
    clip.multiplyScalar(2 / clip.dot(q));
    m[2] = clip.x; m[6] = clip.y; m[10] = clip.z + 1; m[14] = clip.w;

    scratch.hidden.length = 0;
    scene.traverse(o => { if (o.userData.noMirror && o.visible) scratch.hidden.push(o); });
    scratch.hidden.forEach(o => { o.visible = false; });
    const shadows = gl.shadowMap.autoUpdate;
    const target = gl.getRenderTarget();
    try {
      gl.shadowMap.autoUpdate = false;
      laneMirror.strength.value = 0;
      laneMirror.map.value = null;
      gl.setRenderTarget(mirror);
      if (!gl.autoClear) gl.clear();
      gl.render(scene, virtual);
    } finally {
      gl.setRenderTarget(target);
      gl.shadowMap.autoUpdate = shadows;
      scratch.hidden.forEach(o => { o.visible = true; });
      laneMirror.map.value = mirror.texture;
      laneMirror.strength.value = 1;
    }
    try {
      if (!moving && dirty.current === 0) gl.shadowMap.autoUpdate = false;
      rig.composer.render();
      if (dirty.current > 0) dirty.current--;
    } finally {
      gl.shadowMap.autoUpdate = shadows;
    }
  }, 1);
  return null;
}

export function softDisc(power = 2) {
  const size = 96, pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const d = Math.min(1, Math.hypot(x - size / 2 + 0.5, y - size / 2 + 0.5) / (size / 2));
    pixels.set([255, 255, 255, Math.round(255 * (1 - d) ** power)], (y * size + x) * 4);
  }
  const texture = new T.DataTexture(pixels, size, size);
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const SPARKS = 360;

/** Maple dust and sparks off the first pin contact; strikes add a gold and neon shower with a light catch. */
export function Impact({ roll, time }: { roll: Roll | null; time: () => number }) {
  const sprite = useMemo(() => softDisc(1.6), []);
  const points = useRef<T.Points>(null);
  const flash = useRef<T.PointLight>(null);
  const data = useMemo(() => {
    let seed = 41;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const velocity = Array.from({ length: SPARKS }, () => {
      const a = random() * Math.PI * 2, r = 0.4 + random() * 3.2;
      return [Math.cos(a) * r, 1 + random() * 5.2, Math.sin(a) * r * 0.7 - 0.6, 0.55 + random() * 0.85, random()];
    });
    const geometry = new T.BufferGeometry();
    geometry.setAttribute("position", new T.BufferAttribute(new Float32Array(SPARKS * 3), 3));
    geometry.setAttribute("color", new T.BufferAttribute(new Float32Array(SPARKS * 3), 3));
    return { velocity, geometry };
  }, []);
  useEffect(() => () => { data.geometry.dispose(); sprite.dispose(); }, [data, sprite]);
  useFrame(() => {
    const cloud = points.current, light = flash.current;
    if (!cloud || !light) return;
    const t = roll && roll.contacts.length ? time() - roll.contacts[0] : -1;
    if (!roll || t < 0 || t > 1.6) { cloud.visible = false; light.intensity = 0; return; }
    const down = roll.pins.length - roll.left.length;
    const strike = down === 10, spare = !strike && !roll.left.length;
    const count = strike ? SPARKS : spare ? 200 : Math.min(120, 24 + down * 12);
    const palette = [[1, 0.72, 0.22], [0.2, 0.85, 1], [1, 0.28, 0.7], [1, 0.95, 0.8]];
    const position = data.geometry.getAttribute("position") as T.BufferAttribute;
    const color = data.geometry.getAttribute("color") as T.BufferAttribute;
    for (let i = 0; i < count; i++) {
      const [vx, vy, vz, life, tint] = data.velocity[i];
      const age = Math.min(t, life), drag = (1 - Math.exp(-2.2 * age)) / 2.2;
      position.setXYZ(i, vx * drag, Math.max(0.03, 0.8 + vy * drag - 1.9 * age * age), 1 + vz * drag);
      const fade = Math.max(0, 1 - t / life) * (strike || spare ? 3.2 : 1.1);
      const base = strike || spare ? palette[Math.floor(tint * 4)] : palette[3];
      color.setXYZ(i, base[0] * fade, base[1] * fade, base[2] * fade);
    }
    data.geometry.setDrawRange(0, count);
    position.needsUpdate = color.needsUpdate = true;
    cloud.visible = true;
    light.intensity = (strike ? 90 : spare ? 45 : 0) * Math.exp(-t * 3.4) * Math.min(1, t * 14);
  });
  return <>
    <points ref={points} geometry={data.geometry} visible={false} frustumCulled={false}>
      <pointsMaterial map={sprite} size={0.11} vertexColors transparent depthWrite={false} blending={T.AdditiveBlending} />
    </points>
    <pointLight ref={flash} position={[0, 2.6, 2.2]} color="#ffdca0" intensity={0} distance={16} />
  </>;
}
