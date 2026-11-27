// tv-web: lightweight web player backend for Mirakurun.
// Serves the player page and transcodes a Mirakurun service stream
// (MPEG-2 TS) to H.264/AAC TS in real time with ffmpeg + Quick Sync,
// because browsers cannot decode MPEG-2.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const PORT = 40773;
const MIRAKURUN = process.env.TVWEB_MIRAKURUN || 'http://127.0.0.1:40772';
// Default: an "ffmpeg" folder next to this app's folder (../ffmpeg/ffmpeg.exe).
// Override with the TVWEB_FFMPEG environment variable when needed.
const FFMPEG = process.env.TVWEB_FFMPEG || path.join(__dirname, '..', 'ffmpeg', 'ffmpeg.exe');
const DIR = __dirname;

function serveFile(res, file, type) {
  fs.readFile(path.join(DIR, file), (err, data) => {
    if (err) { res.writeHead(500); res.end('read error'); return; }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

function proxyJson(res, upstreamPath) {
  http.get(MIRAKURUN + upstreamPath, (up) => {
    res.writeHead(up.statusCode || 502, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' });
    up.pipe(res);
  }).on('error', () => { res.writeHead(502); res.end('{"error":"mirakurun unreachable"}'); });
}

// --- EPG (program guide) ---
// Mirakurun's /api/programs returns every program for every service
// (~13 MB), so it is fetched at most once per 5 minutes and trimmed
// down to the fields the player needs.
let epgCache = { at: 0, programs: [] };

function loadPrograms() {
  const now = Date.now();
  if (now - epgCache.at < 5 * 60 * 1000 && epgCache.programs.length) {
    return Promise.resolve(epgCache.programs);
  }
  return new Promise((resolve) => {
    http.get(MIRAKURUN + '/api/programs', (up) => {
      const chunks = [];
      up.on('data', (c) => chunks.push(c));
      up.on('end', () => {
        try {
          const raw = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          const slim = raw.map((p) => ({
            sid: String(p.networkId * 100000 + p.serviceId),
            startAt: p.startAt,
            duration: p.duration,
            name: p.name || '',
            description: p.description || ''
          })).sort((a, b) => a.startAt - b.startAt);
          epgCache = { at: Date.now(), programs: slim };
          resolve(slim);
        } catch (e) { resolve(epgCache.programs); }
      });
    }).on('error', () => resolve(epgCache.programs));
  });
}

async function guideJson(res) {
  const programs = await loadPrograms();
  const now = Date.now();
  const byService = {};
  for (const p of programs) {
    if (p.startAt + p.duration <= now) continue;
    const g = byService[p.sid] || (byService[p.sid] = { now: null, next: null });
    if (!g.now) g.now = { name: p.name, startAt: p.startAt, duration: p.duration };
    else if (!g.next) g.next = { name: p.name, startAt: p.startAt, duration: p.duration };
    // programs are sorted, so the first two future entries are now/next
  }
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' });
  res.end(JSON.stringify(byService));
}

async function epgJson(res, sid) {
  const programs = await loadPrograms();
  const now = Date.now();
  const list = programs
    .filter((p) => p.sid === sid && p.startAt + p.duration > now)
    .slice(0, 4)
    .map((p) => ({
      name: p.name, startAt: p.startAt, duration: p.duration,
      description: p.description.slice(0, 300)
    }));
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' });
  res.end(JSON.stringify(list));
}

// --- Kodi support ---
// Kodi (IPTV Simple Client) cannot send Mirakurun's priority header, so
// it plays through this proxy instead: the same shared priority counter
// as the web player, with the raw TS passed through untranscoded. The
// playlist route generates an M3U whose entries point at the proxy, so
// the last playback started — web or Kodi — always wins the tuner.
function kodiStream(req, res, type, channel) {
  const upstream = MIRAKURUN + '/api/channels/' + type + '/' + channel + '/stream';
  proxyTs(req, res, upstream);
}

function kodiServiceStream(req, res, id) {
  proxyTs(req, res, MIRAKURUN + '/api/services/' + id + '/stream');
}

function proxyTs(req, res, upstream) {
  const upReq = http.get(upstream, { headers: { 'X-Mirakurun-Priority': String(nextPriority()) } }, (up) => {
    res.writeHead(up.statusCode || 502, { 'Content-Type': 'video/mp2t', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive' });
    up.pipe(res);
  });
  upReq.on('error', () => { try { res.writeHead(502); res.end(); } catch (e) {} });
  res.on('close', () => { try { upReq.destroy(); } catch (e) {} });
}

function playlist(req, res) {
  http.get(MIRAKURUN + '/api/channels', (up) => {
    const chunks = [];
    up.on('data', (c) => chunks.push(c));
    up.on('end', () => {
      try {
        const channels = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const host = req.headers.host || 'localhost';
        // url-tvg points Kodi at the XMLTV guide (proxied below); its
        // channel ids are Mirakurun service ids, matching the tvg-id of
        // each entry. One entry per service, like Mirakurun's own list.
        let out = '#EXTM3U url-tvg="http://' + host + '/api/iptv/xmltv"\n';
        for (const ch of channels) {
          if (!ch.services || !ch.services.length) continue;
          for (const svc of ch.services) {
            out += '#EXTINF:-1 tvg-id="' + svc.id + '" tvg-name="' + svc.name + '" group-title="' + ch.type + '",' + svc.name + '\n';
            out += 'http://' + host + '/kodi/' + svc.id + '/stream\n';
          }
        }
        res.writeHead(200, { 'Content-Type': 'application/x-mpegurl', 'Cache-Control': 'no-cache' });
        res.end(out);
      } catch (e) { res.writeHead(502); res.end(); }
    });
  }).on('error', () => { res.writeHead(502); res.end(); });
}

// Single-tuner policy: the newest playback wins.
// There is only one tuner, so two different channels can never play at once.
// When a new stream starts, any active stream for a DIFFERENT service is
// stopped (this also frees the tuner from a forgotten tab). Streams for the
// SAME service are left alone — Mirakurun shares the tuner for those.
// Each new request also gets a higher X-Mirakurun-Priority so it preempts
// older direct clients (e.g. Kodi at priority 0) instead of queueing.
const activeStreams = new Map(); // serviceId -> Set of { ff, res }
let priorityCounter = 1;

// One shared counter for every viewing path (web player and the Kodi
// proxy below), so whichever playback starts last always wins the tuner.
function nextPriority() {
  const p = priorityCounter;
  priorityCounter = priorityCounter >= 900 ? 1 : priorityCounter + 1;
  return p;
}

function streamService(res, id) {
  for (const [otherId, set] of activeStreams) {
    if (otherId === id) continue;
    for (const entry of Array.from(set)) {
      try { entry.ff.kill('SIGKILL'); } catch (e) {}
      try { entry.res.end(); } catch (e) {}
    }
    activeStreams.delete(otherId);
  }
  const priority = nextPriority();
  const src = MIRAKURUN + '/api/services/' + id + '/stream';
  const args = [
    '-hide_banner', '-loglevel', 'error',
    '-headers', 'X-Mirakurun-Priority: ' + priority,
    '-fflags', 'nobuffer', '-probesize', '300000', '-analyzeduration', '300000',
    '-i', src,
    '-map', '0:v:0', '-map', '0:a:0',
    '-vf', 'yadif',
    '-c:v', 'h264_qsv', '-b:v', '6000k', '-maxrate', '8000k', '-bufsize', '4000k',
    '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
    '-f', 'mpegts', 'pipe:1'
  ];
  const ff = spawn(FFMPEG, args, { windowsHide: true });
  const entry = { ff, res };
  if (!activeStreams.has(id)) activeStreams.set(id, new Set());
  activeStreams.get(id).add(entry);
  const forget = () => {
    const set = activeStreams.get(id);
    if (set) { set.delete(entry); if (set.size === 0) activeStreams.delete(id); }
  };
  res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive' });
  ff.stdout.pipe(res);
  ff.stderr.on('data', (d) => process.stderr.write('[ffmpeg ' + id + '] ' + d));
  const stop = () => { try { ff.kill('SIGKILL'); } catch (e) {} };
  res.on('close', () => { stop(); forget(); });
  ff.on('error', () => { forget(); try { res.end(); } catch (e) {} });
  ff.on('close', () => { forget(); try { res.end(); } catch (e) {} });
}

const server = http.createServer((req, res) => {
  let pathname;
  try { pathname = new URL(req.url, 'http://localhost').pathname; }
  catch (e) { res.writeHead(400); res.end(); return; }

  if (pathname === '/') serveFile(res, 'index.html', 'text/html; charset=utf-8');
  else if (pathname === '/mpegts.js') serveFile(res, 'mpegts.js', 'application/javascript');
  else if (pathname === '/manifest.webmanifest') serveFile(res, 'manifest.webmanifest', 'application/manifest+json');
  else if (pathname === '/sw.js') serveFile(res, 'sw.js', 'application/javascript');
  else if (pathname === '/icon-192.png') serveFile(res, 'icon-192.png', 'image/png');
  else if (pathname === '/icon-512.png') serveFile(res, 'icon-512.png', 'image/png');
  else if (pathname === '/api/channels') proxyJson(res, '/api/channels');
  else if (pathname === '/api/guide') guideJson(res);
  else if (pathname.startsWith('/api/epg/')) {
    const id = pathname.slice('/api/epg/'.length);
    if (!/^\d+$/.test(id)) { res.writeHead(400); res.end('bad service id'); return; }
    epgJson(res, id);
  }
  else if (pathname === '/playlist.m3u') playlist(req, res);
  else if (pathname === '/api/iptv/xmltv') proxyJson(res, '/api/iptv/xmltv');
  else if (pathname.startsWith('/kodi/')) {
    const parts = pathname.split('/'); // ['', 'kodi', ...]
    if (parts.length === 4 && parts[3] === 'stream' && /^\d+$/.test(parts[2] || '')) {
      kodiServiceStream(req, res, parts[2]);
      return;
    }
    const type = parts[2], channel = parts[3];
    if (parts.length !== 5 || parts[4] !== 'stream' || !/^(GR|BS|CS)$/.test(type || '') || !/^[A-Za-z0-9_]+$/.test(channel || '')) {
      res.writeHead(400); res.end('bad kodi path'); return;
    }
    kodiStream(req, res, type, channel);
  }
  else if (pathname.startsWith('/stream/')) {
    const id = pathname.slice('/stream/'.length);
    if (!/^\d+$/.test(id)) { res.writeHead(400); res.end('bad service id'); return; }
    streamService(res, id);
  } else { res.writeHead(404); res.end('not found'); }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('tv-web listening on port ' + PORT);
});
