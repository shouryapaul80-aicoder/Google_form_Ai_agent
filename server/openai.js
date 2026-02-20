const OpenAI = require('openai');

const SYSTEM_PROMPT = `You map resume/profile data to Google Form fields.
Return ONLY strict JSON with this shape:
{
  "mapping": [
    {
      "fieldName": "entry.123",
      "label": "Question label",
      "predictedValue": "answer",
      "confidence": 0.0,
      "isSubjective": false,
      "reason": "short reason"
    }
  ]
}
No markdown, no extra keys, no prose.`;

function normalizeMapping(mapping = []) {
  return mapping.map((item) => ({
    fieldName: String(item.fieldName || ''),
    label: String(item.label || ''),
    predictedValue: String(item.predictedValue || ''),
    confidence: Math.max(0, Math.min(1, Number(item.confidence || 0))),
    isSubjective: Boolean(item.isSubjective),
    reason: String(item.reason || '')
  }));
}

async function mapWithOpenAI({ resumeJson, questions, model = process.env.OPENAI_MODEL || 'gpt-4o-mini' }) {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error('Missing OPENAI_API_KEY. Set it in environment to use /api/openai-map.');
  }

  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const userPrompt = `Resume JSON:\n${JSON.stringify(resumeJson, null, 2)}\n\nQuestions JSON:\n${JSON.stringify(
    questions,
    null,
    2
  )}\n\nFor each question, predict the best answer from resume JSON or leave empty string if unknown.\nConfidence must be 0..1.\nMark subjective true when question asks opinion/motivation/why/how/describe style answer.\nReturn only JSON.`;

  const completion = await client.chat.completions.create({
    model,
    temperature: 0.2,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: userPrompt }
    ]
  });

  const raw = completion.choices?.[0]?.message?.content || '{}';

  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.mapping)) throw new Error('Invalid mapping array from model');
    return { mapping: normalizeMapping(parsed.mapping), raw };
  } catch (error) {
    return {
      mapping: [],
      raw,
      parseError: `OpenAI returned invalid JSON payload: ${error.message}`
    };
  }
}

module.exports = { mapWithOpenAI, SYSTEM_PROMPT };
