# tv-web — 軽量Webテレビプレイヤー

Mirakurun から地デジ/BS/CS をブラウザで見るための小さなWebプレイヤー。
Kodi のない環境（Fire TV Stick の Silk ブラウザ等）でも再生できるように作った。

## 仕組み

- 放送の映像は MPEG-2 で、ブラウザはそのまま再生できない。
  そのため `server.js` が Mirakurun のサービスストリームを受け取り、
  ffmpeg（Intel Quick Sync: `h264_qsv` + `yadif`）で H.264/AAC にリアルタイム変換して配信する。
- プレイヤー側は同梱の mpegts.js（v1.7.3）で MSE 再生する。
- チャンネル一覧は Mirakurun の `/api/channels` をプロキシして表示する。
- チューナーは1つだけなので、他の視聴と同時には使えない（後勝ちで切り替わる）。

## ファイル

| ファイル | 役割 |
|---|---|
| `server.js` | 本体（Node.js 標準モジュールのみ、依存なし）。ポート 40773 |
| `index.html` | プレイヤーページ |
| `mpegts.js` | mpegts.js v1.7.3（vendored） |
| `tv-web-start.cmd` | 常駐起動用ラッパー（ログ追記つき） |
| `mirakurun-config/` | 参考: Mirakurun / PIX-DT295 の設定と起動ラッパーのサンプル（パスはプレースホルダ） |

## 設定

環境変数で上書きできる（未指定時のデフォルト）:

| 変数 | デフォルト | 意味 |
|---|---|---|
| `TVWEB_FFMPEG` | `../ffmpeg/ffmpeg.exe`（本アプリの隣のフォルダ） | ffmpeg のパス |
| `TVWEB_MIRAKURUN` | `http://127.0.0.1:40772` | Mirakurun のベースURL |

## Windows での常駐化（例）

配置先を `C:\DTV\tv-web\`、ffmpeg を `C:\DTV\ffmpeg\` とした場合:

```powershell
schtasks /Create /TN tv-web /TR "C:\DTV\tv-web-start.cmd" /SC ONSTART /RU SYSTEM /F
schtasks /Run /TN tv-web
netsh advfirewall firewall add rule name="TV Web 40773" dir=in action=allow protocol=TCP localport=40773 remoteip=100.64.0.0/10,192.168.0.0/24
```

（ファイアウォールの許可範囲は Tailscale の CGNAT 帯域と自宅LANの例。環境に合わせて変更すること）

## アクセス

- 同一LAN内: `http://<サーバーのLAN IP>:40773`
- Tailscale 経由: `http://<サーバーのTailscale IP>:40773`
- 外部公開する場合はリバースプロキシや Cloudflare Tunnel + Access 等で認証をかけること（本アプリ自体に認証はない）

## 注意

- B-CAS カードを抜いている間はチューナーからのストリームが通常の数%しか流れず、再生できない（故障ではない）。
- BS/CS の受信にはアンテナ電源（DC15V）が別途必要。PIX-DT295 は給電しないので、テレビ等が給電していない時間帯は衛星放送が流れず再生できない（電源供給器で常時給電すれば解消する）。
- 映像ビットレートは約 6 Mbps。チャンネル切替時は変換開始まで数秒かかる。
