import type { StudioEffectCatalogItem } from '../../services/studioApi';

/** Classify exact visual motion animation type from effect id, name, and tags */
export function getEffectVisualType(effect: StudioEffectCatalogItem): {
  type: string;
  label: string;
} {
  const id = effect.id.toLowerCase();
  const name = effect.name.toLowerCase();
  const tags = effect.tags.map(t => t.toLowerCase());
  const all = `${id} ${name} ${tags.join(' ')}`;

  // Directional Slide
  if (all.includes('left') || all.includes('from right')) return { type: 'slide-left', label: 'SLIDE ←' };
  if (all.includes('right') || all.includes('from left')) return { type: 'slide-right', label: 'SLIDE →' };
  if (all.includes('up') || all.includes('rise')) return { type: 'slide-up', label: 'SLIDE ↑' };
  if (all.includes('down') || all.includes('descend')) return { type: 'slide-down', label: 'SLIDE ↓' };

  // Motions
  if (all.includes('drop') || all.includes('gravity')) return { type: 'drop', label: 'DROP ↓' };
  if (all.includes('spin') || all.includes('vortex') || all.includes('spiral')) return { type: 'spin', label: 'SPIN ↻' };
  if (all.includes('tilt') || all.includes('flip')) return { type: 'tilt', label: 'TILT ⤹' };
  if (all.includes('fade') || all.includes('dissolve') || all.includes('opacity')) return { type: 'fade', label: 'FADE' };
  if (all.includes('pop') || all.includes('elastic') || all.includes('bounce') || all.includes('hop')) return { type: 'pop', label: 'BOUNCE' };
  if (all.includes('zoom') || all.includes('scale') || all.includes('punch')) return { type: 'zoom', label: 'ZOOM' };

  // Kinetic
  if (all.includes('typewriter') || all.includes('letter')) return { type: 'typewriter', label: 'TYPEWRITER' };
  if (all.includes('glitch') || all.includes('chromatic')) return { type: 'glitch', label: 'GLITCH' };
  if (all.includes('pulse') || all.includes('heartbeat') || all.includes('thump') || all.includes('breathing')) return { type: 'pulse', label: 'PULSE' };
  if (all.includes('wave')) return { type: 'wave', label: 'WAVE' };

  // Camera
  if (all.includes('shake') || all.includes('jitter')) return { type: 'shake', label: 'SHAKE' };
  if (all.includes('dolly') || all.includes('pan') || all.includes('whip')) return { type: 'dolly', label: 'DOLLY' };

  // Accent
  if (all.includes('arrow') || all.includes('pointer')) return { type: 'arrow', label: 'ARROW ➔' };
  if (all.includes('target') || all.includes('reticle') || all.includes('crosshair')) return { type: 'reticle', label: 'TARGET ◎' };
  if (all.includes('badge') || all.includes('pill') || all.includes('capsule')) return { type: 'badge', label: 'BADGE' };
  if (all.includes('underline') || all.includes('rule') || all.includes('bar')) return { type: 'rule', label: 'RULE ━' };
  if (all.includes('spark') || all.includes('star') || all.includes('shine') || all.includes('cross')) return { type: 'spark', label: 'SPARK ✦' };
  if (all.includes('shimmer') || all.includes('sheen') || all.includes('sweep') || all.includes('specular')) return { type: 'shimmer', label: 'SHIMMER' };

  // Transition & Background
  if (all.includes('wipe')) return { type: 'wipe', label: 'WIPE ◧' };
  if (all.includes('grid') || all.includes('mesh')) return { type: 'grid', label: 'GRID' };
  if (all.includes('drift') || all.includes('stars')) return { type: 'stars', label: 'STARS' };

  // Fallbacks by category
  if (effect.category === 'exit') return { type: 'exit-fade', label: 'OUT' };
  if (effect.category === 'kinetic-typography') return { type: 'pulse', label: 'KINETIC' };
  if (effect.category === 'camera') return { type: 'shake', label: 'CAMERA' };
  if (effect.category === 'transition') return { type: 'wipe', label: 'TRANSITION' };
  if (effect.category === 'background') return { type: 'stars', label: 'BACKGROUND' };
  if (effect.category === 'graphic-accent') return { type: 'shimmer', label: 'ACCENT' };

  return { type: 'fade', label: 'MOTION' };
}
