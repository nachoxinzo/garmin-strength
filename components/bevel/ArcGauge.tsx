'use client';

import React from 'react';

interface ArcGaugeProps {
  value: number; // 0..100
  label: string;
  color: string;
  size?: number;
  strokeWidth?: number;
  targetMin?: number;
  targetMax?: number;
}

export const ArcGauge: React.FC<ArcGaugeProps> = ({
  value,
  label,
  color,
  size = 132,
  strokeWidth = 9,
  targetMin,
  targetMax,
}) => {
  const clamped = Math.max(0, Math.min(100, value));
  const center = size / 2;
  const radius = center - strokeWidth - 6;

  const startAngleDeg = 140;
  const sweepDeg = 260;

  const pointAt = (deg: number) => {
    const rad = (deg * Math.PI) / 180;
    return {
      x: center + radius * Math.cos(rad),
      y: center + radius * Math.sin(rad),
    };
  };

  const describeArc = (fromDeg: number, toDeg: number) => {
    const start = pointAt(fromDeg);
    const end = pointAt(toDeg);
    const largeArcFlag = toDeg - fromDeg <= 180 ? '0' : '1';
    return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${radius} ${radius} 0 ${largeArcFlag} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
  };

  const trackStart = startAngleDeg;
  const trackEnd = startAngleDeg + sweepDeg;
  const valueEnd = trackStart + (sweepDeg * clamped) / 100;

  const targetBandStart =
    targetMin !== undefined
      ? trackStart + (sweepDeg * Math.max(0, Math.min(100, targetMin))) / 100
      : null;
  const targetBandEnd =
    targetMax !== undefined
      ? trackStart + (sweepDeg * Math.max(0, Math.min(100, targetMax))) / 100
      : null;

  const dotPos = pointAt(valueEnd);

  return (
    <div
      className="relative flex flex-col items-center justify-center"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="overflow-visible">
        <path
          d={describeArc(trackStart, trackEnd)}
          fill="none"
          stroke="currentColor"
          className="text-muted"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
        />

        {targetBandStart !== null && targetBandEnd !== null && targetBandEnd > targetBandStart && (
          <path
            d={describeArc(targetBandStart, targetBandEnd)}
            fill="none"
            stroke={color}
            strokeOpacity={0.28}
            strokeWidth={strokeWidth + 4}
            strokeLinecap="round"
          />
        )}

        {clamped > 0 && (
          <path
            d={describeArc(trackStart, Math.max(trackStart + 1, valueEnd))}
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            style={{
              filter: `drop-shadow(0 0 6px ${color}40)`,
              transition: 'all 500ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          />
        )}

        {clamped > 2 && (
          <circle
            cx={dotPos.x}
            cy={dotPos.y}
            r={strokeWidth * 0.36}
            className="fill-card"
            stroke={color}
            strokeWidth={2}
          />
        )}
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center pt-1">
        <span className="tabular-nums text-[28px] font-bold tracking-tight leading-none text-foreground">
          {Math.round(clamped)}
          <span className="text-[15px] font-semibold opacity-70 ml-0.5">%</span>
        </span>
        <span className="mt-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
          {label}
        </span>
      </div>
    </div>
  );
};
