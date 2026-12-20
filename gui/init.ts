import plugin from "@opencode/plugin";
import ui from "@opencode/ui";

type SpeakState = { enabled: boolean };
type SpeakEnvelope = { output?: SpeakState };

export default plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server");
  const changed = ctx.CreateSignal();
  let enabled = true;
  let error = "";

  const request = async (method: "state" | "setEnabled", input: object) => {
    const res = await Server.RpcAsync<SpeakEnvelope>("speak", method, input);
    const state = res.json?.output;
    if (res.ok && state) {
      enabled = state.enabled;
      error = "";
    } else {
      error =
        res.error ?? `Speak ${method} returned no state (status ${res.status})`;
      console.error(error);
    }
    changed.Fire();
  };

  ctx.AddSlot({
    id: "speak",
    at: "session.header",
    render: (view) =>
      view.Memo("speak", `${changed.Version()}:${enabled}:${error}`, () =>
        ui.row({ gap: 8, px: 8, align: "center" }, [
          ui.text("Speak", { size: 12, color: "text-weak" }),
          ui.switch({
            key: "speak",
            checked: enabled,
            onChange: view.Handler((event) =>
              request("setEnabled", { enabled: event.checked === true }),
            ),
          }),
          ...(error
            ? [ui.text(error, { size: 12, color: "status-danger" })]
            : []),
        ]),
      ),
  });

  task.spawn(() => request("state", {}));
});
