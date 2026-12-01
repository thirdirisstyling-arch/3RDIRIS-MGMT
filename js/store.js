/* Store: all records live in localStorage under one key. */
(function () {
  const KEY = "3rdiris.grimoire.v1";

  const DEFAULT_CATEGORIES = [
    { name: "Hearth & Home", color: "#c3a568", budget: 1400, scope: "personal" },
    { name: "Provisions", color: "#93a98c", budget: 450, scope: "personal" },
    { name: "Apothecary", color: "#8b6a95", budget: 120, scope: "personal" },
    { name: "Travel", color: "#7f98a8", budget: 150, scope: "personal" },
    { name: "Indulgences", color: "#c07a80", budget: 200, scope: "personal" },
    { name: "Studio Supplies", color: "#b48a5a", budget: 300, scope: "business" },
    { name: "Software & Tools", color: "#6f8f9a", budget: 80, scope: "business" },
    { name: "Marketing", color: "#a07fa8", budget: 100, scope: "business" },
  ];

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const now = () => new Date().toISOString();
  const COLLECTIONS = ["categories", "transactions", "appointments", "clients", "tasks", "ideas", "projects", "content", "partners", "metrics", "plans"];
  // a record's last change; older data without timestamps counts as oldest
  const stamp = (r) => r.updatedAt || r.createdAt || "";

  function blank() {
    return {
      version: 1,
      settings: { currency: "USD", ownerName: "", weekStart: 0 },
      // fixed ids so every device starts with the same default categories
      categories: DEFAULT_CATEGORIES.map((c, i) => ({ id: `default-${i}`, ...c })),
      transactions: [],
      appointments: [],
      clients: [],
      tasks: [],
      ideas: [], // the Cabinet: notes, images and links
      projects: [], // Workings: ideas being carried out, with milestones
      content: [], // the content calendar
      partners: [], // brand partnerships, affiliates, sources and collaborators
      metrics: [], // follower and engagement numbers, logged over time
      plans: [], // planned spending: occasions to pay for and shopping lists
      deleted: [], // tombstones { c: collection, id, at } so deletions sync too
    };
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return blank();
      return normalize(JSON.parse(raw));
    } catch (e) {
      console.warn("Could not read saved data; starting fresh.", e);
      return blank();
    }
  }

  function normalize(d) {
    const base = blank();
    if (!d || typeof d !== "object") return base;
    return {
      version: 1,
      settings: { ...base.settings, ...(d.settings || {}) },
      categories: Array.isArray(d.categories) ? d.categories : base.categories,
      transactions: Array.isArray(d.transactions) ? d.transactions : [],
      appointments: Array.isArray(d.appointments) ? d.appointments : [],
      clients: Array.isArray(d.clients) ? d.clients : [],
      tasks: Array.isArray(d.tasks) ? d.tasks : [],
      ideas: Array.isArray(d.ideas) ? d.ideas : [],
      projects: Array.isArray(d.projects) ? d.projects : [],
      content: Array.isArray(d.content) ? d.content : [],
      partners: Array.isArray(d.partners) ? d.partners : [],
      metrics: Array.isArray(d.metrics) ? d.metrics : [],
      plans: Array.isArray(d.plans) ? d.plans : [],
      deleted: Array.isArray(d.deleted) ? d.deleted : [],
    };
  }

  let data = load();
  const listeners = new Set();

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(data));
    } catch (e) {
      console.warn("Could not save data.", e);
    }
    listeners.forEach((fn) => fn(data));
  }

  /* the Familiar (familiar/) writes into this same storage; when it does while the Grimoire
     is open in another tab, fold its changes in rather than overwrite them on the next save */
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY || !e.newValue) return;
    try { mergeFrom(JSON.parse(e.newValue)); } catch (err) { console.warn("Could not merge a change from another tab.", err); }
  });

  /* generic collection helpers */
  function upsert(collection, record) {
    const list = data[collection];
    const at = now();
    if (record.id) {
      const i = list.findIndex((r) => r.id === record.id);
      if (i >= 0) list[i] = { ...list[i], ...record, updatedAt: at };
      else list.push({ ...record, updatedAt: at });
    } else {
      list.push({ ...record, id: uid(), createdAt: at, updatedAt: at });
    }
    save();
  }

  /* drop records (remembering them so other devices drop them too) and clear references to them */
  function dropRecords(collection, ids) {
    const gone = new Set(ids);
    if (!gone.size) return;
    const at = now();
    data[collection] = data[collection].filter((r) => !gone.has(r.id));
    gone.forEach((id) => data.deleted.push({ c: collection, id, at }));
    const unlink = (list, field) => list.forEach((r) => { if (gone.has(r[field])) { r[field] = ""; r.updatedAt = at; } });
    if (collection === "clients") ["appointments", "tasks", "transactions"].forEach((c) => unlink(data[c], "clientId"));
    if (collection === "categories") unlink(data.transactions, "categoryId");
    // a project's tasks, entries, ideas and posts outlive it, just unlinked
    if (collection === "projects") ["tasks", "transactions", "ideas", "content", "partners"].forEach((c) => unlink(data[c], "projectId"));
    if (collection === "partners") unlink(data.transactions, "partnerId");
    if (collection === "plans") unlink(data.transactions, "planId");
  }

  function remove(collection, id) {
    dropRecords(collection, [id]);
    save();
  }

  function removeWhere(collection, pred) {
    const ids = data[collection].filter(pred).map((r) => r.id);
    dropRecords(collection, ids);
    save();
    return ids.length;
  }

  function setSettings(patch) {
    Object.assign(data.settings, patch, { updatedAt: now() });
    save();
  }

  /* fold another copy of the data (e.g. from another device) into this one.
     Per record, the most recently changed version wins; deletions win over older edits. */
  function mergeFrom(remoteRaw) {
    const remote = normalize(remoteRaw);
    const before = JSON.stringify(data);

    const tombs = new Map();
    [...data.deleted, ...remote.deleted].forEach((t) => {
      const k = `${t.c}|${t.id}`;
      if (!tombs.has(k) || t.at > tombs.get(k).at) tombs.set(k, t);
    });

    COLLECTIONS.forEach((c) => {
      const byId = new Map(data[c].map((r) => [r.id, r]));
      remote[c].forEach((r) => {
        const mine = byId.get(r.id);
        if (!mine || stamp(r) > stamp(mine)) byId.set(r.id, r);
      });
      data[c] = [...byId.values()].filter((r) => {
        const t = tombs.get(`${c}|${r.id}`);
        return !t || stamp(r) > t.at;
      });
    });

    if ((remote.settings.updatedAt || "") > (data.settings.updatedAt || "")) data.settings = remote.settings;

    // keep deletions for six months; long enough for any device to catch up
    const cutoff = new Date(Date.now() - 183 * 864e5).toISOString();
    data.deleted = [...tombs.values()].filter((t) => t.at > cutoff);

    dedupeCategories();
    const changed = JSON.stringify(data) !== before;
    if (changed) save();
    return changed;
  }

  /* devices that started separately each made their own default categories; fold same-named ones together */
  function dedupeCategories() {
    const groups = {};
    data.categories.forEach((c) => (groups[`${c.scope}|${c.name.trim().toLowerCase()}`] ||= []).push(c));
    Object.values(groups).filter((g) => g.length > 1).forEach((g) => {
      // the same choice on every device: the smallest id survives, with the latest edits
      g.sort((a, b) => a.id.localeCompare(b.id));
      const keep = g[0];
      const newest = g.reduce((a, b) => (stamp(b) > stamp(a) ? b : a));
      Object.assign(keep, { ...newest, id: keep.id });
      const drop = new Set(g.slice(1).map((c) => c.id));
      const at = now();
      data.transactions.forEach((t) => { if (drop.has(t.categoryId)) { t.categoryId = keep.id; t.updatedAt = at; } });
      data.categories = data.categories.filter((c) => !drop.has(c.id));
      drop.forEach((id) => data.deleted.push({ c: "categories", id, at }));
    });
  }

  /* sample data, relative to today so it always looks current */
  function seedSample() {
    const today = new Date();
    const iso = (offset) => {
      const d = new Date(today);
      d.setDate(d.getDate() + offset);
      const pad = (n) => String(n).padStart(2, "0");
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    };
    const cat = (name) => (data.categories.find((c) => c.name === name) || {}).id || "";

    const clients = [
      { name: "Morgana Vale", email: "morgana@hollowmoon.co", phone: "555-0113", status: "active", rate: 85, notes: "Copper balayage, sensitive scalp. Prefers late afternoons and chamomile tea." },
      { name: "Elias Thorne", email: "elias@thornebooks.com", phone: "555-0147", status: "active", rate: 120, notes: "Brand shoot for his antiquarian bookshop. Loves candlelit sets." },
      { name: "Wren Ashcombe", email: "wren.ash@mail.com", phone: "555-0178", status: "lead", rate: 0, notes: "Asked about bridal styling for a Samhain wedding." },
      { name: "Ondine Blackwood", email: "ondine@blackwood.studio", phone: "", status: "past", rate: 95, notes: "Editorial work last spring. Send a holiday card." },
    ].map((c) => ({ ...c, id: uid(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }));
    data.clients.push(...clients);
    const [morgana, elias, wren] = clients;

    const tx = [
      { type: "income", amount: 340, date: iso(-12), description: "Color & cut", scope: "business", clientId: morgana.id },
      { type: "income", amount: 960, date: iso(-6), description: "Brand shoot, half day", scope: "business", clientId: elias.id },
      { type: "income", amount: 180, date: iso(-2), description: "Styling session", scope: "business", clientId: morgana.id },
      { type: "expense", amount: 1250, date: iso(-20), description: "Rent", scope: "personal", categoryId: cat("Hearth & Home") },
      { type: "expense", amount: 86.4, date: iso(-9), description: "Market haul", scope: "personal", categoryId: cat("Provisions") },
      { type: "expense", amount: 42.15, date: iso(-4), description: "Bakery & tea", scope: "personal", categoryId: cat("Provisions") },
      { type: "expense", amount: 38, date: iso(-7), description: "Herbal tinctures", scope: "personal", categoryId: cat("Apothecary") },
      { type: "expense", amount: 64, date: iso(-3), description: "Vintage tarot deck", scope: "personal", categoryId: cat("Indulgences") },
      { type: "expense", amount: 212.5, date: iso(-11), description: "Color stock & foils", scope: "business", categoryId: cat("Studio Supplies") },
      { type: "expense", amount: 29.99, date: iso(-15), description: "Booking software", scope: "business", categoryId: cat("Software & Tools") },
      { type: "expense", amount: 55, date: iso(-1), description: "Printed cards, wax seals", scope: "business", categoryId: cat("Marketing") },
    ].map((t) => ({ categoryId: "", clientId: "", ...t, id: uid(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }));
    data.transactions.push(...tx);

    const appts = [
      { title: "Root touch-up", date: iso(1), start: "15:00", end: "17:00", clientId: morgana.id, location: "Studio", notes: "" },
      { title: "Bridal consult", date: iso(3), start: "11:00", end: "12:00", clientId: wren.id, location: "Café Nocturne", notes: "Bring the lookbook." },
      { title: "Shoot: the reading room", date: iso(6), start: "18:30", end: "21:00", clientId: elias.id, location: "Thorne Books", notes: "Golden hour into candlelight." },
      { title: "Supply run", date: iso(2), start: "10:00", end: "11:00", clientId: "", location: "", notes: "" },
      { title: "Tea with the coven", date: iso(-1), start: "19:00", end: "21:00", clientId: "", location: "Home", notes: "" },
    ].map((a) => ({ ...a, id: uid(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }));
    data.appointments.push(...appts);

    const step = (title, done = false) => ({ id: uid(), title, done });
    const tasks = [
      { title: "Send Elias the shoot moodboard", due: iso(0), important: true, urgent: true, scope: "business", clientId: elias.id,
        subtasks: [step("Pull candlelit references", true), step("Pick three colour palettes", true), step("Export as PDF")] },
      { title: "Reorder foils & developer", due: iso(1), important: false, urgent: true, scope: "business", clientId: "" },
      { title: "Follow up with Wren about the Samhain date", due: iso(-1), important: true, urgent: true, scope: "business", clientId: wren.id },
      { title: "Return library books", due: iso(4), important: false, urgent: false, scope: "personal", clientId: "" },
      { title: "Update portfolio with autumn work", due: "", important: true, urgent: false, scope: "business", clientId: "",
        subtasks: [step("Choose ten best images"), step("Write short captions"), step("Upload to the site")] },
      { title: "Plan the winter price list", due: iso(12), important: true, urgent: false, scope: "business", clientId: "" },
      { title: "Repot the moonflower", due: "", important: false, urgent: false, scope: "personal", clientId: "" },
      { title: "Look into a second booking app", due: "", scope: "business", clientId: "" },
      { title: "Invoice Morgana for the styling session", due: iso(-2), important: true, urgent: true, scope: "business", clientId: morgana.id, done: true, doneAt: new Date().toISOString() },
    ].map((t) => ({ notes: "", done: false, doneAt: "", priority: "normal", subtasks: [], important: null, urgent: null, ...t, id: uid(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }));
    data.tasks.push(...tasks);

    const stamp = new Date().toISOString();
    const ideas = [
      { title: "Winter window display", text: "Dried hydrangeas, brass candlesticks, an open atlas.\nAsk the florist on Elm St about bundles.", shelf: "Salon", tags: ["seasonal", "decor"], ink: "gold", pinned: true },
      { title: "", text: "Offer a 'new moon refresh' gloss + trim, first week of each lunar cycle?", shelf: "Services", tags: ["pricing"], ink: "plum" },
      { title: "Colour reference", text: "Copper and smoke tones for autumn.", link: "https://en.wikipedia.org/wiki/Copper_(color)", shelf: "Moodboard", tags: ["colour"], ink: "rose" },
      { title: "App idea", text: "Client formula cards: keep each client's colour formulas with their history.", shelf: "App ideas", tags: [], ink: "" },
    ].map((x) => ({ link: "", imageId: "", imageW: 0, imageH: 0, imageGist: "", pinned: false, ...x, id: uid(), createdAt: stamp, updatedAt: stamp }));
    data.ideas.push(...ideas);

    // a working in progress, to show how projects, milestones and the content calendar fit together
    const projectId = uid();
    const ms = (title, offset, done = false) => ({ id: uid(), title, date: iso(offset), done });
    data.projects.push({
      id: projectId, name: "The Iris Wrap Dress", status: "working", ink: "plum",
      description: "Our first hero piece: an adjustable wrap dress in deadstock velvet, with iris embroidery at the hem. Made to order in five sizes.",
      start: iso(-14), target: iso(75), budget: 2000,
      milestones: [ms("Moodboard & sketches", -10, true), ms("Tech pack from the freelancer", 7), ms("First sample", 28), ms("Fit sessions with clients", 42), ms("Pre-order launch", 60), ms("First orders ship", 75)],
      createdAt: stamp, updatedAt: stamp,
    });
    const linked = (t) => ({ notes: "", done: false, doneAt: "", priority: "normal", subtasks: [], important: null, urgent: null, scope: "business", clientId: "", projectId, ...t, id: uid(), createdAt: stamp, updatedAt: stamp });
    data.tasks.push(
      linked({ title: "Post the tech pack brief on Pietra", due: iso(1), important: true, urgent: true }),
      linked({ title: "Order velvet swatches", due: iso(5), important: true, urgent: false }),
      linked({ title: "Ask three clients to be fit models", due: iso(20), important: true, urgent: false }),
    );
    const post = (title, offset, platform, format, status) => ({ id: uid(), title, date: iso(offset), time: "", platform, format, status, projectId, notes: "", link: "", createdAt: stamp, updatedAt: stamp });
    data.content.push(
      post("Sketchbook peek: the iris wrap", -3, "Instagram", "Carousel", "posted"),
      post("Velvet swatch reveal", 4, "TikTok", "Reel", "drafting"),
      post("Why every piece is adjustable", 11, "Instagram", "Reel", "idea"),
      post("Sample day, behind the scenes", 30, "Instagram", "Story", "idea"),
      post("Pre-orders open", 60, "Newsletter", "Email", "idea"),
      // weekly TikTok lives: three done (with their results) and the next one planned
      ...[[-21, 31, 140, 9, 220, 52], [-14, 44, 210, 14, 410, 58], [-7, 57, 260, 21, 650, 61], [7, 0, 0, 0, 0, 0]].map(([d, peak, viewers, followers, gifts, minutes]) => ({
        ...post("Sunday styling session", d, "TikTok", "Live", d < 0 ? "posted" : "scheduled"), time: "19:00", duration: 60, projectId: "",
        ...(d < 0 ? { liveMinutes: minutes, livePeak: peak, liveViewers: viewers, liveFollowers: followers, liveGifts: gifts, liveLikes: viewers * 9, liveComments: Math.round(viewers / 2) } : {}),
      })),
    );

    // planned spending: an occasion saved up for, and a household list
    const item = (name, est, qty = 1, need = true, done = false) => ({ id: uid(), name, est, qty, need, done, actual: done ? est * qty : null, boughtOn: done ? iso(-2) : "", txId: "" });
    data.plans.push(
      { id: uid(), kind: "occasion", name: "Rowan's wedding", date: iso(40), budget: 0, saved: 120, scope: "personal", categoryId: cat("Indulgences"), notes: "Black tie, in the city.",
        items: [item("Travel and hotel", 220), item("Outfit alterations", 60), item("Gift", 75), item("Hair and nails", 50, 1, false)], done: false, createdAt: stamp, updatedAt: stamp },
      { id: uid(), kind: "shopping", name: "Household restock", date: iso(9), budget: 150, saved: 0, scope: "personal", categoryId: cat("Hearth & Home"), notes: "",
        items: [item("Bath towels", 14, 4), item("Storage bins", 9, 3), item("Laundry detergent", 16, 1, true, true), item("Candles", 12, 2, false), item("Shower curtain", 18)], done: false, createdAt: stamp, updatedAt: stamp },
    );

    // ten weeks of numbers, logged weekly
    for (let w = 9; w >= 0; w--) {
      const d = iso(-7 * w - 1), k = 9 - w;
      data.metrics.push(
        { id: uid(), date: d, platform: "Instagram", period: "7", followers: 1180 + k * 23 + (k % 3) * 6, likes: 610 + ((k * 137) % 260), comments: 42 + ((k * 31) % 30), saves: 55 + ((k * 17) % 40), reach: 3200 + ((k * 421) % 1600), notes: "", createdAt: stamp, updatedAt: stamp },
        { id: uid(), date: d, platform: "TikTok", period: "7", followers: 310 + k * k * 4 + k * 11, likes: 900 + ((k * 389) % 1700) + k * 140, views: 7400 + ((k * 2311) % 9000) + k * 900, comments: 60 + ((k * 23) % 50), shares: 18 + ((k * 7) % 22), notes: k === 7 ? "the hair scarf reel took off" : "", createdAt: stamp, updatedAt: stamp },
      );
    }

    const rel = (r) => ({ contact: "", email: "", phone: "", website: "", handle: "", via: "", link: "", code: "", rate: "", offers: "", terms: "", followUp: "", nextStep: "", projectId: "", tags: [], notes: "", log: [], ...r, id: uid(), createdAt: stamp, updatedAt: stamp });
    data.partners.push(
      rel({ name: "Velvet & Vine Hair Goods", kind: "affiliate", stage: "active", via: "ShopMy", link: "https://example.com/velvet-vine?ref=3rdiris", code: "IRIS15", rate: "15% commission",
        offers: "Silk pillowcases, claw clips, hair oils", followUp: iso(12), nextStep: "Post the claw clip styling reel with the code",
        log: [{ id: uid(), date: iso(-20), text: "Applied through ShopMy" }, { id: uid(), date: iso(-14), text: "Approved; code IRIS15 issued" }] }),
      rel({ name: "Hollow Moon Apothecary", kind: "partnership", stage: "in-talks", contact: "Morgan (marketing)", email: "collabs@example.com", handle: "@hollowmoon",
        offers: "Scalp oils and scented candles", terms: "Proposed: 1 reel + 3 stories for product + $250", followUp: iso(-1), nextStep: "Send media kit and rates",
        log: [{ id: uid(), date: iso(-6), text: "Pitched a salon-day collab by email" }, { id: uid(), date: iso(-3), text: "They replied, interested; asked for rates" }] }),
      rel({ name: "Deadstock velvet supplier", kind: "source", stage: "wishlist", website: "https://example.com/fabric", offers: "Deadstock velvet and silk by the metre", terms: "No minimum; swatches $2 each",
        followUp: iso(2), nextStep: "Order swatches in plum, black and gold", projectId }),
      rel({ name: "Pattern maker (via Pietra)", kind: "source", stage: "applied", via: "Pietra freelancers", offers: "Tech packs, patterns, first samples",
        terms: "Brief posted; waiting on quotes", followUp: iso(3), nextStep: "Compare quotes; ask about size-inclusive grading", projectId,
        log: [{ id: uid(), date: iso(-1), text: "Posted the brief for the wrap dress" }] }),
      rel({ name: "Rowan Hale Photography", kind: "collaborator", stage: "wishlist", handle: "@rowanhale", offers: "Moody editorial portraits", nextStep: "Ask about a trade for the lookbook shoot", followUp: iso(9) }),
    );
    save();
  }

  window.Store = {
    get data() { return data; },
    uid,
    save,
    upsert,
    remove,
    removeWhere,
    setSettings,
    mergeFrom,
    seedSample,
    onChange: (fn) => listeners.add(fn),
    /* add many entries (and any new categories), and patch existing ones, with a single save */
    bulkAdd(transactions, categories = [], updates = []) {
      const at = now();
      data.categories.push(...categories.map((c) => ({ ...c, createdAt: at, updatedAt: at })));
      updates.forEach(({ id, fields }) => {
        const t = data.transactions.find((x) => x.id === id);
        if (t) Object.assign(t, fields, { updatedAt: at });
      });
      data.transactions.push(...transactions.map((t) => ({ categoryId: "", clientId: "", notes: "", ...t, id: uid(), createdAt: at, updatedAt: at })));
      save();
    },
    exportJSON: () => JSON.stringify(data, null, 2),
    importJSON(text) {
      const parsed = JSON.parse(text);
      if (!parsed || !Array.isArray(parsed.transactions)) throw new Error("Not a 3rd Iris backup");
      data = normalize(parsed);
      save();
    },
    reset() { data = blank(); save(); },
  };
})();
