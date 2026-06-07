/* ── Content Engine · app.js ──────────────────────────────── */

// ── State ────────────────────────────────────────────────────
const S = {
  projectHandle:    null,
  srcHandle:        null,
  calHandle:        null,
  files:            {},          // filename → content string
  selectedFile:     null,        // filename currently shown in viewer
  brandContextFile: null,        // filename designated as primary brand context
  previewFile:      null,
  settings:         {},
  tab:              'sources',   // sources | brief | calendar | settings
  view:             'month',     // month | week
  year:             new Date().getFullYear(),
  month:            new Date().getMonth(),   // 0-indexed
  weekOffset:       0,           // weeks from start of month
  calendar:         null,        // current calendar JSON
  availableCals:    [],          // [{filename, monthKey, handle}]
  briefs:           {},          // monthKey → brief obj
  generating:       false,
  generatingCopy:   false,
  selectedDay:      null,
  copyFilter:       'all',
  expandedDays:     {},        // date → false means collapsed
  forwardProgress:  0,         // highest tab index reached via forward navigation
  regeneratingDays: {},        // date → true while per-day copy is regenerating
};

// ── Tab order ────────────────────────────────────────────────
const TAB_ORDER = ['sources', 'brief', 'calendar', 'content'];

// ── Persistence ──────────────────────────────────────────────
const store = {
  save(key, val)  { localStorage.setItem('ce_' + key, JSON.stringify(val)); },
  load(key, def)  { try { const v = localStorage.getItem('ce_' + key); return v ? JSON.parse(v) : def; } catch { return def; } },
};

// ── File System ──────────────────────────────────────────────
async function openFolder() {
  try {
    const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
    S.projectHandle = handle;

    try {
      S.srcHandle = await handle.getDirectoryHandle('source-files');
    } catch {
      alert('Could not find "source-files" folder. Make sure you selected the content-engine root folder.');
      S.projectHandle = null;
      return;
    }

    try {
      S.calHandle = await handle.getDirectoryHandle('content-calendar', { create: true });
    } catch (e) {
      console.warn('content-calendar folder error:', e);
    }

    await reloadFiles();
    await reloadCalendars();
    render();
  } catch (e) {
    if (e.name !== 'AbortError') console.error(e);
  }
}

async function reloadFiles() {
  if (!S.srcHandle) return;
  S.files = {};
  for await (const [name, handle] of S.srcHandle.entries()) {
    if (name.endsWith('.md')) {
      const file = await handle.getFile();
      S.files[name] = await file.text();
    }
  }
  // Auto-select first file if nothing selected
  const names = Object.keys(S.files).sort();
  if (names.length && !S.selectedFile) S.selectedFile = names[0];
  // Clear brandContextFile if the file was removed
  if (S.brandContextFile && !S.files[S.brandContextFile]) {
    S.brandContextFile = null;
    store.save('brandContextFile', null);
  }
}

async function reloadCalendars() {
  if (!S.calHandle) return;
  S.availableCals = [];
  for await (const [name, handle] of S.calHandle.entries()) {
    if (name.startsWith('calendar_') && name.endsWith('.json')) {
      const monthKey = name.slice('calendar_'.length, -'.json'.length);
      S.availableCals.push({ filename: name, monthKey, handle });
    }
  }
  S.availableCals.sort((a, b) => b.monthKey.localeCompare(a.monthKey));

  // Auto-load current month if available
  const cur = monthKey();
  const existing = S.availableCals.find(c => c.monthKey === cur);
  if (existing && !S.calendar) await loadCalendar(cur);
}

async function saveCalendar(data) {
  if (!S.calHandle) return;
  data.month_key = monthKey();
  const filename = `calendar_${data.month_key}.json`;
  const fh = await S.calHandle.getFileHandle(filename, { create: true });
  const w  = await fh.createWritable();
  await w.write(JSON.stringify(data, null, 2));
  await w.close();
  await reloadCalendars();
}

async function loadCalendar(mk) {
  const entry = S.availableCals.find(c => c.monthKey === mk);
  if (!entry) return;
  const file = await entry.handle.getFile();
  S.calendar = JSON.parse(await file.text());
  // Sync view to the loaded calendar's month
  const [y, m] = mk.split('-').map(Number);
  S.year  = y;
  S.month = m - 1;
  S.weekOffset = 0;
  render();
}

// ── Helpers ──────────────────────────────────────────────────
function monthKey(y = S.year, m = S.month) {
  return `${y}-${String(m + 1).padStart(2, '0')}`;
}

function monthLabel(y = S.year, m = S.month) {
  return new Date(y, m, 1).toLocaleString('default', { month: 'long', year: 'numeric' });
}

function daysInMonth(y, m) { return new Date(y, m + 1, 0).getDate(); }

function firstWeekday(y, m) {
  let d = new Date(y, m, 1).getDay(); // 0=Sun
  return (d + 6) % 7; // shift so Mon=0
}

function isToday(y, m, d) {
  const t = new Date();
  return t.getFullYear() === y && t.getMonth() === m && t.getDate() === d;
}

function pad(n) { return String(n).padStart(2, '0'); }

function dateStr(y, m, d) { return `${y}-${pad(m + 1)}-${pad(d)}`; }

function platformClass(p) {
  if (!p) return '';
  const l = p.toLowerCase();
  if (l.includes('linkedin')) return 'linkedin';
  if (l.includes('twitter') || l.includes('x')) return 'twitter';
  return '';
}

function buildContext() {
  const entries = Object.entries(S.files);
  const ordered = S.brandContextFile
    ? [...entries.filter(([n]) => n === S.brandContextFile), ...entries.filter(([n]) => n !== S.brandContextFile)]
    : entries;
  return ordered
    .map(([n, c]) => `--- ${n === S.brandContextFile ? 'PRIMARY BRAND CONTEXT' : 'FILE'}: ${n} ---\n${c}`)
    .join('\n\n');
}

function curBrief() {
  return S.briefs[monthKey()] || {
    month_year:         monthLabel(),
    focus:              '',
    format_preferences: '',
    last_month_notes:   '',
    avoid:              '',
    platforms:          ['LinkedIn', 'Twitter'],
  };
}

function weekDates(weekOffset) {
  // Returns 7 date strings for the week at offset from month start
  const first = new Date(S.year, S.month, 1);
  const firstMon = new Date(first);
  firstMon.setDate(first.getDate() - ((first.getDay() + 6) % 7)); // back to Mon
  const start = new Date(firstMon);
  start.setDate(firstMon.getDate() + weekOffset * 7);
  const dates = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    dates.push({ year: d.getFullYear(), month: d.getMonth(), day: d.getDate(), dateStr: dateStr(d.getFullYear(), d.getMonth(), d.getDate()) });
  }
  return dates;
}

function itemsForDate(ds) {
  if (!S.calendar?.days) return [];
  const day = S.calendar.days.find(d => d.date === ds);
  return day?.items || [];
}

function totalWeeks() {
  const offset = firstWeekday(S.year, S.month);
  const days   = daysInMonth(S.year, S.month);
  return Math.ceil((offset + days) / 7);
}

// ── Mock Data ────────────────────────────────────────────────
const MOCK_LI_POSTS = [
  { title: 'Why most content strategies fail', format: 'Text post', hook: 'Most brands treat content like a megaphone. Here\'s what actually works.', description: 'A founder-voice post breaking down the gap between content quantity and content strategy. Targets marketing leads who are frustrated with low ROI on content efforts.', key_artifact: 'Carousel slide outline: Slide 1 — The megaphone problem, Slide 2 — Why reach ≠ revenue, Slide 3 — The trust-first framework, Slide 4 — What to track instead', bucket: 'Thought Leadership' },
  { title: 'The research process behind our positioning', format: 'Carousel', hook: 'We interviewed 40 customers before writing a single word of copy.', description: 'Behind-the-scenes look at how deep customer research drives positioning. Appeals to founders and marketing teams who are scaling and need a repeatable process.', key_artifact: 'Carousel: 6 slides showing the research framework — interview guide, synthesis method, positioning map output', bucket: 'Process & Behind the Scenes' },
  { title: 'One metric we stopped tracking', format: 'Text post', hook: 'We deleted our follower count from our weekly dashboard. Here\'s why.', description: 'Contrarian take on vanity metrics in B2B marketing. Resonates with growth-stage teams who are overwhelmed with data but unclear on what moves the needle.', key_artifact: 'Data point: 3-month period where follower count grew 40% but pipeline was flat — use as anchor', bucket: 'Insights & Data' },
  { title: 'How we onboard new clients in 48 hours', format: 'Text post', hook: 'Our clients go from signed contract to first deliverable in 48 hours. Here\'s the system.', description: 'Operational transparency post that doubles as social proof. Shows the precision and care behind the work, attracting buyers who value reliability.', key_artifact: 'Step-by-step onboarding checklist: intake form → kickoff call → shared workspace → first draft', bucket: 'Process & Behind the Scenes' },
  { title: 'What we learned from our worst-performing month', format: 'Text post', hook: 'February was our worst month of the year. Here\'s exactly what happened.', description: 'Honest founder reflection that builds trust through vulnerability. Positions the brand as thoughtful and growth-oriented rather than performatively successful.', key_artifact: 'Quote to feature: "The month we stopped posting consistently was the month we stopped being top of mind"', bucket: 'Founder Story' },
  { title: 'The content formats that actually drive pipeline', format: 'Carousel', hook: 'We tracked 6 months of content. Only 2 formats drove actual leads.', description: 'Data-backed post about content format ROI. Directly relevant to marketing managers who need to justify content investment to leadership.', key_artifact: 'Carousel: Bar chart showing format vs pipeline contribution — text posts and case studies outperform everything else', bucket: 'Insights & Data' },
  { title: 'Why we say no to most clients', format: 'Text post', hook: 'We turned down 3 clients last month. Here\'s the criteria we use.', description: 'Positioning post that signals selectivity and quality standards. Attracts ideal clients while filtering out poor-fit leads.', key_artifact: 'Framework: 4-question fit filter we use in every discovery call', bucket: 'Thought Leadership' },
  { title: 'Case study: 3x pipeline in 90 days', format: 'Text post', hook: 'A B2B SaaS team tripled their pipeline in 90 days. No ads. No cold outreach.', description: 'Outcome-first case study post that leads with the result and explains the method. High-intent content for buyers in evaluation mode.', key_artifact: 'Data points: Week 1 baseline metrics, Week 12 outcomes, 3 tactical changes that drove the shift', bucket: 'Social Proof & Case Studies' },
];

const MOCK_TW_POSTS = [
  { title: 'Content ≠ marketing', format: 'Thread', hook: 'Content is not marketing. Here\'s the difference (and why it matters for your pipeline):', description: 'A tight 5-tweet thread unpacking the distinction between content as awareness and content as a revenue function. Highly shareable among marketing practitioners.', key_artifact: 'Thread structure: Tweet 1 — the hook, Tweets 2-4 — the 3 distinctions, Tweet 5 — the reframe, Tweet 6 — CTA', bucket: 'Thought Leadership' },
  { title: 'Hot take: most brand voice docs are useless', format: 'Text post', hook: 'Hot take: most brand voice docs are useless. Here\'s what to build instead.', description: 'Short punchy take targeting brand and content leads. Challenges conventional wisdom to generate engagement and signal expertise.', key_artifact: 'Specific contrast: "Don\'t write: sound human. Write: use short sentences under 15 words in the first paragraph"', bucket: 'Thought Leadership' },
  { title: 'The 30-60-90 content plan', format: 'Thread', hook: 'The 30-60-90 content plan that every early-stage SaaS should steal:', description: 'Tactical thread with a clear framework. Optimised for saves and shares from startup founders and growth marketers.', key_artifact: 'Thread: 30 days = audience research + 3 anchor posts, 60 days = format testing, 90 days = doubling what worked', bucket: 'Process & Behind the Scenes' },
  { title: 'Engagement bait vs insight posts', format: 'Text post', hook: 'Engagement bait gets likes. Insight posts get DMs. Know the difference.', description: 'Short two-sided observation that positions against low-quality content tactics. Good for establishing credibility with sophisticated buyers.', key_artifact: 'Side-by-side example: engagement bait tweet vs insight tweet on the same topic', bucket: 'Thought Leadership' },
  { title: 'What I wish I knew about B2B content', format: 'Thread', hook: 'What I wish I knew about B2B content before we wasted 6 months:', description: 'Personal retrospective thread that combines vulnerability with tactical advice. High engagement format that attracts founders and early-stage marketers.', key_artifact: 'Thread: 6 lessons, one per tweet, ending with the meta-lesson about distribution over creation', bucket: 'Founder Story' },
  { title: 'Poll: what kills your content consistency?', format: 'Poll', hook: 'What\'s the #1 thing that kills content consistency?', description: 'Engagement poll that surfaces audience pain points while generating interaction. Feeds back into future content decisions.', key_artifact: 'Poll options: No time / No ideas / No process / No results to show', bucket: 'Community & Engagement' },
  { title: 'The LinkedIn algorithm in plain English', format: 'Thread', hook: 'The LinkedIn algorithm in plain English (no fluff):', description: 'Demystification thread about platform mechanics. Saves and shares optimised. Good for growing the audience with people actively trying to improve their content.', key_artifact: 'Thread: 7 actual signals LinkedIn weights — dwell time, early comments, reshares from outside your network, save rate', bucket: 'Insights & Data' },
  { title: 'Unpopular opinion: post less, not more', format: 'Text post', hook: 'Unpopular opinion: most brands should post less, not more.', description: 'Contrarian take on content volume that challenges the "post every day" default. Highly shareable among burned-out content creators.', key_artifact: 'Stat to anchor: brands posting 3x/week with high quality consistently outperform daily low-quality posting in pipeline metrics', bucket: 'Thought Leadership' },
  { title: 'Thread: how to write a hook', format: 'Thread', hook: 'How to write a hook that stops the scroll. A thread:', description: 'Craft-focused thread on copywriting mechanics. Attracts content and marketing practitioners. High save rate.', key_artifact: 'Thread: 5 hook formulas with before/after examples for each', bucket: 'Process & Behind the Scenes' },
  { title: 'The 3 types of B2B content buyers', format: 'Text post', hook: 'There are 3 types of people reading your B2B content. Most brands only write for one.', description: 'Audience segmentation insight that reframes how to think about content distribution. Strategic value for marketing managers building a content function.', key_artifact: 'Framework: Researchers (top of funnel), Evaluators (mid-funnel), Champions (internal advocates) — with content type mapped to each', bucket: 'Insights & Data' },
];

function buildMockCalendar(payload) {
  const mk = payload.month_key || monthKey();
  const [yr, mo] = mk.split('-').map(Number);
  const monthNames = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const monthLabel = monthNames[mo - 1] + ' ' + yr;
  const days = daysInMonth(yr, mo);

  const result = { month: monthLabel, generated_at: new Date().toISOString(), brief_summary: 'Mock calendar for development — realistic LinkedIn and Twitter content spread across the month.', days: [] };

  let liIdx = 0, twIdx = 0, id = 1;
  for (let d = 1; d <= days; d++) {
    const date = `${yr}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    const dow = new Date(yr, mo - 1, d).getDay(); // 0=Sun
    const items = [];

    if ([1, 3, 5].includes(dow) && liIdx < MOCK_LI_POSTS.length) {
      const p = MOCK_LI_POSTS[liIdx++ % MOCK_LI_POSTS.length];
      items.push({ id: `mock-li-${id++}`, platform: 'LinkedIn', posting_profile: 'Founder', voice: 'Domain', archetype: 'Marketing Lead', ...p });
    }

    const twDays = d % 3 === 0 ? 2 : 1;
    if ([1, 2, 4, 6].includes(dow) && twIdx < MOCK_TW_POSTS.length) {
      for (let t = 0; t < Math.min(twDays, 2); t++) {
        const p = MOCK_TW_POSTS[twIdx++ % MOCK_TW_POSTS.length];
        items.push({ id: `mock-tw-${id++}`, platform: 'Twitter', posting_profile: d % 4 === 0 ? 'Company Account' : 'Founder', voice: 'Narrative', archetype: 'Startup Founder', ...p });
      }
    }

    if (items.length) result.days.push({ date, items });
  }
  return result;
}

// ── Mock post copy ────────────────────────────────────────────
function buildMockPostCopy(items) {
  return (items || []).map(item => {
    const platform = (item.platform || '').toLowerCase();
    const format   = (item.format   || '').toLowerCase();
    const hook     = item.hook || item.title || '';
    let copy = '';

    if (platform === 'linkedin' && format === 'carousel') {
      copy = `[Slide 1 — Hook]\n${hook}\n\n[Slide 2 — The problem]\nMost teams skip the foundation entirely.\nThey jump straight to tactics when the strategy isn't clear yet.\n\n[Slide 3 — The insight]\nThe brands winning at content aren't posting the most.\nThey're posting with the most precision.\n\n[Slide 4 — The framework]\n→ Start with audience clarity\n→ Identify the 3 core trust gaps\n→ Create one piece per gap — nothing more\n\n[Slide 5 — The result]\nContent that feels inevitable to the reader.\nNot content that feels like effort.\n\n[Slide 6 — CTA]\nSave this. Follow for more B2B content strategy.`;
    } else if (platform === 'twitter' && format.includes('thread')) {
      copy = `${hook}\n\nA thread 🧵\n\n---\n\n1/ Most teams get this completely backwards.\n\nThey start with what they want to say — not what their audience needs to hear.\n\n---\n\n2/ The fix is simpler than you think:\n\nStop asking "what should we post?"\n\nStart asking "what does our buyer need to understand before they can trust us?"\n\n---\n\n3/ Once you reframe it that way, the content practically writes itself.\n\nYour entire library is just answers to that question.\n\n---\n\n4/ Here's the system:\n\n→ Map the buyer journey\n→ Find the 5 biggest trust gaps\n→ Write one piece per gap\n\nThat's the whole strategy.\n\n---\n\n5/ Most brands have it backwards.\n\nThey create first, then wonder why nothing converts.\n\nStart with the gap. The content follows.\n\n---\n\nFollow for more on B2B content strategy. I post weekly.`;
    } else if (platform === 'twitter') {
      copy = `${hook}\n\nHere's what nobody says out loud:\n\nReach is a vanity metric.\n\nThe only number that matters: did this move the right person one step closer to buying?\n\nPost less. Be more specific.\n\n#B2BMarketing #ContentStrategy`;
    } else if (format === 'poll') {
      copy = `${hook}\n\n🔘 No time\n🔘 No ideas\n🔘 No process\n🔘 No results to show\n\n(Dropping my answer in the comments 👇)`;
    } else {
      copy = `${hook}\n\nI've been thinking about this a lot lately.\n\nAfter working with dozens of B2B teams over the past few years, the pattern is impossible to ignore:\n\nThe brands that win at content aren't posting the most. They're posting with the most precision.\n\nThree things I see in every high-performing content programme:\n\n1. They start with the audience's problem — not the brand's agenda\n2. They measure pipeline influence, not just engagement\n3. They write less and say more\n\nThe irony? Most content teams know this. But the pressure to be "always on" kills the discipline.\n\nThe question isn't "how do we post more?"\n\nIt's "what would we say if we only had one shot this month?"\n\nWrite that post. Every time.\n\n---\n\nWhat's the biggest challenge in your content right now? Drop it below 👇\n\n#B2BMarketing #ContentStrategy #GrowthMarketing`;
    }

    return { id: item.id, copy };
  });
}

// ── API ──────────────────────────────────────────────────────
async function callN8n(payload) {
  if (S.settings.mockMode) {
    await new Promise(r => setTimeout(r, 1400));
    if (payload.request_type === 'generate_post_copy') {
      return { items: buildMockPostCopy(payload.items) };
    }
    const cal = buildMockCalendar(payload);
    if (payload.request_type === 'regenerate_day') {
      const day = cal.days.find(d => d.date === payload.target_date) || { date: payload.target_date, items: [] };
      return { days: [day] };
    }
    if (payload.request_type === 'regenerate_week') {
      return { days: cal.days.filter(d => (payload.target_dates || []).includes(d.date)) };
    }
    return cal;
  }
  const url = S.settings.webhookUrl;
  if (!url) { alert('Set your n8n webhook URL in Settings first.'); return null; }
  const res = await fetch(url, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`n8n responded ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return data.calendar ?? data;
}

async function generateCalendar() {
  const ctx = buildContext();
  if (!ctx.trim()) { alert('No source files loaded. Open your project folder first.'); return; }

  S.generating = true; render();
  try {
    const data = await callN8n({
      request_type:   'generate_calendar',
      month_key:      monthKey(),
      system_context: ctx,
      monthly_brief:  curBrief(),
    });
    if (data) {
      S.calendar = data;
      await saveCalendar(data);
    }
  } catch (e) {
    alert('Generation error: ' + e.message);
    console.error(e);
  } finally {
    S.generating = false; render();
  }
}

async function regenerateDay(ds) {
  S.generating = true; render();
  try {
    const data = await callN8n({
      request_type:     'regenerate_day',
      month_key:        monthKey(),
      target_date:      ds,
      system_context:   buildContext(),
      monthly_brief:    curBrief(),
      existing_calendar: S.calendar,
    });
    if (data?.days?.[0]) {
      const newDay = data.days[0];
      const idx = S.calendar.days?.findIndex(d => d.date === ds) ?? -1;
      if (idx >= 0) S.calendar.days[idx] = newDay;
      else { S.calendar.days = [...(S.calendar.days || []), newDay].sort((a,b)=>a.date.localeCompare(b.date)); }
      await saveCalendar(S.calendar);
    }
  } catch (e) {
    alert('Regeneration error: ' + e.message);
  } finally {
    S.generating = false;
    closeModal();
    render();
  }
}

async function regenerateWeek(weekOffset) {
  const dates = weekDates(weekOffset).map(d => d.dateStr);
  S.generating = true; render();
  try {
    const data = await callN8n({
      request_type:     'regenerate_week',
      month_key:        monthKey(),
      target_dates:     dates,
      system_context:   buildContext(),
      monthly_brief:    curBrief(),
      existing_calendar: S.calendar,
    });
    if (data?.days) {
      data.days.forEach(newDay => {
        const idx = S.calendar.days?.findIndex(d => d.date === newDay.date) ?? -1;
        if (idx >= 0) S.calendar.days[idx] = newDay;
        else S.calendar.days = [...(S.calendar.days || []), newDay];
      });
      S.calendar.days.sort((a,b) => a.date.localeCompare(b.date));
      await saveCalendar(S.calendar);
    }
  } catch (e) {
    alert('Regeneration error: ' + e.message);
  } finally {
    S.generating = false; render();
  }
}

async function generatePostCopy() {
  const allItems = [];
  (S.calendar?.days || []).forEach(day => {
    (day.items || []).forEach(item => {
      allItems.push({
        id:             item.id,
        platform:       item.platform,
        format:         item.format,
        title:          item.title,
        description:    item.description,
        hook:           item.hook,
        key_artifact:   item.key_artifact,
        cta:            item.cta,
        posting_profile: item.posting_profile,
        bucket:         item.bucket,
        voice:          item.voice,
      });
    });
  });

  if (!allItems.length) return;

  S.generatingCopy = true; S.tab = 'content'; render();
  try {
    const data = await callN8n({
      request_type:   'generate_post_copy',
      month_key:      monthKey(),
      system_context: buildContext(),
      monthly_brief:  curBrief(),
      items:          allItems,
    });

    if (data?.items) {
      data.items.forEach(({ id, copy }) => {
        (S.calendar?.days || []).forEach(day => {
          const item = day.items?.find(i => i.id === id);
          if (item) item._copy = copy;
        });
      });
      S.calendar._copyGeneratedAt = new Date().toISOString();
      await saveCalendar(S.calendar);
    }
  } catch (e) {
    alert('Copy generation error: ' + e.message);
    console.error(e);
  } finally {
    S.generatingCopy = false; render();
  }
}

async function regenerateDayCopy(date) {
  const dayObj = S.calendar?.days?.find(d => d.date === date);
  if (!dayObj?.items?.length) return;

  const items = dayObj.items.map(item => ({
    id:              item.id,
    platform:        item.platform,
    format:          item.format,
    title:           item.title,
    description:     item.description,
    hook:            item.hook,
    key_artifact:    item.key_artifact,
    cta:             item.cta,
    posting_profile: item.posting_profile,
    bucket:          item.bucket,
    voice:           item.voice,
  }));

  S.regeneratingDays[date] = true; render();
  try {
    const data = await callN8n({
      request_type:   'generate_post_copy',
      month_key:      monthKey(),
      system_context: buildContext(),
      monthly_brief:  curBrief(),
      items,
    });
    if (data?.items) {
      data.items.forEach(({ id, copy }) => {
        const item = dayObj.items.find(i => i.id === id);
        if (item) item._copy = copy;
      });
      await saveCalendar(S.calendar);
    }
  } catch (e) {
    alert('Copy generation error: ' + e.message);
  } finally {
    S.regeneratingDays[date] = false; render();
  }
}

// ── Modal ────────────────────────────────────────────────────
function openModal(html) {
  document.getElementById('modal').innerHTML = html;
  document.getElementById('modal').classList.remove('hidden');
  document.getElementById('overlay').classList.remove('hidden');
}

function closeModal() {
  document.getElementById('modal').classList.add('hidden');
  document.getElementById('overlay').classList.add('hidden');
  S.selectedDay = null;
}

function showDayModal(ds) {
  S.selectedDay = ds;
  const items = itemsForDate(ds);
  const dayObj = S.calendar?.days?.find(d => d.date === ds);
  const approved = !!dayObj?._approved;
  const d = new Date(ds + 'T12:00:00');
  const label = d.toLocaleDateString('default', { weekday: 'long', month: 'long', day: 'numeric' });

  const hasItems = items.length > 0;
  const itemsHtml = hasItems
    ? items.map(item => renderContentItem(item, ds)).join('')
    : `<div class="no-items">No content planned for this day.<br><span class="text-muted">Click "Generate content for this day" to add items.</span></div>`;

  openModal(`
    <div class="modal-header">
      <div>
        <div class="modal-title">${label}</div>
        <div class="modal-date">${hasItems ? `${items.length} item${items.length !== 1 ? 's' : ''} planned` : 'No content yet'}${approved ? ' · <span style="color:var(--success);font-weight:700">✓ Approved</span>' : ''}</div>
      </div>
      <button class="btn btn-ghost btn-icon" onclick="closeModal()">✕</button>
    </div>
    <div class="modal-body">${itemsHtml}</div>
    <div class="modal-footer">
      <button class="btn btn-secondary btn-sm" onclick="regenerateDay('${ds}')">
        ${hasItems ? '↻ Regenerate this day' : '✦ Generate content for this day'}
      </button>
      <div style="display:flex;gap:8px;align-items:center">
        ${approved
          ? `<span class="day-approved-badge">✓ Day Approved</span>`
          : `<button class="btn btn-success btn-sm" onclick="approveDayContent('${ds}')" ${!hasItems ? 'disabled' : ''}>✓ Looks Good for Today</button>`
        }
        <button class="btn btn-ghost btn-sm" onclick="closeModal()">Close</button>
      </div>
    </div>
  `);
}

async function approveAllDays() {
  if (!S.calendar?.days) return;
  S.calendar.days.forEach(day => { if (day.items?.length > 0) day._approved = true; });
  await saveCalendar(S.calendar);
  render();
}

function toggleDayExpand(date) {
  const body    = document.getElementById(`day-body-${date}`);
  const chevron = document.getElementById(`day-chevron-${date}`);
  if (!body) return;
  const nowHidden = body.style.display === 'none';
  body.style.display    = nowHidden ? '' : 'none';
  if (chevron) chevron.textContent = nowHidden ? '▼' : '▶';
}

async function approveDayContent(ds) {
  const day = S.calendar?.days?.find(d => d.date === ds);
  if (!day) return;
  day._approved = true;
  await saveCalendar(S.calendar);
  closeModal();
  render();
}


function renderContentItem(item, ds) {
  const pc = platformClass(item.platform);
  const optional = (label, val) => val ? `
    <div class="content-field">
      <div class="field-label">${label}</div>
      <div class="field-value">${val}</div>
    </div>` : '';

  const tags = [item.voice, item.archetype, item.bucket].filter(Boolean);

  return `
    <div class="content-item">
      <div class="content-item-header">
        <span class="platform-tag ${pc}">${item.platform || ''}</span>
        ${item.format ? `<span class="format-tag">${item.format}</span>` : ''}
      </div>
      ${item.posting_profile ? `
        <div class="posting-profile-row">
          <span class="posting-profile-label">Posted by</span>
          <span class="posting-profile-name">${escHtml(item.posting_profile)}</span>
        </div>` : ''}
      <div class="content-field">
        <div class="field-label">Title</div>
        <div class="field-value" style="font-weight:600">${item.title || '—'}</div>
      </div>
      <div class="content-field">
        <div class="field-label">Description</div>
        <div class="field-value">${item.description || '—'}</div>
      </div>
      ${optional('Hook', item.hook ? `<span class="hook">"${item.hook}"</span>` : '')}
      ${item.key_artifact ? `
        <div class="content-field">
          <div class="field-label">Key Artifact / Resource Prompt</div>
          <div class="field-value artifact">${item.key_artifact}</div>
        </div>` : ''}
      ${optional('CTA', item.cta)}
      ${tags.length ? `
        <div class="content-field">
          <div class="tag-row">${tags.map(t => `<span class="tag">${t}</span>`).join('')}</div>
        </div>` : ''}
    </div>
  `;
}

// ── Render ───────────────────────────────────────────────────
function render() {
  const app = document.getElementById('app');
  app.innerHTML = renderApp();
  bindEvents();
}

function renderApp() {
  if (!window.showDirectoryPicker) return renderUnsupported();
  return `
    ${renderHeader()}
    ${renderTabs()}
    <div class="main">${renderTab()}</div>
    ${renderFooter()}
  `;
}

function renderUnsupported() {
  return `<div class="unsupported">
    <div class="empty-icon" style="font-size:18px;font-weight:800;color:var(--warning)">!</div>
    <h2>Browser not supported</h2>
    <p>Content Engine requires the File System Access API, available in Chrome 86+ and Edge 86+. Please open this file in Chrome or Edge.</p>
  </div>`;
}

function renderHeader() {
  const folderName = S.projectHandle?.name;
  return `
    <header class="header">
      <div class="header-left">
        <div class="logo">
          <div class="logo-mark">
            <svg viewBox="0 0 14 14" xmlns="http://www.w3.org/2000/svg"><rect x="1" y="1" width="5" height="5" rx="1.2"/><rect x="8" y="1" width="5" height="5" rx="1.2"/><rect x="1" y="8" width="5" height="5" rx="1.2"/><rect x="8" y="8" width="5" height="5" rx="1.2" opacity=".5"/></svg>
          </div>
          content<span>engine</span>
        </div>
        ${folderName ? `<div class="folder-badge">${escHtml(folderName)}</div>` : ''}
      </div>
      <div class="header-right">
        <button class="btn btn-ghost btn-sm" onclick="showAboutModal()">About</button>
        <button class="btn btn-ghost btn-sm" onclick="setTab('settings')">Settings</button>
      </div>
    </header>
  `;
}

function renderTabs() {
  const fileCount    = Object.keys(S.files).length;
  const brief        = curBrief();
  const monthBrief   = S.briefs[monthKey()];
  const briefComplete = !!(monthBrief && (
    monthBrief.focus?.trim() || monthBrief.month_year?.trim() ||
    monthBrief.format_preferences?.trim() || monthBrief.last_month_notes?.trim() || monthBrief.avoid?.trim()
  ));
  const step1Done    = !!S.projectHandle && !!S.brandContextFile;
  const copyReady    = hasCopyGenerated();

  const fp = S.forwardProgress;

  const steps = [
    {
      id: 'sources', num: '1', label: 'Brand Context',
      badge: fileCount || null,
      complete: fp > 0 && step1Done,
      locked: false,
      tip: '',
    },
    {
      id: 'brief', num: '2', label: 'Monthly Brief',
      complete: fp > 1 && briefComplete,
      locked: !step1Done,
      tip: 'Complete Brand Context first',
    },
    {
      id: 'calendar', num: '3', label: 'Calendar',
      complete: fp > 2 && !!S.calendar,
      locked: !step1Done,
      tip: 'Complete Brand Context first',
    },
    {
      id: 'content', num: '4', label: 'Post Copy',
      complete: fp >= 3 && copyReady,
      locked: !step1Done || !copyReady,
      tip: !step1Done ? 'Complete Brand Context first' : 'Approve all days and generate post copy first',
    },
  ];

  return `
    <nav class="steps-nav">
      ${steps.map((s, i) => `
        ${i > 0 ? '<span class="step-sep">→</span>' : ''}
        <button class="step-btn ${S.tab === s.id ? 'active' : ''} ${s.complete ? 'complete' : ''} ${s.locked ? 'locked' : ''}"
                onclick="${s.locked ? '' : `setTab('${s.id}')`}"
                ${s.locked ? `disabled title="${s.tip}"` : ''}>
          <span class="step-num">${s.complete ? '✓' : s.num}</span>
          <span class="step-label">${s.label}</span>
          ${s.badge && !s.complete ? `<span class="tab-count">${s.badge}</span>` : ''}
        </button>
      `).join('')}
    </nav>
  `;
}

function renderTab() {
  if (!S.projectHandle && S.tab !== 'settings') return renderOpenFolder();
  switch (S.tab) {
    case 'sources':  return renderSourcesTab();
    case 'brief':    return renderBriefTab();
    case 'calendar': return renderCalendarTab();
    case 'content':  return renderContentTab();
    case 'settings': return renderSettingsTab();
    default:         return '';
  }
}

function renderOpenFolder() {
  return `
    <div class="home">

      <div class="home-hero">
        <h2 class="home-title">From brand strategy docs<br>to a month of content — in one session.</h2>
        <p class="home-subtitle">Load your brand markdown files, fill in what's happening this month, and generate a full LinkedIn and Twitter calendar with hooks, descriptions, and publishable post copy.</p>
        <div class="home-cta-row">
          <button class="btn btn-primary home-cta-btn" onclick="openFolder()">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" style="width:15px;height:15px;flex-shrink:0"><path d="M1.5 5.5A1.5 1.5 0 0 1 3 4h3.44l1.5 1.5H13A1.5 1.5 0 0 1 14.5 7v5A1.5 1.5 0 0 1 13 13.5H3A1.5 1.5 0 0 1 1.5 12z"/></svg>
            Open Project Folder
          </button>
          <span class="home-meta">Chrome or Edge only &nbsp;·&nbsp; Your files never leave your computer</span>
        </div>
      </div>

      <div class="home-steps-wrap">

        <div class="home-phase">
          <div class="home-phase-label">
            <span class="home-phase-badge one-time">One-time setup</span>
          </div>

          <div class="home-step">
            <div class="home-step-num">1</div>
            <div class="home-step-content">
              <div class="home-step-title">Set up n8n</div>
              <div class="home-step-desc">
                n8n is the workflow engine that calls the AI on your behalf. You need a free n8n account (n8n.cloud or self-hosted) and a Gemini API key from Google AI Studio.
              </div>
              <div class="home-substeps">
                <div class="home-substep"><span class="home-substep-n">a</span>Import <code>n8n-workflow/workflow.json</code> into your n8n instance</div>
                <div class="home-substep"><span class="home-substep-n">b</span>Create an HTTP Header Auth credential — header: <code>x-goog-api-key</code>, value: your Google AI Studio API key</div>
                <div class="home-substep"><span class="home-substep-n">c</span>Attach the credential to the <strong>Gemini API</strong> node in the workflow, then click <strong>Activate</strong></div>
                <div class="home-substep"><span class="home-substep-n">d</span>Open the <strong>Webhook</strong> node and copy the <strong>Production URL</strong></div>
              </div>
            </div>
          </div>

          <div class="home-step">
            <div class="home-step-num">2</div>
            <div class="home-step-content">
              <div class="home-step-title">Connect the app</div>
              <div class="home-step-desc">
                Click <strong>Open Project Folder</strong> above and select the folder that contains your <code>source-files/</code> directory — this is where your brand docs live and where calendars will be saved. Then go to <strong>Settings</strong> and paste your n8n webhook URL.
              </div>
            </div>
          </div>
        </div>

        <div class="home-phase">
          <div class="home-phase-label">
            <span class="home-phase-badge recurring">Each month</span>
          </div>

          <div class="home-step">
            <div class="home-step-num">3</div>
            <div class="home-step-content">
              <div class="home-step-title">Add your brand docs</div>
              <div class="home-step-desc">
                Place your brand strategy markdown files in <code>source-files/</code> — voice and tone guide, audience personas, content buckets, platform rules. In the <strong>Brand Context</strong> tab, click <strong>Set context</strong> on your primary file. This is everything the AI knows about your brand — the richer your docs, the better the output.
              </div>
            </div>
          </div>

          <div class="home-step">
            <div class="home-step-num">4</div>
            <div class="home-step-content">
              <div class="home-step-title">Write your monthly brief</div>
              <div class="home-step-desc">
                In the <strong>Monthly Brief</strong> tab, fill in five fields: what's the focus this month, any format preferences, what worked last month, and what to avoid. The brief is your session-specific input — the brand docs are the permanent context. Together they define the AI's full picture.
              </div>
            </div>
          </div>

          <div class="home-step">
            <div class="home-step-num">5</div>
            <div class="home-step-content">
              <div class="home-step-title">Generate your calendar</div>
              <div class="home-step-desc">
                Click <strong>Generate Calendar</strong> in the Calendar tab. The AI produces a full month of LinkedIn and Twitter content — each post gets a title, hook, description, and a key artifact (image prompt, carousel outline, data point, or code snippet). Takes 20–40 seconds.
              </div>
            </div>
          </div>

          <div class="home-step">
            <div class="home-step-num">6</div>
            <div class="home-step-content">
              <div class="home-step-title">Review and approve</div>
              <div class="home-step-desc">
                Click any day on the calendar to see its content plan. Regenerate individual days or full weeks if anything feels off. Once you're happy with a day, click <strong>Looks Good for Today</strong>. When all days are approved, you're ready for post copy.
              </div>
            </div>
          </div>

          <div class="home-step">
            <div class="home-step-num">7</div>
            <div class="home-step-content">
              <div class="home-step-title">Generate post copy and schedule</div>
              <div class="home-step-desc">
                Click <strong>Generate Post Copy</strong> to write full, publishable text for every post — formatted for the platform and length. Copy each post directly, or export to Buffer or Publer to schedule. One session, one month done.
              </div>
            </div>
          </div>
        </div>

      </div>
    </div>
  `;
}

// ── Sources Tab ───────────────────────────────────────────────
function renderSourcesTab() {
  const names = Object.keys(S.files).sort();
  if (names.length === 0) {
    return `
      <div class="empty-state">
        <div class="empty-icon" style="color:var(--accent)">MD</div>
        <h2>No markdown files found</h2>
        <p>Add your brand strategy markdown files to the <code>source-files/</code> folder, then reload.</p>
        <button class="btn btn-secondary" onclick="handleReload()">↻ Reload Files</button>
      </div>
    `;
  }

  const selected = S.selectedFile || names[0];
  const content = S.files[selected] || '';

  const selectedWords = content.split(/\s+/).filter(Boolean).length;
  const selectedSize = selectedWords > 1000 ? `~${Math.round(selectedWords / 1000)}k words` : `~${selectedWords} words`;

  const fileList = names.map(name => {
    const isContext = name === S.brandContextFile;
    return `
      <div class="source-file-item ${name === selected ? 'active' : ''} ${isContext ? 'is-context' : ''}" onclick="selectFile('${escAttr(name)}')">
        <span class="file-icon">md</span>
        <span class="source-file-name">${escHtml(name)}</span>
        ${isContext
          ? `<span class="context-badge">✓ Context</span>`
          : `<button class="btn-set-context" onclick="event.stopPropagation();setBrandContext('${escAttr(name)}')">Set context</button>`
        }
      </div>
    `;
  }).join('');

  return `
    <div class="sources-toolbar">
      <div class="section-title">Source Files</div>
      <div style="display:flex;align-items:center;gap:8px">
        <span class="section-sub">${names.length} file${names.length !== 1 ? 's' : ''} loaded</span>
        <button class="btn btn-secondary btn-sm" onclick="handleReload()">↻ Reload</button>
        ${S.brandContextFile ? `<button class="btn btn-ghost btn-sm" onclick="clearBrandContext()">↺ Reset</button>` : ''}
        <button class="btn btn-primary btn-sm" onclick="setTab('brief')">Next: Monthly Brief →</button>
      </div>
    </div>
    <div class="sources-layout">
      <div class="sources-file-list">${fileList}</div>
      <div class="sources-viewer">
        <div class="sources-viewer-header">
          <span class="sources-viewer-filename">${escHtml(selected)}</span>
          <span class="sources-viewer-wordcount">${selectedSize}</span>
        </div>
        <div class="markdown-content">${renderMarkdown(content)}</div>
      </div>
    </div>
  `;
}

// ── Brief Tab ─────────────────────────────────────────────────
function renderBriefTab() {
  const mk         = monthKey();
  const brief      = curBrief();
  const monthBrief = S.briefs[mk];
  const saved      = Object.keys(S.briefs).sort((a,b) => b.localeCompare(a));

  const selectedPlatforms = brief.platforms || ['LinkedIn', 'Twitter'];
  const allPlatforms = ['LinkedIn', 'Twitter'];
  const briefFilled = !!(monthBrief && (
    monthBrief.focus?.trim() || monthBrief.month_year?.trim() ||
    monthBrief.format_preferences?.trim() || monthBrief.last_month_notes?.trim() || monthBrief.avoid?.trim()
  ));

  return `
    <div class="section-header">
      <div>
        <div class="section-title">Monthly Brief</div>
        <div class="section-sub">Context for this month's content generation</div>
      </div>
      <div style="display:flex;gap:8px">
        ${briefFilled ? `<button class="btn btn-ghost btn-sm" onclick="clearBrief()">↺ Reset</button>` : ''}
        <button class="btn ${briefFilled ? 'btn-success' : 'btn-primary'} btn-sm" onclick="setTab('calendar')">
          Next: Calendar →
        </button>
      </div>
    </div>
    <div class="notice notice-info">
      This brief is your session context. It tells the AI what's happening this month — the static brand context comes from your source files.
    </div>
    <div class="brief-layout">
      <div class="card">
        <div class="card-header">
          <div class="card-title">${monthLabel()}</div>
          <input type="month" value="${mk}" onchange="changeMonth(event)" style="width:auto">
        </div>
        <div class="card-body">
          <div class="form-group">
            <label>Platforms this month</label>
            <div class="platform-select">
              ${allPlatforms.map(p => {
                const on = selectedPlatforms.includes(p);
                return `<label class="platform-select-opt ${on ? 'active' : ''}">
                  <input type="checkbox" ${on ? 'checked' : ''} onchange="togglePlatform('${p}', this.checked)" style="display:none">
                  ${platformIcon(p)}<span>${p}</span>
                </label>`;
              }).join('')}
            </div>
          </div>
          <div class="form-group">
            <label>Month & Year</label>
            <input type="text" id="bf-month_year" value="${escAttr(brief.month_year)}" placeholder="e.g. June 2026" oninput="saveBriefField('month_year', this.value)">
          </div>
          <div class="form-group">
            <label>Focus this month <span class="label-hint">company goals, campaigns, verticals, what matters</span></label>
            <textarea id="bf-focus" rows="4" placeholder="e.g. Launching the SDK beta, targeting gaming studios, building developer community…" oninput="saveBriefField('focus', this.value)">${escHtml(brief.focus)}</textarea>
          </div>
          <div class="form-group">
            <label>Content format preferences <span class="label-hint">style and format direction for this month</span></label>
            <textarea id="bf-format_preferences" rows="3" placeholder="e.g. Image-heavy, people-first content, more technical threads, short punchy posts, fewer carousels…" oninput="saveBriefField('format_preferences', this.value)">${escHtml(brief.format_preferences)}</textarea>
          </div>
          <div class="form-group">
            <label>Last month's notes <span class="label-hint">what worked, what flopped, any data</span></label>
            <textarea id="bf-last_month_notes" rows="3" placeholder="e.g. Technical threads outperformed everything. LinkedIn carousels got low reach. Engagement up 20% on founder posts…" oninput="saveBriefField('last_month_notes', this.value)">${escHtml(brief.last_month_notes)}</textarea>
          </div>
          <div class="form-group">
            <label>Avoid this month <span class="label-hint">topics, tones, formats to skip</span></label>
            <textarea id="bf-avoid" rows="2" placeholder="e.g. Avoid competitor mentions, no long opinion essays, skip product announcements until launch day…" oninput="saveBriefField('avoid', this.value)">${escHtml(brief.avoid)}</textarea>
          </div>
          <div class="flex gap-8" style="margin-top:8px">
            <button class="btn btn-secondary" onclick="clearBrief()">Clear brief</button>
          </div>
        </div>
      </div>

      <div class="brief-sidebar">
        <div class="card">
          <div class="card-header"><div class="card-title">About this brief</div></div>
          <div class="card-body">
            <p class="text-muted" style="line-height:1.6">Briefs are <strong>session-only</strong> — they're not saved to disk. Your source files provide the persistent brand strategy context; this brief adds what's specific to <em>this</em> month's generation.</p>
          </div>
        </div>
      </div>
    </div>
  `;
}

// ── Calendar Tab ──────────────────────────────────────────────
function renderCalendarTab() {
  if (S.generating) return `
    <div class="generating-state">
      <div class="spinner"></div>
      <div class="generating-label">Generating your content calendar…</div>
      <p class="text-muted">This may take 20–40 seconds</p>
    </div>
  `;

  const hasCal = !!S.calendar;

  return `
    <div class="calendar-toolbar">
      <div class="calendar-toolbar-left">
        <select class="month-dropdown" onchange="changeCalMonth(this.value)">
          ${buildMonthOptions().map(mk => `<option value="${mk}" ${mk === monthKey() ? 'selected' : ''}>${briefMonthLabel(mk)}${S.availableCals.find(c => c.monthKey === mk) ? ' ✓' : ''}</option>`).join('')}
        </select>
        ${hasCal ? `
          <div class="view-toggle">
            <button class="view-toggle-btn ${S.view === 'month' ? 'active' : ''}" onclick="setView('month')">Month</button>
            <button class="view-toggle-btn ${S.view === 'week'  ? 'active' : ''}" onclick="setView('week')">Week</button>
          </div>
        ` : ''}
      </div>
      <div class="calendar-toolbar-right">
        ${hasCal && !allDaysApproved() && countItems() > 0 ? `
          <button class="btn btn-secondary btn-sm" onclick="approveAllDays()">✓ Approve All Days</button>
        ` : ''}
        ${hasCal ? `<button class="btn btn-ghost btn-sm" onclick="clearCalendar()">↺ Reset</button>` : ''}
        <button class="btn btn-primary" onclick="generateCalendar()" ${!S.projectHandle ? 'disabled' : ''}>
          ${hasCal ? '↻ Regenerate' : '✦ Generate Calendar'}
        </button>
      </div>
    </div>

    ${hasCal && hasCopyGenerated() ? `
      <div class="phase-banner phase-banner-done">
        <div class="phase-banner-left">
          <span class="phase-banner-icon">✓</span>
          <div>
            <strong>Post copy ready</strong>
            <span class="phase-banner-sub">${countCopyItems()} posts written</span>
          </div>
        </div>
        <button class="btn btn-success btn-sm" onclick="setTab('content')">View Post Copy →</button>
      </div>
    ` : hasCal && allDaysApproved() ? `
      <div class="phase-banner phase-banner-ready">
        <div class="phase-banner-left">
          <span class="phase-banner-icon">✦</span>
          <div>
            <strong>All days approved</strong>
            <span class="phase-banner-sub">Ready to generate post copy</span>
          </div>
        </div>
        <button class="btn btn-primary btn-sm" onclick="generatePostCopy()">Generate Post Copy →</button>
      </div>
    ` : ''}

    ${!hasCal ? renderCalendarEmpty() : (S.view === 'month' ? renderMonthView() : renderWeekView())}
  `;
}

function renderCalendarEmpty() {
  const hasFiles = Object.keys(S.files).length > 0;
  const hasWebhook = !!S.settings.webhookUrl || !!S.settings.mockMode;
  return `
    <div class="calendar-empty">
      <div class="empty-icon" style="font-size:13px;font-weight:800;color:var(--text-3);letter-spacing:-.5px">CAL</div>
      <h3>No calendar for ${monthLabel()} yet</h3>
      <p>Fill in your monthly brief, then click Generate to create a full content calendar for LinkedIn and Twitter.</p>
      ${!hasFiles ? `<div class="notice notice-warn" style="text-align:left">⚠ No source files loaded. <a href="#" onclick="setTab('sources')">Add your brand docs</a> first.</div>` : ''}
      ${!hasWebhook ? `<div class="notice notice-warn" style="text-align:left">⚠ No webhook URL set. <a href="#" onclick="setTab('settings')">Configure Settings</a> first.</div>` : ''}
      <div class="flex gap-8">
        <button class="btn btn-secondary" onclick="setTab('brief')">Edit Monthly Brief</button>
        <button class="btn btn-primary" onclick="generateCalendar()" ${!hasFiles || !hasWebhook ? 'disabled' : ''}>✦ Generate Calendar</button>
      </div>
    </div>
  `;
}

function renderMonthView() {
  const days   = daysInMonth(S.year, S.month);
  const offset = firstWeekday(S.year, S.month);
  const weekdays = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];

  let cells = '';
  for (let i = 0; i < offset; i++) cells += `<div class="day-cell empty"></div>`;

  for (let d = 1; d <= days; d++) {
    const ds    = dateStr(S.year, S.month, d);
    const items = itemsForDate(ds);
    const today = isToday(S.year, S.month, d);
    const hasContent = items.length > 0;

    const approved = !!(S.calendar?.days?.find(day => day.date === ds)?._approved);

    const pills = items.slice(0, 3).map(item => {
      const pc = platformClass(item.platform);
      const label = item.title?.slice(0, 20) || item.platform || '';
      return `<div class="day-item-pill ${pc}">${platformIcon(item.platform)}<span>${escHtml(label)}</span></div>`;
    }).join('');

    const more = items.length > 3 ? `<div class="text-muted" style="font-size:10px;margin-top:2px">+${items.length - 3} more</div>` : '';

    cells += `
      <div class="day-cell ${today ? 'today' : ''} ${hasContent ? 'has-content' : ''} ${approved ? 'approved' : ''}" onclick="showDayModal('${ds}')">
        <div class="day-num">${d}</div>
        <div class="day-items">${pills}${more}</div>
        ${approved ? '<div class="day-approved-tick">✓</div>' : ''}
      </div>
    `;
  }

  return `
    <div class="month-grid">
      <div class="weekday-headers">
        ${weekdays.map(w => `<div class="weekday-header">${w}</div>`).join('')}
      </div>
      <div class="days-grid">${cells}</div>
    </div>
    <div class="text-muted" style="margin-top:12px;text-align:right">Click any day to view content plan · ${countItems()} total items this month</div>
  `;
}

function renderWeekView() {
  const weeks = totalWeeks();
  const dates = weekDates(S.weekOffset);
  const weekdays = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];

  const cols = dates.map((d, i) => {
    const items = itemsForDate(d.dateStr);
    const today = isToday(d.year, d.month, d.day);
    const inMonth = d.month === S.month;

    const cards = items.map(item => {
      const pc = platformClass(item.platform);
      return `
        <div class="week-item-card ${pc}" onclick="showDayModal('${d.dateStr}')">
          <div class="week-item-platform">${platformIcon(item.platform)}<span>${item.platform || ''}</span></div>
          <div class="week-item-title">${escHtml(item.title || '—')}</div>
        </div>
      `;
    }).join('');

    return `
      <div class="week-day-col ${today ? 'today' : ''}" style="${!inMonth ? 'opacity:.45' : ''}">
        <div class="week-day-header">
          <div class="week-day-name">${weekdays[i]}</div>
          <div class="week-day-num">${d.day}</div>
        </div>
        <div class="week-day-items">
          ${cards || `<div class="text-muted" style="font-size:11px;text-align:center;padding:8px">—</div>`}
        </div>
      </div>
    `;
  }).join('');

  const startLabel = new Date(dates[0].year, dates[0].month, dates[0].day).toLocaleDateString('default',{month:'short',day:'numeric'});
  const endLabel   = new Date(dates[6].year, dates[6].month, dates[6].day).toLocaleDateString('default',{month:'short',day:'numeric'});

  return `
    <div class="week-nav">
      <button class="btn btn-ghost btn-icon" onclick="prevWeek()" ${S.weekOffset <= 0 ? 'disabled' : ''}>←</button>
      <div class="week-label">Week of ${startLabel} – ${endLabel}</div>
      <button class="btn btn-ghost btn-icon" onclick="nextWeek()" ${S.weekOffset >= weeks - 1 ? 'disabled' : ''}>→</button>
      <button class="btn btn-secondary btn-sm" style="margin-left:8px" onclick="regenerateWeek(${S.weekOffset})">↻ Regenerate this week</button>
    </div>
    <div class="week-grid">${cols}</div>
  `;
}

// ── Content (Post Copy) Tab ───────────────────────────────────
function renderContentTab() {
  if (S.generatingCopy) return `
    <div class="generating-state">
      <div class="spinner"></div>
      <div class="generating-label">Writing post copy…</div>
      <p class="text-muted">Generating platform-optimised copy for every post. This may take 30–60 seconds.</p>
    </div>
  `;

  const allPosts  = allPostsForCopy();
  const filter    = S.copyFilter || 'all';
  const liCount   = allPosts.filter(p => p.platform === 'LinkedIn').length;
  const twCount   = allPosts.filter(p => p.platform === 'Twitter').length;
  const copyCount = allPosts.filter(p => p._copy).length;

  // Group posts by date
  const dayMap = {};
  allPosts.forEach(post => {
    if (!dayMap[post._date]) dayMap[post._date] = [];
    dayMap[post._date].push(post);
  });

  const dayEntries = Object.entries(dayMap).sort(([a], [b]) => a.localeCompare(b));

  const daySections = dayEntries.map(([date, dayPosts]) => {
    const filtered = filter === 'all' ? dayPosts : dayPosts.filter(p => p.platform === filter);
    if (!filtered.length) return '';

    const d         = new Date(date + 'T12:00:00');
    const dayLabel  = d.toLocaleDateString('default', { weekday: 'long', month: 'long', day: 'numeric' });
    const platforms = [...new Set(dayPosts.map(p => p.platform))];
    const platformChips = platforms.map(p => {
      const pc = platformClass(p);
      return `<span class="day-platform-chip ${pc}">${platformIcon(p)}${p}</span>`;
    }).join('');

    const postCards = filtered.map(post => {
      const pc    = platformClass(post.platform);
      const btnId = `copybtn-${post.id}`;
      const initials = (post.posting_profile || '?').split(' ').map(w => w[0]).join('').slice(0,2).toUpperCase();

      return `
        <div class="copy-post-card">
          <div class="copy-post-card-top">
            <div class="copy-post-platform-row">
              <span class="platform-tag ${pc}">${platformIcon(post.platform)}${post.platform}</span>
              ${post.format ? `<span class="format-tag">${post.format}</span>` : ''}
            </div>
            ${post.posting_profile ? `
              <div class="poster-badge">
                <span class="poster-avatar">${initials}</span>
                <div class="poster-info">
                  <span class="poster-label">Posted by</span>
                  <span class="poster-name">${escHtml(post.posting_profile)}</span>
                </div>
              </div>
            ` : ''}
          </div>

          <div class="copy-post-title">${escHtml(post.title || '—')}</div>

          ${post._copy ? `
            <pre class="post-copy-text" id="copytext-${post.id}">${escHtml(post._copy)}</pre>
          ` : `<div class="post-no-copy">No copy generated for this post.</div>`}

          ${post.key_artifact ? `
            <div class="copy-post-artifact">
              <span class="copy-post-artifact-label">Key Asset / Prompt</span>
              <span class="copy-post-artifact-text">${escHtml(post.key_artifact)}</span>
            </div>
          ` : ''}

          ${post._copy ? `
            <div class="copy-post-footer">
              <span class="post-copy-meta">${post._copy.length} chars</span>
              <button class="copy-btn" id="${btnId}" onclick="copyPostText('${escAttr(post.id)}', '${btnId}')">
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" style="width:12px;height:12px"><rect x="5" y="5" width="8" height="9" rx="1.5"/><path d="M3 11V3a1 1 0 0 1 1-1h7"/></svg>
                Copy
              </button>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

    return `
      <div class="day-section">
        <div class="day-section-header" onclick="toggleDayExpand('${date}')">
          <div class="day-section-header-left">
            <span class="day-section-chevron" id="day-chevron-${date}">▼</span>
            <span class="day-section-label">${dayLabel}</span>
            <div class="day-section-chips">${platformChips}</div>
            ${S.regeneratingDays[date]
              ? `<span class="text-muted" style="font-size:11px">Regenerating…</span>`
              : `<button class="btn btn-ghost btn-sm" style="font-size:11px;padding:3px 8px" onclick="event.stopPropagation();regenerateDayCopy('${date}')">↻ Regenerate</button>`
            }
          </div>
          <span class="day-section-count">${filtered.length} post${filtered.length !== 1 ? 's' : ''}</span>
        </div>
        <div class="day-section-body" id="day-body-${date}">
          ${postCards}
        </div>
      </div>
    `;
  }).join('');

  return `
    <div class="content-tab-toolbar">
      <div>
        <div class="section-title">Post Copy</div>
        <div class="section-sub">${copyCount} of ${allPosts.length} posts ready · ${monthLabel()}</div>
      </div>
      ${copyCount > 0 ? `<button class="btn btn-ghost btn-sm" onclick="clearPostCopy()">↺ Reset</button>` : ''}
    </div>

    <div class="copy-filter-bar">
      <button class="copy-filter-btn ${filter === 'all'      ? 'active' : ''}" onclick="setCopyFilter('all')">All · ${allPosts.length}</button>
      <button class="copy-filter-btn ${filter === 'LinkedIn'  ? 'active' : ''}" onclick="setCopyFilter('LinkedIn')">${platformIcon('LinkedIn')}<span>LinkedIn · ${liCount}</span></button>
      <button class="copy-filter-btn ${filter === 'Twitter'   ? 'active' : ''}" onclick="setCopyFilter('Twitter')">${platformIcon('Twitter')}<span>Twitter · ${twCount}</span></button>
    </div>

    <div class="post-feed">
      ${daySections || `<div class="no-items" style="padding:48px 0">No posts match this filter.</div>`}
    </div>
  `;
}

function setCopyFilter(f) { S.copyFilter = f; render(); }

async function copyPostText(postId, btnId) {
  let text = '';
  (S.calendar?.days || []).forEach(day => {
    const item = day.items?.find(i => i.id === postId);
    if (item?._copy) text = item._copy;
  });
  if (!text) return;

  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const el = document.getElementById(`copytext-${postId}`);
    if (el) {
      const r = document.createRange();
      r.selectNodeContents(el);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(r);
    }
    return;
  }

  const btn = document.getElementById(btnId);
  if (!btn) return;
  btn.classList.add('copied');
  btn.innerHTML = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" style="width:13px;height:13px"><path d="M3 8l3.5 3.5L13 4"/></svg> Copied!`;
  setTimeout(() => {
    btn.classList.remove('copied');
    btn.innerHTML = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" style="width:13px;height:13px"><rect x="5" y="5" width="8" height="9" rx="1.5"/><path d="M3 11V3a1 1 0 0 1 1-1h7"/></svg> Copy`;
  }, 1800);
}

// ── Settings Tab ──────────────────────────────────────────────
function renderSettingsTab() {
  const mock = !!S.settings.mockMode;
  return `
    <div class="section-header">
      <div>
        <div class="section-title">Settings</div>
        <div class="section-sub">Configure your integration</div>
      </div>
      <button class="btn btn-ghost btn-sm" onclick="setTab('sources')">← Home</button>
    </div>
    <div class="settings-layout">

      <div class="card" style="margin-bottom:16px">
        <div class="card-header">
          <div class="card-title">Mock Mode</div>
          <label class="mock-toggle" title="Use mock data instead of n8n">
            <input type="checkbox" ${mock ? 'checked' : ''} onchange="toggleMockMode(this.checked)">
            <span class="mock-toggle-track"><span class="mock-toggle-thumb"></span></span>
          </label>
        </div>
        <div class="card-body">
          ${mock
            ? `<div class="notice notice-warn" style="margin-bottom:0">Mock mode is <strong>ON</strong> — Generate Calendar returns realistic fake data instantly. Turn off when your n8n workflow is ready.</div>`
            : `<p class="text-muted" style="line-height:1.6">Enable mock mode to generate a realistic fake calendar without needing n8n or an AI API. Useful for development and testing the UI.</p>`
          }
        </div>
      </div>

      <div class="card">
        <div class="card-header"><div class="card-title">n8n Webhook</div></div>
        <div class="card-body">
          <div class="form-group">
            <label>Webhook URL</label>
            <input type="text" id="s-webhook" value="${escAttr(S.settings.webhookUrl || '')}"
              placeholder="https://your-n8n-instance.com/webhook/content-engine"
              oninput="saveSettingField('webhookUrl', this.value)"
              ${mock ? 'disabled style="opacity:.5"' : ''}>
          </div>
          <p class="text-muted" style="line-height:1.6">
            Import the <code>n8n-workflow/workflow.json</code> file into your n8n instance, add your Gemini API key as a credential, then paste the webhook URL here.
          </p>
        </div>
      </div>
      <div class="notice notice-info" style="margin-top:16px">
        Your webhook URL is stored only in this browser's local storage. Your API key never touches this app — it lives securely in your n8n instance.
      </div>
      <div class="card" style="margin-top:16px">
        <div class="card-header"><div class="card-title">About</div></div>
        <div class="card-body">
          <p class="text-muted" style="line-height:1.7">
            <strong>Content Engine</strong> is an open-source content calendar generator for LinkedIn and Twitter. Load your brand strategy markdown files, write a monthly brief, and generate a structured content plan — then schedule posts with Buffer or Publer.
          </p>
        </div>
      </div>

      <div class="card" style="margin-top:16px;border-color:var(--danger)">
        <div class="card-header"><div class="card-title" style="color:var(--danger)">Danger Zone</div></div>
        <div class="card-body">
          <p class="text-muted" style="line-height:1.6;margin-bottom:12px">Clear everything this browser has stored for this app — settings, webhook URL, brand context selection, and all cached data. You will need to re-open your project folder.</p>
          <button class="btn btn-sm" style="background:var(--danger-bg);color:var(--danger);border:1px solid #fca5a5" onclick="hardReset()">Hard Reset</button>
        </div>
      </div>
    </div>
  `;
}

function renderFooter() {
  return `<footer class="app-footer">content engine · open source</footer>`;
}

function showAboutModal() {
  openModal(`
    <div class="modal-header">
      <div>
        <div class="modal-title">About Content Engine</div>
        <div class="modal-date">How to use this tool</div>
      </div>
      <button class="btn btn-ghost btn-icon" onclick="closeModal()">✕</button>
    </div>
    <div class="modal-body">
      <p style="color:var(--text-2);line-height:1.7;margin-bottom:20px">A content calendar generator for LinkedIn and Twitter. Load your brand strategy docs, write a monthly brief, generate a structured month of content — then schedule it.</p>
      <div class="about-steps">
        <div class="about-step">
          <div class="about-step-num">1</div>
          <div>
            <strong>Set up n8n</strong>
            <p>Import <code>n8n-workflow/workflow.json</code> into your n8n instance. Add your Google AI Studio API key as an HTTP Header Auth credential (header: <code>x-goog-api-key</code>). Attach it to the Gemini API node, activate the workflow, and copy the webhook URL.</p>
          </div>
        </div>
        <div class="about-step">
          <div class="about-step-num">2</div>
          <div>
            <strong>Open your project folder</strong>
            <p>Click <em>Open Project Folder</em> and select any folder that contains a <code>source-files/</code> directory. Paste your n8n webhook URL in Settings.</p>
          </div>
        </div>
        <div class="about-step">
          <div class="about-step-num">3</div>
          <div>
            <strong>Add brand context</strong>
            <p>Place your brand strategy markdown files in <code>source-files/</code>. These define your brand voice, audience, content strategy, and platform rules. Set one file as Primary Brand Context.</p>
          </div>
        </div>
        <div class="about-step">
          <div class="about-step-num">4</div>
          <div>
            <strong>Write your monthly brief</strong>
            <p>Fill in the Monthly Brief tab: focus, format preferences, last month's notes, and what to avoid. Briefs are session-only — your source files are the persistent context.</p>
          </div>
        </div>
        <div class="about-step">
          <div class="about-step-num">5</div>
          <div>
            <strong>Generate, approve, and schedule</strong>
            <p>Click Generate Calendar. Gemini builds a full month of content with hooks, descriptions, and artifact prompts. Approve days, generate post copy, then schedule with Buffer or Publer.</p>
          </div>
        </div>
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-ghost btn-sm" onclick="closeModal()">Close</button>
    </div>
  `);
}

// ── Event handlers ────────────────────────────────────────────
function bindEvents() {
  document.getElementById('overlay')?.addEventListener('click', closeModal);
}

function setTab(t) {
  const curIdx = TAB_ORDER.indexOf(S.tab);
  const newIdx = TAB_ORDER.indexOf(t);
  if (newIdx > curIdx && newIdx > 0) {
    S.forwardProgress = Math.max(S.forwardProgress, newIdx);
  }
  S.tab = t; render();
}
function setView(v)       { S.view = v; render(); }
function selectFile(name) { S.selectedFile = name; render(); }

function setBrandContext(name) {
  S.brandContextFile = S.brandContextFile === name ? null : name;
  store.save('brandContextFile', S.brandContextFile);
  render();
}

function clearBrandContext() {
  S.brandContextFile = null;
  store.save('brandContextFile', null);
  render();
}

function clearCalendar() {
  if (!confirm('Clear the current calendar view? The saved file on disk is kept.')) return;
  S.calendar = null;
  render();
}

async function clearPostCopy() {
  if (!confirm('Clear all generated post copy?')) return;
  (S.calendar?.days || []).forEach(day =>
    (day.items || []).forEach(item => { delete item._copy; })
  );
  if (S.calendar) { delete S.calendar._copyGeneratedAt; await saveCalendar(S.calendar); }
  render();
}

async function changeCalMonth(val) {
  if (!val) return;
  const [y, m] = val.split('-').map(Number);
  S.year = y;
  S.month = m - 1;
  S.calendar = null;
  S.weekOffset = 0;
  await tryAutoLoadCalendar();
}

function prevMonth() {
  S.month--;
  if (S.month < 0) { S.month = 11; S.year--; }
  S.calendar    = null;
  S.weekOffset  = 0;
  tryAutoLoadCalendar();
}

function nextMonth() {
  S.month++;
  if (S.month > 11) { S.month = 0; S.year++; }
  S.calendar    = null;
  S.weekOffset  = 0;
  tryAutoLoadCalendar();
}

function prevWeek() { if (S.weekOffset > 0) { S.weekOffset--; render(); } }
function nextWeek() { if (S.weekOffset < totalWeeks() - 1) { S.weekOffset++; render(); } }

function changeMonth(e) {
  const [y, m] = e.target.value.split('-').map(Number);
  S.year  = y;
  S.month = m - 1;
  render();
}

async function tryAutoLoadCalendar() {
  const mk = monthKey();
  const existing = S.availableCals.find(c => c.monthKey === mk);
  if (existing) await loadCalendar(mk);
  else { render(); }
}

async function loadCalMonth(mk) {
  if (!mk) return;
  await loadCalendar(mk);
}

async function handleReload() {
  await reloadFiles();
  await reloadCalendars();
  render();
}

function saveBriefField(field, val) {
  S.briefs[monthKey()] = { ...curBrief(), [field]: val };
  // session-only — not persisted to disk
}

function clearBrief() {
  if (!confirm('Clear this month\'s brief?')) return;
  delete S.briefs[monthKey()];
  render();
}

function loadBriefMonth(mk) {
  const [y, m] = mk.split('-').map(Number);
  S.year  = y;
  S.month = m - 1;
  render();
}

function saveSettingField(key, val) {
  S.settings[key] = val;
  store.save('settings', S.settings);
}

function toggleMockMode(on) {
  S.settings.mockMode = on;
  store.save('settings', S.settings);
  render();
}

function hardReset() {
  if (!confirm('This will clear all settings, webhook URL, and cached data stored in this browser. You will need to re-open your project folder. Continue?')) return;
  Object.keys(localStorage).filter(k => k.startsWith('ce_')).forEach(k => localStorage.removeItem(k));
  location.reload();
}

// ── Utils ─────────────────────────────────────────────────────
function buildMonthOptions() {
  const set = new Set();
  set.add(monthKey()); // always include current month
  S.availableCals.forEach(c => set.add(c.monthKey));
  return [...set].sort((a, b) => b.localeCompare(a));
}

function platformIcon(platform) {
  const p = (platform || '').toLowerCase();
  if (p === 'linkedin') return `<svg viewBox="0 0 16 16" class="pill-icon" aria-hidden="true"><path d="M2.5 1.2A1.3 1.3 0 1 0 2.5 3.8 1.3 1.3 0 0 0 2.5 1.2zM1.3 5.2h2.4v9.2H1.3zm3.8 0h2.3v1.3h.03c.32-.6 1.1-1.3 2.3-1.3 2.4 0 2.9 1.6 2.9 3.7v4.5H10.2V9.4c0-.9 0-2-1.2-2S7.5 8.5 7.5 9.4v5H5.1z"/></svg>`;
  if (p === 'twitter' || p === 'x') return `<svg viewBox="0 0 16 16" class="pill-icon" aria-hidden="true"><path d="M12.2 1.5h2.1L9.5 7l5.3 7.5h-4L7.4 10l-3.8 4.5H1.5l5.2-6.1L1.3 1.5h4.1l3 4zm-.7 11.7h1.2L4.4 2.7H3.1z"/></svg>`;
  if (p === 'instagram') return `<svg viewBox="0 0 16 16" class="pill-icon" aria-hidden="true"><rect x="1.5" y="1.5" width="13" height="13" rx="3.5" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="8" cy="8" r="2.8" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="11.8" cy="4.2" r="0.9" fill="currentColor"/></svg>`;
  return `<span style="font-size:9px;font-weight:800">${(platform||'').slice(0,2).toUpperCase()}</span>`;
}

function togglePlatform(platform, on) {
  const brief = curBrief();
  let platforms = [...(brief.platforms || ['LinkedIn', 'Twitter'])];
  if (on && !platforms.includes(platform)) platforms.push(platform);
  if (!on) platforms = platforms.filter(p => p !== platform);
  saveBriefField('platforms', platforms);
}

function renderMarkdown(text) {
  if (!text) return '';
  const lines = escHtml(text).split('\n');
  let html = '';
  let inList = false;
  let tableLines = [];

  function flushTable() {
    if (!tableLines.length) return;
    const sepIdx = tableLines.findIndex(l => {
      const cells = l.slice(1, -1).split('|');
      return cells.length > 0 && cells.every(c => /^[\-:\s]+$/.test(c));
    });
    if (sepIdx < 0) {
      tableLines.forEach(l => { html += `<p class="md-p">${inlineFormat(l)}</p>`; });
    } else {
      html += '<div class="md-table-wrap"><table class="md-table">';
      if (sepIdx > 0) {
        html += '<thead>';
        for (let i = 0; i < sepIdx; i++) {
          const cells = tableLines[i].slice(1, -1).split('|').map(c => c.trim());
          html += '<tr>' + cells.map(c => `<th>${inlineFormat(c)}</th>`).join('') + '</tr>';
        }
        html += '</thead>';
      }
      html += '<tbody>';
      for (let i = sepIdx + 1; i < tableLines.length; i++) {
        const cells = tableLines[i].slice(1, -1).split('|').map(c => c.trim());
        html += '<tr>' + cells.map(c => `<td>${inlineFormat(c)}</td>`).join('') + '</tr>';
      }
      html += '</tbody></table></div>';
    }
    tableLines = [];
  }

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line.startsWith('|') && line.endsWith('|') && line.length > 1) {
      if (inList) { html += '</ul>'; inList = false; }
      tableLines.push(line);
      continue;
    }
    if (tableLines.length) flushTable();

    if (line.startsWith('### ')) {
      if (inList) { html += '</ul>'; inList = false; }
      html += `<h3 class="md-h3">${inlineFormat(line.slice(4))}</h3>`;
    } else if (line.startsWith('## ')) {
      if (inList) { html += '</ul>'; inList = false; }
      html += `<h2 class="md-h2">${inlineFormat(line.slice(3))}</h2>`;
    } else if (line.startsWith('# ')) {
      if (inList) { html += '</ul>'; inList = false; }
      html += `<h1 class="md-h1">${inlineFormat(line.slice(2))}</h1>`;
    } else if (/^[-*] /.test(line)) {
      if (!inList) { html += '<ul class="md-list">'; inList = true; }
      html += `<li>${inlineFormat(line.slice(2))}</li>`;
    } else if (line === '') {
      if (inList) { html += '</ul>'; inList = false; }
    } else {
      if (inList) { html += '</ul>'; inList = false; }
      html += `<p class="md-p">${inlineFormat(line)}</p>`;
    }
  }
  if (tableLines.length) flushTable();
  if (inList) html += '</ul>';
  return html;
}

function inlineFormat(s) {
  return s
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/`(.+?)`/g, '<code>$1</code>');
}

function escHtml(s = '') {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function escAttr(s = '') { return escHtml(s); }

function briefMonthLabel(mk) {
  const [y, m] = mk.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleString('default', { month: 'long', year: 'numeric' });
}

function countItems() {
  if (!S.calendar?.days) return 0;
  return S.calendar.days.reduce((n, d) => n + (d.items?.length || 0), 0);
}

function allDaysApproved() {
  if (!S.calendar?.days) return false;
  const content = S.calendar.days.filter(d => d.items?.length > 0);
  return content.length > 0 && content.every(d => d._approved);
}

function hasCopyGenerated() {
  if (!S.calendar?.days) return false;
  return S.calendar.days.some(d => d.items?.some(i => i._copy));
}

function countCopyItems() {
  if (!S.calendar?.days) return 0;
  return S.calendar.days.reduce((n, d) => n + (d.items?.filter(i => i._copy).length || 0), 0);
}

function allPostsForCopy() {
  const posts = [];
  (S.calendar?.days || []).forEach(day => {
    (day.items || []).forEach(item => posts.push({ ...item, _date: day.date }));
  });
  return posts;
}

// ── Init ──────────────────────────────────────────────────────
function init() {
  S.settings         = store.load('settings', {});
  S.briefs           = {}; // briefs are session-only, not persisted
  S.brandContextFile = store.load('brandContextFile', null);
  render();
}

init();
