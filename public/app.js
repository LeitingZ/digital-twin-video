const state = {
  persona: null,
  capabilities: null,
  history: [],
  avatarImg: null,
  isSpeaking: false,
  audioEnergy: 0,
  currentAudio: null,
  audioCtx: null,
  analyser: null,
  recognition: null,
  isListening: false,
  camStream: null,
  mediaRecorder: null,
  recChunks: [],
  recTimerId: null,
  recSeconds: 0,
};

// DOM Elements
const canvas = document.getElementById('avatarCanvas');
const ctx = canvas.getContext('2d');
const headerTwinName = document.getElementById('headerTwinName');
const headerTwinRole = document.getElementById('headerTwinRole');
const capabilityBadges = document.getElementById('capabilityBadges');
const speakingPill = document.getElementById('speakingPill');
const speakingStateText = document.getElementById('speakingStateText');
const subtitleOverlay = document.getElementById('subtitleOverlay');
const stopSpeakBtn = document.getElementById('stopSpeakBtn');
const chatLog = document.getElementById('chatLog');
const chatForm = document.getElementById('chatForm');
const chatInput = document.getElementById('chatInput');
const micBtn = document.getElementById('micBtn');
const camBtn = document.getElementById('camBtn');
const pipContainer = document.getElementById('pipContainer');
const userVideo = document.getElementById('userVideo');
const userChip = document.getElementById('userChip');
const userChipName = document.getElementById('userChipName');

// Init
async function init() {
  setupTabs();
  setupPersonaForm();
  setupAssetStudio();
  setupSpeechRecognition();
  await Promise.all([loadCapabilities(), loadPersona(), loadAuthInfo()]);
  requestAnimationFrame(renderAvatarLoop);
}

// 多用户模式：显示当前账号并支持退出（开放模式下接口不存在，静默忽略）
async function loadAuthInfo() {
  try {
    const res = await fetch('/api/auth/me');
    if (!res.ok) return;
    const data = await res.json();
    if (data.user) {
      userChipName.textContent = data.user;
      userChip.hidden = false;
    }
  } catch (e) {
    /* ignore */
  }
}

userChip.addEventListener('click', async () => {
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
  } catch (_) { /* ignore */ }
  location.replace('/login');
});

async function loadCapabilities() {
  try {
    const res = await fetch('/api/config');
    state.capabilities = await res.json();
    const c = state.capabilities;
    capabilityBadges.innerHTML = `
      <span class="badge ${c.llm ? 'cloud' : ''}">大脑: ${c.llm ? c.llmModel : '本地演示'}</span>
      <span class="badge ${c.tts !== 'browser-tts' ? 'cloud' : ''}">声音: ${c.tts}</span>
      <span class="badge ${c.videoAvatar !== 'canvas-avatar' ? 'cloud' : ''}">形象: ${c.videoAvatar}</span>
    `;
  } catch (e) {
    console.error('Failed to load capabilities', e);
  }
}

async function loadPersona() {
  const res = await fetch('/api/persona');
  state.persona = await res.json();
  syncPersonaUI();
}

function syncPersonaUI() {
  const p = state.persona;
  if (!p) return;
  headerTwinName.textContent = p.name || '我的数字分身';
  headerTwinRole.textContent = p.role || '个人数字孪生体';

  document.getElementById('pName').value = p.name || '';
  document.getElementById('pRole').value = p.role || '';
  document.getElementById('pPersonality').value = p.personality || '';
  document.getElementById('pCatchphrases').value = (p.catchphrases || []).join(', ');
  document.getElementById('pBio').value = p.bio || '';

  renderMemoryList(p.memories || []);

  if (p.avatarUrl) {
    loadAvatarImage(p.avatarUrl);
    document.getElementById('avatarPreviewBox').innerHTML = `<img src="${p.avatarUrl}" alt="avatar" />`;
    document.getElementById('chkPhoto').checked = true;
  }
}

function loadAvatarImage(url) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    state.avatarImg = img;
  };
  img.src = url;
}

// Tabs
function setupTabs() {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
    });
  });
}

// Canvas Avatar Animation Loop
function renderAvatarLoop(ts) {
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Update audio energy if analyser is active
  if (state.analyser && state.isSpeaking) {
    const data = new Uint8Array(state.analyser.frequencyBinCount);
    state.analyser.getByteFrequencyData(data);
    let sum = 0;
    for (let i = 0; i < 24; i++) sum += data[i];
    state.audioEnergy = Math.min(1, sum / (24 * 140));
  } else if (state.isSpeaking) {
    // Simulated cadence for browser-tts
    state.audioEnergy = 0.25 + 0.35 * Math.abs(Math.sin(ts * 0.015)) * Math.abs(Math.cos(ts * 0.007));
  } else {
    state.audioEnergy *= 0.85;
  }

  const t = ts * 0.001;
  const swayX = Math.sin(t * 0.9) * 4;
  const swayY = Math.cos(t * 1.3) * 3;
  const breathScale = 1 + Math.sin(t * 1.6) * 0.008 + state.audioEnergy * 0.012;

  const cx = w / 2 + swayX;
  const cy = h / 2 + swayY;

  // Ambient aura
  const auraRadius = 195 + state.audioEnergy * 42;
  const grad = ctx.createRadialGradient(cx, cy, 80, cx, cy, auraRadius);
  grad.addColorStop(0, state.isSpeaking ? 'rgba(34, 211, 238, 0.28)' : 'rgba(79, 140, 255, 0.16)');
  grad.addColorStop(1, 'rgba(11, 15, 23, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, auraRadius, 0, Math.PI * 2);
  ctx.fill();

  if (state.avatarImg) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(breathScale, breathScale);

    // Circular portrait frame
    const r = 175;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();

    const img = state.avatarImg;
    const scale = Math.max((r * 2) / img.width, (r * 2) / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();

    // Glowing ring around portrait
    ctx.beginPath();
    ctx.arc(cx, cy, 178 + state.audioEnergy * 6, 0, Math.PI * 2);
    ctx.strokeStyle = state.isSpeaking ? 'rgba(34, 211, 238, 0.85)' : 'rgba(79, 140, 255, 0.45)';
    ctx.lineWidth = 3 + state.audioEnergy * 4;
    ctx.stroke();
  } else {
    // Default futuristic holographic twin avatar
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(breathScale, breathScale);

    ctx.beginPath();
    ctx.arc(0, 0, 145, 0, Math.PI * 2);
    ctx.fillStyle = '#151e30';
    ctx.fill();
    ctx.strokeStyle = state.isSpeaking ? '#22d3ee' : '#4f8cff';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Head & Shoulders silhouette
    ctx.fillStyle = '#253552';
    ctx.beginPath();
    ctx.arc(0, -28, 44, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.ellipse(0, 68, 74, 46, 0, Math.PI, 0, false);
    ctx.fill();

    // Animated voice bars at bottom of avatar
    const bars = 9;
    for (let i = 0; i < bars; i++) {
      const offset = (i - (bars - 1) / 2) * 14;
      const barH = 8 + state.audioEnergy * 34 * (1 - Math.abs(i - 4) * 0.16);
      ctx.fillStyle = state.isSpeaking ? '#22d3ee' : '#4f8cff';
      ctx.fillRect(offset - 3, 95 - barH / 2, 6, barH);
    }

    ctx.fillStyle = '#8b9bb4';
    ctx.font = '14px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('在右侧「素材采集」上传正面照即可显示本人分身', 0, 185);
    ctx.restore();
  }

  requestAnimationFrame(renderAvatarLoop);
}

// Chat Flow
chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = chatInput.value.trim();
  if (!text) return;
  chatInput.value = '';
  sendUserMessage(text);
});

async function sendUserMessage(text) {
  stopSpeaking();
  appendMessage('user', text);
  state.history.push({ role: 'user', content: text });

  setStatus('正在思考...', true);
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: text, history: state.history }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Chat request failed');

    const reply = data.reply;
    state.history.push({ role: 'assistant', content: reply });
    appendMessage('twin', reply, data.mode);
    await speakReply(reply);
  } catch (err) {
    appendMessage('system', `出错了：${err.message}`);
    setStatus('', false);
  }
}

function appendMessage(role, text, metaLabel = '') {
  const div = document.createElement('div');
  div.className = `msg ${role}`;
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const sender = role === 'user' ? '我' : role === 'twin' ? (state.persona?.name || '数字分身') : '系统';
  div.innerHTML = `
    <div class="meta">${sender} · ${time}${metaLabel ? ` · ${metaLabel}` : ''}</div>
    <p></p>
  `;
  div.querySelector('p').textContent = text;
  chatLog.appendChild(div);
  chatLog.scrollTop = chatLog.scrollHeight;
}

function setStatus(text, show) {
  speakingStateText.textContent = text;
  speakingPill.hidden = !show;
}

async function speakReply(text) {
  subtitleOverlay.textContent = text;
  subtitleOverlay.hidden = false;
  stopSpeakBtn.hidden = false;
  setStatus('正在说话...', true);
  state.isSpeaking = true;

  try {
    const res = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('audio/')) {
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      await playAudioBlob(url);
      URL.revokeObjectURL(url);
    } else {
      await speakWithBrowserTTS(text);
    }
  } catch (err) {
    console.warn('TTS fallback:', err);
    await speakWithBrowserTTS(text);
  } finally {
    finishSpeaking();
  }
}

function playAudioBlob(url) {
  return new Promise((resolve) => {
    const audio = new Audio(url);
    state.currentAudio = audio;

    if (!state.audioCtx) {
      state.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (state.audioCtx.state === 'suspended') {
      state.audioCtx.resume();
    }

    const source = state.audioCtx.createMediaElementSource(audio);
    const analyser = state.audioCtx.createAnalyser();
    analyser.fftSize = 128;
    source.connect(analyser);
    analyser.connect(state.audioCtx.destination);
    state.analyser = analyser;

    audio.onended = () => resolve();
    audio.onerror = () => resolve();
    audio.play().catch(() => resolve());
  });
}

function speakWithBrowserTTS(text) {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) {
      setTimeout(resolve, 1800);
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'zh-CN';
    utter.rate = 1.05;
    utter.onend = () => resolve();
    utter.onerror = () => resolve();
    window.speechSynthesis.speak(utter);
  });
}

function stopSpeaking() {
  if (state.currentAudio) {
    state.currentAudio.pause();
    state.currentAudio = null;
  }
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
  finishSpeaking();
}

function finishSpeaking() {
  state.isSpeaking = false;
  state.analyser = null;
  stopSpeakBtn.hidden = true;
  setStatus('', false);
  setTimeout(() => {
    if (!state.isSpeaking) subtitleOverlay.hidden = true;
  }, 2500);
}

stopSpeakBtn.addEventListener('click', stopSpeaking);

// Speech Recognition (ASR)
function setupSpeechRecognition() {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    micBtn.title = '当前浏览器不支持 Web Speech API，请使用 Chrome 或 Edge';
    micBtn.addEventListener('click', () => {
      alert('当前浏览器不支持原生语音识别，建议使用最新版 Chrome/Edge，或直接在输入框打字对话。');
    });
    return;
  }

  const rec = new SpeechRec();
  rec.lang = 'zh-CN';
  rec.interimResults = false;
  rec.continuous = false;

  rec.onstart = () => {
    state.isListening = true;
    micBtn.classList.add('recording');
    micBtn.querySelector('.label').textContent = '正在听...';
  };
  rec.onend = () => {
    state.isListening = false;
    micBtn.classList.remove('recording');
    micBtn.querySelector('.label').textContent = '语音说话';
  };
  rec.onresult = (event) => {
    const transcript = event.results[0]?.[0]?.transcript;
    if (transcript) sendUserMessage(transcript);
  };
  rec.onerror = () => {
    state.isListening = false;
    micBtn.classList.remove('recording');
    micBtn.querySelector('.label').textContent = '语音说话';
  };

  state.recognition = rec;
  micBtn.addEventListener('click', () => {
    if (state.isListening) {
      rec.stop();
    } else {
      stopSpeaking();
      rec.start();
    }
  });
}

// User Webcam PiP
camBtn.addEventListener('click', async () => {
  if (state.camStream) {
    state.camStream.getTracks().forEach((t) => t.stop());
    state.camStream = null;
    userVideo.srcObject = null;
    pipContainer.hidden = true;
    camBtn.classList.remove('active');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    state.camStream = stream;
    userVideo.srcObject = stream;
    pipContainer.hidden = false;
    camBtn.classList.add('active');
  } catch (err) {
    alert('无法打开摄像头：' + err.message);
  }
});

// Persona Form & Memories
function renderMemoryList(memories) {
  const list = document.getElementById('memoryList');
  list.innerHTML = '';
  memories.forEach((m, idx) => {
    const item = document.createElement('div');
    item.className = 'memory-item';
    item.innerHTML = `
      <div class="memory-item-top">
        <input type="text" class="mem-topic" placeholder="主题（如：爱好）" value="${escapeHtml(m.topic || '')}" />
        <button type="button" class="del-mem-btn" data-idx="${idx}">删除</button>
      </div>
      <textarea class="mem-content" rows="2" placeholder="具体经历或观点...">${escapeHtml(m.content || '')}</textarea>
    `;
    item.querySelector('.del-mem-btn').addEventListener('click', () => {
      item.remove();
    });
    list.appendChild(item);
  });
}

function setupPersonaForm() {
  document.getElementById('addMemoryBtn').addEventListener('click', () => {
    const list = document.getElementById('memoryList');
    const item = document.createElement('div');
    item.className = 'memory-item';
    item.innerHTML = `
      <div class="memory-item-top">
        <input type="text" class="mem-topic" placeholder="主题（如：口头禅/经历）" />
        <button type="button" class="del-mem-btn">删除</button>
      </div>
      <textarea class="mem-content" rows="2" placeholder="具体内容..."></textarea>
    `;
    item.querySelector('.del-mem-btn').addEventListener('click', () => item.remove());
    list.appendChild(item);
  });

  document.getElementById('personaForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const memories = Array.from(document.querySelectorAll('#memoryList .memory-item'))
      .map((el) => ({
        topic: el.querySelector('.mem-topic').value.trim(),
        content: el.querySelector('.mem-content').value.trim(),
      }))
      .filter((m) => m.topic || m.content);

    const payload = {
      name: document.getElementById('pName').value.trim(),
      role: document.getElementById('pRole').value.trim(),
      personality: document.getElementById('pPersonality').value.trim(),
      catchphrases: document
        .getElementById('pCatchphrases')
        .value.split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean),
      bio: document.getElementById('pBio').value.trim(),
      memories,
    };

    const res = await fetch('/api/persona', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    state.persona = await res.json();
    syncPersonaUI();
    document.getElementById('chkPersona').checked = true;

    const toast = document.getElementById('personaToast');
    toast.hidden = false;
    setTimeout(() => (toast.hidden = true), 2500);
  });
}

// Asset Studio (Avatar Upload + Voice Sample Recorder)
function setupAssetStudio() {
  const fileInput = document.getElementById('avatarFileInput');
  const uploadBtn = document.getElementById('uploadAvatarBtn');
  const uploadStatus = document.getElementById('avatarUploadStatus');

  uploadBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    if (!file) return;
    uploadStatus.textContent = '处理图片中...';
    compressImage(file)
      .then((dataUrl) => uploadAvatar(dataUrl))
      .catch(() => {
        // 压缩失败时退回原图上传
        readAsDataURL(file).then((dataUrl) => uploadAvatar(dataUrl));
      });
  });

  function readAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  // 客户端压缩：最长边 640px、JPEG 85%，避免超出云端存储限制并加快上传
  function compressImage(file) {
    return readAsDataURL(file).then(
      (dataUrl) =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            const maxSide = 640;
            const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(img.width * scale));
            canvas.height = Math.max(1, Math.round(img.height * scale));
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
            resolve(canvas.toDataURL('image/jpeg', 0.85));
          };
          img.onerror = reject;
          img.src = dataUrl;
        })
    );
  }

  async function uploadAvatar(imageData) {
    uploadStatus.textContent = '上传中...';
    try {
      const res = await fetch('/api/upload-avatar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageData }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      state.persona.avatarUrl = data.avatarUrl;
      syncPersonaUI();
      uploadStatus.textContent = '上传成功！已应用到左侧分身';
    } catch (err) {
      uploadStatus.textContent = '上传失败：' + err.message;
    }
  }

  // Voice Recorder
  const recordBtn = document.getElementById('recordBtn');
  const recTimer = document.getElementById('recTimer');
  const recAudio = document.getElementById('recAudio');
  const downloadRecLink = document.getElementById('downloadRecLink');

  recordBtn.addEventListener('click', async () => {
    if (state.mediaRecorder && state.mediaRecorder.state === 'recording') {
      state.mediaRecorder.stop();
      clearInterval(state.recTimerId);
      recordBtn.textContent = '🎙️ 重新录制';
      recordBtn.classList.remove('recording');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      state.mediaRecorder = mr;
      state.recChunks = [];
      state.recSeconds = 0;
      recTimer.textContent = '00:00';

      mr.ondataavailable = (e) => {
        if (e.data.size > 0) state.recChunks.push(e.data);
      };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(state.recChunks, { type: 'audio/webm' });
        const url = URL.createObjectURL(blob);
        recAudio.src = url;
        recAudio.hidden = false;
        downloadRecLink.href = url;
        downloadRecLink.hidden = false;
        document.getElementById('chkVoice').checked = true;
      };

      mr.start();
      recordBtn.textContent = '⏹️ 停止录音';
      recordBtn.classList.add('recording');
      state.recTimerId = setInterval(() => {
        state.recSeconds += 1;
        const m = String(Math.floor(state.recSeconds / 60)).padStart(2, '0');
        const s = String(state.recSeconds % 60).padStart(2, '0');
        recTimer.textContent = `${m}:${s}`;
      }, 1000);
    } catch (err) {
      alert('无法访问麦克风：' + err.message);
    }
  });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

init();
