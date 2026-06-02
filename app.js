const AppState = {
  isRecording: false,
  captureStartTime: 0,
  captureFrames: [],
  captureTimerInterval: null,
  hasPermission: false,
  rawData: null,
  processedData: null,
  viz: {
    initialized: false,
    isPlaying: false,
    currentTime: 0,
    speed: 1,
    preset: 'handheld',
    viewMode: 'both',
    duration: 0
  },
  exportPreset: 'handheld'
};

/* ==================== UTILS ==================== */
function formatTime(ms) {
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const cs = Math.floor((ms % 1000) / 10);
  return `${m.toString().padStart(2,'0')}:${s.toString().padStart(2,'0')}.${cs.toString().padStart(2,'0')}`;
}

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  return (bytes / 1024).toFixed(1) + ' KB';
}

function downloadFile(content, filename, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/* ==================== TOAST NOTIFICATIONS ==================== */
function showToast(message, type = 'error') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  const icons = { error: '✕', success: '✓', info: 'ℹ' };
  toast.innerHTML = `
    <span class="toast-icon">${icons[type] || 'ℹ'}</span>
    <span class="toast-message">${message}</span>
    <button class="toast-close">×</button>
  `;
  toast.querySelector('.toast-close').addEventListener('click', () => {
    toast.remove();
  });
  container.appendChild(toast);
  setTimeout(() => {
    if (toast.parentNode) toast.remove();
  }, 4000);
}

/* ==================== WORKFLOW INDICATOR ==================== */
function updateWorkflow() {
  const steps = document.querySelectorAll('.workflow-step');
  const currentTab = document.querySelector('main > section.active')?.id;
  const tabOrder = ['capture-section', 'visualizer-section', 'processing-section', 'export-section'];
  const currentIndex = tabOrder.indexOf(currentTab);

  steps.forEach((step, idx) => {
    step.classList.remove('active', 'completed');
    if (idx === currentIndex) {
      step.classList.add('active');
    } else if (idx < currentIndex) {
      step.classList.add('completed');
    }
  });
}

/* ==================== NAVIGATION ==================== */
function showTab(tabId) {
  document.querySelectorAll('main > section').forEach(s => s.classList.remove('active'));
  document.getElementById(tabId).classList.add('active');
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.mobile-nav-btn').forEach(b => b.classList.remove('active'));
  const sidebarBtn = document.querySelector(`.nav-btn[data-tab="${tabId}"]`);
  if (sidebarBtn) sidebarBtn.classList.add('active');
  const mobileBtn = document.querySelector(`.mobile-nav-btn[data-tab="${tabId}"]`);
  if (mobileBtn) mobileBtn.classList.add('active');

  if (tabId === 'visualizer-section') {
    initVisualizer();
    setTimeout(() => { resizeVisualizer(); drawGraph(); }, 50);
  }
  updateWorkflow();
}

document.querySelectorAll('.nav-btn, .mobile-nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    showTab(btn.dataset.tab);
  });
});

/* ==================== RESET ==================== */
function resetSession() {
  AppState.isRecording = false;
  AppState.captureFrames = [];
  AppState.rawData = null;
  AppState.processedData = null;
  AppState.viz.currentTime = 0;
  AppState.viz.isPlaying = false;
  AppState.viz.duration = 0;

  clearInterval(AppState.captureTimerInterval);

  document.getElementById('timer').textContent = '00:00.00';
  document.getElementById('frame-count').textContent = '0';
  document.getElementById('json-size').textContent = '0 KB';
  document.getElementById('capture-status').textContent = 'Waiting for permission';
  document.getElementById('capture-status').className = 'pill idle';

  document.getElementById('btn-start').disabled = !AppState.hasPermission;
  document.getElementById('btn-stop').disabled = true;
  document.getElementById('btn-export-raw').disabled = true;
  document.getElementById('btn-quick-process').disabled = true;

  document.getElementById('file-info').classList.add('hidden');
  document.getElementById('process-actions').classList.add('hidden');
  document.getElementById('process-results').classList.add('hidden');
  document.getElementById('preset-grid').innerHTML = '';

  const dropZone = document.getElementById('drop-zone');
  dropZone.classList.remove('dragover');
  dropZone.innerHTML = `
    <div class="drop-zone-icon">📁</div>
    <strong>Drop GyroCap JSON here</strong>
    <div class="drop-zone-hint">or click to browse files</div>
    <input type="file" id="file-input" class="drop-zone-input" accept=".json">
  `;
  bindFileInput();

  document.getElementById('viz-timeline').value = 0;
  document.getElementById('viz-timeline').max = 100;
  document.getElementById('viz-duration-label').textContent = '0s';
  document.getElementById('viz-time').textContent = '00:00.00';
  document.getElementById('viz-raw-readout').textContent = '0° 0° 0°';
  document.getElementById('viz-sm-readout').textContent = '0° 0° 0°';

  updateExportPreview();
  if (rawRig) rawRig.rotation.set(0, 0, 0);
  if (smoothRig) smoothRig.rotation.set(0, 0, 0);

  showToast('Session cleared', 'info');
}

document.getElementById('btn-reset-session')?.addEventListener('click', resetSession);

/* ==================== CAPTURE ==================== */
const btnPermission = document.getElementById('btn-permission');
const btnStart = document.getElementById('btn-start');
const btnStop = document.getElementById('btn-stop');
const btnExportRaw = document.getElementById('btn-export-raw');
const btnQuickProcess = document.getElementById('btn-quick-process');
const captureStatus = document.getElementById('capture-status');
const httpsWarning = document.getElementById('https-warning');

if (location.protocol !== 'https:' && location.hostname !== 'localhost') {
  httpsWarning.classList.remove('hidden');
}

btnPermission.addEventListener('click', async () => {
  if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
    try {
      const res = await DeviceMotionEvent.requestPermission();
      if (res === 'granted') {
        AppState.hasPermission = true;
        captureStatus.textContent = 'Ready to record';
        captureStatus.className = 'pill ready';
        btnStart.disabled = false;
        window.addEventListener('devicemotion', onDeviceMotion);
      } else {
        captureStatus.textContent = 'Permission denied';
        captureStatus.className = 'pill idle';
        showToast('Motion permission denied. Enable it in Settings > Safari > Motion & Orientation.', 'error');
      }
    } catch (e) {
      captureStatus.textContent = 'Error requesting';
      captureStatus.className = 'pill idle';
      showToast('Error requesting motion permission.', 'error');
    }
  } else {
    AppState.hasPermission = true;
    captureStatus.textContent = 'Ready to record';
    captureStatus.className = 'pill ready';
    btnStart.disabled = false;
    window.addEventListener('devicemotion', onDeviceMotion);
  }
});

let lastMotionTime = 0;
function onDeviceMotion(e) {
  const r = e.rotationRate;
  if (!r) return;
  const a = r.alpha || 0, b = r.beta || 0, g = r.gamma || 0;
  if (!AppState.isRecording) {
    updateMeters(a, b, g);
    return;
  }
  const now = performance.now();
  const t = (now - AppState.captureStartTime) / 1000;
  const dt = lastMotionTime ? (now - lastMotionTime) / 1000 : 0;
  lastMotionTime = now;
  AppState.captureFrames.push({ t, alpha: a, beta: b, gamma: g, dt });
  updateMeters(a, b, g);
  document.getElementById('frame-count').textContent = AppState.captureFrames.length;
  estimateSize();
}

function updateMeters(a, b, g) {
  const maxRate = 360;
  document.getElementById('val-alpha').textContent = a.toFixed(2) + ' °/s';
  document.getElementById('val-beta').textContent = b.toFixed(2) + ' °/s';
  document.getElementById('val-gamma').textContent = g.toFixed(2) + ' °/s';
  const pa = Math.min(100, (Math.abs(a)/maxRate)*50 + 50);
  const pb = Math.min(100, (Math.abs(b)/maxRate)*50 + 50);
  const pg = Math.min(100, (Math.abs(g)/maxRate)*50 + 50);
  document.getElementById('bar-alpha').style.width = pa + '%';
  document.getElementById('bar-alpha').style.marginLeft = (100 - pa) + '%';
  document.getElementById('bar-beta').style.width = pb + '%';
  document.getElementById('bar-beta').style.marginLeft = (100 - pb) + '%';
  document.getElementById('bar-gamma').style.width = pg + '%';
  document.getElementById('bar-gamma').style.marginLeft = (100 - pg) + '%';
}

function estimateSize() {
  const mock = { meta: { version:'1.0', frame_count: AppState.captureFrames.length }, frames: AppState.captureFrames };
  document.getElementById('json-size').textContent = formatBytes(JSON.stringify(mock).length);
}

btnStart.addEventListener('click', () => {
  AppState.isRecording = true;
  AppState.captureFrames = [];
  AppState.captureStartTime = performance.now();
  lastMotionTime = 0;
  captureStatus.textContent = 'Recording...';
  captureStatus.className = 'pill recording';
  btnStart.disabled = true;
  btnStop.disabled = false;
  btnExportRaw.disabled = true;
  btnQuickProcess.disabled = true;
  AppState.captureTimerInterval = setInterval(() => {
    document.getElementById('timer').textContent = formatTime(performance.now() - AppState.captureStartTime);
  }, 50);
});

btnStop.addEventListener('click', () => {
  AppState.isRecording = false;
  clearInterval(AppState.captureTimerInterval);
  captureStatus.textContent = 'Captured';
  captureStatus.className = 'pill processed';
  btnStart.disabled = false;
  btnStop.disabled = true;
  btnExportRaw.disabled = false;
  btnQuickProcess.disabled = false;
});

btnExportRaw.addEventListener('click', () => {
  const frames = AppState.captureFrames;
  const duration = frames.length ? frames[frames.length-1].t : 0;
  const avgFps = duration > 0 ? frames.length / duration : 0;
  const payload = {
    meta: {
      version: '1.0',
      source: 'GyroCap — ExauLuc Studio',
      captured_at: new Date().toISOString(),
      duration_s: parseFloat(duration.toFixed(3)),
      frame_count: frames.length,
      avg_fps: parseFloat(avgFps.toFixed(1)),
      axes: { alpha: 'yaw (°/s)', beta: 'pitch (°/s)', gamma: 'roll (°/s)' }
    },
    frames
  };
  const fname = `gyro_${new Date().toISOString().replace(/[:.]/g,'-').slice(0,19)}.json`;
  downloadFile(JSON.stringify(payload, null, 2), fname, 'application/json');
  showToast('Raw capture exported', 'success');
});

btnQuickProcess.addEventListener('click', () => {
  const frames = AppState.captureFrames;
  const duration = frames.length ? frames[frames.length-1].t : 0;
  const avgFps = duration > 0 ? frames.length / duration : 0;
  AppState.rawData = {
    meta: { version:'1.0', source:'GyroCap — ExauLuc Studio', captured_at: new Date().toISOString(), duration_s: parseFloat(duration.toFixed(3)), frame_count: frames.length, avg_fps: parseFloat(avgFps.toFixed(1)), axes: { alpha:'yaw (°/s)', beta:'pitch (°/s)', gamma:'roll (°/s)'} },
    frames
  };
  processAllPresets();
  showTab('processing-section');
});

/* ==================== PROCESSING ==================== */
const dropZone = document.getElementById('drop-zone');
let fileInput = document.getElementById('file-input');

// Bind dropZone listeners once — they query fileInput dynamically
dropZone.addEventListener('click', () => {
  const input = document.getElementById('file-input');
  input?.click();
});
dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('dragover'); });
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
dropZone.addEventListener('drop', (e) => {
  e.preventDefault(); dropZone.classList.remove('dragover');
  if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
});

function bindFileInput() {
  fileInput = document.getElementById('file-input');
  if (!fileInput) return;
  const newInput = fileInput.cloneNode(true);
  fileInput.parentNode.replaceChild(newInput, fileInput);
  fileInput = newInput;
  fileInput.addEventListener('change', (e) => { if (e.target.files[0]) handleFile(e.target.files[0]); });
}
bindFileInput();

function handleFile(file) {
  if (!file.name.endsWith('.json')) {
    showToast('Please upload a JSON file.', 'error');
    return;
  }
  const reader = new FileReader();
  reader.onload = (ev) => {
    try {
      const data = JSON.parse(ev.target.result);
      if (!data.frames || !Array.isArray(data.frames)) throw new Error('Invalid GyroCap format: missing frames array');
      loadRawData(data);
      showToast(`Loaded ${data.meta.frame_count} frames`, 'success');
    } catch (err) {
      showToast('Error reading file: ' + err.message, 'error');
    }
  };
  reader.readAsText(file);
}

function loadRawData(data) {
  AppState.rawData = data;
  document.getElementById('file-info').classList.remove('hidden');
  document.getElementById('process-actions').classList.remove('hidden');
  document.getElementById('info-duration').textContent = data.meta.duration_s.toFixed(2) + 's';
  document.getElementById('info-frames').textContent = data.meta.frame_count;
  document.getElementById('info-fps').textContent = data.meta.avg_fps.toFixed(1);
  dropZone.innerHTML = `
    <div class="drop-zone-success-title">✓ Loaded ${data.meta.frame_count} frames</div>
    <div class="drop-zone-success-meta">${data.meta.duration_s.toFixed(2)}s · ${data.meta.avg_fps.toFixed(1)} FPS</div>
  `;
}

document.getElementById('btn-process').addEventListener('click', () => {
  if (!AppState.rawData) return;
  processAllPresets();
  showToast('All presets processed', 'success');
});

function processAllPresets() {
  const raw = AppState.rawData;
  const rawIntegrated = integrateRaw(raw.frames);
  const handheld = processPreset(raw.frames, 'handheld', 0.7, 0.3);
  const semistable = processPreset(raw.frames, 'semistable', 0.85, 0.15);
  const ultrasmooth = processPreset(raw.frames, 'ultrasmooth', 0.95, 0.05);
  AppState.processedData = {
    raw: { integratedAngles: rawIntegrated, resampled: resampleTo24(rawIntegrated) },
    handheld, semistable, ultrasmooth
  };
  document.getElementById('process-results').classList.remove('hidden');
  updatePresetCards();
  AppState.viz.duration = raw.meta.duration_s;
  document.getElementById('viz-timeline').max = raw.meta.duration_s;
  document.getElementById('viz-duration-label').textContent = raw.meta.duration_s.toFixed(1) + 's';
  updateExportPreview();
  if (document.getElementById('visualizer-section').classList.contains('active')) {
    drawGraph();
  }
}

function integrateRaw(frames) {
  let a=0, b=0, g=0;
  return frames.map(f => {
    a += f.alpha * f.dt; b += f.beta * f.dt; g += f.gamma * f.dt;
    return { t:f.t, yaw:a, pitch:b, roll:g, yawRad:a*Math.PI/180, pitchRad:b*Math.PI/180, rollRad:g*Math.PI/180 };
  });
}

function processPreset(frames, name, wPrev, wCurr) {
  let sa=frames[0].alpha, sb=frames[0].beta, sg=frames[0].gamma;
  const smoothed = frames.map(f => {
    sa = sa*wPrev + f.alpha*wCurr; sb = sb*wPrev + f.beta*wCurr; sg = sg*wPrev + f.gamma*wCurr;
    return { t:f.t, alpha:sa, beta:sb, gamma:sg, dt:f.dt };
  });
  let a=0, b=0, g=0;
  const integrated = smoothed.map(s => {
    a += s.alpha*s.dt; b += s.beta*s.dt; g += s.gamma*s.dt;
    return { t:s.t, yaw:a, pitch:b, roll:g, yawRad:a*Math.PI/180, pitchRad:b*Math.PI/180, rollRad:g*Math.PI/180 };
  });
  return { preset:name, wPrev, wCurr, smoothed, integratedAngles: integrated, resampled: resampleTo24(integrated) };
}

function resampleTo24(integrated) {
  if (!integrated.length) return [];
  const duration = integrated[integrated.length-1].t;
  const fps = 24;
  const times = []; for (let t=0; t<=duration; t+=1/fps) times.push(t);
  const tArr = integrated.map(f=>f.t);
  const yArr = integrated.map(f=>f.yawRad);
  const pArr = integrated.map(f=>f.pitchRad);
  const rArr = integrated.map(f=>f.rollRad);
  return times.map(t => ({
    t: parseFloat(t.toFixed(4)),
    yawRad: parseFloat(lerp(tArr,yArr,t).toFixed(10)),
    pitchRad: parseFloat(lerp(tArr,pArr,t).toFixed(10)),
    rollRad: parseFloat(lerp(tArr,rArr,t).toFixed(10))
  }));
}

function lerp(xs, ys, x) {
  if (x <= xs[0]) return ys[0]; if (x >= xs[xs.length-1]) return ys[xs.length-1];
  let i=0; while (i<xs.length-1 && xs[i+1]<x) i++;
  const p = (x-xs[i])/(xs[i+1]-xs[i]);
  return ys[i] + (ys[i+1]-ys[i])*p;
}

function updatePresetCards() {
  const presets = ['handheld','semistable','ultrasmooth'];
  const labels = {handheld:'Handheld', semistable:'Semi Stable', ultrasmooth:'Ultra Smooth'};
  const colors = {handheld:'var(--accent-orange)', semistable:'var(--accent-yellow)', ultrasmooth:'var(--accent-cyan)'};
  const weights = {handheld:'0.7 / 0.3', semistable:'0.85 / 0.15', ultrasmooth:'0.95 / 0.05'};
  const grid = document.getElementById('preset-grid');
  grid.innerHTML = presets.map(p => {
    const d = AppState.processedData[p];
    const maxYaw = Math.max(...d.integratedAngles.map(f=>Math.abs(f.yaw)));
    return `
    <div class="card preset-card" data-preset="${p}">
      <div class="card-header">
        <div class="card-title" style="color:${colors[p]};">${labels[p]}</div>
        <span class="pill processed">${weights[p]}</span>
      </div>
      <div class="metric">
        <div>Keyframes: <span>${d.resampled.length}</span></div>
        <div>Duration: <span>${d.resampled[d.resampled.length-1].t.toFixed(2)}s</span></div>
        <div>Max Yaw: <span>${maxYaw.toFixed(1)}°</span></div>
        <div>Max Pitch: <span>${Math.max(...d.integratedAngles.map(f=>Math.abs(f.pitch))).toFixed(1)}°</span></div>
      </div>
      <button class="btn btn-secondary download-preset btn-full mt-sm" data-preset="${p}">Download Processed JSON</button>
    </div>`;
  }).join('');
  grid.querySelectorAll('.download-preset').forEach(btn => {
    btn.addEventListener('click', () => {
      const p = btn.dataset.preset;
      const payload = {
        meta: { version:'1.0', source:'GyroCam Processor', processed_at: new Date().toISOString(), preset:p, weights:weights[p], fps:24 },
        frames: AppState.processedData[p].resampled
      };
      downloadFile(JSON.stringify(payload, null, 2), `gyrocam_${p}.json`, 'application/json');
      showToast(`${labels[p]} preset downloaded`, 'success');
    });
  });
}

/* ==================== VISUALIZER ==================== */
let scene, camera, renderer, rawRig, smoothRig, controls, vizAnimationId;

function initVisualizer() {
  if (AppState.viz.initialized) return;
  const container = document.getElementById('viz-canvas-container');
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050508);
  scene.fog = new THREE.Fog(0x050508, 8, 20);

  camera = new THREE.PerspectiveCamera(55, container.clientWidth/container.clientHeight, 0.1, 100);
  camera.position.set(3.5, 2.8, 3.5);

  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  container.appendChild(renderer.domElement);

  if (typeof THREE.OrbitControls !== 'undefined') {
    controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true; controls.dampingFactor = 0.08;
    controls.target.set(0, 0.6, 0); controls.maxPolarAngle = Math.PI/2 - 0.05;
  }

  const ambient = new THREE.AmbientLight(0xffffff, 0.5);
  scene.add(ambient);
  const dir = new THREE.DirectionalLight(0xffffff, 0.9);
  dir.position.set(4, 8, 4); scene.add(dir);
  const rim = new THREE.DirectionalLight(0x4455ff, 0.3);
  rim.position.set(-4, 2, -4); scene.add(rim);

  const gridHelper = new THREE.GridHelper(12, 12, 0x252532, 0x111118);
  scene.add(gridHelper);
  const planeGeo = new THREE.PlaneGeometry(12, 12);
  const planeMat = new THREE.MeshStandardMaterial({ color:0x08080c, roughness:0.9 });
  const plane = new THREE.Mesh(planeGeo, planeMat);
  plane.rotation.x = -Math.PI/2; plane.position.y = -0.01; scene.add(plane);

  rawRig = createCameraRig(0xff6b35, 'RAW');
  rawRig.position.set(-1.4, 0.9, 0);
  scene.add(rawRig);

  smoothRig = createCameraRig(0x00d4ff, 'SMOOTH');
  smoothRig.position.set(1.4, 0.9, 0);
  scene.add(smoothRig);

  window.addEventListener('resize', () => { resizeVisualizer(); drawGraph(); });
  AppState.viz.initialized = true;
  animateViz();
}

function createCameraRig(color, label) {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color, roughness:0.35, metalness:0.7 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.22, 0.52), mat);
  group.add(body);
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.28, 16), new THREE.MeshStandardMaterial({ color:0x111111, roughness:0.2, metalness:0.9 }));
  lens.rotation.x = Math.PI/2; lens.position.z = -0.38; group.add(lens);
  const coneMat = new THREE.MeshBasicMaterial({ color, transparent:true, opacity:0.1, side:THREE.DoubleSide });
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.38, 1.1, 32, 1, true), coneMat);
  cone.rotation.x = -Math.PI/2; cone.position.z = -0.92; group.add(cone);
  const wire = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.ConeGeometry(0.38,1.1,32,1,true)), new THREE.LineBasicMaterial({ color, transparent:true, opacity:0.35 }));
  wire.rotation.x = -Math.PI/2; wire.position.z = -0.92; group.add(wire);
  return group;
}

function resizeVisualizer() {
  if (!AppState.viz.initialized) return;
  const container = document.getElementById('viz-canvas-container');
  const w = container.clientWidth, h = container.clientHeight;
  camera.aspect = w/h; camera.updateProjectionMatrix();
  renderer.setSize(w, h);
}

function animateViz() {
  vizAnimationId = requestAnimationFrame(animateViz);
  if (AppState.viz.isPlaying && AppState.processedData) {
    AppState.viz.currentTime += (1/60) * AppState.viz.speed;
    if (AppState.viz.currentTime > AppState.viz.duration) { AppState.viz.currentTime = 0; }
    document.getElementById('viz-timeline').value = AppState.viz.currentTime;
    updateVizFromTime(AppState.viz.currentTime);
  }
  if (controls) controls.update();
  renderer.render(scene, camera);
}

function updateVizFromTime(time) {
  if (!AppState.processedData) return;
  const raw = AppState.processedData.raw.integratedAngles;
  const smooth = AppState.processedData[AppState.viz.preset].integratedAngles;
  const rf = interpolateFrame(raw, time);
  const sf = interpolateFrame(smooth, time);
  if (rf) {
    rawRig.rotation.set(rf.pitchRad, rf.yawRad, rf.rollRad);
    document.getElementById('viz-raw-readout').textContent = `${rf.yaw.toFixed(1)}° ${rf.pitch.toFixed(1)}° ${rf.roll.toFixed(1)}°`;
  }
  if (sf) {
    smoothRig.rotation.set(sf.pitchRad, sf.yawRad, sf.rollRad);
    document.getElementById('viz-sm-readout').textContent = `${sf.yaw.toFixed(1)}° ${sf.pitch.toFixed(1)}° ${sf.roll.toFixed(1)}°`;
  }
  document.getElementById('viz-time').textContent = formatTime(time*1000);
}

function interpolateFrame(frames, time) {
  if (!frames || !frames.length) return null;
  if (time <= frames[0].t) return frames[0];
  if (time >= frames[frames.length-1].t) return frames[frames.length-1];
  let i=0; while (i<frames.length-1 && frames[i+1].t < time) i++;
  const f0=frames[i], f1=frames[i+1]; const p=(time-f0.t)/(f1.t-f0.t);
  return {
    t:time, yaw:f0.yaw+(f1.yaw-f0.yaw)*p, pitch:f0.pitch+(f1.pitch-f0.pitch)*p, roll:f0.roll+(f1.roll-f0.roll)*p,
    yawRad:f0.yawRad+(f1.yawRad-f0.yawRad)*p, pitchRad:f0.pitchRad+(f1.pitchRad-f0.pitchRad)*p, rollRad:f0.rollRad+(f1.rollRad-f0.rollRad)*p
  };
}

document.getElementById('viz-play').addEventListener('click', () => { AppState.viz.isPlaying = true; });
document.getElementById('viz-pause').addEventListener('click', () => { AppState.viz.isPlaying = false; });
document.getElementById('viz-reset').addEventListener('click', () => {
  AppState.viz.isPlaying = false; AppState.viz.currentTime = 0;
  document.getElementById('viz-timeline').value = 0; updateVizFromTime(0);
});
document.getElementById('viz-speed').addEventListener('change', (e) => { AppState.viz.speed = parseFloat(e.target.value); });
document.getElementById('viz-preset').addEventListener('change', (e) => {
  AppState.viz.preset = e.target.value;
  if (!AppState.viz.isPlaying) updateVizFromTime(AppState.viz.currentTime);
  drawGraph();
});
document.getElementById('viz-view').addEventListener('change', (e) => {
  AppState.viz.viewMode = e.target.value;
  if (rawRig) rawRig.visible = AppState.viz.viewMode !== 'smooth';
  if (smoothRig) smoothRig.visible = AppState.viz.viewMode !== 'raw';
});
document.getElementById('viz-timeline').addEventListener('input', (e) => {
  AppState.viz.isPlaying = false; AppState.viz.currentTime = parseFloat(e.target.value); updateVizFromTime(AppState.viz.currentTime);
});

/* ==================== GRAPH ==================== */
function drawGraph() {
  const canvas = document.getElementById('graph-canvas');
  if (!canvas || !AppState.processedData) return;
  const ctx = canvas.getContext('2d');
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio||1, 2);
  canvas.width = rect.width*dpr; canvas.height = rect.height*dpr;
  ctx.scale(dpr, dpr);
  const w=rect.width, h=rect.height;
  const pad={top:16, right:16, bottom:24, left:44};
  const gw=w-pad.left-pad.right, gh=h-pad.top-pad.bottom;
  ctx.clearRect(0,0,w,h);
  ctx.fillStyle='#050508'; ctx.fillRect(0,0,w,h);

  const raw = AppState.processedData.raw.integratedAngles;
  const smooth = AppState.processedData[AppState.viz.preset].integratedAngles;
  if (!raw || !smooth) return;
  const duration = raw[raw.length-1].t;
  const allVals = [...raw, ...smooth].flatMap(f=>[f.yaw, f.pitch, f.roll]);
  const maxVal = Math.max(...allVals.map(Math.abs), 1)*1.1;

  ctx.strokeStyle='#1a1a24'; ctx.lineWidth=1;
  for (let i=0;i<=4;i++){ const y=pad.top+(gh*i)/4; ctx.beginPath(); ctx.moveTo(pad.left,y); ctx.lineTo(pad.left+gw,y); ctx.stroke(); }
  for (let i=0;i<=6;i++){ const x=pad.left+(gw*i)/6; ctx.beginPath(); ctx.moveTo(x,pad.top); ctx.lineTo(x,pad.top+gh); ctx.stroke(); }
  const y0 = pad.top+gh/2;
  ctx.strokeStyle='#2a2a35'; ctx.beginPath(); ctx.moveTo(pad.left,y0); ctx.lineTo(pad.left+gw,y0); ctx.stroke();

  function tx(t){ return pad.left+(t/duration)*gw; }
  function ty(v){ return y0-(v/maxVal)*(gh/2); }

  const axes = [
    { key:'yaw', colorRaw:'#ff6b35', colorSmooth:'#00d4ff', dash:[] },
    { key:'pitch', colorRaw:'#ff8c5a', colorSmooth:'#5ee7ff', dash:[5,4] },
    { key:'roll', colorRaw:'#ffaa80', colorSmooth:'#a0f0ff', dash:[2,3] }
  ];
  axes.forEach(axis => {
    ctx.beginPath(); ctx.strokeStyle=axis.colorRaw; ctx.lineWidth=1.5; if(axis.dash.length) ctx.setLineDash(axis.dash);
    raw.forEach((f,i)=>{ const x=tx(f.t), y=ty(f[axis.key]); if(i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y); });
    ctx.stroke(); ctx.setLineDash([]);
    ctx.beginPath(); ctx.strokeStyle=axis.colorSmooth; ctx.lineWidth=1.5; if(axis.dash.length) ctx.setLineDash(axis.dash);
    smooth.forEach((f,i)=>{ const x=tx(f.t), y=ty(f[axis.key]); if(i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y); });
    ctx.stroke(); ctx.setLineDash([]);
  });

  ctx.fillStyle='#6b6b7b'; ctx.font='11px "Share Tech Mono"'; ctx.textAlign='right';
  ctx.fillText(maxVal.toFixed(0)+'°', pad.left-8, pad.top+10);
  ctx.fillText('0°', pad.left-8, y0+4);
  ctx.fillText('-'+maxVal.toFixed(0)+'°', pad.left-8, pad.top+gh-6);
  ctx.textAlign='center'; ctx.fillText(duration.toFixed(1)+'s', pad.left+gw, pad.top+gh+16);

  ctx.textAlign='left';
  ctx.fillStyle='#ff6b35'; ctx.fillText('● Raw', pad.left+gw-150, pad.top+14);
  ctx.fillStyle='#00d4ff'; ctx.fillText('● Smooth', pad.left+gw-80, pad.top+14);
}

/* ==================== EXPORT ==================== */
document.getElementById('export-preset').addEventListener('change', (e) => { AppState.exportPreset = e.target.value; updateExportPreview(); });

function updateExportPreview() {
  if (!AppState.processedData) {
    document.getElementById('lua-preview').textContent = '-- Process data in the Processing tab first.';
    document.getElementById('rbxmx-preview').textContent = '-- Process data in the Processing tab first.';
    document.getElementById('export-frame-info').textContent = '';
    return;
  }
  const p = AppState.exportPreset;
  const data = AppState.processedData[p].resampled;
  document.getElementById('export-frame-info').textContent = `${data.length} keyframes · ${data[data.length-1].t.toFixed(2)}s · 24 FPS`;
  document.getElementById('lua-preview').textContent = generateLua(p, data);
  document.getElementById('rbxmx-preview').textContent = generateRBXMX(p, data);
}

function generateLua(presetName, frames) {
  const duration = frames[frames.length-1].t;
  const framesStr = frames.map((f,i) => `    {${f.t.toFixed(4)}, ${f.pitchRad.toFixed(10)}, ${f.yawRad.toFixed(10)}, ${f.rollRad.toFixed(10)}}${i<frames.length-1?',':''}`).join('\n');
  return `-- GyroCam Injector v1.0 - ExauLuc Studio
-- Recommended method: paste into a ServerScript in Roblox Studio and run.
local Data = {}

Data["${presetName}"] = {
    fps = 24,
    duration = ${duration.toFixed(3)},
    frames = {
${framesStr}
    }
}

local function createKeyframeSequence(presetName, presetData)
    local kfs = Instance.new("KeyframeSequence")
    kfs.Name = "GyroCam_" .. presetName
    for i, frame in ipairs(presetData.frames) do
        local t, pitch, yaw, roll = unpack(frame)
        local kf = Instance.new("Keyframe")
        kf.Time = t
        local rootPose = Instance.new("Pose")
        rootPose.Name = "CameraRoot"
        rootPose.CFrame = CFrame.new(0, 0, 0)
        rootPose.Weight = 1
        rootPose.MaskWeight = 1
        rootPose.EasingStyle = Enum.PoseEasingStyle.Linear
        rootPose.EasingDirection = Enum.PoseEasingDirection.InOut
        local rotPose = Instance.new("Pose")
        rotPose.Name = "CameraRot"
        rotPose.CFrame = CFrame.Angles(pitch, yaw, roll)
        rotPose.Weight = 1
        rotPose.MaskWeight = 1
        rotPose.EasingStyle = Enum.PoseEasingStyle.Linear
        rotPose.EasingDirection = Enum.PoseEasingDirection.InOut
        rotPose.Parent = rootPose
        rootPose.Parent = kf
        kf.Parent = kfs
    end
    return kfs
end

local target = game.ServerStorage
for presetName, presetData in pairs(Data) do
    local kfs = createKeyframeSequence(presetName, presetData)
    kfs.Parent = target
    print("[GyroCam] Created", kfs.Name, "|", #presetData.frames, "keyframes")
end`;
}

let rbxmxCounter = 0;
function nextRbxmxId() { return `RBX${rbxmxCounter++}`; }
function generateRBXMX(presetName, frames) {
  rbxmxCounter = 0;
  const seqName = `GyroCam_${presetName}`;
  const seqId = nextRbxmxId();
  const keyframesXML = frames.map(f => {
    const kfId=nextRbxmxId(), rootId=nextRbxmxId(), rotId=nextRbxmxId();
    const m = computeRotationMatrix(f.pitchRad, f.yawRad, f.rollRad);
    return `
    <Item class="Keyframe" referent="${kfId}">
      <Properties>
        <float name="Time">${f.t.toFixed(4)}</float>
      </Properties>
      <Item class="Pose" referent="${rootId}">
        <Properties>
          <string name="Name">CameraRoot</string>
          <CoordinateFrame name="CFrame">
            <X>0</X><Y>0</Y><Z>0</Z>
            <R00>1</R00><R01>0</R01><R02>0</R02>
            <R10>0</R10><R11>1</R11><R12>0</R12>
            <R20>0</R20><R21>0</R21><R22>1</R22>
          </CoordinateFrame>
          <float name="Weight">1</float>
          <float name="MaskWeight">1</float>
          <token name="EasingStyle">0</token>
          <token name="EasingDirection">0</token>
        </Properties>
        <Item class="Pose" referent="${rotId}">
          <Properties>
            <string name="Name">CameraRot</string>
            <CoordinateFrame name="CFrame">
              <X>0</X><Y>0</Y><Z>0</Z>
              <R00>${m.R00.toFixed(6)}</R00><R01>${m.R01.toFixed(6)}</R01><R02>${m.R02.toFixed(6)}</R02>
              <R10>${m.R10.toFixed(6)}</R10><R11>${m.R11.toFixed(6)}</R11><R12>${m.R12.toFixed(6)}</R12>
              <R20>${m.R20.toFixed(6)}</R20><R21>${m.R21.toFixed(6)}</R21><R22>${m.R22.toFixed(6)}</R22>
            </CoordinateFrame>
            <float name="Weight">1</float>
            <float name="MaskWeight">1</float>
            <token name="EasingStyle">0</token>
            <token name="EasingDirection">0</token>
          </Properties>
        </Item>
      </Item>
    </Item>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://www.roblox.com/roblox.xsd" version="4">
  <Item class="KeyframeSequence" referent="${seqId}">
    <Properties>
      <string name="Name">${seqName}</string>
    </Properties>
    ${keyframesXML}
  </Item>
</roblox>`;
}

function computeRotationMatrix(pitch, yaw, roll) {
  const cx=Math.cos(pitch), sx=Math.sin(pitch);
  const cy=Math.cos(yaw), sy=Math.sin(yaw);
  const cz=Math.cos(roll), sz=Math.sin(roll);
  return {
    R00: cy*cz, R01: sx*sy*cz - cx*sz, R02: cx*sy*cz + sx*sz,
    R10: cy*sz, R11: sx*sy*sz + cx*cz, R12: cx*sy*sz - sx*cz,
    R20: -sy,   R21: sx*cy,            R22: cx*cy
  };
}

document.getElementById('btn-copy-lua').addEventListener('click', async () => {
  await navigator.clipboard.writeText(document.getElementById('lua-preview').textContent);
  const btn = document.getElementById('btn-copy-lua'); btn.textContent = 'Copied!'; setTimeout(()=>btn.textContent='Copy to Clipboard', 1500);
});
document.getElementById('btn-download-lua').addEventListener('click', () => {
  downloadFile(document.getElementById('lua-preview').textContent, `GyroCam_${AppState.exportPreset}.lua`, 'text/plain');
});
document.getElementById('btn-copy-rbxmx').addEventListener('click', async () => {
  await navigator.clipboard.writeText(document.getElementById('rbxmx-preview').textContent);
  const btn = document.getElementById('btn-copy-rbxmx'); btn.textContent = 'Copied!'; setTimeout(()=>btn.textContent='Copy to Clipboard', 1500);
});
document.getElementById('btn-download-rbxmx').addEventListener('click', () => {
  downloadFile(document.getElementById('rbxmx-preview').textContent, `GyroCam_${AppState.exportPreset}.rbxmx`, 'application/xml');
});

/* ==================== MODAL EXPAND ==================== */
function openModal(title, contentId) {
  const modal = document.getElementById('code-modal');
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body-content').textContent = document.getElementById(contentId).textContent;
  document.getElementById('modal-copy').onclick = async () => {
    await navigator.clipboard.writeText(document.getElementById('modal-body-content').textContent);
    const btn = document.getElementById('modal-copy'); btn.textContent = 'Copied!'; setTimeout(()=>btn.textContent='Copy to Clipboard', 1500);
  };
  document.getElementById('modal-download').onclick = () => {
    const ext = contentId === 'lua-preview' ? 'lua' : 'rbxmx';
    downloadFile(document.getElementById('modal-body-content').textContent, `GyroCam_${AppState.exportPreset}.${ext}`, ext === 'lua' ? 'text/plain' : 'application/xml');
  };
  modal.classList.add('active');
}

function closeModal() {
  document.getElementById('code-modal').classList.remove('active');
}

document.getElementById('btn-expand-lua').addEventListener('click', () => openModal('Lua Injection Script', 'lua-preview'));
document.getElementById('btn-expand-rbxmx').addEventListener('click', () => openModal('RBXMX Fallback', 'rbxmx-preview'));
document.getElementById('modal-close').addEventListener('click', closeModal);
document.getElementById('code-modal').addEventListener('click', (e) => {
  if (e.target.id === 'code-modal') closeModal();
});

/* ==================== INIT ==================== */
showTab('capture-section');
