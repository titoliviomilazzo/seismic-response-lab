import * as THREE from "three";
import data from "./scenarios.json";

const byId = (id) => document.getElementById(id);
const viewport = byId("viewport");
const fallbackCanvas = byId("fallback");
const waveform = byId("trace");
const scrub = byId("scrub");
const playback = byId("play");
const recordSelect = byId("record");
const floorSelect = byId("floors");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

let floors, multiplier = 2, wave, building, exaggeration;
let time = 0;
let playing = false;
let request;
let scene3D = null;

const fmt = (n, digits = 2) => Number(n).toFixed(digits);

function axisFor(strongest) {
  const ticks = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 20];
  return ticks.find((tick) => tick * 3 > strongest) ?? Math.ceil(strongest / 3);
}

function updateSummary() {
  for (const button of document.querySelectorAll("[data-case]")) {
    button.setAttribute("aria-pressed", String(Number(button.dataset.case) === multiplier));
  }
  const axisStep = axisFor(Math.max(...building.idr) * 3);
  const axisMax = 3 * axisStep;
  const decimals = axisStep === 0.05 || axisStep === 0.25 ? 2 : axisStep < 1 ? 1 : 0;
  byId("case-label").textContent = fmt(data.basePga * multiplier) + " g";
  byId("peak-value").innerHTML = fmt(Math.max(...building.idr) * multiplier) + "<small>%</small>";
  byId("peak-floor").textContent = building.peakFloor + "층 · " + fmt(building.peakAt, 2) + "초에 최대";
  byId("roof-value").innerHTML = fmt(building.roofMm * multiplier, 1) + "<small>mm</small>";
  byId("drift-plot").replaceChildren(...building.idr.map((base, i) => {
    const value = base * multiplier;
    const row = document.createElement("div");
    row.className = "plot-row" + (i + 1 === building.peakFloor ? " peak" : "");
    row.setAttribute("role", "listitem");
    row.setAttribute("aria-label", (i + 1) + "층 " + fmt(value) + "%, 0.12 g 기준 " + fmt(base) + "%");
    row.innerHTML = '<span class="storey">' + (i + 1) + '층</span><span class="track" aria-hidden="true"><i class="bar"></i><i class="reference"></i></span><span class="number">' + fmt(value) + '%</span>';
    row.querySelector(".bar").style.width = (value / axisMax * 100) + "%";
    row.querySelector(".reference").style.width = (base / axisMax * 100) + "%";
    return row;
  }).reverse());
  byId("drift-ticks").replaceChildren(...[0, 1, 2, 3].map((index) => {
    const tick = document.createElement("span");
    tick.textContent = index ? fmt(index * axisStep, decimals) + (index === 3 ? "%" : "") : "0";
    return tick;
  }));
  byId("wave-desc").textContent = wave.label + " · " + wave.description;
  byId("fact-pga").textContent = fmt(data.basePga * multiplier) + " g";
  byId("fact-length").textContent = wave.duration + "초";
  byId("fact-duration").textContent = fmt(wave.d75, 2) + "초";
  byId("fact-period").textContent = fmt(building.t1, 2) + "초";
  byId("fact-sa").textContent = fmt(building.sa * multiplier, 3) + " g";
  byId("exaggeration").textContent = "변위 확대 ×" + exaggeration;
  byId("scene-mode").textContent = scene3D ? "가상 " + floors + "층 골조" : "가상 " + floors + "층 · 2D";
  scrub.max = String(wave.duration);
}

function canvasContext(canvas) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const size = [Math.round(width * dpr), Math.round(height * dpr)];
  if (canvas.width !== size[0] || canvas.height !== size[1]) {
    canvas.width = size[0];
    canvas.height = size[1];
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return { ctx, width, height };
}

function drawWave() {
  const { ctx, width, height } = canvasContext(waveform);
  const left = 34;
  const top = 10;
  const areaWidth = width - 49;
  const areaHeight = height - 27;
  const x = (t) => left + t / wave.duration * areaWidth;
  const y = (a) => top + (0.4 - a) / 0.8 * areaHeight;
  ctx.font = '11px "IBM Plex Sans KR","Malgun Gothic",sans-serif';
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (const tick of [0.4, 0, -0.4]) {
    ctx.fillStyle = "#4e6069";
    ctx.fillText(tick === 0 ? "0" : tick.toFixed(1), left - 7, y(tick));
    ctx.strokeStyle = tick ? "#e1e8eb" : "#adbdc4";
    ctx.beginPath(); ctx.moveTo(left, y(tick)); ctx.lineTo(left + areaWidth, y(tick)); ctx.stroke();
  }
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "center";
  for (let i = 0; i <= 4; i++) {
    const t = wave.duration / 4 * i;
    ctx.fillText(i === 4 ? t + "초" : String(t), x(t), height - 2);
  }
  ctx.strokeStyle = "#1b6c80";
  ctx.lineWidth = 1.65;
  ctx.beginPath();
  wave.acc.forEach((a, i) => {
    const point = [x(i * data.dt), y(a * multiplier)];
    if (i) ctx.lineTo(...point);
    else ctx.moveTo(...point);
  });
  ctx.stroke();
  ctx.strokeStyle = "#29444f";
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(x(time), top); ctx.lineTo(x(time), top + areaHeight); ctx.stroke();
}

function drawElevation(offsets, floorHeight) {
  const { ctx, width, height } = canvasContext(fallbackCanvas);
  const unit = Math.min(width / 9, height / 7);
  const center = width * 0.46;
  const base = height * 0.90;
  const point = (horizontal, floor) => [center + horizontal * unit, base - floor * floorHeight * unit];
  const line = (a, b) => {
    ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke();
  };
  ctx.strokeStyle = "#9aadb5";
  line(point(-3.5, 0), point(3.6, 0));
  ctx.setLineDash([4, 4]);
  for (const axis of [-1.7, 0, 1.7]) line(point(axis, 0), point(axis, floors));
  ctx.setLineDash([]);
  for (let floor = 1; floor <= floors; floor++) {
    ctx.strokeStyle = floor === building.peakFloor ? "#1b6c80" : "#385360";
    ctx.lineWidth = floor === building.peakFloor ? 3.5 : 2.4;
    for (const axis of [-1.7, 0, 1.7]) {
      line(point(axis + offsets[floor - 1], floor - 1), point(axis + offsets[floor], floor));
    }
    line(point(-1.85 + offsets[floor], floor), point(1.85 + offsets[floor], floor));
  }
}

function createScene() {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.65));
  renderer.setClearColor(0xe8eff1);
  renderer.domElement.setAttribute("role", "img");
  renderer.domElement.setAttribute("aria-label", "가상 전단 골조의 기준 형상과 확대 변형 형상");
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-4, 4, 4, -4, 0.1, 90);
  camera.position.set(10, 7.5, 19);
  camera.lookAt(0, 2.95, 0);
  scene.add(new THREE.HemisphereLight(0xfafbff, 0x7c8990, 2.25));
  const key = new THREE.DirectionalLight(0xffffff, 2.0);
  key.position.set(-7, 12, 8);
  scene.add(key);

  const material = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.85 });
  const frame = material(0x334c5a);
  const steel = material(0x536e79);
  const concrete = material(0x9cafb6);
  const accent = material(0x19738b);
  const platform = material(0xbbcbd1);
  const cube = new THREE.BoxGeometry(1, 1, 1);
  const tower = new THREE.Group();
  scene.add(tower);
  const mesh = (mat, shape, point, parent = scene) => {
    const object = new THREE.Mesh(cube, mat);
    object.scale.set(...shape);
    object.position.set(...point);
    parent.add(object);
    return object;
  };
  mesh(platform, [6.6, 0.11, 4.45], [0.15, -0.20, 0]);
  mesh(steel, [4.05, 0.10, 2.68], [0, -0.08, 0]);
  const grid = new THREE.GridHelper(6.35, 14, 0x94a9b3, 0xb2c3cb);
  grid.position.set(0.15, -0.141, 0);
  grid.scale.z = 0.66;
  scene.add(grid);
  const halfW = 1.77;
  const halfD = 1.1;
  const dashed = new THREE.LineDashedMaterial({ color: 0x5a7583, dashSize: 0.105, gapSize: 0.06, transparent: true, opacity: 0.62, depthTest: false });
  const slabs = [], beams = [], columns = [], lines = [];

  function buildTower(floorHeight) {
    lines.forEach((line) => line.geometry.dispose());
    tower.clear();
    slabs.length = beams.length = columns.length = lines.length = 0;
    for (const [x, z] of [[halfW, halfD], [-halfW, halfD], [halfW, -halfD], [-halfW, -halfD]]) {
      const ghost = new THREE.Line(new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(x, 0, z), new THREE.Vector3(x, floorHeight * floors, z),
      ]), dashed);
      ghost.computeLineDistances();
      tower.add(ghost);
      lines.push(ghost);
    }
    for (let i = 1; i <= floors; i++) {
      const y = floorHeight * i;
      const peak = i === building.peakFloor;
      slabs.push(mesh(peak ? accent : concrete, [3.79, 0.08, 2.38], [0, y, 0], tower));
      for (const z of [-halfD, halfD]) {
        beams.push({ floor: i, object: mesh(peak ? accent : frame, [3.68, 0.13, 0.12], [0, y - 0.07, z], tower) });
      }
      for (const x of [-halfW, 0, halfW]) {
        beams.push({ floor: i, offset: x, object: mesh(steel, [0.11, 0.115, 2.25], [x, y - 0.08, 0], tower) });
        for (const z of [-halfD, halfD]) {
          columns.push({ floor: i, x, z, object: mesh(peak ? accent : frame, [0.12, floorHeight, 0.12], [x, y, z], tower) });
        }
      }
    }
    renderer.domElement.dataset.floors = String(floors);
  }

  const v = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  let previousWidth, previousHeight, previousTower;
  function render(offsets, floorHeight) {
    const spec = floors + "/" + building.peakFloor;
    if (spec !== previousTower) {
      buildTower(floorHeight);
      previousTower = spec;
    }
    const w = viewport.clientWidth;
    const h = viewport.clientHeight;
    if (w !== previousWidth || h !== previousHeight) {
      const a = w / h;
      const span = Math.max(3.64, 4.0 / a);
      camera.left = -span * a;
      camera.right = span * a;
      camera.top = span;
      camera.bottom = -span;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      previousWidth = w;
      previousHeight = h;
    }
    slabs.forEach((slab, i) => { slab.position.x = offsets[i + 1]; });
    beams.forEach(({ floor, offset = 0, object }) => { object.position.x = offset + offsets[floor]; });
    columns.forEach(({ floor, x, z, object }) => {
      const lower = offsets[floor - 1];
      const upper = offsets[floor];
      v.set(upper - lower, floorHeight, 0);
      object.scale.y = v.length();
      object.position.set(x + (lower + upper) * 0.5, (floor - 0.5) * floorHeight, z);
      object.quaternion.setFromUnitVectors(up, v.normalize());
    });
    renderer.render(scene, camera);
  }
  viewport.prepend(renderer.domElement);
  fallbackCanvas.hidden = true;
  renderer.domElement.addEventListener("webglcontextlost", () => {
    renderer.domElement.hidden = true;
    fallbackCanvas.hidden = false;
    scene3D = null;
    document.documentElement.dataset.renderer = "2d";
    updateSummary();
    updateVisuals();
  });
  return render;
}

function updateVisuals() {
  const i = Math.min(building.history.length - 1, Math.floor(time / data.dt));
  const j = Math.min(building.history.length - 1, i + 1);
  const blend = Math.max(0, Math.min(1, time / data.dt - i));
  const floorHeight = 5.6 / floors;
  const scale = multiplier * exaggeration * floorHeight / data.storyHeight;
  const offsets = [0, ...building.history[i].map((m, row) => (m + blend * (building.history[j][row] - m)) * scale)];
  byId("scene-time").textContent = fmt(time, 2) + "초 시점";
  scrub.value = String(time);
  scrub.setAttribute("aria-valuetext", fmt(time, 2) + "초");
  byId("time-label").textContent = fmt(time, 2) + " / " + wave.duration + "초";
  if (scene3D) scene3D(offsets, floorHeight);
  else drawElevation(offsets, floorHeight);
  drawWave();
}

function halt() {
  playing = false;
  cancelAnimationFrame(request);
  playback.textContent = reduced.matches ? "움직임 줄이기" : "움직임 재생";
}
function selectScenario() {
  halt();
  floors = Number(floorSelect.value);
  wave = data.waves[recordSelect.value];
  building = wave.buildings[floors];
  // Choose one exaggeration per wave/building so its three levels can be compared.
  const maxOffsetAtStrongPga = Math.max(...building.history.map((row) => Math.max(...row.map(Math.abs)))) * 3;
  const visibleScale = Math.floor(1.04 / (maxOffsetAtStrongPga * (5.6 / floors) / data.storyHeight));
  exaggeration = Math.max(1, Math.min(28, visibleScale));
  time = building.peakAt;
  updateSummary();
  updateVisuals();
}

for (const button of document.querySelectorAll("[data-case]")) {
  button.addEventListener("click", () => {
    multiplier = Number(button.dataset.case);
    selectScenario();
  });
}
recordSelect.addEventListener("change", selectScenario);
floorSelect.addEventListener("change", selectScenario);
scrub.addEventListener("input", () => {
  halt();
  time = Number(scrub.value);
  updateVisuals();
});
playback.addEventListener("click", () => {
  if (playing) { halt(); return; }
  if (reduced.matches) return;
  playing = true;
  playback.textContent = "일시 정지";
  let start;
  const frame = (now) => {
    start ??= now;
    time = Math.min(wave.duration, (now - start) / 1000);
    updateVisuals();
    if (time >= wave.duration) halt();
    else request = requestAnimationFrame(frame);
  };
  request = requestAnimationFrame(frame);
});
function syncMotionPreference() {
  halt();
  playback.disabled = reduced.matches;
}
reduced.addEventListener("change", syncMotionPreference);
try {
  if (!new URLSearchParams(location.search).has("2d")) scene3D = createScene();
} catch {
  scene3D = null;
}
document.documentElement.dataset.renderer = scene3D ? "three" : "2d";
syncMotionPreference();
selectScenario();
new ResizeObserver(updateVisuals).observe(viewport);
