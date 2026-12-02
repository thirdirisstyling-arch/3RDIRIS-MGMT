/* Familiar: the Grimoire's small companion.
   It reads and writes the Grimoire's own records (same browser storage), so anything
   captured here shows up there and syncs with it. Its own little state (energy, skips,
   API key, chat) lives under a separate key and stays on this device. */
(function () {
  "use strict";

  const FKEY = "3rdiris.familiar.v1";
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const nowIso = () => new Date().toISOString();
  const pad = (n) => String(n).padStart(2, "0");
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const today = () => ymd(new Date());
  const parseYmd = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  const fmtTime = (t) => { if (!t) return ""; let [h, m] = t.split(":").map(Number); const ap = h >= 12 ? "pm" : "am"; h = h % 12 || 12; return m ? `${h}:${pad(m)}${ap}` : `${h}${ap}`; };
  const fmtDay = (s) => parseYmd(s).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

  const DEFAULT_VOICE = `3RDIRIS: be weird, be witnessed.
- Warm, a little witchy, never cheesy. Short sentences. Lowercase is fine.
- Celebrates the odd, the handmade, the in-between. Being seen as you are is the point.
- Talks to people like a friend who notices things, not a brand shouting.
- No hustle-culture language, no shame, no "girlboss". Rest counts.
(Edit this so it sounds like you: words you love, words you never use, who you're talking to.)`;

  /* ── the Grimoire's data ───────────────────────
     The Grimoire's own store and sync are loaded on this page too (../js/store.js, sync.js),
     so every change here is saved where the Grimoire keeps it and synced to your other devices. */
  const G = {
    read: () => Store.data,
    edit(fn) {
      const out = fn(Store.data);
      Store.save();
      return out;
    },
    add(collection, rec) {
      const at = nowIso();
      const full = { ...rec, id: uid(), createdAt: at, updatedAt: at };
      G.edit((d) => d[collection].push(full));
      return full;
    },
    patch(collection, id, patch) {
      return G.edit((d) => {
        const r = d[collection].find((x) => x.id === id);
        if (r) Object.assign(r, patch, { updatedAt: nowIso() });
        return r;
      });
    },
    remove: (collection, id) => Store.remove(collection, id),
  };

  /* how pressing a task is, in the Grimoire's suits: now = Swords, soon = Pentacles, someday = Cups */
  const PRIO = { now: { important: true, urgent: true }, soon: { important: true, urgent: false }, someday: { important: false, urgent: false } };

  /* the shapes the Grimoire expects */
  const make = {
    task: (o) => ({ title: o.title, notes: o.notes || "", due: o.date || "", scope: o.scope || "personal", clientId: "", projectId: "", done: false, doneAt: "", important: null, urgent: null, priority: "normal", ...(PRIO[o.priority] || {}),
      subtasks: (o.steps || []).filter(Boolean).map((t) => ({ id: uid(), title: t, done: false })) }),
    idea: (o) => ({ title: o.title || "", text: o.notes || "", link: o.link || "", imageId: "", imageW: 0, imageH: 0, imageGist: "", tags: o.tags || [], ink: "plum", pinned: false, shelf: "Familiar" }),
    event: (o) => ({ title: o.title, date: o.date || today(), start: o.time || "", end: o.end || "", clientId: "", location: o.location || "", notes: o.notes || "" }),
    post: (o) => ({ title: o.title, date: o.date || "", time: o.time || "", platform: o.platform || "Instagram", format: o.format || "Post", status: "idea", projectId: "", notes: o.notes || "", link: "" }),
  };
  const COLL = { task: "tasks", idea: "ideas", event: "appointments", post: "content" };

  function capture(items) {
    return items.filter((it) => COLL[it.kind]).map((it) => ({ kind: it.kind, src: it, rec: G.add(COLL[it.kind], make[it.kind](it)) }));
  }

  /* ── the Familiar's own state ─────────────────── */
  const F = (() => {
    let s;
    try { s = JSON.parse(localStorage.getItem(FKEY)) || {}; } catch { s = {}; }
    s = { energy: "", energyDay: "", skips: [], skipDay: "", pin: null, reply: null, pending: null, apiKey: "", chat: [], chatDay: "", sprint: 15, hush: false, ...s };
    return s;
  })();
  const saveF = () => { try { localStorage.setItem(FKEY, JSON.stringify(F)); } catch {} };
  function freshDay() {
    const t = today();
    if (F.energyDay !== t) { F.energy = ""; F.energyDay = t; }
    if (F.skipDay !== t) { F.skips = []; F.skipDay = t; }
  }

  const voice = () => (G.read().settings || {}).brandVoice || DEFAULT_VOICE;

  /* ── choosing the one thing ───────────────────── */
  const isDone = (t) => !!t.done;
  function rank(t, energy) {
    const d = t.due || "";
    const td = today();
    const soon = d && d <= ymd(addDays(new Date(), 2));
    let r;
    if (d && d < td) r = 0;
    else if (d === td) r = 1;
    else if (t.important && (t.urgent || soon)) r = 2;
    else if (t.important) r = 3;
    else if (t.urgent || soon) r = 4;
    else if (t.important === false && t.urgent === false) r = 6;
    else r = 5;
    // running on fumes: the small, the quick and the already-started float up (anything due today stays first)
    if (energy === "low" && r > 1) {
      const started = (t.subtasks || []).some((s) => s.done);
      const short = t.title.length < 40 && !(t.subtasks || []).length;
      r = r - (started ? 2 : 0) - (short ? 1 : 0) + (t.important ? 1 : 0);
    }
    // lit: lean into the big important work
    if (energy === "high" && t.important && r > 1) r -= 1.5;
    return r;
  }
  function queue() {
    const d = G.read();
    const skips = new Set(F.skips);
    const list = (d.tasks || []).filter((t) => !isDone(t) && !skips.has(t.id))
      .map((t) => ({ t, r: rank(t, F.energy) }))
      .sort((a, b) => a.r - b.r || (a.t.due || "9999").localeCompare(b.t.due || "9999") || (a.t.createdAt || "").localeCompare(b.t.createdAt || ""))
      .map((x) => x.t);
    // something chosen to go first today (by you from the peek list, or by the familiar after a dump)
    const pin = F.pin && F.pin.day === today() ? list.findIndex((t) => t.id === F.pin.id) : -1;
    if (pin > 0) list.unshift(...list.splice(pin, 1));
    return list;
  }
  const pinFirst = (id) => { F.pin = { id, day: today() }; saveF(); };
  function why(t) {
    if (F.pin && F.pin.id === t.id && F.pin.day === today() && F.pin.why) return F.pin.why;
    const td = today();
    if (t.due && t.due < td) return "this one slipped past its date. no shame, just here now.";
    if (t.due === td) return "due today.";
    if (t.important && t.urgent) return "it matters and it's close.";
    if (F.energy === "low") return "small enough for a low-battery day.";
    if (t.important) return "it matters, and nothing's on fire, so: now's good.";
    return "first in line.";
  }
  const nextStep = (t) => (t.subtasks || []).find((s) => !s.done);

  /* ── rendering ────────────────────────────────── */
  let mode = { kind: "one" }; // or { kind: "sprint", ends }, { kind: "break", id }
  let showQueue = false;

  function doneToday() {
    const td = today();
    return (G.read().tasks || []).filter((t) => t.done && (t.doneAt || "").slice(0, 10) === td).length;
  }

  function renderOne() {
    const el = $("#one");
    const q = queue();
    const t = q[0];
    const wins = doneToday();
    const winLine = wins ? `<p class="wins">✦ witnessed today: ${wins} done</p>` : "";

    if (!t) {
      el.innerHTML = `<p class="kicker">the one thing</p>
        <p class="empty">${F.skips.length ? "everything else can wait until tomorrow. truly." : "nothing on the list. dump something above, or go be weird somewhere."}</p>
        ${F.skips.length ? `<div class="actions" style="margin-top:14px"><button class="ghost" data-act="unskip">bring back what I skipped</button></div>` : ""}${winLine}`;
      return;
    }
    const step = nextStep(t);
    const steps = t.subtasks || [];
    const head = step
      ? `<p class="step">${esc(step.title)}</p><p class="step-of">step ${steps.indexOf(step) + 1} of ${steps.length} · ${esc(t.title)}</p>`
      : `<p class="title">${esc(t.title)}</p>`;

    if (mode.kind === "break" && mode.id === t.id) {
      el.innerHTML = `<p class="kicker">make it smaller</p><p class="title">${esc(t.title)}</p>
        <p class="why">what's the very first tiny bit? (open the file, find the email, fill the water glass.)</p>
        <div class="breakdown">
          <input id="bd1" placeholder="first tiny step" autocomplete="off">
          <input id="bd2" placeholder="then (optional)" autocomplete="off">
          <input id="bd3" placeholder="then (optional)" autocomplete="off">
        </div>
        <div class="actions">
          <button class="primary" data-act="saveSteps">that's the plan</button>
          ${hasKey() ? `<button class="ghost" data-act="aiSteps">let the familiar split it</button>` : ""}
          <button class="ghost" data-act="cancel">never mind</button>
        </div>`;
      $("#bd1").focus();
      return;
    }

    let timer = "";
    if (mode.kind === "sprint" && mode.id === t.id) {
      const left = Math.max(0, mode.ends - Date.now());
      timer = `<div class="timer" id="timer">${Math.floor(left / 60000)}:${pad(Math.floor(left / 1000) % 60)}</div>`;
    }

    const rest = q.slice(1, 6);
    el.innerHTML = `<p class="kicker">the one thing</p>${head}
      <p class="why">${esc(why(t))}</p>${timer}
      <div class="actions">
        <button class="primary" data-act="done">${step ? "did that step" : "done"} ✦</button>
        ${mode.kind === "sprint" ? `<button class="ghost" data-act="stopSprint">stop timer</button>` : `<button class="ghost" data-act="sprint">⧗ ${F.sprint} min</button>`}
        <button class="ghost" data-act="break">too big</button>
        <button class="ghost" data-act="skip">not now</button>
      </div>
      ${winLine}
      ${rest.length ? `<p class="small" style="margin:12px 0 0"><button class="ghost" data-act="queue" aria-expanded="${showQueue}">${showQueue ? "hide" : "peek at"} what's after (${q.length - 1})</button></p>` : ""}
      ${showQueue ? `<ul class="queue">${rest.map((x) => `<li><button data-act="pick" data-id="${x.id}">${esc(x.title)}</button>${x.due ? `<span>${esc(fmtDay(x.due))}</span>` : ""}</li>`).join("")}</ul>` : ""}`;
    el.dataset.id = t.id;
  }

  function renderToday() {
    const d = G.read();
    const td = today();
    const rows = (from, to) => {
      const out = [];
      (d.appointments || []).forEach((a) => { if (a.date >= from && a.date <= to) out.push({ date: a.date, time: a.start, title: a.title, kind: a.location ? `appointment · ${a.location}` : "appointment" }); });
      (d.content || []).forEach((c) => { if (c.date && c.date >= from && c.date <= to && c.status !== "posted") out.push({ date: c.date, time: c.time, title: c.title, kind: [c.platform, (c.format || "").toLowerCase(), c.status].filter(Boolean).join(" · ") }); });
      (d.tasks || []).forEach((t) => { if (!t.done && t.due && t.due >= from && t.due <= to) out.push({ date: t.due, time: "", title: t.title, kind: "due" }); });
      (d.partners || []).forEach((p) => { if (p.followUp && p.followUp >= from && p.followUp <= to && !["closed"].includes(p.stage)) out.push({ date: p.followUp, time: "", title: `follow up: ${p.name}`, kind: "codex" }); });
      return out.sort((a, b) => a.date.localeCompare(b.date) || (a.time || "99").localeCompare(b.time || "99"));
    };
    const late = (d.tasks || []).filter((t) => !t.done && t.due && t.due < td).length;
    const now = rows(td, td);
    const li = (r, showDay) => `<li><span class="when">${esc(showDay ? fmtDay(r.date).split(",")[0] : (fmtTime(r.time) || "·"))}${showDay && r.time ? `<br>${esc(fmtTime(r.time))}` : ""}</span><span class="what">${esc(r.title)}<br><span class="kind">${esc(r.kind)}</span></span></li>`;
    $("#todayList").innerHTML = (now.length ? now.map((r) => li(r, false)).join("") : `<li><p class="nothing">a clear day. room to wander.</p></li>`)
      + (late ? `<li class="late"><span class="when">·</span><span class="what">${late} task${late > 1 ? "s" : ""} slipped past ${late > 1 ? "their" : "its"} date<br><span class="kind">the one thing above will bring them to you one at a time</span></span></li>` : "");
    const soon = rows(ymd(addDays(new Date(), 1)), ymd(addDays(new Date(), 4)));
    $("#soonList").innerHTML = soon.length ? soon.map((r) => li(r, true)).join("") : `<li><p class="nothing">nothing booked.</p></li>`;
  }

  function ideaCard(i, extra = "") {
    const host = i.link ? (() => { try { return new URL(i.link).hostname.replace(/^www\./, ""); } catch { return "link"; } })() : "";
    const title = i.title || (i.text || "").split("\n")[0] || host || (i.imageId ? "an image" : "");
    const body = i.title ? (i.text || "").slice(0, 120) : (i.text || "").split("\n").slice(1).join(" ").slice(0, 120);
    return `<div class="idea ${extra}">${extra ? `<span class="kicker">from the cabinet, ${ago(i.createdAt)}</span>` : ""}<b>${esc(title)}</b>${body ? esc(body) : ""}${i.link ? `<br><a href="${esc(i.link)}" target="_blank" rel="noopener">${esc(host)} ↗</a>` : ""}</div>`;
  }
  function ago(iso) {
    const days = Math.round((Date.now() - new Date(iso || Date.now())) / 864e5);
    if (days < 14) return `${days} days ago`;
    if (days < 60) return `${Math.round(days / 7)} weeks ago`;
    return `${Math.round(days / 30)} months ago`;
  }
  function renderInspo() {
    const ideas = (G.read().ideas || []).slice().sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
    const recent = ideas.slice(0, 6);
    // something older, different each day, so saved things don't vanish from view
    const old = ideas.filter((i) => Date.now() - new Date(i.createdAt || 0) > 7 * 864e5);
    const seed = today().split("-").reduce((a, b) => a * 31 + Number(b), 7);
    $("#resurface").innerHTML = old.length ? ideaCard(old[seed % old.length], "resurface") : "";
    $("#inspo").innerHTML = recent.length ? recent.map((i) => ideaCard(i)).join("") : `<p class="nothing">links, half-thoughts, colours. dump them above and they land here (and in the Grimoire's cabinet).</p>`;
  }

  function renderEnergy() {
    document.querySelectorAll("#energy button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.e === F.energy)));
  }

  function render() {
    freshDay();
    $("#today").textContent = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
    document.body.classList.toggle("hush", !!F.hush);
    $("#hushBtn").setAttribute("aria-pressed", String(!!F.hush));
    renderEnergy();
    renderReply();
    renderOne();
    renderToday();
    renderInspo();
  }

  /* ── toast with undo ──────────────────────────── */
  let toastTimer;
  function toast(msg, undo) {
    const el = $("#toast");
    el.innerHTML = `<span>${esc(msg)}</span>${undo ? `<button type="button">undo</button>` : ""}`;
    if (undo) el.querySelector("button").onclick = () => { undo(); el.classList.remove("show"); render(); };
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), undo ? 7000 : 3000);
  }

  /* ── the one-thing actions ────────────────────── */
  let tick;
  function chime() {
    try {
      const ac = new (window.AudioContext || window.webkitAudioContext)();
      [523.25, 659.25, 783.99].forEach((f, i) => {
        const o = ac.createOscillator(), g = ac.createGain();
        o.frequency.value = f; o.type = "sine";
        g.gain.setValueAtTime(0.0001, ac.currentTime + i * 0.18);
        g.gain.exponentialRampToValueAtTime(0.2, ac.currentTime + i * 0.18 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + i * 0.18 + 0.9);
        o.connect(g).connect(ac.destination); o.start(ac.currentTime + i * 0.18); o.stop(ac.currentTime + i * 0.18 + 1);
      });
    } catch {}
  }
  function startSprint(id) {
    mode = { kind: "sprint", id, ends: Date.now() + F.sprint * 60000 };
    if ("Notification" in window && Notification.permission === "default") Notification.requestPermission().catch(() => {});
    clearInterval(tick);
    tick = setInterval(() => {
      if (mode.kind !== "sprint") return clearInterval(tick);
      const left = mode.ends - Date.now();
      if (left <= 0) {
        clearInterval(tick);
        mode = { kind: "one" };
        chime();
        if ("Notification" in window && Notification.permission === "granted" && document.hidden) { try { new Notification("time's up ✦", { body: "you showed up. that counts. done, or another round?", icon: "../assets/icon-192.png" }); } catch {} }
        toast("time. you showed up, that counts.");
        renderOne();
        return;
      }
      const t = $("#timer");
      if (t) t.textContent = `${Math.floor(left / 60000)}:${pad(Math.floor(left / 1000) % 60)}`;
    }, 500);
  }

  const CHEERS = ["witnessed ✦", "done. look at you.", "one less thing in your head.", "that's a spell cast.", "tiny win, real win.", "seen and done."];

  $("#one").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const id = $("#one").dataset.id;
    const t = (G.read().tasks || []).find((x) => x.id === id);
    const act = b.dataset.act;
    if (act === "unskip") { F.skips = []; saveF(); return renderOne(); }
    if (act === "queue") { showQueue = !showQueue; return renderOne(); }
    if (act === "pick") { F.skips = F.skips.filter((x) => x !== b.dataset.id); return pickFirst(b.dataset.id); }
    if (act === "cancel") { mode = { kind: "one" }; return renderOne(); }
    if (!t) return render();

    if (act === "done") {
      const step = nextStep(t);
      if (step) {
        const before = JSON.parse(JSON.stringify(t.subtasks));
        const subtasks = t.subtasks.map((s) => (s.id === step.id ? { ...s, done: true } : s));
        const all = subtasks.every((s) => s.done);
        G.patch("tasks", t.id, all ? { subtasks, done: true, doneAt: nowIso() } : { subtasks });
        toast(all ? CHEERS[Math.floor(Math.random() * CHEERS.length)] : "step done. next one's smaller than it looks.", () => G.patch("tasks", t.id, { subtasks: before, done: false, doneAt: "" }));
      } else {
        G.patch("tasks", t.id, { done: true, doneAt: nowIso() });
        toast(CHEERS[Math.floor(Math.random() * CHEERS.length)], () => G.patch("tasks", t.id, { done: false, doneAt: "" }));
      }
      if (mode.kind === "sprint") { clearInterval(tick); mode = { kind: "one" }; }
      $("#one").classList.remove("sparkle"); void $("#one").offsetWidth; $("#one").classList.add("sparkle");
      return render();
    }
    if (act === "skip") {
      F.skips.push(t.id);
      if (F.pin && F.pin.id === t.id) F.pin = null;
      saveF();
      if (mode.kind === "sprint") { clearInterval(tick); mode = { kind: "one" }; }
      toast("tucked away until tomorrow.", () => { F.skips = F.skips.filter((x) => x !== t.id); saveF(); });
      return renderOne();
    }
    if (act === "sprint") { startSprint(t.id); return renderOne(); }
    if (act === "stopSprint") { clearInterval(tick); mode = { kind: "one" }; return renderOne(); }
    if (act === "break") { mode = { kind: "break", id: t.id }; return renderOne(); }
    if (act === "saveSteps") {
      const steps = ["#bd1", "#bd2", "#bd3"].map((s) => $(s).value.trim()).filter(Boolean);
      if (!steps.length) return $("#bd1").focus();
      setSteps(t, steps);
      return;
    }
    if (act === "aiSteps") {
      b.disabled = true; b.textContent = "thinking…";
      try {
        const O = await oracle();
        const steps = await O.breakDown(t, voice());
        setSteps(t, steps);
      } catch (err) {
        b.disabled = false; b.textContent = "let the familiar split it";
        toast(friendlyError(err));
      }
    }
  });
  function setSteps(t, steps) {
    const kept = (t.subtasks || []).filter((s) => s.done);
    const before = t.subtasks || [];
    G.patch("tasks", t.id, { subtasks: [...kept, ...steps.map((title) => ({ id: uid(), title, done: false }))] });
    mode = { kind: "one" };
    toast("smaller now. just the first bit.", () => G.patch("tasks", t.id, { subtasks: before }));
    renderOne();
  }
  // "pick" from the peek list: put that one first by skipping the ones ahead of it, just for today
  function pickFirst(id) {
    const q = queue();
    if (q.some((t) => t.id === id)) pinFirst(id);
    showQueue = false;
    renderOne();
  }

  /* ── energy, hush ─────────────────────────────── */
  $("#energy").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    F.energy = F.energy === b.dataset.e ? "" : b.dataset.e;
    F.energyDay = today(); saveF();
    renderEnergy(); renderOne();
  });
  $("#hushBtn").addEventListener("click", () => { F.hush = !F.hush; saveF(); render(); });

  /* ── the dump: sort lines without AI ──────────── */
  const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  function findDate(s) {
    const low = s.toLowerCase();
    const base = new Date();
    let m;
    if ((m = low.match(/\b(today|tonight)\b/))) return { date: ymd(base), hit: m[0] };
    if ((m = low.match(/\btomorrow\b|\btmrw\b|\btmr\b/))) return { date: ymd(addDays(base, 1)), hit: m[0] };
    if ((m = low.match(/\bnext week\b/))) return { date: ymd(addDays(base, 7)), hit: m[0] };
    if ((m = low.match(/\b(?:on |by |this |next )?(sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?\b/))) {
      const idx = WEEKDAYS.findIndex((w) => w.startsWith(m[1].slice(0, 3)));
      let diff = (idx - base.getDay() + 7) % 7 || 7;
      if (/next /.test(m[0]) && diff < 7) diff += 7;
      return { date: ymd(addDays(base, diff)), hit: m[0] };
    }
    if ((m = low.match(/\b(?:on |by )?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/))) {
      let y = m[3] ? Number(m[3].length === 2 ? "20" + m[3] : m[3]) : base.getFullYear();
      const d = new Date(y, Number(m[1]) - 1, Number(m[2]));
      if (!m[3] && d < addDays(base, -1)) d.setFullYear(y + 1);
      return { date: ymd(d), hit: m[0] };
    }
    if ((m = low.match(/\b(?:on |by )?(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?\b/))) {
      const d = new Date(base.getFullYear(), MONTHS.indexOf(m[1].slice(0, 3)), Number(m[2]));
      if (d < addDays(base, -1)) d.setFullYear(d.getFullYear() + 1);
      return { date: ymd(d), hit: m[0] };
    }
    return null;
  }
  function findTime(s) {
    const low = s.toLowerCase();
    let m = low.match(/\b(?:at |@ ?)?(\d{1,2})(?::(\d{2}))? ?(am|pm|a|p)\b/);
    if (m) {
      let h = Number(m[1]) % 12; if (m[3].startsWith("p")) h += 12;
      return { time: `${pad(h)}:${m[2] || "00"}`, hit: m[0] };
    }
    m = low.match(/\b(?:at |@ ?)(\d{1,2}):(\d{2})\b/) || low.match(/\b(\d{1,2}):(\d{2})\b/);
    if (m && Number(m[1]) < 24) {
      let h = Number(m[1]); if (h < 8) h += 12; // "at 3:30" means the afternoon
      return { time: `${pad(h)}:${m[2]}`, hit: m[0] };
    }
    m = low.match(/\bat (\d{1,2})\b(?!\s*(?:%|percent|people|things))/);
    if (m && Number(m[1]) <= 12) { let h = Number(m[1]); if (h < 8) h += 12; return { time: `${pad(h)}:00`, hit: m[0] }; }
    return null;
  }
  const tidy = (s, hits) => {
    let out = s;
    hits.filter(Boolean).forEach((h) => { out = out.replace(new RegExp(h.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"), "i"), " "); });
    return out.replace(/\s{2,}/g, " ").replace(/\s+([,.;!?])/g, "$1").replace(/^[\s,;:-]+|[\s,;:-]+$/g, "");
  };
  function sortLine(raw) {
    let s = raw.replace(/^\s*(?:[-*•·]|\d+[.)]|\[ ?\])\s*/, "").trim();
    // the way people talk: "ok so", "oh and", "and then also"
    while (/^(ok(ay)?|so|um+|uh+|like|honestly|anyway|and|also|then|oh|plus|right|well|basically)\b[,.\s]+/i.test(s)) s = s.replace(/^\S+[,.\s]+/, "");
    s = s.replace(/[.!]+$/, "").trim();
    if (s.length < 3) return null;
    const low = s.toLowerCase();
    let kind = "";
    let m;
    if ((m = low.match(/^(idea|inspo|note|thought|maybe)\s*[:\-–]\s*/))) { kind = "idea"; s = s.slice(m[0].length); }
    else if ((m = low.match(/^(post|reel|tiktok|story|live|caption|content)\s*[:\-–]\s*/))) { kind = "post"; s = s.slice(m[0].length); }
    else if ((m = low.match(/^(event|appt|appointment|meeting|call)\s*[:\-–]\s*/))) { kind = "event"; s = s.slice(m[0].length); }
    else if ((m = low.match(/^(todo|to do|task)\s*[:\-–]\s*/))) { kind = "task"; s = s.slice(m[0].length); }
    // the heavy stuff isn't a task; it gets heard, not filed
    if (!kind && /^(i feel|i'?m (so |really |just |kind of |kinda )?(tired|exhausted|overwhelmed|stressed|anxious|sad|behind|scattered|stuck|burn(ed|t) out|drowning|lost|freaking out)|ugh\b|everything('s| is)|i can'?t (even|handle|keep)|i hate)/i.test(s)) return { kind: "feeling", title: s };
    if (!/^(idea|inspo|note|thought|maybe|post|reel|tiktok|story|live|caption|content|event|appt|appointment|meeting|call|todo|to do|task)\s*[:\-–]/i.test(s))
      s = s.replace(/^(i (really |still |also )?(need|have|gotta|got|want|should|must) to|i (really )?need|i gotta|need to|have to|gotta|remember to|don'?t forget to|must)\s+/i, "");
    const priority = /\b(asap|urgent|urgently|right now|need to today|today!|!!)/i.test(s) ? "now"
      : /\b(someday|eventually|one day|at some point|no rush)\b/i.test(s) ? "someday" : "";
    s = s.replace(/\s*(!!+|\(?asap\)?)\s*/gi, " ").trim();
    const url = (s.match(/https?:\/\/\S+/) || [])[0];
    const date = findDate(s);
    const time = findTime(s);
    if (!kind) {
      if (url) kind = "idea";
      else if (/#(idea|inspo)\b|^(what if|idea\b|ooh|maybe a\b)/i.test(s)) kind = "idea";
      else if (/\b(post|reel|tiktok|story|go live|live stream|caption|carousel)\b/i.test(s) && !/\b(post office|mail)\b/i.test(s)) kind = "post";
      else if (time && /\b(appt|appointment|meeting|call|consult|shoot|dinner|lunch|brunch|coffee|session|class|with|doctor|dentist|party|show)\b/i.test(s)) kind = "event";
      else if (time) kind = "event";
      else kind = "task";
    }
    const tags = (s.match(/#[\w-]+/g) || []).map((t) => t.slice(1).toLowerCase()).filter((t) => !["idea", "inspo"].includes(t));
    let title = tidy(s, [date && date.hit, time && time.hit, url, ...(s.match(/#[\w-]+/g) || [])]);
    if (kind === "idea" && !title && url) title = "";
    const platform = (s.match(/\b(instagram|ig|tiktok|pinterest|youtube|threads|newsletter|blog)\b/i) || [])[1];
    const format = (s.match(/\b(reel|story|carousel|live|video|pin)\b/i) || [])[1];
    return {
      kind, title: title || (url ? "" : s), notes: "", link: url || "", tags, priority,
      date: date ? date.date : (kind === "event" ? today() : ""),
      time: time ? time.time : "",
      platform: platform ? ({ ig: "Instagram" }[platform.toLowerCase()] || platform[0].toUpperCase() + platform.slice(1).toLowerCase()).replace("Tiktok", "TikTok").replace("Youtube", "YouTube") : "Instagram",
      format: format ? format[0].toUpperCase() + format.slice(1).toLowerCase() : "Post",
    };
  }
  /* one thing per line; a long run-on paragraph is split at sentences and "also / plus / and then" */
  const sortDump = (text) => text.split(/\n|;\s+/)
    .flatMap((l) => (l.length > 90 ? l.split(/(?<=[.!?])\s+|,?\s+(?:and also|also|plus|and then|oh and|and i need to|and i have to|i also need to)\s+/i) : [l]))
    .map((l) => l.replace(/^(and|also|so|then|oh)\s+/i, "").replace(/[.!]+$/, ""))
    .filter((l) => l.trim().length > 2)
    .map(sortLine).filter(Boolean);

  const NAMES = { task: ["task", "tasks"], idea: ["inspo", "inspo"], event: ["event", "events"], post: ["post", "posts"] };
  function filedMessage(made) {
    const n = {};
    made.forEach((m) => (n[m.kind] = (n[m.kind] || 0) + 1));
    return "filed: " + Object.entries(n).map(([k, c]) => `${c} ${NAMES[k][c > 1 ? 1 : 0]}`).join(", ");
  }

  async function doDump() {
    const text = $("#dumpText").value.trim();
    if (!text) return $("#dumpText").focus();
    const btn = $("#dumpBtn");
    let items, ai = null;
    if (hasKey()) {
      btn.disabled = true; btn.textContent = "listening…";
      try {
        const O = await oracle();
        ai = await O.sortDump(text, snapshot(), voice());
        items = ai.items;
      } catch (err) {
        toast(friendlyError(err) + " sorted it the simple way instead.");
        items = sortDump(text);
      }
      btn.disabled = false; btn.textContent = "sort it";
    } else {
      items = sortDump(text);
    }
    if (!items.length) return;
    const made = capture(items);
    // what to do first: the familiar's pick, or anything marked urgent / due today in the dump
    let first = null;
    if (ai && ai.first) {
      const m = made.find((x) => x.src === items[ai.first.newIndex]);
      first = m && m.kind === "task" ? m.rec.id : (G.read().tasks || []).some((t) => t.id === ai.first.existingId && !t.done) ? ai.first.existingId : null;
    } else if (!ai) {
      const m = made.find((x) => x.kind === "task" && (x.src.priority === "now" || x.rec.due === today()));
      first = m ? m.rec.id : null;
    }
    if (first) F.pin = { id: first, day: today(), why: ai && ai.first.why ? ai.first.why : "you flagged it as pressing." };
    F.reply = { day: today(), dump: text, text: ai ? ai.reply : "", feelings: items.filter((i) => i.kind === "feeling").length, made: made.map((m) => ({ kind: m.kind, id: m.rec.id })) };
    saveF();
    $("#dumpText").value = "";
    autosize($("#dumpText"));
    $("#dumpHint").textContent = "";
    render();
    $("#reply").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /* the free reply: no AI, just noticing what the day already holds */
  function freeReply(r, recs, d) {
    const n = recs.length;
    const td = today();
    const openers = r.feelings ? ["okay. breathe.", "heard all of it, the heavy part too."] : ["heard you.", "got it all.", "caught every word.", "out of your head, into the book."];
    const opener = openers[(n + (r.dump || "").length) % openers.length];
    const said = `${opener} ${n ? `${n} thing${n === 1 ? "" : "s"} written down, so you don't have to hold ${n === 1 ? "it" : "them"}.` : ""}`;
    const appts = (d.appointments || []).filter((a) => a.date === td).length;
    const late = (d.tasks || []).filter((t) => !t.done && t.due && t.due < td).length;
    const dueToday = (d.tasks || []).filter((t) => !t.done && t.due === td).length;
    const pressing = recs.filter((m) => m.kind === "task" && m.rec.important && m.rec.urgent).length;
    let then;
    if (F.energy === "low") then = "you're on fumes, so: one small thing, then rest counts.";
    else if (appts >= 2) then = `today already holds ${appts} appointments, so be gentle with the rest.`;
    else if (pressing) then = "the pressing one goes first. everything else can wait its turn.";
    else if (late) then = `${late} older thing${late === 1 ? " is" : "s are"} past due. no shame; they'll come up one at a time.`;
    else if (dueToday) then = `${dueToday} thing${dueToday === 1 ? " is" : "s are"} due today. start there.`;
    else then = "nothing's on fire. pick the one thing and let the rest wait.";
    return `${said} ${then}`;
  }

  /* ── the reply: what was heard, where it went, and the plan now ── */
  const KIND_LABEL = { task: "task", idea: "inspo", event: "event", post: "post" };
  function renderReply() {
    const el = $("#reply");
    if (F.pending && F.pending.day === today()) { el.hidden = false; el.innerHTML = pendingCard(); return; }
    const r = F.reply;
    if (!r || r.day !== today()) { el.hidden = true; el.innerHTML = ""; return; }
    const d = G.read();
    const recs = r.made.map((m) => ({ ...m, rec: (d[COLL[m.kind]] || []).find((x) => x.id === m.id) })).filter((m) => m.rec);
    if (!recs.length && !r.feelings && !r.fromClaude) { F.reply = null; saveF(); el.hidden = true; return; }
    const td = today();
    const titleOf = (m) => m.rec.title || (m.rec.link ? m.rec.link.replace(/^https?:\/\/(www\.)?/, "").slice(0, 40) : "untitled");
    const dateOf = (m) => m.kind === "task" ? m.rec.due : m.rec.date;
    const row = (m) => {
      const dt = dateOf(m);
      const when = dt ? (dt === td ? "today" : dt < td ? "overdue" : fmtDay(dt)) + (m.rec.start || m.rec.time ? " " + fmtTime(m.rec.start || m.rec.time) : "") : "";
      const flag = m.kind === "task" && m.rec.important && m.rec.urgent ? " · pressing" : "";
      return `<li class="${m.rec.done ? "gone" : ""}"><span class="what">${esc(titleOf(m))}<span class="kind"> ${esc([KIND_LABEL[m.kind], when, flag.slice(3)].filter(Boolean).join(" · "))}</span></span><button class="x" data-unfile="${m.kind}:${m.id}" aria-label="Unfile ${esc(titleOf(m))}">✕</button></li>`;
    };
    const dated = recs.filter((m) => dateOf(m)).sort((a, b) => dateOf(a).localeCompare(dateOf(b)));
    const parked = recs.filter((m) => m.kind === "task" && !dateOf(m));
    const inspo = recs.filter((m) => !dateOf(m) && m.kind !== "task");
    const n = recs.length;
    const now = queue()[0];
    const nowIsNew = now && recs.some((m) => m.id === now.id);
    const head = r.text ? esc(r.text) : esc(freeReply(r, recs, d));
    el.innerHTML = `<p class="kicker">the familiar says</p>
      <p class="said">${head}</p>
      ${r.feelings && !r.text ? `<p class="soft">the feelings part isn't a task, so I didn't file it. it still counts. go gently today.</p>` : ""}
      ${(r.changed || []).length ? `<ul class="filed">${r.changed.map((c) => `<li><span class="what kind">✦ ${esc(c)}</span></li>`).join("")}</ul>` : ""}
      ${now ? `<div class="plan-now"><span class="label">start with</span> ${esc((nextStep(now) || {}).title || now.title)}${nowIsNew ? "" : `<span class="kind"> (already on your list)</span>`}<br><span class="kind">it's waiting in the one thing below</span></div>` : ""}
      ${dated.length ? `<h3>on the calendar</h3><ul class="filed">${dated.map(row).join("")}</ul>` : ""}
      ${parked.length ? `<h3>parked, no date</h3><p class="kind">they'll come to you one at a time. no need to hold them.</p><ul class="filed">${parked.map(row).join("")}</ul>` : ""}
      ${inspo.length ? `<h3>to the cabinet</h3><ul class="filed">${inspo.map(row).join("")}</ul>` : ""}
      <div class="reply-actions">
        <button class="primary" data-reply="ok">got it</button>
        <button class="ghost" data-reply="undo">unfile all</button>
        ${hasKey() ? `<button class="ghost" data-reply="talk">talk it through</button>` : r.text ? "" : `<button class="ghost" data-reply="claude">go deeper with Claude</button>`}
      </div>`;
    el.hidden = false;
  }
  /* ── Claude, through the Claude app you already use (no API key, nothing extra to pay) ──
     The familiar writes a message with your plan attached and copies it; you paste it into Claude;
     you copy Claude's answer back, and the familiar files the changes it suggests. */
  function claudePrompt(text, fromDump) {
    const d = G.read();
    const td = today();
    const horizon = ymd(addDays(new Date(), 14));
    const plan = {
      tasks: (d.tasks || []).filter((t) => !t.done).slice(0, 50).map((t) => [t.title, t.due || "", t.important && t.urgent ? "pressing" : t.important ? "matters" : "", (t.subtasks || []).filter((x) => !x.done).map((x) => x.title).join("; ")].filter(Boolean).join(" | ")),
      calendar: (d.appointments || []).filter((a) => a.date >= td && a.date <= horizon).map((a) => `${a.date}${a.start ? " " + a.start : ""} ${a.title}`),
      posts: (d.content || []).filter((c) => c.status !== "posted" && (!c.date || (c.date >= td && c.date <= horizon))).slice(0, 20).map((c) => `${c.date || "no date"} ${c.title} (${[c.platform, c.format, c.status].filter(Boolean).join(", ")})`),
      projects: (d.projects || []).filter((p) => p.status !== "complete").map((p) => `${p.name} (${p.status}${p.target ? ", target " + p.target : ""})`),
      doneToday: doneToday(),
    };
    return `You're my Familiar: a small, warm, slightly weird companion who helps me keep track of my plans, business (3RDIRIS, tagline "be weird, be witnessed"), inspo and calendar. I have ADHD, so take load off my brain, don't add to it.

How to talk to me: short (two to five sentences), warm, direct, a little weird, never shaming. If I'm overwhelmed, shrink the world to one tiny next step. Say what matters most and what can wait. Write any captions or copy in my brand voice:
${voice()}

Today is ${new Date().toLocaleDateString("en-US", { weekday: "long" })}, ${td}. My energy today: ${({ low: "running on fumes", mid: "steady", high: "lit up" })[F.energy] || "not said"}.

My planner right now:
${JSON.stringify(plan, null, 1)}

${fromDump ? "What I just dumped out of my head (it's already been filed into the planner above):" : "What I want help with:"}
"""
${text}
"""

Answer me first. Then, only if my planner should change, end with a block in exactly this format. Leave out lines you don't need, use task titles exactly as they appear in my planner, and don't re-add things that are already there:
\`\`\`familiar
first: <title of the one task to start with today>
steps: <task title> => <tiny step>; <tiny step>; <tiny step>
move: <task title> => <YYYY-MM-DD, or "none" to remove the date>
pressing: <task title>
done: <task title>
task: <new task> | <YYYY-MM-DD or blank> | <now, soon or someday>
event: <title> | <YYYY-MM-DD HH:MM>
idea: <inspiration to keep>
post: <post idea> | <YYYY-MM-DD or blank> | <platform and format>
\`\`\``;
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
    try {
      const ta = Object.assign(document.createElement("textarea"), { value: text });
      ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch { return false; }
  }

  async function toClaude(text, fromDump) {
    const prompt = claudePrompt(text, fromDump);
    F.pending = { day: today(), prompt };
    saveF();
    const ok = await copyText(prompt);
    render();
    $("#reply").scrollIntoView({ behavior: "smooth", block: "start" });
    if (ok) { toast("copied. now paste it into Claude."); window.open("https://claude.ai/new", "_blank", "noopener"); }
    else toast("couldn't copy by itself. use the copy box below.");
  }

  function pendingCard() {
    return `<p class="kicker">over to Claude</p>
      <p class="said">copied ✦ paste it into a new Claude chat. when Claude answers, copy its whole reply, come back, and tap the button.</p>
      <div class="reply-actions">
        <button class="primary" data-pend="paste">paste Claude's answer</button>
        <button class="ghost" data-pend="open">open Claude</button>
        <button class="ghost" data-pend="copy">copy again</button>
        <button class="ghost" data-pend="cancel">never mind</button>
      </div>
      <div class="manual" id="manual" hidden>
        <p class="soft small">your browser wouldn't let me read the clipboard. paste Claude's answer here instead:</p>
        <textarea id="manualText" rows="5"></textarea>
        <button class="primary" data-pend="use">use this answer</button>
      </div>`;
  }

  /* read Claude's answer: its words become the reply, its block becomes changes */
  function parseClaude(answer) {
    const block = (answer.match(/```\s*familiar\s*\n([\s\S]*?)```/i) || [])[1];
    const lines = (block || answer).split("\n").map((l) => l.replace(/^\s*(?:[-*•]\s*)?(?:\*\*)?/, "").replace(/\*\*/g, "").trim());
    const ops = [];
    lines.forEach((l) => {
      const m = l.match(/^(first|steps|move|pressing|done|task|event|idea|post)\s*:\s*(.+)$/i);
      if (m && !/^<.*>$/.test(m[2].trim())) ops.push({ op: m[1].toLowerCase(), arg: m[2].trim() });
    });
    let words = block ? answer.replace(/```\s*familiar[\s\S]*?```/i, "") : answer.split("\n").filter((l) => !/^\s*(?:[-*•]\s*)?(?:\*\*)?(first|steps|move|pressing|done|task|event|idea|post)\s*:/i.test(l)).join("\n");
    words = words.replace(/\*\*|__|^#+\s*/gm, "").replace(/\n{3,}/g, "\n\n").trim();
    return { words, ops };
  }

  function applyClaude(answer) {
    const { words, ops } = parseClaude(answer);
    if (!words && !ops.length) return toast("that doesn't look like Claude's answer. copy its whole reply and try again.");
    const open = () => (G.read().tasks || []).filter((t) => !t.done);
    const find = (title) => {
      const k = title.toLowerCase().replace(/^["'“]|["'”]$/g, "").trim();
      return open().find((t) => t.title.toLowerCase() === k) || open().find((t) => t.title.toLowerCase().includes(k) || k.includes(t.title.toLowerCase()));
    };
    const iso = (v) => (v.match(/\d{4}-\d{2}-\d{2}/) || [])[0] || "";
    const hm = (v) => (v.match(/\b(\d{1,2}):(\d{2})\b/) || [])[0] || "";
    const items = [];
    let first = null;
    const changed = [];
    ops.forEach(({ op, arg }) => {
      const [a, b = "", c = ""] = arg.split("|").map((x) => x.trim());
      if (op === "task") items.push({ kind: "task", title: a, date: iso(b), priority: /now|soon|someday/i.test(c) ? c.toLowerCase().match(/now|soon|someday/)[0] : "" });
      else if (op === "event") items.push({ kind: "event", title: a, date: iso(b) || today(), time: hm(b) ? hm(b).padStart(5, "0") : "" });
      else if (op === "idea") items.push({ kind: "idea", title: a, notes: b });
      else if (op === "post") {
        const plat = (c.match(/instagram|tiktok|pinterest|youtube|facebook|threads|newsletter|blog|website/i) || ["Instagram"])[0];
        const fmt = (c.match(/post|carousel|reel|story|video|live|article|email|pin/i) || ["Post"])[0];
        items.push({ kind: "post", title: a, date: iso(b), platform: ({ tiktok: "TikTok", youtube: "YouTube" })[plat.toLowerCase()] || plat[0].toUpperCase() + plat.slice(1).toLowerCase(), format: fmt[0].toUpperCase() + fmt.slice(1).toLowerCase() });
      } else {
        const [name, rest = ""] = arg.split("=>").map((x) => x.trim());
        const t = find(name);
        if (!t) return;
        if (op === "first") first = t.id;
        else if (op === "done") { G.patch("tasks", t.id, { done: true, doneAt: nowIso() }); changed.push(`done: ${t.title}`); }
        else if (op === "pressing") { G.patch("tasks", t.id, { important: true, urgent: true }); changed.push(`pressing: ${t.title}`); }
        else if (op === "move") { const due = /none|no date/i.test(rest) ? "" : iso(rest); if (due || /none|no date/i.test(rest)) { G.patch("tasks", t.id, { due }); changed.push(`moved: ${t.title}`); } }
        else if (op === "steps") {
          const steps = rest.split(";").map((x) => x.trim()).filter(Boolean);
          if (steps.length) { G.patch("tasks", t.id, { subtasks: [...(t.subtasks || []).filter((x) => x.done), ...steps.map((title) => ({ id: uid(), title, done: false }))] }); changed.push(`split: ${t.title}`); }
        }
      }
    });
    const made = capture(items.filter((i) => i.title));
    // "first" may name a task Claude just added
    if (!first) {
      const want = ops.find((o) => o.op === "first");
      const m = want && made.find((x) => x.kind === "task" && x.rec.title.toLowerCase() === want.arg.toLowerCase());
      if (m) first = m.rec.id;
    }
    if (first) F.pin = { id: first, day: today(), why: "Claude's pick for where to start." };
    const prev = F.reply && F.reply.day === today() ? F.reply.made : [];
    F.reply = { day: today(), text: words || "done. your planner's updated.", feelings: 0, made: [...prev, ...made.map((m) => ({ kind: m.kind, id: m.rec.id }))], changed, fromClaude: true };
    F.pending = null;
    saveF();
    render();
    toast(changed.length || made.length ? `updated: ${[made.length ? `${made.length} added` : "", changed.length ? `${changed.length} changed` : ""].filter(Boolean).join(", ")}` : "got Claude's answer.");
  }

  $("#reply").addEventListener("click", async (e) => {
    const p = e.target.closest("[data-pend]");
    if (!p) return;
    const act = p.dataset.pend;
    if (act === "cancel") { F.pending = null; saveF(); return render(); }
    if (act === "open") return window.open("https://claude.ai/new", "_blank", "noopener");
    if (act === "copy") return toast((await copyText(F.pending.prompt)) ? "copied again." : "couldn't copy. try the paste box.");
    if (act === "use") return applyClaude($("#manualText").value);
    if (act === "paste") {
      let text = "";
      try { text = await navigator.clipboard.readText(); } catch {}
      if (!text.trim() || text === F.pending.prompt) {
        $("#manual").hidden = false;
        $("#manualText").focus();
        if (text === F.pending.prompt) toast("that's still my message. copy Claude's reply first.");
        return;
      }
      applyClaude(text);
    }
  });

  $("#reply").addEventListener("click", (e) => {
    const x = e.target.closest("[data-unfile]");
    if (x) {
      const [kind, id] = x.dataset.unfile.split(":");
      G.remove(COLL[kind], id);
      F.reply.made = F.reply.made.filter((m) => m.id !== id);
      saveF(); render();
      return toast("unfiled.");
    }
    const b = e.target.closest("[data-reply]");
    if (!b) return;
    if (b.dataset.reply === "undo") {
      const made = F.reply.made;
      made.forEach((m) => G.remove(COLL[m.kind], m.id));
      F.reply = null; saveF(); render();
      return toast(`unfiled ${made.length}.`);
    }
    if (b.dataset.reply === "claude") return toClaude(F.reply.dump || "", true);
    if (b.dataset.reply === "talk") { F.reply = null; saveF(); render(); return $("#askBtn").click(); }
    F.reply = null; saveF(); render();
  });
  $("#dumpBtn").addEventListener("click", doDump);
  $("#dumpText").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); doDump(); } });
  function autosize(t) { t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 320) + "px"; }
  $("#dumpText").addEventListener("input", (e) => {
    autosize(e.target);
    const n = e.target.value.split("\n").filter((l) => l.trim()).length;
    $("#dumpHint").textContent = n > 1 ? `${n} things` : "";
  });

  /* speak instead of type, where the browser can listen */
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SR) {
    const mic = $("#micBtn");
    mic.hidden = false;
    let rec = null;
    mic.addEventListener("click", () => {
      if (rec) { rec.stop(); return; }
      rec = new SR();
      rec.lang = navigator.language || "en-US";
      rec.continuous = true; rec.interimResults = false;
      const ta = $("#dumpText");
      rec.onresult = (e) => {
        for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) {
          const said = e.results[i][0].transcript.trim();
          // say "next" or "new line" to start another item
          const lines = said.split(/\b(?:next|new line|and then also)\b/i).map((x) => x.trim()).filter(Boolean);
          ta.value = (ta.value.trim() ? ta.value.trim() + "\n" : "") + lines.join("\n");
          autosize(ta);
        }
      };
      rec.onend = () => { rec = null; mic.classList.remove("listening"); mic.textContent = "◉ speak"; };
      rec.onerror = () => {};
      rec.start();
      mic.classList.add("listening"); mic.textContent = "◼ stop";
      toast('listening. say "next" between things.');
    });
  }

  /* ── AI: loaded only when there's a key ───────── */
  const hasKey = () => !!F.apiKey;
  let oraclePromise;
  function oracle() {
    oraclePromise ||= import("./oracle.mjs?v=" + (document.querySelector('meta[name="app-version"]').content || "")).then((m) => m.create(F.apiKey));
    return oraclePromise;
  }
  function friendlyError(err) {
    const s = (err && (err.status || err.message)) || "";
    if (err && err.status === 401) return "the API key didn't work. check it in settings.";
    if (err && err.status === 429) return "the familiar is out of breath (rate limit). try again in a minute.";
    if (err && err.status === 402) return "the API account needs credit.";
    if (err && err.refusal) return "the familiar won't help with that one.";
    if (!navigator.onLine) return "offline, so no familiar right now.";
    return "the familiar got tangled" + (s ? ` (${String(s).slice(0, 80)})` : "") + ".";
  }

  /* a compact picture of what's going on, for the familiar to think with */
  function snapshot() {
    const d = G.read();
    const td = today();
    const horizon = ymd(addDays(new Date(), 14));
    const open = (d.tasks || []).filter((t) => !t.done);
    return {
      today: td,
      weekday: new Date().toLocaleDateString("en-US", { weekday: "long" }),
      energy: F.energy || "not said",
      doneToday: doneToday(),
      tasks: open.slice(0, 60).map((t) => ({ id: t.id, title: t.title, due: t.due || undefined, important: t.important ?? undefined, urgent: t.urgent ?? undefined, steps: (t.subtasks || []).length ? (t.subtasks || []).map((s) => (s.done ? "[x] " : "[ ] ") + s.title) : undefined, skippedToday: F.skips.includes(t.id) || undefined })),
      openTaskCount: open.length,
      events: (d.appointments || []).filter((a) => a.date >= td && a.date <= horizon).map((a) => ({ date: a.date, start: a.start || undefined, title: a.title, where: a.location || undefined })),
      posts: (d.content || []).filter((c) => c.status !== "posted" && (!c.date || (c.date >= td && c.date <= horizon))).slice(0, 30).map((c) => ({ date: c.date || undefined, title: c.title, platform: c.platform, status: c.status })),
      projects: (d.projects || []).filter((p) => !["complete"].includes(p.status)).map((p) => ({ name: p.name, stage: p.status, target: p.target || undefined })),
      recentInspo: (d.ideas || []).slice(-15).map((i) => i.title || (i.text || "").slice(0, 80) || i.link),
    };
  }

  /* the familiar's hands: what it may do when you talk to it */
  const hands = {
    capture(items) {
      const made = capture(items.filter((i) => COLL[i.kind] && (i.title || i.link)));
      render();
      return made.length ? filedMessage(made) : "nothing to file";
    },
    complete(id) {
      const t = (G.read().tasks || []).find((x) => x.id === id);
      if (!t) return null;
      G.patch("tasks", id, { done: true, doneAt: nowIso() });
      render();
      return `done: ${t.title}`;
    },
    steps(id, steps) {
      const t = (G.read().tasks || []).find((x) => x.id === id);
      if (!t) return null;
      setSteps(t, steps);
      return `broke "${t.title}" into ${steps.length} steps`;
    },
    reschedule(id, date) {
      const t = G.patch("tasks", id, { due: date || "" });
      render();
      return t ? `moved "${t.title}" to ${date || "no date"}` : null;
    },
    skipToday(id) {
      const t = (G.read().tasks || []).find((x) => x.id === id);
      if (!t) return null;
      if (!F.skips.includes(id)) F.skips.push(id);
      saveF(); render();
      return `tucked "${t.title}" away until tomorrow`;
    },
    snapshot,
  };

  /* ── ask sheet ────────────────────────────────── */
  const chatEl = $("#chat");
  function addMsg(cls, text) {
    const div = document.createElement("div");
    div.className = "msg " + cls;
    div.textContent = text;
    chatEl.appendChild(div);
    chatEl.scrollTop = chatEl.scrollHeight;
    return div;
  }
  function drawChat() {
    chatEl.innerHTML = "";
    if (F.chatDay !== today()) { F.chat = []; F.chatDay = today(); saveF(); }
    if (!F.chat.length) addMsg("it", hasKey()
      ? "hi. tell me what's swirling and I'll file it, or ask what's next, or ask me to write a caption in your voice."
      : "ask me anything: what to do next, help planning a launch, a caption in your voice. I'll hand it to Claude with your plan attached, through the Claude app you already use. paste the answer back and I'll file what it suggests.");
    F.chat.forEach((m) => {
      if (m.role === "user") {
        if (typeof m.content === "string") addMsg("me", m.content);
        else m.content.forEach((b) => { if (b.type === "text" && !b.text.startsWith("<snapshot>")) addMsg("me", b.text); });
      } else {
        (m.content || []).forEach((b) => { if (b.type === "text" && b.text.trim()) addMsg("it", b.text); });
      }
      (m._did || []).forEach((t) => addMsg("did", "✦ " + t));
    });
  }
  $("#askBtn").addEventListener("click", () => { drawChat(); $("#askSheet").showModal(); if (hasKey()) $("#chatText").focus(); });
  $("#newChat").addEventListener("click", () => { F.chat = []; saveF(); drawChat(); });
  $("#chatText").addEventListener("input", (e) => autosize(e.target));
  $("#chatText").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#chatForm").requestSubmit(); } });
  $("#chatForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = $("#chatText").value.trim();
    if (!text) return;
    if (!hasKey()) { $("#chatText").value = ""; $("#askSheet").close(); return toClaude(text, false); }
    $("#chatText").value = ""; autosize($("#chatText"));
    addMsg("me", text);
    const thinking = addMsg("it", "…");
    $("#chatSend").disabled = true;
    try {
      const O = await oracle();
      await O.talk(F.chat, text, { voice: voice(), hands, onSave: saveF });
      drawChat();
    } catch (err) {
      thinking.remove();
      addMsg("err", friendlyError(err));
    }
    $("#chatSend").disabled = false;
  });

  /* ── settings ─────────────────────────────────── */
  function openSettings() {
    $("#apiKey").value = F.apiKey;
    $("#voice").value = voice();
    $("#sprintLen").value = String(F.sprint);
    $("#settingsSheet").showModal();
  }
  $("#settingsBtn").addEventListener("click", openSettings);
  $("#saveSettings").addEventListener("click", () => {
    const key = $("#apiKey").value.trim();
    if (key !== F.apiKey) oraclePromise = null;
    F.apiKey = key;
    F.sprint = Number($("#sprintLen").value) || 15;
    saveF();
    const v = $("#voice").value.trim();
    if (v && v !== voice()) Store.setSettings({ brandVoice: v });
    $("#settingsSheet").close();
    toast("saved.");
    render();
  });
  document.querySelectorAll("dialog [data-close]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close()));
  document.querySelectorAll("dialog").forEach((d) => d.addEventListener("click", (e) => { if (e.target === d) d.close(); }));

  /* stay in step with sync, the Grimoire open in another tab, and the clock.
     A change arriving mid-edit leaves the step-splitting form alone. */
  let quiet;
  Store.onChange(() => {
    clearTimeout(quiet);
    quiet = setTimeout(() => {
      if (mode.kind === "break") { renderToday(); renderInspo(); }
      else render();
    }, 50);
  });

  /* sync status, set up once in the Grimoire's settings and shared by both */
  function renderSync() {
    const el = $("#syncNote");
    if (!window.Sync) return;
    const st = Sync.state;
    if (!Sync.connected) { el.innerHTML = `<a href="../#archive">sync is off · set up in the Grimoire</a>`; return; }
    const when = st.lastSync ? new Date(st.lastSync) : null;
    const mins = when ? Math.round((Date.now() - when) / 60000) : null;
    el.textContent = st.status === "syncing" ? "syncing…"
      : st.status === "error" ? "sync hiccup, will retry"
      : st.status === "offline" ? "offline, will sync when back"
      : mins === null ? "sync on" : mins < 1 ? "synced just now" : mins < 60 ? `synced ${mins} min ago` : "synced";
  }
  if (window.Sync) { Sync.onChange(renderSync); setInterval(renderSync, 30000); }
  renderSync();
  document.addEventListener("visibilitychange", () => { if (!document.hidden && mode.kind !== "break") render(); });

  if ("serviceWorker" in navigator && window.isSecureContext && location.protocol !== "file:") {
    navigator.serviceWorker.register("../sw.js", { scope: "../" }).catch(() => {});
  }

  // exposed for tests and the console
  window.Familiar = { sortDump, findDate, findTime, queue, snapshot, G };

  render();
})();
