import { useState } from "react";
import type { Template } from "../../../src/shared/types.ts";
import { api, errorText } from "../api.ts";
import type { WorldView } from "../api.ts";

interface Props {
  templates: Template[];
  firstRun: boolean;
  onCreated: (view: WorldView) => void;
  onCancel?: () => void;
}

export function CreateWorld({ templates, firstRun, onCreated, onCancel }: Props) {
  const [name, setName] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [premise, setPremise] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const chosen = templateId || templates[0]?.id || "";

  const run = async (make: () => Promise<WorldView>) => {
    setBusy(true);
    setError("");
    try {
      onCreated(await make());
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <div className="create-card">
      {firstRun ? (
        <>
          <h1>Loom Scribe</h1>
          <p className="lede">The world remembers. Start a world of your own, or load the sample to see how the record keeps up with the story.</p>
        </>
      ) : (
        <h2>New world</h2>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => api.createWorld({ name: name.trim(), templateId: chosen, premise }));
        }}
      >
        <label className="field">
          <span className="field-label">World name</span>
          <input type="text" value={name} autoFocus onChange={(e) => setName(e.target.value)} placeholder="The Salt Road" />
        </label>

        <fieldset className="field">
          <legend className="field-label">What should be tracked</legend>
          <div className="template-grid">
            {templates.map((t) => (
              <label key={t.id} className={`template${chosen === t.id ? " template-on" : ""}`}>
                <input type="radio" name="template" value={t.id} checked={chosen === t.id} onChange={() => setTemplateId(t.id)} />
                <span className="template-name">{t.name}</span>
                <span className="template-desc">{t.description}</span>
              </label>
            ))}
          </div>
          <span className="field-hint">This is fixed once the world exists.</span>
        </fieldset>

        <label className="field">
          <span className="field-label">Premise</span>
          <textarea
            rows={4}
            value={premise}
            onChange={(e) => setPremise(e.target.value)}
            placeholder="Where and when the story happens, its tone, and any ground rules. You can change this later."
          />
        </label>

        {error && <p className="banner-inline">{error}</p>}

        <div className="create-actions">
          <button type="submit" className="btn btn-primary" disabled={busy || !name.trim() || !chosen}>
            Create world
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => void run(api.createSampleWorld)}>
            Load the sample world
          </button>
          <a className="btn" href="/build">
            Build it with the model
          </a>
          {onCancel && (
            <button type="button" className="btn btn-quiet" disabled={busy} onClick={onCancel}>
              Cancel
            </button>
          )}
        </div>
        <p className="field-hint">
          Played a roleplay somewhere else? <a href="/build?from=screenshots">Carry it on here from screenshots of the chat.</a>
        </p>
      </form>
    </div>
  );
}
