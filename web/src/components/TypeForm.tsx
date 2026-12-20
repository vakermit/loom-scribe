import { useState } from "react";
import type { CustomTypeInput, EntityTypeDef } from "../../../src/shared/types.ts";
import { errorText } from "../api.ts";

/** A row of the form. "links" is a list whose entries are links; it is sent as a list with a type to link to. */
type FieldRow = Omit<CustomTypeInput["fields"][number], "kind"> & { kind: "text" | "list" | "enum" | "ref" | "links"; optionsText: string };

const blankField = (): FieldRow => ({ label: "", kind: "text", hint: "", track: true, optionsText: "" });
const isLink = (f: Pick<FieldRow, "kind">) => f.kind === "ref" || f.kind === "links";

const rowsOf = (def?: EntityTypeDef): FieldRow[] =>
  def
    ? Object.values(def.fields).map((f) => ({
        label: f.label,
        kind: f.kind === "ref" ? "ref" : f.kind === "list" ? (f.refType ? "links" : "list") : f.kind === "enum" ? "enum" : "text",
        hint: f.hint,
        track: f.extract !== false,
        refType: f.refType,
        hard: f.hard === true,
        optionsText: (f.options ?? []).join(", "),
      }))
    : [blankField()];

/** Defines an entity type of the world's own, or reshapes one it already has. */
export function TypeForm({
  editing,
  linkable,
  onSave,
  onCancel,
}: {
  /** The types a field can link to, other than this type itself. */
  linkable: { id: string; label: string }[];
  /** The type being reshaped; absent when a new one is being defined. */
  editing?: { id: string; def: EntityTypeDef };
  onSave: (input: CustomTypeInput & { id?: string }) => Promise<void>;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState(editing?.def.label ?? "");
  const [plural, setPlural] = useState(editing?.def.plural ?? "");
  const [always, setAlways] = useState(editing?.def.always ?? false);
  const [discover, setDiscover] = useState(editing?.def.discover ?? false);
  const [fields, setFields] = useState<FieldRow[]>(() => rowsOf(editing?.def));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const setField = (i: number, patch: Partial<FieldRow>) => setFields((rows) => rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  // A type can link to itself: a faction's parent faction. A new type has no id yet, so it is asked for as "self".
  const selfId = editing?.id ?? "self";
  const targets = [...linkable.filter((t) => t.id !== editing?.id), { id: selfId, label: `${label.trim() || "this type"} (itself)` }];

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      await onSave({
        id: editing?.id,
        label,
        plural: plural.trim() || undefined,
        always,
        discover,
        fields: fields
          .filter((f) => f.label.trim())
          .map(({ optionsText, ...f }) => ({
            ...f,
            kind: f.kind === "links" ? ("list" as const) : f.kind,
            refType: isLink(f) ? f.refType || targets[0]?.id : undefined,
            options:
              f.kind === "enum"
                ? optionsText
                    .split(",")
                    .map((o) => o.trim())
                    .filter(Boolean)
                : undefined,
          })),
      });
    } catch (err) {
      setError(errorText(err));
      setSaving(false);
    }
  };

  return (
    <form
      className="card type-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <p className="card-title">{editing ? `Edit the type "${editing.def.label}"` : "A type of your own"}</p>
      <div className="row row-pair">
        <label className="field">
          <span className="field-label">Name, singular</span>
          <input type="text" autoFocus value={label} placeholder="Faction" maxLength={40} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">Plural</span>
          <input type="text" value={plural} placeholder={label.trim() ? `${label.trim()}s` : "Factions"} maxLength={40} onChange={(e) => setPlural(e.target.value)} />
        </label>
      </div>

      <fieldset className="field">
        <legend className="field-label">Fields</legend>
        {fields.map((f, i) => (
          <div className="type-field" key={i}>
            <div className="row">
              <input type="text" value={f.label} placeholder="Field name" maxLength={40} aria-label={`Field ${i + 1} name`} onChange={(e) => setField(i, { label: e.target.value })} />
              <select value={f.kind} aria-label={`Field ${i + 1} kind`} onChange={(e) => setField(i, { kind: e.target.value as FieldRow["kind"] })}>
                <option value="text">Text</option>
                <option value="list">List</option>
                <option value="enum">One of a set</option>
                <option value="ref">Link to an entry</option>
                <option value="links">Links to several entries</option>
              </select>
              {isLink(f) && (
                <select value={f.refType === editing?.id ? selfId : f.refType || targets[0]?.id} aria-label={`Field ${i + 1} links to`} onChange={(e) => setField(i, { refType: e.target.value })}>
                  {targets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              )}
              <button type="button" className="icon-btn" aria-label={`Remove field ${i + 1}`} disabled={fields.length === 1} onClick={() => setFields((rows) => rows.filter((_, j) => j !== i))}>
                &times;
              </button>
            </div>
            {f.kind === "enum" && (
              <input
                type="text"
                value={f.optionsText}
                placeholder="The choices, separated by commas: allied, neutral, hostile"
                aria-label={`Field ${i + 1} choices`}
                onChange={(e) => setField(i, { optionsText: e.target.value })}
              />
            )}
            <input type="text" value={f.hint ?? ""} placeholder="What it holds, in a few words (the reader is told this)" maxLength={200} aria-label={`Field ${i + 1} hint`} onChange={(e) => setField(i, { hint: e.target.value })} />
            <label className="check">
              <input type="checkbox" checked={f.hard ? false : f.track !== false} disabled={f.hard === true} onChange={(e) => setField(i, { track: e.target.checked })} />
              <span>The reader may change it as the story goes</span>
            </label>
            <label className="check">
              <input type="checkbox" checked={f.hard === true} onChange={(e) => setField(i, { hard: e.target.checked })} />
              <span>An established fact: the story may fill it in once and cannot change it after. A reply that contradicts it is corrected</span>
            </label>
          </div>
        ))}
        <button type="button" className="link-btn" disabled={fields.length >= 12} onClick={() => setFields((rows) => [...rows, blankField()])}>
          + Add field
        </button>
      </fieldset>

      <label className="check">
        <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} />
        <span>Always show entries to the narrator, not only when the story names them</span>
      </label>
      <label className="check">
        <input type="checkbox" checked={discover} onChange={(e) => setDiscover(e.target.checked)} />
        <span>The reader may add new entries when the story introduces them</span>
      </label>
      {editing && <p className="field-hint">A field you remove here is hidden, not erased: put it back under the same name and its values return.</p>}
      {error && <p className="banner-inline">{error}</p>}
      <div className="row">
        <button type="submit" className="btn" disabled={saving || !label.trim() || !fields.some((f) => f.label.trim())}>
          {editing ? "Save type" : "Create type"}
        </button>
        <button type="button" className="link-btn" disabled={saving} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
