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

// Single-tuner policy: the newest playback wins.
// There is only one tuner, so two different channels can never play at once.
// When a new stream starts, any active stream for a DIFFERENT service is
// stopped (this also frees the tuner from a forgotten tab). Streams for the
// SAME service are left alone — Mirakurun shares the tuner for those.
// Each new request also gets a higher X-Mirakurun-Priority so it preempts
// older direct clients (e.g. Kodi at priority 0) instead of queueing.
const activeStreams = new Map(); // serviceId -> Set of { ff, res }
let priorityCounter = 1;

function streamService(res, id) {
  for (const [otherId, set] of activeStreams) {
    if (otherId === id) continue;
    for (const entry of Array.from(set)) {
      try { entry.ff.kill('SIGKILL'); } catch (e) {}
      try { entry.res.end(); } catch (e) {}
    }
    activeStreams.delete(otherId);
  }
  const priority = priorityCounter;
  priorityCounter = priorityCounter >= 900 ? 1 : priorityCounter + 1;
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
  else if (pathname === '/api/channels') proxyJson(res, '/api/channels');
  else if (pathname.startsWith('/stream/')) {
    const id = pathname.slice('/stream/'.length);
    if (!/^\d+$/.test(id)) { res.writeHead(400); res.end('bad service id'); return; }
    streamService(res, id);
  } else { res.writeHead(404); res.end('not found'); }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('tv-web listening on port ' + PORT);
});
