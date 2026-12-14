# ECLIPSE: THE TWO SOULS

A cinematic third-person co-op fantasy adventure. This repository contains the playable browser prototype and its two-player WebSocket world server.

## Run locally
- Node.js 20+
- `npm install`
- `npm run dev` for the Vite development client
- `npm run build` creates the production client in `dist/`
- `npm start` serves the production build and WebSocket endpoint at `/world`

## Deploy
A Render Blueprint is included in `render.yaml`. Create a new Render Blueprint from this repository. The web service serves the game and its WebSocket multiplayer endpoint from one origin. Health endpoint: `/health`.

## Included in this playable foundation
- Babylon.js 3D world, third-person follow camera, atmospheric lighting, procedural ruins and forest
- Keyboard, mouse and touch movement
- Light and Shadow soul selection with distinct visual effects
- Create/join private two-player rooms with six-character invitation codes
- Live partner position and action synchronization
- Responsive cinematic landing, lobby and in-game HUD

## Honest prototype scope
This is a playable online vertical slice, not yet a finished multi-chapter commercial RPG. Player progress is currently local to the browser. Durable accounts, cloud saves, matchmaking regions, combat progression, enemy AI and the full campaign are planned next. A healthy server endpoint does not by itself prove cross-region latency or gameplay quality; test with two real devices and networks after deployment.
