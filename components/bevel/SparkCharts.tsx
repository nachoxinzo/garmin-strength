'use client';

import React, { useState } from 'react';
import type { IntradayPoint, SleepStages } from '@/lib/bevel/types';

function smoothPath(pts: Array<{ x: number; y: number }>): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

export const EnergyBankChart: React.FC<{ points: IntradayPoint[] }> = ({ points }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const w = 640;
  const h = 156;
  const padX = 12;
  const padY = 14;
  const innerW = w - padX * 2;
  const innerH = h - padY * 2 - 18;

  const coords = points.map((p, i) => ({
    x: padX + (i / Math.max(1, points.length - 1)) * innerW,
    y: padY + (1 - Math.max(0, Math.min(100, p.energy)) / 100) * innerH,
    point: p,
  }));

  const lineD = smoothPath(coords);
  const areaD =
    coords.length > 1
      ? `${lineD} L ${coords[coords.length - 1].x.toFixed(1)} ${(padY + innerH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padY + innerH).toFixed(1)} Z`
      : '';

  const active = hoverIdx !== null ? coords[hoverIdx] : null;
  const ticks = [0, 12, 24, 36, 47];

  return (
    <div className="relative select-none">
      {active && (
        <div className="absolute right-2 top-0 z-10 rounded-full bg-foreground px-2.5 py-0.5 text-[11px] font-semibold text-background tabular-nums shadow-sm">
          {active.point.label} · {active.point.energy}% energía
        </div>
      )}
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full h-36 overflow-visible cursor-crosshair"
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
          const idx = Math.max(
            0,
            Math.min(points.length - 1, Math.round(relX * (points.length - 1)))
          );
          setHoverIdx(idx);
        }}
      >
        <defs>
          <linearGradient id="bevelEnergyFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10B981" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#10B981" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {[25, 50, 75].map((pct) => {
          const y = padY + (1 - pct / 100) * innerH;
          return (
            <line
              key={pct}
              x1={padX}
              x2={w - padX}
              y1={y}
              y2={y}
              stroke="currentColor"
              className="text-border"
              strokeDasharray="3 4"
              strokeWidth="1"
            />
          );
        })}

        {areaD && <path d={areaD} fill="url(#bevelEnergyFill)" />}
        {lineD && (
          <path
            d={lineD}
            fill="none"
            stroke="#10B981"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        )}

        {active && (
          <>
            <line
              x1={active.x}
              x2={active.x}
              y1={padY}
              y2={padY + innerH}
              stroke="#10B981"
              strokeOpacity="0.4"
              strokeDasharray="3 3"
            />
            <circle cx={active.x} cy={active.y} r="5" fill="#10B981" stroke="#FFFFFF" strokeWidth="2" />
          </>
        )}

        {ticks.map((idx) => {
          const c = coords[idx];
          if (!c) return null;
          return (
            <text
              key={idx}
              x={c.x}
              y={h - 2}
              textAnchor={idx === 0 ? 'start' : idx === 47 ? 'end' : 'middle'}
              className="fill-muted-foreground text-[10px] font-medium tabular-nums"
            >
              {c.point.label}
            </text>
          );
        })}
      </svg>
    </div>
  );
};

export const StressChart: React.FC<{ points: IntradayPoint[] }> = ({ points }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const w = 640;
  const h = 148;
  const padX = 12;
  const padY = 12;
  const innerW = w - padX * 2;
  const innerH = h - padY * 2 - 18;

  const coords = points.map((p, i) => ({
    x: padX + (i / Math.max(1, points.length - 1)) * innerW,
    y: padY + (1 - Math.max(0, Math.min(100, p.stress)) / 100) * innerH,
    point: p,
  }));

  const lineD = smoothPath(coords);
  const areaD =
    coords.length > 1
      ? `${lineD} L ${coords[coords.length - 1].x.toFixed(1)} ${(padY + innerH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padY + innerH).toFixed(1)} Z`
      : '';

  const active = hoverIdx !== null ? coords[hoverIdx] : null;
  const stressZoneLabel = (val: number) =>
    val >= 65 ? 'Alto' : val >= 42 ? 'Moderado' : val >= 24 ? 'Bajo' : 'Descanso';

  const ticks = [0, 12, 24, 36, 47];

  return (
    <div className="relative select-none">
      {active && (
        <div className="absolute right-2 top-0 z-10 rounded-full bg-foreground px-2.5 py-0.5 text-[11px] font-semibold text-background tabular-nums shadow-sm">
          {active.point.label} · {active.point.stress}/100 ({stressZoneLabel(active.point.stress)})
        </div>
      )}
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full h-36 overflow-visible cursor-crosshair"
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
          const idx = Math.max(
            0,
            Math.min(points.length - 1, Math.round(relX * (points.length - 1)))
          );
          setHoverIdx(idx);
        }}
      >
        <defs>
          <linearGradient id="bevelStressStroke" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="#3B82F6" />
            <stop offset="45%" stopColor="#22C55E" />
            <stop offset="72%" stopColor="#F59E0B" />
            <stop offset="100%" stopColor="#EF4444" />
          </linearGradient>
          <linearGradient id="bevelStressFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#3B82F6" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {[25, 50, 75].map((pct) => {
          const y = padY + (1 - pct / 100) * innerH;
          return (
            <line
              key={pct}
              x1={padX}
              x2={w - padX}
              y1={y}
              y2={y}
              stroke="currentColor"
              className="text-border"
              strokeDasharray="3 4"
              strokeWidth="1"
            />
          );
        })}

        {areaD && <path d={areaD} fill="url(#bevelStressFill)" />}
        {lineD && (
          <path
            d={lineD}
            fill="none"
            stroke="url(#bevelStressStroke)"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        )}

        {active && (
          <>
            <line
              x1={active.x}
              x2={active.x}
              y1={padY}
              y2={padY + innerH}
              stroke="#F59E0B"
              strokeOpacity="0.45"
              strokeDasharray="3 3"
            />
            <circle cx={active.x} cy={active.y} r="5" fill="#F59E0B" stroke="#FFFFFF" strokeWidth="2" />
          </>
        )}

        {ticks.map((idx) => {
          const c = coords[idx];
          if (!c) return null;
          return (
            <text
              key={idx}
              x={c.x}
              y={h - 2}
              textAnchor={idx === 0 ? 'start' : idx === 47 ? 'end' : 'middle'}
              className="fill-muted-foreground text-[10px] font-medium tabular-nums"
            >
              {c.point.label}
            </text>
          );
        })}
      </svg>
    </div>
  );
};

export const SleepHypnogram: React.FC<{ sleep: SleepStages }> = ({ sleep }) => {
  const total = Math.max(
    1,
    sleep.segments.reduce((s, seg) => s + seg.durationMin, 0)
  );

  const stageConfig = {
    awake: { label: 'Despierto', row: 0, color: '#F59E0B' },
    rem: { label: 'REM', row: 1, color: '#38BDF8' },
    core: { label: 'Ligero', row: 2, color: '#6366F1' },
    deep: { label: 'Profundo', row: 3, color: '#4338CA' },
  } as const;

  let accX = 0;

  return (
    <div className="space-y-3">
      <div className="rounded-2xl bg-muted/35 border border-border/70 p-3">
        <div className="grid grid-cols-[64px_1fr] gap-2 items-center">
          <div className="flex flex-col justify-between h-24 text-[11px] font-medium text-muted-foreground">
            <span>Despierto</span>
            <span>REM</span>
            <span>Ligero</span>
            <span>Profundo</span>
          </div>
          <svg viewBox="0 0 500 96" className="w-full h-24">
            {[0, 1, 2, 3].map((row) => (
              <line
                key={row}
                x1={0}
                x2={500}
                y1={row * 24 + 12}
                y2={row * 24 + 12}
                stroke="currentColor"
                className="text-border"
                strokeDasharray="2 4"
              />
            ))}
            {sleep.segments.map((seg, idx) => {
              const segW = Math.max(2, (seg.durationMin / total) * 500);
              const x = accX;
              accX += segW;
              const cfg = stageConfig[seg.stage];
              return (
                <rect
                  key={idx}
                  x={x}
                  y={cfg.row * 24 + 3}
                  width={Math.max(1.5, segW - 0.5)}
                  height={18}
                  rx={4}
                  fill={cfg.color}
                />
              );
            })}
          </svg>
        </div>
        <div className="mt-1.5 flex justify-between pl-[72px] text-[11px] text-muted-foreground tabular-nums">
          <span>{sleep.bedTime}</span>
          <span>Mitad de noche</span>
          <span>{sleep.wakeTime}</span>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {[
          { label: 'Profundo', min: sleep.deepMin, color: '#4338CA' },
          { label: 'REM', min: sleep.remMin, color: '#38BDF8' },
          { label: 'Ligero', min: sleep.coreMin, color: '#6366F1' },
          { label: 'Despierto', min: sleep.awakeMin, color: '#F59E0B' },
        ].map((item) => {
          const pct = Math.round((item.min / Math.max(1, sleep.timeInBedMin)) * 100);
          return (
            <div
              key={item.label}
              className="rounded-xl bg-muted/35 border border-border/70 px-3 py-2 flex items-center justify-between"
            >
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color }} />
                <span className="text-xs font-medium text-muted-foreground">{item.label}</span>
              </div>
              <span className="text-xs font-semibold tabular-nums text-foreground">
                {item.min}m <span className="opacity-60">({pct}%)</span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const TrendChart: React.FC<{
  values: Array<{ label: string; value: number }>;
  color: string;
  unit?: string;
  baselineMean?: number;
  baselineBand?: number;
}> = ({ values, color, unit = '', baselineMean, baselineBand }) => {
  const w = 520;
  const h = 132;
  const padX = 16;
  const padY = 14;
  const innerW = w - padX * 2;
  const innerH = h - padY * 2 - 18;

  const nums = values.map((v) => v.value);
  const rawMin = Math.min(
    ...nums,
    baselineMean !== undefined && baselineBand ? baselineMean - baselineBand : Infinity
  );
  const rawMax = Math.max(
    ...nums,
    baselineMean !== undefined && baselineBand ? baselineMean + baselineBand : -Infinity
  );
  const minVal = Math.floor(rawMin * 0.92);
  const maxVal = Math.ceil(rawMax * 1.06);
  const span = Math.max(1, maxVal - minVal);

  const yFor = (val: number) => padY + (1 - (val - minVal) / span) * innerH;

  const coords = values.map((v, i) => ({
    x: padX + (i / Math.max(1, values.length - 1)) * innerW,
    y: yFor(v.value),
    ...v,
  }));

  const pathD = smoothPath(coords);

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-32 overflow-visible">
      {baselineMean !== undefined && baselineBand !== undefined && (
        <rect
          x={padX}
          width={innerW}
          y={yFor(baselineMean + baselineBand)}
          height={Math.max(4, yFor(baselineMean - baselineBand) - yFor(baselineMean + baselineBand))}
          rx={6}
          fill={color}
          fillOpacity={0.12}
        />
      )}

      {pathD && <path d={pathD} fill="none" stroke={color} strokeWidth="2.4" strokeLinecap="round" />}

      {coords.map((c, idx) => (
        <g key={idx}>
          <circle
            cx={c.x}
            cy={c.y}
            r={idx === coords.length - 1 ? 4.5 : 2.8}
            fill={idx === coords.length - 1 ? color : '#FFFFFF'}
            stroke={color}
            strokeWidth={2}
          />
          {(idx === 0 || idx === Math.floor(coords.length / 2) || idx === coords.length - 1) && (
            <text
              x={c.x}
              y={h - 2}
              textAnchor={idx === 0 ? 'start' : idx === coords.length - 1 ? 'end' : 'middle'}
              className="fill-muted-foreground text-[10px] tabular-nums"
            >
              {c.label} ({Math.round(c.value)}
              {unit})
            </text>
          )}
        </g>
      ))}
    </svg>
  );
};
