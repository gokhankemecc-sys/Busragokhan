// Anılarımız — Cloudflare sürümü (Workers / Pages Functions)
// Veriler Cloudflare KV'de tutulur. Bağlantı adı (binding): ANILAR
//   db         -> { settings, photos, music }
//   auth       -> { hash, salt, secret }   (şifre PBKDF2 ile saklanır)
//   f:<yol>    -> fotoğraf / müzik dosyası (metadata: { type })

const AUDIO = { '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.wav': 'audio/wav', '.webm': 'audio/webm', '.flac': 'audio/flac' };
const MAX_FILE = 25 * 1024 * 1024; // KV değer sınırı
const SESSION_S = 60 * 60 * 24 * 30;
const DEFAULT_DB = { settings: { title: 'Bizim Hikâyemiz', subtitle: 'Birlikte biriktirdiğimiz küçük anlar', since: '' }, photos: [], music: [] };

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
const enc = new TextEncoder();
const json = (obj, status = 200, headers = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const randHex = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const newId = () => Date.now().toString(36) + randHex(3);
const hdr = (req, n) => { try { return decodeURIComponent(req.headers.get(n) || ''); } catch { return ''; } };
function safeEq(a, b) {
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function pbkdf2(password, salt) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode(salt), iterations: 10000, hash: 'SHA-256' }, key, 256));
}
async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}

const getDb = async env => (await env.ANILAR.get('db', 'json')) || structuredClone(DEFAULT_DB);
const putDb = (env, db) => env.ANILAR.put('db', JSON.stringify(db));
const getAuth = env => env.ANILAR.get('auth', 'json');

async function setPassword(env, pw) {
  const salt = randHex(16);
  // Yeni secret: şifre değişince eski oturumlar düşer
  await env.ANILAR.put('auth', JSON.stringify({ salt, hash: await pbkdf2(pw, salt), secret: randHex(32) }));
}
async function checkPassword(env, pw) {
  const a = await getAuth(env);
  return !!a && safeEq(await pbkdf2(pw, a.salt), a.hash);
}
async function makeCookie(env) {
  const a = await getAuth(env);
  const exp = Math.floor(Date.now() / 1000) + SESSION_S;
  const tok = `${exp}.${await hmac(a.secret, String(exp))}`;
  return `sid=${tok}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${SESSION_S}`;
}
async function isAuthed(req, env) {
  const m = /(?:^|;\s*)sid=(\d+)\.([a-f0-9]+)/.exec(req.headers.get('Cookie') || '');
  if (!m || Number(m[1]) < Date.now() / 1000) return false;
  const a = await getAuth(env);
  return !!a && safeEq(await hmac(a.secret, m[1]), m[2]);
}

async function serveFile(req, env, path) {
  const { value, metadata } = await env.ANILAR.getWithMetadata('f:' + path, 'arrayBuffer');
  if (!value) return new Response('Bulunamadı', { status: 404 });
  const type = (metadata && metadata.type) || 'application/octet-stream';
  const base = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=31536000, immutable' };
  const size = value.byteLength;
  const range = req.headers.get('Range');
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    let start = m && m[1] ? +m[1] : 0, end = m && m[2] ? +m[2] : size - 1;
    if (m && !m[1] && m[2]) { start = size - +m[2]; end = size - 1; }
    end = Math.min(end, size - 1);
    if (start >= size || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    return new Response(value.slice(start, end + 1), { status: 206, headers: { ...base, 'Content-Range': `bytes ${start}-${end}/${size}` } });
  }
  return new Response(value, { headers: base });
}

async function readLimited(req) {
  const len = Number(req.headers.get('Content-Length') || 0);
  if (len > MAX_FILE) throw new Error('Dosya çok büyük (en fazla 25 MB)');
  const buf = await req.arrayBuffer();
  if (buf.byteLength > MAX_FILE) throw new Error('Dosya çok büyük (en fazla 25 MB)');
  return buf;
}

export async function handle(req, env) {
  if (!env.ANILAR) return json({ error: 'Cloudflare KV bağlantısı (ANILAR) ayarlanmamış' }, 500);
  try {
    const url = new URL(req.url);
    const p = decodeURIComponent(url.pathname);
    const M = req.method;
    let m;

    if (M === 'GET' && (m = /^\/uploads\/((?:photos|music)\/[a-z0-9]+\.[a-z0-9]+)$/.exec(p))) return serveFile(req, env, m[1]);

    if (M === 'GET' && p === '/api/data') return json(await getDb(env));
    if (M === 'GET' && p === '/api/me') {
      return json({ authed: await isAuthed(req, env), needsSetup: !(await getAuth(env)) });
    }
    // İlk kurulum: henüz şifre yoksa ilk giren şifreyi belirler
    if (M === 'POST' && p === '/api/setup') {
      if (await getAuth(env)) return json({ error: 'Şifre zaten belirlenmiş' }, 400);
      const { password } = await req.json().catch(() => ({}));
      if (!password || String(password).length < 6) return json({ error: 'Şifre en az 6 karakter olmalı' }, 400);
      await setPassword(env, String(password));
      return json({ ok: true }, 200, { 'Set-Cookie': await makeCookie(env) });
    }
    if (M === 'POST' && p === '/api/login') {
      const { password } = await req.json().catch(() => ({}));
      if (!(await checkPassword(env, String(password || '')))) {
        await new Promise(r => setTimeout(r, 600));
        return json({ error: 'Şifre yanlış' }, 401);
      }
      return json({ ok: true }, 200, { 'Set-Cookie': await makeCookie(env) });
    }
    if (M === 'POST' && p === '/api/logout') return json({ ok: true }, 200, { 'Set-Cookie': 'sid=; Path=/; Max-Age=0; Secure' });

    if (!p.startsWith('/api/')) return new Response('Bulunamadı', { status: 404 });
    if (!(await isAuthed(req, env))) return json({ error: 'Giriş yapmalısın' }, 401);

    if (M === 'PUT' && p === '/api/settings') {
      const b = await req.json().catch(() => ({}));
      const db = await getDb(env);
      for (const k of ['title', 'subtitle', 'since']) if (typeof b[k] === 'string') db.settings[k] = b[k].slice(0, 300);
      if (typeof b.theme === 'string' && /^[a-z]{1,20}$/.test(b.theme)) db.settings.theme = b.theme;
      if (typeof b.bgColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(b.bgColor)) db.settings.bgColor = b.bgColor;
      await putDb(env, db); return json(db.settings);
    }
    if (M === 'PUT' && p === '/api/password') {
      const b = await req.json().catch(() => ({}));
      if (!(await checkPassword(env, String(b.current || '')))) return json({ error: 'Mevcut şifre yanlış' }, 400);
      if (!b.next || String(b.next).length < 6) return json({ error: 'Yeni şifre en az 6 karakter olmalı' }, 400);
      await setPassword(env, String(b.next));
      return json({ ok: true }, 200, { 'Set-Cookie': await makeCookie(env) });
    }

    if (M === 'POST' && p === '/api/photos') {
      const buf = await readLimited(req);
      const u8 = new Uint8Array(buf, 0, 2);
      if (buf.byteLength < 4 || u8[0] !== 0xFF || u8[1] !== 0xD8) return json({ error: 'Geçersiz görsel' }, 400);
      const id = newId();
      await env.ANILAR.put(`f:photos/${id}.jpg`, buf, { metadata: { type: 'image/jpeg' } });
      const f = hdr(req, 'x-format');
      const photo = {
        id, file: `/uploads/photos/${id}.jpg`,
        caption: hdr(req, 'x-caption').slice(0, 500), date: hdr(req, 'x-date').slice(0, 20),
        format: ['square', 'wide'].includes(f) ? f : 'mini', createdAt: new Date().toISOString()
      };
      const db = await getDb(env); db.photos.push(photo); sortPhotos(db.photos); await putDb(env, db);
      return json(photo);
    }
    if (M === 'POST' && (m = /^\/api\/(photos|music)\/order$/.exec(p))) {
      const { ids } = await req.json().catch(() => ({}));
      if (!Array.isArray(ids)) return json({ error: 'ids gerekli' }, 400);
      const db = await getDb(env), list = db[m[1]];
      const map = new Map(list.map(x => [x.id, x]));
      db[m[1]] = [...ids.map(i => map.get(i)).filter(Boolean), ...list.filter(x => !ids.includes(x.id))];
      await putDb(env, db); return json({ ok: true });
    }
    if ((m = /^\/api\/photos\/([a-z0-9]+)$/.exec(p))) {
      const db = await getDb(env), ph = db.photos.find(x => x.id === m[1]);
      if (!ph) return json({ error: 'Fotoğraf yok' }, 404);
      if (M === 'PUT') {
        const b = await req.json().catch(() => ({}));
        if (typeof b.caption === 'string') ph.caption = b.caption.slice(0, 500);
        if (typeof b.date === 'string') ph.date = b.date.slice(0, 20);
        sortPhotos(db.photos); await putDb(env, db); return json(ph);
      }
      if (M === 'DELETE') {
        db.photos = db.photos.filter(x => x !== ph); await putDb(env, db);
        await env.ANILAR.delete(`f:photos/${ph.id}.jpg`);
        return json({ ok: true });
      }
    }

    if (M === 'POST' && p === '/api/music') {
      const name = hdr(req, 'x-filename');
      const ext = (/\.[a-z0-9]+$/i.exec(name) || [''])[0].toLowerCase();
      if (!AUDIO[ext]) return json({ error: 'Desteklenen biçimler: ' + Object.keys(AUDIO).join(', ') }, 400);
      const buf = await readLimited(req);
      const id = newId();
      await env.ANILAR.put(`f:music/${id}${ext}`, buf, { metadata: { type: AUDIO[ext] } });
      const track = { id, file: `/uploads/music/${id}${ext}`, title: (hdr(req, 'x-title') || name.slice(0, -ext.length)).slice(0, 200), createdAt: new Date().toISOString() };
      const db = await getDb(env); db.music.push(track); await putDb(env, db);
      return json(track);
    }
    if (M === 'POST' && p === '/api/music/youtube') {
      const b = await req.json().catch(() => ({}));
      const yt = youtubeId(b.url);
      if (!yt) return json({ error: 'Geçerli bir YouTube bağlantısı yapıştır' }, 400);
      const info = await youtubeInfo(yt);
      const title = (typeof b.title === 'string' && b.title.trim() ? b.title.trim() : info.title || 'YouTube şarkısı').slice(0, 200);
      const track = { id: newId(), type: 'youtube', yt, file: '', title, createdAt: new Date().toISOString() };
      const db = await getDb(env); db.music.push(track); await putDb(env, db);
      return json(track);
    }
    if ((m = /^\/api\/music\/([a-z0-9]+)$/.exec(p))) {
      const db = await getDb(env), tr = db.music.find(x => x.id === m[1]);
      if (!tr) return json({ error: 'Şarkı yok' }, 404);
      if (M === 'PUT') {
        const b = await req.json().catch(() => ({}));
        if (typeof b.title === 'string') tr.title = b.title.slice(0, 200);
        await putDb(env, db); return json(tr);
      }
      if (M === 'DELETE') {
        db.music = db.music.filter(x => x !== tr); await putDb(env, db);
        if (tr.file) await env.ANILAR.delete('f:' + tr.file.replace('/uploads/', ''));
        return json({ ok: true });
      }
    }
    return json({ error: 'Bilinmeyen istek' }, 404);
  } catch (e) {
    return json({ error: e.message || 'Sunucu hatası' }, 500);
  }
}
