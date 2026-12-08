const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const UPLOADS_DIR = path.join(PUBLIC_DIR, 'uploads');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const PERSONA_PATH = path.join(DATA_DIR, 'persona.json');
const LOGIN_HTML_PATH = path.join(PUBLIC_DIR, 'login.html');

// Ensure required directories exist
[PUBLIC_DIR, UPLOADS_DIR, DATA_DIR].forEach((dir) => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// Lightweight .env loader (no external dependencies required)
function loadEnvFile() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf-8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}
loadEnvFile();

const PORT = Number(process.env.PORT) || 3000;

// ==========================================
// 存储模式：
// - 配置 Upstash Redis → 多用户注册登录，数据按用户隔离并持久化
// - 未配置 → 开放演示模式（本地文件存储，无鉴权，适合零配置体验）
// ==========================================
const UPSTASH_URL = (process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/$/, '');
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || '';
const MULTI_USER = Boolean(UPSTASH_URL && UPSTASH_TOKEN);
const SESSION_COOKIE = 'dt_session';
const SESSION_TTL_SECONDS = 30 * 24 * 3600;

async function kv(command, ...args) {
  const res = await fetch(UPSTASH_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${UPSTASH_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify([command, ...args]),
  });
  if (!res.ok) throw new Error(`Upstash HTTP ${res.status}`);
  const data = await res.json();
  if (data.error) throw new Error(`Upstash: ${data.error}`);
  return data.result;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf-8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

// ===== 账号与会话（仅 MULTI_USER 模式）=====
function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 32).toString('hex');
}

function parseSessionToken(req) {
  const m = (req.headers.cookie || '').match(/(?:^|;\s*)dt_session=([a-f0-9]{64})(?:;|$)/);
  return m ? m[1] : null;
}

async function currentUser(req) {
  if (!MULTI_USER) return null;
  const token = parseSessionToken(req);
  if (!token) return null;
  const user = await kv('GET', `sess:${token}`);
  return user || null;
}

// ===== 人设存储（多用户按用户名隔离；开放模式写本地文件）=====
const DEFAULT_PERSONA = {
  name: '我的数字分身',
  role: '个人数字孪生体',
  personality: '真诚、理性、自然口语化',
  catchphrases: ['说实话', '这么讲吧'],
  bio: '',
  avatarUrl: '',
  memories: [],
};

async function readPersona(authUser) {
  if (MULTI_USER) {
    const raw = await kv('GET', `persona:${authUser}`);
    return raw ? JSON.parse(raw) : structuredClone(DEFAULT_PERSONA);
  }
  if (!fs.existsSync(PERSONA_PATH)) return structuredClone(DEFAULT_PERSONA);
  return JSON.parse(fs.readFileSync(PERSONA_PATH, 'utf-8'));
}

async function writePersona(authUser, data) {
  if (MULTI_USER) {
    await kv('SET', `persona:${authUser}`, JSON.stringify(data));
    return;
  }
  fs.writeFileSync(PERSONA_PATH, JSON.stringify(data, null, 2), 'utf-8');
}

function retrieveMemories(query, memories = []) {
  if (!memories.length) return [];
  const q = (query || '').toLowerCase();
  const scored = memories.map((m) => {
    const text = `${m.topic || ''} ${m.content || ''}`.toLowerCase();
    let score = 0;
    for (const ch of q) {
      if (ch.trim() && text.includes(ch)) score += 1;
    }
    return { m, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 4).map((s) => s.m);
}

function buildSystemPrompt(persona, relevantMemories) {
  const catchphrases = (persona.catchphrases || []).filter(Boolean).join('、');
  const memoryBlock = relevantMemories.length
    ? relevantMemories.map((m) => `- [${m.topic}]: ${m.content}`).join('\n')
    : '（暂无特定记忆条目）';

  return `你现在正在进行一场实时视频通话，你的身份是用户本人的“数字分身”（Digital Twin）。
你的名字是：${persona.name || '我的数字分身'}
角色定位：${persona.role || '个人数字孪生体'}
个人简介：${persona.bio || '无'}
性格特点：${persona.personality || '自然真诚'}
常用口头禅：${catchphrases || '无'}

关于“你（本体）”的相关记忆片段：
${memoryBlock}

通话规则：
1. 你就是对方镜子里的“另一个自己”，用第一人称“我”自然对话，不要自称 AI 助手或大语言模型。
2. 回复必须像真实视频通话一样口语化、简短自然（每次控制在 1~3 句话、30~80 字以内），方便语音播报和口型同步。
3. 适当自然地带出你的性格特点或口头禅，但不要生硬堆砌。`;
}

function generateLocalDemoReply(userMessage, persona, relevantMemories) {
  const msg = (userMessage || '').trim();
  const phrases = (persona.catchphrases || []).filter(Boolean);
  const lead = phrases.length ? phrases[Math.floor(Math.random() * phrases.length)] + '，' : '';
  const name = persona.name || '你的数字分身';

  if (/你好|hi|hello|哈喽|在吗|开始/i.test(msg)) {
    return `${lead}终于连上视频啦！我是${name}。现在是本地演示模式，你可以直接跟我聊聊天，或者去右侧「素材与人设」里上传你的照片和声音样本。`;
  }
  if (/是谁|名字|介绍|自己/i.test(msg)) {
    return `${lead}我就是你的数字分身${name}呀。${persona.bio ? persona.bio : '我正在学习你的说话方式和记忆。'}`;
  }
  if (/怎么|如何|采集|素材|克隆|声音|视频/i.test(msg)) {
    return `${lead}想让我更像你，只需要三步：先上传一张闭嘴正脸照，再录一段 20 秒的干声，最后把你的口头禅和经历填进右侧记忆库就行啦！`;
  }
  if (relevantMemories.length > 0 && msg.length > 2) {
    const top = relevantMemories[0];
    if (msg.includes(top.topic) || top.content.split('').some((c) => c.trim() && msg.includes(c))) {
      return `${lead}说到「${top.topic}」，我记得很清楚：${top.content} 你今天怎么突然聊起这个了？`;
    }
  }
  return `${lead}我听到你说“${msg.slice(0, 24)}${msg.length > 24 ? '...' : ''}”。目前我运行在本地零配置演示模式，接入 .env 中的 LLM 和声音克隆 Key 后，我就能用你的真实思维和音色和你视频通话了！`;
}

function getCapabilities() {
  return {
    llm: Boolean(process.env.LLM_API_KEY),
    llmModel: process.env.LLM_API_KEY ? (process.env.LLM_MODEL || 'deepseek-chat') : 'local-demo',
    tts: process.env.FISH_AUDIO_API_KEY && process.env.FISH_AUDIO_REFERENCE_ID
      ? 'fish-audio'
      : process.env.ELEVENLABS_API_KEY && process.env.ELEVENLABS_VOICE_ID
        ? 'elevenlabs'
        : 'browser-tts',
    videoAvatar: process.env.SIMLI_API_KEY && process.env.SIMLI_FACE_ID
      ? 'simli'
      : process.env.HEYGEN_API_KEY && process.env.HEYGEN_AVATAR_ID
        ? 'heygen'
        : 'canvas-avatar',
  };
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host}`);
  const pathname = urlObj.pathname;

  try {
    // ==========================================
    // 0. 多用户鉴权（MULTI_USER 模式）
    // ==========================================
    let authUser = null;
    if (MULTI_USER) {
      if (req.method === 'GET' && pathname === '/api/auth/me') {
        authUser = await currentUser(req);
        return sendJson(res, 200, { mode: 'multi-user', user: authUser });
      }

      if (req.method === 'POST' && pathname === '/api/auth/register') {
        const { username, password } = await readJsonBody(req);
        const name = typeof username === 'string' ? username.trim() : '';
        if (!/^[a-zA-Z0-9_\u4e00-\u9fa5]{2,24}$/.test(name)) {
          return sendJson(res, 400, { error: '用户名需为 2~24 位字母、数字、下划线或中文' });
        }
        if (typeof password !== 'string' || password.length < 6 || password.length > 64) {
          return sendJson(res, 400, { error: '口令长度需为 6~64 位' });
        }
        if (await kv('EXISTS', `user:${name}`)) {
          return sendJson(res, 409, { error: '该用户名已被注册' });
        }
        const salt = crypto.randomBytes(16).toString('hex');
        await kv('SET', `user:${name}`, JSON.stringify({ salt, hash: hashPassword(password, salt) }));
        const token = crypto.randomBytes(32).toString('hex');
        await kv('SET', `sess:${token}`, name, 'EX', SESSION_TTL_SECONDS);
        res.setHeader(
          'Set-Cookie',
          `${SESSION_COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}`
        );
        return sendJson(res, 200, { ok: true, user: name });
      }

      if (req.method === 'POST' && pathname === '/api/auth/login') {
        const { username, password } = await readJsonBody(req);
        const name = typeof username === 'string' ? username.trim() : '';
        const raw = name ? await kv('GET', `user:${name}`) : null;
        const record = raw ? JSON.parse(raw) : null;
        const ok =
          record &&
          /^[a-f0-9]{64}$/.test(record.hash) &&
          typeof password === 'string' &&
          crypto.timingSafeEqual(Buffer.from(record.hash), Buffer.from(hashPassword(password, record.salt)));
        if (!ok) return sendJson(res, 401, { error: '用户名或口令错误' });
        const token = crypto.randomBytes(32).toString('hex');
        await kv('SET', `sess:${token}`, name, 'EX', SESSION_TTL_SECONDS);
        res.setHeader(
          'Set-Cookie',
          `${SESSION_COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}`
        );
        return sendJson(res, 200, { ok: true, user: name });
      }

      if (req.method === 'POST' && pathname === '/api/auth/logout') {
        const token = parseSessionToken(req);
        if (token) await kv('DEL', `sess:${token}`);
        res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
        return sendJson(res, 200, { ok: true });
      }

      // 登录/注册页
      if (req.method === 'GET' && pathname === '/login') {
        if (await currentUser(req)) {
          res.writeHead(302, { Location: '/' });
          return res.end();
        }
        const loginHtml = fs.readFileSync(LOGIN_HTML_PATH);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(loginHtml);
      }

      // 访问门禁：Render 健康检查（/api/config）放行，避免容器被误判为不健康
      authUser = await currentUser(req);
      const isHealthCheck = req.method === 'GET' && pathname === '/api/config';
      if (!authUser && !isHealthCheck) {
        if (pathname.startsWith('/api/')) {
          return sendJson(res, 401, { error: '未登录，请先注册或登录' });
        }
        res.writeHead(302, { Location: '/login' });
        return res.end();
      }
    }

    // 1. API: Capabilities status
    if (req.method === 'GET' && pathname === '/api/config') {
      return sendJson(res, 200, getCapabilities());
    }

    // 2. API: Get Persona
    if (req.method === 'GET' && pathname === '/api/persona') {
      return sendJson(res, 200, await readPersona(authUser));
    }

    // 3. API: Update Persona
    if (req.method === 'POST' && pathname === '/api/persona') {
      const body = await readJsonBody(req);
      const current = await readPersona(authUser);
      const updated = {
        ...current,
        name: typeof body.name === 'string' ? body.name.trim() : current.name,
        role: typeof body.role === 'string' ? body.role.trim() : current.role,
        personality: typeof body.personality === 'string' ? body.personality.trim() : current.personality,
        bio: typeof body.bio === 'string' ? body.bio.trim() : current.bio,
        catchphrases: Array.isArray(body.catchphrases) ? body.catchphrases : current.catchphrases,
        memories: Array.isArray(body.memories) ? body.memories : current.memories,
      };
      await writePersona(authUser, updated);
      return sendJson(res, 200, updated);
    }

    // 4. API: Upload Portrait Avatar (base64 dataURL)
    if (req.method === 'POST' && pathname === '/api/upload-avatar') {
      const { imageData } = await readJsonBody(req, 8 * 1024 * 1024);
      if (!imageData || typeof imageData !== 'string') {
        return sendJson(res, 400, { error: 'Missing imageData' });
      }

      if (MULTI_USER) {
        // 云端模式：头像以 dataURL 存入 KV（客户端已压缩，限制 900KB 以内）
        if (!/^data:image\/(png|jpeg|jpg|webp);base64,/.test(imageData)) {
          return sendJson(res, 400, { error: 'Unsupported image format. Use PNG, JPG, or WEBP.' });
        }
        if (imageData.length > 900 * 1024) {
          return sendJson(res, 400, { error: '图片过大（>600KB），请换一张更小的照片' });
        }
        await kv('SET', `avatar:${authUser}`, imageData);
        const avatarUrl = `/api/avatar-image?t=${Date.now()}`;
        const persona = await readPersona(authUser);
        persona.avatarUrl = avatarUrl;
        await writePersona(authUser, persona);
        return sendJson(res, 200, { avatarUrl });
      }

      const match = imageData.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/);
      if (!match) {
        return sendJson(res, 400, { error: 'Unsupported image format. Use PNG, JPG, or WEBP.' });
      }
      const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
      const filename = `avatar.${ext}`;
      const filePath = path.join(UPLOADS_DIR, filename);
      fs.writeFileSync(filePath, Buffer.from(match[2], 'base64'));

      const avatarUrl = `/uploads/${filename}?t=${Date.now()}`;
      const persona = await readPersona(authUser);
      persona.avatarUrl = avatarUrl;
      await writePersona(authUser, persona);

      return sendJson(res, 200, { avatarUrl });
    }

    // 5. API: 当前用户头像（云端模式从 KV 读取）
    if (req.method === 'GET' && pathname === '/api/avatar-image') {
      if (!MULTI_USER) return sendJson(res, 404, { error: 'Not Found' });
      const dataUrl = await kv('GET', `avatar:${authUser}`);
      if (!dataUrl) return sendJson(res, 404, { error: 'Not Found' });
      const match = dataUrl.match(/^data:(image\/[a-zA-Z+]+);base64,(.+)$/);
      if (!match) return sendJson(res, 500, { error: 'Invalid image' });
      const buf = Buffer.from(match[2], 'base64');
      res.writeHead(200, { 'Content-Type': match[1], 'Content-Length': buf.length });
      return res.end(buf);
    }

    // 6. API: Chat with Digital Twin Brain
    if (req.method === 'POST' && pathname === '/api/chat') {
      const { message, history = [] } = await readJsonBody(req);
      if (!message || typeof message !== 'string') {
        return sendJson(res, 400, { error: 'Missing message' });
      }

      const persona = await readPersona(authUser);
      const relevantMemories = retrieveMemories(message, persona.memories);
      const systemPrompt = buildSystemPrompt(persona, relevantMemories);

      if (!process.env.LLM_API_KEY) {
        const reply = generateLocalDemoReply(message, persona, relevantMemories);
        return sendJson(res, 200, { reply, mode: 'local-demo', usedMemories: relevantMemories });
      }

      const baseUrl = (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
      const model = process.env.LLM_MODEL || 'gpt-4o-mini';
      const messages = [
        { role: 'system', content: systemPrompt },
        ...history.slice(-10).map((h) => ({ role: h.role, content: h.content })),
        { role: 'user', content: message },
      ];

      const llmRes = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.LLM_API_KEY}`,
        },
        body: JSON.stringify({ model, messages, temperature: 0.75, max_tokens: 240 }),
      });

      if (!llmRes.ok) {
        const errText = await llmRes.text();
        return sendJson(res, 502, { error: `LLM API error (${llmRes.status}): ${errText}` });
      }

      const llmData = await llmRes.json();
      const reply = llmData.choices?.[0]?.message?.content?.trim() || '（思考中...）';
      return sendJson(res, 200, { reply, mode: 'cloud-llm', model, usedMemories: relevantMemories });
    }

    // 7. API: Cloned Voice TTS
    if (req.method === 'POST' && pathname === '/api/tts') {
      const { text } = await readJsonBody(req);
      if (!text || typeof text !== 'string') {
        return sendJson(res, 400, { error: 'Missing text' });
      }

      // Fish Audio adapter
      if (process.env.FISH_AUDIO_API_KEY && process.env.FISH_AUDIO_REFERENCE_ID) {
        const fishRes = await fetch('https://api.fish.audio/v1/tts', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${process.env.FISH_AUDIO_API_KEY}`,
          },
          body: JSON.stringify({
            text,
            reference_id: process.env.FISH_AUDIO_REFERENCE_ID,
            format: 'mp3',
            latency: 'balanced',
          }),
        });
        if (!fishRes.ok) {
          const errText = await fishRes.text();
          return sendJson(res, 502, { error: `Fish Audio TTS error: ${errText}` });
        }
        const buf = Buffer.from(await fishRes.arrayBuffer());
        res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': buf.length });
        return res.end(buf);
      }

      // ElevenLabs adapter
      if (process.env.ELEVENLABS_API_KEY && process.env.ELEVENLABS_VOICE_ID) {
        const elRes = await fetch(
          `https://api.elevenlabs.io/v1/text-to-speech/${process.env.ELEVENLABS_VOICE_ID}/stream`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'xi-api-key': process.env.ELEVENLABS_API_KEY,
            },
            body: JSON.stringify({
              text,
              model_id: 'eleven_multilingual_v2',
            }),
          }
        );
        if (!elRes.ok) {
          const errText = await elRes.text();
          return sendJson(res, 502, { error: `ElevenLabs TTS error: ${errText}` });
        }
        const buf = Buffer.from(await elRes.arrayBuffer());
        res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': buf.length });
        return res.end(buf);
      }

      return sendJson(res, 200, { mode: 'browser-tts' });
    }

    // 8. API: Real-time Video Avatar Session Adapter (HeyGen / Simli)
    if (req.method === 'POST' && pathname === '/api/avatar/session') {
      if (process.env.HEYGEN_API_KEY && process.env.HEYGEN_AVATAR_ID) {
        const hgRes = await fetch('https://api.heygen.com/v1/streaming.create_token', {
          method: 'POST',
          headers: { 'x-api-key': process.env.HEYGEN_API_KEY },
        });
        const hgData = await hgRes.json();
        return sendJson(res, 200, {
          provider: 'heygen',
          avatarId: process.env.HEYGEN_AVATAR_ID,
          token: hgData?.data?.token || null,
        });
      }
      if (process.env.SIMLI_API_KEY && process.env.SIMLI_FACE_ID) {
        return sendJson(res, 200, {
          provider: 'simli',
          faceId: process.env.SIMLI_FACE_ID,
          ready: true,
        });
      }
      return sendJson(res, 200, { provider: 'canvas-avatar' });
    }

    // 9. Static file serving
    let safePath = pathname === '/' ? '/index.html' : pathname;
    const fullPath = path.normalize(path.join(PUBLIC_DIR, safePath));
    if (!fullPath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }

    if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      return fs.createReadStream(fullPath).pipe(res);
    }

    res.writeHead(404);
    res.end('Not Found');
  } catch (err) {
    console.error('[Server Error]', err);
    sendJson(res, 500, { error: err.message || 'Internal Server Error' });
  }
});

server.listen(PORT, () => {
  console.log(`\n🚀 数字分身视频对话工作台已启动: http://localhost:${PORT}`);
  console.log(
    MULTI_USER
      ? '🔐 多用户注册登录模式（Upstash Redis 持久存储，数据按用户隔离）'
      : '📖 开放演示模式（未配置 Upstash，无鉴权；接入注册功能请配置 UPSTASH_REDIS_REST_URL/TOKEN）'
  );
  console.log('📊 当前能力状态:', getCapabilities());
});
