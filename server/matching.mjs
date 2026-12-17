import { randomInt } from 'node:crypto';

function shuffled(values, random = randomInt) {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function eligible(exclusions) {
  const blocked = new Map();
  for (const [giver, receiver] of exclusions) {
    if (!blocked.has(giver)) blocked.set(giver, new Set());
    blocked.get(giver).add(receiver);
  }
  return (giver, receiver) => giver !== receiver && !blocked.get(giver)?.has(receiver);
}

export function validMatching(people, exclusions, assignment) {
  const allowed = eligible(exclusions);
  const ids = new Set(people);
  const entries = Object.entries(assignment);
  return ids.size === people.length && entries.length === people.length &&
    new Set(Object.values(assignment)).size === people.length &&
    entries.every(([giver, receiver]) => ids.has(giver) && ids.has(receiver) && allowed(giver, receiver));
}

export function draw(people, exclusions, random = randomInt) {
  if (people.length < 2) return null;
  const allowed = eligible(exclusions);
  const edges = new Map(people.map(giver => [
    giver, shuffled(people.filter(receiver => allowed(giver, receiver)), random)
  ]));
  const matched = new Map();
  function augment(giver, seen) {
    for (const receiver of edges.get(giver)) {
      if (seen.has(receiver)) continue;
      seen.add(receiver);
      if (!matched.has(receiver) || augment(matched.get(receiver), seen)) {
        matched.set(receiver, giver);
        return true;
      }
    }
    return false;
  }
  for (const giver of shuffled(people, random)) {
    if (!augment(giver, new Set())) return null;
  }
  const assignment = Object.fromEntries([...matched].map(([receiver, giver]) => [giver, receiver]));
  return validMatching(people, exclusions, assignment) ? assignment : null;
}

export function repair(people, exclusions, before, leaving) {
  const remaining = people.filter(id => id !== leaving);
  if (remaining.length < 2 || remaining.length === people.length || !validMatching(people, exclusions, before)) return null;
  const allowed = eligible(exclusions);
  const target = before[leaving];
  const first = remaining.find(id => before[id] === leaving);
  const matched = new Map(remaining.filter(id => id !== first).map(id => [before[id], id]));
  const queue = [first];
  const previous = new Map();
  for (const giver of queue) {
    for (const receiver of remaining) {
      if (previous.has(receiver) || before[giver] === receiver || !allowed(giver, receiver)) continue;
      previous.set(receiver, giver);
      if (receiver === target) {
        const assignment = Object.fromEntries(remaining.map(id => [id, before[id]]));
        let current = receiver;
        while (current !== leaving) {
          const owner = previous.get(current);
          assignment[owner] = current;
          current = before[owner];
        }
        if (!validMatching(remaining, exclusions, assignment)) return null;
        return { assignment, changed: remaining.filter(id => before[id] !== assignment[id]) };
      }
      queue.push(matched.get(receiver));
    }
  }
  return null;
}
