import type { Change, FieldValue, Template } from "../shared/types.ts";
import type { EntityMap } from "./events.ts";
import { newId, norm } from "./util.ts";

/** An entity written by hand, with references given as names instead of ids. */
export interface SeedSpec {
  type: string;
  name: string;
  data?: Record<string, FieldValue>;
}

/** Turns hand-written specs into create changes, resolving names to ids. Specs may refer to each other in any order. */
export function seedChanges(template: Template, specs: SeedSpec[], existing?: EntityMap): Change[] {
  const ids = new Map<string, string>();
  for (const e of existing?.values() ?? []) ids.set(`${e.type}:${norm(e.name)}`, e.id);
  const fresh = specs.map((s) => {
    if (!template.types[s.type]) throw new Error(`Unknown entity type "${s.type}" for ${s.name}`);
    const id = newId();
    ids.set(`${s.type}:${norm(s.name)}`, id);
    return id;
  });
  const ref = (type: string | undefined, name: string, owner: string) => {
    const id = ids.get(`${type}:${norm(name)}`);
    if (!id) throw new Error(`${owner} refers to unknown ${type} "${name}"`);
    return id;
  };

  return specs.map((s, i) => {
    const data: Record<string, FieldValue> = {};
    for (const [field, value] of Object.entries(s.data ?? {})) {
      const def = template.types[s.type]!.fields[field];
      if (!def) throw new Error(`${s.name} has unknown field "${field}"`);
      if (def.kind === "ref" && typeof value === "string") data[field] = ref(def.refType, value, s.name);
      else if (def.kind === "list" && def.refType && Array.isArray(value)) data[field] = value.map((v) => ref(def.refType, v, s.name));
      else if (def.kind === "map" && def.keyRefType && typeof value === "object" && !Array.isArray(value))
        data[field] = Object.fromEntries(Object.entries(value).map(([k, v]) => [ref(def.keyRefType, k, s.name), v]));
      else data[field] = value;
    }
    return { op: "create", entityId: fresh[i]!, type: s.type, name: s.name, data };
  });
}
