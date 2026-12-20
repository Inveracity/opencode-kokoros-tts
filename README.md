# OpenCode Speak

Gives opencode the ability to speak out loud using Kokoros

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

Run the Kokoros text-to-speech server with Docker Compose.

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
    "input": "hello from kokoros",
    "voice": "af_sky",
    "speed": 1.4,
    "stream": true
  }' | \
  ffplay.exe -f s16le -ar 24000 -nodisp -autoexit -loglevel quiet -
```

View logs and shut down

```sh
docker compose logs -f kokoros
docker compose down
```
