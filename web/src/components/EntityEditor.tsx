import { useEffect, useMemo, useState, useRef } from "react";
import type { Change, Entity, EntityTypeDef, FieldDef, FieldValue } from "../../../src/shared/types.ts";

type Pairs = [string, string][];
type DraftValue = string | boolean | string[] | Pairs;
type Draft = Record<string, DraftValue>;

const isPairs = (def: FieldDef) => def.kind === "map";

function toDraft(entity: Entity, typeDef: EntityTypeDef): Draft {
  const draft: Draft = {};
  for (const [field, def] of Object.entries(typeDef.fields)) {
    const value: FieldValue | undefined = entity.data[field];
    if (def.kind === "map") draft[field] = value && typeof value === "object" && !Array.isArray(value) ? Object.entries(value) : [];
    else if (def.kind === "list") draft[field] = Array.isArray(value) ? [...value] : [];
    else if (def.kind === "flag") draft[field] = value === true;
    else draft[field] = typeof value === "string" ? value : "";
  }
  return draft;
}

/** Only what the user actually altered is sent, so each edit lands in the log as its own undoable change. */
function diff(entity: Entity, typeDef: EntityTypeDef, name: string, draft: Draft): Change[] {
  const changes: Change[] = [];
  const base = { entityId: entity.id };
  if (name.trim() && name.trim() !== entity.name) changes.push({ ...base, op: "set", field: "name", value: name.trim() });
  const before = toDraft(entity, typeDef);

  for (const [field, def] of Object.entries(typeDef.fields)) {
    const was = before[field];
    const now = draft[field];
    if (def.kind === "map") {
      const old = new Map(was as Pairs);
      const next = new Map((now as Pairs).map(([k, v]) => [k.trim(), v.trim()] as const).filter(([k, v]) => k && v));
      for (const [key, value] of next) {
        if (old.get(key) !== value) changes.push({ ...base, op: "set", field, key, value });
      }
      for (const key of old.keys()) {
        if (!next.has(key)) changes.push({ ...base, op: "remove", field, key });
      }
    } else if (def.kind === "list") {
      const old = was as string[];
      const next = [...new Set((now as string[]).map((v) => v.trim()).filter(Boolean))];
      for (const value of old) if (!next.includes(value)) changes.push({ ...base, op: "remove", field, value });
      for (const value of next) if (!old.includes(value)) changes.push({ ...base, op: "add", field, value });
    } else if (def.kind === "flag") {
      if (was !== now) changes.push({ ...base, op: "set", field, value: now === true });
    } else {
      const value = (now as string).trim();
      if (value !== (was as string).trim()) changes.push({ ...base, op: "set", field, value });
    }
  }
  return changes;
}

interface Props {
  entity: Entity;
  typeDef: EntityTypeDef;
  entities: Entity[];
  isPlayer: boolean;
  /** For characters: the picture's address when there is one, and how to change it (null removes it). */
  portrait?: { url?: string; set: (file: File | null) => Promise<void> };
  /** For characters: where the card file comes from, with and without what the character hides. */
  card?: { url: (secrets: boolean) => string; hasSecrets: boolean };
  /** Whether the narrator is shown this entry every turn, and how to change that. Absent for entries that are always shown anyway. */
  pin?: { on: boolean; set: (on: boolean) => Promise<void> };
  onBack: () => void;
  onSave: (changes: Change[]) => Promise<void>;
  onDelete: () => Promise<void>;
}

export function EntityEditor({ entity, typeDef, entities, isPlayer, portrait, pin, card, onBack, onSave, onDelete }: Props) {
  const pictureInput = useRef<HTMLInputElement>(null);
  const [pictureError, setPictureError] = useState("");
  const choosePicture = async (file: File | null) => {
    setPictureError("");
    try {
      await portrait?.set(file);
    } catch (err) {
      setPictureError(err instanceof Error ? err.message : String(err));
    }
  };
  const snapshot = JSON.stringify([entity.name, entity.data]);
  const [name, setName] = useState(entity.name);
  const [draft, setDraft] = useState<Draft>(() => toDraft(entity, typeDef));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setName(entity.name);
    setDraft(toDraft(entity, typeDef));
    // The snapshot changes only when the saved entity does, so typing is never overwritten by an unrelated refresh.
  }, [snapshot]);

  const changes = useMemo(() => diff(entity, typeDef, name, draft), [entity, typeDef, name, draft]);
  const set = (field: string, value: DraftValue) => setDraft((d) => ({ ...d, [field]: value }));
  const ofType = (type: string | undefined) => entities.filter((e) => e.type === type && e.id !== entity.id);

  const save = async () => {
    setSaving(true);
    try {
      await onSave(changes);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="editor">
      <div className="editor-top">
        <button type="button" className="link-btn" onClick={onBack}>
          &larr; All entries
        </button>
        <span className="kind">
          {typeDef.label}
          {isPlayer ? " \u00b7 player" : ""}
        </span>
      </div>

      {portrait && (
        <div className="portrait">
          {portrait.url ? <img className="portrait-image" src={portrait.url} alt={`Portrait of ${entity.name}`} /> : <div className="portrait-image portrait-empty" aria-hidden="true" />}
          <div className="portrait-actions">
            <input
              ref={pictureInput}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void choosePicture(file);
              }}
            />
            <button type="button" className="link-btn" onClick={() => pictureInput.current?.click()}>
              {portrait.url ? "Change picture" : "Add a picture"}
            </button>
            {portrait.url && (
              <button type="button" className="link-btn danger" onClick={() => void choosePicture(null)}>
                Remove picture
              </button>
            )}
            <span className="field-hint">PNG, JPEG, WebP or GIF, up to 4 MB. It stays on this machine and is never sent to the model.</span>
            {pictureError && <p className="banner-inline">{pictureError}</p>}
          </div>
        </div>
      )}

      <label className="field">
        <span className="field-label">Name</span>
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
      </label>

      {pin && (
        <label className="check">
          <input type="checkbox" checked={pin.on} onChange={(e) => void pin.set(e.target.checked)} />
          <span>Keep in view: show this entry to the narrator every turn, wherever the scene is. Without it an entry is shown when it is in the scene or the story names it.</span>
        </label>
      )}

      {Object.entries(typeDef.fields).map(([field, def]) => (
        <FieldEditor key={field} field={field} def={def} value={draft[field]!} onChange={(v) => set(field, v)} options={ofType} />
      ))}

      <div className="editor-actions">
        <button type="button" className="btn btn-primary" disabled={changes.length === 0 || saving} onClick={save}>
          {saving ? "Saving" : changes.length === 0 ? "Saved" : `Save ${changes.length} change${changes.length === 1 ? "" : "s"}`}
        </button>
        <button
          type="button"
          className="btn btn-danger"
          disabled={saving}
          onClick={() => {
            if (window.confirm(`Remove ${entity.name} from this world? This can be undone from the Log.`)) void onDelete();
          }}
        >
          Delete
        </button>
      </div>

      {card && (
        <p className="field-hint">
          <a href={card.url(true)} download>
            Export as a character card
          </a>
          {card.hasSecrets && (
            <>
              {" "}
              or{" "}
              <a href={card.url(false)} download>
                without their secrets
              </a>
            </>
          )}
          . A card is the file SillyTavern and similar programs read: who the character is, their example lines and this world's lore, not where the story has got to. Save your changes first.
        </p>
      )}
    </div>
  );
}

function FieldEditor({
  field,
  def,
  value,
  onChange,
  options,
}: {
  field: string;
  def: FieldDef;
  value: DraftValue;
  onChange: (value: DraftValue) => void;
  options: (type: string | undefined) => Entity[];
}) {
  const id = `field-${field}`;
  const notes = [/[.!?]$/.test(def.hint) ? def.hint : `${def.hint}.`];
  if (def.hard) notes.push("Established fact: the story is held to it.");
  if (def.ownQuestion) notes.push("The story moves it on; correct it here if it goes wrong.");
  else if (def.extract === false) notes.push("Edited by hand only.");
  const hint = <span className="field-hint">{notes.join(" ")}</span>;

  if (def.kind === "flag") {
    return (
      <div className="field">
        <label className="check">
          <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
          <span className="field-label">{def.label}</span>
        </label>
        {hint}
      </div>
    );
  }

  if (def.kind === "enum" || def.kind === "ref") {
    const choices =
      def.kind === "enum" ? (def.options ?? []).map((o) => ({ value: o, label: o })) : options(def.refType).map((e) => ({ value: e.id, label: e.name }));
    const current = value as string;
    return (
      <div className="field">
        <label className="field-label" htmlFor={id}>
          {def.label}
        </label>
        <select id={id} value={current} onChange={(e) => onChange(e.target.value)}>
          <option value="">(none)</option>
          {current && !choices.some((c) => c.value === current) && <option value={current}>(unknown)</option>}
          {choices.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
        {hint}
      </div>
    );
  }

  if (def.kind === "list" && def.refType) {
    const selected = value as string[];
    const choices = options(def.refType);
    return (
      <fieldset className="field">
        <legend className="field-label">{def.label}</legend>
        {choices.length === 0 && <span className="field-hint">No {def.refType} entries yet.</span>}
        <div className="check-grid">
          {choices.map((e) => (
            <label key={e.id} className="check">
              <input
                type="checkbox"
                checked={selected.includes(e.id)}
                onChange={(ev) => onChange(ev.target.checked ? [...selected, e.id] : selected.filter((x) => x !== e.id))}
              />
              <span>{e.name}</span>
            </label>
          ))}
        </div>
        {hint}
      </fieldset>
    );
  }

  if (def.kind === "list") {
    const list = value as string[];
    return (
      <fieldset className="field">
        <legend className="field-label">{def.label}</legend>
        {list.map((entry, i) => (
          <div className="row" key={i}>
            <input
              type="text"
              value={entry}
              aria-label={`${def.label} entry ${i + 1}`}
              onChange={(e) => onChange(list.map((x, j) => (j === i ? e.target.value : x)))}
            />
            <button type="button" className="icon-btn" aria-label={`Remove entry ${i + 1}`} onClick={() => onChange(list.filter((_, j) => j !== i))}>
              &times;
            </button>
          </div>
        ))}
        <button type="button" className="link-btn" onClick={() => onChange([...list, ""])}>
          + Add entry
        </button>
        {hint}
      </fieldset>
    );
  }

  if (isPairs(def)) {
    const pairs = value as Pairs;
    const choices = def.keyRefType ? options(def.keyRefType) : [];
    const update = (i: number, next: [string, string]) => onChange(pairs.map((p, j) => (j === i ? next : p)));
    return (
      <fieldset className="field">
        <legend className="field-label">{def.label}</legend>
        {pairs.map(([key, text], i) => (
          <div className="row row-pair" key={i}>
            {def.keyRefType ? (
              <select value={key} aria-label={`${def.label} entry ${i + 1}: who`} onChange={(e) => update(i, [e.target.value, text])}>
                <option value="">(choose)</option>
                {key && !choices.some((c) => c.id === key) && <option value={key}>(unknown)</option>}
                {choices.map((c) => (
                  <option key={c.id} value={c.id} disabled={c.id !== key && pairs.some(([k]) => k === c.id)}>
                    {c.name}
                  </option>
                ))}
              </select>
            ) : (
              <input type="text" value={key} placeholder="key" aria-label={`${def.label} entry ${i + 1}: key`} onChange={(e) => update(i, [e.target.value, text])} />
            )}
            <input type="text" value={text} placeholder="value" aria-label={`${def.label} entry ${i + 1}: value`} onChange={(e) => update(i, [key, e.target.value])} />
            <button type="button" className="icon-btn" aria-label={`Remove entry ${i + 1}`} onClick={() => onChange(pairs.filter((_, j) => j !== i))}>
              &times;
            </button>
          </div>
        ))}
        <button type="button" className="link-btn" onClick={() => onChange([...pairs, ["", ""]])}>
          + Add entry
        </button>
        {hint}
      </fieldset>
    );
  }

  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {def.label}
      </label>
      <textarea id={id} rows={2} value={value as string} onChange={(e) => onChange(e.target.value)} />
      {hint}
    </div>
  );
}
