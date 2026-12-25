import { neighborPins, neighborLanes } from "./neighborPins";
import { blend, viewFor, type Angle, type View } from "./camera";
import { Marquee } from "./Marquee";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Impact, LaneEnvironment, Studio, oilLane, softDisc } from "./Atmosphere";
import { Platform } from "react-native";
import { useFrame } from "@react-three/fiber";
import * as T from "three";
import { deck, distance, hz, path, type Roll, type Shot } from "./game";
import { useModel } from "../ArenaLights";
import { useGraphicsQuality } from "../graphicsQuality";
import { LiteRoom } from "./LiteRoom";

const pinModel = require("../../assets/models/strike-zone-pin.glb") as number;
const ballModel = require("../../assets/models/strike-zone-ball.glb") as number;
const alleyModel = require("../../assets/models/strike-zone-alley.glb") as number;

const clamp = (x:number) => Math.min(1,Math.max(0,x));
const smooth = (x:number) => clamp(x)**2*(3-2*clamp(x));
const mix = T.MathUtils.lerp;
const pinShape = [[0,0],[.145,0],[.165,.025],[.19,.13],[.24,.34],[.24,.46],[.206,.59],
  [.136,.78],[.096,.92],[.095,1.05],[.115,1.16],[.164,1.27],[.168,1.36],[.14,1.44],[.09,1.495],[0,1.52]];
const profile = new T.SplineCurve(pinShape.map(([x,y])=>new T.Vector2(x,y))).getPoints(42);
const pinGeo = new T.LatheGeometry(profile,32);
const white = new T.MeshPhysicalMaterial({color:0xfffaf0,roughness:.2,clearcoat:1,clearcoatRoughness:.08});
const red = new T.MeshPhysicalMaterial({color:0xd31827,roughness:.24,clearcoat:.8,clearcoatRoughness:.1});
const gold = "#ffbc60";

const Pin = memo(function Pin({model}:{model?:T.Group|null}) {
  const sculpted=useMemo(()=>{
    if(!model) return null;
    const copy=model.clone(true);
    copy.traverse(o=>{
      const mesh=o as T.Mesh;
      if(!mesh.isMesh) return;
      const mats=Array.isArray(mesh.material)?mesh.material:[mesh.material];
      mesh.material=mats.map(m=>{
        const c=m.clone() as T.MeshPhysicalMaterial;
        c.envMapIntensity=1.25;
        if(c.map) c.map.anisotropy=8;
        return c;
      });
      if(mats.length===1) mesh.material=(mesh.material as T.Material[])[0];
      mesh.castShadow=true;
      mesh.receiveShadow=true;
    });
    return copy;
  },[model]);
  if(sculpted) return <primitive object={sculpted}/>;
  return <>
    <mesh geometry={pinGeo} material={white}/>
    {[.94,1.04].map(y=><mesh key={y} position-y={y} material={red}><cylinderGeometry args={[.101,.101,.055,32]}/></mesh>)}
  </>;
});

function Shadow({radius,texture}:{radius:number;texture:T.Texture}) {
  return <mesh rotation-x={-Math.PI/2} position-y={.007} scale={[radius*1.5,radius*1.75,1]} renderOrder={1}>
    <planeGeometry args={[2,2]}/>
    <meshBasicMaterial color="#160a14" map={texture} transparent opacity={.72} depthWrite={false}/>
  </mesh>;
}

// Key light that travels with the ball so its shadow stays crisp all the way down the lane.
function KeyLight({follow}:{follow:{current:T.Group|null}}) {
  const light=useRef<T.DirectionalLight>(null);
  const [target]=useState(()=>new T.Object3D());
  useFrame(()=>{
    if(!light.current) return;
    const z=Math.max(1,follow.current?.position.z??distance);
    light.current.position.set(-3.2,8,z+2.5);
    target.position.set(0,0,z-.5);
    target.updateMatrixWorld();
  });
  return <>
    <primitive object={target}/>
    <directionalLight ref={light} target={target} intensity={.9} color="#fff0dc" castShadow
      shadow-mapSize={[1024,1024]} shadow-bias={-.0004} shadow-normalBias={.02} shadow-radius={5}
      shadow-camera-left={-4.5} shadow-camera-right={4.5} shadow-camera-top={4.5} shadow-camera-bottom={-4.5}
      shadow-camera-near={1} shadow-camera-far={24}/>
  </>;
}

const Room = memo(function Room({alley,pin}:{alley:T.Group|null;pin:T.Group|null}){
  const batches=useMemo(()=>pin && alley && Platform.OS==="web" ? neighborPins(pin) : null,[pin,alley]);
  useEffect(()=>()=>batches?.dispose(),[batches]);
  const {low}=useGraphicsQuality();
  const [deckTarget]=useState(()=>{const o=new T.Object3D();o.position.set(0,0,1);o.updateMatrixWorld();return o;});
  // Data Saver: a plain procedural alley instead of the sculpted model, lights and neighbour pins.
  if(low) return <LiteRoom/>;
  if(!alley) return <LiteRoom/>;
  return <>
    <LaneEnvironment/>
    <color attach="background" args={["#08071a"]}/>
    <fog attach="fog" args={["#0d0a22",62,150]}/>
    <hemisphereLight intensity={.55} groundColor="#8a6258" color="#e8ecff"/>
    {/* Warm key over the pin deck: the pins read bright and throw soft shadows into the pit. */}
    <primitive object={deckTarget}/>
    <spotLight position={[-1.6,7.6,7.5]} target={deckTarget} angle={.5} penumbra={.75} intensity={260} distance={24} color="#fff0d8"
      castShadow shadow-mapSize={[1024,1024]} shadow-bias={-.0003} shadow-normalBias={.015} shadow-radius={4}/>
    <pointLight position={[0,3.2,-2.6]} color="#ffd9a8" intensity={10} distance={11}/>
    {[10,34,58].map(z=><pointLight key={z} position={[0,6.4,z]} color="#ffe2bc" intensity={40} distance={30}/>)}
    <pointLight position={[3.5,6.5,80]} color="#fff0e0" intensity={8} distance={20}/>
    {/* Cool neon wash from the side walls. */}
    <pointLight position={[-15.4,3.4,30]} color="#3f9bff" intensity={70} distance={34}/>
    <pointLight position={[15.4,3.4,30]} color="#a44dff" intensity={80} distance={34}/>
    {alley && <primitive object={alley}/>}
    {batches ? <primitive object={batches.group}/> : neighborLanes.map(n=><group key={n} position-x={n*6.25}>
      {deck.map((p,i)=><group key={i} position={[p.x,0,p.z]}><Pin model={pin}/></group>)}
    </group>)}
  </>;
});

export type SceneProps = {
  shot:Shot; rack:number[]; roll:Roll|null; replay:boolean; angle:Angle;
  color:string; onFinish:()=>void; onHit:()=>void;
};

export function Lane({shot,rack,roll,replay,angle,color,onFinish,onHit}:SceneProps){
  const transition=useRef<{angle:Angle; from:View; current:View; elapsed:number}|null>(null);
  const {high}=useGraphicsQuality();
  const ball=useRef<T.Group>(null);
  const shade=useRef<T.Group>(null);
  const pins=useRef<(T.Group|null)[]>([]);
  const clock=useRef({roll,time:0,hit:false,done:false});
  const guide=useMemo(()=>Array.from({length:36},(_,i)=>(i+1)/36),[]);
  const pin=useModel(pinModel);
  const ballModelGroup=useModel(ballModel);
  const alleySource=useModel(alleyModel);
  const alley=useMemo(()=>{
    if(!alleySource) return null;
    const copy=alleySource.clone(true);
    copy.traverse(o=>{
      const mesh=o as T.Mesh;
      if(!mesh.isMesh) return;
      const m=mesh.material as T.MeshPhysicalMaterial;
      m.envMapIntensity=1.1;
      if(m.map) m.map.anisotropy=12;
      mesh.castShadow=false;
      mesh.receiveShadow=true;
      if(m.name==="LaneWood"){
        oilLane(m);
        o.userData.noMirror=true;
      }
      if(m.name==="LaneInlay") o.userData.noMirror=true;
    });
    return copy;
  },[alleySource]);
  const sculptedBall=useMemo(()=>{
    if(!ballModelGroup) return null;
    const copy=ballModelGroup.clone(true);
    copy.traverse(o=>{
      const mesh=o as T.Mesh;
      if(!mesh.isMesh) return;
      const mats=(Array.isArray(mesh.material)?mesh.material:[mesh.material]).map(m=>m.clone());
      mesh.material=Array.isArray(mesh.material)?mats:mats[0];
      mesh.castShadow=true;
      mesh.receiveShadow=true;
    });
    return copy;
  },[ballModelGroup]);
  useEffect(()=>{
    sculptedBall?.traverse(o=>{
      const mesh=o as T.Mesh;
      if(!mesh.isMesh) return;
      for(const m of Array.isArray(mesh.material)?mesh.material:[mesh.material]){
        if(m.name==="BallShell"){
          const p=m as T.MeshPhysicalMaterial;
          p.color.set(color).multiplyScalar(2.1);
          p.envMapIntensity=1.7;
          p.iridescence=.16;
          p.metalness=.1;
          p.iridescenceIOR=1.45;
        }
      }
    });
  },[sculptedBall,color]);
  useFrame(({camera,size},dt)=>{
    if(!ball.current || !shade.current) return;
    if(clock.current.roll!==roll) clock.current={roll,time:0,hit:false,done:false};
    const state=clock.current;
    let x=shot.start,z=distance,y=.435,travel=0;
    if(roll){
      const slow=smooth((state.time-roll.impact+.28)/.25)*(1-smooth((state.time-roll.impact-.34)/.4));
      state.time+=Math.min(dt,.055)*(1-slow*(replay?.76:.48));
      const at=Math.min(state.time*hz,roll.samples.length-1);
      const i=Math.floor(at), a=roll.samples[i], b=roll.samples[Math.min(i+1,roll.samples.length-1)];
      x=mix(a.x,b.x,at-i); z=mix(a.z,b.z,at-i);
      travel=distance-z;
      if(a.gutter) y-=.28*smooth((Math.abs(x)-2.13)/.43);

      roll.pins.forEach((pin,k)=>{
        const obj=pins.current[pin.id];
        if(!obj) return;
        const age=pin.fall<0?0:Math.max(0,state.time-pin.fall);
        const tilt=Math.min(1,age/.23);
        const bounce=Math.abs(Math.sin(age*13.66))*Math.exp(-age*4);
        const px=mix(a.pins[k].x,b.pins[k].x,at-i), pz=mix(a.pins[k].z,b.pins[k].z,at-i);
        obj.position.set(px,pz< -5 ? -2 : 0,pz);
        obj.rotation.y=pin.angle+age*.65;
        const body=obj.children[0];
        body.rotation.x=tilt*Math.PI/2-bounce*.24;
        body.position.y=.22*tilt+.31*bounce;
        obj.visible=pz> -5.4;
      });
      if(!state.hit && state.time>=roll.contacts[0]) {state.hit=true;onHit();}
      if(!state.done && at===roll.samples.length-1) {state.done=true;onFinish();}
    } else {
      deck.forEach((p,i)=>{
        const obj=pins.current[i];
        if(!obj) return;
        obj.visible=rack.includes(i);
        obj.position.set(p.x,0,p.z);
        obj.rotation.y=0;
        obj.children[0].rotation.x=0;
        obj.children[0].position.y=0;
      });
    }
    ball.current.position.set(x,y,z);
    ball.current.rotation.x=-travel/.435;
    ball.current.visible=shade.current.visible=z> -5;
    shade.current.position.set(x,0,z);
    const desired=viewFor(angle,shot.start,x,z,replay);
    if(!transition.current || transition.current.angle!==angle){
      const prior=transition.current?.current??desired;
      transition.current={angle,from:prior,current:prior,elapsed:0};
    }
    const move=transition.current;
    move.elapsed+=dt;
    const view=move.current=move.elapsed<.32
      ? blend(move.from,desired,smooth(move.elapsed/.32)) : desired;
    const lens=camera as T.PerspectiveCamera;
    const fov=Math.max(view.fov,2*Math.atan(.38*size.height/size.width)*180/Math.PI);
    if(lens.fov!==fov){lens.fov=fov;lens.updateProjectionMatrix();}
    camera.position.set(view.x,view.y,view.z);
    camera.lookAt(view.tx,view.ty,view.tz);
  });
  const blob=useMemo(()=>softDisc(1.5),[]);
  useEffect(()=>()=>blob.dispose(),[blob]);
  return <>
    <Room alley={alley} pin={pin}/>
    <KeyLight follow={ball}/>
    <Impact roll={roll} time={()=>clock.current.time}/>
    {Platform.OS==="web" && high && <Studio moving={!!roll}/>}
    <Marquee roll={roll} replay={replay} time={()=>clock.current.time}/>
    {deck.map((p,i)=><group key={i} ref={obj=>{pins.current[i]=obj;}} position={[p.x,0,p.z]}>
      <group><Pin model={pin}/></group><Shadow radius={.27} texture={blob}/>
    </group>)}
    {!roll && guide.map(t=><mesh key={t} position={[path(shot,t),.035,distance*(1-t)]} scale={[1,.45,1]}>
      <sphereGeometry args={[.05+t*.05,12,8]}/><meshBasicMaterial color={Math.abs(path(shot,t))>2.14?"#ff413b":"#5a2ee8"} transparent opacity={.85}/>
    </mesh>)}
    <group ref={shade}><Shadow radius={.4} texture={blob}/></group>
    <group ref={ball}>
      {sculptedBall ? <primitive object={sculptedBall}/> : <>
      <mesh><sphereGeometry args={[.435,48,32]}/><meshPhysicalMaterial color={color} roughness={.21} clearcoat={1} metalness={.16}/></mesh>
      {[-1,1].map(s=><group key={s} rotation={[.45,.57,0]}>
        <mesh position-z={s*.15}>
          <torusGeometry args={[Math.sqrt(.435**2-.15**2),.006,8,80]}/>
          <meshStandardMaterial color={gold}/>
        </mesh>
      </group>)}
      {[[-.12,.19],[.04,.22],[.03,.015]].map(([x,y],i)=><mesh key={i} position={[x,y,Math.sqrt(.42**2-x*x-y*y)]}>
        <sphereGeometry args={[i===2?.062:.047,16,12]}/><meshStandardMaterial color="#100c1a"/>
      </mesh>)}
      </>}
    </group>
  </>;
}
