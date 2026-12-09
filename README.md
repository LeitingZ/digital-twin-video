# Digital Twin Studio · 数字分身视频对话工作台

与"镜子里的另一个自己"实时视频对话 —— 上传你的照片、声音样本和人设记忆，让 AI 用你的方式说话。

**[在线体验 Live Demo](https://digital-twin-video.onrender.com)**（需注册账号；免费套餐冷启动约需 30~50 秒）

## ✨ 特性

- 🎭 **实时视频对话界面**：Canvas 音频驱动分身开箱即用，可升级 Simli / HeyGen 真人级口型
- 🧠 **可插拔大脑**：内置零配置本地演示模式，或接入任意 OpenAI 兼容 LLM（DeepSeek / GPT / Gemini / Groq / Ollama）
- 🔊 **声音克隆 TTS**：Fish Audio（中文效果极佳）/ ElevenLabs，未配置时自动降级浏览器语音合成
- 🗣️ **浏览器语音识别**：Web Speech API，Chrome / Edge 免费可用
- 👤 **多用户注册登录**：人设、记忆库、头像照片按账号隔离，Upstash Redis 持久化存储
- 📦 **零依赖**：核心服务仅用 Node 内置模块，`node server.js` 即可运行
- ☁️ **双部署形态**：Node 服务器（Render 等）+ Cloudflare Worker（KV 存储）

## 🏗️ 架构

```text
[你的麦克风/摄像头]
       │
       ▼ (1) 语音识别 ASR（浏览器 Web Speech API）
[实时文本流] ──▶ [2] 大脑：LLM + 个人记忆库 + 人设 Prompt
                        │
                        ▼ 流式文本回复
                 [3] 声音克隆 TTS（Fish Audio / ElevenLabs）
                        │
                        ▼ 实时音频流
                 [4] 视频驱动（Simli / HeyGen / Canvas 分身）
                        │
                        ▼
               [网页端视频通话界面]
```

## 🚀 快速开始（本地）

```bash
git clone https://github.com/LeitingZ/digital-twin-video.git
cd digital-twin-video
node server.js        # 无需 npm install
```

打开 http://localhost:3000 即可体验零配置演示模式（本地浏览器语音 + Canvas 分身）。

要接入真实 AI 能力，复制 `.env.example` 为 `.env` 并填入对应 Key：

| 环境变量 | 用途 | 未配置时行为 |
|---|---|---|
| `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` | 大脑 LLM（OpenAI 兼容） | 本地演示模式回复 |
| `FISH_AUDIO_API_KEY` / `FISH_AUDIO_REFERENCE_ID` | 声音克隆（推荐中文） | 浏览器语音合成 |
| `ELEVENLABS_API_KEY` / `ELEVENLABS_VOICE_ID` | 声音克隆（备选） | 浏览器语音合成 |
| `SIMLI_API_KEY` / `SIMLI_FACE_ID` | 实时视频分身 | Canvas 分身 |
| `HEYGEN_API_KEY` / `HEYGEN_AVATAR_ID` | 实时视频分身（备选） | Canvas 分身 |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | 多用户注册登录 + 数据持久化 | 开放演示模式（单份共享数据） |

## ☁️ 一键部署到 Render

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/LeitingZ/digital-twin-video)

- 不配置 Upstash → 站点以开放演示模式运行（数据在容器内，重启即清空）
- 配置 Upstash Redis（[免费注册](https://upstash.com)）→ 自动启用注册登录，每人数据独立且持久

Cloudflare Workers 部署（可选）：`npx wrangler deploy`，人设与头像存于 KV。

## 📚 素材采集指南

想要分身"长得像、听起来像、说话像"？参见 [GUIDE.md](GUIDE.md)：正面照拍摄要点、干声录制规范、性格与记忆语料整理方法。

## 📄 许可证

[MIT](LICENSE) © Leiting.Z

## 🙌 作者

**Leiting.Z** · [GitHub @LeitingZ](https://github.com/LeitingZ)
