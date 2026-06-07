# Content Engine

A content calendar generator for LinkedIn and Twitter. Load your brand strategy docs, write a monthly brief, and generate a full month of structured content — then schedule it with Buffer or Publer.

Built for founders and small marketing teams. One session = one month of planned content.

---

## How it works

```
Your brand docs (markdown)
        +
Monthly brief (what's happening this month)
        ↓
  Content Engine
        ↓
  n8n → Gemini
        ↓
  Content Calendar (JSON + visual calendar UI)
        ↓
  Post Copy (full publishable text, per post)
        ↓
  Schedule with Buffer / Publer
```

---

## Requirements

- **Chrome 86+** or **Edge 86+** — requires the File System Access API (Firefox and Safari not supported)
- An **n8n** instance — [n8n.cloud](https://n8n.io) free tier works, or self-hosted
- A **Google AI Studio API key** — free at [aistudio.google.com](https://aistudio.google.com), stored in n8n only

---

## Folder structure

```
content-engine/
├── index.html                        ← open this in Chrome or Edge
├── style.css
├── app.js
├── README.md
├── source-files/                     ← put your brand markdown docs here
│   └── example_brand_context.md     ← template — replace with your own files
├── n8n-workflow/
│   └── workflow.json                 ← import this into your n8n instance
└── content-calendar/
    └── calendar_YYYY-MM.json         ← generated calendars auto-saved here
```

---

## Setup

### Step 1 — Set up n8n

1. Sign up at [n8n.cloud](https://n8n.io) or run n8n locally
2. Go to **Workflows → Import from file**, import `n8n-workflow/workflow.json`
3. In n8n, go to **Credentials → New Credential → Header Auth**
4. Set **Name** to `x-goog-api-key` and **Value** to your Google AI Studio API key
5. Open the imported workflow, click the **Gemini API** node
6. Select your credential in the node settings
7. Click **Activate** (toggle in top-right)
8. Click the **Webhook** node and copy the **Production URL**

### Step 2 — Open the app

1. Open `index.html` in Chrome or Edge
2. Click **Open Project Folder** and select the folder that contains `source-files/`
3. Go to **Settings** and paste your n8n webhook URL

> **Tip:** Your brand data folder and the content-engine tool folder can be separate. Open `index.html` from anywhere, then select any folder that has a `source-files/` directory inside it.

### Step 3 — Add your brand docs

Place your brand strategy markdown files in `source-files/`. These become the AI's full context — everything it knows about your brand comes from these files.

Start from the included `example_brand_context.md` template. Good things to include:

- Brand voice and tone guide
- Target audience / persona docs
- Content buckets and their rules
- Platform-specific guidelines

Designate one file as **Primary Brand Context** — it gets loaded first. The richer your docs, the more on-brand the output.

---

## Using the app

### Brand Context tab (Step 1)
Lists all `.md` files in `source-files/`. Click any file to preview it. Click **Set context** to mark it as Primary Brand Context. Hit **Reload** after adding or updating files.

### Monthly Brief tab (Step 2)
Fill in five fields before generating:

| Field | What to write |
|---|---|
| **Month & Year** | The month you're planning for |
| **Focus this month** | Company goals, campaigns, launches, which audience to prioritise |
| **Format preferences** | Image-heavy, more technical threads, short punchy posts, fewer carousels, etc. |
| **Last month's notes** | What performed well, what flopped, engagement data |
| **Avoid** | Topics, tones, or formats to skip this month |

Briefs are session-only — they're not saved to disk. Your source files provide the persistent brand context; the brief adds what's specific to this month's generation.

### Calendar tab (Step 3)
- Click **Generate Calendar** to create a full month of content
- Toggle between **Month** and **Week** views
- Click any day to see its content plan and regenerate individual items
- Click **↻ Regenerate this week** in week view to refresh a full week
- **Approve** each day when you're happy — approval unlocks post copy generation
- Calendars are auto-saved to `content-calendar/` in your project folder

### Post Copy tab (Step 4)
Once all days are approved, click **Generate Post Copy** to write full publishable text for every post. Each post is formatted for its platform and length. Copy individual posts or filter by platform.

---

## Output schema

Each calendar item contains:

```json
{
  "id": "unique-id",
  "platform": "LinkedIn or Twitter",
  "format": "Text post | Thread | Carousel | Image post | Poll",
  "posting_profile": "Who posts this — Founder, Company Account, etc.",
  "title": "Working title",
  "description": "The idea, angle, why it resonates, what it achieves",
  "hook": "Opening line that earns the second line",
  "key_artifact": "Image prompt / carousel outline / code snippet / data point to feature",
  "cta": "(optional) Call to action",
  "voice": "(optional) Content voice register",
  "archetype": "(optional) Target audience segment",
  "bucket": "(optional) Content bucket category"
}
```

`cta`, `voice`, `archetype`, and `bucket` are only populated when relevant.

---

## Customising the AI prompt

The system prompts and generation rules live inside the n8n workflow in the **Build Prompt** node. Edit them directly in n8n without touching the app:

- Swap Gemini for any other model supported by n8n's HTTP Request node
- Adjust posting cadence rules (how many posts per platform per week)
- Add custom instructions specific to your brand
- Tune the output JSON structure

---

## Troubleshooting

**"Browser not supported"** — Open `index.html` in Chrome or Edge 86+. Firefox and Safari don't support the File System Access API.

**"No source files found"** — Your `.md` files must be directly inside `source-files/`, not in a subfolder.

**n8n returns an error** — Check that the workflow is **Activated** (not just saved) and the Google AI Studio credential is attached to the Gemini API node.

**Calendar saves but won't reload** — The browser needs folder permission on each new session. Click **Open Project Folder** again and select the same folder.

**CORS error in browser console** — The n8n Respond node sets CORS headers. If errors persist, check that your n8n instance is reachable from your browser (not blocked by a firewall or VPN).

---

## Mock mode

Enable **Mock Mode** in Settings to generate a realistic fake calendar without any n8n or API setup. Useful for exploring the UI or testing the workflow before your n8n instance is ready.

---

## License

MIT — use it, fork it, build on it.
