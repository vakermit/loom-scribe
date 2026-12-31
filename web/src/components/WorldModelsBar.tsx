import { useEffect, useState } from "react";
import type { GuideModel, ModelGuide } from "../../../src/shared/types.ts";
import { api, errorText, type SettingsView, type WorldView } from "../api.ts";
import { guideLabel } from "./ModelPicker.tsx";

/**
 * Shown when a world opens set up for other models than the ones chosen now, or with its model loaded at another
 * context length than the world uses. The world keeps its own context, temperature and sampling; this brings the model
 * in line with them, or makes the world take the current models as its own.
 */
export function WorldModelsBar({ view, settings, onSettings, onView }: { view: WorldView; settings: SettingsView; onSettings: (s: SettingsView) => void; onView: (v: WorldView) => void }) {
  const [guide, setGuide] = useState<ModelGuide | null>(null);
  const [dismissed, setDismissed] = useState("");
  // The models chosen when the world was opened. Choosing another in Settings afterwards is a choice, not a mismatch.
  const [opened, setOpened] = useState({ worldId: "", chat: "", extract: "" });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const world = view.world;
  const wanted = world.settings.models;
  const context = world.settings.contextLength;

  useEffect(() => {
    setError("");
    setOpened({ worldId: world.id, chat: settings.chatModel, extract: settings.extractModel });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world.id]);
  useEffect(() => {
    void api.modelGuide().then(setGuide, () => setGuide(null));
  }, [world.id, settings.chatModel]);

  if (dismissed === world.id || !settings.chatModel) return null;
  const find = (id: string): GuideModel | undefined => guide?.models.find((m) => m.id === id);
  const current = find(settings.chatModel);
  const asOpened = opened.worldId === world.id && opened.chat === settings.chatModel && opened.extract === settings.extractModel;
  const differs = asOpened && !!wanted.chat && (wanted.chat !== settings.chatModel || wanted.extract !== settings.extractModel);
  const wrongContext = !differs && !!current?.loaded && !!current.contextLength && current.contextLength !== context;
  if (!differs && !wrongContext) return null;

  const run = async (what: string, job: () => Promise<void>) => {
    setBusy(what);
    setError("");
    try {
      await job();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy("");
    }
  };
  const name = (id: string) => {
    const m = find(id);
    return m?.tested?.name ?? id;
  };
  const canLoad = !!guide?.canLoad && !!find(wanted.chat || settings.chatModel)?.onDisk;

  const switchTo = () =>
    run(canLoad ? `Loading ${name(wanted.chat)} at ${context.toLocaleString()}…` : "Switching…", async () => {
      if (canLoad) setGuide(await api.loadModel(wanted.chat, context, current?.loaded && settings.chatModel !== wanted.chat ? [settings.chatModel] : []));
      onSettings(await api.saveSettings({ chatModel: wanted.chat, extractModel: wanted.extract }));
    });
  const keep = () =>
    run("Saving…", async () => {
      await api.setWorldModels(world.id, { chat: settings.chatModel, extract: settings.extractModel });
      onView(await api.world(world.id));
    });
  const reload = () => run(`Loading ${name(settings.chatModel)} at ${context.toLocaleString()}…`, async () => setGuide(await api.loadModel(settings.chatModel, context)));
  const useLoaded = () => run("Saving…", async () => onView(await api.patchWorld(world.id, { settings: { ...world.settings, contextLength: current!.contextLength! } })));

  const target = find(wanted.chat);
  return (
    <div className="world-models" role="status">
      {busy ? (
        <p>
          <span className="builder-spinner" aria-hidden="true" /> {busy}
        </p>
      ) : differs ? (
        <p>
          <strong>{world.name}</strong> was last played with {target ? guideLabel(target) : wanted.chat}
          {wanted.extract && wanted.extract !== wanted.chat ? `, reading with ${name(wanted.extract)}` : ""}. Chosen now: {name(settings.chatModel)}
          {settings.extractModel ? `, reading with ${name(settings.extractModel)}` : ""}.
          {target && !target.onDisk && guide?.canLoad ? " That model is not on this computer any more." : ""}
        </p>
      ) : (
        <p>
          {name(settings.chatModel)} is loaded with {current!.contextLength!.toLocaleString()} tokens of context, and {world.name} is set to {context.toLocaleString()}.
        </p>
      )}
      {error && <p className="banner-inline">{error}</p>}
      {!busy && differs && (
        <>
          {(!target || target.onDisk || !guide?.canLoad) && (
            <button type="button" className="btn btn-primary" onClick={() => void switchTo()}>
              {canLoad ? `Load ${name(wanted.chat)}` : `Use ${name(wanted.chat)}`}
            </button>
          )}
          <button type="button" className="btn" onClick={() => void keep()}>
            Keep {name(settings.chatModel)} for this world
          </button>
        </>
      )}
      {!busy && wrongContext && (
        <>
          {guide?.canLoad && current?.onDisk && (
            <button type="button" className="btn btn-primary" onClick={() => void reload()}>
              Load it again at {context.toLocaleString()}
            </button>
          )}
          <button type="button" className="btn" onClick={() => void useLoaded()}>
            Set the world to {current!.contextLength!.toLocaleString()}
          </button>
        </>
      )}
      {!busy && (
        <button type="button" className="icon-btn" aria-label="Not now" onClick={() => setDismissed(world.id)}>
          &times;
        </button>
      )}
    </div>
  );
}
