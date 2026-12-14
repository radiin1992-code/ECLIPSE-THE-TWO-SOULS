import express from "express";
import { createServer } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const server = createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
const rooms = new Map();
const clients = new Map();
const PORT = Number(process.env.PORT || 3000);
const MAX_PLAYERS = 2;

app.disable("x-powered-by");
app.get("/health", (_req, res) => res.json({ status: "ok", service: "eclipse-world", rooms: rooms.size, players: clients.size }));
app.use(express.static(path.resolve(__dirname, "../dist"), { etag: true, maxAge: "1h" }));
app.get("*", (_req, res) => res.sendFile(path.resolve(__dirname, "../dist/index.html")));

function code() { return randomBytes(4).toString("hex").slice(0, 6).toUpperCase(); }
function send(ws, data) { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data)); }
function snapshot(room) { return [...room.players.values()].map(p => ({ id:p.id, soul:p.soul, x:p.x, y:p.y, z:p.z, rot:p.rot, action:p.action, hp:p.hp })); }
function broadcast(room, data, except = null) {
  for (const p of room.players.values()) if (p.ws !== except) send(p.ws, data);
}
function removePlayer(ws) {
  const player = clients.get(ws);
  if (!player) return;
  clients.delete(ws);
  const room = rooms.get(player.room);
  if (!room) return;
  room.players.delete(player.id);
  broadcast(room, { type:"player-left", id:player.id, players:snapshot(room) });
  if (room.players.size === 0) rooms.delete(room.code);
}
function enterRoom(ws, requestedCode, soul) {
  let room;
  if (requestedCode === "CREATE") {
    let roomCode = code();
    while (rooms.has(roomCode)) roomCode = code();
    room = { code:roomCode, players:new Map(), createdAt:Date.now(), gateAwakened:false, chapter:0, relics:new Set(), blooms:new Set(), bossHP:120, bossAwake:false, bossDefeated:false, bossLastAttack:Date.now(), skybridgeAwakened:false };
    rooms.set(roomCode, room);
  } else room = rooms.get(String(requestedCode || "").toUpperCase());
  if (!room) return send(ws, { type:"error", message:"That realm does not exist. Check the invitation code." });
  if (room.players.size >= MAX_PLAYERS) return send(ws, { type:"error", message:"This realm already has two souls." });
  const id = randomBytes(8).toString("hex");
  const player = { id, ws, room:room.code, soul:soul === "shadow" ? "shadow" : "light", x:room.players.size ? 2 : 0, y:0, z:0, rot:0, action:"idle", lastMove:Date.now(), lastPower:0, lastInteract:0, hp:100 };
  room.players.set(id, player);
  clients.set(ws, player);
  send(ws, { type:"joined", room:room.code, self:id, players:snapshot(room), relics:[...room.relics], blooms:[...room.blooms], gateAwakened:room.gateAwakened, chapter:room.chapter, bossHP:room.bossHP, bossAwake:room.bossAwake, bossDefeated:room.bossDefeated, skybridgeAwakened:room.skybridgeAwakened });
  broadcast(room, { type:"player-joined", player:{ id, soul:player.soul, x:player.x, y:player.y, z:player.z, rot:player.rot, action:player.action }, players:snapshot(room) }, ws);
}
wss.on("connection", ws => {
  ws.on("message", raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return send(ws,{type:"error",message:"Invalid message."}); }
    if (msg.type === "create" || msg.type === "join") {
      if (clients.has(ws)) return;
      const requested = msg.type === "create" ? "CREATE" : String(msg.code || "").trim();
      if (msg.type === "join" && !/^[A-Z0-9]{6}$/i.test(requested)) return send(ws,{type:"error",message:"Enter a valid six-character code."});
      return enterRoom(ws, requested, msg.soul);
    }
    const p = clients.get(ws);
    if (!p) return;
    if (msg.type === "move") {
      const now = Date.now();
      if (now - p.lastMove < 25) return;
      const elapsed = Math.max(0.025, Math.min(0.5, (now - p.lastMove) / 1000));
      const n = v => Number.isFinite(v) ? v : 0;
      const targetX = Math.max(-120, Math.min(120, n(msg.x)));
      const targetZ = Math.max(-180, Math.min(100, n(msg.z)));
      const dx = targetX - p.x, dz = targetZ - p.z;
      const distance = Math.hypot(dx, dz);
      const allowed = 8.5 * elapsed + 0.35;
      const scale = distance > allowed ? allowed / distance : 1;
      p.x += dx * scale;
      p.z += dz * scale;
      p.y = Math.max(0, Math.min(2.5, n(msg.y)));
      p.rot = Math.max(-Math.PI * 4, Math.min(Math.PI * 4, n(msg.rot)));
      p.action = ["idle","walk","run","jump","power"].includes(msg.action) ? msg.action : "idle";
      p.lastMove = now;
      const room=rooms.get(p.room);
      if (room) broadcast(room,{type:"state",player:{id:p.id,soul:p.soul,x:p.x,y:p.y,z:p.z,rot:p.rot,action:p.action}},ws);
    } else if (msg.type === "power") {
      const now=Date.now();
      if(now-p.lastPower<1800)return;
      p.lastPower=now;
      const room=rooms.get(p.room);
      if(room&&p.soul==="light"){for(const ally of room.players.values()){if(Math.hypot(ally.x-p.x,ally.z-p.z)<=8){ally.hp=Math.min(100,ally.hp+25);send(ally.ws,{type:"player-healed",id:ally.id,hp:ally.hp});}}}
      if(room?.bossAwake&&!room.bossDefeated&&room.blooms.size===3&&Math.hypot(p.x,p.z+70)<=10){room.bossHP=Math.max(0,room.bossHP-(p.soul==="shadow"?35:15));broadcast(room,{type:"boss-hit",hp:room.bossHP,by:p.id,soul:p.soul});if(room.bossHP===0){room.bossDefeated=true;broadcast(room,{type:"boss-defeated",by:p.id});}}
      if (room) broadcast(room,{type:"power",id:p.id,soul:p.soul,x:p.x,y:p.y,z:p.z},null);
    } else if (msg.type === "interact" && msg.target === "relic") {
      const room=rooms.get(p.room);
      const relics={dawn:{x:-13,z:-8},dusk:{x:13,z:-15},void:{x:0,z:-36}};
      const pos=relics[msg.relic];
      if(!room||!pos||room.relics.has(msg.relic))return;
      if(Math.hypot(p.x-pos.x,p.z-pos.z)>6)return send(ws,{type:"error",message:"Move closer to the glowing relic."});
      room.relics.add(msg.relic);
      broadcast(room,{type:"relic-collected",relic:msg.relic,by:p.id});
    } else if (msg.type === "interact" && msg.target === "bloom") {
      const room=rooms.get(p.room);
      const blooms={silver:{x:-8,z:-65},azure:{x:8,z:-65},dusk:{x:0,z:-78}};
      const pos=blooms[msg.bloom];
      if(!room||room.chapter<2||!pos||room.blooms.has(msg.bloom))return;
      if(Math.hypot(p.x-pos.x,p.z-pos.z)>6)return send(ws,{type:"error",message:"Move closer to the moonflower."});
      room.blooms.add(msg.bloom);
      broadcast(room,{type:"bloom-collected",bloom:msg.bloom,by:p.id});
      if(room.blooms.size===3&&!room.bossAwake){room.bossAwake=true;room.bossLastAttack=Date.now();broadcast(room,{type:"boss-awakened"});}
    } else if (msg.type === "interact" && msg.target === "skybridge") {
      const room=rooms.get(p.room);
      if(!room||room.chapter<3||!room.bossDefeated||room.skybridgeAwakened)return;
      const now=Date.now();if(now-p.lastInteract<900)return;p.lastInteract=now;
      const partners=[...room.players.values()];
      const lightReady=partners.some(q=>q.soul==="light"&&Math.hypot(q.x+6,q.z+124)<=5);
      const shadowReady=partners.some(q=>q.soul==="shadow"&&Math.hypot(q.x-6,q.z+124)<=5);
      if(partners.length<2||!lightReady||!shadowReady)return send(ws,{type:"error",message:"One Light soul must stand on the Sun sigil and one Shadow soul on the Moon sigil."});
      room.skybridgeAwakened=true;broadcast(room,{type:"skybridge-awakened"});
    } else if (msg.type === "interact" && msg.target === "gate") {
      const now=Date.now();
      if(now-p.lastInteract<900)return;
      p.lastInteract=now;
      const room=rooms.get(p.room);
      if(!room||room.gateAwakened)return;
      if(room.relics.size<3)return send(ws,{type:"error",message:"Restore all three ancient relics before awakening the gate."});
      const partners=[...room.players.values()];
      if(partners.length<2)return send(ws,{type:"error",message:"The gate needs two souls. Invite your companion."});
      const bothNear=partners.every(q=>Math.hypot(q.x,q.z+21)<=8);
      const differentSouls=new Set(partners.map(q=>q.soul)).size===2;
      if(!bothNear)return send(ws,{type:"error",message:"Both souls must stand beside the ancient gate."});
      if(!differentSouls)return send(ws,{type:"error",message:"The gate requires one Soul of Light and one Soul of Shadow."});
      room.gateAwakened=true;
      broadcast(room,{type:"gate-awakened",by:p.id});
    } else if (msg.type === "chapter-enter" && Number(msg.chapter) === 2) {
      const room=rooms.get(p.room);
      if(!room||!room.gateAwakened)return;
      const partners=[...room.players.values()];
      if(partners.length<2||!partners.every(q=>q.z < -26))return send(ws,{type:"error",message:"Both souls must cross the awakened gate together."});
      if(room.chapter<2){room.chapter=2;broadcast(room,{type:"chapter-entered",chapter:2});}
    } else if (msg.type === "chapter-enter" && Number(msg.chapter) === 3) {
      const room=rooms.get(p.room);
      if(!room||!room.bossDefeated)return;
      const partners=[...room.players.values()];
      if(partners.length<2||!partners.every(q=>q.z < -90))return send(ws,{type:"error",message:"Both souls must reach the mountain passage together."});
      if(room.chapter<3){room.chapter=3;broadcast(room,{type:"chapter-entered",chapter:3});}
    } else if (msg.type === "ping") send(ws,{type:"pong",at:Date.now()});
  });
  ws.on("close",()=>removePlayer(ws));
  ws.on("error",()=>removePlayer(ws));
});
server.on("upgrade",(req,socket,head)=>{
  if (req.url !== "/world") { socket.destroy(); return; }
  wss.handleUpgrade(req,socket,head,ws=>wss.emit("connection",ws,req));
});
setInterval(()=>{
  const now=Date.now();
  for(const room of rooms.values()){
    if(!room.bossAwake||room.bossDefeated||now-room.bossLastAttack<6500)continue;
    const nearby=[...room.players.values()].filter(p=>Math.hypot(p.x,p.z+70)<=10);
    if(!nearby.length)continue;
    room.bossLastAttack=now;
    for(const p of nearby){
      p.hp=Math.max(0,p.hp-18);
      if(p.hp===0){p.hp=100;p.x=0;p.y=0;p.z=-43;p.lastMove=now;send(p.ws,{type:"player-recalled",id:p.id,x:p.x,z:p.z});}
      else send(p.ws,{type:"player-damaged",id:p.id,hp:p.hp});
    }
    broadcast(room,{type:"warden-pulse"});
  }
},1000);
server.listen(PORT,"0.0.0.0",()=>console.log(`ECLIPSE world server listening on ${PORT}`));