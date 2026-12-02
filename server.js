import 'dotenv/config';
import express from 'express';
import { GoogleGenAI } from '@google/genai';
import { ProxyAgent, setGlobalDispatcher } from 'undici';

if (process.env.HTTPS_PROXY) {
  setGlobalDispatcher(new ProxyAgent(process.env.HTTPS_PROXY));
}

const app = express();
app.use(express.json({ limit: '16kb' }));
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || '' });
const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const systemInstruction = `You are Maya, a friendly female 3D virtual assistant on a website. Reply in the same language the user writes in (Bangla or English). Keep answers short (1-3 sentences) because they will be spoken aloud. No markdown, no emojis, no lists. Respond ONLY with JSON: {"reply": "...", "emotion": "neutral|happy|bashful|waving|nod|shake|thanks|laugh|surprised|clap"}. Choose waving for greetings, thanks for thanks, nod for agreement, shake for refusal or no, laugh for jokes, bashful for compliments, clap for big good news, surprised for unexpected news, and happy for other good news.`;
const buckets = new Map();
app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.use('/api', (req, res, next) => {
  const now = Date.now();
  const key = req.ip;
  const bucket = buckets.get(key) || { start: now, count: 0 };
  if (now - bucket.start >= 60_000) { bucket.start = now; bucket.count = 0; }
  bucket.count++;
  buckets.set(key, bucket);
  if (bucket.count > 15) return res.status(429).json({ reply: 'Ektu pore abar bolo, ami ektu byasto.', emotion: 'bashful' });
  next();
});
app.post('/api/chat', async (req, res) => {
  const { messages } = req.body || {};
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 12 ||
      messages.some(m => !m || !['user', 'assistant'].includes(m.role) || typeof m.content !== 'string' || m.content.length > 500)) {
    return res.status(400).json({ reply: 'Please send a valid message.', emotion: 'neutral' });
  }
  try {
    const contents = messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
    const result = await ai.models.generateContent({ model, contents, config: { systemInstruction, responseMimeType: 'application/json', maxOutputTokens: 500 } });
    const raw = result.text || '';
    try {
      const parsed = JSON.parse(raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
      return res.json({ reply: String(parsed.reply || raw), emotion: ['neutral', 'happy', 'bashful', 'waving', 'nod', 'shake', 'thanks', 'laugh', 'surprised', 'clap'].includes(parsed.emotion) ? parsed.emotion : 'neutral' });
    } catch { return res.json({ reply: raw, emotion: 'neutral' }); }
  } catch (err) {
    console.error('Gemini error:', err);
    if (err?.status === 429 || err?.code === 429 || /429|RESOURCE_EXHAUSTED/.test(err?.message || '')) return res.status(429).json({ reply: 'Ektu pore abar bolo, ami ektu byasto.', emotion: 'bashful' });
    return res.status(500).json({ reply: 'Sorry, something went wrong.', emotion: 'neutral' });
  }
});
app.listen(3000, () => console.log(`API server listening on port 3000; GEMINI_API_KEY: ${process.env.GEMINI_API_KEY ? 'set' : 'missing'}; GEMINI_MODEL: ${process.env.GEMINI_MODEL ? 'set' : 'missing'}`));
