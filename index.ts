import { spawn } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Plugin } from "@opencode/plugin";
import { Rpc } from "@opencode/plugin/rpc";

const API_URL = "http://localhost:3002/v1/audio/speech";
const VOICE = "af_sky";
const SPEED = 1.4;
const PLAYER = "ffplay.exe";
const PLAYBACK_TIMEOUT_MS = 30_000;
const LOG_FILE = "/tmp/opencode/speak.log";
const log = (message: string) =>
  appendFileSync(LOG_FILE, `${new Date().toISOString()} ${message}\n`);
const KILL_TOOL = "taskkill.exe";
const DISABLED_FLAG = fileURLToPath(new URL("./disabled", import.meta.url));
const SPEAK_PATTERN = /<speak>([\s\S]*?)<\/speak>/g;
const CODE_PATTERN = /```[\s\S]*?```|`[^`\n]*`/g;
const extractSpeech = (text: string) =>
  [...text.replace(CODE_PATTERN, "").matchAll(SPEAK_PATTERN)].map(
    (match) => match[1],
  );
const SPEECH_INSTRUCTION = [
  "Speak a part of your reply aloud, wrap it in <speak></speak> tags.",
  "Use short, complete sentences. Name the subject in each sentence.",
  "Do not speak code blocks or file paths.",
  "Put details that the reader needs only in writing outside the tags.",
  "Always speak something, but never everything.",
].join(" ");

type Registration = { dispose(): Promise<void> };
type SpeakState = {
  seen: Set<string>;
  queue: Promise<void>;
  generation: number;
  instance: number;
};

const shared = globalThis as typeof globalThis & { __speakState?: SpeakState };
shared.__speakState ??= {
  seen: new Set(),
  queue: Promise.resolve(),
  generation: 0,
  instance: 0,
};
const state = shared.__speakState;

const isEnabled = () => !existsSync(DISABLED_FLAG);
const enabledState = {
  type: "object",
  properties: { enabled: { type: "boolean" } },
  required: ["enabled"],
  additionalProperties: false,
} as const;
const Speak = Rpc.define({
  id: "speak",
  methods: {
    state: {
      input: { type: "object", additionalProperties: false },
      output: enabledState,
    },
    setEnabled: {
      input: enabledState,
      output: enabledState,
    },
  },
  events: {},
});

const speak = async (input: string, generation: number) => {
  const isStale = () => state.generation !== generation;
  if (isStale()) return log(`speak skipped stale generation=${generation}`);

  log(`speak fetch start generation=${generation} chars=${input.length}`);
  const response = await fetch(API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "tts-1",
      input,
      voice: VOICE,
      speed: SPEED,
      stream: true,
    }),
  });
  log(`speak fetch status=${response.status}`);
  if (isStale()) return;
  if (!response.ok || !response.body)
    throw new Error(`TTS request failed: ${response.status}`);

  const player = spawn(
    PLAYER,
    [
      "-f",
      "s16le",
      "-ar",
      "24000",
      "-nodisp",
      "-autoexit",
      "-loglevel",
      "quiet",
      "-",
    ],
    {
      stdio: ["pipe", "ignore", "ignore"],
    },
  );
  player.stdin.on("error", () => { });
  let bytes = 0;
  for await (const chunk of response.body) {
    if (isStale()) break;
    bytes += chunk.length;
    player.stdin.write(chunk);
  }
  log(`speak stream done bytes=${bytes}`);
  player.stdin.end();
  if (player.exitCode === null && player.signalCode === null)
    await Promise.race([once(player, "exit"), delay(PLAYBACK_TIMEOUT_MS)]);
  log(`speak player finished exit=${player.exitCode}`);
};

const killPlayback = () => {
  state.generation += 1;
  const killer = spawn(KILL_TOOL, ["/IM", PLAYER, "/F"], { stdio: "ignore" });
  killer.on("error", (error) => console.error(error));
};

const setEnabled = (enabled: boolean) => {
  if (enabled) {
    rmSync(DISABLED_FLAG, { force: true });
    return;
  }
  writeFileSync(DISABLED_FLAG, "");
  killPlayback();
};

export default Plugin.define({
  id: "speak",
  async setup(ctx) {
    const controller = new AbortController();
    const registrations: Registration[] = [];
    const instanceID = (state.instance += 1);
    state.generation += 1;
    state.queue = Promise.resolve();
    log(`setup instance=${instanceID} generation=${state.generation}`);

    const track = (pending: Promise<Registration>) => {
      void pending
        .then((registration) => {
          if (controller.signal.aborted) void registration.dispose();
          else registrations.push(registration);
        })
        .catch((error) => console.error(error));
    };

    const enqueue = (text: string) => {
      if (!text.trim()) return;
      const generation = state.generation;
      log(`enqueue generation=${generation} chars=${text.length}`);
      state.queue = state.queue
        .then(() => speak(text, generation))
        .catch((error) => log(`speak error ${String(error)}`));
    };

    const listen = async () => {
      for await (const event of ctx.event.subscribe({
        types: ["session.text.ended"],
        signal: controller.signal,
      })) {
        log(
          `event instance=${instanceID} active=${state.instance} id=${event.id} seen=${state.seen.has(event.id)}`,
        );
        if (instanceID !== state.instance) break;
        if (!isEnabled() || state.seen.has(event.id)) continue;
        state.seen.add(event.id);
        const speeches = extractSpeech(event.data.text);
        log(
          `extracted count=${speeches.length} text=${JSON.stringify(event.data.text.slice(0, 160))}`,
        );
        for (const speech of speeches) enqueue(speech);
      }
    };
    void listen()
      .catch((error) =>
        log(`listen error instance=${instanceID} ${String(error)}`),
      )
      .finally(() => log(`listen ended instance=${instanceID}`));

    track(
      ctx.session.hook("context", (event) => {
        if (event.system.some((part) => part.text === SPEECH_INSTRUCTION))
          return;
        event.system.push({ type: "text", text: SPEECH_INSTRUCTION });
      }),
    );

    track(
      ctx.rpc.register(Speak, {
        state: async () => ({ enabled: isEnabled() }),
        setEnabled: async (input) => {
          setEnabled((input as { enabled: boolean }).enabled);
          return { enabled: isEnabled() };
        },
      }),
    );

    track(
      ctx.command.transform((editor) => {
        editor.add({
          name: "speak-start",
          description: "Enable speech playback",
          execute: async () => setEnabled(true),
        });
        editor.add({
          name: "speak-stop",
          description: "Disable speech playback and stop the current speech",
          execute: async () => setEnabled(false),
        });
      }),
    );

    return async () => {
      controller.abort();
      await Promise.all(
        registrations.map((registration) => registration.dispose()),
      );
    };
  },
});
