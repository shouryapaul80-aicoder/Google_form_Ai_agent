const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const { parseGoogleFormHtml } = require('./formParser');
const { mapWithOpenAI } = require('./openai');
const { submitGoogleForm } = require('./submitter');

dotenv.config();

const app = express();
const port = Number(process.env.PORT || 3000);
const corsOrigin = process.env.CORS_ORIGIN || '*';

app.use(cors({ origin: corsOrigin }));
app.use(express.json({ limit: '2mb' }));

// Minimal in-memory rate limit stub (per IP + route).
const requests = new Map();
function rateLimitStub(req, res, next) {
  const now = Date.now();
  const key = `${req.ip}:${req.path}`;
  const bucket = requests.get(key) || [];
  const recent = bucket.filter((t) => now - t < 60_000);
  recent.push(now);
  requests.set(key, recent);

  if (recent.length > 60) {
    return res.status(429).json({ error: 'Too many requests. Please retry in a minute.' });
  }
  next();
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'google-form-ai-autofill-server' });
});

app.get('/api/parse-form', rateLimitStub, async (req, res) => {
  try {
    const url = req.query.url;
    if (!url || typeof url !== 'string') {
      return res.status(400).json({ error: 'Missing required query param: url' });
    }

    const target = new URL(url);
    if (!target.hostname.includes('google.com')) {
      return res.status(400).json({ error: 'Only google.com form URLs are allowed.' });
    }

    const response = await fetch(target.toString(), { method: 'GET' });
    if (!response.ok) {
      return res.status(502).json({ error: `Failed to fetch form HTML. Status: ${response.status}` });
    }

    const html = await response.text();
    const parsed = parseGoogleFormHtml(html);

    res.json({
      endpoint: parsed.endpoint,
      fields: parsed.fields,
      count: parsed.fields.length
    });
  } catch (error) {
    res.status(500).json({ error: `Parse failed: ${error.message}` });
  }
});

app.post('/api/openai-map', rateLimitStub, async (req, res) => {
  try {
    const { resumeJson, questions } = req.body || {};
    if (!resumeJson || !Array.isArray(questions)) {
      return res.status(400).json({ error: 'Body must include { resumeJson, questions }.' });
    }

    const result = await mapWithOpenAI({ resumeJson, questions });
    res.json({ mapping: result.mapping, parseError: result.parseError || null });
  } catch (error) {
    const status = error.message.includes('OPENAI_API_KEY') ? 400 : 500;
    res.status(status).json({
      error: error.message,
      fallbackHint: 'Client should continue with heuristic mapping if this endpoint is unavailable.'
    });
  }
});

app.post('/api/submit-form', rateLimitStub, async (req, res) => {
  try {
    const { endpoint, formData } = req.body || {};
    const result = await submitGoogleForm({ endpoint, formData });
    res.json({ success: result.success, status: result.status, message: result.message });
  } catch (error) {
    res.status(400).json({ success: false, error: error.message });
  }
});

app.listen(port, () => {
  console.log(`Server listening on port ${port}`);
});
