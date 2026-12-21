import { useEffect, useRef, useState } from "react";
import { RelationshipMap } from "./RelationshipMap.tsx";
import type { Change, Entity, WorldEvent } from "../../../src/shared/types.ts";
import { api, errorText, portraitUrl } from "../api.ts";
import type { CardResult, Gap, WorldPatch, WorldView } from "../api.ts";
import { EntityEditor } from "./EntityEditor.tsx";
import { TypeForm } from "./TypeForm.tsx";

interface Props {
  view: WorldView;
  onPatch: (patch: WorldPatch) => Promise<void>;
  onChanges: (changes: Change[]) => Promise<WorldEvent[]>;
  /** Imports a character card into the world; throws with the server's message on failure. */
  onImportCard: (file: File) => Promise<CardResult>;
  /** Takes the world as the server answered it after its types changed. */
  onWorld: (view: WorldView) => void;
  /** Shows the changes waiting for the user's call. */
  onReview: () => void;
  /** An entry to open, asked for from elsewhere (a search result). */
  openEntry?: { id: string; n: number } | null;
}

const GAP_LABELS: Record<string, string> = { pronouns: "pronouns", wants: "what they want", voice: "example lines", secrets: "a secret in one block" };

type CardOutcome = { type: string; title: string; notes: string[]; error?: string };

export function WorldPanel({ view, onPatch, onChanges, onImportCard, onWorld, onReview, openEntry: asked }: Props) {
  const { world, template, entities } = view;
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [importing, setImporting] = useState(false);
  const [outcome, setOutcome] = useState<CardOutcome | null>(null);
  /** "new" while a type is being defined, or the id of the type being reshaped. */
  const [typing, setTyping] = useState<string | null>(null);
  // What a field of a type of the world's own can link to: every type but the two the reader is never shown.
  const linkable = Object.entries(template.types)
    .filter(([id]) => id !== "lore" && id !== "clock")
    .map(([id, def]) => ({ id, label: def.label }));
  const [typeError, setTypeError] = useState("");
  const [gaps, setGaps] = useState<Gap[]>([]);
  const [drafting, setDrafting] = useState(false);
  const [drafted, setDrafted] = useState<{ count: number; failed: string[]; error?: string } | null>(null);
  const cardInput = useRef<HTMLInputElement>(null);
  const cardButton = useRef<HTMLButtonElement>(null);
  const bookInput = useRef<HTMLInputElement>(null);
  const bookButton = useRef<HTMLButtonElement>(null);
  const open = entities.find((e) => e.id === openId);

  useEffect(() => {
    setOpenId(null);
    setAdding(null);
    setOutcome(null);
    setTyping(null);
    setTypeError("");
  }, [world.id]);

  // Declared after the reset above, so that an entry asked for as the tab opens is the one left showing.
  useEffect(() => {
    if (!asked || !entities.some((e) => e.id === asked.id)) return;
    setAdding(null);
    setTyping(null);
    setOpenId(asked.id);
  }, [asked?.n]);

  // Asked again whenever the record or the review queue changes, since either can close a gap.
  const stamp = `${entities.map((e) => `${e.id}:${Object.keys(e.data).length}`).join(",")}|${view.pending.length}`;
  useEffect(() => {
    let live = true;
    api.gaps(world.id).then(
      (g) => live && setGaps(g),
      () => live && setGaps([]),
    );
    return () => {
      live = false;
    };
  }, [world.id, stamp]);
  useEffect(() => setDrafted(null), [world.id]);

  const draft = async () => {
    setDrafting(true);
    setDrafted(null);
    try {
      const result = await api.draftGaps(world.id);
      onWorld(result);
      setDrafted({ count: result.drafted, failed: result.failed });
    } catch (err) {
      setDrafted({ count: 0, failed: [], error: errorText(err) });
    } finally {
      setDrafting(false);
    }
  };

  const importCard = async (file: File) => {
    setImporting(true);
    setOutcome(null);
    try {
      const card = await onImportCard(file);
      setOutcome({ type: "character", title: `Imported ${card.name}`, notes: card.notes });
    } catch (err) {
      setOutcome({ type: "character", title: "Could not import the card", notes: [], error: errorText(err) });
    } finally {
      setImporting(false);
    }
  };

  const importLorebook = async (file: File) => {
    setImporting(true);
    setOutcome(null);
    try {
      const { lorebook, ...next } = await api.importLorebook(world.id, file);
      onWorld(next);
      const what = `${lorebook.added} lore ${lorebook.added === 1 ? "entry" : "entries"}`;
      setOutcome({ type: "lore", title: lorebook.name ? `Imported ${what} from ${lorebook.name}` : `Imported ${what}`, notes: lorebook.notes });
    } catch (err) {
      setOutcome({ type: "lore", title: "Could not import the lorebook", notes: [], error: errorText(err) });
    } finally {
      setImporting(false);
    }
  };

  if (open && template.types[open.type]) {
    return (
      <EntityEditor
        entity={open}
        typeDef={template.types[open.type]!}
        entities={entities}
        isPlayer={world.playerId === open.id}
        card={open.type === "character" ? { url: (secrets) => api.cardUrl(world.id, open.id, secrets), hasSecrets: Array.isArray(open.data.secrets) && open.data.secrets.length > 0 } : undefined}
        pin={template.types[open.type]!.always || template.types[open.type]!.fields.always ? undefined : { on: world.settings.pinned.includes(open.id), set: async (on) => onWorld(await api.pin(world.id, open.id, on)) }}
        portrait={open.type === "character" ? { url: portraitUrl(view, open.id), set: async (file) => onWorld(file ? await api.setPortrait(world.id, open.id, file) : await api.removePortrait(world.id, open.id)) } : undefined}
        onBack={() => setOpenId(null)}
        onSave={async (changes) => void (await onChanges(changes))}
        onDelete={async () => {
          await onChanges([{ op: "delete", entityId: open.id }]);
          setOpenId(null);
        }}
      />
    );
  }

  const create = async (type: string) => {
    const name = newName.trim();
    if (!name) return;
    const events = await onChanges([{ op: "create", entityId: "", type, name }]);
    setAdding(null);
    setNewName("");
    const created = events[0]?.change.entityId;
    if (created) setOpenId(created);
  };

  const removeType = async (type: string) => {
    setTypeError("");
    try {
      onWorld(await api.deleteType(world.id, type));
    } catch (err) {
      setTypeError(errorText(err));
    }
  };

  return (
    <div className="world">
      <WorldDetails view={view} onPatch={onPatch} />
      {(gaps.length > 0 || drafted) && (
        <div className="card gaps" role="status">
          {gaps.length > 0 && (
            <>
              <p className="card-title">
                {gaps.length === 1 ? "1 character is" : `${gaps.length} characters are`} missing details the narrator leans on
              </p>
              <ul className="notes">
                {gaps.map((g) => (
                  <li key={g.entityId}>
                    {g.name}: {g.missing.map((m) => GAP_LABELS[m] ?? m).join(", ")}
                  </li>
                ))}
              </ul>
              <div className="card-actions">
                <button type="button" className="btn" disabled={drafting} onClick={() => void draft()}>
                  {drafting ? "Drafting" : "Draft them for me"}
                </button>
                <span className="card-meta">The model writes a suggestion for each. Nothing changes until you accept it in Review.</span>
              </div>
            </>
          )}
          {drafted?.error && <p className="banner-inline">{drafted.error}</p>}
          {drafted && !drafted.error && (
            <p className="card-meta">
              {drafted.count === 0 ? "The model drafted nothing usable." : `${drafted.count} ${drafted.count === 1 ? "suggestion is" : "suggestions are"} waiting.`}{" "}
              {drafted.failed.length > 0 && `No usable answer for ${drafted.failed.join(", ")}. `}
              {drafted.count > 0 && (
                <button type="button" className="link-btn" onClick={onReview}>
                  Open Review
                </button>
              )}
            </p>
          )}
        </div>
      )}
      {Object.entries(template.types).map(([type, def]) => {
        const group = entities.filter((e) => e.type === type);
        return (
          <section key={type} className="group">
            <header className="group-head">
              <h3>
                {def.plural} <span className="count">{group.length}</span>
              </h3>
              <span className="group-actions">
                {type === "character" && (
                  <>
                    <button type="button" className="link-btn" aria-expanded={mapOpen} onClick={() => setMapOpen((m) => !m)}>
                      {mapOpen ? "Hide map" : "Relationship map"}
                    </button>
                    <input
                      ref={cardInput}
                      type="file"
                      accept=".png,.json"
                      hidden
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) void importCard(file);
                      }}
                    />
                    <button type="button" ref={cardButton} className="link-btn" disabled={importing} onClick={() => cardInput.current?.click()}>
                      {importing ? "Importing" : "Import character card"}
                    </button>
                    <a className="link-btn" href={`/build?world=${world.id}`}>
                      Build an adventure
                    </a>
                  </>
                )}
                {type === "lore" && (
                  <>
                    <input
                      ref={bookInput}
                      type="file"
                      accept=".json"
                      hidden
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) void importLorebook(file);
                      }}
                    />
                    <button type="button" ref={bookButton} className="link-btn" disabled={importing} onClick={() => bookInput.current?.click()}>
                      {importing ? "Importing" : "Import lorebook"}
                    </button>
                  </>
                )}
                {def.custom && (
                  <button type="button" className="link-btn" onClick={() => setTyping(typing === type ? null : type)}>
                    {typing === type ? "Cancel edit" : "Edit type"}
                  </button>
                )}
                {def.custom && group.length === 0 && (
                  <button type="button" className="link-btn danger" onClick={() => void removeType(type)}>
                    Delete type
                  </button>
                )}
                {type === "clock" ? (
                  // One clock to a world. A world made before the Time entry existed has none until it is started here.
                  group.length === 0 && (
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => void onChanges([{ op: "create", entityId: "", type, name: "Now", data: { day: "Day 1" } }]).then((events) => setOpenId(events[0]?.change.entityId ?? null))}
                    >
                      Start keeping time
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => {
                      setAdding(adding === type ? null : type);
                      setNewName("");
                    }}
                  >
                    {adding === type ? "Cancel" : "+ Add"}
                  </button>
                )}
              </span>
            </header>
            {outcome?.type === type && (
              <div className="card import-result" role="status">
                <div className="group-head">
                  <p className="card-title">{outcome.title}</p>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="Dismiss"
                    onClick={() => {
                      setOutcome(null);
                      (type === "lore" ? bookButton : cardButton).current?.focus();
                    }}
                  >
                    &times;
                  </button>
                </div>
                {outcome.error && <p className="banner-inline">{outcome.error}</p>}
                {!outcome.error && outcome.notes.length === 0 && <p className="card-meta">No notes from the import.</p>}
                {outcome.notes.length > 0 && (
                  <ul className="notes">
                    {outcome.notes.map((n, i) => (
                      <li key={i}>{n}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {typing === type && (
              <TypeForm
                key={type}
                linkable={linkable}
                editing={{ id: type, def }}
                onCancel={() => setTyping(null)}
                onSave={async (input) => {
                  onWorld(await api.saveType(world.id, input));
                  setTyping(null);
                }}
              />
            )}
            {type === "character" && mapOpen && <RelationshipMap entities={entities} onOpen={setOpenId} />}
            {adding === type && (
              <form
                className="row"
                onSubmit={(e) => {
                  e.preventDefault();
                  void create(type);
                }}
              >
                <input type="text" autoFocus value={newName} placeholder={`${def.label} name`} aria-label={`New ${def.label.toLowerCase()} name`} onChange={(e) => setNewName(e.target.value)} />
                <button type="submit" className="btn" disabled={!newName.trim()}>
                  Create
                </button>
              </form>
            )}
            {group.length === 0 && adding !== type && <p className="muted">{type === "clock" ? "The day and the time of day are not being kept for this world." : "None yet."}</p>}
            <ul className="entity-list">
              {group.map((e) => (
                <li key={e.id}>
                  <button type="button" className={`entity-row${portraitUrl(view, e.id) ? " with-avatar" : ""}`} onClick={() => setOpenId(e.id)}>
                    {portraitUrl(view, e.id) && <img className="avatar" src={portraitUrl(view, e.id)} alt="" loading="lazy" />}
                    <span className="entity-name">
                      {e.name}
                      {world.playerId === e.id && <span className="tag">player</span>}
                      {world.settings.pinned.includes(e.id) && <span className="tag">pinned</span>}
                    </span>
                    <span className="entity-brief">{briefLine(e, view)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <section className="group">
        {typeError && <p className="banner-inline">{typeError}</p>}
        {typing === "new" ? (
          <TypeForm
            linkable={linkable}
            onCancel={() => setTyping(null)}
            onSave={async (input) => {
              onWorld(await api.saveType(world.id, input));
              setTyping(null);
            }}
          />
        ) : (
          <>
            <button type="button" className="link-btn" onClick={() => setTyping("new")}>
              + Add a type of your own
            </button>
            <p className="field-hint">Factions, ships, spells, house rules: anything this world keeps track of that the built-in types do not cover.</p>
          </>
        )}
      </section>
    </div>
  );
}

function briefLine(entity: Entity, view: WorldView): string {
  const def = view.template.types[entity.type];
  if (!def) return "";
  const nameOf = (id: string) => view.entities.find((e) => e.id === id)?.name ?? "";
  const parts: string[] = [];
  for (const field of [...def.brief, "location", "in_scene"]) {
    const fieldDef = def.fields[field];
    const value = entity.data[field];
    if (!fieldDef || field === "description" || field === "text" || parts.length >= 3) continue;
    if (typeof value === "string" && value) parts.push(fieldDef.kind === "ref" ? `${fieldDef.label.toLowerCase()} ${nameOf(value)}` : value);
    else if (value === true) parts.push(fieldDef.label.toLowerCase());
  }
  return [...new Set(parts)].join(" \u00b7 ");
}

function WorldDetails({ view, onPatch }: { view: WorldView; onPatch: (patch: WorldPatch) => Promise<void> }) {
  const { world, entities } = view;
  const [name, setName] = useState(world.name);
  const [premise, setPremise] = useState(world.premise);
  const [style, setStyle] = useState(world.style);
  const [playerId, setPlayerId] = useState(world.playerId ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setName(world.name);
    setPremise(world.premise);
    setStyle(world.style);
    setPlayerId(world.playerId ?? "");
  }, [world.id, world.name, world.premise, world.style, world.playerId]);

  const dirty = name.trim() !== world.name || premise !== world.premise || style !== world.style || playerId !== (world.playerId ?? "");
  const characters = entities.filter((e) => e.type === "character");

  return (
    <details className="group details" open={!world.premise || !world.playerId}>
      <summary>
        <h3>World details</h3>
        <span className="muted">{view.template.name}</span>
      </summary>
      <label className="field">
        <span className="field-label">Name</span>
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">Premise</span>
        <textarea rows={4} value={premise} onChange={(e) => setPremise(e.target.value)} />
        <span className="field-hint">Setting, tone and ground rules. Sent to the model every turn.</span>
      </label>
      <label className="field">
        <span className="field-label">Narration style</span>
        <textarea rows={3} value={style} onChange={(e) => setStyle(e.target.value)} />
        <span className="field-hint">How the narrator should write.</span>
      </label>
      <label className="field">
        <span className="field-label">Player character</span>
        <select value={playerId} onChange={(e) => setPlayerId(e.target.value)}>
          <option value="">(none)</option>
          {characters.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <span className="field-hint">The scene follows this character, and the narrator never acts for them.</span>
      </label>
      <div className="editor-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={!dirty || saving || !name.trim()}
          onClick={async () => {
            setSaving(true);
            try {
              await onPatch({ name: name.trim(), premise, style, playerId: playerId || null });
            } finally {
              setSaving(false);
            }
          }}
        >
          {saving ? "Saving" : dirty ? "Save details" : "Saved"}
        </button>
      </div>
    </details>
  );
}
