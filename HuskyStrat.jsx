import React, { useState, useEffect, useMemo, useRef } from 'react';
import fullFieldImg from './full.png';

const GOAL_OPTIONS = ['Push All RPs', 'Focus Win + Key RP', 'Focus Win', 'Defense + Steal RPs'];
const ROLE_OPTIONS = ['Main Scorer', 'Secondary / Feeder', 'Defense', 'Flex'];
const LANE_OPTIONS = ['Top', 'Mid', 'Bottom'];

const RISK_KEYWORDS = ['brownout', 'tip', 'broke', 'broken', 'dead', 'no auto', 'slow', 'jam', 'disconnect', 'bypass', 'burn', 'fail'];
const STRENGTH_KEYWORDS = ['fast', 'accurate', 'good auto', 'consistent', 'strong defense', 'good defense', 'climb'];

const isRecordApproved = (item) => item.approvalStatus === 'approved';

const getRecordTimestamp = (item) => {
  if (item.createdAt) return Number(item.createdAt);
  const parsed = parseInt(String(item.id || '').split('_')[0], 10);
  return Number.isNaN(parsed) ? 0 : parsed;
};

const getAllianceTeams = (match, alliance) => {
  const obj = match?.alliances?.[alliance];
  const raw = obj?.team_keys || obj?.teams || [];
  return raw.map(t => String(t).replace(/^frc/, '').trim()).filter(Boolean);
};

const calculateScore = (auto, teleop, climb) => {
  return (Number(auto) * 2) + Number(teleop) + (climb ? 5 : 0);
};

const isMatchCompletedOnTba = (match) => {
  if (!match) return false;
  const redScore = match?.alliances?.red?.score;
  const blueScore = match?.alliances?.blue?.score;
  return (typeof redScore === 'number' && redScore >= 0) || (typeof blueScore === 'number' && blueScore >= 0);
};

const PERMUTATIONS_3 = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0]
];

const buildEmptyPlan = (ourTeams) => {
  const teamRoles = {};
  (ourTeams || []).forEach((t, idx) => {
    if (!t) return;
    teamRoles[t] = {
      role: idx === 0 ? 'Main Scorer' : (idx === 1 ? 'Secondary / Feeder' : 'Flex'),
      lane: LANE_OPTIONS[idx % 3],
      autoNote: ''
    };
  });
  return {
    goal: 'Focus Win + Key RP',
    defenseTarget: '',
    notes: '',
    teamRoles,
    strokes: []
  };
};

const HuskyStrat = ({
  isLead,
  resolvedEvent,
  matches,
  ourMatches,
  oprs,
  dprs,
  ccwms,
  rankings,
  history,
  eventStrategies,
  saveMatchStrategy,
  stratMatchNum,
  setStratMatchNum,
  theme,
  styles
}) => {
  const [partnerHuddle, setPartnerHuddle] = useState(false);
  const [boardExpanded, setBoardExpanded] = useState(false);
  const [customOurTeams, setCustomOurTeams] = useState(['4585', '', '']);
  const [customOppTeams, setCustomOppTeams] = useState(['', '', '']);
  const [customAlliance, setCustomAlliance] = useState('red');
  const [penColor, setPenColor] = useState('#22C55E');
  const [activeStroke, setActiveStroke] = useState(null);
  const [fullImgFailed, setFullImgFailed] = useState(false);
  const [aspectRatio, setAspectRatio] = useState(2.1);
  const [saveToast, setSaveToast] = useState('');
  const [draftPlan, setDraftPlan] = useState(() => buildEmptyPlan(['4585']));
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  const svgRef = useRef(null);
  const expandedSvgRef = useRef(null);
  const drawingPointerRef = useRef(null);
  const currentKeyRef = useRef('');

  const activeMatchKey = String(stratMatchNum || '1').trim() || '1';

  useEffect(() => {
    if (boardExpanded) {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prevOverflow;
      };
    }
  }, [boardExpanded]);

  const currentTbaMatch = useMemo(() => {
    return ourMatches.find(m => String(m.match_number) === activeMatchKey) ||
      matches.find(m => String(m.match_number) === activeMatchKey) ||
      null;
  }, [ourMatches, matches, activeMatchKey]);

  const ourAllianceSide = useMemo(() => {
    if (!currentTbaMatch) return customAlliance;
    const red = getAllianceTeams(currentTbaMatch, 'red');
    return red.includes('4585') ? 'red' : 'blue';
  }, [currentTbaMatch, customAlliance]);

  const oppAllianceSide = ourAllianceSide === 'red' ? 'blue' : 'red';

  const ourTeams = useMemo(() => {
    if (currentTbaMatch) return getAllianceTeams(currentTbaMatch, ourAllianceSide);
    return customOurTeams.map(t => String(t).trim()).filter(Boolean);
  }, [currentTbaMatch, ourAllianceSide, customOurTeams]);

  const oppTeams = useMemo(() => {
    if (currentTbaMatch) return getAllianceTeams(currentTbaMatch, oppAllianceSide);
    return customOppTeams.map(t => String(t).trim()).filter(Boolean);
  }, [currentTbaMatch, oppAllianceSide, customOppTeams]);

  const penColors = useMemo(() => {
    const partners = ourTeams.filter(t => t !== '4585');
    const p1 = partners[0] ? `Team ${partners[0]}` : 'Partner 1';
    const p2 = partners[1] ? `Team ${partners[1]}` : 'Partner 2';
    return [
      { id: 'green', label: 'Team 4585', color: '#22C55E' },
      { id: 'blue', label: p1, color: '#38BDF8' },
      { id: 'amber', label: p2, color: '#F59E0B' },
      { id: 'red', label: 'Opponent', color: '#EF4444' },
      { id: 'white', label: 'Note', color: '#F8FAFC' }
    ];
  }, [ourTeams]);

  const teamProfiles = useMemo(() => {
    const map = {};
    const allTeams = new Set([
      ...ourTeams,
      ...oppTeams,
      ...Object.keys(oprs),
      ...history.filter(h => h.event === resolvedEvent && isRecordApproved(h) && h.data?.team).map(h => String(h.data.team).trim())
    ]);

    allTeams.forEach(t => {
      if (!t) return;
      const teamRecords = history
        .filter(h => h.event === resolvedEvent && String(h.data?.team).trim() === t && isRecordApproved(h))
        .sort((a, b) => getRecordTimestamp(a) - getRecordTimestamp(b));

      const matchRecs = teamRecords.filter(h => h.type === 'match');
      const pitRecs = teamRecords.filter(h => h.type === 'pit');

      const scores = matchRecs.map(m => calculateScore(m.data.autoPieces, m.data.teleopPieces, m.data.climb));
      const matchCount = matchRecs.length;
      const avgAuto = matchCount > 0 ? parseFloat((matchRecs.reduce((s, m) => s + Number(m.data.autoPieces || 0), 0) / matchCount).toFixed(1)) : 0;
      const avgTeleop = matchCount > 0 ? parseFloat((matchRecs.reduce((s, m) => s + Number(m.data.teleopPieces || 0), 0) / matchCount).toFixed(1)) : 0;
      const avgOff = matchCount > 0 ? parseFloat((scores.reduce((a, b) => a + b, 0) / matchCount).toFixed(1)) : 0;
      const climbCount = matchRecs.filter(m => Boolean(m.data.climb)).length;
      const climbRate = matchCount > 0 ? Math.round((climbCount / matchCount) * 100) : 0;
      const minScore = matchCount > 0 ? Math.min(...scores) : 0;
      const maxScore = matchCount > 0 ? Math.max(...scores) : 0;
      const latestScore = matchCount > 0 ? scores[scores.length - 1] : null;
      const zeroMatches = scores.filter(sc => sc <= 2).length;
      const lastMatchDead = matchCount > 0 && latestScore <= 2;

      let recentTrend = 0;
      if (matchCount >= 4) {
        const recent = scores.slice(-2);
        const earlier = scores.slice(0, -2);
        const rAvg = recent.reduce((a, b) => a + b, 0) / recent.length;
        const eAvg = earlier.reduce((a, b) => a + b, 0) / earlier.length;
        recentTrend = parseFloat((rAvg - eAvg).toFixed(1));
      }

      const defMatches = matchRecs.filter(m => Number(m.data.defenseQuality || 0) > 0);
      const defMatchesCount = defMatches.length;
      const defRate = matchCount > 0 ? Math.round((defMatchesCount / matchCount) * 100) : 0;
      const avgDefQuality = defMatchesCount > 0
        ? parseFloat((defMatches.reduce((s, m) => s + Number(m.data.defenseQuality || 0), 0) / defMatchesCount).toFixed(1))
        : 0;
      const totalFouls = matchRecs.reduce((s, m) => s + Number(m.data.defenseFouls || 0), 0);
      const avgFouls = matchCount > 0 ? parseFloat((totalFouls / matchCount).toFixed(1)) : 0;

      const latestPit = pitRecs.length > 0 ? pitRecs[pitRecs.length - 1] : null;
      const drivetrain = latestPit?.data?.drivetrain || 'Unknown';
      const mechanism = latestPit?.data?.mechanism || 'Unknown';

      const allNotesList = [
        ...pitRecs.map(p => p.data.notes).filter(Boolean),
        ...matchRecs.map(m => m.data.notes).filter(Boolean)
      ];
      const joinedNotesLower = allNotesList.join(' ').toLowerCase();
      const riskFlags = RISK_KEYWORDS.filter(kw => joinedNotesLower.includes(kw));
      const strengthFlags = STRENGTH_KEYWORDS.filter(kw => joinedNotesLower.includes(kw));

      const autoPoints = matchRecs
        .map(m => m.data?.autoStartPos)
        .filter(p => p && typeof p.x === 'number' && typeof p.y === 'number');
      const avgAutoX = autoPoints.length > 0
        ? parseFloat((autoPoints.reduce((s, p) => s + p.x, 0) / autoPoints.length).toFixed(1))
        : null;
      const avgAutoY = autoPoints.length > 0
        ? parseFloat((autoPoints.reduce((s, p) => s + p.y, 0) / autoPoints.length).toFixed(1))
        : null;

      const opr = oprs[t];
      const dpr = dprs[t];
      const ccwm = ccwms[t];
      const rankObj = rankings.find(r => String(r.team_key).replace('frc', '') === t);
      const tbaRank = rankObj ? rankObj.rank : null;

      let basePower = 15;
      if (opr !== undefined && matchCount > 0) basePower = (0.55 * opr) + (0.45 * avgOff);
      else if (opr !== undefined) basePower = opr;
      else if (matchCount > 0) basePower = avgOff;

      if (ccwm !== undefined) basePower += 0.12 * ccwm;
      if (recentTrend > 2) basePower += 1.5;
      else if (recentTrend < -3) basePower -= 2;

      const reliabilityPenalty = (lastMatchDead ? 6 : 0) + (zeroMatches * 2) + (avgFouls >= 1.5 ? avgFouls * 1.5 : 0) + (riskFlags.length > 0 ? 1.5 : 0);
      const power = parseFloat(Math.max(0, basePower - reliabilityPenalty).toFixed(1));

      let defScore = avgDefQuality * 2.2 + (defRate / 25);
      if (drivetrain === 'Swerve') defScore += 1.8;
      if (dpr !== undefined && dpr < 35) defScore += 0.8;
      defScore -= avgFouls * 1.6;
      defScore = parseFloat(Math.max(0, defScore).toFixed(1));

      map[t] = {
        team: t,
        opr,
        dpr,
        ccwm,
        tbaRank,
        tbaRecord: rankObj?.record ? `${rankObj.record.wins}-${rankObj.record.losses}-${rankObj.record.ties}` : '',
        matchCount,
        avgAuto,
        avgTeleop,
        avgOff,
        climbRate,
        minScore,
        maxScore,
        recentTrend,
        zeroMatches,
        lastMatchDead,
        defMatchesCount,
        defRate,
        avgDefQuality,
        avgFouls,
        drivetrain,
        mechanism,
        latestNotes: allNotesList.slice(-2),
        riskFlags,
        strengthFlags,
        avgAutoX,
        avgAutoY,
        autoStartCount: autoPoints.length,
        power,
        defScore
      };
    });

    return map;
  }, [ourTeams, oppTeams, oprs, dprs, ccwms, rankings, history, resolvedEvent]);

  const strategyAdvice = useMemo(() => {
    const ourProfiles = ourTeams.map(t => teamProfiles[t]).filter(Boolean);
    const oppProfiles = oppTeams.map(t => teamProfiles[t]).filter(Boolean);

    const ourTotal = parseFloat(ourProfiles.reduce((s, p) => s + p.power, 0).toFixed(1));
    const oppTotal = parseFloat(oppProfiles.reduce((s, p) => s + p.power, 0).toFixed(1));
    const margin = parseFloat((ourTotal - oppTotal).toFixed(1));

    const oppSorted = [...oppProfiles].sort((a, b) => b.power - a.power);
    const topThreat = oppSorted[0] || null;
    const oppTopShare = oppTotal > 0 && topThreat ? Math.round((topThreat.power / oppTotal) * 100) : 0;
    const isCarry = Boolean(topThreat && oppTopShare > 48 && topThreat.power >= 25);

    const similarMatches = [];
    if (ourProfiles.length > 0 && oppProfiles.length > 0) {
      const curOurVec = ourProfiles.map(p => p.power).sort((a, b) => b - a);
      const curOppVec = oppProfiles.map(p => p.power).sort((a, b) => b - a);

      ourMatches.forEach(pm => {
        if (String(pm.match_number) === activeMatchKey) return;
        if (!isMatchCompletedOnTba(pm)) return;

        const pRed = getAllianceTeams(pm, 'red');
        const pBlue = getAllianceTeams(pm, 'blue');
        const pOurSide = pRed.includes('4585') ? 'red' : 'blue';
        const pOppSide = pOurSide === 'red' ? 'blue' : 'red';
        const pOurTeams = pOurSide === 'red' ? pRed : pBlue;
        const pOppTeams = pOppSide === 'red' ? pRed : pBlue;

        const pOurVec = pOurTeams.map(t => teamProfiles[t]?.power ?? oprs[t] ?? 15).sort((a, b) => b - a);
        const pOppVec = pOppTeams.map(t => teamProfiles[t]?.power ?? oprs[t] ?? 15).sort((a, b) => b - a);

        const oppDiff = ([0, 1, 2].reduce((s, i) => s + Math.abs((curOppVec[i] || 0) - (pOppVec[i] || 0)), 0)) / 3;
        const ourDiff = ([0, 1, 2].reduce((s, i) => s + Math.abs((curOurVec[i] || 0) - (pOurVec[i] || 0)), 0)) / 3;
        const pMargin = pOurVec.reduce((a, b) => a + b, 0) - pOppVec.reduce((a, b) => a + b, 0);
        const marginDiff = Math.abs(margin - pMargin);

        const similarity = Math.round(Math.max(0, 100 - (oppDiff * 1.85 + ourDiff * 1.25 + marginDiff * 0.35)));
        if (similarity < 55) return;

        const pOurScore = pm.alliances?.[pOurSide]?.score ?? 0;
        const pOppScore = pm.alliances?.[pOppSide]?.score ?? 0;
        const outcome = pOurScore > pOppScore ? 'won' : (pOurScore < pOppScore ? 'lost' : 'tied');

        const savedPast = eventStrategies[String(pm.match_number)];
        const savedUsedDef = Boolean(savedPast && Object.values(savedPast.teamRoles || {}).some(r => r.role === 'Defense'));
        const scoutedUsedDef = history.some(h =>
          h.type === 'match' &&
          h.event === resolvedEvent &&
          String(h.data?.match) === String(pm.match_number) &&
          pOurTeams.includes(String(h.data?.team).trim()) &&
          isRecordApproved(h) &&
          Number(h.data?.defenseQuality || 0) >= 2
        );
        const usedDefense = savedUsedDef || scoutedUsedDef;

        similarMatches.push({
          matchNumber: pm.match_number,
          similarity,
          outcome,
          ourScore: pOurScore,
          oppScore: pOppScore,
          savedGoal: savedPast?.goal || '',
          usedDefense,
          defenseTarget: savedPast?.defenseTarget || ''
        });
      });

      similarMatches.sort((a, b) => (b.similarity - a.similarity) || (b.matchNumber - a.matchNumber));
    }

    const bestSimilar = similarMatches[0] || null;
    let defenseBias = 0;
    let goal = 'Focus Win + Key RP';
    if (margin >= 15) goal = 'Push All RPs';
    else if (margin >= 4) goal = 'Focus Win + Key RP';
    else if (margin >= -6) goal = 'Focus Win';
    else goal = 'Defense + Steal RPs';

    if (margin < 4 && isCarry) {
      defenseBias += 1.8;
    }

    const callouts = [];

    if (bestSimilar && bestSimilar.similarity >= 68) {
      if (bestSimilar.outcome === 'lost') {
        if (bestSimilar.usedDefense) {
          defenseBias -= 2.5;
          if (goal === 'Defense + Steal RPs') goal = 'Focus Win';
          callouts.push(`Past Loss QM ${bestSimilar.matchNumber} (${bestSimilar.similarity}% similar · ${bestSimilar.ourScore}-${bestSimilar.oppScore}) used Defense — shifting toward 3-bot offense & Climb RP.`);
        } else {
          defenseBias += 2.5;
          if (goal === 'Push All RPs' || goal === 'Focus Win + Key RP') goal = 'Focus Win';
          else goal = 'Defense + Steal RPs';
          callouts.push(`Past Loss QM ${bestSimilar.matchNumber} (${bestSimilar.similarity}% similar · ${bestSimilar.ourScore}-${bestSimilar.oppScore}) lacked defense — assigning defender to top threat.`);
        }
      } else if (bestSimilar.outcome === 'won') {
        if (bestSimilar.usedDefense) defenseBias += 1.5;
        else defenseBias -= 1.0;
        if (bestSimilar.savedGoal) goal = bestSimilar.savedGoal;
        callouts.push(`Past Win QM ${bestSimilar.matchNumber} (${bestSimilar.similarity}% similar · ${bestSimilar.ourScore}-${bestSimilar.oppScore}) succeeded — repeating winning formula.`);
      }
    }

    const shouldPlayDefense = margin < 4 && (goal === 'Defense + Steal RPs' || defenseBias > 0.5);

    const assignedRoles = {};
    if (ourProfiles.length === 3) {
      let bestPerm = null;
      let bestScore = -Infinity;
      const roleSet = shouldPlayDefense
        ? ['Main Scorer', 'Secondary / Feeder', 'Defense']
        : ['Main Scorer', 'Secondary / Feeder', 'Flex'];

      PERMUTATIONS_3.forEach(perm => {
        const pMain = ourProfiles[perm[0]];
        const pSec = ourProfiles[perm[1]];
        const pThird = ourProfiles[perm[2]];

        let score = (pMain.power * 1.25) + (pSec.power * 1.0) + (pSec.drivetrain === 'Swerve' ? 1.5 : 0);
        if (roleSet[2] === 'Defense') {
          score += (pThird.defScore * 2.4) + (pThird.drivetrain === 'Swerve' ? 2.0 : 0) - (pThird.power * 0.45);
        } else {
          score += (pThird.power * 0.9) + (pThird.defScore * 0.8);
        }

        if (score > bestScore) {
          bestScore = score;
          bestPerm = perm;
        }
      });

      if (bestPerm) {
        assignedRoles[ourProfiles[bestPerm[0]].team] = roleSet[0];
        assignedRoles[ourProfiles[bestPerm[1]].team] = roleSet[1];
        assignedRoles[ourProfiles[bestPerm[2]].team] = roleSet[2];
      }
    } else {
      const sortedOurs = [...ourProfiles].sort((a, b) => b.power - a.power);
      sortedOurs.forEach((p, idx) => {
        assignedRoles[p.team] = idx === 0 ? 'Main Scorer' : (idx === 1 ? 'Secondary / Feeder' : (shouldPlayDefense ? 'Defense' : 'Flex'));
      });
    }

    const assignedLanes = {};
    const remainingLanes = [...LANE_OPTIONS];
    const withAuto = ourProfiles.filter(p => p.avgAutoY !== null).sort((a, b) => a.avgAutoY - b.avgAutoY);
    withAuto.forEach(p => {
      const preferred = p.avgAutoY < 36 ? 'Top' : (p.avgAutoY > 64 ? 'Bottom' : 'Mid');
      const idx = remainingLanes.indexOf(preferred);
      const chosen = idx >= 0 ? remainingLanes.splice(idx, 1)[0] : remainingLanes.shift();
      assignedLanes[p.team] = chosen || 'Mid';
    });
    ourProfiles.filter(p => p.avgAutoY === null).forEach(p => {
      assignedLanes[p.team] = remainingLanes.shift() || 'Mid';
    });

    for (let i = 0; i < ourProfiles.length; i++) {
      for (let j = i + 1; j < ourProfiles.length; j++) {
        const a = ourProfiles[i];
        const b = ourProfiles[j];
        if (a.avgAutoX !== null && b.avgAutoX !== null) {
          const dist = Math.hypot(a.avgAutoX - b.avgAutoX, a.avgAutoY - b.avgAutoY);
          if (dist < 14) {
            callouts.push(`Auto Collision Risk: Team ${a.team} & Team ${b.team} start in the same zone — confirm separate paths.`);
          }
        }
      }
    }

    [...ourProfiles, ...oppProfiles].forEach(p => {
      const sideLabel = ourTeams.includes(p.team) ? 'Partner' : 'Opp';
      if (p.lastMatchDead) callouts.push(`${sideLabel} ${p.team} scored <= 2 pts in last match — check reliability.`);
      else if (p.zeroMatches > 0) callouts.push(`${sideLabel} ${p.team} had ${p.zeroMatches} breakdown match(es).`);
      if (p.avgFouls >= 1.5) callouts.push(`${sideLabel} ${p.team} averages ${p.avgFouls} fouls/match.`);
      if (!ourTeams.includes(p.team) && p.climbRate >= 70 && p.matchCount >= 2) {
        callouts.push(`Opp ${p.team} climbs ${p.climbRate}% of matches — contest or match Endgame RP.`);
      }
      if (p.riskFlags.length > 0) {
        callouts.push(`${sideLabel} ${p.team} notes mention: ${p.riskFlags.slice(0, 3).join(', ')}.`);
      }
    });

    if (isCarry) {
      if (shouldPlayDefense) {
        callouts.push(`Opp ${topThreat.team} carries ${oppTopShare}% of opponent scoring (${topThreat.power} est pts) — prime defense target.`);
      } else {
        callouts.push(`Opp ${topThreat.team} carries ${oppTopShare}% of opponent scoring (${topThreat.power} est pts) — Triple Offense recommended to secure maximum RPs.`);
      }
    }

    const outlookLabel = margin >= 15
      ? 'Strong Favorite'
      : (margin >= 4 ? 'Slight Favorite' : (margin >= -6 ? 'Toss-Up' : (margin >= -16 ? 'Slight Underdog' : 'Heavy Underdog')));

    return {
      ourTotal,
      oppTotal,
      margin,
      outlookLabel,
      goal,
      shouldPlayDefense,
      topThreat: shouldPlayDefense && isCarry ? topThreat.team : '',
      assignedRoles,
      assignedLanes,
      callouts,
      similarMatches: similarMatches.slice(0, 2)
    };
  }, [ourTeams, oppTeams, teamProfiles, ourMatches, activeMatchKey, oprs, eventStrategies, history, resolvedEvent]);

  useEffect(() => {
    const isMatchSwitched = currentKeyRef.current !== activeMatchKey;
    if (isMatchSwitched) {
      currentKeyRef.current = activeMatchKey;
    } else if (hasUnsavedChanges) {
      return;
    }

    const saved = eventStrategies[activeMatchKey];
    if (saved) {
      const mergedRoles = {};
      ourTeams.forEach((t, idx) => {
        mergedRoles[t] = saved.teamRoles?.[t] || {
          role: strategyAdvice.assignedRoles[t] || (idx === 0 ? 'Main Scorer' : 'Secondary / Feeder'),
          lane: strategyAdvice.assignedLanes[t] || LANE_OPTIONS[idx % 3],
          autoNote: ''
        };
      });
      setDraftPlan({
        goal: saved.goal || strategyAdvice.goal,
        defenseTarget: saved.defenseTarget || '',
        notes: saved.notes || '',
        teamRoles: mergedRoles,
        strokes: Array.isArray(saved.strokes) ? saved.strokes : []
      });
    } else {
      const seededRoles = {};
      ourTeams.forEach((t, idx) => {
        seededRoles[t] = {
          role: strategyAdvice.assignedRoles[t] || (idx === 0 ? 'Main Scorer' : 'Secondary / Feeder'),
          lane: strategyAdvice.assignedLanes[t] || LANE_OPTIONS[idx % 3],
          autoNote: ''
        };
      });
      setDraftPlan({
        goal: strategyAdvice.goal,
        defenseTarget: strategyAdvice.topThreat || '',
        notes: '',
        teamRoles: seededRoles,
        strokes: []
      });
    }
    setHasUnsavedChanges(false);
    setSaveToast('');
  }, [activeMatchKey, resolvedEvent, eventStrategies, ourTeams.join(',')]);

  const applySuggestedPlan = () => {
    if (!isLead) return;
    const nextRoles = {};
    ourTeams.forEach((t, idx) => {
      const existingNote = draftPlan.teamRoles?.[t]?.autoNote || '';
      nextRoles[t] = {
        role: strategyAdvice.assignedRoles[t] || (idx === 0 ? 'Main Scorer' : 'Secondary / Feeder'),
        lane: strategyAdvice.assignedLanes[t] || LANE_OPTIONS[idx % 3],
        autoNote: existingNote
      };
    });
    setDraftPlan(prev => ({
      ...prev,
      goal: strategyAdvice.goal,
      defenseTarget: strategyAdvice.topThreat || '',
      teamRoles: nextRoles
    }));
    setHasUnsavedChanges(true);
  };

  const updateTeamRoleField = (team, field, val) => {
    if (!isLead) return;
    setDraftPlan(prev => ({
      ...prev,
      teamRoles: {
        ...prev.teamRoles,
        [team]: {
          role: prev.teamRoles?.[team]?.role || 'Flex',
          lane: prev.teamRoles?.[team]?.lane || 'Mid',
          autoNote: prev.teamRoles?.[team]?.autoNote || '',
          [field]: val
        }
      }
    }));
    setHasUnsavedChanges(true);
  };

  const getSvgCoords = (e) => {
    const targetSvg = boardExpanded ? expandedSvgRef.current : svgRef.current;
    if (!targetSvg) return null;
    const rect = targetSvg.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const x = parseFloat(Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100)).toFixed(2));
    const y = parseFloat(Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100)).toFixed(2));
    return { x, y };
  };

  const handlePointerDown = (e) => {
    if (!isLead) return;
    const pt = getSvgCoords(e);
    if (!pt) return;
    drawingPointerRef.current = e.pointerId;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) {}
    setActiveStroke({ color: penColor, points: [pt] });
  };

  const handlePointerMove = (e) => {
    if (!isLead || !activeStroke || drawingPointerRef.current !== e.pointerId) return;
    const pt = getSvgCoords(e);
    if (!pt) return;
    setActiveStroke(prev => {
      if (!prev) return null;
      const last = prev.points[prev.points.length - 1];
      if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.6) return prev;
      return { ...prev, points: [...prev.points, pt] };
    });
  };

  const finishStroke = (e) => {
    if (!isLead || !activeStroke || drawingPointerRef.current !== e.pointerId) return;
    drawingPointerRef.current = null;
    if (activeStroke.points.length > 0) {
      setDraftPlan(prev => ({
        ...prev,
        strokes: [...(prev.strokes || []), activeStroke]
      }));
      setHasUnsavedChanges(true);
    }
    setActiveStroke(null);
  };

  const handleUndoStroke = () => {
    if (!isLead) return;
    setDraftPlan(prev => ({
      ...prev,
      strokes: (prev.strokes || []).slice(0, -1)
    }));
    setHasUnsavedChanges(true);
  };

  const handleClearStrokes = () => {
    if (!isLead) return;
    setDraftPlan(prev => ({ ...prev, strokes: [] }));
    setHasUnsavedChanges(true);
  };

  const handleSave = async () => {
    if (!isLead) return;
    await saveMatchStrategy(activeMatchKey, draftPlan);
    setHasUnsavedChanges(false);
    setSaveToast('Saved ✓');
    setTimeout(() => setSaveToast(''), 2500);
  };

  const currentMatchIdx = ourMatches.findIndex(m => String(m.match_number) === activeMatchKey);
  const goPrevMatch = () => {
    if (currentMatchIdx > 0) setStratMatchNum(String(ourMatches[currentMatchIdx - 1].match_number));
  };
  const goNextMatch = () => {
    if (currentMatchIdx >= 0 && currentMatchIdx < ourMatches.length - 1) {
      setStratMatchNum(String(ourMatches[currentMatchIdx + 1].match_number));
    }
  };

  const allStrokesToRender = activeStroke ? [...(draftPlan.strokes || []), activeStroke] : (draftPlan.strokes || []);
  const isSavedForThisMatch = Boolean(eventStrategies[activeMatchKey]);

  const renderSvgOverlay = (refObj, strokeWidthVal) => (
    <svg
      ref={refObj}
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishStroke}
      onPointerCancel={finishStroke}
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        touchAction: isLead ? 'none' : 'auto',
        pointerEvents: isLead ? 'auto' : 'none',
        cursor: isLead ? 'crosshair' : 'default'
      }}
    >
      {allStrokesToRender.map((stroke, idx) => (
        <polyline
          key={idx}
          fill="none"
          stroke={stroke.color}
          strokeWidth={strokeWidthVal}
          strokeLinecap="round"
          strokeLinejoin="round"
          points={(stroke.points || []).map(p => `${p.x},${p.y}`).join(' ')}
        />
      ))}
    </svg>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      {boardExpanded && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            backgroundColor: theme.bg,
            display: 'flex',
            flexDirection: 'column',
            padding: '10px',
            boxSizing: 'border-box',
            gap: '8px'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
            <span style={{ fontSize: '13px', fontWeight: '900', color: '#C4B5FD' }}>
              QM {activeMatchKey} · WHITEBOARD
            </span>
            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
              {isLead && (
                <>
                  <button
                    type="button"
                    disabled={(draftPlan.strokes || []).length === 0}
                    onClick={handleUndoStroke}
                    style={{ padding: '6px 10px', borderRadius: '8px', border: `1px solid ${theme.border}`, backgroundColor: theme.card, color: (draftPlan.strokes || []).length === 0 ? theme.border : 'white', fontSize: '11px', fontWeight: 'bold', cursor: (draftPlan.strokes || []).length === 0 ? 'not-allowed' : 'pointer' }}
                  >
                    Undo
                  </button>
                  <button
                    type="button"
                    disabled={(draftPlan.strokes || []).length === 0}
                    onClick={handleClearStrokes}
                    style={{ padding: '6px 10px', borderRadius: '8px', border: `1px solid ${theme.border}`, backgroundColor: theme.card, color: (draftPlan.strokes || []).length === 0 ? theme.border : theme.red, fontSize: '11px', fontWeight: 'bold', cursor: (draftPlan.strokes || []).length === 0 ? 'not-allowed' : 'pointer' }}
                  >
                    Clear
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setBoardExpanded(false)}
                style={{ padding: '6px 12px', borderRadius: '8px', border: 'none', backgroundColor: theme.green, color: '#052e16', fontSize: '12px', fontWeight: '900', cursor: 'pointer' }}
              >
                Done
              </button>
            </div>
          </div>

          {isLead && (
            <div style={{ display: 'flex', gap: '6px', flexShrink: 0, flexWrap: 'wrap' }}>
              {penColors.map(p => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPenColor(p.color)}
                  style={{
                    flex: 1,
                    padding: '6px 4px',
                    borderRadius: '8px',
                    fontSize: '11px',
                    fontWeight: '800',
                    cursor: 'pointer',
                    border: `2px solid ${penColor === p.color ? p.color : theme.border}`,
                    backgroundColor: penColor === p.color ? `${p.color}22` : theme.card,
                    color: p.color
                  }}
                >
                  ● {p.label}
                </button>
              ))}
            </div>
          )}

          <div
            style={{
              flex: 1,
              minHeight: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
              touchAction: isLead ? 'none' : 'auto'
            }}
          >
            <div
              style={{
                position: 'relative',
                width: '100%',
                maxWidth: `calc((100vh - ${isLead ? '120px' : '70px'}) * ${aspectRatio})`,
                aspectRatio: `${aspectRatio}`,
                backgroundColor: '#0F172A',
                borderRadius: '12px',
                overflow: 'hidden',
                boxShadow: '0 4px 20px rgba(0,0,0,0.5)',
                touchAction: isLead ? 'none' : 'auto'
              }}
            >
              {!fullImgFailed ? (
                <img
                  src={fullFieldImg}
                  alt="full-field-whiteboard-expanded"
                  onError={() => setFullImgFailed(true)}
                  onLoad={(e) => {
                    if (e.target.naturalWidth && e.target.naturalHeight) {
                      setAspectRatio(parseFloat((e.target.naturalWidth / e.target.naturalHeight).toFixed(3)));
                    }
                  }}
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'contain',
                    display: 'block',
                    pointerEvents: 'none',
                    userSelect: 'none'
                  }}
                />
              ) : (
                <div style={{ width: '100%', height: '100%', position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
                  <div style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: '2px', backgroundColor: '#334155' }} />
                  <div style={{ position: 'absolute', left: '12%', top: 0, bottom: 0, width: '2px', backgroundColor: '#EF444455' }} />
                  <div style={{ position: 'absolute', right: '12%', top: 0, bottom: 0, width: '2px', backgroundColor: '#3B82F655' }} />
                  <span style={{ fontSize: '12px', color: theme.muted, fontWeight: '700' }}>FULL FIELD WHITEBOARD</span>
                </div>
              )}
              {renderSvgOverlay(expandedSvgRef, '1.1')}
            </div>
          </div>
        </div>
      )}

      <div style={{ ...styles.card, marginBottom: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', gap: '8px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ fontSize: '14px', fontWeight: '900', color: '#C4B5FD' }}>HUSKYSTRAT</span>
            {isSavedForThisMatch && (
              <span style={{ fontSize: '10px', fontWeight: '800', padding: '3px 7px', borderRadius: '6px', backgroundColor: '#22C55E22', color: theme.green, border: '1px solid #22C55E55' }}>
                Saved
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setPartnerHuddle(!partnerHuddle)}
            style={{
              padding: '6px 10px',
              borderRadius: '10px',
              fontSize: '11px',
              fontWeight: '800',
              cursor: 'pointer',
              border: `1px solid ${partnerHuddle ? theme.green : theme.border}`,
              backgroundColor: partnerHuddle ? '#22C55E22' : '#0F172A',
              color: partnerHuddle ? theme.green : theme.text
            }}
          >
            {partnerHuddle ? 'Full View' : 'Partner Huddle'}
          </button>
        </div>

        <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
          <button
            type="button"
            disabled={currentMatchIdx <= 0}
            onClick={goPrevMatch}
            style={{
              padding: '10px 12px',
              borderRadius: '12px',
              border: `1px solid ${theme.border}`,
              backgroundColor: '#0F172A',
              color: currentMatchIdx <= 0 ? theme.border : 'white',
              fontWeight: 'bold',
              cursor: currentMatchIdx <= 0 ? 'not-allowed' : 'pointer'
            }}
          >
            ‹
          </button>
          {ourMatches.length > 0 ? (
            <select
              style={{ ...styles.input, padding: '10px 12px', fontSize: '14px', fontWeight: '800' }}
              value={ourMatches.some(m => String(m.match_number) === activeMatchKey) ? activeMatchKey : '__custom__'}
              onChange={e => {
                if (e.target.value !== '__custom__') setStratMatchNum(e.target.value);
              }}
            >
              {ourMatches.map(m => {
                const mNum = String(m.match_number);
                const red = getAllianceTeams(m, 'red');
                const side = red.includes('4585') ? 'RED' : 'BLUE';
                const savedMark = eventStrategies[mNum] ? ' ✓' : '';
                return (
                  <option key={mNum} value={mNum}>
                    QM {mNum} ({side}){savedMark}
                  </option>
                );
              })}
              {!ourMatches.some(m => String(m.match_number) === activeMatchKey) && (
                <option value="__custom__">Match #{activeMatchKey}</option>
              )}
            </select>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', ...styles.input, padding: '0 10px', gap: '4px' }}>
              <span style={{ color: theme.muted, fontWeight: '800', fontSize: '14px' }}>Match #</span>
              <input
                type="number"
                min={1}
                value={stratMatchNum || '1'}
                onChange={e => setStratMatchNum(e.target.value)}
                style={{ width: '100%', padding: '10px 0', border: 'none', backgroundColor: 'transparent', color: 'white', fontWeight: '800', fontSize: '14px', outline: 'none' }}
              />
            </div>
          )}
          <button
            type="button"
            disabled={currentMatchIdx < 0 || currentMatchIdx >= ourMatches.length - 1}
            onClick={goNextMatch}
            style={{
              padding: '10px 12px',
              borderRadius: '12px',
              border: `1px solid ${theme.border}`,
              backgroundColor: '#0F172A',
              color: (currentMatchIdx < 0 || currentMatchIdx >= ourMatches.length - 1) ? theme.border : 'white',
              fontWeight: 'bold',
              cursor: (currentMatchIdx < 0 || currentMatchIdx >= ourMatches.length - 1) ? 'not-allowed' : 'pointer'
            }}
          >
            ›
          </button>
        </div>

        {!currentTbaMatch && (
          <div style={{ marginTop: '10px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <span style={{ fontSize: '10px', color: theme.muted, fontWeight: '800' }}>CUSTOM MATCHUP TEAMS</span>
              <div style={{ display: 'flex', gap: '4px' }}>
                <button
                  type="button"
                  onClick={() => setCustomAlliance('red')}
                  style={{ padding: '3px 8px', borderRadius: '6px', fontSize: '10px', fontWeight: '800', border: `1px solid ${customAlliance === 'red' ? theme.red : theme.border}`, backgroundColor: customAlliance === 'red' ? '#EF444433' : '#0F172A', color: customAlliance === 'red' ? theme.red : theme.muted, cursor: 'pointer' }}
                >
                  4585 Red
                </button>
                <button
                  type="button"
                  onClick={() => setCustomAlliance('blue')}
                  style={{ padding: '3px 8px', borderRadius: '6px', fontSize: '10px', fontWeight: '800', border: `1px solid ${customAlliance === 'blue' ? '#3B82F6' : theme.border}`, backgroundColor: customAlliance === 'blue' ? '#3B82F633' : '#0F172A', color: customAlliance === 'blue' ? '#3B82F6' : theme.muted, cursor: 'pointer' }}
                >
                  4585 Blue
                </button>
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '6px', marginBottom: '6px' }}>
              {customOurTeams.map((val, idx) => (
                <input
                  key={`our-${idx}`}
                  type="number"
                  placeholder={`Our #${idx + 1}`}
                  value={val}
                  onChange={e => {
                    const next = [...customOurTeams];
                    next[idx] = e.target.value;
                    setCustomOurTeams(next);
                  }}
                  style={{ ...styles.input, padding: '8px', fontSize: '12px' }}
                />
              ))}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '6px' }}>
              {customOppTeams.map((val, idx) => (
                <input
                  key={`opp-${idx}`}
                  type="number"
                  placeholder={`Opp #${idx + 1}`}
                  value={val}
                  onChange={e => {
                    const next = [...customOppTeams];
                    next[idx] = e.target.value;
                    setCustomOppTeams(next);
                  }}
                  style={{ ...styles.input, padding: '8px', fontSize: '12px' }}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      {!partnerHuddle && (
        <div style={{
          ...styles.card,
          marginBottom: 0,
          borderLeft: `4px solid ${strategyAdvice.margin >= 4 ? theme.green : (strategyAdvice.margin <= -6 ? theme.red : theme.amber)}`
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
            <span style={{ fontSize: '11px', fontWeight: '900', color: '#C4B5FD' }}>STRATEGY ENGINE</span>
            <span style={{
              fontSize: '10px',
              fontWeight: '900',
              padding: '3px 8px',
              borderRadius: '6px',
              backgroundColor: strategyAdvice.margin >= 4 ? '#22C55E22' : (strategyAdvice.margin <= -6 ? '#EF444422' : '#F59E0B22'),
              color: strategyAdvice.margin >= 4 ? theme.green : (strategyAdvice.margin <= -6 ? theme.red : theme.amber)
            }}>
              {strategyAdvice.outlookLabel} ({strategyAdvice.margin >= 0 ? `+${strategyAdvice.margin}` : strategyAdvice.margin})
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '10px' }}>
            <div style={{ ...styles.subCard, padding: '8px', textAlign: 'center', border: `1px solid ${ourAllianceSide === 'red' ? '#EF444444' : '#3B82F644'}` }}>
              <div style={{ fontSize: '10px', fontWeight: '800', color: ourAllianceSide === 'red' ? theme.red : '#3B82F6' }}>
                OUR ALLIANCE ({ourAllianceSide.toUpperCase()})
              </div>
              <div style={{ fontSize: '18px', fontWeight: '900', marginTop: '2px' }}>{strategyAdvice.ourTotal}</div>
            </div>
            <div style={{ ...styles.subCard, padding: '8px', textAlign: 'center', border: `1px solid ${oppAllianceSide === 'red' ? '#EF444444' : '#3B82F644'}` }}>
              <div style={{ fontSize: '10px', fontWeight: '800', color: oppAllianceSide === 'red' ? theme.red : '#3B82F6' }}>
                OPPONENTS ({oppAllianceSide.toUpperCase()})
              </div>
              <div style={{ fontSize: '18px', fontWeight: '900', marginTop: '2px' }}>{strategyAdvice.oppTotal}</div>
            </div>
          </div>

          <div style={{ ...styles.subCard, padding: '8px', marginBottom: '8px', fontSize: '12px' }}>
            <div><strong style={{ color: theme.green }}>Suggested Goal:</strong> {strategyAdvice.goal}</div>
            {strategyAdvice.topThreat && (
              <div style={{ marginTop: '3px' }}><strong style={{ color: theme.red }}>Top Threat:</strong> Team {strategyAdvice.topThreat}</div>
            )}
          </div>

          {strategyAdvice.similarMatches.length > 0 && (
            <div style={{ ...styles.subCard, padding: '8px', marginBottom: '8px' }}>
              <div style={{ fontSize: '10px', fontWeight: '900', color: '#38BDF8', marginBottom: '4px' }}>PAST MATCHUP MEMORY</div>
              {strategyAdvice.similarMatches.map(sm => (
                <div key={sm.matchNumber} style={{ fontSize: '11px', color: theme.muted, marginTop: '2px' }}>
                  QM {sm.matchNumber} ({sm.similarity}% match) ·{' '}
                  <span style={{ fontWeight: '800', color: sm.outcome === 'won' ? theme.green : (sm.outcome === 'lost' ? theme.red : theme.amber) }}>
                    {sm.outcome.toUpperCase()} {sm.ourScore}-{sm.oppScore}
                  </span>
                  {sm.usedDefense ? ' · Defense Played' : ' · Full Offense'}
                </div>
              ))}
            </div>
          )}

          {strategyAdvice.callouts.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: isLead ? '10px' : '0' }}>
              {strategyAdvice.callouts.map((c, idx) => (
                <div key={idx} style={{ fontSize: '11px', color: theme.amber, fontWeight: '600' }}>
                  • {c}
                </div>
              ))}
            </div>
          )}

          {isLead && (
            <button
              type="button"
              onClick={applySuggestedPlan}
              style={{ ...styles.btnOutline, padding: '10px', fontSize: '12px', borderColor: '#8B5CF6', color: '#C4B5FD' }}
            >
              Apply Suggested Plan
            </button>
          )}
        </div>
      )}

      <div
        style={{
          ...styles.card,
          marginBottom: 0,
          padding: '10px 8px',
          width: 'calc(100vw - 24px)',
          maxWidth: '900px',
          marginLeft: '50%',
          transform: 'translateX(-50%)'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', padding: '0 4px' }}>
          <span style={{ fontSize: '13px', fontWeight: '900', color: theme.text }}>WHITEBOARD</span>
          <div style={{ display: 'flex', gap: '6px' }}>
            {isLead && (
              <>
                <button
                  type="button"
                  disabled={(draftPlan.strokes || []).length === 0}
                  onClick={handleUndoStroke}
                  style={{ padding: '4px 10px', borderRadius: '8px', border: `1px solid ${theme.border}`, backgroundColor: '#0F172A', color: (draftPlan.strokes || []).length === 0 ? theme.border : 'white', fontSize: '11px', fontWeight: 'bold', cursor: (draftPlan.strokes || []).length === 0 ? 'not-allowed' : 'pointer' }}
                >
                  Undo
                </button>
                <button
                  type="button"
                  disabled={(draftPlan.strokes || []).length === 0}
                  onClick={handleClearStrokes}
                  style={{ padding: '4px 10px', borderRadius: '8px', border: `1px solid ${theme.border}`, backgroundColor: '#0F172A', color: (draftPlan.strokes || []).length === 0 ? theme.border : theme.red, fontSize: '11px', fontWeight: 'bold', cursor: (draftPlan.strokes || []).length === 0 ? 'not-allowed' : 'pointer' }}
                >
                  Clear
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setBoardExpanded(true)}
              style={{ padding: '4px 10px', borderRadius: '8px', border: `1px solid ${theme.green}`, backgroundColor: '#22C55E22', color: theme.green, fontSize: '11px', fontWeight: '800', cursor: 'pointer' }}
            >
              Expand ⤢
            </button>
          </div>
        </div>

        {isLead && (
          <div style={{ display: 'flex', gap: '6px', marginBottom: '8px', flexWrap: 'wrap', padding: '0 4px' }}>
            {penColors.map(p => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPenColor(p.color)}
                style={{
                  flex: 1,
                  padding: '6px 4px',
                  borderRadius: '8px',
                  fontSize: '10px',
                  fontWeight: '800',
                  cursor: 'pointer',
                  border: `2px solid ${penColor === p.color ? p.color : theme.border}`,
                  backgroundColor: penColor === p.color ? `${p.color}22` : '#0F172A',
                  color: p.color
                }}
              >
                ● {p.label}
              </button>
            ))}
          </div>
        )}

        <div
          style={{
            position: 'relative',
            width: '100%',
            aspectRatio: `${aspectRatio}`,
            borderRadius: '12px',
            overflow: 'hidden',
            border: `1px solid ${theme.border}`,
            backgroundColor: '#0F172A',
            touchAction: isLead ? 'none' : 'auto'
          }}
        >
          {!fullImgFailed ? (
            <img
              src={fullFieldImg}
              alt="full-field-whiteboard"
              onError={() => setFullImgFailed(true)}
              onLoad={(e) => {
                if (e.target.naturalWidth && e.target.naturalHeight) {
                  setAspectRatio(parseFloat((e.target.naturalWidth / e.target.naturalHeight).toFixed(3)));
                }
              }}
              style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block', pointerEvents: 'none', userSelect: 'none' }}
            />
          ) : (
            <div style={{ height: '100%', width: '100%', position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
              <div style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: '2px', backgroundColor: '#334155' }} />
              <div style={{ position: 'absolute', left: '12%', top: 0, bottom: 0, width: '2px', backgroundColor: '#EF444455' }} />
              <div style={{ position: 'absolute', right: '12%', top: 0, bottom: 0, width: '2px', backgroundColor: '#3B82F655' }} />
              <span style={{ fontSize: '11px', color: theme.muted, fontWeight: '700' }}>FULL FIELD WHITEBOARD</span>
            </div>
          )}
          {renderSvgOverlay(svgRef, '1.3')}
        </div>
      </div>

      <div style={{ ...styles.card, marginBottom: 0 }}>
        <div style={{ fontSize: '13px', fontWeight: '900', color: theme.green, marginBottom: '10px' }}>MATCH PLAN</div>

        <div style={{ marginBottom: '10px' }}>
          <label style={{ fontSize: '10px', color: theme.muted, fontWeight: '800', display: 'block', marginBottom: '5px' }}>PRIORITY GOAL</label>
          {partnerHuddle || !isLead ? (
            <div style={{ ...styles.subCard, padding: '10px', fontSize: '14px', fontWeight: '900', color: theme.green }}>
              {draftPlan.goal}
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
              {GOAL_OPTIONS.map(opt => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => { setDraftPlan(prev => ({ ...prev, goal: opt })); setHasUnsavedChanges(true); }}
                  style={styles.pickerBtn(draftPlan.goal === opt)}
                >
                  {opt}
                </button>
              ))}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '10px' }}>
          {ourTeams.map(team => {
            const prof = teamProfiles[team];
            const plan = draftPlan.teamRoles?.[team] || { role: 'Flex', lane: 'Mid', autoNote: '' };
            const isUs = team === '4585';
            return (
              <div
                key={team}
                style={{
                  ...styles.subCard,
                  padding: '10px',
                  border: `1px solid ${isUs ? theme.green : (ourAllianceSide === 'red' ? '#EF444444' : '#3B82F644')}`
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <span style={{ fontSize: '14px', fontWeight: '900', color: isUs ? theme.green : 'white' }}>
                    Team {team} {isUs && '★'}
                  </span>
                  {!partnerHuddle && prof && (
                    <span style={{ fontSize: '11px', color: theme.muted, fontWeight: '700' }}>
                      Est {prof.power} · {prof.drivetrain} · Climb {prof.climbRate}%
                    </span>
                  )}
                </div>

                {partnerHuddle || !isLead ? (
                  <div style={{ fontSize: '13px', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <div>
                      <strong style={{ color: '#38BDF8' }}>{plan.role}</strong> · Lane: <strong>{plan.lane}</strong>
                    </div>
                    {plan.autoNote && (
                      <div style={{ color: theme.muted, fontSize: '12px' }}>Auto: {plan.autoNote}</div>
                    )}
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: '6px' }}>
                      <select
                        value={plan.role}
                        onChange={e => updateTeamRoleField(team, 'role', e.target.value)}
                        style={{ ...styles.input, padding: '8px', fontSize: '12px' }}
                      >
                        {ROLE_OPTIONS.map(r => <option key={r} value={r}>{r}</option>)}
                      </select>
                      <select
                        value={plan.lane}
                        onChange={e => updateTeamRoleField(team, 'lane', e.target.value)}
                        style={{ ...styles.input, padding: '8px', fontSize: '12px' }}
                      >
                        {LANE_OPTIONS.map(l => <option key={l} value={l}>{l} Lane</option>)}
                      </select>
                    </div>
                    <input
                      placeholder="Auto path / notes for this bot..."
                      value={plan.autoNote}
                      onChange={e => updateTeamRoleField(team, 'autoNote', e.target.value)}
                      style={{ ...styles.input, padding: '8px', fontSize: '12px' }}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div style={{ marginBottom: '10px' }}>
          <label style={{ fontSize: '10px', color: theme.muted, fontWeight: '800', display: 'block', marginBottom: '5px' }}>DEFENSE TARGET</label>
          {partnerHuddle || !isLead ? (
            <div style={{ ...styles.subCard, padding: '8px', fontSize: '13px', fontWeight: 'bold', color: draftPlan.defenseTarget ? theme.red : theme.muted }}>
              {draftPlan.defenseTarget ? `Team ${draftPlan.defenseTarget}` : 'None'}
            </div>
          ) : (
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => { setDraftPlan(prev => ({ ...prev, defenseTarget: '' })); setHasUnsavedChanges(true); }}
                style={styles.pickerBtn(!draftPlan.defenseTarget)}
              >
                None
              </button>
              {oppTeams.map(t => (
                <button
                  key={t}
                  type="button"
                  onClick={() => { setDraftPlan(prev => ({ ...prev, defenseTarget: t })); setHasUnsavedChanges(true); }}
                  style={styles.pickerBtn(draftPlan.defenseTarget === t)}
                >
                  {t}
                </button>
              ))}
            </div>
          )}
        </div>

        {!partnerHuddle && (
          <div>
            <label style={{ fontSize: '10px', color: theme.muted, fontWeight: '800', display: 'block', marginBottom: '5px' }}>DRIVE TEAM NOTES</label>
            {!isLead ? (
              <div style={{ ...styles.subCard, padding: '8px', fontSize: '12px', color: draftPlan.notes ? theme.text : theme.muted }}>
                {draftPlan.notes || 'No notes saved.'}
              </div>
            ) : (
              <textarea
                placeholder="Match reminders, endgame plan, foul watchouts..."
                value={draftPlan.notes}
                onChange={e => { setDraftPlan(prev => ({ ...prev, notes: e.target.value })); setHasUnsavedChanges(true); }}
                style={{ ...styles.input, height: '64px', resize: 'none', fontSize: '13px' }}
              />
            )}
          </div>
        )}
      </div>

      {isLead && (
        <button
          type="button"
          onClick={handleSave}
          style={{
            ...styles.btn,
            backgroundColor: hasUnsavedChanges ? theme.green : '#1E293B',
            color: hasUnsavedChanges ? '#052e16' : theme.green,
            border: hasUnsavedChanges ? 'none' : `1px solid ${theme.green}`
          }}
        >
          {saveToast || (hasUnsavedChanges ? 'SAVE STRATEGY PLAN' : 'STRATEGY SAVED')}
        </button>
      )}

      {!partnerHuddle && (
        <div style={{ ...styles.card, marginBottom: 0 }}>
          <div style={{ fontSize: '13px', fontWeight: '900', color: theme.text, marginBottom: '10px' }}>
            MATCHUP SCOUTING ({oppTeams.length > 0 ? `${ourTeams.length}v${oppTeams.length}` : 'TEAMS'})
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {[...ourTeams.map(t => ({ team: t, side: ourAllianceSide })), ...oppTeams.map(t => ({ team: t, side: oppAllianceSide }))].map(({ team, side }) => {
              const p = teamProfiles[team];
              const isOurTeam = ourTeams.includes(team);
              return (
                <div
                  key={`${side}-${team}`}
                  style={{
                    ...styles.subCard,
                    padding: '10px',
                    borderLeft: `4px solid ${side === 'red' ? theme.red : '#3B82F6'}`
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '14px', fontWeight: '900', color: team === '4585' ? theme.green : 'white' }}>
                      Team {team} {team === '4585' && '★'}
                      <span style={{ fontSize: '10px', color: theme.muted, marginLeft: '6px', fontWeight: '700' }}>
                        {isOurTeam ? 'ALLY' : 'OPP'}
                      </span>
                    </span>
                    <span style={{ fontSize: '12px', fontWeight: '900', color: '#38BDF8' }}>
                      Est {p?.power ?? 15}
                    </span>
                  </div>
                  {p && (
                    <>
                      <div style={{ fontSize: '11px', color: theme.muted, marginTop: '4px' }}>
                        OPR: {p.opr ?? 'N/A'} | Rank: {p.tbaRank ? `#${p.tbaRank}` : 'N/A'} | {p.drivetrain} / {p.mechanism}
                      </div>
                      <div style={{ fontSize: '11px', color: theme.text, marginTop: '2px' }}>
                        Scouted ({p.matchCount}M): Auto {p.avgAuto} · Tele {p.avgTeleop} · Climb {p.climbRate}% · Def {p.avgDefQuality} · Fouls {p.avgFouls}
                      </div>
                      {(p.lastMatchDead || p.zeroMatches > 0 || p.avgFouls >= 1.5 || p.riskFlags.length > 0) && (
                        <div style={{ fontSize: '10px', color: theme.red, fontWeight: 'bold', marginTop: '4px' }}>
                          {p.lastMatchDead ? 'Dead last match · ' : ''}
                          {p.zeroMatches > 0 ? `${p.zeroMatches} low/0pt match · ` : ''}
                          {p.avgFouls >= 1.5 ? `High fouls (${p.avgFouls}) · ` : ''}
                          {p.riskFlags.length > 0 ? `Notes: ${p.riskFlags.join(', ')}` : ''}
                        </div>
                      )}
                      {p.latestNotes.length > 0 && (
                        <div style={{ fontSize: '11px', color: theme.muted, fontStyle: 'italic', marginTop: '4px' }}>
                          "{p.latestNotes.join(' | ')}"
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export default HuskyStrat;