const DEFAULT_PERSONA = {
  name: '我的数字分身',
  role: '个人数字孪生体',
  personality: '真诚、理性但带着一点幽默感，说话像微信语音一样自然口语化，不喜欢打官腔。',
  catchphrases: ['说实话', '这么讲吧', '我觉得挺有意思的'],
  bio: '一名对 AI 和效率工具充满好奇心的探索者，喜欢把复杂的事情讲清楚，平时喜欢喝美式咖啡、研究新技术。',
  avatarUrl: '',
  memories: [
    {
      topic: '日常爱好',
      content: '平时喜欢折腾新软件、看科幻电影，周末喜欢去安静的咖啡馆待着。',
    },
    {
      topic: '工作风格',
      content: '喜欢先做个最小可行原型跑起来，再一步步迭代优化，讨厌空谈理论。',
    },
    {
      topic: '数字分身目标',
      content: '希望能通过采集照片、声音和聊天语料，最终实现像照镜子一样和自己实时视频对话。',
    },
  ],
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function getCapabilities(env) {
  return {
    llm: Boolean(env.LLM_API_KEY),
    llmModel: env.LLM_API_KEY ? env.LLM_MODEL || 'deepseek-chat' : 'local-demo',
    tts:
      env.FISH_AUDIO_API_KEY && env.FISH_AUDIO_REFERENCE_ID
        ? 'fish-audio'
        : env.ELEVENLABS_API_KEY && env.ELEVENLABS_VOICE_ID
          ? 'elevenlabs'
          : 'browser-tts',
    videoAvatar:
      env.SIMLI_API_KEY && env.SIMLI_FACE_ID
        ? 'simli'
        : env.HEYGEN_API_KEY && env.HEYGEN_AVATAR_ID
          ? 'heygen'
          : 'canvas-avatar',
  };
}

async function readPersona(env) {
  if (env.DIGITAL_TWIN_KV) {
    const raw = await env.DIGITAL_TWIN_KV.get('persona');
    if (raw) return JSON.parse(raw);
  }
  return structuredClone(DEFAULT_PERSONA);
}

async function writePersona(env, persona) {
  if (env.DIGITAL_TWIN_KV) {
    await env.DIGITAL_TWIN_KV.put('persona', JSON.stringify(persona));
  }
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
    return `${lead}终于连上视频啦！我是${name}。现在是云端演示模式，你可以直接跟我聊聊天，或者去右侧「素材采集」里上传你的照片和声音样本。`;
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
  return `${lead}我听到你说“${msg.slice(0, 24)}${msg.length > 24 ? '...' : ''}”。目前我运行在云端演示模式，配置好 LLM 和声音克隆 Secrets 后，我就能用你的真实思维和音色和你视频通话了！`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    try {
      if (request.method === 'GET' && pathname === '/api/config') {
        return jsonResponse(getCapabilities(env));
      }

      if (request.method === 'GET' && pathname === '/api/persona') {
        return jsonResponse(await readPersona(env));
      }

      if (request.method === 'POST' && pathname === '/api/persona') {
        const body = await request.json();
        const current = await readPersona(env);
        const updated = {
          ...current,
          name: typeof body.name === 'string' ? body.name.trim() : current.name,
          role: typeof body.role === 'string' ? body.role.trim() : current.role,
          personality: typeof body.personality === 'string' ? body.personality.trim() : current.personality,
          bio: typeof body.bio === 'string' ? body.bio.trim() : current.bio,
          catchphrases: Array.isArray(body.catchphrases) ? body.catchphrases : current.catchphrases,
          memories: Array.isArray(body.memories) ? body.memories : current.memories,
        };
        await writePersona(env, updated);
        return jsonResponse(updated);
      }

      if (request.method === 'POST' && pathname === '/api/upload-avatar') {
        const { imageData } = await request.json();
        if (!imageData || typeof imageData !== 'string') {
          return jsonResponse({ error: 'Missing imageData' }, 400);
        }
        if (env.DIGITAL_TWIN_KV) {
          await env.DIGITAL_TWIN_KV.put('avatar_data_url', imageData);
          const avatarUrl = `/api/avatar-image?t=${Date.now()}`;
          const persona = await readPersona(env);
          persona.avatarUrl = avatarUrl;
          await writePersona(env, persona);
          return jsonResponse({ avatarUrl });
        }
        return jsonResponse({ avatarUrl: imageData });
      }

      if (request.method === 'GET' && pathname === '/api/avatar-image') {
        if (!env.DIGITAL_TWIN_KV) return new Response('Not Found', { status: 404 });
        const dataUrl = await env.DIGITAL_TWIN_KV.get('avatar_data_url');
        if (!dataUrl) return new Response('Not Found', { status: 404 });
        const match = dataUrl.match(/^data:(image\/[a-zA-Z+]+);base64,(.+)$/);
        if (!match) return new Response('Invalid image', { status: 500 });
        const binary = Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0));
        return new Response(binary, { headers: { 'Content-Type': match[1] } });
      }

      if (request.method === 'POST' && pathname === '/api/chat') {
        const { message, history = [] } = await request.json();
        if (!message || typeof message !== 'string') {
          return jsonResponse({ error: 'Missing message' }, 400);
        }

        const persona = await readPersona(env);
        const relevantMemories = retrieveMemories(message, persona.memories);
        const systemPrompt = buildSystemPrompt(persona, relevantMemories);

        if (!env.LLM_API_KEY) {
          const reply = generateLocalDemoReply(message, persona, relevantMemories);
          return jsonResponse({ reply, mode: 'local-demo', usedMemories: relevantMemories });
        }

        const baseUrl = (env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
        const model = env.LLM_MODEL || 'gpt-4o-mini';
        const messages = [
          { role: 'system', content: systemPrompt },
          ...history.slice(-10).map((h) => ({ role: h.role, content: h.content })),
          { role: 'user', content: message },
        ];

        const llmRes = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${env.LLM_API_KEY}`,
          },
          body: JSON.stringify({ model, messages, temperature: 0.75, max_tokens: 240 }),
        });

        if (!llmRes.ok) {
          const errText = await llmRes.text();
          return jsonResponse({ error: `LLM API error (${llmRes.status}): ${errText}` }, 502);
        }

        const llmData = await llmRes.json();
        const reply = llmData.choices?.[0]?.message?.content?.trim() || '（思考中...）';
        return jsonResponse({ reply, mode: 'cloud-llm', model, usedMemories: relevantMemories });
      }

      if (request.method === 'POST' && pathname === '/api/tts') {
        const { text } = await request.json();
        if (!text || typeof text !== 'string') {
          return jsonResponse({ error: 'Missing text' }, 400);
        }

        if (env.FISH_AUDIO_API_KEY && env.FISH_AUDIO_REFERENCE_ID) {
          const fishRes = await fetch('https://api.fish.audio/v1/tts', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${env.FISH_AUDIO_API_KEY}`,
            },
            body: JSON.stringify({
              text,
              reference_id: env.FISH_AUDIO_REFERENCE_ID,
              format: 'mp3',
              latency: 'balanced',
            }),
          });
          if (!fishRes.ok) {
            return jsonResponse({ error: `Fish Audio TTS error: ${await fishRes.text()}` }, 502);
          }
          return new Response(fishRes.body, {
            headers: { 'Content-Type': 'audio/mpeg' },
          });
        }

        if (env.ELEVENLABS_API_KEY && env.ELEVENLABS_VOICE_ID) {
          const elRes = await fetch(
            `https://api.elevenlabs.io/v1/text-to-speech/${env.ELEVENLABS_VOICE_ID}/stream`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'xi-api-key': env.ELEVENLABS_API_KEY,
              },
              body: JSON.stringify({ text, model_id: 'eleven_multilingual_v2' }),
            }
          );
          if (!elRes.ok) {
            return jsonResponse({ error: `ElevenLabs TTS error: ${await elRes.text()}` }, 502);
          }
          return new Response(elRes.body, {
            headers: { 'Content-Type': 'audio/mpeg' },
          });
        }

        return jsonResponse({ mode: 'browser-tts' });
      }

      if (request.method === 'POST' && pathname === '/api/avatar/session') {
        if (env.HEYGEN_API_KEY && env.HEYGEN_AVATAR_ID) {
          const hgRes = await fetch('https://api.heygen.com/v1/streaming.create_token', {
            method: 'POST',
            headers: { 'x-api-key': env.HEYGEN_API_KEY },
          });
          const hgData = await hgRes.json();
          return jsonResponse({
            provider: 'heygen',
            avatarId: env.HEYGEN_AVATAR_ID,
            token: hgData?.data?.token || null,
          });
        }
        if (env.SIMLI_API_KEY && env.SIMLI_FACE_ID) {
          return jsonResponse({
            provider: 'simli',
            faceId: env.SIMLI_FACE_ID,
            ready: true,
          });
        }
        return jsonResponse({ provider: 'canvas-avatar' });
      }

      return env.ASSETS.fetch(request);
    } catch (err) {
      console.error(JSON.stringify({ event: 'worker_error', message: err.message }));
      return jsonResponse({ error: err.message || 'Internal Server Error' }, 500);
    }
  },
};
