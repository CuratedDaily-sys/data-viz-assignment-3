const hubId = 'doris-duke-foundation';
const turn = Math.PI * (3 - Math.sqrt(5));
const extentPadding = 7;
const nodeGap = 3;
const minimumTemperature = .04;

function idHash(id) {
  let hash = 2166136261;
  for (const char of id) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  return hash >>> 0;
}

function contain(value, radius, extent) {
  const inset = Math.min(extent / 2, radius + extentPadding);
  return Math.max(inset, Math.min(extent - inset, value));
}

function bound(node, width, height) {
  const x = contain(node.x, node.radius, width);
  const y = contain(node.y, node.radius, height);
  if (x !== node.x) node.vx = 0;
  if (y !== node.y) node.vy = 0;
  node.x = x;
  node.y = y;
}

export function createForceLayout(records, edges, { width, height, centers }) {
  width = Math.max(1, width);
  height = Math.max(1, height);
  const groups = [...new Set(records.flatMap(record => [...(record.groups ?? [])]))];
  const buckets = new Map();
  const groupCenter = new Map(groups.map((group, index) => {
    const angle = Math.PI + index * 2 * Math.PI / groups.length;
    const fallback = [.5 + .25 * Math.cos(angle), .5 + .26 * Math.sin(angle)];
    const point = centers instanceof Map ? centers.get(group) : centers?.[group];
    return [group, point ?? fallback];
  }));
  let temperature = 1;

  const nodes = records.map(record => {
    const memberships = [...new Set(record.groups ?? [])].sort();
    const positions = memberships.map(group => groupCenter.get(group));
    const average = axis => positions.length
      ? positions.reduce((sum, position) => sum + position[axis], 0) / positions.length
      : .5;
    const hub = record.id === hubId;
    const node = {
      ...record,
      radius: Math.max(1, record.radius ?? 1),
      degree: Math.max(1, record.degree || 0),
      anchorX: hub ? .5 : average(0),
      anchorY: hub ? .5 : average(1),
      anchorStrength: memberships.length > 1 ? .034 : .022,
      hash: idHash(record.id),
      x: Number.isFinite(record.x) ? record.x : null,
      y: Number.isFinite(record.y) ? record.y : null,
      vx: 0,
      vy: 0,
      pinned: hub,
    };
    if (!hub) {
      const key = JSON.stringify(memberships);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(node);
    }
    return node;
  });
  const byId = new Map(nodes.map(node => [node.id, node]));
  const hub = byId.get(hubId);
  if (hub) {
    hub.x = width / 2;
    hub.y = height / 2;
  }

  for (const bucket of buckets.values()) {
    bucket.sort((a, b) => a.hash - b.hash);
    const averageRadius = bucket.reduce((sum, node) => sum + node.radius, 0) / bucket.length;
    const spread = Math.min(Math.min(width, height) * .31, Math.sqrt(bucket.length) * (averageRadius + 9));
    bucket.forEach((node, index) => {
      const angle = index * turn + (bucket[0].hash % 360) * Math.PI / 180;
      const distance = Math.sqrt((index + .4) / bucket.length) * spread;
      node.x ??= node.anchorX * width + Math.cos(angle) * distance;
      node.y ??= node.anchorY * height + Math.sin(angle) * distance;
      bound(node, width, height);
    });
  }

  const links = [];
  for (const { source, target, count } of edges) {
    const a = byId.get(source);
    const b = byId.get(target);
    if (!a || !b || a === b) continue;
    const throughHub = a === hub || b === hub;
    const degreeFactor = Math.sqrt(a.degree) + Math.sqrt(b.degree);
    const weight = Math.sqrt(Math.max(1, count ?? 1));
    links.push({
      a,
      b,
      strength: (throughHub ? .012 : .17) * weight / degreeFactor,
      length: (throughHub ? 90 : 38) + 3 * degreeFactor + a.radius + b.radius,
    });
  }

  function applyLinks() {
    for (const { a, b, strength, length } of links) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const distance = Math.hypot(dx, dy);
      if (distance < .001) continue;
      const pull = (distance - length) * strength * temperature / distance;
      a.vx += dx * pull;
      a.vy += dy * pull;
      b.vx -= dx * pull;
      b.vy -= dy * pull;
    }
  }

  function repel() {
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const squared = dx * dx + dy * dy;
        if (squared < .000001) continue;
        const force = 215 * temperature / (Math.max(64, squared) * Math.sqrt(squared));
        a.vx -= dx * force;
        a.vy -= dy * force;
        b.vx += dx * force;
        b.vy += dy * force;
      }
    }
  }

  function separate() {
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        if (a.pinned && b.pinned) continue;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const gap = a.radius + b.radius + nodeGap;
        const squared = dx * dx + dy * dy;
        if (squared >= gap * gap) continue;
        let distance = Math.sqrt(squared);
        if (distance < .001) {
          const angle = ((a.hash ^ b.hash) >>> 0) % 360 * Math.PI / 180;
          dx = Math.cos(angle) * .001;
          dy = Math.sin(angle) * .001;
          distance = .001;
        }
        const separation = (gap - distance) / distance;
        const share = a.pinned || b.pinned ? 1 : .5;
        if (!a.pinned) {
          a.x -= dx * separation * share;
          a.y -= dy * separation * share;
        }
        if (!b.pinned) {
          b.x += dx * separation * share;
          b.y += dy * separation * share;
        }
      }
    }
  }

  function step(iterations = 1) {
    for (let i = 0; i < iterations && temperature >= minimumTemperature; i++) {
      applyLinks();
      repel();
      for (const node of nodes) {
        if (node.pinned) {
          node.vx = 0;
          node.vy = 0;
          continue;
        }
        const pull = node.anchorStrength * temperature;
        node.vx = (node.vx + (width * node.anchorX - node.x) * pull) * .69;
        node.vy = (node.vy + (height * node.anchorY - node.y) * pull) * .69;
        const speed = Math.hypot(node.vx, node.vy);
        const movement = Math.min(1, (2 + 10 * temperature) / Math.max(speed, 1));
        node.vx *= movement;
        node.vy *= movement;
        node.x += node.vx;
        node.y += node.vy;
      }
      separate();
      separate();
      for (const node of nodes) bound(node, width, height);
      temperature *= .974;
    }
    return temperature >= minimumTemperature;
  }

  function heat() {
    temperature = 1;
  }

  function resize(nextWidth, nextHeight) {
    if (nextWidth <= 0 || nextHeight <= 0) return;
    if (width === nextWidth && height === nextHeight) return;
    for (const node of nodes) {
      node.x *= nextWidth / width;
      node.y *= nextHeight / height;
      node.vx = 0;
      node.vy = 0;
      bound(node, nextWidth, nextHeight);
    }
    width = nextWidth;
    height = nextHeight;
    if (hub) {
      hub.x = width / 2;
      hub.y = height / 2;
    }
    heat();
  }

  function pin(id, x, y) {
    const node = byId.get(id);
    if (!node || node === hub) return;
    node.pinned = true;
    node.x = x;
    node.y = y;
    node.vx = 0;
    node.vy = 0;
    bound(node, width, height);
    heat();
  }

  function release(id) {
    const node = byId.get(id);
    if (!node || node === hub) return;
    node.pinned = false;
    heat();
  }

  step(4);
  return { nodes, step, resize, pin, release, heat };
}
