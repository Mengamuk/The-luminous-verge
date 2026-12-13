// Restrictive inventory: N ordinary slots, one object per slot, no stacking, separate equipment slots.
import { uid, GameError, assert } from './util.js';

export function makeItem(content, defId, extra = {}) {
  const def = content.itemDef(defId);
  assert(def, `Unknown item ${defId}`, 500);
  const item = { iid: uid('it'), defId, kind: def.kind, ...extra };
  if (def.kind === 'equipment') item.durability = def.durability ?? 10;
  return item;
}

export const slotCapacity = (content) => content.config.inventory.slots;
export const slotsUsed = (char) => char.inventory.length;
export const freeSlots = (content, char) => slotCapacity(content) - char.inventory.length;
export const hasRoom = (content, char) => freeSlots(content, char) > 0;

export function addToInventory(content, char, item) {
  if (!hasRoom(content, char)) throw new GameError('Your pack is full. Every slot holds exactly one thing. Drop something first.', 409, 'inventory_full');
  char.inventory.push(item);
  return item;
}

export function findInInventory(char, iid) {
  return char.inventory.find((i) => i.iid === iid) || null;
}

export function removeFromInventory(char, iid) {
  const idx = char.inventory.findIndex((i) => i.iid === iid);
  if (idx < 0) throw new GameError('You are not carrying that.', 404, 'no_item');
  return char.inventory.splice(idx, 1)[0];
}

export function discard(char, iid) {
  return removeFromInventory(char, iid);
}

export function isEquipSlot(content, slot) { return content.config.inventory.equipmentSlots.includes(slot); }

// Equip a relic from the pack into a relic slot (frees its pack slot: that is the intended trade-off).
export function equipRelic(content, char, iid, slot) {
  assert(slot === 'relic1' || slot === 'relic2', 'Relics go in relic slots.');
  const item = findInInventory(char, iid);
  assert(item && item.kind === 'relic', 'That is not a relic in your pack.');
  if (char.equipment[slot]) {
    // swap: put the old one into the freed pack slot
    removeFromInventory(char, iid);
    char.inventory.push(char.equipment[slot]);
  } else removeFromInventory(char, iid);
  char.equipment[slot] = item;
  return item;
}

export function unequipRelic(content, char, slot) {
  assert(slot === 'relic1' || slot === 'relic2', 'Only relics can be put back in the pack.');
  const item = char.equipment[slot];
  assert(item, 'Nothing equipped there.');
  addToInventory(content, char, item);
  char.equipment[slot] = null;
  return item;
}

// Gear (weapon/tool/armor) comes from the camp armoury: unlimited, free, but only one per slot.
export function takeFromArmoury(content, char, defId) {
  const def = content.equipment[defId];
  assert(def, 'The armoury does not have that.');
  assert((content.config.camp.armoury || []).includes(defId), 'The armoury does not have that.');
  const slot = def.slot || 'tool';
  char.equipment[slot] = makeItem(content, defId);
  return char.equipment[slot];
}

export function drawFromStores(content, char, defId) {
  assert(content.config.camp.stores.includes(defId), 'Camp stores do not carry that.');
  return addToInventory(content, char, makeItem(content, defId));
}

export function summarise(content, char) {
  return { used: slotsUsed(char), capacity: slotCapacity(content), free: freeSlots(content, char) };
}
