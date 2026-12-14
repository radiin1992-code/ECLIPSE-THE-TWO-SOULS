import { Engine, Scene, Vector3, Color3, Color4, HemisphericLight, DirectionalLight, ShadowGenerator, MeshBuilder, StandardMaterial, PBRMaterial, ArcRotateCamera, TransformNode, GlowLayer, ParticleSystem, Texture, CubeTexture, Animation, EasingFunction, SineEase } from "@babylonjs/core";
import { createClient } from "@supabase/supabase-js";
import "./style.css";

type Soul="light"|"shadow";
type NetMessage={type:string;[key:string]:any};
const $=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
const runtimeEnv=(import.meta as any).env||{};
const cloudDeviceKey=localStorage.getItem("eclipse-device-key")||Array.from(crypto.getRandomValues(new Uint8Array(32))).map(v=>v.toString(16).padStart(2,"0")).join("");
localStorage.setItem("eclipse-device-key",cloudDeviceKey);
const cloudSave=runtimeEnv.VITE_SUPABASE_URL&&runtimeEnv.VITE_SUPABASE_PUBLISHABLE_KEY?createClient(runtimeEnv.VITE_SUPABASE_URL,runtimeEnv.VITE_SUPABASE_PUBLISHABLE_KEY,{global:{headers:{"x-eclipse-device":cloudDeviceKey}}}):null;
let cloudSaveTimer=0;
const landing=$("landing"),lobby=$("lobby"),hud=$("game-hud"),canvas=$("world") as HTMLCanvasElement;
let selectedSoul:Soul="light",socket:WebSocket|null=null,roomCode="",selfId="",isPlaying=false,paused=false;
let scene:Scene,engine:Engine,camera:ArcRotateCamera,player:TransformNode,remote:TransformNode|null=null,remoteId="",remoteSoul:Soul="shadow",gateRing:TransformNode|null=null,gateMaterial:PBRMaterial|null=null,relicNodes=new Map<string,TransformNode>(),bloomNodes=new Map<string,TransformNode>();
let guardian:TransformNode|null=null,bossHP=120,bossAwake=false,bossDefeated=false,playerHP=100,chapterThreeEntered=false,skybridgeAwakened=false,skybridgeRoot:TransformNode|null=null;
let move={x:0,z:0},keys=new Set<string>(),lastSend=0,toastTimer=0,verticalVelocity=0,abilityReadyAt=0,interactReadyAt=0,gateDiscovered=localStorage.getItem("eclipse-gate-found")==="yes",gateAwakened=localStorage.getItem("eclipse-gate-awakened")==="yes",chapterEntered=false,lastChapterAttempt=0,xp=Number(localStorage.getItem("eclipse-xp")||0);
const remotes=new Map<string,TransformNode>();
const remoteTargets=new Map<string,{position:Vector3;rotation:number}>();
const relicPositions:Record<string,Vector3>={dawn:new Vector3(-13,0,-8),dusk:new Vector3(13,0,-15),void:new Vector3(0,0,-36)};
const collectedRelics=new Set<string>();
const bloomPositions:Record<string,Vector3>={silver:new Vector3(-8,0,-65),azure:new Vector3(8,0,-65),dusk:new Vector3(0,0,-78)};
const collectedBlooms=new Set<string>();

function updateXp(){const el=$("xp-value");if(el)el.textContent=xp+" XP";saveCloudProgress();}
function setSaveStatus(label:string,state:"local"|"syncing"|"saved"|"offline"){const el=$("save-status");if(!el)return;el.className="save-pill "+state;const text=el.querySelector("span");if(text)text.textContent=label;}
function saveCloudProgress(){if(!cloudSave){setSaveStatus("LOCAL BACKUP","local");return;}window.clearTimeout(cloudSaveTimer);cloudSaveTimer=window.setTimeout(async()=>{setSaveStatus("SYNCING","syncing");const payload={xp:Math.max(0,Math.min(10000000,xp)),gateFound:localStorage.getItem("eclipse-gate-found")==="yes",gateReward:localStorage.getItem("eclipse-gate-reward")==="yes",wardenReward:localStorage.getItem("eclipse-warden-reward")==="yes",savedAt:new Date().toISOString()};const {error}=await cloudSave.rpc("eclipse_save_save",{p_payload:payload});if(error){console.warn("Eclipse cloud save:",error.message);setSaveStatus("CLOUD OFFLINE","offline");}else setSaveStatus("CLOUD SAVED","saved");},700);}
async function loadCloudProgress(){if(!cloudSave){setSaveStatus("LOCAL BACKUP","local");return;}setSaveStatus("CONNECTING","syncing");const {data,error}=await cloudSave.rpc("eclipse_load_save");if(error){console.warn("Eclipse cloud load:",error.message);setSaveStatus("CLOUD OFFLINE","offline");return;}if(data&&typeof data==="object"){const savedXp=Number((data as any).xp)||0;xp=Math.max(xp,Math.min(10000000,savedXp));localStorage.setItem("eclipse-xp",String(xp));if((data as any).gateFound)localStorage.setItem("eclipse-gate-found","yes");if((data as any).gateReward)localStorage.setItem("eclipse-gate-reward","yes");if((data as any).wardenReward)localStorage.setItem("eclipse-warden-reward","yes");updateXp();}else updateXp();setSaveStatus("CLOUD READY","saved");}
function updateVitality(){const fill=$("health-fill");if(fill)fill.style.width=Math.max(0,playerHP)+"%";const label=$("health-value");if(label)label.textContent=playerHP+" / 100";}
function setSkybridgeAwake(enabled:boolean){skybridgeAwakened=enabled;skybridgeRoot?.setEnabled(enabled);}
function updateBossBar(){const wrap=$("boss-health");if(!wrap)return;wrap.classList.toggle("hidden",!bossAwake||bossDefeated);const fill=$("boss-health-fill");if(fill)fill.style.width=Math.max(0,bossHP/120*100)+"%";const label=$("boss-health-value");if(label)label.textContent=Math.max(0,bossHP)+" / 120";}
function toast(message:string){const el=$("toast");el.textContent=message;el.classList.add("show");window.clearTimeout(toastTimer);toastTimer=window.setTimeout(()=>el.classList.remove("show"),3200);}
function screen(which:"landing"|"lobby"|"game"){landing.classList.toggle("hidden",which!=="landing");lobby.classList.toggle("hidden",which!=="lobby");hud.classList.toggle("hidden",which!=="game");}
function material(name:string,color:Color3,emissive=Color3.Black(),metallic=0,roughness=.7){const m=new PBRMaterial(name,scene);m.albedoColor=color;m.emissiveColor=emissive;m.metallic=metallic;m.roughness=roughness;return m;}
function createAvatar(soul:Soul,remoteAvatar=false):TransformNode{
 const root=new TransformNode(remoteAvatar?"companion":"hero",scene);
 const core=MeshBuilder.CreateCapsule("soulbound", {height:1.75,radius:.36,tessellation:12},scene);core.parent=root;core.position.y=.94;
 const body=material("woven obsidian",soul==="light"?new Color3(.18,.22,.28):new Color3(.055,.045,.09),soul==="light"?new Color3(.15,.11,.045):new Color3(.055,.015,.12),.35,.42);core.material=body;
 const head=MeshBuilder.CreateSphere("helm",{diameter:.55,segments:16},scene);head.parent=root;head.position.y=1.98;head.material=material("porcelain",new Color3(.48,.43,.34),soul==="light"?new Color3(.13,.11,.06):new Color3(.035,.01,.08),.25,.32);
 const mantle=MeshBuilder.CreateCylinder("mantle",{height:1.15,diameterTop:.12,diameterBottom:1.02,tessellation:8},scene);mantle.parent=root;mantle.position.set(0,.62,-.12);mantle.material=material("soul mantle",soul==="light"?new Color3(.65,.52,.3):new Color3(.12,.07,.2),soul==="light"?new Color3(.22,.12,.025):new Color3(.12,.015,.2),.55,.38);
 const orb=MeshBuilder.CreateSphere("soul sigil",{diameter:.22,segments:12},scene);orb.parent=root;orb.position.set(0,1.98,.29);orb.material=material("soul light",soul==="light"?new Color3(1,.78,.37):new Color3(.48,.23,.9),soul==="light"?new Color3(1,.55,.13):new Color3(.38,.08,.9),.1,.2);
 return root;
}
function buildWorld(){
 engine=new Engine(canvas,true,{antialias:true, adaptToDeviceRatio:true, stencil:true, preserveDrawingBuffer:false});
 scene=new Scene(engine);scene.clearColor=new Color4(.018,.027,.05,1);scene.fogMode=Scene.FOGMODE_EXP;scene.fogColor=new Color3(.035,.052,.075);scene.fogDensity=.009;
 const hemi=new HemisphericLight("moonlight",new Vector3(0,1,0),scene);hemi.intensity=.65;hemi.groundColor=new Color3(.08,.07,.1);
 const sun=new DirectionalLight("eclipse beam",new Vector3(-.45,-1,.35),scene);sun.position=new Vector3(30,55,-25);sun.intensity=2.2;
 const shadows=new ShadowGenerator(2048,sun);shadows.useBlurExponentialShadowMap=true;shadows.blurKernel=24;
 camera=new ArcRotateCamera("third person",Math.PI*1.5,1.12,9,new Vector3(0,1,0),scene);camera.lowerRadiusLimit=5;camera.upperRadiusLimit=13;camera.lowerBetaLimit=.55;camera.upperBetaLimit=1.42;camera.wheelPrecision=55;camera.attachControl(canvas,true);camera.panningSensibility=0;
 const ground=MeshBuilder.CreateGround("ancient valley",{width:300,height:300,subdivisions:2},scene);ground.position.y=-.08;ground.material=material("deep moss",new Color3(.075,.105,.095),Color3.Black(),0,.98);ground.receiveShadows=true;
 const glow=new GlowLayer("soul bloom",scene,{blurKernelSize:64});glow.intensity=.65;
 // Ancient broken causeway
 const stone=material("weathered limestone",new Color3(.28,.29,.28),Color3.Black(),.18,.92),darkStone=material("basalt",new Color3(.075,.09,.12),Color3.Black(),.38,.62),gold=material("old gold",new Color3(.52,.35,.14),new Color3(.13,.065,.012),.72,.28);
 for(let i=0;i<13;i++){const z=12-i*3.1;const slab=MeshBuilder.CreateBox("causeway slab",{width:7,height:.35,depth:2.8},scene);slab.position.set(0,.08,z);slab.material=stone;}
 // Monolithic gate and fractured ring
 for(const x of [-3.4,3.4]){const pillar=MeshBuilder.CreateBox("gate monolith",{width:1.05,height:10,depth:1.25},scene);pillar.position.set(x,4.9,-21);pillar.material=darkStone;shadows.addShadowCaster(pillar);const cap=MeshBuilder.CreateBox("carved capital",{width:1.6,height:.5,depth:1.65},scene);cap.position.set(x,9.8,-21);cap.material=gold;}
 const lintel=MeshBuilder.CreateBox("gate lintel",{width:8.4,height:1.1,depth:1.5},scene);lintel.position.set(0,10,-21);lintel.material=stone;
 const ring=MeshBuilder.CreateTorus("eclipse arch",{diameter:5.3,thickness:.14,tessellation:64},scene);ring.position.set(0,5.25,-21.9);ring.rotation.y=Math.PI/2;gateMaterial=material("eclipse gold",new Color3(.66,.44,.18),new Color3(.5,.2,.035),.6,.25);ring.material=gateMaterial;gateRing=ring;
 // Ancient pillars, rubble, and luminous flora
 for(let i=0;i<42;i++){const side=Math.random()<.5?-1:1,x=side*(7+Math.random()*28),z=10-Math.random()*75,h=1.5+Math.random()*7;const p=MeshBuilder.CreateBox("fallen kingdom pillar",{width:.7+Math.random(),height:h,depth:.8+Math.random()},scene);p.position.set(x,h/2,z);p.rotation.z=(Math.random()-.5)*.12;p.material=i%4===0?gold:darkStone;shadows.addShadowCaster(p);
  if(i%3===0){const crystal=MeshBuilder.CreatePolyhedron("moon crystal",{type:1,size:.65+Math.random()*.65},scene);crystal.position.set(x+1,.8,z+1);crystal.material=material("crystal",new Color3(.2,.48,.55),new Color3(.035,.2,.25),.25,.2);}}
 // Three ancient soul relics scattered through the valley
 const relicMat=material("relic crystal",new Color3(.25,.62,.72),new Color3(.08,.42,.55),.45,.18);
 for(const [id,pos] of Object.entries(relicPositions)){
  const shrine=new TransformNode("relic shrine "+id,scene);shrine.position.copyFrom(pos);
  const plinth=MeshBuilder.CreateCylinder("relic plinth",{height:.55,diameter:1.45,tessellation:8},scene);plinth.parent=shrine;plinth.position.y=.25;plinth.material=darkStone;
  const crystal=MeshBuilder.CreatePolyhedron("soul relic "+id,{type:1,size:.8},scene);crystal.parent=shrine;crystal.position.y=1.25;crystal.material=relicMat;
  const halo=MeshBuilder.CreateTorus("relic halo",{diameter:1.55,thickness:.045,tessellation:32},scene);halo.parent=shrine;halo.position.y=1.25;halo.rotation.x=Math.PI/2;halo.material=gold;
  relicNodes.set(id,shrine);
  if(collectedRelics.has(id))shrine.setEnabled(false);
 }
 // Broken floating fragments around the gate
 for(let i=0;i<16;i++){const a=i/16*Math.PI*2;const rock=MeshBuilder.CreatePolyhedron("levitating ruin",{type:2,size:.35+Math.random()*.65},scene);rock.position.set(Math.cos(a)*6,4+Math.sin(a*2)*1.1,-20+Math.sin(a)*6);rock.material=darkStone;}
 // Chapter II threshold: a moonlit forest beyond the awakened arch
 const bark=material("moonwood bark",new Color3(.12,.16,.17),Color3.Black(),.05,.95);
 const canopy=material("moonwood leaves",new Color3(.055,.19,.17),new Color3(.012,.045,.04),.02,.9);
 for(let i=0;i<34;i++){const side=i%2===0?-1:1,x=side*(8+(i%5)*4.5),z=-38-Math.floor(i/2)*3.2-(i%3)*2.4;
  const trunk=MeshBuilder.CreateCylinder("moonwood trunk",{height:5.5+(i%4),diameterTop:.28,diameterBottom:.7,tessellation:7},scene);trunk.position.set(x,2.7,z);trunk.material=bark;
  const crown=MeshBuilder.CreatePolyhedron("moonwood crown",{type:1,size:2.2+(i%3)*.35},scene);crown.position.set(x,6.2+(i%4)*.25,z);crown.material=canopy;
 }
 const clearing=MeshBuilder.CreateDisc("moonlit clearing",{radius:9,tessellation:48},scene);clearing.position.set(0,.01,-70);clearing.rotation.x=Math.PI/2;clearing.material=material("clearing moss",new Color3(.12,.18,.14),Color3.Black(),0,1);
 // Three moonflowers mark the first clearing in the Hollow Forest
 const bloomMat=material("moonflower petals",new Color3(.36,.64,.78),new Color3(.12,.42,.62),.15,.3);
 for(const [id,pos] of Object.entries(bloomPositions)){
  const flower=new TransformNode("moonflower "+id,scene);flower.position.copyFrom(pos);
  const stem=MeshBuilder.CreateCylinder("moonflower stem",{height:1.1,diameter:.09,tessellation:6},scene);stem.parent=flower;stem.position.y=.55;stem.material=canopy;
  const heart=MeshBuilder.CreateSphere("moonflower heart",{diameter:.34,segments:12},scene);heart.parent=flower;heart.position.y=1.15;heart.material=gold;
  for(let petal=0;petal<6;petal++){const a=petal*Math.PI/3;const leaf=MeshBuilder.CreateSphere("moonflower petal",{diameter:.38,segments:10},scene);leaf.parent=flower;leaf.position.set(Math.cos(a)*.27,1.15,Math.sin(a)*.27);leaf.scaling.set(.75,.35,1.3);leaf.material=bloomMat;}
  bloomNodes.set(id,flower);
 }
 // Chapter III: the Celestial Mountains and the two-soul skybridge
 const mountainMat=material("celestial granite",new Color3(.16,.2,.27),new Color3(.025,.04,.08),.22,.78);
 const snowMat=material("moonlit snow",new Color3(.48,.57,.67),new Color3(.08,.12,.18),.08,.58);
 for(const side of [-1,1]){
  const peak=MeshBuilder.CreateCylinder("celestial peak",{height:42,diameterTop:.2,diameterBottom:31,tessellation:8},scene);peak.position.set(side*25,20,-145);peak.material=mountainMat;
  const crown=MeshBuilder.CreatePolyhedron("snow crown",{type:1,size:7},scene);crown.position.set(side*25,37,-145);crown.material=snowMat;
  for(let i=0;i<5;i++){const shard=MeshBuilder.CreatePolyhedron("sky crystal",{type:1,size:1.1+(i%3)*.35},scene);shard.position.set(side*(11+i*3),1.2+(i%2),-112-i*8);shard.material=relicMat;}
 }
 const sunPad=MeshBuilder.CreateCylinder("sun sigil platform",{height:.32,diameter:5.4,tessellation:12},scene);sunPad.position.set(-6,.14,-124);sunPad.material=gold;
 const sunRing=MeshBuilder.CreateTorus("sun sigil ring",{diameter:4.4,thickness:.12,tessellation:40},scene);sunRing.position.set(-6,.42,-124);sunRing.rotation.x=Math.PI/2;sunRing.material=gold;
 const moonMat=material("moon sigil",new Color3(.25,.18,.43),new Color3(.22,.08,.48),.45,.25);
 const moonPad=MeshBuilder.CreateCylinder("moon sigil platform",{height:.32,diameter:5.4,tessellation:12},scene);moonPad.position.set(6,.14,-124);moonPad.material=moonMat;
 const moonRing=MeshBuilder.CreateTorus("moon sigil ring",{diameter:4.4,thickness:.12,tessellation:40},scene);moonRing.position.set(6,.42,-124);moonRing.rotation.x=Math.PI/2;moonRing.material=moonMat;
 skybridgeRoot=new TransformNode("awakened skybridge",scene);skybridgeRoot.setEnabled(false);
 for(let i=0;i<8;i++){const slab=MeshBuilder.CreateBox("skybridge stone",{width:7.2,height:.55,depth:3.6},scene);slab.parent=skybridgeRoot;slab.position.set(0,.05,-132-i*3.4);slab.material=stone;slab.receiveShadows=true;}
 const skyGate=MeshBuilder.CreateTorus("celestial exit arch",{diameter:7,thickness:.22,tessellation:48},scene);skyGate.parent=skybridgeRoot;skyGate.position.set(0,4,-160);skyGate.rotation.y=Math.PI/2;skyGate.material=gold;
 const floatingPeak=MeshBuilder.CreatePolyhedron("floating summit",{type:2,size:5},scene);floatingPeak.position.set(0,13,-164);floatingPeak.material=mountainMat;
 // The Hollow Warden, sealed beneath the moonflower clearing
 guardian=new TransformNode("Hollow Warden",scene);guardian.position.set(0,0,-70);
 const guardianBody=MeshBuilder.CreatePolyhedron("warden body",{type:2,size:1.8},scene);guardianBody.parent=guardian;guardianBody.position.y=2.2;guardianBody.scaling.set(1.1,1.55,.85);guardianBody.material=material("warden obsidian",new Color3(.055,.07,.11),new Color3(.08,.025,.16),.72,.25);
 const guardianMask=MeshBuilder.CreateBox("warden mask",{width:1.35,height:.65,depth:.22},scene);guardianMask.parent=guardian;guardianMask.position.set(0,3.3,.82);guardianMask.material=material("warden silver mask",new Color3(.42,.46,.5),new Color3(.12,.15,.19),.82,.2);
 const eyeMat=material("warden eyes",new Color3(.3,.75,.9),new Color3(.05,.55,.9),.15,.2);
 for(const x of [-.34,.34]){const eye=MeshBuilder.CreateSphere("warden eye",{diameter:.16,segments:12},scene);eye.parent=guardian;eye.position.set(x,3.35,.96);eye.material=eyeMat;}
 for(const side of [-1,1]){const horn=MeshBuilder.CreateCylinder("warden horn",{height:1.6,diameterTop:.03,diameterBottom:.32,tessellation:7},scene);horn.parent=guardian;horn.position.set(side*.95,3.9,0);horn.rotation.z=side*.55;horn.material=darkStone;}
 const wardenRing=MeshBuilder.CreateTorus("warden seal",{diameter:4.8,thickness:.09,tessellation:48},scene);wardenRing.parent=guardian;wardenRing.position.y=1.15;wardenRing.rotation.x=Math.PI/2;wardenRing.material=gold;
 guardian.setEnabled(false);
 // Moon and atmosphere
 const moon=MeshBuilder.CreateSphere("eclipsed moon",{diameter:13,segments:32},scene);moon.position.set(-32,36,-78);moon.material=material("moon",new Color3(.48,.43,.36),new Color3(.24,.18,.11),.05,.9);
 const halo=MeshBuilder.CreateTorus("moon halo",{diameter:16,thickness:.055,tessellation:96},scene);halo.position=moon.position.clone();halo.rotation.x=.3;halo.material=gold;
 player=createAvatar(selectedSoul);shadows.addShadowCaster(player.getChildMeshes()[0]);camera.lockedTarget=player;
 scene.onBeforeRenderObservable.add(()=>{
  if(!isPlaying||paused)return;
  const dt=Math.min(engine.getDeltaTime()/1000,.04);for(const node of relicNodes.values())node.rotation.y+=dt*.55;for(const node of bloomNodes.values())node.rotation.y+=dt*.35;if(guardian&&bossAwake&&!bossDefeated){guardian.position.y=Math.sin(performance.now()*.0014)*.18;guardian.rotation.y+=dt*.18;}verticalVelocity-=16*dt;player.position.y=Math.max(0,player.position.y+verticalVelocity*dt);if(player.position.y===0)verticalVelocity=0;if(chapterEntered&&collectedBlooms.size<3&&player.position.z< -40&&player.position.z> -85)updateQuest("Awaken the three moonflowers",Math.min(100,collectedBlooms.size*33));if(gateAwakened&&!chapterEntered&&player.position.z< -29&&performance.now()-lastChapterAttempt>2000){lastChapterAttempt=performance.now();socket?.readyState===WebSocket.OPEN&&socket.send(JSON.stringify({type:"chapter-enter",chapter:2}));}if(bossDefeated&&!chapterThreeEntered&&player.position.z< -90&&performance.now()-lastChapterAttempt>2000){lastChapterAttempt=performance.now();socket?.readyState===WebSocket.OPEN&&socket.send(JSON.stringify({type:"chapter-enter",chapter:3}));}const gateDistance=Vector3.Distance(player.position,new Vector3(0,0,-21));if(!gateDiscovered&&gateDistance<7){gateDiscovered=true;xp+=25;localStorage.setItem("eclipse-gate-found","yes");localStorage.setItem("eclipse-xp",String(xp));updateXp();updateQuest("Find the ancient relics",8);toast("DISCOVERY · THE GATE REMEMBERS");}const forward=new Vector3(Math.sin(camera.alpha),0,Math.cos(camera.alpha)),right=new Vector3(forward.z,0,-forward.x);
  const direction=forward.scale(move.z).add(right.scale(move.x));if(direction.lengthSquared()>0){direction.normalize();player.position.addInPlace(direction.scale(5.4*dt));player.position.x=Math.max(-120,Math.min(120,player.position.x));player.position.z=Math.max(-180,Math.min(95,player.position.z));player.rotation.y=Math.atan2(direction.x,direction.z);}
  camera.target=Vector3.Lerp(camera.target,player.position.add(new Vector3(0,1,0)),.12);
  if(socket?.readyState===WebSocket.OPEN&&performance.now()-lastSend>50){lastSend=performance.now();socket.send(JSON.stringify({type:"move",x:player.position.x,y:player.position.y,z:player.position.z,rot:player.rotation.y,action:player.position.y>0.1?"jump":direction.lengthSquared()?"walk":"idle"}));}
  for(const [id,node] of remotes){const target=remoteTargets.get(id);if(!target)continue;node.position=Vector3.Lerp(node.position,target.position,Math.min(1,dt*12));let delta=((target.rotation-node.rotation.y+Math.PI*3)%(Math.PI*2))-Math.PI;node.rotation.y+=delta*Math.min(1,dt*12);}
 });
 engine.runRenderLoop(()=>scene.render());window.addEventListener("resize",()=>engine.resize());
}
function wsUrl(){return (location.protocol==="https:"?"wss://":"ws://")+location.host+"/world";}
function connect(type:"create"|"join",code=""){
 if(socket&&socket.readyState===WebSocket.OPEN){socket.close();}
 const feedback=$("room-feedback");feedback.textContent="Connecting to the world server…";
 socket=new WebSocket(wsUrl());
 socket.onopen=()=>{ $("network-status").textContent="CONNECTED";socket?.send(JSON.stringify({type,code,soul:selectedSoul})); };
 socket.onmessage=e=>{let m:NetMessage;try{m=JSON.parse(e.data)}catch{return;}
  if(m.type==="error"){feedback.textContent=m.message;return;}
  if(m.type==="joined"){roomCode=m.room;selfId=m.self;playerHP=Number((m.players||[]).find((q:any)=>q.id===selfId)?.hp??100);updateVitality();collectedRelics.clear();relicNodes.forEach(n=>n.setEnabled(true));gateAwakened=!!m.gateAwakened;localStorage.setItem("eclipse-gate-awakened",gateAwakened?"yes":"no");if(gateMaterial)gateMaterial.emissiveColor=gateAwakened?new Color3(1,.58,.18):new Color3(.5,.2,.035);if(gateRing)gateRing.scaling.setAll(gateAwakened?1.18:1);for(const id of (m.relics||[]))applyRelic(id,false);collectedBlooms.clear();bloomNodes.forEach(n=>n.setEnabled(true));for(const id of (m.blooms||[]))applyBloom(id,false);bossAwake=!!m.bossAwake;bossDefeated=!!m.bossDefeated;bossHP=Number(m.bossHP??120);chapterThreeEntered=Number(m.chapter)>=3;setSkybridgeAwake(!!m.skybridgeAwakened);guardian?.setEnabled(bossAwake&&!bossDefeated);updateBossBar();if(gateAwakened)updateQuest("The Eclipse Gate is awake",100);chapterEntered=!!m.chapter;if(chapterEntered){const title=document.querySelector<HTMLElement>(".chapter-mark b");if(title)title.textContent=chapterThreeEntered?"THE CELESTIAL MOUNTAINS":"THE HOLLOW FOREST";const subtitle=document.querySelector<HTMLElement>(".chapter-mark small");if(subtitle)subtitle.textContent=chapterThreeEntered?"CHAPTER III · THE TWO-SOUL BRIDGE":"CHAPTER II · THE MOONLIT CLEARING";}feedback.textContent="REALM "+roomCode+" · SHARE THIS CODE WITH YOUR COMPANION";$("copy-code").classList.remove("hidden");$("partner-status").textContent=m.players.length>1?"COMPANION CONNECTED":"WAITING FOR COMPANION";$("partner-state").textContent=m.players.length>1?"LINKED":"WAITING";$("hud-party").textContent="REALM "+roomCode;for(const p of m.players){if(p.id!==selfId)spawnRemote(p);}toast("Realm established · "+roomCode);screen("game");isPlaying=true;return;}
  if(m.type==="player-joined"){spawnRemote(m.player);$("partner-status").textContent="COMPANION CONNECTED";$("partner-state").textContent="LINKED";toast("A second soul has entered your realm.");}
  if(m.type==="state"&&m.player.id!==selfId){updateRemote(m.player);}
  if(m.type==="player-left"){const n=remotes.get(m.id);n?.dispose();remotes.delete(m.id);remoteTargets.delete(m.id);$("partner-status").textContent="COMPANION DISCONNECTED";$("partner-state").textContent="EMPTY";toast("Your companion left the realm.");}
  if(m.type==="power"&&m.id!==selfId){soulPower(m.x,m.y,m.z,m.soul);}
  if(m.type==="relic-collected"){applyRelic(m.relic,true);toast("RELIC RESTORED · +50 XP");}
  if(m.type==="bloom-collected"){applyBloom(m.bloom,true);toast("MOONFLOWER AWAKENED · +35 XP");}
  if(m.type==="boss-awakened"){bossAwake=true;guardian?.setEnabled(true);updateBossBar();updateQuest("Defeat the Hollow Warden",0);toast("THE HOLLOW WARDEN HAS AWAKENED");}
  if(m.type==="boss-hit"){bossHP=Math.max(0,Number(m.hp)||0);updateBossBar();if(guardian){guardian.scaling.setAll(.92);window.setTimeout(()=>guardian?.scaling.setAll(1),130);}}
  if(m.type==="boss-defeated"){bossDefeated=true;bossHP=0;guardian?.setEnabled(false);updateBossBar();if(localStorage.getItem("eclipse-warden-reward")!=="yes"){xp+=250;localStorage.setItem("eclipse-xp",String(xp));localStorage.setItem("eclipse-warden-reward","yes");updateXp();}updateQuest("The Hollow Warden is defeated",100);toast("HOLLOW WARDEN DEFEATED · +250 XP");}
  if(m.type==="skybridge-awakened"){setSkybridgeAwake(true);if(localStorage.getItem("eclipse-skybridge-reward")!=="yes"){xp+=100;localStorage.setItem("eclipse-xp",String(xp));localStorage.setItem("eclipse-skybridge-reward","yes");updateXp();}updateQuest("The Celestial Skybridge is awake",100);toast("THE TWO SIGILS HAVE UNITED · +100 XP");}
  if(m.type==="player-damaged"&&m.id===selfId){playerHP=Math.max(0,Number(m.hp)||0);updateVitality();toast("WARDEN PULSE · VITALITY "+playerHP);}
  if(m.type==="warden-pulse"){burst(0,0,-70,"shadow");if(guardian){guardian.scaling.setAll(1.12);window.setTimeout(()=>guardian?.scaling.setAll(1),260);}toast("THE WARDEN RELEASES A SHADOW PULSE");}
  if(m.type==="player-healed"&&m.id===selfId){playerHP=Math.min(100,Number(m.hp)||100);updateVitality();toast("RADIANT RESTORATION");}
  if(m.type==="player-recalled"&&m.id===selfId){playerHP=100;player.position.set(Number(m.x)||0,0,Number(m.z)||-43);updateVitality();toast("THE REALM RETURNS YOU TO THE PATH");}
  if(m.type==="chapter-entered"){const title=document.querySelector<HTMLElement>(".chapter-mark b");const subtitle=document.querySelector<HTMLElement>(".chapter-mark small");if(Number(m.chapter)>=3){chapterThreeEntered=true;if(title)title.textContent="THE CELESTIAL MOUNTAINS";if(subtitle)subtitle.textContent="CHAPTER III · THE TWO-SOUL BRIDGE";updateQuest("Align both soul sigils",0);toast("CHAPTER III · THE CELESTIAL MOUNTAINS");}else{chapterEntered=true;if(title)title.textContent="THE HOLLOW FOREST";if(subtitle)subtitle.textContent="CHAPTER II · THE MOONLIT CLEARING";updateQuest("Reach the moonlit clearing",25);toast("CHAPTER II · THE HOLLOW FOREST");}}
  if(m.type==="gate-awakened"){gateAwakened=true;gateDiscovered=true;if(localStorage.getItem("eclipse-gate-reward")!=="yes"){xp+=150;localStorage.setItem("eclipse-xp",String(xp));localStorage.setItem("eclipse-gate-reward","yes");updateXp();}localStorage.setItem("eclipse-gate-awakened","yes");localStorage.setItem("eclipse-gate-found","yes");updateQuest("The Eclipse Gate is awake",100);if(gateMaterial)gateMaterial.emissiveColor=new Color3(1,.58,.18);if(gateRing)gateRing.scaling.setAll(1.18);burst(0,4,-21,"light");burst(0,4,-21,"shadow");toast("THE TWO SOULS HAVE AWAKENED THE GATE");}
 };
 socket.onerror=()=>{ $("network-status").textContent="ERROR";feedback.textContent="Could not reach the world server. Deploy the Render service first.";};
 socket.onclose=()=>{if(isPlaying){$("partner-status").textContent="CONNECTION LOST";toast("Connection to the realm was lost.");}};
}
function spawnRemote(p:any){if(!scene)return;let node=remotes.get(p.id);if(!node){node=createAvatar(p.soul==="shadow"?"shadow":"light",true);remotes.set(p.id,node);}remoteId=p.id;updateRemote(p);}
function updateRemote(p:any){const node=remotes.get(p.id);if(!node)return;remoteTargets.set(p.id,{position:new Vector3(Number(p.x)||0,Number(p.y)||0,Number(p.z)||0),rotation:Number(p.rot)||0});}
function applyBloom(id:string,award:boolean){if(collectedBlooms.has(id))return;collectedBlooms.add(id);bloomNodes.get(id)?.setEnabled(false);if(award){xp+=35;localStorage.setItem("eclipse-xp",String(xp));updateXp();}if(collectedBlooms.size===3)updateQuest("The Hollow Warden awakens",100);else updateQuest("Awaken the three moonflowers",Math.min(100,collectedBlooms.size*33));}
function applyRelic(id:string,award:boolean){if(collectedRelics.has(id))return;collectedRelics.add(id);relicNodes.get(id)?.setEnabled(false);if(award){xp+=50;localStorage.setItem("eclipse-xp",String(xp));updateXp();}updateQuest("Restore the ancient relics",Math.min(90,collectedRelics.size*30));}
function updateQuest(title:string,progress:number){const bar=document.querySelector<HTMLElement>(".quest-progress span");if(bar)bar.style.width=progress+"%";const label=document.querySelector<HTMLElement>(".quest-card b");if(label)label.textContent=title;const detail=document.querySelector<HTMLElement>(".quest-card small");if(detail)detail.textContent=progress>=100?"The forgotten passage has opened.":"Find the ancient gate and interact with it."; }
function interact(){if(!isPlaying||paused||performance.now()<interactReadyAt)return;interactReadyAt=performance.now()+900;let nearest="",best=6;for(const [id,pos] of Object.entries(relicPositions)){if(collectedRelics.has(id))continue;const d=Vector3.Distance(player.position,pos);if(d<best){best=d;nearest=id;}}if(nearest){socket?.readyState===WebSocket.OPEN?socket.send(JSON.stringify({type:"interact",target:"relic",relic:nearest})):toast("A realm connection is required.");toast("Reaching for the ancient relic…");return;}let bloom="",bloomDistance=6;for(const [id,pos] of Object.entries(bloomPositions)){if(collectedBlooms.has(id))continue;const d=Vector3.Distance(player.position,pos);if(d<bloomDistance){bloomDistance=d;bloom=id;}}if(bloom){socket?.readyState===WebSocket.OPEN?socket.send(JSON.stringify({type:"interact",target:"bloom",bloom})):toast("A realm connection is required.");toast("Awakening the moonflower…");return;}if(chapterThreeEntered&&!skybridgeAwakened){const sunDistance=Vector3.Distance(player.position,new Vector3(-6,0,-124));const moonDistance=Vector3.Distance(player.position,new Vector3(6,0,-124));if(Math.min(sunDistance,moonDistance)<7){socket?.readyState===WebSocket.OPEN?socket.send(JSON.stringify({type:"interact",target:"skybridge"})):toast("A realm connection is required.");toast("Align the Light and Shadow sigils together…");return;}}const distance=Vector3.Distance(player.position,new Vector3(0,0,-21));if(distance>7){toast("Find a glowing relic or move closer to the gate.");return;}if(gateAwakened){toast("The gate is already awake.");return;}if(socket?.readyState===WebSocket.OPEN){socket.send(JSON.stringify({type:"interact",target:"gate"}));toast("Calling to the ancient gate…");}else toast("A realm connection is required.");}
function soulPower(x:number,y:number,z:number,soul:Soul){burst(x,y,z,soul);if(soul==="light"){const shield=MeshBuilder.CreateSphere("radiant sanctuary",{diameter:3.5,segments:20},scene);shield.position.set(x,y+1.1,z);const mat=material("sanctuary veil",new Color3(.95,.72,.32),new Color3(.7,.38,.08),.1,.25);mat.alpha=.17;shield.material=mat;window.setTimeout(()=>shield.dispose(),1800);}else{const field=MeshBuilder.CreateTorus("gravity field",{diameter:1.3,thickness:.12,tessellation:48},scene);field.position.set(x,.12,z);field.material=material("gravity shadow",new Color3(.32,.12,.58),new Color3(.32,.08,.8),.4,.25);field.scaling.setAll(2.7);window.setTimeout(()=>field.dispose(),1800);}}
function burst(x:number,y:number,z:number,soul:Soul){const ps=new ParticleSystem("soul burst",120,scene);ps.particleTexture=new Texture("https://www.babylonjs-playground.com/textures/flare.png",scene);ps.emitter=new Vector3(x,y+1,z);ps.minEmitBox=new Vector3(-.2,-.2,-.2);ps.maxEmitBox=new Vector3(.2,.2,.2);ps.color1=soul==="light"?new Color4(1,.78,.35,1):new Color4(.55,.25,1,1);ps.color2=soul==="light"?new Color4(1,.35,.08,1):new Color4(.15,.04,.4,1);ps.minSize=.08;ps.maxSize=.32;ps.minLifeTime=.35;ps.maxLifeTime=.9;ps.emitRate=180;ps.gravity=new Vector3(0,1,0);ps.targetStopDuration=.45;ps.disposeOnStop=true;ps.start();}
function setSoul(s:Soul){selectedSoul=s;document.querySelectorAll<HTMLElement>("[data-soul]").forEach(el=>el.classList.toggle("selected",el.dataset.soul===s));$("chosen-soul").textContent=s==="light"?"SOUL OF LIGHT":"SOUL OF SHADOW";$("hud-soul").textContent=s.toUpperCase();$("soul-orb").textContent=s==="light"?"✧":"◒";if(player&&scene){const pos=player.position.clone();player.dispose();player=createAvatar(s);player.position.copyFrom(pos);camera.lockedTarget=player;}}
function start(){if(!scene)buildWorld();updateXp();if(gateAwakened)updateQuest("The Eclipse Gate is awake",100);else if(collectedRelics.size)updateQuest("Restore the ancient relics",Math.min(90,collectedRelics.size*30));else if(gateDiscovered)updateQuest("Find the ancient relics",8);screen("lobby");}
$("begin-btn").addEventListener("click",start);
$("how-btn").addEventListener("click",()=>toast("Two ancient powers. One shared destiny. Find your companion and awaken the gate."));
document.querySelectorAll<HTMLElement>("[data-soul]").forEach(el=>el.addEventListener("click",()=>setSoul(el.dataset.soul as Soul)));
$("create-room").addEventListener("click",()=>connect("create"));
$("join-room").addEventListener("click",()=>{const code=($("room-code") as HTMLInputElement).value.trim().toUpperCase();if(code.length!==6){$("room-feedback").textContent="Enter the six-character invitation code.";return;}connect("join",code);});
$("room-code").addEventListener("input",e=>{const el=e.target as HTMLInputElement;el.value=el.value.toUpperCase().replace(/[^A-Z0-9]/g,"").slice(0,6);});
document.querySelectorAll<HTMLElement>("[data-back]").forEach(el=>el.addEventListener("click",()=>screen("landing")));
$("menu-btn").addEventListener("click",()=>{paused=true;$("pause-panel").classList.remove("hidden");});
$("resume-btn").addEventListener("click",()=>{paused=false;$("pause-panel").classList.add("hidden");});
$("leave-btn").addEventListener("click",()=>{isPlaying=false;paused=false;socket?.close();socket=null;remotes.forEach(n=>n.dispose());remotes.clear();$("pause-panel").classList.add("hidden");screen("lobby");});
$("ability-btn").addEventListener("click",()=>{if(!isPlaying||paused||performance.now()<abilityReadyAt)return;abilityReadyAt=performance.now()+2400;soulPower(player.position.x,player.position.y,player.position.z,selectedSoul);socket?.readyState===WebSocket.OPEN&&socket.send(JSON.stringify({type:"power"}));toast(selectedSoul==="light"?"Radiant sanctuary awakened":"Gravity field awakened");});
$("interact-btn").addEventListener("click",interact);
$("copy-code").addEventListener("click",async()=>{try{await navigator.clipboard.writeText(roomCode);toast("Invitation code copied: "+roomCode);}catch{toast("Share this code: "+roomCode);}});
window.addEventListener("keydown",e=>{keys.add(e.key.toLowerCase());if(e.code==="Space"&&!e.repeat&&player&&player.position.y<=0.02){verticalVelocity=7.2;}if(e.key.toLowerCase()==="e"&&!e.repeat)interact();if(e.key.toLowerCase()==="q"&&!e.repeat&&isPlaying&&!paused&&performance.now()>=abilityReadyAt){abilityReadyAt=performance.now()+2400;soulPower(player.position.x,player.position.y,player.position.z,selectedSoul);socket?.readyState===WebSocket.OPEN&&socket.send(JSON.stringify({type:"power"}));toast(selectedSoul==="light"?"Radiant sanctuary awakened":"Gravity field awakened");}if([" ","arrowup","arrowdown","arrowleft","arrowright"].includes(e.key.toLowerCase()))e.preventDefault();if(e.key==="Escape"&&isPlaying){paused=!paused;$("pause-panel").classList.toggle("hidden",!paused);}});
window.addEventListener("keyup",e=>keys.delete(e.key.toLowerCase()));
function controls(){const map:Record<string,string>={w:"up",arrowup:"up",s:"down",arrowdown:"down",a:"left",arrowleft:"left",d:"right",arrowright:"right"};for(const [key,dir] of Object.entries(map))if(keys.has(key)){if(dir==="up")move.z=1;if(dir==="down")move.z=-1;if(dir==="left")move.x=-1;if(dir==="right")move.x=1;}if(![...keys].some(k=>map[k]==="up"||map[k]==="down"))move.z=0;if(![...keys].some(k=>map[k]==="left"||map[k]==="right"))move.x=0;requestAnimationFrame(controls);}
controls();
void loadCloudProgress();
document.querySelectorAll<HTMLButtonElement>("[data-move]").forEach(btn=>{const dir=btn.dataset.move!;const set=(v:boolean)=>{if(dir==="up")move.z=v?1:0;if(dir==="down")move.z=v?-1:0;if(dir==="left")move.x=v?-1:0;if(dir==="right")move.x=v?1:0;};btn.addEventListener("pointerdown",e=>{e.preventDefault();btn.setPointerCapture(e.pointerId);set(true);});for(const ev of ["pointerup","pointercancel","lostpointercapture"])btn.addEventListener(ev,()=>set(false));});
if("ontouchstart" in window)$("mobile-controls").classList.add("touch-enabled");
window.addEventListener("beforeunload",()=>socket?.close());
