# OpenCode Speak

<div>
<video src="https://github.com/user-attachments/assets/3f677bc3-bcdf-4a10-a8a8-aeb9228b921f.mp4" controls></video>
</div>

Gives opencode the ability to speak out loud using Kokoros

> This was setup specifically for me, but get your agent to adapt it to your setup if you find this repo.

Windows11 Requirements:
- WSL2
- Docker desktop
- OpenCode 2.6.6 or newer installed inside WSL
- Bun installed inside WSL
- ffmpeg installed outside WSL

Linux Requirements: Not supported.

MacOS Requirements: Not supported.

## Speak plugin

The plugin installs into `~/.config/opencode/plugins/speak`

It enables a toggle at the top of the session window

## Kokoros Server

The kokoros server uses <https://github.com/lucasjinreal/Kokoros>

Start it with docker compose

```sh
docker compose up -d
```

The server listens on `http://localhost:3002`.

Run this command. It sends text to the server and plays the audio stream with `ffplay`. `ffplay` is part of FFmpeg. Install FFmpeg first.

```sh
curl -s -X POST http://localhost:3002/v1/audio/speech \
  -H "Content-Type: application/json" \
  -d '{
    "model": "tts-1",
    "input": "a lot of the changes can now be activated via the fs_close flag, want me to do it?",
    "voice": "af_sarah",
    "speed": 1.3,
    "stream": true
  }' | \
  ffplay.exe -f s16le -ar 24000 -nodisp -autoexit -loglevel quiet -
```

use the test.sh script to hear all the voices

View logs and shut down

```sh
docker compose logs -f kokoros
docker compose down
```
