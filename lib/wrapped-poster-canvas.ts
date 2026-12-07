import type { WrappedData } from '@/lib/wrapped-and-monthly-engine';

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill?: string,
  stroke?: string,
  lineWidth = 2,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

function drawVectorBarbell(ctx: CanvasRenderingContext2D, cx: number, cy: number) {
  ctx.save();
  ctx.strokeStyle = '#60A5FA';
  ctx.fillStyle = '#3B82F6';
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';

  // Barra principal
  ctx.beginPath();
  ctx.moveTo(cx - 88, cy);
  ctx.lineTo(cx + 88, cy);
  ctx.stroke();

  // Discos izquierdos
  drawRoundRect(ctx, cx - 76, cy - 28, 14, 56, 4, '#60A5FA');
  drawRoundRect(ctx, cx - 60, cy - 20, 10, 40, 3, '#93C5FD');

  // Discos derechos
  drawRoundRect(ctx, cx + 62, cy - 28, 14, 56, 4, '#60A5FA');
  drawRoundRect(ctx, cx + 50, cy - 20, 10, 40, 3, '#93C5FD');
  ctx.restore();
}

export async function renderWrappedPosterBlob(data: WrappedData): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;

  const width = 1080;
  const height = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Fondo ejecutivo degradado
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#0B1120');
  bg.addColorStop(0.55, '#0F1A33');
  bg.addColorStop(1, '#132042');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Acentos radiales sutiles
  const glow1 = ctx.createRadialGradient(180, 140, 20, 180, 140, 420);
  glow1.addColorStop(0, 'rgba(59, 130, 246, 0.22)');
  glow1.addColorStop(1, 'rgba(59, 130, 246, 0)');
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, width, height);

  const glow2 = ctx.createRadialGradient(920, 1180, 20, 920, 1180, 460);
  glow2.addColorStop(0, 'rgba(16, 185, 129, 0.16)');
  glow2.addColorStop(1, 'rgba(16, 185, 129, 0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, width, height);

  const fontSans = 'Inter, system-ui, -apple-system, Segoe UI, sans-serif';
  const padX = 72;

  // Header Badge + Arquetipo
  drawRoundRect(
    ctx,
    padX,
    72,
    310,
    46,
    23,
    'rgba(59, 130, 246, 0.18)',
    'rgba(96, 165, 250, 0.45)',
    2,
  );
  ctx.fillStyle = '#93C5FD';
  ctx.font = `700 20px ${fontSans}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('IRONSYNC WRAPPED', padX + 24, 96);

  drawRoundRect(
    ctx,
    width - padX - 310,
    72,
    310,
    46,
    23,
    'rgba(16, 185, 129, 0.16)',
    'rgba(52, 211, 153, 0.4)',
    2,
  );
  ctx.fillStyle = '#6EE7B7';
  ctx.textAlign = 'right';
  ctx.fillText(data.archetype.title.toUpperCase(), width - padX - 24, 96);
  ctx.textAlign = 'left';

  // Título Principal
  ctx.fillStyle = '#F8FAFC';
  ctx.font = `800 64px ${fontSans}`;
  ctx.fillText(data.periodTitle, padX, 186);

  ctx.fillStyle = '#94A3B8';
  ctx.font = `500 22px ${fontSans}`;
  ctx.fillText(data.archetype.subtitle.slice(0, 88), padX, 238);

  // Grid de 4 KPIs
  const cardW = (width - padX * 2 - 24) / 2;
  const cardH = 148;
  const kpiTop = 290;

  const kpis = [
    {
      label: 'SESIONES COMPLETADAS',
      value: String(data.totalSessions),
      sub: `${data.activeDays} días activos`,
      accent: '#F8FAFC',
    },
    {
      label: 'TONELAJE MOVIDO',
      value: `${data.totalTonnes.toLocaleString('es-ES')} t`,
      sub: `${data.totalVolumeKg.toLocaleString('es-ES')} kg totales`,
      accent: '#60A5FA',
    },
    {
      label: 'SERIES Y REPS',
      value: data.totalSets.toLocaleString('es-ES'),
      sub: `${data.totalReps.toLocaleString('es-ES')} repeticiones`,
      accent: '#34D399',
    },
    {
      label: 'TIEMPO Y RACHA',
      value: `${data.estimatedTotalHours} h`,
      sub: `Racha máx: ${data.longestStreakDays} días`,
      accent: '#FBBF24',
    },
  ];

  kpis.forEach((item, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = padX + col * (cardW + 24);
    const y = kpiTop + row * (cardH + 22);

    drawRoundRect(
      ctx,
      x,
      y,
      cardW,
      cardH,
      24,
      'rgba(255, 255, 255, 0.05)',
      'rgba(255, 255, 255, 0.12)',
      2,
    );

    ctx.fillStyle = '#94A3B8';
    ctx.font = `700 18px ${fontSans}`;
    ctx.fillText(item.label, x + 28, y + 36);

    ctx.fillStyle = item.accent;
    ctx.font = `800 46px ${fontSans}`;
    ctx.fillText(item.value, x + 28, y + 86);

    ctx.fillStyle = '#CBD5E1';
    ctx.font = `500 20px ${fontSans}`;
    ctx.fillText(item.sub, x + 28, y + 124);
  });

  // Spotlight Equivalencia Hevy
  const eqY = 636;
  drawRoundRect(
    ctx,
    padX,
    eqY,
    width - padX * 2,
    180,
    28,
    'rgba(37, 99, 235, 0.16)',
    'rgba(96, 165, 250, 0.42)',
    2,
  );
  drawVectorBarbell(ctx, padX + 125, eqY + 90);

  ctx.fillStyle = '#93C5FD';
  ctx.font = `700 19px ${fontSans}`;
  ctx.fillText('EQUIVALENCIA FÍSICA DE TU VOLUMEN', padX + 245, eqY + 46);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `800 40px ${fontSans}`;
  ctx.fillText(data.weightEquivalency.headline.slice(0, 34), padX + 245, eqY + 98);

  ctx.fillStyle = '#CBD5E1';
  ctx.font = `500 20px ${fontSans}`;
  ctx.fillText(data.weightEquivalency.secondaryText.slice(0, 62), padX + 245, eqY + 142);

  // Top 3 Ejercicios + Músculo Rey
  const botY = 850;
  drawRoundRect(
    ctx,
    padX,
    botY,
    width - padX * 2,
    286,
    28,
    'rgba(255, 255, 255, 0.04)',
    'rgba(255, 255, 255, 0.1)',
    2,
  );

  ctx.fillStyle = '#94A3B8';
  ctx.font = `700 19px ${fontSans}`;
  ctx.fillText('MÚSCULO REY Y EJERCICIOS ESTRELLA', padX + 30, botY + 42);

  if (data.topMuscle) {
    ctx.fillStyle = '#34D399';
    ctx.font = `800 24px ${fontSans}`;
    ctx.textAlign = 'right';
    ctx.fillText(`${data.topMuscle.muscleGroup} (${data.topMuscle.pct}%)`, width - padX - 30, botY + 42);
    ctx.textAlign = 'left';
  }

  const maxExVol = Math.max(1, ...(data.topExercises.map((e) => e.volumeKg) || [1]));
  const top3 = data.topExercises.slice(0, 3);
  if (top3.length === 0) {
    ctx.fillStyle = '#94A3B8';
    ctx.font = `500 24px ${fontSans}`;
    ctx.fillText('Sin ejercicios de fuerza registrados en este periodo.', padX + 30, botY + 135);
  } else {
    top3.forEach((ex, idx) => {
      const rowY = botY + 94 + idx * 64;
      ctx.fillStyle = '#F8FAFC';
      ctx.font = `700 24px ${fontSans}`;
      ctx.fillText(`${idx + 1}. ${ex.name.slice(0, 34)}`, padX + 30, rowY);

      ctx.fillStyle = '#93C5FD';
      ctx.font = `700 22px ${fontSans}`;
      ctx.textAlign = 'right';
      ctx.fillText(
        `${ex.volumeKg.toLocaleString('es-ES')} kg · ${ex.sets} series`,
        width - padX - 30,
        rowY,
      );
      ctx.textAlign = 'left';

      const barW = width - padX * 2 - 60;
      const pct = Math.max(0.08, Math.min(1, ex.volumeKg / maxExVol));
      drawRoundRect(ctx, padX + 30, rowY + 18, barW, 10, 5, 'rgba(255,255,255,0.08)');
      drawRoundRect(
        ctx,
        padX + 30,
        rowY + 18,
        Math.round(barW * pct),
        10,
        5,
        idx === 0 ? '#3B82F6' : idx === 1 ? '#10B981' : '#6366F1',
      );
    });
  }

  // Footer: Mayor salto o Levantamiento más pesado + firma
  const footY = 1172;
  drawRoundRect(
    ctx,
    padX,
    footY,
    width - padX * 2,
    108,
    24,
    'rgba(245, 158, 11, 0.12)',
    'rgba(251, 191, 36, 0.35)',
    2,
  );

  const highlightLabel = data.biggestStrengthJump
    ? `MAYOR PROGRESIÓN: ${data.biggestStrengthJump.exerciseTitle} (+${data.biggestStrengthJump.deltaKg} kg · +${data.biggestStrengthJump.deltaPct}% 1RM est.)`
    : data.heaviestLift
      ? `CARGA MÁXIMA: ${data.heaviestLift.exerciseTitle} (${data.heaviestLift.weightKg} kg × ${data.heaviestLift.reps})`
      : 'CADA SERIE CUENTA EN TU PROGRESIÓN';

  ctx.fillStyle = '#FCD34D';
  ctx.font = `700 22px ${fontSans}`;
  ctx.fillText(highlightLabel.slice(0, 66), padX + 28, footY + 42);

  ctx.fillStyle = '#94A3B8';
  ctx.font = `600 19px ${fontSans}`;
  ctx.fillText('IronSync · Entrenamiento Real y Biometría Unificada', padX + 28, footY + 78);

  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}

export async function downloadWrappedPosterPng(data: WrappedData): Promise<boolean> {
  const blob = await renderWrappedPosterBlob(data);
  if (!blob) return false;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const slug = data.mode === 'annual' ? `${data.year}` : `${data.year}-${String((data.monthIndex ?? 0) + 1).padStart(2, '0')}`;
  a.href = url;
  a.download = `ironsync-wrapped-${slug}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return true;
}

export async function shareWrappedPosterPng(
  data: WrappedData,
): Promise<'shared' | 'downloaded' | 'error'> {
  const blob = await renderWrappedPosterBlob(data);
  if (!blob) return 'error';

  const slug = data.mode === 'annual' ? `${data.year}` : `${data.year}-${String((data.monthIndex ?? 0) + 1).padStart(2, '0')}`;
  const fileName = `ironsync-wrapped-${slug}.png`;

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      const file = new File([blob], fileName, { type: 'image/png' });
      const canShareFiles =
        typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : true;
      if (canShareFiles) {
        await navigator.share({
          title: `IronSync Wrapped · ${data.periodTitle}`,
          text: `${data.totalSessions} sesiones · ${data.totalTonnes} t movidas (${data.weightEquivalency.headline})`,
          files: [file],
        });
        return 'shared';
      }
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return 'shared';
    }
  }

  const ok = await downloadWrappedPosterPng(data);
  return ok ? 'downloaded' : 'error';
}
