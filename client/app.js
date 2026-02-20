const SUBJECTIVE_REGEX = /\b(why|motivat|describe|tell us|explain|one line|why do you)\b/i;

const state = {
  form: null,
  resumeText: '',
  resumeJson: {},
  mapped: [],
  history: JSON.parse(localStorage.getItem('gfa_history') || '[]')
};

const el = {
  apiBase: document.getElementById('apiBase'),
  formUrl: document.getElementById('formUrl'),
  resumeFile: document.getElementById('resumeFile'),
  passphrase: document.getElementById('passphrase'),
  statusBox: document.getElementById('statusBox'),
  mappingTable: document.getElementById('mappingTable'),
  flaggedList: document.getElementById('flaggedList'),
  historyList: document.getElementById('historyList')
};

el.apiBase.value = localStorage.getItem('gfa_api_base') || 'http://localhost:3000';
renderHistory();

document.getElementById('fetchFormBtn').addEventListener('click', fetchForm);
document.getElementById('scanResumeBtn').addEventListener('click', scanResume);
document.getElementById('mapPreviewBtn').addEventListener('click', mapPreview);
document.getElementById('submitApprovedBtn').addEventListener('click', submitApproved);
document.getElementById('submitFlaggedBtn').addEventListener('click', submitFlagged);
document.getElementById('saveReuseBtn').addEventListener('click', saveForReuse);

function setStatus(msg, obj) {
  const text = obj ? `${msg}\n${JSON.stringify(obj, null, 2)}` : msg;
  el.statusBox.textContent = text;
}

function api(path) {
  const base = el.apiBase.value.trim().replace(/\/$/, '');
  localStorage.setItem('gfa_api_base', base);
  return `${base}${path}`;
}

async function fetchForm() {
  try {
    const formUrl = el.formUrl.value.trim();
    if (!formUrl) return setStatus('Please enter a Google Form URL.');
    const r = await fetch(api(`/api/parse-form?url=${encodeURIComponent(formUrl)}`));
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || 'Failed to parse form');
    state.form = data;
    setStatus(`Parsed ${data.count} fields.`, data);
  } catch (e) {
    setStatus(`Fetch form failed: ${e.message}`);
  }
}

async function scanResume() {
  try {
    const file = el.resumeFile.files?.[0];
    if (!file) return setStatus('Please upload a resume file.');

    let text = '';
    if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
      text = await readPdfText(file);
    } else {
      text = await file.text();
    }

    state.resumeText = text;
    state.resumeJson = extractResumeJson(text);
    setStatus('Resume parsed.', state.resumeJson);
  } catch (e) {
    setStatus(`Resume scan failed: ${e.message}`);
  }
}

async function mapPreview() {
  if (!state.form?.fields?.length) return setStatus('Fetch a form first.');
  if (!state.resumeJson || !Object.keys(state.resumeJson).length) return setStatus('Scan resume first.');

  const heuristic = heuristicMap(state.resumeJson, state.form.fields);
  let aiMapping = [];

  try {
    const r = await fetch(api('/api/openai-map'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resumeJson: state.resumeJson, questions: state.form.fields })
    });
    const data = await r.json();
    if (r.ok && Array.isArray(data.mapping) && data.mapping.length) aiMapping = data.mapping;
  } catch (_e) {
    // Graceful fallback: keep heuristics-only mapping.
  }

  state.mapped = mergeMappings(heuristic, aiMapping);
  renderMapping();
  renderFlagged();
  setStatus('Mapping complete. Review before submitting.');
}

function extractResumeJson(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const email = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)?.[0] || '';
  const phone = text.match(/(\+?\d[\d\s()-]{7,}\d)/)?.[0] || '';
  const linkedin = text.match(/https?:\/\/(www\.)?linkedin\.com\/[\w\-/?=%.]+/i)?.[0] || '';
  const github = text.match(/https?:\/\/(www\.)?github\.com\/[\w\-]+/i)?.[0] || '';
  const name = lines[0] || '';
  const skillsLine = lines.find((l) => /skills?/i.test(l)) || '';

  return { name, email, phone, linkedin, github, skillsLine, rawText: text.slice(0, 8000) };
}

function heuristicMap(resumeJson, questions) {
  const corpus = Object.entries(resumeJson)
    .filter(([k, v]) => k !== 'rawText' && v)
    .map(([k, v]) => ({ key: k, value: String(v) }));

  const fuse = new Fuse(corpus, { includeScore: true, keys: ['key', 'value'], threshold: 0.5 });

  return questions.map((q) => {
    const label = (q.label || '').toLowerCase();
    const isSubjective = SUBJECTIVE_REGEX.test(q.label || '');

    let predictedValue = '';
    let confidence = 0.2;
    let reason = 'No strong heuristic match.';

    if (/email/.test(label) && resumeJson.email) {
      predictedValue = resumeJson.email;
      confidence = 0.98;
      reason = 'Direct email label match.';
    } else if (/(phone|mobile|contact number)/.test(label) && resumeJson.phone) {
      predictedValue = resumeJson.phone;
      confidence = 0.95;
      reason = 'Direct phone label match.';
    } else if (/(name|full name)/.test(label) && resumeJson.name) {
      predictedValue = resumeJson.name;
      confidence = 0.9;
      reason = 'Direct name label match.';
    } else {
      const result = fuse.search(q.label || '')[0];
      if (result) {
        const score = 1 - (result.score ?? 1);
        predictedValue = result.item.value;
        confidence = Math.max(0.2, Math.min(0.85, score));
        reason = `Fuzzy match with resume field: ${result.item.key}`;
      }
    }

    return {
      fieldName: q.fieldName,
      label: q.label,
      required: q.required,
      predictedValue,
      confidence,
      reason,
      isSubjective: q.isSubjective || isSubjective,
      status: confidence >= 0.75 ? 'auto-fillable' : confidence >= 0.4 ? 'review' : 'missing'
    };
  });
}

function mergeMappings(heuristic, ai) {
  const aiByName = new Map(ai.map((x) => [x.fieldName, x]));
  return heuristic.map((h) => {
    const a = aiByName.get(h.fieldName);
    if (!a) return h;
    return {
      ...h,
      predictedValue: a.predictedValue || h.predictedValue,
      confidence: Math.max(h.confidence, Number(a.confidence || 0)),
      isSubjective: h.isSubjective || Boolean(a.isSubjective),
      reason: a.reason || h.reason,
      status:
        Math.max(h.confidence, Number(a.confidence || 0)) >= 0.75
          ? 'auto-fillable'
          : Math.max(h.confidence, Number(a.confidence || 0)) >= 0.4
          ? 'review'
          : 'missing'
    };
  });
}

function renderMapping() {
  el.mappingTable.innerHTML = '';

  const header = document.createElement('div');
  header.className = 'table-row small';
  header.innerHTML = '<strong>Question</strong><strong>Status</strong><strong>Confidence</strong><strong>Answer (editable)</strong>';
  el.mappingTable.appendChild(header);

  state.mapped.forEach((row, idx) => {
    const line = document.createElement('div');
    line.className = 'table-row';
    const cls = row.status === 'auto-fillable' ? 'ok' : row.status === 'review' ? 'warn' : 'bad';

    line.innerHTML = `
      <div>${escapeHtml(row.label || row.fieldName)} ${row.required ? '<span class="small">(required)</span>' : ''}</div>
      <div><span class="badge ${cls}">${row.isSubjective ? 'subjective' : row.status}</span></div>
      <div>${row.confidence.toFixed(2)}</div>
      <div><input data-idx="${idx}" value="${escapeAttr(row.predictedValue || '')}" /></div>
    `;

    line.querySelector('input').addEventListener('input', (e) => {
      state.mapped[idx].predictedValue = e.target.value;
    });

    el.mappingTable.appendChild(line);
  });
}

function renderFlagged() {
  const flagged = state.mapped.filter((m) => m.isSubjective || m.status !== 'auto-fillable');
  el.flaggedList.innerHTML = flagged
    .map((f) => `<div><strong>${escapeHtml(f.label)}</strong><div class="small">${escapeHtml(f.reason)}</div></div>`)
    .join('') || '<p class="small">No flagged questions.</p>';
}

async function submitApproved() {
  if (!state.form?.endpoint) return setStatus('No form endpoint loaded. Fetch form first.');

  const blockers = state.mapped.filter((m) => !m.isSubjective && m.required && !String(m.predictedValue || '').trim());
  if (blockers.length) return setStatus('Required non-subjective answers missing. Fill them before approved submit.');

  const approved = Object.fromEntries(
    state.mapped
      .filter((m) => !m.isSubjective && String(m.predictedValue || '').trim())
      .map((m) => [m.fieldName, m.predictedValue])
  );

  await submitPayload(approved, 'approved_submit');
}

async function submitFlagged() {
  if (!state.form?.endpoint) return setStatus('No form endpoint loaded. Fetch form first.');
  const flaggedPayload = Object.fromEntries(
    state.mapped
      .filter((m) => m.isSubjective && String(m.predictedValue || '').trim())
      .map((m) => [m.fieldName, m.predictedValue])
  );

  await submitPayload(flaggedPayload, 'flagged_submit');
}

async function submitPayload(formData, type) {
  try {
    const r = await fetch(api('/api/submit-form'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: state.form.endpoint, formData })
    });
    const data = await r.json();
    if (!r.ok || !data.success) throw new Error(data.error || data.message || 'Submit failed');

    state.history.unshift({ at: new Date().toISOString(), type, count: Object.keys(formData).length, ok: true });
    state.history = state.history.slice(0, 30);
    localStorage.setItem('gfa_history', JSON.stringify(state.history));
    renderHistory();
    setStatus(`Submit success (${type}).`, data);
  } catch (e) {
    state.history.unshift({ at: new Date().toISOString(), type, ok: false, error: e.message });
    state.history = state.history.slice(0, 30);
    localStorage.setItem('gfa_history', JSON.stringify(state.history));
    renderHistory();
    setStatus(`Submit failed: ${e.message}`);
  }
}

function saveForReuse() {
  const data = JSON.stringify({ mapped: state.mapped, resumeJson: state.resumeJson });
  const pass = el.passphrase.value.trim();
  const payload = pass ? xorEncrypt(data, pass) : data;
  localStorage.setItem('gfa_saved', payload);
  localStorage.setItem('gfa_saved_encrypted', String(Boolean(pass)));
  setStatus(pass ? 'Saved in localStorage (encrypted with passphrase).' : 'Saved in localStorage (plain).');
}

function xorEncrypt(input, passphrase) {
  // Lightweight optional obfuscation helper; not a replacement for strong cryptography.
  const out = [];
  for (let i = 0; i < input.length; i += 1) {
    out.push(String.fromCharCode(input.charCodeAt(i) ^ passphrase.charCodeAt(i % passphrase.length)));
  }
  return btoa(out.join(''));
}

async function readPdfText(file) {
  const arrayBuffer = await file.arrayBuffer();
  const pdfjsLib = window['pdfjs-dist/build/pdf'];
  if (!pdfjsLib) throw new Error('PDF library not loaded from CDN.');

  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;

  let text = '';
  for (let i = 1; i <= pdf.numPages; i += 1) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    text += `${content.items.map((x) => x.str).join(' ')}\n`;
  }
  return text;
}

function renderHistory() {
  el.historyList.innerHTML = state.history
    .map((h) => `<div><strong>${h.ok ? 'OK' : 'FAIL'}</strong> ${h.type} - ${h.at}<div class="small">${h.error || `fields=${h.count || 0}`}</div></div>`)
    .join('') || '<p class="small">No attempts yet.</p>';
}

function escapeHtml(s = '') {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function escapeAttr(s = '') {
  return escapeHtml(s).replace(/"/g, '&quot;');
}
