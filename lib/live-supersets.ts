export interface SupersetVisualTheme {
  id: string;
  cardBorderLeft: string;
  badgeClass: string;
  buttonActiveClass: string;
  dotClass: string;
}

export interface SupersetMeta {
  groupId: string;
  letter: string;
  slotLabel: string;
  groupLabel: string;
  memberCount: number;
  positionInGroup: number;
  theme: SupersetVisualTheme;
}

export interface SupersetExerciseRef {
  blockId: string;
  supersetGroupId?: string;
}

export interface SupersetPostSetExercise extends SupersetExerciseRef {
  exercise: { name: string };
  restSeconds: number;
  sets: { completed: boolean; isWarmup?: boolean }[];
}

export type SupersetPostSetDecision =
  | {
      action: 'advance';
      nextBlockId: string;
      nextExerciseName: string;
      nextSlotLabel: string;
      groupLabel: string;
      roundNumber: number;
      fallbackRestSeconds: number;
    }
  | {
      action: 'rest';
      restSeconds: number;
      restLabel: string;
    };

const SUPERSET_THEMES: SupersetVisualTheme[] = [
  {
    id: 'indigo',
    cardBorderLeft: 'border-l-4 border-l-indigo-500',
    badgeClass:
      'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30',
    buttonActiveClass:
      'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-600 shadow-xs',
    dotClass: 'bg-indigo-500',
  },
  {
    id: 'emerald',
    cardBorderLeft: 'border-l-4 border-l-emerald-500',
    badgeClass:
      'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30',
    buttonActiveClass:
      'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600 shadow-xs',
    dotClass: 'bg-emerald-500',
  },
  {
    id: 'amber',
    cardBorderLeft: 'border-l-4 border-l-amber-500',
    badgeClass:
      'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30',
    buttonActiveClass:
      'bg-amber-600 hover:bg-amber-700 text-white border-amber-600 shadow-xs',
    dotClass: 'bg-amber-500',
  },
  {
    id: 'rose',
    cardBorderLeft: 'border-l-4 border-l-rose-500',
    badgeClass:
      'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30',
    buttonActiveClass:
      'bg-rose-600 hover:bg-rose-700 text-white border-rose-600 shadow-xs',
    dotClass: 'bg-rose-500',
  },
];

function indexToGroupLetter(index: number): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  if (index < alphabet.length) return alphabet[index];
  return `S${index + 1}`;
}

function formatGroupLabel(letter: string, memberCount: number): string {
  if (memberCount <= 2) return `Superserie ${letter}`;
  if (memberCount === 3) return `Triserie ${letter}`;
  return `Circuito ${letter}`;
}

/**
 * Builds visual metadata (`Superserie A`, `A1/A2`, theme colors) keyed by `blockId`
 * for every active superset group (2 or more exercises).
 */
export function buildSupersetMetaMap<T extends SupersetExerciseRef>(
  exercises: readonly T[]
): Map<string, SupersetMeta> {
  const groupCounts = new Map<string, number>();
  for (const ex of exercises) {
    if (!ex.supersetGroupId) continue;
    groupCounts.set(ex.supersetGroupId, (groupCounts.get(ex.supersetGroupId) || 0) + 1);
  }

  const orderedGroupIds: string[] = [];
  const groupPositions = new Map<string, number>();
  for (const ex of exercises) {
    const gid = ex.supersetGroupId;
    if (!gid || (groupCounts.get(gid) || 0) < 2) continue;
    if (!orderedGroupIds.includes(gid)) {
      orderedGroupIds.push(gid);
    }
  }

  const result = new Map<string, SupersetMeta>();
  for (const ex of exercises) {
    const gid = ex.supersetGroupId;
    const memberCount = gid ? groupCounts.get(gid) || 0 : 0;
    if (!gid || memberCount < 2) continue;

    const groupIndex = orderedGroupIds.indexOf(gid);
    const letter = indexToGroupLetter(groupIndex);
    const positionInGroup = groupPositions.get(gid) || 0;
    groupPositions.set(gid, positionInGroup + 1);

    result.set(ex.blockId, {
      groupId: gid,
      letter,
      slotLabel: `${letter}${positionInGroup + 1}`,
      groupLabel: formatGroupLabel(letter, memberCount),
      memberCount,
      positionInGroup,
      theme: SUPERSET_THEMES[groupIndex % SUPERSET_THEMES.length],
    });
  }

  return result;
}

/**
 * Clears `supersetGroupId` on any exercise left alone in a group of 1.
 */
export function cleanupSingletonSupersets<T extends SupersetExerciseRef>(exercises: T[]): T[] {
  const counts = new Map<string, number>();
  for (const ex of exercises) {
    if (!ex.supersetGroupId) continue;
    counts.set(ex.supersetGroupId, (counts.get(ex.supersetGroupId) || 0) + 1);
  }

  let changed = false;
  const cleaned = exercises.map((ex) => {
    if (ex.supersetGroupId && (counts.get(ex.supersetGroupId) || 0) < 2) {
      changed = true;
      return { ...ex, supersetGroupId: undefined };
    }
    return ex;
  });

  return changed ? cleaned : exercises;
}

/**
 * Toggles `partnerBlockId` inside or out of `anchorBlockId`'s superset,
 * dissolving singletons and optionally placing all group members together.
 */
export function togglePartnerInSuperset<T extends SupersetExerciseRef>(
  exercises: T[],
  anchorBlockId: string,
  partnerBlockId: string,
  reorderTogether = true
): T[] {
  if (anchorBlockId === partnerBlockId) return exercises;

  const anchor = exercises.find((e) => e.blockId === anchorBlockId);
  const partner = exercises.find((e) => e.blockId === partnerBlockId);
  if (!anchor || !partner) return exercises;

  const groupCounts = new Map<string, number>();
  for (const ex of exercises) {
    if (!ex.supersetGroupId) continue;
    groupCounts.set(ex.supersetGroupId, (groupCounts.get(ex.supersetGroupId) || 0) + 1);
  }

  const sameActiveGroup =
    Boolean(anchor.supersetGroupId) &&
    anchor.supersetGroupId === partner.supersetGroupId &&
    (groupCounts.get(anchor.supersetGroupId!) || 0) >= 2;

  if (sameActiveGroup) {
    const unlinked = exercises.map((ex) =>
      ex.blockId === partnerBlockId ? { ...ex, supersetGroupId: undefined } : ex
    );
    return cleanupSingletonSupersets(unlinked);
  }

  const anchorHasGroup =
    Boolean(anchor.supersetGroupId) && (groupCounts.get(anchor.supersetGroupId!) || 0) >= 2;
  const partnerHasGroup =
    Boolean(partner.supersetGroupId) && (groupCounts.get(partner.supersetGroupId!) || 0) >= 2;

  const targetGroupId = anchorHasGroup
    ? anchor.supersetGroupId!
    : partnerHasGroup
      ? partner.supersetGroupId!
      : `ss-live-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  const updated = cleanupSingletonSupersets(
    exercises.map((ex) => {
      if (ex.blockId === anchorBlockId || ex.blockId === partnerBlockId) {
        return { ...ex, supersetGroupId: targetGroupId };
      }
      return ex;
    })
  );

  if (!reorderTogether) return updated;

  const firstGroupIdx = updated.findIndex((ex) => ex.supersetGroupId === targetGroupId);
  if (firstGroupIdx === -1) return updated;

  const groupMembers = updated.filter((ex) => ex.supersetGroupId === targetGroupId);
  const before = updated
    .slice(0, firstGroupIdx)
    .filter((ex) => ex.supersetGroupId !== targetGroupId);
  const after = updated
    .slice(firstGroupIdx)
    .filter((ex) => ex.supersetGroupId !== targetGroupId);

  return [...before, ...groupMembers, ...after];
}

/**
 * Unlinks a single exercise from its superset, dissolving the group if only 1 remains.
 */
export function unlinkExerciseFromSuperset<T extends SupersetExerciseRef>(
  exercises: T[],
  blockId: string
): T[] {
  const updated = exercises.map((ex) =>
    ex.blockId === blockId ? { ...ex, supersetGroupId: undefined } : ex
  );
  return cleanupSingletonSupersets(updated);
}

/**
 * Dissolves an entire superset group by clearing `supersetGroupId` on all its members.
 */
export function dissolveSupersetGroup<T extends SupersetExerciseRef>(
  exercises: T[],
  groupId: string
): T[] {
  return exercises.map((ex) =>
    ex.supersetGroupId === groupId ? { ...ex, supersetGroupId: undefined } : ex
  );
}

/**
 * Evaluates what should happen immediately after completing a set in a superset.
 * Returns `advance` while teammates still owe a set for the current round,
 * `rest` once all teammates finished the round, or `null` for standalone/warmup sets.
 */
export function evaluateSupersetPostSet<T extends SupersetPostSetExercise>(
  exercises: readonly T[],
  completedExIndex: number,
  completedSetIndex: number
): SupersetPostSetDecision | null {
  const completedEx = exercises[completedExIndex];
  const completedSet = completedEx?.sets[completedSetIndex];
  if (!completedEx || !completedSet || completedSet.isWarmup) return null;

  const metaMap = buildSupersetMetaMap(exercises);
  const currentMeta = metaMap.get(completedEx.blockId);
  if (!currentMeta) return null;

  const countCompletedWorkingSets = (ex: T) =>
    ex.sets.filter((s) => s.completed && !s.isWarmup).length;

  const currentRound = Math.max(1, countCompletedWorkingSets(completedEx));
  const groupMembers = exercises.filter(
    (ex) => ex.supersetGroupId === currentMeta.groupId
  );
  const fallbackRestSeconds = groupMembers.reduce(
    (maxRest, m) => Math.max(maxRest, m.restSeconds ?? 0),
    0
  );

  // Scan teammates in cyclic order starting right after the completed exercise
  for (let offset = 1; offset < exercises.length; offset++) {
    const candidateIdx = (completedExIndex + offset) % exercises.length;
    const candidate = exercises[candidateIdx];
    if (candidate.supersetGroupId !== currentMeta.groupId) continue;

    const hasIncompleteWorkingSet = candidate.sets.some(
      (s) => !s.completed && !s.isWarmup
    );
    if (!hasIncompleteWorkingSet) continue;

    if (countCompletedWorkingSets(candidate) < currentRound) {
      const nextMeta = metaMap.get(candidate.blockId);
      return {
        action: 'advance',
        nextBlockId: candidate.blockId,
        nextExerciseName: candidate.exercise.name,
        nextSlotLabel: nextMeta?.slotLabel || '',
        groupLabel: currentMeta.groupLabel,
        roundNumber: currentRound,
        fallbackRestSeconds,
      };
    }
  }

  return {
    action: 'rest',
    restSeconds: fallbackRestSeconds,
    restLabel: `${currentMeta.groupLabel} · Ronda ${currentRound}`,
  };
}
