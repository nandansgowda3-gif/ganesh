// PESCE Assistant — shared server-backed version.
// Deliberately zero npm dependencies (just Node's built-in http/fs/crypto),
// so "npm install" always works instantly on any host, with nothing that can
// fail to install or go out of date.

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { URL } = require("url");

const ADMIN_USERNAME = process.env.ADMIN_USERNAME || "admin";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "admin123";
const PORT = process.env.PORT || 3000;

const DATA_DIR = path.join(__dirname, "data");
const STORE_PATH = path.join(DATA_DIR, "store.json");
const SEED_ENTRIES_PATH = path.join(DATA_DIR, "seed-entries.json");
const SEED_LOCATIONS_PATH = path.join(DATA_DIR, "seed-locations.json");
const PUBLIC_DIR = path.join(__dirname, "public");

// ---------- persistent store (a single JSON file on disk) ----------
// This is the one shared source of truth: every visitor's browser reads
// from and writes to this same file via the API below, so an admin's
// change is immediately visible to everyone else — unlike the old
// per-browser localStorage version.
function loadStore() {
  if (fs.existsSync(STORE_PATH)) {
    try {
      return JSON.parse(fs.readFileSync(STORE_PATH, "utf8"));
    } catch (err) {
      console.error("store.json is corrupt, re-seeding:", err.message);
    }
  }
  const seedEntries = JSON.parse(fs.readFileSync(SEED_ENTRIES_PATH, "utf8"));
  const seedLocations = JSON.parse(fs.readFileSync(SEED_LOCATIONS_PATH, "utf8"));
  const fresh = {
    entries: seedEntries,
    requests: [],
    accounts: [],
    locations: seedLocations,
    posters: [],
    orgName: "PESCE",
    orgType: "college",
  };
  saveStore(fresh);
  return fresh;
}

function saveStore(storeToSave) {
  const tmpPath = STORE_PATH + ".tmp";
  fs.writeFileSync(tmpPath, JSON.stringify(storeToSave, null, 2));
  fs.renameSync(tmpPath, STORE_PATH);
}

let store = loadStore();

// ---------- minimal admin session tokens (in-memory) ----------
const adminTokens = new Map();
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

function issueAdminToken() {
  const token = crypto.randomBytes(24).toString("hex");
  adminTokens.set(token, Date.now() + TOKEN_TTL_MS);
  return token;
}

function getBearerToken(req) {
  const header = req.headers["authorization"] || "";
  return header.startsWith("Bearer ") ? header.slice(7) : null;
}

function isAdminAuthed(req) {
  const token = getBearerToken(req);
  const expiry = token && adminTokens.get(token);
  return !!(expiry && expiry >= Date.now());
}

setInterval(() => {
  const now = Date.now();
  for (const [token, expiry] of adminTokens) {
    if (expiry < now) adminTokens.delete(token);
  }
}, 60 * 60 * 1000);

// ---------- tiny request helpers (no framework) ----------
function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
  });
  res.end(text);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 15 * 1024 * 1024) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

function serveStatic(req, res, pathname) {
  let filePath = pathname === "/" ? "/index.html" : pathname;
  filePath = path.normalize(filePath).replace(/^(\.\.[/\\])+/, "");
  const fullPath = path.join(PUBLIC_DIR, filePath);
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  fs.readFile(fullPath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      return res.end("Not found");
    }
    const ext = path.extname(fullPath);
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
    res.end(data);
  });
}

// ---------- routes ----------
const routes = [];

function route(method, pattern, handler) {
  const paramNames = [];
  const regexStr = pattern.replace(/:([a-zA-Z0-9_]+)/g, (_, name) => {
    paramNames.push(name);
    return "([^/]+)";
  });
  routes.push({ method, regex: new RegExp(`^${regexStr}$`), paramNames, handler });
}

function requireAdmin(req, res) {
  if (!isAdminAuthed(req)) {
    sendJson(res, 401, { error: "Admin session expired or missing. Please log in again." });
    return false;
  }
  return true;
}

// ---- public read ----
route("GET", "/api/state", (req, res) => {
  sendJson(res, 200, {
    entries: store.entries,
    locations: store.locations,
    posters: store.posters,
    orgName: store.orgName,
    orgType: store.orgType,
  });
});

// ---- login ----
route("POST", "/api/login/admin", async (req, res) => {
  const { username, password } = await readJsonBody(req);
  if (username === ADMIN_USERNAME && password === ADMIN_PASSWORD) {
    return sendJson(res, 200, { token: issueAdminToken() });
  }
  sendJson(res, 401, { error: "Incorrect username or password." });
});

route("POST", "/api/login/user", async (req, res) => {
  const { username, password } = await readJsonBody(req);
  const account = store.accounts.find(
    (a) => a.username.toLowerCase() === String(username || "").toLowerCase() && a.password === password
  );
  if (!account) return sendJson(res, 401, { error: "Incorrect username or password." });
  sendJson(res, 200, { name: account.name, role: account.role, locationId: account.locationId || null });
});

// ---- account requests ----
route("POST", "/api/requests", async (req, res) => {
  const { name, username, role, message } = await readJsonBody(req);
  if (!name || !username) return sendJson(res, 400, { error: "Name and username are required." });
  const taken =
    store.accounts.some((a) => a.username.toLowerCase() === username.toLowerCase()) ||
    store.requests.some((r) => r.username.toLowerCase() === username.toLowerCase() && r.status !== "denied");
  if (taken) return sendJson(res, 409, { error: "That username is already requested or in use." });
  store.requests.push({
    id: `req-${Date.now()}`,
    name,
    username,
    role: role || "student",
    message: message || "",
    status: "pending",
  });
  saveStore(store);
  sendJson(res, 200, { ok: true });
});

route("GET", "/api/requests/:username/status", (req, res, params) => {
  const username = params.username.toLowerCase();
  if (store.accounts.some((a) => a.username.toLowerCase() === username)) {
    return sendJson(res, 200, { status: "has-account" });
  }
  const match = store.requests.find((r) => r.username.toLowerCase() === username);
  if (!match) return sendJson(res, 200, { status: "unknown" });
  sendJson(res, 200, { status: match.status, role: match.role, name: match.name });
});

route("POST", "/api/requests/:username/set-password", async (req, res, params) => {
  const username = params.username.toLowerCase();
  const { password } = await readJsonBody(req);
  if (!password || password.length < 4) return sendJson(res, 400, { error: "Password must be at least 4 characters." });
  const match = store.requests.find((r) => r.username.toLowerCase() === username && r.status === "approved");
  if (!match) return sendJson(res, 404, { error: "No approved request found for that username." });
  store.accounts.push({ username: match.username, password, role: match.role, name: match.name });
  store.requests = store.requests.filter((r) => r.id !== match.id);
  saveStore(store);
  sendJson(res, 200, { ok: true });
});

// ---- admin: requests & accounts ----
route("GET", "/api/admin/requests", (req, res) => {
  if (!requireAdmin(req, res)) return;
  sendJson(res, 200, { requests: store.requests, accounts: store.accounts });
});

route("POST", "/api/admin/requests/:id/approve", (req, res, params) => {
  if (!requireAdmin(req, res)) return;
  const match = store.requests.find((r) => r.id === params.id);
  if (!match) return sendJson(res, 404, { error: "Request not found." });
  match.status = "approved";
  saveStore(store);
  sendJson(res, 200, { ok: true });
});

route("POST", "/api/admin/requests/:id/deny", (req, res, params) => {
  if (!requireAdmin(req, res)) return;
  const match = store.requests.find((r) => r.id === params.id);
  if (!match) return sendJson(res, 404, { error: "Request not found." });
  match.status = "denied";
  saveStore(store);
  sendJson(res, 200, { ok: true });
});

route("POST", "/api/admin/accounts", async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const { name, username, password, role, locationId } = await readJsonBody(req);
  if (!name || !username || !password) return sendJson(res, 400, { error: "Name, username and password are required." });
  const taken = store.accounts.some((a) => a.username.toLowerCase() === username.toLowerCase());
  if (taken) return sendJson(res, 409, { error: "That username is already in use." });
  store.accounts.push({ name, username, password, role: role || "student", locationId: locationId || null });
  saveStore(store);
  sendJson(res, 200, { ok: true });
});

route("DELETE", "/api/admin/accounts/:username", (req, res, params) => {
  if (!requireAdmin(req, res)) return;
  const username = params.username.toLowerCase();
  store.accounts = store.accounts.filter((a) => a.username.toLowerCase() !== username);
  saveStore(store);
  sendJson(res, 200, { ok: true });
});

// ---- admin: knowledge base entries ----
route("POST", "/api/admin/entries", async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const entry = await readJsonBody(req);
  if (!entry.title || !entry.content) return sendJson(res, 400, { error: "Title and content are required." });
  entry.id = `entry-${Date.now()}`;
  store.entries.unshift(entry);
  saveStore(store);
  sendJson(res, 200, { ok: true, entry });
});

route("DELETE", "/api/admin/entries/:id", (req, res, params) => {
  if (!requireAdmin(req, res)) return;
  store.entries = store.entries.filter((e) => e.id !== params.id);
  saveStore(store);
  sendJson(res, 200, { ok: true });
});

// ---- admin: locations ----
route("POST", "/api/admin/locations", async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const { name, address, lat, lng } = await readJsonBody(req);
  if (!name || typeof lat !== "number" || typeof lng !== "number") {
    return sendJson(res, 400, { error: "Name, lat and lng are required." });
  }
  const location = { id: `loc-${Date.now()}`, name, address: address || "", lat, lng };
  store.locations.push(location);
  saveStore(store);
  sendJson(res, 200, { ok: true, location });
});

route("DELETE", "/api/admin/locations/:id", (req, res, params) => {
  if (!requireAdmin(req, res)) return;
  store.locations = store.locations.filter((l) => l.id !== params.id);
  store.entries.forEach((entry) => { if (entry.locationId === params.id) entry.locationId = null; });
  saveStore(store);
  sendJson(res, 200, { ok: true });
});

// ---- admin: posters ----
route("POST", "/api/admin/posters", async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const { title, imageData, imageType } = await readJsonBody(req);
  if (!imageData) return sendJson(res, 400, { error: "An image is required." });
  const poster = { id: `poster-${Date.now()}`, title: title || "", imageData, imageType: imageType || "image/jpeg", createdAt: new Date().toISOString() };
  store.posters.unshift(poster);
  saveStore(store);
  sendJson(res, 200, { ok: true, poster });
});

route("DELETE", "/api/admin/posters/:id", (req, res, params) => {
  if (!requireAdmin(req, res)) return;
  store.posters = store.posters.filter((p) => p.id !== params.id);
  saveStore(store);
  sendJson(res, 200, { ok: true });
});

// ---- admin: organization branding ----
route("POST", "/api/admin/org", async (req, res) => {
  if (!requireAdmin(req, res)) return;
  const { orgName, orgType } = await readJsonBody(req);
  if (orgName) store.orgName = orgName;
  if (orgType) store.orgType = orgType;
  saveStore(store);
  sendJson(res, 200, { ok: true });
});

// ---------- server ----------
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const pathname = url.pathname;

    for (const r of routes) {
      if (r.method !== req.method) continue;
      const match = pathname.match(r.regex);
      if (!match) continue;
      const params = {};
      r.paramNames.forEach((name, i) => { params[name] = decodeURIComponent(match[i + 1]); });
      await r.handler(req, res, params);
      return;
    }

    if (pathname.startsWith("/api/")) {
      return sendJson(res, 404, { error: "Not found" });
    }
    serveStatic(req, res, pathname);
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: "Internal server error" });
  }
});

server.listen(PORT, () => {
  console.log(`College Assistant server running on port ${PORT}`);
});
