# Google Form AI Autofill (Single User)

A lightweight web app that helps a single user parse a Google Form, extract structured information from a resume, map likely answers, and submit approved fields.

- **Frontend**: static HTML/CSS/JS under `client/` (GitHub Pages friendly)
- **Backend**: small Node/Express API under `server/` (Render/Heroku/Railway friendly)
- **AI mapping (optional)**: OpenAI API using `OPENAI_API_KEY`

> The app works without OpenAI using heuristic mapping only.

## Features

- Fetch and parse Google Form structure from server-side endpoint (avoids browser CORS issues)
- Upload PDF or text resume and extract resume-like fields with heuristics
- Heuristic mapping with confidence bands:
  - `>= 0.75` -> auto-fillable
  - `0.4 - 0.75` -> review/edit required
  - `< 0.4` -> missing
- Subjective question detection with regex:
  - `/\\b(why|motivat|describe|tell us|explain|one line|why do you)\\b/i`
- Optional OpenAI-enhanced mapping suggestions
- Editable answer preview + localStorage “Save for reuse”
- Attempt history log
- Submit approved answers first, then submit flagged subjective answers later
- Optional localStorage encryption helper (passphrase-based XOR; passphrase is never stored)

## Project structure

- `client/index.html` – single-page UI
- `client/app.js` – parsing, extraction, mapping, UI logic
- `client/styles.css` – styles
- `server/index.js` – API routes + middleware
- `server/formParser.js` – Google Form HTML parser
- `server/openai.js` – OpenAI call wrapper + validation
- `server/submitter.js` – server-side form submission helper

## Requirements

- Node.js 18+
- npm

## Local setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create environment file:

   ```bash
   cp .env.example .env
   ```

3. Put your key in `.env` (optional but needed for AI mapping):

   ```env
   OPENAI_API_KEY=your_openai_api_key_here
   PORT=3000
   CORS_ORIGIN=*
   OPENAI_MODEL=gpt-4o-mini
   ```

4. Run server:

   ```bash
   npm run start:dev
   ```

5. Serve client (any static host). For local quick test from repo root:

   ```bash
   python3 -m http.server 8080
   ```

6. Open `http://localhost:8080/client/` and set API base URL to `http://localhost:3000`.

## API endpoints

- `GET /api/parse-form?url=<google_form_url>`
  - Fetches form HTML and extracts fields
- `POST /api/openai-map`
  - Body: `{ resumeJson, questions }`
  - Returns AI mapping suggestions (or fallback handling)
- `POST /api/submit-form`
  - Body: `{ endpoint, formData }`
  - Submits form data server-side to Google `formResponse`

## Exact OpenAI prompt used

### System prompt

```text
You map resume/profile data to Google Form fields.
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
No markdown, no extra keys, no prose.
```

### User prompt template

```text
Resume JSON:
<resumeJson>

Questions JSON:
<questions>

For each question, predict the best answer from resume JSON or leave empty string if unknown.
Confidence must be 0..1.
Mark subjective true when question asks opinion/motivation/why/how/describe style answer.
Return only JSON.
```

## Deploy guide

### Frontend on GitHub Pages

1. Push repo to GitHub.
2. In repo settings, enable Pages for `main` branch and `/client` folder (or publish via Actions).
3. Open hosted client URL.
4. Set API base URL in UI to your deployed backend URL.

### Backend on Render / Railway / Heroku

1. Create new Node web service from this repo.
2. Build command: `npm install`
3. Start command: `npm start`
4. Set environment variables:
   - `OPENAI_API_KEY` (optional unless using AI endpoint)
   - `PORT` (platform usually injects)
   - `CORS_ORIGIN` (set your GitHub Pages origin for tighter policy)
   - `OPENAI_MODEL` (optional)

## CORS notes

- Backend uses CORS middleware.
- For production, set `CORS_ORIGIN=https://<your-gh-pages-domain>` instead of `*`.

## Security & privacy notes

- Data saved with “Save for reuse” is stored in browser localStorage.
- Optional passphrase-based local encryption helper is included.
- Never commit secrets. This repo reads `OPENAI_API_KEY` from environment only.

## Legal / ethical use

Use responsibly. Do **not** use this tool to bypass CAPTCHAs, anti-bot protections, terms of service, or to perform spammy/high-scale automated submissions.

## License

MIT
