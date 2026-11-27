# tv-web — Lightweight Web TV Player

A small web player for watching terrestrial / BS / CS broadcasts from Mirakurun in a browser.
Built for environments without Kodi (e.g., the Silk browser on a Fire TV Stick).

## How it works

- Broadcast video is MPEG-2, which browsers cannot play directly.
  `server.js` takes a service stream from Mirakurun and transcodes it to H.264/AAC
  in real time with ffmpeg (Intel Quick Sync: `h264_qsv` + `yadif`).
- The player side uses the bundled mpegts.js (v1.7.3) for MSE playback.
- The channel list is proxied from Mirakurun's `/api/channels`.
- There is only one tuner, so this cannot be used simultaneously with other viewing
  (the latest request wins and switches the tuner).

## Files

| File | Role |
|---|---|
| `server.js` | The server itself (Node.js built-in modules only, no dependencies). Port 40773 |
| `index.html` | Player page |
| `mpegts.js` | mpegts.js v1.7.3 (vendored) |
| `tv-web-start.cmd` | Wrapper for running as a resident service (with log append) |
| `mirakurun-config/` | Reference: sample Mirakurun / PIX-DT295 config and startup wrappers (paths are placeholders) |

## Configuration

Overridable via environment variables (defaults shown):

| Variable | Default | Meaning |
|---|---|---|
| `TVWEB_FFMPEG` | `../ffmpeg/ffmpeg.exe` (folder next to this app) | Path to ffmpeg |
| `TVWEB_MIRAKURUN` | `http://127.0.0.1:40772` | Mirakurun base URL |

## Running as a service on Windows (example)

With the app deployed to `C:\DTV\tv-web\` and ffmpeg in `C:\DTV\ffmpeg\`:

```powershell
schtasks /Create /TN tv-web /TR "C:\DTV\tv-web-start.cmd" /SC ONSTART /RU SYSTEM /F
schtasks /Run /TN tv-web
netsh advfirewall firewall add rule name="TV Web 40773" dir=in action=allow protocol=TCP localport=40773 remoteip=100.64.0.0/10,192.168.0.0/24
```

(The firewall scope above covers the Tailscale CGNAT range and a home LAN as an example. Adjust to your environment.)

## Access

- Same LAN: `http://<server LAN IP>:40773`
- Over Tailscale: `http://<server Tailscale IP>:40773`
- If you expose it publicly, put authentication in front of it (reverse proxy, Cloudflare Tunnel + Access, etc.) — the app itself has no authentication.

## Notes

- While the B-CAS card is removed, the tuner delivers only a few percent of the normal stream rate and playback fails (this is not a malfunction).
- Receiving BS/CS requires a separate antenna power supply (DC 15V). The PIX-DT295 does not supply power, so satellite broadcasts will not flow while no other device is feeding the line. This is resolved by constant power supply — e.g., a TV's BS/CS antenna power setting set to "On" (which keeps DC 15V supplied even in standby), or a power inserter.
- Video bitrate is about 6 Mbps. After switching channels, transcoding takes a few seconds to start.
