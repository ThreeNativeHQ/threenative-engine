import { guides, validLockGroupName } from "./curves.js";
import type { IHairRecipe } from "./types.js";

// An absent mask allows every guide. An empty mask protects every guide.
// Adding to a fresh selection starts from the stroke. Removing starts from all.
export function selectGuides(
  current: ReadonlySet<number> | undefined,
  ids: Iterable<number>,
  mode: "Replace" | "Add" | "Remove",
  count = guides,
): Set<number> {
  if (mode === "Replace") {
    const replaced = new Set<number>();
    for (const id of ids) {
      if (!Number.isInteger(id) || id < 0 || id >= count)
        throw new Error("Invalid hair guide reference.");
      replaced.add(id);
    }
    return replaced;
  }
  const next = new Set(current);
  if (!current && mode === "Remove") for (let i = 0; i < count; i += 1) next.add(i);
  for (const id of ids) {
    if (!Number.isInteger(id) || id < 0 || id >= count)
      throw new Error("Invalid hair guide reference.");
    if (mode === "Remove") next.delete(id);
    else next.add(id);
  }
  return next;
}

// Save or update a named guide group, or remove it with index -1 when
// deleting. Names stay unique case-insensitively and groups cap at 128.
export function writeLockGroup(
  groom: IHairRecipe,
  name: string | undefined,
  ids: Iterable<number>,
  index = -1,
  deleting = false,
): number {
  const next = (groom.lockGroups ?? []).slice();
  if (deleting) {
    if (!Number.isInteger(index) || index < 0 || index >= next.length)
      throw new Error("Invalid lock group index.");
    next.splice(index, 1);
    if (next.length) groom.lockGroups = next;
    else groom.lockGroups = undefined;
    return -1;
  }
  if (!validLockGroupName(name)) throw new Error("Invalid lock group name.");
  const sorted = [...ids].sort((a, b) => a - b);
  if (!sorted.length || sorted.length > guides || new Set(sorted).size !== sorted.length)
    throw new Error("Invalid lock group selection.");
  for (const id of sorted)
    if (!Number.isInteger(id) || id < 0 || id >= guides)
      throw new Error("Invalid hair guide reference.");
  const duplicate = next.some(
    (group, i) => i !== index && group.name.toLowerCase() === name.toLowerCase(),
  );
  if (duplicate) throw new Error("Duplicate lock group name.");
  if (index < 0 && next.length >= 128) throw new Error("Delete a group to save another.");
  if (!Number.isInteger(index) || (index >= 0 && index >= next.length))
    throw new Error("Invalid lock group index.");
  const at = index < 0 ? next.length : index;
  next[at] = { name, guides: sorted };
  groom.lockGroups = next;
  return at;
}
