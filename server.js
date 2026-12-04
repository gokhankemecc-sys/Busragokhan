// Anılarımız — tek sayfalık fotoğraf albümü + yönetim paneli
// Ek paket gerektirmez: sadece Node.js. Çalıştırmak için: node server.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const ROOT = __dirname;
const PUB = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data');
const UP = path.join(ROOT, 'uploads');
const PHOTOS = path.join(UP, 'photos');
const MUSIC = path.join(UP, 'music');
for (const d of [DATA, PHOTOS, MUSIC]) fs.mkdirSync(d, { recursive: true });

const CFG_FILE = path.join(DATA, 'config.json');
const DB_FILE = path.join(DATA, 'db.json');

function readJson(f, def) {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return def; }
}
function writeJson(f, obj) {
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, f);
}

let cfg = readJson(CFG_FILE, null);
if (!cfg) { cfg = { password: 'anilarimiz', port: 3131 }; writeJson(CFG_FILE, cfg); }

let db = readJson(DB_FILE, null);
if (!db) {
  db = {
    settings: { title: 'Bizim Hikâyemiz', subtitle: 'Birlikte biriktirdiğimiz küçük anlar', since: '' },
    photos: [],
    music: []
  };
  writeJson(DB_FILE, db);
}
const photoKey = p => (p.date || (p.createdAt || '').slice(0, 10)) + '|' + (p.createdAt || '');
const sortPhotos = list => list.sort((a, b) => photoKey(a) < photoKey(b) ? -1 : photoKey(a) > photoKey(b) ? 1 : 0);
// YouTube bağlantısından 11 karakterlik video kimliğini çıkarır
function youtubeId(input) {
  const s = String(input || '').trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  let u; try { u = new URL(s.startsWith('http') ? s : 'https://' + s); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  let id = null;
  if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = u.searchParams.get('v') || (/^\/(?:embed|shorts|live|v)\/([^/?#]+)/.exec(u.pathname) || [])[1];
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}
// Videonun adını alır; yerleştirmeye kapalı ya da silinmiş videolarda hata verir
async function youtubeInfo(id) {
  const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}`);
  if (r.status === 401 || r.status === 403) throw new Error('Bu video başka sitelerde oynatılmaya kapalı, başka bir video dene');
  if (!r.ok) throw new Error('Video bulunamadı (bağlantıyı kontrol et)');
  const j = await r.json();
  return { title: j.title || '', author: j.author_name || '' };
}
const saveDb = () => writeJson(DB_FILE, db);

const sessions = new Map(); // token -> expiry
const SESSION_MS = 1000 * 60 * 60 * 24 * 30;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg', '.wav': 'audio/wav', '.webm': 'audio/webm', '.flac': 'audio/flac'
};
const AUDIO_EXT = ['.mp3', '.m4a', '.aac', '.ogg', '.oga', '.wav', '.webm', '.flac'];

function send(res, code, body, type = 'application/json') {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(data);
}

function readBody(req, limit = 60 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new Error('Dosya çok büyük')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJsonBody(req) {
  const b = await readBody(req, 1024 * 1024);
  try { return JSON.parse(b.toString('utf8') || '{}'); } catch { return {}; }
}

function getToken(req) {
  const m = /(?:^|;\s*)sid=([a-f0-9]+)/.exec(req.headers.cookie || '');
  return m ? m[1] : null;
}
function isAuthed(req) {
  const t = getToken(req);
  if (!t || !sessions.has(t)) return false;
  if (sessions.get(t) < Date.now()) { sessions.delete(t); return false; }
  return true;
}
const hdr = (req, name) => { try { return decodeURIComponent(req.headers[name] || ''); } catch { return ''; } };
const newId = () => Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
const safeEq = (a, b) => {
  const A = Buffer.from(String(a)), B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
};

function serveFile(req, res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Bulunamadı', 'text/plain; charset=utf-8');
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      let start = m && m[1] ? parseInt(m[1], 10) : 0;
      let end = m && m[2] ? parseInt(m[2], 10) : st.size - 1;
      if (m && !m[1] && m[2]) { start = st.size - parseInt(m[2], 10); end = st.size - 1; }
      if (start >= st.size || end >= st.size || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end();
      }
      res.writeHead(206, {
        'Content-Type': type, 'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1
      });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
}

// Kök dizin dışına çıkmayı engeller
function within(base, rel) {
  const p = path.normalize(path.join(base, rel));
  return p.startsWith(base + path.sep) ? p : null;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    const p = decodeURIComponent(url.pathname);
    const M = req.method;

    // ---- Sayfalar ve dosyalar ----
    if (M === 'GET' && (p === '/' || p === '/index.html')) return serveFile(req, res, path.join(PUB, 'index.html'));
    if (M === 'GET' && (p === '/admin' || p === '/admin/')) return serveFile(req, res, path.join(PUB, 'admin.html'));
    if (M === 'GET' && !p.startsWith('/api/') && !p.startsWith('/uploads/')) {
      const f = within(PUB, p.slice(1)); if (f && fs.existsSync(f)) return serveFile(req, res, f);
    }
    if (M === 'GET' && p.startsWith('/uploads/')) {
      const f = within(UP, p.slice(9)); return f ? serveFile(req, res, f) : send(res, 404, {});
    }

    // ---- Herkese açık API ----
    if (M === 'GET' && p === '/api/data') return send(res, 200, db);
    if (M === 'GET' && p === '/api/me') return send(res, 200, { authed: isAuthed(req), needsSetup: false });

    if (M === 'POST' && p === '/api/login') {
      const { password } = await readJsonBody(req);
      if (!safeEq(password || '', cfg.password)) {
        await new Promise(r => setTimeout(r, 600));
        return send(res, 401, { error: 'Şifre yanlış' });
      }
      const t = crypto.randomBytes(24).toString('hex');
      sessions.set(t, Date.now() + SESSION_MS);
      res.setHeader('Set-Cookie', `sid=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}`);
      return send(res, 200, { ok: true });
    }
    if (M === 'POST' && p === '/api/logout') {
      sessions.delete(getToken(req));
      res.setHeader('Set-Cookie', 'sid=; Path=/; Max-Age=0');
      return send(res, 200, { ok: true });
    }

    // ---- Yönetim API (giriş gerekli) ----
    if (p.startsWith('/api/')) {
      if (!isAuthed(req)) return send(res, 401, { error: 'Giriş yapmalısın' });

      if (M === 'PUT' && p === '/api/settings') {
        const b = await readJsonBody(req);
        for (const k of ['title', 'subtitle', 'since']) if (typeof b[k] === 'string') db.settings[k] = b[k].slice(0, 300);
        if (typeof b.theme === 'string' && /^[a-z]{1,20}$/.test(b.theme)) db.settings.theme = b.theme;
        if (typeof b.bgColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(b.bgColor)) db.settings.bgColor = b.bgColor;
        saveDb(); return send(res, 200, db.settings);
      }

      if (M === 'PUT' && p === '/api/password') {
        const b = await readJsonBody(req);
        if (!safeEq(b.current || '', cfg.password)) return send(res, 400, { error: 'Mevcut şifre yanlış' });
        if (!b.next || String(b.next).length < 6) return send(res, 400, { error: 'Yeni şifre en az 6 karakter olmalı' });
        cfg.password = String(b.next); writeJson(CFG_FILE, cfg);
        return send(res, 200, { ok: true });
      }

      // Fotoğraf yükle: gövde = JPEG (tarayıcıda Instax oranına kırpılmış)
      if (M === 'POST' && p === '/api/photos') {
        const buf = await readBody(req, 25 * 1024 * 1024);
        if (buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8) return send(res, 400, { error: 'Geçersiz görsel' });
        const id = newId();
        fs.writeFileSync(path.join(PHOTOS, id + '.jpg'), buf);
        const photo = {
          id, file: `/uploads/photos/${id}.jpg`,
          caption: hdr(req, 'x-caption').slice(0, 500),
          date: hdr(req, 'x-date').slice(0, 20),
          format: hdr(req, 'x-format') === 'square' ? 'square' : (hdr(req, 'x-format') === 'wide' ? 'wide' : 'mini'),
          createdAt: new Date().toISOString()
        };
        db.photos.push(photo); sortPhotos(db.photos); saveDb();
        return send(res, 200, photo);
      }
      if (M === 'POST' && p === '/api/photos/order') {
        const { ids } = await readJsonBody(req);
        if (!Array.isArray(ids)) return send(res, 400, { error: 'ids gerekli' });
        const map = new Map(db.photos.map(x => [x.id, x]));
        const ordered = ids.map(i => map.get(i)).filter(Boolean);
        const rest = db.photos.filter(x => !ids.includes(x.id));
        db.photos = [...ordered, ...rest]; saveDb();
        return send(res, 200, { ok: true });
      }
      let m;
      if ((m = /^\/api\/photos\/([a-z0-9]+)$/.exec(p))) {
        const ph = db.photos.find(x => x.id === m[1]);
        if (!ph) return send(res, 404, { error: 'Fotoğraf yok' });
        if (M === 'PUT') {
          const b = await readJsonBody(req);
          if (typeof b.caption === 'string') ph.caption = b.caption.slice(0, 500);
          if (typeof b.date === 'string') ph.date = b.date.slice(0, 20);
          sortPhotos(db.photos); saveDb(); return send(res, 200, ph);
        }
        if (M === 'DELETE') {
          db.photos = db.photos.filter(x => x !== ph); saveDb();
          fs.rm(path.join(PHOTOS, ph.id + '.jpg'), { force: true }, () => {});
          return send(res, 200, { ok: true });
        }
      }

      // Müzik yükle: gövde = ses dosyası
      if (M === 'POST' && p === '/api/music') {
        const name = hdr(req, 'x-filename');
        const ext = path.extname(name).toLowerCase();
        if (!AUDIO_EXT.includes(ext)) return send(res, 400, { error: 'Desteklenen biçimler: ' + AUDIO_EXT.join(', ') });
        const buf = await readBody(req);
        const id = newId();
        fs.writeFileSync(path.join(MUSIC, id + ext), buf);
        const track = {
          id, file: `/uploads/music/${id}${ext}`,
          title: (hdr(req, 'x-title') || path.basename(name, ext)).slice(0, 200),
          createdAt: new Date().toISOString()
        };
        db.music.push(track); saveDb();
        return send(res, 200, track);
      }
      if (M === 'POST' && p === '/api/music/youtube') {
        const b = await readJsonBody(req);
        const yt = youtubeId(b.url);
        if (!yt) return send(res, 400, { error: 'Geçerli bir YouTube bağlantısı yapıştır' });
        let info;
        try { info = await youtubeInfo(yt); } catch (e) { return send(res, 400, { error: e.message }); }
        const title = (typeof b.title === 'string' && b.title.trim() ? b.title.trim() : info.title || 'YouTube şarkısı').slice(0, 200);
        const track = { id: newId(), type: 'youtube', yt, file: '', title, createdAt: new Date().toISOString() };
        db.music.push(track); saveDb();
        return send(res, 200, track);
      }
      if (M === 'POST' && p === '/api/music/order') {
        const { ids } = await readJsonBody(req);
        if (!Array.isArray(ids)) return send(res, 400, { error: 'ids gerekli' });
        const map = new Map(db.music.map(x => [x.id, x]));
        db.music = [...ids.map(i => map.get(i)).filter(Boolean), ...db.music.filter(x => !ids.includes(x.id))];
        saveDb(); return send(res, 200, { ok: true });
      }
      if ((m = /^\/api\/music\/([a-z0-9]+)$/.exec(p))) {
        const tr = db.music.find(x => x.id === m[1]);
        if (!tr) return send(res, 404, { error: 'Şarkı yok' });
        if (M === 'PUT') {
          const b = await readJsonBody(req);
          if (typeof b.title === 'string') tr.title = b.title.slice(0, 200);
          saveDb(); return send(res, 200, tr);
        }
        if (M === 'DELETE') {
          db.music = db.music.filter(x => x !== tr); saveDb();
          if (tr.file) fs.rm(path.join(ROOT, tr.file), { force: true }, () => {});
          return send(res, 200, { ok: true });
        }
      }
      return send(res, 404, { error: 'Bilinmeyen istek' });
    }

    send(res, 404, 'Bulunamadı', 'text/plain; charset=utf-8');
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 500, { error: e.message || 'Sunucu hatası' });
  }
});

const PORT = Number(process.env.PORT) || cfg.port || 3131;
server.listen(PORT, '0.0.0.0', () => {
  const ips = Object.values(os.networkInterfaces()).flat()
    .filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
  console.log('\n  ♥ Anılarımız çalışıyor');
  console.log(`  Bu bilgisayarda:   http://localhost:${PORT}`);
  console.log(`  Yönetim paneli:    http://localhost:${PORT}/admin`);
  for (const ip of ips) console.log(`  Telefondan (aynı Wi-Fi): http://${ip}:${PORT}`);
  if (cfg.password === 'anilarimiz') console.log('\n  ! Varsayılan şifre: anilarimiz  — panelden değiştirmeyi unutma.');
  console.log('');
});
