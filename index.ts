import { Plugin } from "@opencode/plugin";
import { Rpc } from "@opencode/plugin/rpc";

const API_URL = "http://localhost:3002/v1/audio/speech";
const VOICE = "af_sky";
const SPEED = 1.4;
const PLAYER = "ffplay.exe";
const PLAYBACK_TIMEOUT_MS = 30_000;
const KILL_TOOL = "taskkill.exe";
const DISABLED_FLAG = `${import.meta.dir}/disabled`;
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

const isEnabled = async () => !(await Bun.file(DISABLED_FLAG).exists());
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
  if (isStale()) return;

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
  if (isStale()) return;
  if (!response.ok || !response.body)
    throw new Error(`TTS request failed: ${response.status}`);

  const player = Bun.spawn(
    [
      PLAYER,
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
    { stdin: "pipe", stdout: "ignore", stderr: "ignore" },
  );
  let bytes = 0;
  for await (const chunk of response.body) {
    if (isStale()) break;
    bytes += chunk.length;
    player.stdin.write(chunk);
  }
  player.stdin.end();
  if (player.exitCode === null && player.signalCode === null)
    await Promise.race([player.exited, Bun.sleep(PLAYBACK_TIMEOUT_MS)]);
};

const killPlayback = () => {
  state.generation += 1;
  try {
    Bun.spawn([KILL_TOOL, "/IM", PLAYER, "/F"], {
      stdout: "ignore",
      stderr: "ignore",
    });
  } catch (error) {
    console.error(error);
  }
};

const setEnabled = async (enabled: boolean) => {
  if (enabled) {
    if (await Bun.file(DISABLED_FLAG).exists())
      await Bun.file(DISABLED_FLAG).delete();
    return;
  }
  await Bun.write(DISABLED_FLAG, "");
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
      state.queue = state.queue
        .then(() => speak(text, generation))
        .catch((error) => console.error(error));
    };

    const listen = async () => {
      for await (const event of ctx.event.subscribe({
        types: ["session.text.ended"],
        signal: controller.signal,
      })) {
        if (instanceID !== state.instance) break;
        if (!(await isEnabled()) || state.seen.has(event.id)) continue;
        state.seen.add(event.id);
        const speeches = extractSpeech(event.data.text);
        for (const speech of speeches) enqueue(speech);
      }
    };
    void listen().catch((error) => console.error(error));

    track(
      ctx.session.hook("context", (event) => {
        if (event.system.some((part) => part.text === SPEECH_INSTRUCTION))
          return;
        event.system.push({ type: "text", text: SPEECH_INSTRUCTION });
      }),
    );

    track(
      ctx.rpc.register(Speak, {
        state: async () => ({ enabled: await isEnabled() }),
        setEnabled: async (input) => {
          await setEnabled((input as { enabled: boolean }).enabled);
          return { enabled: await isEnabled() };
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
