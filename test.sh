#!/bin/bash

set -e

voices=(
    af_heart
    af_alloy
    af_aoede
    af_bella
    af_jessica
    af_kore
    af_nicole
    af_nova
    af_river
    af_sarah
    af_sky
    am_adam
    am_echo
    am_eric
    am_fenrir
    am_liam
    am_michael
    am_onyx
    am_puck
    am_santa
)

speak() {
  local voice=$1
  echo "Voice: $voice"
  curl -s -X POST http://localhost:3002/v1/audio/speech \
    -H "Content-Type: application/json" \
    -d '{
      "model": "tts-1",
      "input": "My name is '${voice:3}'. You are listening to my voice",
      "voice": "'"$voice"'",
      "speed": 1.3,
      "stream": true
    }' | \
    ffplay.exe -f s16le -ar 24000 -nodisp -autoexit -loglevel quiet -
}

for voice in "${voices[@]}"; do
  speak "$voice"
done
