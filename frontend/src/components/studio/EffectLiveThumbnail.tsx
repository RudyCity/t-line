import type { StudioEffectCatalogItem } from '../../services/studioApi';
import { getEffectVisualType } from './effectVisualType';

/** Embedded live animation thumbnail showcasing the exact visual motion style of each effect */
export function EffectLiveThumbnail({
  effect,
  isActive,
  isPreviewing,
}: {
  effect: StudioEffectCatalogItem;
  isActive: boolean;
  isPreviewing: boolean;
}) {
  const v = getEffectVisualType(effect);

  return (
    <div className="relative h-20 w-full overflow-hidden rounded-md bg-[#07090f] border border-[#1b1f2d] flex items-center justify-center select-none group-hover:border-cyan-500/40 transition-all">
      {/* Studio Canvas Stage Background Grid */}
      <div
        className="absolute inset-0 opacity-15 pointer-events-none"
        style={{
          backgroundImage:
            'radial-gradient(circle at 1px 1px, rgba(255,255,255,0.4) 1px, transparent 0)',
          backgroundSize: '10px 10px',
        }}
      />

      {/* 1. Slide Directions */}
      {v.type === 'slide-left' && (
        <div
          className="flex h-7 px-3 items-center justify-center rounded border border-emerald-500/60 bg-emerald-950/70 shadow-md text-[9px] font-bold text-emerald-300"
          style={{ animation: 'efSlideLeft 2.2s cubic-bezier(0.2, 0.8, 0.2, 1) infinite' }}
        >
          <span>{v.label}</span>
        </div>
      )}
      {v.type === 'slide-right' && (
        <div
          className="flex h-7 px-3 items-center justify-center rounded border border-emerald-500/60 bg-emerald-950/70 shadow-md text-[9px] font-bold text-emerald-300"
          style={{ animation: 'efSlideRight 2.2s cubic-bezier(0.2, 0.8, 0.2, 1) infinite' }}
        >
          <span>{v.label}</span>
        </div>
      )}
      {v.type === 'slide-up' && (
        <div
          className="flex h-7 px-3 items-center justify-center rounded border border-emerald-500/60 bg-emerald-950/70 shadow-md text-[9px] font-bold text-emerald-300"
          style={{ animation: 'efSlideUp 2.2s cubic-bezier(0.2, 0.8, 0.2, 1) infinite' }}
        >
          <span>{v.label}</span>
        </div>
      )}
      {v.type === 'slide-down' && (
        <div
          className="flex h-7 px-3 items-center justify-center rounded border border-emerald-500/60 bg-emerald-950/70 shadow-md text-[9px] font-bold text-emerald-300"
          style={{ animation: 'efSlideDown 2.2s cubic-bezier(0.2, 0.8, 0.2, 1) infinite' }}
        >
          <span>{v.label}</span>
        </div>
      )}

      {/* 2. Drop / Gravity Bounce */}
      {v.type === 'drop' && (
        <div
          className="flex h-7 px-3 items-center justify-center rounded border border-emerald-500/60 bg-emerald-950/70 shadow-md text-[9px] font-bold text-emerald-300"
          style={{ animation: 'efDrop 2.2s ease-in-out infinite' }}
        >
          <span>{v.label}</span>
        </div>
      )}

      {/* 3. Spin & Vortex */}
      {v.type === 'spin' && (
        <div
          className="flex h-8 w-12 items-center justify-center rounded border border-cyan-500/60 bg-cyan-950/70 shadow-md text-[9px] font-bold text-cyan-300"
          style={{ animation: 'efSpin 2.4s cubic-bezier(0.2, 0.8, 0.2, 1) infinite' }}
        >
          <span>↻ 360°</span>
        </div>
      )}

      {/* 4. Tilt / Flip */}
      {v.type === 'tilt' && (
        <div
          className="flex h-7 px-3 items-center justify-center rounded border border-emerald-500/60 bg-emerald-950/70 shadow-md text-[9px] font-bold text-emerald-300"
          style={{ animation: 'efTilt 2.2s ease-in-out infinite' }}
        >
          <span>{v.label}</span>
        </div>
      )}

      {/* 5. Fade In & Exit Fade */}
      {(v.type === 'fade' || v.type === 'exit-fade') && (
        <div
          className={`flex h-7 px-3 items-center justify-center rounded border shadow-md text-[9px] font-bold ${
            v.type === 'exit-fade'
              ? 'border-rose-500/60 bg-rose-950/70 text-rose-300'
              : 'border-emerald-500/60 bg-emerald-950/70 text-emerald-300'
          }`}
          style={{
            animation:
              v.type === 'exit-fade'
                ? 'efExit 2.2s ease-in-out infinite'
                : 'efFade 2.2s ease-in-out infinite',
          }}
        >
          <span>{v.label}</span>
        </div>
      )}

      {/* 6. Elastic Pop / Bounce */}
      {v.type === 'pop' && (
        <div
          className="flex h-7 px-3 items-center justify-center rounded border border-emerald-500/60 bg-emerald-950/70 shadow-md text-[9px] font-bold text-emerald-300"
          style={{ animation: 'efPop 2.2s cubic-bezier(0.34, 1.56, 0.64, 1) infinite' }}
        >
          <span>{v.label}</span>
        </div>
      )}

      {/* 7. Zoom / Scale */}
      {v.type === 'zoom' && (
        <div
          className="flex h-7 px-3 items-center justify-center rounded border border-cyan-500/60 bg-cyan-950/70 shadow-md text-[9px] font-bold text-cyan-300"
          style={{ animation: 'efZoom 2.2s ease-in-out infinite' }}
        >
          <span>{v.label}</span>
        </div>
      )}

      {/* 8. Glitch */}
      {v.type === 'glitch' && (
        <div
          className="flex items-center justify-center px-3 py-1 rounded bg-black/80 border border-cyan-400 font-mono text-[11px] font-black tracking-widest text-white shadow-md"
          style={{ animation: 'efGlitch 1.2s steps(2) infinite' }}
        >
          <span>GLITCH</span>
        </div>
      )}

      {/* 9. Typewriter */}
      {v.type === 'typewriter' && (
        <div className="flex items-center gap-0.5 px-2 py-1 rounded bg-cyan-950/70 border border-cyan-500/50 font-mono text-[10px] text-cyan-300">
          <span className="font-bold">TEXT</span>
          <span className="animate-ping font-bold text-white">_</span>
        </div>
      )}

      {/* 10. Pulse / Heartbeat */}
      {v.type === 'pulse' && (
        <div
          className="flex items-center gap-1 px-3 py-1 rounded-full bg-cyan-950/80 border border-cyan-400 text-[10px] font-black text-cyan-300 shadow-sm"
          style={{ animation: 'efPulse 1.6s ease-in-out infinite' }}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" />
          <span>PULSE</span>
        </div>
      )}

      {/* 11. Camera Shake */}
      {v.type === 'shake' && (
        <div
          className="relative h-11 w-20 rounded border border-dashed border-amber-500/60 bg-amber-950/30 flex items-center justify-center"
          style={{ animation: 'efCameraShake 1.8s ease-in-out infinite' }}
        >
          <div className="absolute left-1 top-0.5 text-[7px] text-amber-400 font-mono tracking-tighter">
            REC
          </div>
          <div className="h-2 w-2 rounded-full border border-amber-400 text-amber-400 flex items-center justify-center text-[7px] font-mono">
            +
          </div>
        </div>
      )}

      {/* 12. Arrow Indicator */}
      {v.type === 'arrow' && (
        <div
          className="flex items-center gap-1 px-3 py-1 rounded bg-teal-950/70 border border-teal-500/60 text-teal-300 font-bold text-xs"
          style={{ animation: 'efArrowPulse 1.5s ease-in-out infinite' }}
        >
          <span>ARROW</span>
          <span className="text-sm">➔</span>
        </div>
      )}

      {/* 13. Target Reticle */}
      {v.type === 'reticle' && (
        <div className="relative h-10 w-10 flex items-center justify-center">
          <div
            className="absolute inset-0 rounded-full border border-dashed border-teal-400/80"
            style={{ animation: 'efReticleSpin 4s linear infinite' }}
          />
          <div className="h-4 w-4 rounded-full border border-teal-300 flex items-center justify-center text-[7px] text-teal-300 font-mono">
            +
          </div>
        </div>
      )}

      {/* 14. Rule Underline */}
      {v.type === 'rule' && (
        <div className="flex flex-col items-center gap-1 w-full px-4">
          <span className="text-[10px] font-bold text-teal-300">HEADER</span>
          <div
            className="h-0.5 bg-teal-400 rounded-full"
            style={{ animation: 'efRuleDraw 2.4s ease-in-out infinite' }}
          />
        </div>
      )}

      {/* 15. Spark Cross */}
      {v.type === 'spark' && (
        <div
          className="text-teal-300 text-base"
          style={{ animation: 'efSparkleTwinkle 2s ease-in-out infinite' }}
        >
          ✦
        </div>
      )}

      {/* 16. Badge Pill */}
      {v.type === 'badge' && (
        <div
          className="px-2.5 py-0.5 rounded-full bg-teal-950/80 border border-teal-400 text-[9px] font-bold text-teal-200"
          style={{ animation: 'efPulse 2s ease-in-out infinite' }}
        >
          BADGE
        </div>
      )}

      {/* 17. Wipe Transition */}
      {v.type === 'wipe' && (
        <div className="relative h-10 w-20 overflow-hidden rounded border border-purple-500/50 bg-[#100d1a]">
          <div className="absolute inset-0 flex">
            <div className="h-full w-1/2 bg-purple-950/80 flex items-center justify-center text-[8px] text-purple-400 font-bold">
              A
            </div>
            <div className="h-full w-1/2 bg-cyan-950/80 flex items-center justify-center text-[8px] text-cyan-400 font-bold">
              B
            </div>
          </div>
          <div
            className="absolute inset-0 bg-gradient-to-r from-purple-500/40 via-white/50 to-transparent"
            style={{ animation: 'efWipe 2.4s ease-in-out infinite' }}
          />
        </div>
      )}

      {/* 18. Shimmer / Sheen */}
      {v.type === 'shimmer' && (
        <div className="relative h-9 w-18 overflow-hidden rounded-md border border-teal-500/60 bg-teal-950/40 flex items-center justify-center shadow-xs">
          <div className="text-[9px] font-black text-teal-300 tracking-wider">SHEEN</div>
          <div
            className="absolute -inset-y-2 -left-4 w-6 bg-gradient-to-r from-transparent via-white/70 to-transparent skew-x-12"
            style={{ animation: 'efShimmer 2.2s ease-in-out infinite' }}
          />
        </div>
      )}

      {/* 19. Stars / Ambient Background */}
      {v.type === 'stars' && (
        <div className="relative h-11 w-20 rounded overflow-hidden border border-indigo-500/50 bg-[#0b0c16] flex items-center justify-center">
          <div
            className="absolute h-8 w-8 rounded-full bg-indigo-500/30 blur-xs"
            style={{ animation: 'efPulse 3s ease-in-out infinite' }}
          />
          <div
            className="h-1.5 w-1.5 rounded-full bg-cyan-300 ring-1 ring-cyan-300/40"
            style={{ animation: 'efSlideLeft 2.5s ease-in-out infinite' }}
          />
          <div
            className="h-1 w-1 rounded-full bg-indigo-400 absolute left-3 top-2 ring-1 ring-indigo-400/40"
            style={{ animation: 'efSlideRight 3.2s ease-in-out infinite' }}
          />
        </div>
      )}

      {/* Live Previewing Badge */}
      {isActive && isPreviewing && (
        <div className="absolute top-1 right-1 flex items-center gap-1 rounded bg-cyan-400 px-1.5 py-0.2 text-[8px] font-bold text-zinc-950 shadow-sm animate-pulse font-mono">
          <span className="h-1 w-1 rounded-full bg-zinc-950" />
          <span>PREVIEWING</span>
        </div>
      )}
    </div>
  );
}
