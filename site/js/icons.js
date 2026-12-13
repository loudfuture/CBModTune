// Icônes SVG au trait, inline (aucune dépendance externe). 24×24, currentColor.
const P = {
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"/><circle cx="17" cy="9" r="2.5"/><path d="M16.5 14.2c2.9.3 5 2.4 5 5.8"/>',
  heart: '<path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.3 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/>',
  flag: '<path d="M5 21V4"/><path d="M5 4h12l-2.5 4 2.5 4H5"/>',
  cube: '<path d="M12 2.8 20 7v10l-8 4.2L4 17V7z"/><path d="M4 7l8 4.2L20 7M12 11.2V21"/>',
  shield: '<path d="M12 3 19 6v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/>',
  briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5h6v2M3 12.5h18"/>',
  crosshair: '<circle cx="12" cy="12" r="8"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>',
  drop: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
  car: '<path d="M3.5 16.5V12l2.2-5h12.6l2.2 5v4.5z"/><path d="M3.5 12h17"/><circle cx="7.5" cy="16.5" r="1.8"/><circle cx="16.5" cy="16.5" r="1.8"/>',
  coins: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6"/><path d="M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/>',
  walk: '<circle cx="13" cy="4.5" r="1.8"/><path d="m9 21 2.6-6.2 2.4 2.4V21"/><path d="m11.6 14.8 1.1-5.3 2.8 3h3"/><path d="M12.7 9.5 9.2 11l-1.6 3"/>',
  swords: '<path d="M4 4l9.5 9.5M20 4l-9.5 9.5"/><path d="m11 16-3 3m-2-2 3-3M13 16l3 3m2-2-3-3"/><path d="M4 20l2-2M20 20l-2-2"/>',
  building: '<path d="M4 21V5l7-2v18"/><path d="M11 9h9v12"/><path d="M3 21h18"/><path d="M7 8h1M7 12h1M7 16h1M15 13h1M15 17h1"/>',
  chat: '<path d="M4 5h16v11H9.5L4 20z"/><path d="M8 9.5h8M8 12.5h5"/>',
  bookmark: '<path d="M6 3h12v18l-6-4-6 4z"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18h2"/>',
  userplus: '<circle cx="10" cy="8" r="3.5"/><path d="M3.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"/><path d="M19 8v6M16 11h6"/>',
  skull: '<path d="M12 3a7 7 0 0 0-7 7c0 2.5 1.2 4 2.5 5v3h9v-3c1.3-1 2.5-2.5 2.5-5a7 7 0 0 0-7-7z"/><circle cx="9.5" cy="10.5" r="1.3"/><circle cx="14.5" cy="10.5" r="1.3"/><path d="M10.5 18v3M13.5 18v3"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.8-4.4 4.3 1 6.1L12 17l-5.4 2.8 1-6.1-4.4-4.3 6.1-.8z"/>',
  tag: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8" r="1.3"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  book: '<path d="M4 4h6a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4z"/><path d="M20 4h-6a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h6z"/>',
  home: '<path d="M3 11 12 3l9 8"/><path d="M5 10v10h14V10"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  chart: '<path d="M5 20V11M11 20V5M17 20v-7M2 20h20"/>',
  trend: '<path d="m3 17 6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  play: '<path d="M7 4v16l13-8z"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8 12.2 2.8 2.8L16 9.5"/>',
  alert: '<path d="M12 3.5 2.5 20h19z"/><path d="M12 10v4.5M12 17.2h.01"/>',
  x: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>',
  minus: '<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>',
  trophy: '<path d="M8 3h8v6a4 4 0 0 1-8 0z"/><path d="M8 5H4.5v1.5A3.5 3.5 0 0 0 8 10M16 5h3.5v1.5A3.5 3.5 0 0 1 16 10"/><path d="M12 13v4M8 21h8M9.5 17h5"/>',
  bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>',
  pin: '<path d="M9 3h6l-1 6 4 4H6l4-4z"/><path d="M12 13v8"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  swap: '<path d="M4 9h14l-4-4M20 15H6l4 4"/>',
  monitor: '<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M8 20h8M12 16v4"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/>',
  cloud: '<path d="M7 18h10a4 4 0 0 0 .6-8A6 6 0 0 0 6.2 9.5 4.3 4.3 0 0 0 7 18z"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="9.5" r="1.7"/><path d="m21 16-5-5-9 9"/>',
  tree: '<path d="M12 3 6 11h3l-4 6h14l-4-6h3z"/><path d="M12 17v4"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 21c0-4.1 3.4-7 7.5-7s7.5 2.9 7.5 7"/>',
};

export function icon(name, cls = '') {
  return `<svg class="ic${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] ?? P.cube}</svg>`;
}

export const DOMAIN_ICON = {
  population: 'users', relations: 'heart', factions: 'flag', evenements: 'cube', criminalite: 'shield',
  graphismes: 'monitor', carriere: 'briefcase', combat: 'crosshair', survie: 'drop', mobilite: 'car', economie: 'coins', camera: 'user',
};

export const CAP_ICON = {
  'population.gangs.motorized': 'car', 'population.gangs.pedestrian': 'walk', 'population.clashes': 'swords',
  'population.crowd': 'building', 'events.emergent': 'bolt', 'combat.reinforcements': 'users',
  'relations.dialogue.generative': 'chat', 'relations.memory': 'bookmark', 'relations.companions.physical': 'userplus',
  'relations.companions.conversation': 'chat', 'relations.communications': 'phone',
  'factions.persistence': 'flag', 'factions.extinction': 'skull', 'factions.rivalries': 'crosshair',
  'graphics.ambiance': 'sun', 'graphics.grading': 'sliders', 'graphics.weather': 'cloud', 'graphics.pbr': 'bulb', 'graphics.lights': 'bolt',
  'graphics.reflections': 'star', 'graphics.textures': 'image', 'graphics.materials': 'cube', 'graphics.lod': 'tree', 'graphics.shaders': 'grid',
  'graphics.rain': 'drop', 'graphics.glass': 'monitor',
  'survival.needs': 'drop', 'survival.fatigue': 'trend', 'mobility.simulation': 'car', 'mobility.flight': 'cloud', 'economy.market': 'coins',
  'camera.thirdperson': 'user', 'combat.variety': 'users', 'combat.stealth': 'minus', 'combat.humanity': 'heart', 'career.faction': 'flag',
  'crime.identification': 'user', 'crime.police': 'shield', 'crime.consequences': 'bookmark',
  'career.contracts': 'briefcase', 'career.progression': 'trend', 'career.bounty': 'crosshair', 'career.cartheft': 'car',
  'combat.ai': 'swords', 'combat.traits': 'tag',
  'factions.reputation': 'star', 'factions.affiliation': 'tag', 'story.main': 'book',
};

export const TAB_ICON = { profil: 'user', modules: 'layers', combinaisons: 'link', impact: 'grid', evolution: 'chart' };
