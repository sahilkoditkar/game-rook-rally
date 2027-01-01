// Runs the game: renderer, light and fog, the screens (boot, menu, countdown,
// race, finish) and the main loop.

import * as THREE from '../vendor/three.module.min.js';
import { Track, STAGES, REGIONS, SPACING, regionStages, stageById } from './track.js';
import { Car, STEP, autopilot, bumpCars } from './car.js';
import { CarModel } from './carmodel.js';
import { patchShaders, time } from './gfx.js';
import { Post } from './post.js';
import { World } from './scenery.js';
import { Puffs, WheelDust, TyreMarks, AirBits, airLight } from './effects.js';
import { RunRules, MISS_PENALTY, RESET_PENALTY } from './rules.js';
import { NoteReader } from './notes.js';
import { save, persist, wipe, parTime, recordRun, recordDrift, recordRally } from './progress.js';
import { payFor, payForRally, bank, buyUpgrade, takePart, owns, itemFor, lookFor, RIVAL_LOOK, UPGRADES } from './economy.js';
import { GhostRecorder, saveGhost, loadGhost, wipeGhosts } from './ghost.js';
import { autoAccelerate } from './assist.js';
import { Tutorial } from './tutorial.js';
import { Quality } from './quality.js';
import { Input } from './input.js';
import { Audio } from './audio.js';
import { Hud } from './hud.js';
import { ChaseCam, ShowCam } from './camera.js';
import { DriftScore, driftResult, driftTargets } from './drift.js';
import { driftBoard, rallyBoard, openBoard, sendScore, sendPast } from './board.js';
import { WAIT, clockOf, legTimes, LiveGap } from './rally.js';
import { clamp } from './util.js';
import * as ui from './ui.js';

const STUCK_TIME = 2.5; // seconds pinned in place before auto accelerate resets

const $ = (s) => document.querySelector(s);
const canvas = $('#view');
const settings = () => save.settings;
/** Is this mode scored on sliding? */
const drifting = () => game.mode === 'drift' || (game.mode === 'duel' && game.duel === 'drift');
/** Is this the three stages of a region on one clock? */
const rallying = () => game.mode === 'rally' || (game.mode === 'duel' && game.duel === 'rally');
/** Auto accelerate: the player's choice, or on by default for thumbs. */
const autoOn = () => (game.mode === 'duel' && input.device === 'touch') || (settings().auto ?? input.coarse);
const buzz = (ms) => {
  if (settings().buzz && input.device === 'touch') navigator.vibrate?.(ms);
};

const rumble = (d, strong, weak, ms) => {
  if (settings().buzz) input.rumble(d.player, game.drivers.length === 2, strong, weak, ms);
};

patchShaders();
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.NoToneMapping; // post.js does it
renderer.setScissorTest(true);
const post = new Post(renderer);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2('#ffffff', 0.0016);
const hemi = new THREE.HemisphereLight('#ffffff', '#888888', 1);
// One sun, two shadow maps: sharp near the car, and wide for everything else.
// The wide one is only drawn again once the car has moved on a way.
const NEAR_HALF = 34;
const WIDE_HALF = 165;
const sun = new THREE.DirectionalLight('#ffffff', 2);
const wideSun = new THREE.DirectionalLight('#ffffff', 1);
for (const [light, half, bias, normal] of [[sun, NEAR_HALF, -0.0005, 0.045], [wideSun, WIDE_HALF, -0.0012, 0.5]]) {
  light.castShadow = true;
  light.shadow.bias = bias;
  light.shadow.normalBias = normal;
  Object.assign(light.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 10, far: 620 });
}
wideSun.shadow.autoUpdate = false;
scene.add(hemi, sun, sun.target, wideSun, wideSun.target);

const audio = new Audio();
const input = new Input();
const showCam = new ShowCam();
const quality = new Quality(applyQuality, input.coarse ? 1 : 2); // phones start a step lower
const puffs = new Puffs();
scene.add(puffs.points);

const game = {
  screen: 'boot', // boot, menu, garage, settings, countdown, race, finish
  mode: 'stage', // stage, rally (the last bar under Stage), drift, duel
  solo: 'stage', // the mode to come back to from Multiplayer
  duel: 'race', // race, rally (the last bar under Race), drift
  region: 'forest',
  stage: STAGES[0],
  tab: 'tune',
  paused: false,
  track: null,
  world: null,
  drivers: [], // everything about each car on the road
  par: 0,
  ghost: null,
  rally: null,
  clock: 0,
};

// ------------------------------------------------------------------ display

function applyQuality(q) {
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, q.ratio));
  post.set(q);
  wideSun.castShadow = q.wide > 0;
  for (const [light, size] of [[sun, q.shadow], [wideSun, q.wide]]) {
    if (!size || light.shadow.mapSize.x === size) continue;
    light.shadow.mapSize.set(size, size);
    light.shadow.map?.dispose();
    light.shadow.map = null;
  }
  wideSun.shadow.needsUpdate = true;
  game.world?.setDetail(q);
  resize();
}

const canvasSize = { w: 0, h: 0 };
function resize() {
  canvasSize.w = innerWidth;
  canvasSize.h = innerHeight;
  renderer.setSize(innerWidth, innerHeight, false);
}

// Pictures made when a stage loads: smaller on phones, which have less memory.
const DETAIL = input.coarse ? { tile: 512, leaf: 1024, sky: 1024, woods: 0.45 } : { tile: 1024, leaf: 1024, sky: 2048, woods: 1 };

const pmrem = new THREE.PMREMGenerator(renderer);
/** Film the stage's own sky and ground, for paint, puddles and ice to reflect. */
function makeReflections() {
  const { world, light } = game;
  game.env?.dispose();
  const room = new THREE.Scene();
  const { mesh, mat } = world.sky;
  const sky = new THREE.Mesh(mesh.geometry, mat);
  const lit = light.color.clone().multiplyScalar(light.dir.y).add(light.ambient).multiplyScalar(1 / Math.PI);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(3000, 24).rotateX(-Math.PI / 2).translate(0, -60, 0), new THREE.MeshBasicMaterial({ color: world.colors.groundA.clone().lerp(world.colors.road, 0.4).multiply(lit).multiplyScalar(0.8) }));
  room.add(sky, floor);
  mat.uniforms.bare.value = 1; // the sun itself is too small and bright for this
  renderer.setScissorTest(false);
  game.env = pmrem.fromScene(room, 0, 1, 5000);
  renderer.setScissorTest(true);
  mat.uniforms.bare.value = 0;
  floor.geometry.dispose();
  floor.material.dispose();
  scene.environment = game.env.texture;
}

// How each region is developed, as a photographer would.
const GRADES = {
  forest: { exposure: 1.18, sat: 1.06, contrast: 0.1, warm: '#fffaf0', cool: '#eef4ff' },
  desert: { exposure: 1.02, sat: 1.0, contrast: 0.1, warm: '#fff7ea', cool: '#f3f0ff' },
  snow: { exposure: 0.98, sat: 1.08, contrast: 0.14, warm: '#fffaf4', cool: '#e8f1ff' },
  coast: { exposure: 1.05, sat: 1.16, contrast: 0.1, warm: '#fffaf0', cool: '#ebf6ff' },
  peaks: { exposure: 1.65, sat: 0.98, contrast: 0.12, warm: '#fff5ea', cool: '#efeaff' },
};

/** Sun, sky light and film for a stage, worked out from its palette. */
function makeLight(track) {
  const p = track.palette;
  const white = new THREE.Color('#ffffff');
  const at = (el) => new THREE.Vector3(Math.sin(p.sunAz) * Math.cos(el), Math.sin(el), Math.cos(p.sunAz) * Math.cos(el));
  // A sun on the horizon looks right in the sky but would leave the road dark.
  const el = Math.max(0.36, p.sunEl);
  const power = p.night ? p.light * 0.85 : p.light * 1.6 * (1 + 0.35 * (1 - Math.min(1, el / 0.7)));
  const light = (game.light = {
    dir: at(el), sky: at(p.sunEl), color: new THREE.Color(p.sun).lerp(white, 0.2).multiplyScalar(power),
    ambient: new THREE.Color(p.skyTop).lerp(new THREE.Color(p.skyLow), 0.45).lerp(white, 0.12).multiplyScalar(p.ambient * (p.night ? 1.5 : 2.3)),
  });
  hemi.color.copy(light.ambient);
  hemi.groundColor.set(p.groundA).lerp(new THREE.Color(p.skyLow), 0.2).multiplyScalar(p.ambient * (p.night ? 0.85 : 0.9));
  hemi.intensity = 1;
  sun.color.copy(light.color);
  sun.intensity = 1;
  const g = GRADES[track.stage.region];
  // Eyes and cameras get used to coloured light, but only part of the way.
  const lit = light.color.clone().multiplyScalar(light.dir.y).add(light.ambient);
  const grey = lit.r * 0.2126 + lit.g * 0.7152 + lit.b * 0.0722;
  post.grade.white.setRGB(...['r', 'g', 'b'].map((k) => (grey / lit[k]) ** (p.night ? 0 : 0.12)));
  Object.assign(post.grade, { exposure: g.exposure * (p.night ? 1.75 : 1), sat: g.sat, contrast: g.contrast });
  post.grade.warm.set(g.warm);
  post.grade.cool.set(g.cool);
  post.sun.dir.copy(light.sky);
  post.sun.color.set(p.sun);
  post.sun.power = p.night ? 0.15 : 0.55;
  airLight.sun.value.copy(light.color);
  airLight.sky.value.copy(light.ambient);
  airLight.dir.value.copy(light.dir);
  document.documentElement.style.setProperty('--field', track.region.accent);
  return light;
}

/** Point a shadow map at a spot, in whole texels so its edges do not crawl. */
function aim(light, half, x, y, z) {
  const texel = (half * 2) / light.shadow.mapSize.x;
  const { dir } = game.light;
  aimRight.set(dir.z, 0, -dir.x).normalize();
  aimUp.crossVectors(dir, aimRight);
  const at = light.target.position.set(x, y, z);
  const [a, b, c] = [at.dot(aimRight), at.dot(aimUp), at.dot(dir)];
  at.set(0, 0, 0).addScaledVector(aimRight, Math.round(a / texel) * texel).addScaledVector(aimUp, Math.round(b / texel) * texel).addScaledVector(dir, c);
  light.position.copy(at).addScaledVector(dir, 330);
}
const aimRight = new THREE.Vector3();
const aimUp = new THREE.Vector3();
const wideAt = new THREE.Vector3(1e9, 0, 0);

function drawView(camera, focus, x, y, w, h, speed) {
  const { world, track } = game;
  const haze = 0.0015 / track.palette.fog ** 2.2;
  scene.fog.color.copy(world.fogColor);
  scene.fog.density = haze;
  world.prepare(camera, haze);
  aim(sun, NEAR_HALF, focus.x + Math.sin(focus.h) * 21, focus.y, focus.z + Math.cos(focus.h) * 21);
  // Two players share the wide map, so it is centred between them.
  const mid = game.drivers.length === 2 ? game.drivers.map((d) => d.model.root.position).reduce((a, b) => a.clone().lerp(b, 0.5)) : focus;
  const [wx, wz] = [mid.x + Math.sin(focus.h) * 60, mid.z + Math.cos(focus.h) * 60];
  if (wideSun.castShadow && Math.hypot(wx - wideAt.x, wz - wideAt.z) > 24) {
    wideAt.set(wx, 0, wz);
    aim(wideSun, WIDE_HALF, wx, focus.y, wz);
    wideSun.shadow.needsUpdate = true;
  }
  // The second sun adds no light; its colour tells the shaders about clouds.
  wideSun.color.setRGB(track.palette.night ? 0 : track.palette.cloud, time.value, 0);
  world.grass.pusher.value.set(focus.x, focus.z, focus.y, 1);
  puffs.mat.uniforms.scale.value = (h * renderer.getPixelRatio()) / Math.tan((camera.fov * Math.PI) / 360) / 2;
  if (game.airBits) game.airBits.mat.uniforms.scale.value = puffs.mat.uniforms.scale.value;
  post.render(scene, camera, x, y, w, h, speed);
}

// ------------------------------------------------------------------- stages

function loadStage(stage) {
  if (game.track?.stage.id === stage.id) return;
  clearDrivers();
  game.world?.dispose();
  if (game.airBits) {
    scene.remove(game.airBits.points);
    game.airBits.dispose();
    game.airBits = null;
  }
  puffs.clear();
  const track = (game.track = new Track(stage));
  scene.environment = null;
  game.world = new World(track, renderer, makeLight(track), DETAIL);
  game.world.setDetail(quality.settings);
  wideAt.set(1e9, 0, 0);
  scene.add(game.world.group);
  if (track.palette.ambientFx !== 'none') {
    game.airBits = new AirBits(track.palette.ambientFx, track.palette.night);
    scene.add(game.airBits.points);
  }
  game.par = parTime(track);
  makeReflections();
}

function clearDrivers() {
  for (const d of game.drivers) {
    d.model.dispose();
    scene.remove(d.marks.mesh);
    d.marks.dispose();
    d.hud?.remove();
  }
  game.drivers = [];
  game.ghostModel?.dispose();
  game.ghostModel = null;
  game.ghost = null;
}

function addDriver(player, { rival = false, levels = save.levels, lat = 0, idx } = {}) {
  const { track } = game;
  const car = new Car(track, levels);
  car.place(idx ?? track.startIdx - 2, lat);
  const model = new CarModel(rival ? RIVAL_LOOK(save.fitted.paint) : lookFor(), { env: game.env.texture, sheet: input.coarse ? 1024 : 2048, mud: track.palette.dust, night: !!track.palette.night, region: track.stage.region, wet: game.world.wet });
  if (track.palette.night) model.addHeadlight(!input.coarse);
  scene.add(model.root);
  const p = track.palette;
  const marks = new TyreMarks(new THREE.Color().setScalar(track.sea ? 0.22 : 0.36));
  scene.add(marks.mesh);
  const d = {
    player, car, model, marks,
    dust: new WheelDust(puffs, p.dust, track.sea),
    cam: new ChaseCam(),
    input: { steer: 0, throttle: 0, brake: 0, hand: false },
    auto: {},
    rules: new RunRules(track),
    notes: new NoteReader(track.notes),
    done: 0,
  };
  d.cam.view = +settings().camera;
  game.drivers.push(d);
  return d;
}

// ------------------------------------------------------------------ screens

function setScreen(name) {
  // Leaving the garage takes off anything that was only being tried on.
  if (game.screen === 'garage' && name !== 'garage') wear(null);
  game.screen = name;
  document.body.dataset.screen = name;
  input.racing = name === 'race' || name === 'countdown';
  input.release();
}

function show(html) {
  $('#ui').innerHTML = html;
  focusMain();
}
/** Ready for the Enter key or a gamepad; pointless, and a stray ring, on touch. */
function focusMain() {
  if (input.device !== 'touch') $('#ui [data-main]')?.focus({ preventScroll: true });
}

function selectedStage() {
  if (rallying()) return regionStages(game.region)[0];
  const pick = stageById(game.pick?.[game.region]);
  return pick ?? regionStages(game.region)[0];
}

function openMenu() {
  game.rally = null;
  game.paused = false;
  setScreen('menu');
  const stage = selectedStage();
  game.stage = stage;
  const ready = game.track?.stage.id === stage.id;
  document.documentElement.style.setProperty('--field', REGIONS[stage.region].accent);
  const draw = () => show(ui.menuScreen({ ...game, track: game.track?.stage.id === stage.id ? game.track : null }));
  draw();
  const build = () => {
    if (game.stage !== stage || !['menu', 'garage', 'settings'].includes(game.screen)) return;
    loadStage(stage);
    startShow();
    if (game.screen === 'menu') $('#brief').innerHTML = ui.brief(game);
    focusMain();
  };
  clearTimeout(game.building);
  // Let the menu paint first, and skip stages that are only being passed over.
  if (ready) build();
  else game.building = setTimeout(build, 130);
}

/** The car driving itself behind the menu. */
function startShow() {
  clearDrivers();
  game.world.resetGates();
  puffs.clear();
  const d = addDriver(0, { idx: game.track.startIdx + 6 });
  d.car.place(game.track.startIdx + 6, 0, 14);
  audio.playMusic('menu', game.stage.region, game.stage.seed);
}

function openGarage() {
  setScreen('garage');
  lookAt(null);
}
/** Show an upgrade or part before it is bought; null goes back to the real car. */
function lookAt(id) {
  wear(id);
  redrawKeepingPlace(ui.garageScreen(game.tab, id));
  // The card may have opened on top of what was pressed.
  if (id) $('.item[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
}
function wear(id) {
  const { tab } = game;
  const fitted = id && tab !== 'tune' ? { ...save.fitted, [tab]: id } : save.fitted;
  const worn = JSON.stringify(fitted);
  game.preview = id;
  showCam.focus = id ? (tab === 'tune' ? id : tab) : null;
  if (worn === (game.worn ?? JSON.stringify(save.fitted))) return;
  game.worn = worn;
  game.drivers[0]?.model.setLook(lookFor(fitted));
}

function begin() {
  if (game.building) clearTimeout(game.building);
  audio.unlock();
  game.rally = rallying() ? { region: game.region, legs: [] } : null;
  startRace(selectedStage());
}

function startRace(stage) {
  game.stage = stage;
  loadStage(stage);
  clearDrivers();
  puffs.clear();
  game.paused = false;
  const duel = game.mode === 'duel';
  const drift = drifting();
  const { track, world } = game;
  world.resetGates();
  // A duel is about the drivers, so both get a standard car.
  if (duel) {
    addDriver(0, { levels: {}, lat: -1.9 });
    addDriver(1, { levels: {}, lat: 1.9, rival: true });
  } else addDriver(0);
  $('#huds').className = duel ? 'two' : '';
  document.body.classList.toggle('split', duel);
  // Who is ahead overall, which the road alone does not show in a rally.
  game.live = duel && game.rally ? new LiveGap(track.n, game.rally.legs) : null;
  for (const d of game.drivers) {
    d.gap = game.live && game.rally.legs.length ? game.live.for(d.player) : null;
    d.drift = drift ? new DriftScore(track) : null;
    d.hud = new Hud($('#huds'), track, d.player, drift);
    d.hud.el.classList.toggle('duo', duel);
    input.bindTouch(d.hud.el, d.player);
  }
  document.body.classList.toggle('auto', autoOn());
  // The ghost is of your fastest run, which is no use for scoring drifts against.
  const chase = !duel && !drift;
  game.recorder = chase ? new GhostRecorder() : null;
  game.ghost = chase && settings().ghost ? loadGhost(track) : null;
  if (game.ghost) {
    game.ghostModel = new CarModel(lookFor(), { ghost: true });
    scene.add(game.ghostModel.root);
  }
  game.auto = autoOn();
  game.tutorial = duel ? null : new Tutorial(drift);
  game.gap = null;
  game.count = 3.6;
  game.lit = 0;
  accumulator = 0;
  show('');
  setScreen('countdown');
  audio.playMusic('race', stage.region, stage.seed);
  input.flush();
}

function finishRace() {
  setScreen('finish');
  const { stage, par, track } = game;
  const scores = drifting() ? game.drivers.map((d) => driftResult(d.drift, d.rules.total, par)) : null;
  if (game.mode === 'duel') {
    audio.finish(true);
    if (game.rally) {
      const { region, legs } = game.rally;
      const runs = game.drivers.map((d) => d.rules);
      legs.push({ name: stage.name, times: legTimes(runs), in: runs.map((r) => r.finished) });
      show(ui.duelRallyScreen({ region, legs, runs, next: regionStages(region)[legs.length] }));
      return;
    }
    show(ui.duelScreen({ stage, runs: game.drivers.map((d) => d.rules), scores }));
    return;
  }
  const { rules } = game.drivers[0];
  const next = STAGES[(STAGES.indexOf(stage) + 1) % STAGES.length];
  if (scores) {
    const targets = driftTargets(track, par);
    const result = recordDrift(stage, scores[0].score, targets);
    const pay = payFor({ result, clean: rules.clean });
    bank(pay);
    audio.finish(!!result.gained || result.pb);
    show(ui.driftScreen({ stage, run: scores[0], result, targets, pay, next }));
    showRank(sendScore(driftBoard(stage.id), scores[0].score));
    return;
  }
  const result = recordRun(stage, rules.total, par);
  if (result.pb) saveGhost(stage, game.recorder.encode(rules.total));
  const pay = payFor({ result, clean: rules.clean });
  bank(pay);
  let rally = null;
  if (game.rally) {
    const r = game.rally;
    r.legs.push({ name: stage.name, times: [rules.total] });
    const stages = regionStages(r.region);
    rally = { driven: r.legs.length, total: clockOf(r.legs), done: r.legs.length === stages.length, nextName: stages[r.legs.length]?.name };
  }
  const sent = sendScore(stage.id, rules.total * 1000);
  // File the whole rally now: the clock on this screen looks final, so the
  // player may well leave without going on to the rally's own result.
  if (rally?.done) {
    const { region } = game.rally;
    const filed = recordRally(region, rally.total);
    const earned = payForRally(filed);
    bank(earned);
    game.rally.end = { total: rally.total, result: filed, pay: earned, sent: sendScore(rallyBoard(region), rally.total * 1000) };
  }
  audio.finish(!!result.gained || result.pb);
  show(ui.resultScreen({ stage, rules, result, par, pay, rally, next, track }));
  showRank(sent);
}

/** Put the player's rank on the button once the run that was sent has one. */
async function showRank(sent) {
  const button = $('#board');
  const rank = await sent;
  if (rank) button.textContent = `Leaderboard: #${rank}`;
}

function rallyNext() {
  const r = game.rally;
  const stages = regionStages(r.region);
  if (r.legs.length < stages.length) return startRace(stages[r.legs.length]);
  const { sent, ...end } = r.end;
  audio.finish(end.result.pb);
  show(ui.rallyScreen({ region: r.region, legs: r.legs, ...end }));
  showRank(sent);
}

function setPause(on) {
  if (!input.racing || game.paused === on) return;
  game.paused = on;
  input.release();
  audio.pause(on);
  show(on ? ui.pauseScreen() : '');
}

function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('on'), 1800);
}

// ------------------------------------------------------------------ presses

const redrawKeepingPlace = (html) => {
  const side = $('.side');
  const top = side?.scrollTop ?? 0;
  const f = document.activeElement?.dataset;
  const mark = f?.act ? `[data-act="${f.act}"]${f.v ? `[data-v="${CSS.escape(f.v)}"]` : ''}` : null;
  $('#ui').innerHTML = html;
  if ($('.side')) $('.side').scrollTop = top;
  if (mark) $(mark)?.focus({ preventScroll: true });
};

const actions = {
  none() {},
  board: openBoard,
  mode(v) {
    game.mode = v;
    openMenu();
  },
  multi() {
    if (game.mode !== 'duel') game.solo = game.mode;
    game.mode = 'duel';
    openMenu();
  },
  solo() {
    game.mode = game.solo;
    openMenu();
  },
  duel(v) {
    game.duel = v;
    openMenu();
  },
  region(v) {
    game.region = v;
    openMenu();
  },
  pick(v) {
    // Picking a stage steps off the rally bar below it.
    if (game.mode === 'rally') game.mode = 'stage';
    else if (game.mode === 'duel' && game.duel === 'rally') game.duel = 'race';
    game.pick = { ...game.pick, [game.region]: v };
    openMenu();
  },
  start: begin,
  garage: openGarage,
  settings() {
    game.armed = false;
    setScreen('settings');
    show(ui.settingsScreen(false, autoOn()));
  },
  menu() {
    // Drop the finished race, so the stage starts its show again.
    openMenu();
  },
  tab(v) {
    game.tab = v;
    lookAt(null);
  },
  // Trying something on costs nothing. Only confirm spends credits.
  look(v) {
    const worn = game.tab !== 'tune' && save.fitted[game.tab] === v;
    lookAt(worn ? null : v);
  },
  unlook: () => lookAt(null),
  confirm() {
    const { tab, preview } = game;
    if (!preview) return;
    const owned = tab !== 'tune' && owns(tab, preview);
    if (!(tab === 'tune' ? buyUpgrade(preview) : takePart(tab, preview))) return audio.click('no');
    audio.click('buy');
    game.drivers[0]?.car.setLevels(save.levels);
    const name = tab === 'tune' ? `${UPGRADES[preview].name} level ${save.levels[preview]}` : itemFor(tab, preview).name;
    lookAt(null);
    toast(owned ? `${name} fitted` : `${name} bought and fitted`);
  },
  toggle(v) {
    settings()[v] = !(v === 'auto' ? autoOn() : settings()[v]);
    changed(v);
    redrawKeepingPlace(ui.settingsScreen(false, autoOn()));
  },
  tips() {
    save.seen = {};
    persist();
    toast('Tips will show on your next run');
  },
  wipe() {
    if (!game.armed) {
      game.armed = true;
      return redrawKeepingPlace(ui.settingsScreen(true, autoOn()));
    }
    game.armed = false;
    wipe();
    wipeGhosts();
    game.drivers[0]?.model.setLook(lookFor());
    redrawKeepingPlace(ui.settingsScreen(false, autoOn()));
    toast('Progress erased');
  },
  pause: () => setPause(true),
  resume: () => setPause(false),
  restart() {
    audio.pause(false);
    if (game.rally) {
      // A rally restarts from its first stage: it is one clock.
      game.rally = { region: game.rally.region, legs: [] };
      return startRace(regionStages(game.rally.region)[0]);
    }
    startRace(game.stage);
  },
  quit() {
    audio.pause(false);
    openMenu();
  },
  fullscreen() {
    if (document.fullscreenElement) return document.exitFullscreen();
    // Landscape suits driving; phones that cannot lock it just carry on.
    document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).then(() => screen.orientation?.lock?.('landscape')).catch(() => {});
  },
  rallynext: rallyNext,
  next() {
    const next = STAGES[(STAGES.indexOf(game.stage) + 1) % STAGES.length];
    game.region = next.region;
    game.pick = { ...game.pick, [next.region]: next.id };
    startRace(next);
  },
};

function changed(key) {
  const s = settings();
  if (key === 'music' || key === 'sound') audio.setVolume({ music: s.music, sound: s.sound });
  if (key === 'quality') quality.setMode(s.quality);
  if (key === 'auto') document.body.classList.toggle('auto', autoOn());
  persist();
}

document.addEventListener('click', (e) => {
  const el = e.target.closest?.('[data-act]');
  if (!el || el.disabled) return;
  audio.unlock();
  if (el.dataset.act !== 'confirm') audio.click(['start', 'restart', 'rallynext', 'next'].includes(el.dataset.act) ? 'ok' : 'move');
  actions[el.dataset.act]?.(el.dataset.v);
});
document.addEventListener('input', (e) => {
  const k = e.target.dataset?.set;
  if (!k) return;
  const v = e.target.value;
  settings()[k] = e.target.type === 'range' || k === 'camera' ? +v : v;
  changed(k);
});
addEventListener('pointerdown', (e) => {
  audio.unlock();
  input.device = e.pointerType === 'mouse' ? 'keyboard' : 'touch';
  document.body.classList.toggle('touch', input.device === 'touch');
});
// iOS only lets sound start when the finger comes up.
addEventListener('touchend', () => audio.unlock(), { passive: true });
for (const ev of ['gesturestart', 'contextmenu']) addEventListener(ev, (e) => e.preventDefault());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    setPause(true);
    audio.quiet();
  }
});

input.onKey = (e) => {
  audio.unlock();
  if (e.code === 'KeyM') toast(audio.toggleMute() ? 'Sound off' : 'Sound on');
  if (input.racing) {
    if (e.code === 'Escape' || (e.code === 'KeyP' && game.mode !== 'duel')) setPause(!game.paused);
    if (e.code === 'KeyC' && !game.paused) cycleCamera();
    if (e.code === 'Escape' || !game.paused) return;
  } else if (e.code === 'Escape' && (['garage', 'settings', 'finish'].includes(game.screen) || (game.screen === 'menu' && game.mode === 'duel'))) return goBack();
  const dir = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[e.code];
  if (dir && !/^(INPUT|SELECT)$/.test(document.activeElement?.tagName)) {
    e.preventDefault();
    moveFocus(dir);
  }
};

/** Back out of a preview first, then out of the screen. */
function goBack() {
  if (game.screen === 'garage' && game.preview) lookAt(null);
  else if (game.screen === 'menu') actions.solo();
  else openMenu();
}

function cycleCamera() {
  const view = (game.drivers[0].cam.view + 1) % 3;
  settings().camera = view;
  persist();
  for (const d of game.drivers) {
    d.cam.view = view;
    d.cam.snap();
  }
}

/** Arrow keys and the d-pad step to the nearest button that way. */
function moveFocus(dir) {
  const all = [...document.querySelectorAll('#ui button:not(:disabled), #ui input, #ui select')].filter((el) => el.offsetParent);
  if (!all.length) return;
  const cur = all.includes(document.activeElement) ? document.activeElement : null;
  if (!cur) return all[0].focus();
  const c = cur.getBoundingClientRect();
  const [cx, cy] = [c.left + c.width / 2, c.top + c.height / 2];
  const [dx, dy] = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[dir];
  let best = null;
  let score = Infinity;
  for (const el of all) {
    if (el === cur) continue;
    const r = el.getBoundingClientRect();
    // Measure to the nearest edge, so wide buttons are not unfairly far.
    const nx = clamp(cx, r.left, r.right) - cx;
    const ny = clamp(cy, r.top, r.bottom) - cy;
    const ox = r.left + r.width / 2 - cx;
    const oy = r.top + r.height / 2 - cy;
    if ((dx ? ox * dx : oy * dy) < 4) continue;
    const s = Math.abs(dx ? ox : oy) + 2.5 * Math.abs(dx ? ny : nx);
    if (s < score) {
      score = s;
      best = el;
    }
  }
  best?.focus();
}

function padMenu() {
  for (const p of input.menuPresses()) {
    if (input.racing && !game.paused) {
      if (p === 'start') setPause(true);
      continue;
    }
    if (['up', 'down', 'left', 'right'].includes(p)) moveFocus(p);
    else if (p === 'ok') document.activeElement?.closest?.('#ui') && document.activeElement.click();
    else if (p === 'start' && game.paused) setPause(false);
    else if (p === 'back') {
      if (game.paused) setPause(false);
      else if (game.screen !== 'menu' || game.mode === 'duel') goBack();
    }
  }
}

// ------------------------------------------------------------------ physics

/** One fixed step of the world. Everything that affects a time happens here. */
function stepPhysics() {
  const { drivers, track, screen } = game;
  if (screen === 'countdown') return;
  const racing = screen === 'race';
  for (const d of drivers) {
    let inp;
    if (racing && !d.rules.finished) inp = d.input;
    else if (racing || screen === 'finish' || screen === 'garage') inp = autopilot(d.car, { stop: true, out: d.auto });
    else {
      inp = autopilot(d.car, { pace: 0.92, out: d.auto });
      if (d.car.idx > track.finishIdx + 20 || (d.car.speed < 0.5 && d.auto.throttle > 0.9 && (d.stuck = (d.stuck ?? 0) + STEP) > 3)) {
        d.car.place(track.startIdx + 6, 0, 14);
        d.stuck = 0;
        d.marks.last = null;
      }
    }
    if (racing && !d.rules.finished && game.auto) {
      // Work on a copy: the driver's own input is only read once per frame.
      Object.assign(d.auto, d.input);
      inp = autoAccelerate(d.car, d.auto, !!d.drift);
      // Nobody is holding a throttle, so nobody would know to let go of it:
      // a car wedged against something is put back without being asked.
      d.stuck = d.car.speed < 1.2 && d.auto.throttle > 0.9 ? (d.stuck ?? 0) + STEP : 0;
      if (d.stuck > STUCK_TIME) {
        d.stuck = 0;
        resetCar(d, 'Stuck');
      }
    }
    d.car.step(STEP, inp);
  }
  if (drivers.length === 2) bumpCars(drivers[0].car, drivers[1].car);
  if (racing) {
    for (const d of drivers) {
      if (d.rules.finished) continue;
      for (const e of d.rules.step(d.car, STEP)) onRule(d, e);
      if (d.drift && !d.rules.finished) for (const e of d.drift.step(d.car, STEP)) onDrift(d, e);
      if (game.recorder && !d.rules.finished) game.recorder.step(d.car, d.rules);
      game.live?.step(d.player, d.rules.finished ? game.track.n : d.car.idx, d.rules.total);
    }
  }
  for (const d of drivers) {
    for (const e of d.car.events) onCar(d, e);
    d.car.events.length = 0;
  }
}

function onRule(d, e) {
  const { hud, rules } = d;
  if (e.type === 'gate' || e.type === 'miss') {
    const i = game.track.gates.indexOf(e.gate);
    const state = e.type === 'gate' ? 1 : 2;
    hud.gate(i, state);
    if (game.drivers.length === 1) game.world.setGate(i, state);
    if (state === 1) audio.gate();
    else {
      audio.miss();
      buzz([40, 50, 40]);
      hud.flash(`Missed gate +${MISS_PENALTY} s`, true);
    }
  } else if (e.type === 'lost') resetCar(d, e.why === 'sea' ? 'In the sea' : 'Off course');
  else if (e.type === 'finish') {
    game.recorder?.push(d.car, rules);
    if (d.drift) for (const x of d.drift.bank()) onDrift(d, x);
    hud.flash('Finish', false, 3);
    d.done = 0;
  }
}

function resetCar(d, why = 'Reset') {
  if (d.drift) for (const x of d.drift.lose('reset')) onDrift(d, x);
  d.car.place(d.car.idx);
  d.rules.addReset();
  d.cam.snap();
  d.marks.last = null;
  d.hud.flash(`${why} +${RESET_PENALTY} s`, true);
  audio.resetCar();
}

function onDrift(d, e) {
  if (e.type === 'link') return audio.link(e.mult);
  d.hud.chainEnd(e);
  if (e.type === 'bank') return audio.banked();
  audio.chainLost();
  buzz(60);
}

function onCar(d, e) {
  if (game.screen === 'menu' || game.screen === 'garage' || game.screen === 'settings') return;
  if (e.type === 'shift') audio.shift(d.player, e.up);
  else if (e.type === 'hit') {
    audio.hit(e.power, e.kind);
    buzz(20 + e.power * 90);
    rumble(d, 0.3 + e.power, 0.4, 90 + e.power * 160);
    d.rules.hits++;
    if (e.power > 0.15) d.dust.burst(d.car, e.power);
  } else if (e.type === 'land' && e.power > 0.08) {
    audio.land(e.power);
    if (e.power > 0.25) buzz(18);
    rumble(d, e.power, 0.2, 110);
    d.dust.burst(d.car, e.power * 0.7);
  }
}

// ---------------------------------------------------------------- main loop

let last = 0;
let accumulator = 0;

function readInputs() {
  const duel = game.drivers.length === 2;
  for (const d of game.drivers) {
    input.read(d.player, duel, d.input);
    if (d.input.reset && game.screen === 'race' && !d.rules.finished) resetCar(d);
  }
  document.body.classList.toggle('touch', input.device === 'touch');
}

/** Once per screen refresh: catch the physics up, then draw. */
function frame(ms) {
  requestAnimationFrame(frame);
  const real = Math.min(1, (ms - last) / 1000 || 0);
  last = ms;
  // After a hitch, slow down rather than leap ahead.
  const dt = Math.min(real, 0.1);
  padMenu();
  // Phones change size without always saying so: turning, or a bar sliding away.
  if (canvasSize.w !== innerWidth || canvasSize.h !== innerHeight) resize();
  if (!game.track || !game.drivers.length) return;
  const { drivers, screen } = game;

  // Through a gamepad you feel the grass, and the tyres letting go.
  if (!game.paused && screen === 'race' && (game.feel = (game.feel ?? 0) + dt) > 0.1) {
    game.feel = 0;
    for (const { car, rules, player } of drivers) {
      const rub = car.air || rules.finished ? 0 : Math.min(1, car.speed / 15) * (car.ground.rough * 0.45 + Math.max(0, Math.abs(car.slip) - 0.15) * 0.5);
      if (rub > 0.04) rumble({ player }, rub * 0.5, rub, 120);
    }
  }

  if (!game.paused) {
    if (input.racing) readInputs();
    if (screen === 'countdown') countdown(dt);
    accumulator += dt;
    while (accumulator >= STEP) {
      stepPhysics();
      accumulator -= STEP;
    }
    time.value += dt;
    if (game.screen === 'race') watchFinish(dt);
  }
  input.flush();
  // stepPhysics may have replaced the drivers through a screen change.
  draw(game.paused ? 0 : dt, game.drivers.length ? game.drivers : drivers);
  quality.update(real);
}

function countdown(dt) {
  game.count -= dt;
  const lit = Math.min(3, Math.max(0, Math.floor(3.9 - game.count)));
  for (const d of game.drivers) {
    // Let the engine rev on the line without moving the car.
    d.car.throttle = d.input.throttle;
    d.car.rpm += (0.17 + d.input.throttle * 0.72 - d.car.rpm) * Math.min(1, dt * 7);
    d.hud.lights(game.count <= 0 ? 'go' : lit);
  }
  if (lit > game.lit) {
    game.lit = lit;
    audio.count(false);
  }
  if (game.count <= 0) {
    audio.count(true);
    setScreenRace();
  }
}
function setScreenRace() {
  // Keys held since the lights must keep working, so do not release them.
  game.screen = 'race';
  document.body.dataset.screen = 'race';
  accumulator = 0;
  game.since = 0;
}

/** Leave a moment after the line, and do not wait forever in a duel. */
function watchFinish(dt) {
  game.since += dt;
  if (game.since > 0.9) for (const d of game.drivers) d.hud.lights(null);
  for (const d of game.drivers) if (d.rules.finished) d.done += dt;
  const ins = game.drivers.filter((d) => d.rules.finished);
  if (ins.length === game.drivers.length && ins.every((d) => d.done > 1.7)) return finishRace();
  if (ins.length && ins.length < game.drivers.length) {
    const left = WAIT - Math.max(...ins.map((d) => d.done));
    const other = game.drivers.find((d) => !d.rules.finished);
    if (left < 10) other.hud.flash(`${Math.ceil(left)}`, true, 0.3);
    if (left <= 0) finishRace();
  }
}

function draw(dt, drivers) {
  const alpha = clamp(accumulator / STEP, 0, 1);
  const { track, screen } = game;
  const show = !input.racing && screen !== 'finish';
  for (const d of drivers) {
    d.model.pose(d.car, screen === 'countdown' ? 1 : alpha);
    if (dt) {
      d.dust.update(d.car, dt, show ? 0.7 : 1);
      if (screen !== 'countdown') d.marks.update(d.car, track);
    }
  }
  if (dt) {
    steam(dt, drivers[0].car);
    puffs.update(dt);
  }
  drawGhost(drivers[0]);

  const w = innerWidth;
  const h = innerHeight;
  if (show) {
    const portrait = w < 760 && h > w;
    const side = document.querySelector('.side')?.getBoundingClientRect();
    const garage = screen === 'garage';
    const lowered = portrait && garage;
    const film = {
      garage,
      left: portrait ? 0 : (side?.width ?? 0) / w,
      card: garage && !lowered && !!game.preview,
      bottom: lowered ? 0.6 : (document.querySelector('#brief')?.getBoundingClientRect().height ?? 0) / h,
    };
    showCam.film(drivers[0].model.root, track, dt, w, h, film);
    const p = drivers[0].model.root.position;
    drawView(showCam.camera, { x: p.x, y: p.y, z: p.z, h: showCam.camera.rotation.y }, 0, 0, w, h, garage ? 0 : 0.4);
  } else {
    const n = drivers.length;
    const across = w >= h;
    drivers.forEach((d, i) => {
      const vw = n === 2 && across ? w / 2 : w;
      const vh = n === 2 && !across ? h / 2 : h;
      const x = across ? i * vw : 0;
      const y = across ? 0 : (n - 1 - i) * vh;
      d.cam.follow(d.model.root, d.car, track, dt || 1e-4, vw / vh);
      const p = d.model.root.position;
      drawView(d.cam.camera, { x: p.x, y: p.y, z: p.z, h: d.cam.angle }, x, y, vw, vh, 0.55);
    });
    if (screen !== 'finish') for (const d of drivers) updateHud(dt, d);
  }
  const loud = show || game.paused ? 0 : screen === 'finish' ? 0.35 : 1;
  audio.update(drivers.map((d) => d.car), track.region.surface, dt || 1e-3, loud);
}

function drawGhost(d) {
  const { ghost, ghostModel } = game;
  if (!ghost) return;
  const f = game.screen === 'race' || game.screen === 'countdown' ? ghost.at(game.screen === 'race' ? d.rules.raw : 0) : null;
  // Fade out of the way when it would sit on top of the player's car.
  const near = f ? Math.hypot(f.x - d.car.x, f.z - d.car.z) : 0;
  ghostModel.root.visible = !!f && near > 1.2;
  if (!f) return;
  ghostModel.poseGhost(f);
  ghostModel.mats.body.opacity = clamp((near - 1.2) / 7, 0, 1) * 0.3;
  game.ghostAt = ghostIdx(f);
}
const ghostIdx = (f) => {
  const i = game.track.nearest(f.x, f.z);
  return i < 0 ? game.ghostAt : i;
};

function updateHud(dt, d) {
  const { ghost, rally, tutorial, screen } = game;
  const s = settings();
  const notes = d.notes.update(d.car.idx);
  if (ghost && screen === 'race' && !d.rules.finished) {
    // Four times a second is as fast as anyone can read it.
    game.gapWait = (game.gapWait ?? 0) - dt;
    if (d.rules.raw > 2 && (game.gapWait <= 0 || game.gap === null)) {
      game.gap = ghost.gap(d.car.idx, d.rules.total);
      game.gapWait = 0.25;
    }
  }
  if (game.live && screen === 'race' && !d.rules.finished) {
    d.gapWait = (d.gapWait ?? 0.25) - dt;
    if (d.gapWait <= 0) {
      d.gap = game.live.for(d.player);
      d.gapWait = 0.25;
    }
  }
  d.hud.update(dt, {
    car: d.car, rules: d.rules, notes, gap: game.live ? d.gap : game.gap, ghostIdx: ghost && screen === 'race' ? game.ghostAt : null, units: s.units,
    base: rally ? clockOf(rally.legs, d.player) : 0, showNotes: s.notes, drift: d.drift,
  });
  if (tutorial && screen === 'race' && !d.rules.finished) {
    const g = game.track.gates[d.rules.nextGate];
    d.hud.tip(tutorial.update(dt, { car: d.car, rules: d.rules, next: notes[0], gateDist: g ? (g.idx - d.car.idx) * SPACING : 999, drift: d.drift }, input.device, game.auto));
  } else d.hud.tip('');
}

const steamColor = new THREE.Color('#e9e2dc');
/** Volcanic vents near the car breathe out steam. */
function steam(dt, car) {
  for (const v of game.world.vents) {
    if (Math.abs(v.x - car.x) > 130 || Math.abs(v.z - car.z) > 130 || Math.random() > dt * 5) continue;
    puffs.spawn(v.x, v.y + 1.1 * v.s, v.z, Math.random() - 0.5, 3 + Math.random() * 1.6, Math.random() - 0.5, { color: steamColor, size: 0.9, grow: 4.5, life: 2.6, alpha: 0.3 });
  }
}

// --------------------------------------------------------------------- boot

async function boot() {
  document.body.classList.toggle('touch', input.coarse);
  audio.setVolume({ music: settings().music, sound: settings().sound });
  // Signs beside the road are drawn with this font, so have it ready.
  await Promise.race([
    Promise.all([500, 600, 800].map((w) => document.fonts.load(`${w} 20px "Saira Condensed"`))).catch(() => {}),
    new Promise((r) => setTimeout(r, 1500)),
  ]);
  quality.setMode(settings().quality);
  applyQuality(quality.settings);
  loadStage(selectedStage());
  openMenu();
  requestAnimationFrame(frame);
  sendPast();
}

canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  toast('Graphics were interrupted. Reload to carry on.');
});

/** Let the built-in driver, or another, take a race forward by some seconds, at once. */
function drive(seconds, pace = 1, by = (d) => autopilot(d.car, { pace, out: d.input })) {
  if (game.screen === 'countdown') game.count = 0;
  if (game.screen === 'countdown') countdown(0);
  for (let i = 0; i < seconds / STEP && game.screen === 'race'; i++) {
    for (const d of game.drivers) by(d);
    stepPhysics();
  }
}

// For poking at the game from the console, and for the browser test.
globalThis.rookRally = { game, save, input, quality, actions, startRace, renderer, post, drive, view: (angle) => (showCam.fixed = angle) };

boot().catch((err) => {
  console.error(err);
  $('#ui').innerHTML = '<div class="boot"><h1>Rook Rally</h1><p>This browser could not start 3D graphics. Try another one, or turn on hardware acceleration.</p></div>';
});
