import React, { useState, useEffect, useMemo } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';

const FIELD_IMAGES = {
  red: '/red.png',
  blue: '/blue.png'
};

const getRecordTimestamp = (item) => {
  if (item.createdAt) return Number(item.createdAt);
  const parsed = parseInt(String(item.id || '').split('_')[0], 10);
  return Number.isNaN(parsed) ? 0 : parsed;
};

const isRecordApproved = (item) => {
  return item.approvalStatus === 'approved';
};

const getAllianceTeams = (match, alliance) => {
  const obj = match?.alliances?.[alliance];
  const raw = obj?.team_keys || obj?.teams || [];
  return raw.map(t => String(t).replace(/^frc/, '').trim()).filter(Boolean);
};

const computeZScores = (valuesByTeam) => {
  const keys = Object.keys(valuesByTeam);
  if (keys.length === 0) return {};
  const vals = keys.map(k => valuesByTeam[k]);
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const variance = vals.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / vals.length;
  const std = Math.sqrt(variance);
  const out = {};
  keys.forEach(k => {
    out[k] = std > 0.001 ? (valuesByTeam[k] - mean) / std : 0;
  });
  return out;
};

const safeSetStorage = (key, value) => {
  try {
    localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
  } catch (e) {
    console.warn('Storage quota exceeded or unavailable', e);
  }
};

const calculateScore = (auto, teleop, climb) => {
  return (Number(auto) * 2) + Number(teleop) + (climb ? 5 : 0);
};

const compressImage = (file, maxWidth = 640, maxHeight = 640, quality = 0.6) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target.result;
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;
        if (width > height) {
          if (width > maxWidth) {
            height = Math.round(height * (maxWidth / width));
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width = Math.round(width * (maxHeight / height));
            height = maxHeight;
          }
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = error => reject(error);
    };
    reader.onerror = error => reject(error);
  });
};

const STATION_SLOTS = [
  { key: 'red-0', label: 'Red 1', alliance: 'red', idx: 0 },
  { key: 'red-1', label: 'Red 2', alliance: 'red', idx: 1 },
  { key: 'red-2', label: 'Red 3', alliance: 'red', idx: 2 },
  { key: 'blue-0', label: 'Blue 1', alliance: 'blue', idx: 0 },
  { key: 'blue-1', label: 'Blue 2', alliance: 'blue', idx: 1 },
  { key: 'blue-2', label: 'Blue 3', alliance: 'blue', idx: 2 }
];

const EMPTY_AI_STATE = {
  suggestions: '',
  recommendedOrder: [],
  recommendedCategories: {},
  previewOrder: false,
  loading: false,
  error: ''
};

const EMPTY_MATCH = { match: '', team: '', alliance: 'red', autoStartPos: null, autoPieces: 0, teleopPieces: 0, climb: false, defenseQuality: 0, defenseFouls: 0, notes: '' };
const EMPTY_PIT = { team: '', drivetrain: 'Swerve', mechanism: 'None', notes: '', photos: [] };

const Counter = ({ label, value, onUpdate, theme }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
    <span style={{ fontSize: '14px', fontWeight: '600' }}>{label}</span>
    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
      <button
        type="button"
        onClick={() => onUpdate(Math.max(0, (parseInt(value, 10) || 0) - 1))}
        style={{ width: '40px', height: '40px', borderRadius: '12px', border: `1px solid ${theme.border}`, backgroundColor: '#1E293B', color: 'white', fontWeight: 'bold', cursor: 'pointer' }}
      >
        -
      </button>
      <input
        type="number"
        value={value}
        onChange={(e) => {
          const val = e.target.value;
          onUpdate(val === '' ? '' : Math.max(0, parseInt(val, 10) || 0));
        }}
        style={{ width: '45px', backgroundColor: 'transparent', border: 'none', color: 'white', textAlign: 'center', fontSize: '18px', fontWeight: '800', outline: 'none' }}
      />
      <button
        type="button"
        onClick={() => onUpdate((parseInt(value, 10) || 0) + 1)}
        style={{ width: '40px', height: '40px', borderRadius: '12px', border: 'none', backgroundColor: theme.green, color: '#000', fontWeight: 'bold', cursor: 'pointer' }}
      >
        +
      </button>
    </div>
  </div>
);

const FieldStartPicker = ({ alliance, value, onChange, hasError, theme }) => {
  const [imgFailed, setImgFailed] = useState({ red: false, blue: false });
  const activeAlliance = alliance === 'blue' ? 'blue' : 'red';
  const showFallback = imgFailed[activeAlliance];

  const handleTap = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = Math.max(0, Math.min(100, parseFloat((((e.clientX - rect.left) / rect.width) * 100).toFixed(1))));
    const y = Math.max(0, Math.min(100, parseFloat((((e.clientY - rect.top) / rect.height) * 100).toFixed(1))));
    onChange({ x, y });
  };

  return (
    <div
      onClick={handleTap}
      style={{
        position: 'relative',
        width: '100%',
        borderRadius: '12px',
        overflow: 'hidden',
        border: `2px solid ${hasError ? theme.red : (activeAlliance === 'red' ? '#EF444488' : '#3B82F688')}`,
        backgroundColor: activeAlliance === 'red' ? '#2A1215' : '#111E36',
        cursor: 'crosshair',
        userSelect: 'none',
        touchAction: 'manipulation',
        minHeight: showFallback ? '180px' : 'auto',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center'
      }}
    >
      {!showFallback ? (
        <img
          src={FIELD_IMAGES[activeAlliance]}
          alt={`${activeAlliance}-field`}
          onError={() => setImgFailed(prev => ({ ...prev, [activeAlliance]: true }))}
          style={{ width: '100%', display: 'block', pointerEvents: 'none' }}
        />
      ) : (
        <div style={{ padding: '24px', textAlign: 'center', pointerEvents: 'none' }}>
          <div style={{ fontSize: '12px', fontWeight: '800', color: activeAlliance === 'red' ? theme.red : '#3B82F6' }}>
            {activeAlliance.toUpperCase()} ALLIANCE FIELD
          </div>
          <div style={{ fontSize: '11px', color: theme.muted, marginTop: '4px' }}>
            Tap anywhere to set auto start position
          </div>
        </div>
      )}

      {value && typeof value.x === 'number' && typeof value.y === 'number' && (
        <div
          style={{
            position: 'absolute',
            left: `${value.x}%`,
            top: `${value.y}%`,
            transform: 'translate(-50%, -50%)',
            width: '18px',
            height: '18px',
            borderRadius: '50%',
            backgroundColor: activeAlliance === 'red' ? theme.red : '#3B82F6',
            border: '3px solid white',
            boxShadow: '0 0 10px rgba(0, 0, 0, 0.85)',
            pointerEvents: 'none'
          }}
        />
      )}
    </div>
  );
};

const TeamAutoHeatmap = ({ matchRecords, theme, styles }) => {
  const redPoints = matchRecords
    .filter(m => m.data?.autoStartPos && (m.data.alliance || 'red') === 'red')
    .map(m => m.data.autoStartPos);
  const bluePoints = matchRecords
    .filter(m => m.data?.autoStartPos && m.data.alliance === 'blue')
    .map(m => m.data.autoStartPos);

  const [selectedSide, setSelectedSide] = useState(null);
  const [imgFailed, setImgFailed] = useState({ red: false, blue: false });

  if (redPoints.length === 0 && bluePoints.length === 0) return null;

  const defaultSide = redPoints.length >= bluePoints.length ? 'red' : 'blue';
  const activeSide = selectedSide || defaultSide;
  const activePoints = activeSide === 'red' ? redPoints : bluePoints;
  const showFallback = imgFailed[activeSide];

  return (
    <div style={{ marginBottom: '10px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
        <h4 style={{ margin: 0, fontSize: '11px', color: theme.amber, fontWeight: '900' }}>
          AUTO START HEATMAP ({activePoints.length})
        </h4>
        <div style={{ display: 'flex', gap: '4px' }}>
          <button
            type="button"
            disabled={redPoints.length === 0}
            onClick={() => setSelectedSide('red')}
            style={{
              padding: '3px 8px',
              borderRadius: '6px',
              fontSize: '10px',
              fontWeight: 'bold',
              cursor: redPoints.length === 0 ? 'not-allowed' : 'pointer',
              border: `1px solid ${activeSide === 'red' ? theme.red : theme.border}`,
              backgroundColor: activeSide === 'red' ? '#EF444433' : 'transparent',
              color: activeSide === 'red' ? theme.red : theme.muted,
              opacity: redPoints.length === 0 ? 0.4 : 1
            }}
          >
            Red ({redPoints.length})
          </button>
          <button
            type="button"
            disabled={bluePoints.length === 0}
            onClick={() => setSelectedSide('blue')}
            style={{
              padding: '3px 8px',
              borderRadius: '6px',
              fontSize: '10px',
              fontWeight: 'bold',
              cursor: bluePoints.length === 0 ? 'not-allowed' : 'pointer',
              border: `1px solid ${activeSide === 'blue' ? '#3B82F6' : theme.border}`,
              backgroundColor: activeSide === 'blue' ? '#3B82F633' : 'transparent',
              color: activeSide === 'blue' ? '#3B82F6' : theme.muted,
              opacity: bluePoints.length === 0 ? 0.4 : 1
            }}
          >
            Blue ({bluePoints.length})
          </button>
        </div>
      </div>

      <div
        style={{
          ...styles.subCard,
          padding: 0,
          position: 'relative',
          overflow: 'hidden',
          border: `1px solid ${activeSide === 'red' ? '#EF444455' : '#3B82F655'}`,
          backgroundColor: activeSide === 'red' ? '#2A1215' : '#111E36',
          minHeight: showFallback ? '160px' : 'auto'
        }}
      >
        {!showFallback && (
          <img
            src={FIELD_IMAGES[activeSide]}
            alt={`${activeSide}-heatmap-field`}
            onError={() => setImgFailed(prev => ({ ...prev, [activeSide]: true }))}
            style={{ width: '100%', display: 'block', pointerEvents: 'none', opacity: 0.85 }}
          />
        )}
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
          {activePoints.map((pt, idx) => (
            <div
              key={idx}
              style={{
                position: 'absolute',
                left: `${pt.x}%`,
                top: `${pt.y}%`,
                width: '24%',
                aspectRatio: '1 / 1',
                transform: 'translate(-50%, -50%)',
                borderRadius: '50%',
                background: 'radial-gradient(circle, rgba(239,68,68,0.68) 0%, rgba(245,158,11,0.42) 38%, rgba(34,197,94,0.18) 70%, rgba(34,197,94,0) 100%)',
                mixBlendMode: 'screen'
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
};

const HuskyScout = ({
  db,
  firebaseConfig,
  currentUser,
  userRole,
  isLead,
  isOnline,
  todayStr,
  events,
  appMode,
  resolvedEvent,
  matches,
  oprs,
  dprs,
  ccwms,
  rankings,
  tbaError,
  history,
  saveScoutingRecord,
  updateApprovalStatus,
  approveScouterPending,
  deleteScoutingRecord,
  customOrders,
  setCustomOrders,
  teamCategories,
  setTeamCategories,
  updateFirebasePicklist,
  eventAssignments,
  saveEventAssignments,
  myAssignedMatches,
  nextAssignedMatch,
  allLoginNames,
  view,
  setView,
  stationSlot,
  setStationSlot,
  matchData,
  setMatchData,
  editingRecord,
  setEditingRecord,
  editReturnView,
  setEditReturnView,
  theme,
  styles
}) => {
  const [showDefaultStats, setShowDefaultStats] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [shiftScouter, setShiftScouter] = useState('');
  const [shiftSlot, setShiftSlot] = useState('red-0');
  const [shiftStart, setShiftStart] = useState('1');
  const [shiftEnd, setShiftEnd] = useState('20');
  const [assignFilter, setAssignFilter] = useState('all');
  const [aiStrategy, setAiStrategy] = useState('balanced');
  const [ourInfo, setOurInfo] = useState('Swerve drive, 20bps drum shooter, slow intake, no climb');
  const [aiByEvent, setAiByEvent] = useState({});
  const [expandedTeam, setExpandedTeam] = useState(null);
  const [pitData, setPitData] = useState({ ...EMPTY_PIT });
  const [matchFormError, setMatchFormError] = useState('');

  useEffect(() => {
    if (!shiftScouter && allLoginNames.length > 0) {
      setShiftScouter(allLoginNames[0]);
    }
  }, [allLoginNames, shiftScouter]);

  useEffect(() => {
    try {
      const savedAi = localStorage.getItem('husky_scout_ai_by_event');
      if (savedAi) {
        const parsedAi = JSON.parse(savedAi);
        Object.keys(parsedAi).forEach(k => {
          const entry = parsedAi[k];
          if (entry && entry.previewOrder && (!entry.recommendedOrder || entry.recommendedOrder.length === 0) && (!entry.recommendedCategories || Object.keys(entry.recommendedCategories).length === 0)) {
            entry.previewOrder = false;
          }
        });
        setAiByEvent(parsedAi);
      }
    } catch (e) {}
  }, []);

  useEffect(() => {
    setExpandedTeam(null);
    setConfirmDeleteId(null);
  }, [resolvedEvent]);

  const currentAi = aiByEvent[resolvedEvent] || EMPTY_AI_STATE;

  const updateEventAiState = (eventKey, patch) => {
    setAiByEvent(prev => {
      const current = prev[eventKey] || EMPTY_AI_STATE;
      const next = { ...prev, [eventKey]: { ...current, ...patch } };
      const toPersist = {};
      Object.keys(next).forEach(k => {
        toPersist[k] = { ...next[k], loading: false };
      });
      safeSetStorage('husky_scout_ai_by_event', toPersist);
      return next;
    });
  };

  const tbaMinMatch = matches.length > 0 ? matches[0].match_number : 1;
  const tbaMaxMatch = matches.length > 0 ? matches[matches.length - 1].match_number : null;

  const teamsInMatch = useMemo(() => {
    const foundMatch = matches.find(m => String(m.match_number) === String(matchData.match));
    if (!foundMatch) return [];
    return [
      ...getAllianceTeams(foundMatch, 'red').map((team, idx) => ({ team, alliance: 'red', slot: `red-${idx}`, label: `Red ${idx + 1}` })),
      ...getAllianceTeams(foundMatch, 'blue').map((team, idx) => ({ team, alliance: 'blue', slot: `blue-${idx}`, label: `Blue ${idx + 1}` }))
    ];
  }, [matches, matchData.match]);

  useEffect(() => {
    if (editingRecord) return;
    if (teamsInMatch.length > 0) {
      let targetSlot = stationSlot;
      if (stationSlot === 'assigned' && currentUser && matchData.match) {
        const matchSlotMap = eventAssignments[String(matchData.match)] || {};
        const foundSlot = Object.keys(matchSlotMap).find(s => String(matchSlotMap[s] || '').toLowerCase() === currentUser.toLowerCase());
        targetSlot = foundSlot || 'manual';
      }
      if (targetSlot !== 'manual' && targetSlot !== 'assigned') {
        const assigned = teamsInMatch.find(t => t.slot === targetSlot);
        if (assigned) {
          setMatchData(prev => {
            if (prev.team === assigned.team && prev.alliance === assigned.alliance) return prev;
            const allianceChanged = prev.alliance !== assigned.alliance;
            return {
              ...prev,
              team: assigned.team,
              alliance: assigned.alliance,
              autoStartPos: allianceChanged ? null : prev.autoStartPos
            };
          });
          return;
        }
      }
      const matchTeams = teamsInMatch.map(t => t.team);
      setMatchData(prev => {
        const chosen = matchTeams.includes(prev.team)
          ? teamsInMatch.find(t => t.team === prev.team)
          : teamsInMatch[0];
        if (!chosen) return prev;
        if (prev.team === chosen.team && prev.alliance === chosen.alliance) return prev;
        const allianceChanged = prev.alliance !== chosen.alliance;
        return {
          ...prev,
          team: chosen.team,
          alliance: chosen.alliance,
          autoStartPos: allianceChanged ? null : prev.autoStartPos
        };
      });
    }
  }, [teamsInMatch, stationSlot, editingRecord, eventAssignments, currentUser, matchData.match, setMatchData]);

  const assignmentScheduleRows = useMemo(() => {
    return matches.map(tbaMatch => {
      const num = tbaMatch.match_number;
      const slotMap = eventAssignments[String(num)] || {};
      const redTeams = getAllianceTeams(tbaMatch, 'red');
      const blueTeams = getAllianceTeams(tbaMatch, 'blue');
      const slots = STATION_SLOTS.map(s => {
        const teamNum = s.alliance === 'red' ? (redTeams[s.idx] || '') : (blueTeams[s.idx] || '');
        const approvedMatch = history.find(h =>
          h.type === 'match' &&
          h.event === resolvedEvent &&
          String(h.data.match) === String(num) &&
          (teamNum ? String(h.data.team).trim() === teamNum : false) &&
          isRecordApproved(h)
        );
        const pendingMatch = !approvedMatch && history.find(h =>
          h.type === 'match' &&
          h.event === resolvedEvent &&
          String(h.data.match) === String(num) &&
          (teamNum ? String(h.data.team).trim() === teamNum : false) &&
          h.approvalStatus === 'pending'
        );
        const scoutedRecord = approvedMatch || pendingMatch;
        return {
          ...s,
          team: teamNum,
          assignee: slotMap[s.key] || '',
          scoutedBy: scoutedRecord ? (scoutedRecord.scouter || 'Unknown') : '',
          coverage: approvedMatch ? 'approved' : (pendingMatch ? 'pending' : 'missing')
        };
      });
      const isMissingAny = slots.some(s => s.coverage === 'missing');
      const isUnassignedAny = slots.some(s => !s.assignee && !s.scoutedBy);
      const hasPendingAny = slots.some(s => s.coverage === 'pending');
      return { matchNumber: num, slots, isMissingAny, isUnassignedAny, hasPendingAny };
    });
  }, [matches, eventAssignments, history, resolvedEvent]);

  const coverageSummary = useMemo(() => {
    let total = 0;
    let approved = 0;
    let pending = 0;
    let missing = 0;
    let unassigned = 0;
    assignmentScheduleRows.forEach(row => {
      row.slots.forEach(s => {
        total++;
        if (s.coverage === 'approved') approved++;
        else if (s.coverage === 'pending') pending++;
        else missing++;
        if (!s.assignee && !s.scoutedBy) unassigned++;
      });
    });
    return { total, approved, pending, missing, unassigned };
  }, [assignmentScheduleRows]);

  const pendingApprovals = useMemo(() => {
    return history.filter(h => h.approvalStatus === 'pending');
  }, [history]);

  const groupedPendingApprovals = useMemo(() => {
    const groups = {};
    pendingApprovals.forEach(record => {
      const name = record.scouter || 'Unknown';
      if (!groups[name]) groups[name] = [];
      groups[name].push(record);
    });
    return Object.entries(groups).sort((a, b) => a[0].localeCompare(b[0]));
  }, [pendingApprovals]);

  const visibleHistory = useMemo(() => {
    if (isLead) return history;
    return history.filter(h => h.scouter === currentUser && h.dateString === todayStr);
  }, [history, isLead, currentUser, todayStr]);

  const visibleMatchCount = useMemo(() => visibleHistory.filter(h => h.type === 'match').length, [visibleHistory]);
  const visiblePitCount = useMemo(() => visibleHistory.filter(h => h.type === 'pit').length, [visibleHistory]);

  const scoutedEventsInHistory = useMemo(() => {
    const set = new Set();
    visibleHistory.forEach(h => { if (h.event) set.add(h.event); });
    return Array.from(set);
  }, [visibleHistory]);

  const picklist = useMemo(() => {
    if (!resolvedEvent) return [];
    const ownTeam = '4585';
    const uniqueTeams = new Set();
    matches.forEach(m => {
      getAllianceTeams(m, 'red').forEach(t => uniqueTeams.add(t));
      getAllianceTeams(m, 'blue').forEach(t => uniqueTeams.add(t));
    });
    history.forEach(h => {
      if (h.event === resolvedEvent && h.data?.team && isRecordApproved(h)) uniqueTeams.add(String(h.data.team).trim());
    });
    if (customOrders[resolvedEvent]) {
      customOrders[resolvedEvent].forEach(t => uniqueTeams.add(String(t).trim()));
    }
    uniqueTeams.delete(ownTeam);
    const allTeams = Array.from(uniqueTeams);

    const teamsWithStats = allTeams.map(t => {
      const teamMatches = history.filter(h => h.type === 'match' && h.event === resolvedEvent && String(h.data.team).trim() === String(t).trim() && isRecordApproved(h));
      const avgOff = teamMatches.length > 0 ? parseFloat((teamMatches.reduce((sum, h) => sum + calculateScore(h.data.autoPieces, h.data.teleopPieces, h.data.climb), 0) / teamMatches.length).toFixed(1)) : 0;
      const playedDefMatches = teamMatches.filter(h => Number(h.data.defenseQuality || 0) > 0);
      const avgDef = playedDefMatches.length > 0 ? parseFloat((playedDefMatches.reduce((sum, h) => {
        const dq = Number(h.data.defenseQuality || 0);
        const df = Number(h.data.defenseFouls || 0);
        return sum + Math.max(0, dq - (df * 0.5));
      }, 0) / playedDefMatches.length).toFixed(1)) : 0;
      const hybrid = parseFloat((avgOff + (avgDef * 5)).toFixed(1));
      return { team: t, avgOff, avgDef, hybrid };
    });

    const activeOrder = showDefaultStats ? null : ((currentAi.previewOrder && currentAi.recommendedOrder.length > 0) ? currentAi.recommendedOrder : customOrders[resolvedEvent]);

    if (activeOrder) {
      const savedSet = new Set(activeOrder.map(val => String(val).trim()));
      const inSaved = activeOrder.map(tNum => teamsWithStats.find(t => String(t.team).trim() === String(tNum).trim())).filter(Boolean);
      const notInSaved = teamsWithStats.filter(t => !savedSet.has(String(t.team).trim())).sort((a, b) => b.hybrid - a.hybrid);
      return [...inSaved, ...notInSaved];
    }
    return teamsWithStats.sort((a, b) => b.hybrid - a.hybrid);
  }, [resolvedEvent, history, matches, customOrders, currentAi, showDefaultStats]);

  const universalTeamAnalytics = useMemo(() => {
    const scoresByTeam = {};
    matches.forEach(m => {
      const redScore = m.alliances?.red?.score;
      const blueScore = m.alliances?.blue?.score;
      if (typeof redScore === 'number' && redScore >= 0) {
        getAllianceTeams(m, 'red').forEach(t => {
          if (!scoresByTeam[t]) scoresByTeam[t] = [];
          scoresByTeam[t].push(redScore);
        });
      }
      if (typeof blueScore === 'number' && blueScore >= 0) {
        getAllianceTeams(m, 'blue').forEach(t => {
          if (!scoresByTeam[t]) scoresByTeam[t] = [];
          scoresByTeam[t].push(blueScore);
        });
      }
    });

    const oprSortedTeams = Object.keys(oprs).sort((a, b) => oprs[b] - oprs[a]);
    const oprRankMap = {};
    oprSortedTeams.forEach((t, idx) => { oprRankMap[t] = idx + 1; });

    const oprZ = computeZScores(oprs);
    const ccwmZ = computeZScores(ccwms);
    const dprZ = computeZScores(dprs);

    const trendMap = {};
    Object.keys(scoresByTeam).forEach(t => {
      const arr = scoresByTeam[t];
      if (arr.length >= 4) {
        const recent = arr.slice(-3);
        const earlier = arr.slice(0, -3);
        const recentAvg = recent.reduce((a, b) => a + b, 0) / recent.length;
        const earlierAvg = earlier.reduce((a, b) => a + b, 0) / earlier.length;
        trendMap[t] = parseFloat((recentAvg - earlierAvg).toFixed(1));
      } else {
        trendMap[t] = 0;
      }
    });
    const trendZ = computeZScores(trendMap);

    const out = {};
    const allKnown = new Set([
      ...Object.keys(oprs),
      ...Object.keys(scoresByTeam),
      ...picklist.map(p => String(p.team).trim())
    ]);

    allKnown.forEach(t => {
      const tbaRankData = rankings.find(r => String(r.team_key).replace('frc', '') === t);
      const tbaRank = tbaRankData ? tbaRankData.rank : null;
      const oRank = oprRankMap[t] || null;
      let scheduleFlag = 'Accurate';
      if (tbaRank && oRank) {
        if (oRank - tbaRank >= 8) scheduleFlag = 'Schedule-Carried';
        else if (tbaRank - oRank >= 8) scheduleFlag = 'Underrated';
      }
      const hasOpr = oprs[t] !== undefined;
      const composite = hasOpr
        ? parseFloat(((0.45 * (oprZ[t] || 0)) + (0.35 * (ccwmZ[t] || 0)) - (0.10 * (dprZ[t] || 0)) + (0.10 * (trendZ[t] || 0))).toFixed(2))
        : 0;

      out[t] = {
        opr: oprs[t],
        dpr: dprs[t],
        ccwm: ccwms[t],
        oprRank: oRank,
        tbaRank,
        tbaRecord: tbaRankData?.record ? `${tbaRankData.record.wins}-${tbaRankData.record.losses}-${tbaRankData.record.ties}` : 'N/A',
        trend: trendMap[t] || 0,
        scheduleFlag,
        composite
      };
    });

    return out;
  }, [matches, oprs, dprs, ccwms, rankings, picklist]);

  const moveTeam = async (index, direction) => {
    if (!isLead) return;
    const newIndex = direction === 'up' ? index - 1 : index + 1;
    if (newIndex < 0 || newIndex >= picklist.length) return;
    const updated = [...picklist];
    const [movedItem] = updated.splice(index, 1);
    updated.splice(newIndex, 0, movedItem);

    const newOrder = updated.map(t => String(t.team).trim());
    if (currentAi.previewOrder) {
      updateEventAiState(resolvedEvent, { recommendedOrder: newOrder });
      return;
    }
    setCustomOrders(prev => ({ ...prev, [resolvedEvent]: newOrder }));
    await updateFirebasePicklist(newOrder, teamCategories[resolvedEvent] || {});
  };

  const toggleCategory = (team, cat) => {
    if (!isLead) return;
    if (currentAi.previewOrder) {
      const currentVal = currentAi.recommendedCategories[team] ?? (teamCategories[resolvedEvent] || {})[team];
      const nextVal = currentVal === cat ? null : cat;
      updateEventAiState(resolvedEvent, {
        recommendedCategories: { ...currentAi.recommendedCategories, [team]: nextVal }
      });
      return;
    }

    const eventCats = teamCategories[resolvedEvent] || {};
    const newCat = eventCats[team] === cat ? null : cat;
    const updatedCats = { ...eventCats, [team]: newCat };

    setTeamCategories(prev => ({ ...prev, [resolvedEvent]: updatedCats }));
    const currentOrder = customOrders[resolvedEvent] || picklist.map(t => String(t.team).trim());
    updateFirebasePicklist(currentOrder, updatedCats);
  };

  const runRemoteAiAnalysis = async () => {
    if (!isLead) return;
    const targetEvent = resolvedEvent;
    if (!isOnline) {
      updateEventAiState(targetEvent, { error: 'AI picklist needs an internet connection.' });
      return;
    }
    updateEventAiState(targetEvent, { loading: true, error: '', suggestions: '' });

    try {
      if (picklist.length === 0) throw new Error('No teams are in the current event.');
      if (!db || !firebaseConfig) throw new Error('Firebase configuration missing for background processing job.');

      const jobId = 'job_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
      const jobRef = doc(db, 'ai_jobs', jobId);

      const sortedForAi = [...picklist].sort((a, b) => {
        const aStats = universalTeamAnalytics[a.team] || {};
        const bStats = universalTeamAnalytics[b.team] || {};
        const aScore = (aStats.composite || 0) + (a.hybrid > 0 ? a.hybrid / 25 : 0);
        const bScore = (bStats.composite || 0) + (b.hybrid > 0 ? b.hybrid / 25 : 0);
        return bScore - aScore;
      });

      const payloadData = sortedForAi.map((item, index) => {
        const teamHistory = history.filter(h => h.event === targetEvent && String(h.data.team).trim() === String(item.team).trim() && isRecordApproved(h));
        const pitRecords = teamHistory.filter(h => h.type === 'pit');
        const matchRecords = teamHistory.filter(h => h.type === 'match');
        const pitNotes = pitRecords.map(h => h.data.notes).filter(Boolean).join(' | ');
        const matchNotes = matchRecords.map(h => h.data.notes).filter(Boolean).join(' | ');
        const drivetrains = Array.from(new Set(pitRecords.map(h => h.data.drivetrain).filter(Boolean))).join(', ') || 'Unknown';
        const mechanisms = Array.from(new Set(pitRecords.map(h => h.data.mechanism).filter(Boolean))).join(', ') || 'Unknown';
        const stats = universalTeamAnalytics[item.team] || {};
        const oprStr = stats.opr !== undefined ? stats.opr : 'N/A';
        const ccwmStr = stats.ccwm !== undefined ? stats.ccwm : 'N/A';
        const dprStr = stats.dpr !== undefined ? stats.dpr : 'N/A';
        const oprRankStr = stats.oprRank ? `#${stats.oprRank}` : 'N/A';
        const tbaRankStr = stats.tbaRank ? `#${stats.tbaRank}` : 'N/A';
        const trendNum = stats.trend || 0;
        const trendStr = trendNum > 0 ? `+${trendNum}` : `${trendNum}`;
        const flagStr = stats.scheduleFlag || 'Accurate';

        return `#${index + 1} - Team ${item.team} (Composite: ${stats.composite ?? 0}): OPR: ${oprStr} (OPR Rank: ${oprRankStr}) | CCWM: ${ccwmStr} | DPR: ${dprStr} | Trend(Last3): ${trendStr} | TBA Rank: ${tbaRankStr} (W-L-T: ${stats.tbaRecord || 'N/A'}) | Flag: [${flagStr}] | Scouted Off Avg: ${item.avgOff}, Def Avg: ${item.avgDef}, Hybrid: ${item.hybrid} | Pits: [${drivetrains}, ${mechanisms}] | Notes: ${pitNotes} | ${matchNotes}`;
      }).join('\n');

      const rankingsSummary = rankings && rankings.length > 0
        ? rankings.map(r => `Rank ${r.rank}: Team ${String(r.team_key).replace('frc', '')} (W-L-T: ${r.record.wins}-${r.record.losses}-${r.record.ties})`).join('\n')
        : '';

      const res = await fetch('/.netlify/functions/process-ai-background', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobId,
          fbConfig: firebaseConfig,
          event: targetEvent,
          info: ourInfo,
          strategy: aiStrategy,
          payload: payloadData,
          rankings: rankingsSummary,
          allTeams: sortedForAi.map(p => String(p.team).trim())
        })
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Failed to trigger AI job: ${errText}`);
      }

      let isFinished = false;
      let timeoutId;

      const unsubscribe = onSnapshot(jobRef,
        (docSnap) => {
          if (docSnap.exists()) {
            const data = docSnap.data();
            if (data.error) {
              isFinished = true;
              clearTimeout(timeoutId);
              unsubscribe();
              updateEventAiState(targetEvent, { error: data.error, loading: false });
            } else if (data.report || data.recommended_order) {
              isFinished = true;
              clearTimeout(timeoutId);
              unsubscribe();

              const parsedPendingCats = {};
              (data.first_picks || []).forEach(t => parsedPendingCats[String(t).trim()] = 'first');
              (data.second_picks || []).forEach(t => parsedPendingCats[String(t).trim()] = 'second');
              (data.do_not_pick || []).forEach(t => parsedPendingCats[String(t).trim()] = 'dnp');

              const recOrder = Array.isArray(data.recommended_order)
                ? data.recommended_order.map(val => String(val).trim()).filter(Boolean)
                : [];
              const hasPreview = recOrder.length > 0 || Object.keys(parsedPendingCats).length > 0;

              updateEventAiState(targetEvent, {
                suggestions: data.report || 'No analysis report returned.',
                recommendedCategories: parsedPendingCats,
                recommendedOrder: recOrder,
                previewOrder: hasPreview,
                loading: false
              });
              if (recOrder.length > 0) setShowDefaultStats(false);
            }
          }
        },
        () => {
          isFinished = true;
          clearTimeout(timeoutId);
          updateEventAiState(targetEvent, {
            error: 'Permission denied reading AI results. Check Firebase Rules.',
            loading: false
          });
        }
      );

      timeoutId = setTimeout(() => {
        if (!isFinished) {
          unsubscribe();
          updateEventAiState(targetEvent, {
            loading: false,
            error: 'AI request timed out waiting for Firebase response.'
          });
        }
      }, 15 * 60 * 1000);
    } catch (err) {
      updateEventAiState(targetEvent, {
        error: err.message || 'Error generating AI suggestions.',
        loading: false
      });
    }
  };

  const handlePhotoUpload = async (e) => {
    const files = Array.from(e.target.files).slice(0, 3 - (pitData.photos || []).length);
    const compressedPhotos = [];
    for (const file of files) {
      if (!file.type.startsWith('image/')) continue;
      try {
        const compressedBase64 = await compressImage(file, 640, 640, 0.6);
        compressedPhotos.push(compressedBase64);
      } catch (err) {
        console.warn('Image compression failed', err);
      }
    }
    if (compressedPhotos.length > 0) {
      setPitData(prev => ({ ...prev, photos: [...(prev.photos || []), ...compressedPhotos].slice(0, 3) }));
    }
  };

  const removePhoto = (index) => {
    setPitData(prev => ({ ...prev, photos: (prev.photos || []).filter((_, i) => i !== index) }));
  };

  const saveToHistory = async (type, data) => {
    if (type === 'match') {
      if (!data.autoStartPos || typeof data.autoStartPos.x !== 'number' || typeof data.autoStartPos.y !== 'number') {
        setMatchFormError('Select an auto start position on the field image.');
        return;
      }
    }
    setMatchFormError('');

    const isEditing = Boolean(editingRecord);
    const recordId = isEditing ? editingRecord.id : `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const nextApprovalStatus = isLead ? 'approved' : 'pending';

    const record = {
      id: recordId,
      createdAt: isEditing ? getRecordTimestamp(editingRecord) : Date.now(),
      type,
      scouter: isEditing ? (editingRecord.scouter || currentUser) : currentUser,
      submittedRole: isEditing ? (editingRecord.submittedRole || userRole) : userRole,
      approvalStatus: nextApprovalStatus,
      ...(isLead ? { approvedBy: currentUser } : {}),
      event: isEditing ? (editingRecord.event || resolvedEvent) : resolvedEvent,
      data: { ...data, team: String(data.team).trim() },
      timestamp: new Date().toLocaleTimeString(),
      isTest: isEditing ? Boolean(editingRecord.isTest) : appMode === 'test',
      dateString: isEditing ? (editingRecord.dateString || todayStr) : todayStr,
      synced: false,
      ...(isEditing && editingRecord.firestoreId ? { firestoreId: editingRecord.firestoreId } : {})
    };

    await saveScoutingRecord(record);

    if (isEditing) {
      setEditingRecord(null);
      setMatchData({ ...EMPTY_MATCH });
      setPitData({ ...EMPTY_PIT });
      setView(editReturnView);
    } else {
      if (type === 'match') {
        const nextNum = (parseInt(data.match, 10) || 0) + 1;
        const clampedNext = tbaMaxMatch ? Math.min(tbaMaxMatch, Math.max(tbaMinMatch, nextNum)) : Math.max(1, nextNum);
        setMatchData({ ...EMPTY_MATCH, match: String(clampedNext), alliance: data.alliance || 'red', autoStartPos: null });
      }
      if (type === 'pit') setPitData({ ...EMPTY_PIT });
      setView('menu');
    }
  };

  const startEditRecord = (record, returnView = 'history') => {
    if (!isLead && (record.scouter !== currentUser || record.approvalStatus !== 'pending')) return;
    setEditingRecord(record);
    setEditReturnView(returnView);
    setConfirmDeleteId(null);
    setMatchFormError('');
    if (record.type === 'match') {
      setMatchData({
        match: record.data.match || '',
        team: String(record.data.team || '').trim(),
        alliance: record.data.alliance || 'red',
        autoStartPos: record.data.autoStartPos || null,
        autoPieces: record.data.autoPieces ?? 0,
        teleopPieces: record.data.teleopPieces ?? 0,
        climb: Boolean(record.data.climb),
        defenseQuality: record.data.defenseQuality ?? 0,
        defenseFouls: record.data.defenseFouls ?? 0,
        notes: record.data.notes || ''
      });
      setView('match');
    } else if (record.type === 'pit') {
      setPitData({
        team: String(record.data.team || '').trim(),
        drivetrain: record.data.drivetrain || 'Swerve',
        mechanism: record.data.mechanism || 'None',
        notes: record.data.notes || '',
        photos: Array.isArray(record.data.photos) ? record.data.photos : []
      });
      setView('pit');
    }
  };

  const cancelForm = () => {
    setMatchFormError('');
    if (editingRecord) {
      setEditingRecord(null);
      setMatchData({ ...EMPTY_MATCH });
      setPitData({ ...EMPTY_PIT });
      setView(editReturnView);
    } else {
      setView('menu');
    }
  };

  const handleAssignShift = async (e) => {
    e.preventDefault();
    if (!isLead || matches.length === 0) return;
    const startNum = Math.max(1, parseInt(shiftStart, 10) || 1);
    const endNum = Math.max(startNum, parseInt(shiftEnd, 10) || startNum);
    const updated = { ...eventAssignments };
    matches.forEach(m => {
      if (m.match_number >= startNum && m.match_number <= endNum) {
        const key = String(m.match_number);
        const currentSlotMap = { ...(updated[key] || {}) };
        if (shiftScouter.trim()) {
          currentSlotMap[shiftSlot] = shiftScouter.trim();
        } else {
          delete currentSlotMap[shiftSlot];
        }
        updated[key] = currentSlotMap;
      }
    });
    await saveEventAssignments(updated);
  };

  const handleAssignSingleSlot = async (matchNum, slotKey, nameVal) => {
    if (!isLead) return;
    const key = String(matchNum);
    const currentSlotMap = { ...(eventAssignments[key] || {}) };
    if (nameVal.trim()) {
      currentSlotMap[slotKey] = nameVal.trim();
    } else {
      delete currentSlotMap[slotKey];
    }
    await saveEventAssignments({ ...eventAssignments, [key]: currentSlotMap });
  };

  const selectedAlliance = matchData.alliance === 'blue' ? 'blue' : 'red';

  return (
    <div>
      {view === 'menu' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {nextAssignedMatch && (
            <div style={{
              ...styles.card,
              marginBottom: 0,
              border: `1px solid ${nextAssignedMatch.alliance === 'red' ? '#EF444466' : '#3B82F666'}`,
              borderLeft: `4px solid ${nextAssignedMatch.alliance === 'red' ? theme.red : '#3B82F6'}`,
              backgroundColor: '#162032'
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '10px', fontWeight: '900', color: '#38BDF8', letterSpacing: '0.5px' }}>NEXT ASSIGNED MATCH</span>
                <span
                  onClick={() => setView('myAssignments')}
                  style={{ fontSize: '11px', color: theme.muted, cursor: 'pointer', fontWeight: '700' }}
                >
                  All Assigned ({myAssignedMatches.length}) ›
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
                <div>
                  <div style={{ fontSize: '17px', fontWeight: '900' }}>
                    QM {nextAssignedMatch.matchNumber} · <span style={{ color: nextAssignedMatch.alliance === 'red' ? theme.red : '#3B82F6' }}>{nextAssignedMatch.slotLabel}</span>
                  </div>
                  <div style={{ fontSize: '13px', color: theme.muted, marginTop: '2px', fontWeight: '600' }}>
                    Team {nextAssignedMatch.team || 'TBD'}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={appMode === 'preevent'}
                  onClick={() => {
                    setEditingRecord(null);
                    setMatchFormError('');
                    setStationSlot(nextAssignedMatch.slot);
                    setMatchData({ ...EMPTY_MATCH, match: String(nextAssignedMatch.matchNumber), team: nextAssignedMatch.team || '', alliance: nextAssignedMatch.alliance || 'red', autoStartPos: null });
                    setView('match');
                  }}
                  style={{
                    padding: '10px 14px',
                    borderRadius: '12px',
                    border: 'none',
                    backgroundColor: appMode === 'preevent' ? '#334155' : theme.green,
                    color: appMode === 'preevent' ? theme.muted : '#052e16',
                    fontWeight: '900',
                    fontSize: '13px',
                    cursor: appMode === 'preevent' ? 'not-allowed' : 'pointer',
                    flexShrink: 0
                  }}
                >
                  Scout Now →
                </button>
              </div>
            </div>
          )}

          <button
            onClick={() => {
              if (appMode !== 'preevent') {
                setEditingRecord(null);
                setMatchFormError('');
                setMatchData(prev => ({
                  ...prev,
                  match: prev.match ? prev.match : String(tbaMinMatch),
                  autoStartPos: null
                }));
                setView('match');
              }
            }}
            disabled={appMode === 'preevent'}
            style={{
              ...styles.btn,
              padding: '16px',
              backgroundColor: appMode === 'preevent' ? '#334155' : theme.green,
              color: appMode === 'preevent' ? theme.muted : '#052e16',
              cursor: appMode === 'preevent' ? 'not-allowed' : 'pointer'
            }}
          >
            {appMode === 'preevent' ? 'MATCH SCOUTING (LOCKED)' : '+ MATCH SCOUTING'}
          </button>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <button
              type="button"
              onClick={() => { setEditingRecord(null); setView('pit'); }}
              style={styles.tile('#3B82F6')}
            >
              <div style={{ fontSize: '14px', fontWeight: '900' }}>PIT SCOUTING</div>
              <div style={{ fontSize: '11px', color: theme.muted }}>Robot specs & photos</div>
            </button>

            <button
              type="button"
              onClick={() => setView('history')}
              style={styles.tile(theme.green)}
            >
              <div style={{ fontSize: '14px', fontWeight: '900' }}>{isLead ? 'ARCHIVE' : 'MY SUBMISSIONS'}</div>
              <div style={{ fontSize: '11px', color: theme.muted }}>
                {visibleMatchCount}M · {visiblePitCount}P{isLead ? ` (${scoutedEventsInHistory.length} Events)` : ' today'}
              </div>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setView('myAssignments')}
            style={styles.tile('#0EA5E9')}
          >
            <div style={{ fontSize: '14px', fontWeight: '900' }}>MY ASSIGNED</div>
            <div style={{ fontSize: '11px', color: theme.muted }}>
              {myAssignedMatches.filter(m => m.status === 'todo').length} Upcoming · {myAssignedMatches.filter(m => m.status !== 'todo').length} Done
            </div>
          </button>

          {isLead && (
            <button
              type="button"
              onClick={() => setView('approvals')}
              style={pendingApprovals.length > 0 ? {
                ...styles.btn,
                padding: '12px 14px',
                backgroundColor: '#F59E0B',
                color: '#000',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center'
              } : {
                ...styles.tile('#F59E0B'),
                flexDirection: 'row',
                alignItems: 'center'
              }}
            >
              <span style={{ fontSize: '14px', fontWeight: '900' }}>DATA APPROVALS</span>
              <span style={{
                fontSize: '11px',
                fontWeight: '800',
                padding: '4px 8px',
                borderRadius: '999px',
                backgroundColor: pendingApprovals.length > 0 ? '#00000022' : '#0F172A',
                color: pendingApprovals.length > 0 ? '#000' : theme.muted
              }}>
                {pendingApprovals.length} Pending
              </span>
            </button>
          )}

          {isLead && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <button
                type="button"
                onClick={() => setView('assignments')}
                style={styles.tile('#6366F1')}
              >
                <div style={{ fontSize: '14px', fontWeight: '900' }}>ASSIGN & COVERAGE</div>
                <div style={{ fontSize: '11px', color: theme.muted }}>
                  {matches.length > 0 ? `${coverageSummary.approved}/${coverageSummary.total} Approved` : 'No schedule'}
                </div>
              </button>

              <button
                type="button"
                onClick={() => { if (appMode !== 'preevent') setView('picklist'); }}
                disabled={appMode === 'preevent'}
                style={styles.tile('#8B5CF6', appMode === 'preevent')}
              >
                <div style={{ fontSize: '14px', fontWeight: '900' }}>
                  {appMode === 'preevent' ? 'PICKLIST (LOCKED)' : 'ALLIANCE PICKLIST'}
                </div>
                <div style={{ fontSize: '11px', color: theme.muted }}>
                  {picklist.length} Teams · AI Ready
                </div>
              </button>
            </div>
          )}
        </div>
      )}

      {view === 'myAssignments' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '15px' }}>
            <button onClick={() => setView('menu')} style={{ background: 'none', border: 'none', color: theme.muted, cursor: 'pointer' }}>← Back</button>
            <span style={{ fontWeight: 'bold', color: '#0EA5E9' }}>MY ASSIGNED MATCHES</span>
          </div>
          {matches.length === 0 ? (
            <div style={{ ...styles.card, textAlign: 'center', color: theme.muted }}>
              No TBA match schedule loaded for {resolvedEvent}.
            </div>
          ) : myAssignedMatches.length === 0 ? (
            <div style={{ ...styles.card, textAlign: 'center', color: theme.muted }}>No matches assigned to {currentUser} for this event yet.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {myAssignedMatches.map(item => (
                <div key={`${item.matchNumber}_${item.slot}`} style={{ ...styles.card, margin: 0, borderLeft: `4px solid ${item.alliance === 'red' ? theme.red : '#3B82F6'}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontWeight: 'bold', fontSize: '15px' }}>
                      QM {item.matchNumber} — <span style={{ color: item.alliance === 'red' ? theme.red : '#3B82F6' }}>{item.slotLabel}</span>
                    </div>
                    <div style={{ fontSize: '13px', color: theme.muted, marginTop: '2px' }}>
                      Team {item.team || 'TBD'}
                    </div>
                    <div style={{ fontSize: '11px', marginTop: '4px', fontWeight: 'bold', color: item.status === 'done' ? theme.green : (item.status === 'pending' ? theme.yellow : theme.muted) }}>
                      {item.status === 'done' ? '✓ Scouted & Approved' : (item.status === 'pending' ? '⏳ Pending Approval' : 'Not Scouted Yet')}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={appMode === 'preevent'}
                    onClick={() => {
                      setEditingRecord(null);
                      setMatchFormError('');
                      setStationSlot(item.slot);
                      setMatchData({ ...EMPTY_MATCH, match: String(item.matchNumber), team: item.team || '', alliance: item.alliance || 'red', autoStartPos: null });
                      setView('match');
                    }}
                    style={{ padding: '10px 14px', borderRadius: '12px', border: 'none', backgroundColor: appMode === 'preevent' ? '#334155' : theme.green, color: appMode === 'preevent' ? theme.muted : '#052e16', fontWeight: 'bold', fontSize: '12px', cursor: appMode === 'preevent' ? 'not-allowed' : 'pointer' }}
                  >
                    {item.status === 'todo' ? 'Scout →' : 'Scout Again'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {view === 'assignments' && isLead && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '15px' }}>
            <button onClick={() => setView('menu')} style={{ background: 'none', border: 'none', color: theme.muted, cursor: 'pointer' }}>← Back</button>
            <span style={{ fontWeight: 'bold', color: '#6366F1' }}>ASSIGN & COVERAGE</span>
          </div>

          {matches.length === 0 ? (
            <div style={{ ...styles.card, textAlign: 'center', color: theme.muted }}>
              {tbaError ? `TBA Error: ${tbaError}` : `No TBA qualification match schedule loaded for ${resolvedEvent} yet.`}
            </div>
          ) : (
            <>
              <div style={{ ...styles.card, display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px', textAlign: 'center' }}>
                <div><div style={{ fontSize: '16px', fontWeight: '900', color: theme.green }}>{coverageSummary.approved}</div><div style={{ fontSize: '10px', color: theme.muted }}>Approved</div></div>
                <div><div style={{ fontSize: '16px', fontWeight: '900', color: theme.yellow }}>{coverageSummary.pending}</div><div style={{ fontSize: '10px', color: theme.muted }}>Pending</div></div>
                <div><div style={{ fontSize: '16px', fontWeight: '900', color: theme.red }}>{coverageSummary.missing}</div><div style={{ fontSize: '10px', color: theme.muted }}>Missing</div></div>
                <div><div style={{ fontSize: '16px', fontWeight: '900', color: '#6366F1' }}>{coverageSummary.unassigned}</div><div style={{ fontSize: '10px', color: theme.muted }}>Unassigned</div></div>
              </div>

              <form onSubmit={handleAssignShift} style={styles.card}>
                <div style={{ fontSize: '13px', fontWeight: '800', color: '#6366F1', marginBottom: '10px' }}>QUICK SHIFT ASSIGNER ({matches.length} TBA Matches)</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '10px' }}>
                  <div>
                    <label style={{ fontSize: '10px', color: theme.muted }}>PERSON</label>
                    {allLoginNames.length > 0 ? (
                      <select style={styles.input} value={shiftScouter} onChange={e => setShiftScouter(e.target.value)}>
                        <option value="">-- Clear Slot --</option>
                        {allLoginNames.map(name => <option key={name} value={name}>{name}</option>)}
                      </select>
                    ) : (
                      <input style={styles.input} placeholder="Name (blank clears)" value={shiftScouter} onChange={e => setShiftScouter(e.target.value)} />
                    )}
                  </div>
                  <div>
                    <label style={{ fontSize: '10px', color: theme.muted }}>STATION</label>
                    <select style={styles.input} value={shiftSlot} onChange={e => setShiftSlot(e.target.value)}>
                      {STATION_SLOTS.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
                    </select>
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '12px' }}>
                  <div>
                    <label style={{ fontSize: '10px', color: theme.muted }}>FROM MATCH #</label>
                    <input type="number" min={tbaMinMatch} max={tbaMaxMatch} style={styles.input} value={shiftStart} onChange={e => setShiftStart(e.target.value)} required />
                  </div>
                  <div>
                    <label style={{ fontSize: '10px', color: theme.muted }}>TO MATCH #</label>
                    <input type="number" min={tbaMinMatch} max={tbaMaxMatch} style={styles.input} value={shiftEnd} onChange={e => setShiftEnd(e.target.value)} required />
                  </div>
                </div>
                <button type="submit" style={{ ...styles.btn, padding: '12px', backgroundColor: '#6366F1', color: 'white' }}>
                  ASSIGN SHIFT
                </button>
              </form>

              <div style={{ display: 'flex', gap: '6px', marginBottom: '12px', flexWrap: 'wrap' }}>
                <button type="button" onClick={() => setAssignFilter('all')} style={styles.pickerBtn(assignFilter === 'all')}>All ({assignmentScheduleRows.length})</button>
                <button type="button" onClick={() => setAssignFilter('unassigned')} style={styles.pickerBtn(assignFilter === 'unassigned')}>Unassigned</button>
                <button type="button" onClick={() => setAssignFilter('pending')} style={styles.pickerBtn(assignFilter === 'pending')}>Pending</button>
                <button type="button" onClick={() => setAssignFilter('missing')} style={styles.pickerBtn(assignFilter === 'missing')}>Missing Data</button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {assignmentScheduleRows
                  .filter(row => {
                    if (assignFilter === 'unassigned') return row.isUnassignedAny;
                    if (assignFilter === 'pending') return row.hasPendingAny;
                    if (assignFilter === 'missing') return row.isMissingAny;
                    return true;
                  })
                  .map(row => (
                    <div key={row.matchNumber} style={{ ...styles.card, margin: 0 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                        <span style={{ fontWeight: '900', fontSize: '15px' }}>QM {row.matchNumber}</span>
                        <span style={{ fontSize: '11px', fontWeight: 'bold', color: row.isMissingAny ? theme.muted : theme.green }}>
                          {row.slots.filter(s => s.coverage === 'approved').length}/6 Approved
                        </span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                        {row.slots.map(s => (
                          <div key={s.key} style={{ ...styles.subCard, border: `1px solid ${s.alliance === 'red' ? '#EF444444' : '#3B82F644'}` }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '10px', marginBottom: '4px', padding: '0 2px' }}>
                              <span style={{ fontWeight: 'bold', color: s.alliance === 'red' ? theme.red : '#3B82F6' }}>
                                {s.label}: {s.team}
                              </span>
                              <span style={{ fontWeight: 'bold', color: s.coverage === 'approved' ? theme.green : (s.coverage === 'pending' ? theme.yellow : theme.muted) }}>
                                {s.coverage === 'approved' ? '✓' : (s.coverage === 'pending' ? '⏳' : '—')}
                              </span>
                            </div>
                            {s.scoutedBy ? (
                              <div style={{
                                width: '100%',
                                padding: '6px',
                                borderRadius: '6px',
                                border: `1px solid ${theme.border}`,
                                fontSize: '12px',
                                backgroundColor: '#1E293B',
                                color: s.coverage === 'approved' ? theme.green : theme.yellow,
                                fontWeight: 'bold',
                                cursor: 'not-allowed',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                boxSizing: 'border-box'
                              }}>
                                {s.coverage === 'approved' ? '✓' : '⏳'} {s.scoutedBy}
                              </div>
                            ) : allLoginNames.length > 0 ? (
                              <select
                                value={s.assignee}
                                onChange={e => handleAssignSingleSlot(row.matchNumber, s.key, e.target.value)}
                                style={{ ...styles.input, padding: '6px', fontSize: '12px', borderRadius: '6px' }}
                              >
                                <option value="">Unassigned</option>
                                {allLoginNames.map(name => <option key={name} value={name}>{name}</option>)}
                              </select>
                            ) : (
                              <input
                                value={s.assignee}
                                placeholder="Assign name..."
                                onChange={e => handleAssignSingleSlot(row.matchNumber, s.key, e.target.value)}
                                style={{ ...styles.input, padding: '6px', fontSize: '12px', borderRadius: '6px' }}
                              />
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
              </div>
            </>
          )}
        </div>
      )}

      {view === 'approvals' && isLead && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '15px' }}>
            <button onClick={() => { setConfirmDeleteId(null); setView('menu'); }} style={{ background: 'none', border: 'none', color: theme.muted, cursor: 'pointer' }}>← Back</button>
            <span style={{ fontWeight: 'bold', color: '#F59E0B' }}>DATA APPROVALS</span>
          </div>

          {groupedPendingApprovals.length === 0 ? (
            <div style={{ ...styles.card, textAlign: 'center', color: theme.muted }}>No pending submissions to review.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {groupedPendingApprovals.map(([submitterName, records]) => (
                <div key={submitterName} style={{ ...styles.card, margin: 0, borderLeft: `4px solid ${theme.yellow}` }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', paddingBottom: '8px', borderBottom: `1px solid ${theme.border}` }}>
                    <div>
                      <span style={{ fontSize: '16px', fontWeight: '900', color: 'white' }}>{submitterName}</span>
                      <span style={{ fontSize: '12px', color: theme.yellow, marginLeft: '8px', fontWeight: 'bold' }}>
                        ({records.length} Pending)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => approveScouterPending(submitterName)}
                      style={{ padding: '8px 12px', borderRadius: '12px', border: 'none', backgroundColor: theme.green, color: '#052e16', fontSize: '11px', fontWeight: '900', cursor: 'pointer' }}
                    >
                      Approve All ({records.length})
                    </button>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {records.map(record => (
                      <div key={record.id} style={{ ...styles.subCard, padding: '8px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: theme.muted, marginBottom: '4px' }}>
                          <span style={{ fontWeight: 'bold', color: record.type === 'pit' ? '#3B82F6' : theme.green }}>
                            {record.type === 'pit' ? `PIT | Team ${record.data.team}` : `QM ${record.data.match} | Team ${record.data.team}`}
                          </span>
                          <span>{record.timestamp} ({record.event})</span>
                        </div>
                        {record.type === 'match' ? (
                          <div style={{ fontSize: '13px' }}>
                            <div>Auto: {record.data.autoPieces} | Teleop: {record.data.teleopPieces} | Climb: {record.data.climb ? 'Yes' : 'No'}</div>
                            <div>Defense Quality: {record.data.defenseQuality} (Fouls: {record.data.defenseFouls})</div>
                            <div style={{ fontWeight: 'bold', color: theme.green, marginTop: '4px' }}>Est. Score: {calculateScore(record.data.autoPieces, record.data.teleopPieces, record.data.climb)} pts</div>
                            {record.data.notes && <div style={{ color: theme.muted, marginTop: '4px', fontStyle: 'italic' }}>"{record.data.notes}"</div>}
                          </div>
                        ) : (
                          <div style={{ fontSize: '13px' }}>
                            <div>Drivetrain: {record.data.drivetrain} | Mechanism: {record.data.mechanism}</div>
                            {record.data.notes && <div style={{ color: theme.muted, marginTop: '4px', fontStyle: 'italic' }}>"{record.data.notes}"</div>}
                            {record.data.photos && record.data.photos.length > 0 && (
                              <div style={{ display: 'flex', gap: '6px', marginTop: '8px', flexWrap: 'wrap' }}>
                                {record.data.photos.map((pht, idx) => <img key={idx} src={pht} alt="pit-img" style={{ width: '55px', height: '55px', borderRadius: '6px', objectFit: 'cover', border: `1px solid ${theme.border}` }} />)}
                              </div>
                            )}
                          </div>
                        )}
                        <div style={{ display: 'flex', gap: '6px', marginTop: '8px', flexWrap: 'wrap' }}>
                          <button type="button" onClick={() => updateApprovalStatus(record, 'approved')} style={{ padding: '6px 10px', borderRadius: '6px', border: 'none', backgroundColor: theme.green, color: '#052e16', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}>Approve</button>
                          <button type="button" onClick={() => startEditRecord(record, 'approvals')} style={{ padding: '6px 10px', borderRadius: '6px', border: `1px solid #3B82F6`, backgroundColor: 'transparent', color: '#3B82F6', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}>Edit & Approve</button>
                          {confirmDeleteId === record.id ? (
                            <>
                              <button type="button" onClick={() => { deleteScoutingRecord(record); setConfirmDeleteId(null); }} style={{ padding: '6px 10px', borderRadius: '6px', border: 'none', backgroundColor: theme.red, color: 'white', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}>Confirm Delete</button>
                              <button type="button" onClick={() => setConfirmDeleteId(null)} style={{ padding: '6px 10px', borderRadius: '6px', border: `1px solid ${theme.border}`, backgroundColor: 'transparent', color: theme.muted, fontSize: '11px', cursor: 'pointer' }}>Cancel</button>
                            </>
                          ) : (
                            <button type="button" onClick={() => setConfirmDeleteId(record.id)} style={{ padding: '6px 10px', borderRadius: '6px', border: `1px solid ${theme.red}`, backgroundColor: 'transparent', color: theme.red, fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}>Reject / Delete</button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {view === 'match' && (
        <form onSubmit={e => { e.preventDefault(); saveToHistory('match', matchData); }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '10px' }}>
            <button type="button" onClick={cancelForm} style={{ background: 'none', border: 'none', color: theme.muted, cursor: 'pointer' }}>← {editingRecord ? 'Cancel Edit' : 'Back'}</button>
            <span style={{ fontWeight: 'bold', color: theme.green }}>{editingRecord ? 'EDIT MATCH RECORD' : 'MATCH SCOUTING'}</span>
          </div>
          <div style={styles.card}>
            {!editingRecord && (
              <div style={{ marginBottom: '12px' }}>
                <label style={{ fontSize: '10px', color: theme.muted, display: 'block', marginBottom: '4px' }}>STATION MODE</label>
                <select style={styles.input} value={stationSlot} onChange={e => setStationSlot(e.target.value)}>
                  <option value="assigned">Use My Match Assignment</option>
                  <option value="manual">Manual Selection</option>
                  <option value="red-0">Red 1</option>
                  <option value="red-1">Red 2</option>
                  <option value="red-2">Red 3</option>
                  <option value="blue-0">Blue 1</option>
                  <option value="blue-1">Blue 2</option>
                  <option value="blue-2">Blue 3</option>
                </select>
              </div>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '12px' }}>
              <div>
                <label style={{ fontSize: '10px', color: theme.muted }}>
                  MATCH #{tbaMaxMatch ? ` (1-${tbaMaxMatch})` : ''}
                </label>
                <input
                  type="number"
                  min={1}
                  max={tbaMaxMatch || undefined}
                  style={styles.input}
                  value={matchData.match}
                  onChange={e => {
                    const raw = e.target.value;
                    if (raw === '') {
                      setMatchData({ ...matchData, match: '' });
                      return;
                    }
                    const parsed = parseInt(raw, 10);
                    if (Number.isNaN(parsed)) return;
                    if (parsed < 1) setMatchData({ ...matchData, match: '1' });
                    else if (tbaMaxMatch && parsed > tbaMaxMatch) setMatchData({ ...matchData, match: String(tbaMaxMatch) });
                    else setMatchData({ ...matchData, match: String(parsed) });
                  }}
                  required
                />
              </div>
              <div>
                <label style={{ fontSize: '10px', color: theme.muted }}>TEAM #</label>
                {teamsInMatch.length > 0 ? (
                  <select
                    style={styles.input}
                    value={matchData.team}
                    onChange={e => {
                      const nextTeam = String(e.target.value).trim();
                      const found = teamsInMatch.find(t => t.team === nextTeam);
                      const nextAlliance = found ? found.alliance : selectedAlliance;
                      const allianceChanged = nextAlliance !== selectedAlliance;
                      setMatchData({
                        ...matchData,
                        team: nextTeam,
                        alliance: nextAlliance,
                        autoStartPos: allianceChanged ? null : matchData.autoStartPos
                      });
                    }}
                    required
                  >
                    <option value="" disabled>Select Team...</option>
                    <optgroup label="Red Alliance" style={{ color: '#EF4444' }}>{teamsInMatch.filter(t => t.alliance === 'red').map(t => <option key={t.team} value={t.team} style={{ color: 'white' }}>{t.label}: {t.team}</option>)}</optgroup>
                    <optgroup label="Blue Alliance" style={{ color: '#3B82F6' }}>{teamsInMatch.filter(t => t.alliance === 'blue').map(t => <option key={t.team} value={t.team} style={{ color: 'white' }}>{t.label}: {t.team}</option>)}</optgroup>
                  </select>
                ) : (
                  <input type="number" style={styles.input} placeholder="Type team #" value={matchData.team} onChange={e => setMatchData({ ...matchData, team: String(e.target.value).trim() })} required />
                )}
              </div>
            </div>

            <div style={{ marginBottom: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <label style={{ fontSize: '10px', color: matchFormError ? theme.red : theme.muted, fontWeight: '800' }}>
                  AUTO START POSITION *
                </label>
                <div style={{ display: 'flex', gap: '4px' }}>
                  <button
                    type="button"
                    onClick={() => setMatchData(prev => ({ ...prev, alliance: 'red', autoStartPos: prev.alliance === 'red' ? prev.autoStartPos : null }))}
                    style={{
                      padding: '4px 10px',
                      borderRadius: '8px',
                      fontSize: '10px',
                      fontWeight: '800',
                      cursor: 'pointer',
                      border: `1px solid ${selectedAlliance === 'red' ? theme.red : theme.border}`,
                      backgroundColor: selectedAlliance === 'red' ? '#EF444433' : '#0F172A',
                      color: selectedAlliance === 'red' ? theme.red : theme.muted
                    }}
                  >
                    RED
                  </button>
                  <button
                    type="button"
                    onClick={() => setMatchData(prev => ({ ...prev, alliance: 'blue', autoStartPos: prev.alliance === 'blue' ? prev.autoStartPos : null }))}
                    style={{
                      padding: '4px 10px',
                      borderRadius: '8px',
                      fontSize: '10px',
                      fontWeight: '800',
                      cursor: 'pointer',
                      border: `1px solid ${selectedAlliance === 'blue' ? '#3B82F6' : theme.border}`,
                      backgroundColor: selectedAlliance === 'blue' ? '#3B82F633' : '#0F172A',
                      color: selectedAlliance === 'blue' ? '#3B82F6' : theme.muted
                    }}
                  >
                    BLUE
                  </button>
                </div>
              </div>
              <FieldStartPicker
                alliance={selectedAlliance}
                value={matchData.autoStartPos}
                hasError={Boolean(matchFormError)}
                theme={theme}
                onChange={pos => {
                  setMatchFormError('');
                  setMatchData(prev => ({ ...prev, autoStartPos: pos }));
                }}
              />
              {matchFormError && (
                <div style={{ color: theme.red, fontSize: '11px', fontWeight: 'bold', marginTop: '4px' }}>
                  {matchFormError}
                </div>
              )}
            </div>

            <Counter label="Auto Pieces" value={matchData.autoPieces} onUpdate={v => setMatchData({ ...matchData, autoPieces: v })} theme={theme} />
            <Counter label="Teleop Pieces" value={matchData.teleopPieces} onUpdate={v => setMatchData({ ...matchData, teleopPieces: v })} theme={theme} />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '12px', marginBottom: '12px' }}>
              <span style={{ fontSize: '14px', fontWeight: '700' }}>Climb Successful?</span>
              <input type="checkbox" checked={matchData.climb} onChange={e => setMatchData({ ...matchData, climb: e.target.checked })} style={{ width: '24px', height: '24px', accentColor: theme.green }} />
            </div>
            <div style={{ marginBottom: '12px' }}>
              <label style={{ fontSize: '10px', color: theme.muted }}>DEFENSE QUALITY</label>
              <div style={{ display: 'flex', gap: '4px', marginTop: '5px' }}>
                {[0, 1, 2, 3, 4, 5].map(q => <button key={q} type="button" onClick={() => setMatchData({ ...matchData, defenseQuality: q })} style={styles.pickerBtn(matchData.defenseQuality === q)}>{q === 0 ? 'None' : q}</button>)}
              </div>
            </div>
            <Counter label="Defense Fouls" value={matchData.defenseFouls} onUpdate={v => setMatchData({ ...matchData, defenseFouls: v })} theme={theme} />
            <div style={{ margin: '12px 0', padding: '12px', borderRadius: '12px', backgroundColor: '#0F172A', display: 'flex', justifyContent: 'space-between', alignItems: 'center', border: `1px solid ${theme.border}` }}>
              <span style={{ fontSize: '14px', fontWeight: '700', color: theme.muted }}>Est. Match Points</span>
              <span style={{ fontSize: '18px', fontWeight: '900', color: theme.green }}>{calculateScore(matchData.autoPieces, matchData.teleopPieces, matchData.climb)}</span>
            </div>
            <textarea style={{ ...styles.input, height: '60px', resize: 'none' }} placeholder="Match notes..." value={matchData.notes} onChange={e => setMatchData({ ...matchData, notes: e.target.value })} />
          </div>
          <button type="submit" style={styles.btn}>{editingRecord ? (isLead ? 'SAVE & APPROVE' : 'SAVE CHANGES') : 'SUBMIT'}</button>
        </form>
      )}

      {view === 'pit' && (
        <form onSubmit={e => { e.preventDefault(); saveToHistory('pit', pitData); }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '10px' }}>
            <button type="button" onClick={cancelForm} style={{ background: 'none', border: 'none', color: theme.muted, cursor: 'pointer' }}>← {editingRecord ? 'Cancel Edit' : 'Back'}</button>
            <span style={{ fontWeight: 'bold', color: '#3B82F6' }}>{editingRecord ? 'EDIT PIT RECORD' : 'PIT SCOUTING'}</span>
          </div>
          <div style={styles.card}>
            <div style={{ marginBottom: '12px' }}>
              <label style={{ fontSize: '10px', color: theme.muted }}>TEAM #</label>
              <input type="number" style={styles.input} value={pitData.team} onChange={e => setPitData({ ...pitData, team: String(e.target.value).trim() })} required />
            </div>
            <div style={{ marginBottom: '12px' }}>
              <label style={{ fontSize: '10px', color: theme.muted }}>DRIVETRAIN</label>
              <div style={{ display: 'flex', gap: '5px', marginTop: '5px' }}>
                {['Swerve', 'Tank', 'Mecanum'].map(opt => <button key={opt} type="button" onClick={() => setPitData({ ...pitData, drivetrain: opt })} style={styles.pickerBtn(pitData.drivetrain === opt)}>{opt}</button>)}
              </div>
            </div>
            <div style={{ marginBottom: '12px' }}>
              <label style={{ fontSize: '10px', color: theme.muted }}>PRIMARY MECHANISM</label>
              <div style={{ display: 'flex', gap: '5px', marginTop: '5px' }}>
                {['Elevator', 'Arm', 'Shooter', 'None'].map(opt => <button key={opt} type="button" onClick={() => setPitData({ ...pitData, mechanism: opt })} style={styles.pickerBtn(pitData.mechanism === opt)}>{opt}</button>)}
              </div>
            </div>
            <div style={{ marginBottom: '12px' }}>
              <label style={{ fontSize: '10px', color: theme.muted, display: 'block', marginBottom: '8px' }}>PHOTOS (MAX 3)</label>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {(pitData.photos || []).map((photo, index) => (
                  <div key={index} style={{ position: 'relative', width: '80px', height: '80px', borderRadius: '12px', border: `1px solid ${theme.border}`, overflow: 'hidden' }}>
                    <img src={photo} alt={`pit-${index}`} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    <button type="button" onClick={() => removePhoto(index)} style={{ position: 'absolute', top: '4px', right: '4px', backgroundColor: '#EF4444', color: 'white', border: 'none', borderRadius: '50%', width: '18px', height: '18px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontSize: '10px', fontWeight: 'bold' }}>×</button>
                  </div>
                ))}
                {(pitData.photos || []).length < 3 && (
                  <label style={{ width: '80px', height: '80px', borderRadius: '12px', border: `2px dashed ${theme.border}`, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', backgroundColor: '#0F172A' }}>
                    <span style={{ fontSize: '18px', color: theme.muted }}>+</span><span style={{ fontSize: '9px', color: theme.muted }}>Add Image</span>
                    <input type="file" accept="image/*" capture="environment" onChange={handlePhotoUpload} style={{ display: 'none' }} multiple />
                  </label>
                )}
              </div>
            </div>
            <textarea style={{ ...styles.input, height: '80px', resize: 'none' }} placeholder="Specs, weight, auto capabilities..." value={pitData.notes} onChange={e => setPitData({ ...pitData, notes: e.target.value })} />
          </div>
          <button type="submit" style={{ ...styles.btn, backgroundColor: '#3B82F6', color: 'white' }}>{editingRecord ? (isLead ? 'SAVE & APPROVE' : 'SAVE CHANGES') : 'SUBMIT'}</button>
        </form>
      )}

      {view === 'picklist' && isLead && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '15px' }}>
            <button onClick={() => setView('menu')} style={{ background: 'none', border: 'none', color: theme.muted, cursor: 'pointer' }}>← Back</button>
            <span style={{ fontWeight: 'bold', color: '#8B5CF6' }}>ALLIANCE PICKLIST ({resolvedEvent})</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '12px' }}>
            <span style={{ fontSize: '11px', color: theme.muted }}>{showDefaultStats ? 'SHOWING DEFAULT STATS' : 'CUSTOM DRAG & DROP ORDER'}</span>
            <button onClick={() => setShowDefaultStats(!showDefaultStats)} style={{ background: 'none', border: 'none', color: '#ef4444', fontSize: '11px', cursor: 'pointer', fontWeight: 'bold' }}>
              {showDefaultStats ? 'View Custom Order' : 'View Default Stats'}
            </button>
          </div>

          {currentAi.previewOrder && (currentAi.recommendedOrder.length > 0 || Object.keys(currentAi.recommendedCategories).length > 0) && (
            <div style={{ ...styles.card, border: `1px solid #F59E0B`, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
              <div><span style={{ fontSize: '13px', fontWeight: 'bold', color: '#F59E0B', display: 'block' }}>PREVIEWING SUGGESTED AI PICKS</span><span style={{ fontSize: '11px', color: theme.muted }}>Review recommendations below. Click Approve to save.</span></div>
              <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
                <button onClick={() => {
                  const newOrder = currentAi.recommendedOrder;
                  const newCats = { ...(teamCategories[resolvedEvent] || {}), ...currentAi.recommendedCategories };
                  setCustomOrders(prev => ({ ...prev, [resolvedEvent]: newOrder }));
                  setTeamCategories(prev => ({ ...prev, [resolvedEvent]: newCats }));
                  updateFirebasePicklist(newOrder, newCats);
                  updateEventAiState(resolvedEvent, { previewOrder: false });
                }} style={{ padding: '8px 12px', borderRadius: '12px', border: 'none', backgroundColor: theme.green, color: '#052e16', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer' }}>Approve</button>
                <button onClick={() => {
                  updateEventAiState(resolvedEvent, { previewOrder: false, recommendedOrder: [], recommendedCategories: {} });
                }} style={{ padding: '8px 12px', borderRadius: '12px', border: `1px solid ${theme.border}`, backgroundColor: 'transparent', color: 'white', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer' }}>Discard</button>
              </div>
            </div>
          )}

          {picklist.length === 0 ? (
            <div style={{ ...styles.card, textAlign: 'center', color: theme.muted }}>No teams found. Enter match schedule or scout to populate.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {picklist.map((item, index) => {
                const isExpanded = expandedTeam === item.team;
                const teamHistory = history.filter(h => h.event === resolvedEvent && String(h.data.team).trim() === String(item.team).trim() && isRecordApproved(h));
                const pits = teamHistory.filter(h => h.type === 'pit');
                const matchesFiltered = teamHistory.filter(h => h.type === 'match');
                const stats = universalTeamAnalytics[item.team] || {};
                const teamOpr = stats.opr !== undefined ? stats.opr : 'N/A';
                const tbaRankData = rankings.find(r => String(r.team_key).replace('frc', '') === String(item.team));
                const tbaRank = tbaRankData ? tbaRankData.rank : 'N/A';
                const trendVal = stats.trend || 0;
                const trendText = trendVal > 0 ? `+${trendVal}` : `${trendVal}`;
                const eventCats = teamCategories[resolvedEvent] || {};
                const myCat = currentAi.previewOrder ? (currentAi.recommendedCategories[item.team] !== undefined ? currentAi.recommendedCategories[item.team] : eventCats[item.team]) : eventCats[item.team];

                let cardStyle = { ...styles.card, margin: 0, display: 'flex', flexDirection: 'column', gap: '4px' };
                if (myCat === 'first') cardStyle.borderLeft = `5px solid ${theme.green}`;
                else if (myCat === 'second') cardStyle.borderLeft = `5px solid ${theme.yellow}`;
                else if (myCat === 'dnp') { cardStyle.borderLeft = `5px solid ${theme.red}`; cardStyle.backgroundColor = '#1F1111'; }

                return (
                  <div key={item.team} style={cardStyle}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <div onClick={() => setExpandedTeam(isExpanded ? null : item.team)} style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', cursor: 'pointer', flex: 1 }}>
                        <span style={{ fontSize: '16px', fontWeight: '900', color: theme.green, minWidth: '24px', marginTop: '2px' }}>#{index + 1}</span>
                        <div>
                          <span style={{ fontSize: '16px', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '6px' }}>Team {item.team}<span style={{ fontSize: '10px', color: theme.muted, fontWeight: 'normal' }}>{isExpanded ? '▲ hide details' : '▼ show details'}</span></span>
                          <div style={{ fontSize: '11px', color: theme.muted, marginTop: '2px' }}>Off Avg: {item.avgOff} | Def Avg: {item.avgDef} | Hybrid: {item.hybrid}</div>
                          <div style={{ fontSize: '11px', color: '#3B82F6', marginTop: '2px', fontWeight: '600' }}>TBA Rank: {tbaRank} {tbaRankData && `(${tbaRankData.record.wins}-${tbaRankData.record.losses})`} | OPR: {teamOpr}</div>
                          <div style={{ display: 'flex', gap: '6px', marginTop: '8px' }}>
                            <button onClick={(e) => { e.stopPropagation(); toggleCategory(item.team, 'first'); }} style={{ fontSize: '9px', fontWeight: 'bold', padding: '4px 8px', borderRadius: '6px', backgroundColor: myCat === 'first' ? theme.green : 'transparent', color: myCat === 'first' ? '#000' : theme.green, border: `1px solid ${theme.green}`, cursor: 'pointer' }}>1st Pick</button>
                            <button onClick={(e) => { e.stopPropagation(); toggleCategory(item.team, 'second'); }} style={{ fontSize: '9px', fontWeight: 'bold', padding: '4px 8px', borderRadius: '6px', backgroundColor: myCat === 'second' ? theme.yellow : 'transparent', color: myCat === 'second' ? '#000' : theme.yellow, border: `1px solid ${theme.yellow}`, cursor: 'pointer' }}>2nd Pick</button>
                            <button onClick={(e) => { e.stopPropagation(); toggleCategory(item.team, 'dnp'); }} style={{ fontSize: '9px', fontWeight: 'bold', padding: '4px 8px', borderRadius: '6px', backgroundColor: myCat === 'dnp' ? theme.red : 'transparent', color: myCat === 'dnp' ? '#fff' : theme.red, border: `1px solid ${theme.red}`, cursor: 'pointer' }}>DNP</button>
                          </div>
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <button type="button" disabled={index === 0 || showDefaultStats} onClick={(e) => { e.stopPropagation(); moveTeam(index, 'up'); }} style={{ width: '32px', height: '32px', borderRadius: '12px', border: `1px solid ${theme.border}`, backgroundColor: '#1E293B', color: (index === 0 || showDefaultStats) ? theme.border : 'white', fontWeight: 'bold', cursor: (index === 0 || showDefaultStats) ? 'not-allowed' : 'pointer' }}>▲</button>
                        <button type="button" disabled={index === picklist.length - 1 || showDefaultStats} onClick={(e) => { e.stopPropagation(); moveTeam(index, 'down'); }} style={{ width: '32px', height: '32px', borderRadius: '12px', border: `1px solid ${theme.border}`, backgroundColor: '#1E293B', color: (index === picklist.length - 1 || showDefaultStats) ? theme.border : 'white', fontWeight: 'bold', cursor: (index === picklist.length - 1 || showDefaultStats) ? 'not-allowed' : 'pointer' }}>▼</button>
                      </div>
                    </div>
                    {isExpanded && (
                      <div style={{ borderTop: `1px solid ${theme.border}`, paddingTop: '10px', marginTop: '8px' }}>
                        <div style={{ ...styles.subCard, padding: '8px', fontSize: '11px', marginBottom: '10px', color: theme.muted }}>
                          <strong style={{ color: '#38BDF8' }}>TBA ANALYTICS:</strong>{' '}
                          CCWM: {stats.ccwm ?? 'N/A'} | DPR: {stats.dpr ?? 'N/A'} | Trend: {trendText} | OPR Rank: {stats.oprRank ? `#${stats.oprRank}` : 'N/A'} ({stats.scheduleFlag || 'Accurate'})
                        </div>
                        <TeamAutoHeatmap matchRecords={matchesFiltered} theme={theme} styles={styles} />
                        {pits.length > 0 ? (
                          <div style={{ marginBottom: '10px' }}>
                            <h4 style={{ margin: '0 0 6px 0', fontSize: '11px', color: '#3B82F6', fontWeight: '900' }}>PIT DATA</h4>
                            {pits.map(p => (
                              <div key={p.id} style={{ ...styles.subCard, padding: '8px', fontSize: '12px', marginBottom: '6px' }}>
                                <div style={{ color: theme.muted, fontSize: '10px', marginBottom: '4px' }}>Scouted by: {p.scouter || 'Unknown'}</div>
                                <div>Drivetrain: {p.data.drivetrain} | Mechanism: {p.data.mechanism}</div>
                                {p.data.notes && <div style={{ fontStyle: 'italic', color: theme.muted, marginTop: '4px' }}>"{p.data.notes}"</div>}
                                {p.data.photos && p.data.photos.length > 0 && <div style={{ display: 'flex', gap: '6px', marginTop: '8px', flexWrap: 'wrap' }}>{p.data.photos.map((pht, idx) => <img key={idx} src={pht} alt="pit-img" style={{ width: '60px', height: '60px', borderRadius: '6px', objectFit: 'cover', border: `1px solid ${theme.border}` }} />)}</div>}
                              </div>
                            ))}
                          </div>
                        ) : <div style={{ fontSize: '11px', color: theme.muted, marginBottom: '10px', fontStyle: 'italic' }}>No approved pit data.</div>}
                        {matchesFiltered.length > 0 ? (
                          <div>
                            <h4 style={{ margin: '0 0 6px 0', fontSize: '11px', color: theme.green, fontWeight: '900' }}>MATCH HISTORY ({matchesFiltered.length})</h4>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                              {matchesFiltered.map(m => (
                                <div key={m.id} style={{ ...styles.subCard, padding: '8px', fontSize: '12px' }}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 'bold' }}><span>QM {m.data.match}</span><span style={{ color: theme.green }}>Score: {calculateScore(m.data.autoPieces, m.data.teleopPieces, m.data.climb)} pts</span></div>
                                  <div style={{ color: theme.muted, fontSize: '10px', marginBottom: '4px' }}>Scouted by: {m.scouter || 'Unknown'}</div>
                                  <div style={{ marginTop: '2px' }}>Auto: {m.data.autoPieces} | Teleop: {m.data.teleopPieces} | Climb: {m.data.climb ? 'Yes' : 'No'}</div>
                                  <div>Def Quality: {m.data.defenseQuality} | Fouls: {m.data.defenseFouls}</div>
                                  {m.data.notes && <div style={{ fontStyle: 'italic', color: theme.muted, marginTop: '4px' }}>"{m.data.notes}"</div>}
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : <div style={{ fontSize: '11px', color: theme.muted, fontStyle: 'italic' }}>No approved match data.</div>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <div style={{ ...styles.card, marginTop: '16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}><span style={{ fontSize: '14px', fontWeight: '800', color: '#8B5CF6' }}>AI Strategy ({resolvedEvent})</span></div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '12px' }}>
              <div>
                <label style={{ fontSize: '10px', color: theme.muted }}>Strategy</label>
                <select style={{ ...styles.input, marginTop: '5px' }} value={aiStrategy} onChange={e => setAiStrategy(e.target.value)}>
                  <option value="balanced">Balanced</option><option value="offense">Offense</option><option value="defense">Defense</option>
                </select>
              </div>
              <div><label style={{ fontSize: '10px', color: theme.muted }}>Info</label><textarea style={{ ...styles.input, height: '60px', resize: 'none' }} value={ourInfo} onChange={e => setOurInfo(e.target.value)} /></div>
            </div>
            <button onClick={runRemoteAiAnalysis} disabled={currentAi.loading} style={{ ...styles.btn, backgroundColor: '#8B5CF6', color: 'white' }}>{currentAi.loading ? 'Loading...' : 'Generate Suggestions'}</button>
            {currentAi.error && <div style={{ color: '#EF4444', fontSize: '12px', marginTop: '10px', fontWeight: 'bold' }}>{currentAi.error}</div>}
            {currentAi.suggestions && (
              <div style={{ marginTop: '12px', padding: '12px', backgroundColor: '#0F172A', borderRadius: '12px', border: `1px solid ${theme.border}`, maxHeight: '300px', overflowY: 'auto' }}>
                <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'sans-serif', fontSize: '12px', color: theme.text, margin: 0, lineHeight: '1.5' }}>{currentAi.suggestions}</pre>
              </div>
            )}
          </div>
        </div>
      )}

      {view === 'history' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '15px' }}>
            <button onClick={() => { setConfirmDeleteId(null); setView('menu'); }} style={{ background: 'none', border: 'none', color: theme.muted, cursor: 'pointer' }}>← Back</button>
            <span style={{ fontWeight: 'bold', color: theme.green }}>{isLead ? 'ARCHIVE' : 'MY SUBMISSIONS (TODAY)'}</span>
          </div>
          {scoutedEventsInHistory.length === 0 ? <div style={{ ...styles.card, textAlign: 'center', color: theme.muted }}>No records yet.</div> : scoutedEventsInHistory.map(eventKey => {
            const eventName = eventKey === 'test_event' ? 'TEST MODE' : (events.find(e => e.key === eventKey)?.name || eventKey.toUpperCase());
            const eventRecords = visibleHistory.filter(h => h.event === eventKey);
            const matchRecords = eventRecords.filter(h => h.type === 'match');
            const pitRecords = eventRecords.filter(h => h.type === 'pit');
            return (
              <div key={eventKey} style={{ ...styles.card, marginBottom: '16px' }}>
                <h2 style={{ fontSize: '18px', color: theme.green, margin: '0 0 12px 0', borderBottom: `1px solid ${theme.border}`, paddingBottom: '8px' }}>{eventName}</h2>
                <div style={{ marginBottom: '16px' }}>
                  <h3 style={{ fontSize: '14px', color: '#3B82F6', margin: '0 0 8px 0', fontWeight: '900' }}>PIT SCOUTING</h3>
                  {pitRecords.length === 0 ? <div style={{ fontSize: '12px', color: theme.muted, fontStyle: 'italic' }}>No pit records.</div> : <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {pitRecords.map(record => {
                      const status = record.approvalStatus || 'pending';
                      const canEdit = isLead || (record.scouter === currentUser && status === 'pending');
                      return (
                        <div key={record.id} style={{ ...styles.subCard, padding: '8px', border: `1px solid ${status === 'pending' ? theme.yellow : (status === 'rejected' ? theme.red : theme.border)}` }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: theme.muted }}><span style={{ fontWeight: 'bold', color: '#3B82F6' }}>Team {record.data.team}</span><span>{record.timestamp}</span></div>
                          <div style={{ fontSize: '10px', color: theme.muted, fontStyle: 'italic', marginBottom: '4px' }}>
                            Scouted by: {record.scouter || 'Unknown'} | Status: <span style={{ fontWeight: 'bold', color: status === 'pending' ? theme.yellow : (status === 'rejected' ? theme.red : theme.green) }}>{status.toUpperCase()}</span>
                          </div>
                          <div style={{ marginTop: '6px', fontSize: '13px' }}>
                            <div>Drivetrain: {record.data.drivetrain} | Mechanism: {record.data.mechanism}</div>
                            {record.data.notes && <div style={{ color: theme.muted, marginTop: '4px', fontStyle: 'italic' }}>"{record.data.notes}"</div>}
                            {record.data.photos && record.data.photos.length > 0 && (
                              <div style={{ display: 'flex', gap: '6px', marginTop: '8px', flexWrap: 'wrap' }}>
                                {record.data.photos.map((pht, idx) => <img key={idx} src={pht} alt="pit-img" style={{ width: '50px', height: '50px', borderRadius: '6px', objectFit: 'cover', border: `1px solid ${theme.border}` }} />)}
                              </div>
                            )}
                          </div>
                          {canEdit && (
                            <div style={{ display: 'flex', gap: '6px', marginTop: '8px', flexWrap: 'wrap' }}>
                              {isLead && status !== 'approved' && (
                                <button type="button" onClick={() => updateApprovalStatus(record, 'approved')} style={{ padding: '5px 10px', borderRadius: '6px', border: 'none', backgroundColor: theme.green, color: '#052e16', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}>Approve</button>
                              )}
                              {isLead && status !== 'rejected' && (
                                <button type="button" onClick={() => updateApprovalStatus(record, 'rejected')} style={{ padding: '5px 10px', borderRadius: '6px', border: `1px solid ${theme.yellow}`, backgroundColor: 'transparent', color: theme.yellow, fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}>Exclude</button>
                              )}
                              <button type="button" onClick={() => startEditRecord(record, 'history')} style={{ padding: '5px 10px', borderRadius: '6px', border: `1px solid #3B82F6`, backgroundColor: 'transparent', color: '#3B82F6', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}>Edit</button>
                              {confirmDeleteId === record.id ? (
                                <>
                                  <button type="button" onClick={() => { deleteScoutingRecord(record); setConfirmDeleteId(null); }} style={{ padding: '5px 10px', borderRadius: '6px', border: 'none', backgroundColor: theme.red, color: 'white', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}>Confirm Delete</button>
                                  <button type="button" onClick={() => setConfirmDeleteId(null)} style={{ padding: '5px 10px', borderRadius: '6px', border: `1px solid ${theme.border}`, backgroundColor: 'transparent', color: theme.muted, fontSize: '11px', cursor: 'pointer' }}>Cancel</button>
                                </>
                              ) : (
                                <button type="button" onClick={() => setConfirmDeleteId(record.id)} style={{ padding: '5px 10px', borderRadius: '6px', border: `1px solid ${theme.red}`, backgroundColor: 'transparent', color: theme.red, fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}>Delete</button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>}
                </div>
                <div>
                  <h3 style={{ fontSize: '14px', color: theme.green, margin: '0 0 8px 0', fontWeight: '900' }}>MATCH SCOUTING</h3>
                  {matchRecords.length === 0 ? <div style={{ fontSize: '12px', color: theme.muted, fontStyle: 'italic' }}>No match records.</div> : <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {matchRecords.map(record => {
                      const status = record.approvalStatus || 'pending';
                      const canEdit = isLead || (record.scouter === currentUser && status === 'pending');
                      return (
                        <div key={record.id} style={{ ...styles.subCard, padding: '8px', border: `1px solid ${status === 'pending' ? theme.yellow : (status === 'rejected' ? theme.red : theme.border)}` }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: theme.muted }}><span style={{ fontWeight: 'bold', color: theme.green }}>Match {record.data.match} | Team {record.data.team}</span><span>{record.timestamp}</span></div>
                          <div style={{ fontSize: '10px', color: theme.muted, fontStyle: 'italic', marginBottom: '4px' }}>
                            Scouted by: {record.scouter || 'Unknown'} | Status: <span style={{ fontWeight: 'bold', color: status === 'pending' ? theme.yellow : (status === 'rejected' ? theme.red : theme.green) }}>{status.toUpperCase()}</span>
                          </div>
                          <div style={{ marginTop: '6px', fontSize: '13px' }}>
                            <div>Auto: {record.data.autoPieces} | Teleop: {record.data.teleopPieces} | Climb: {record.data.climb ? 'Yes' : 'No'}</div>
                            <div>Defense Quality: {record.data.defenseQuality} (Fouls: {record.data.defenseFouls})</div>
                            <div style={{ fontWeight: 'bold', color: theme.green, marginTop: '4px' }}>Est. Score: {calculateScore(record.data.autoPieces, record.data.teleopPieces, record.data.climb)} pts</div>
                            {record.data.notes && <div style={{ color: theme.muted, marginTop: '4px', fontStyle: 'italic' }}>"{record.data.notes}"</div>}
                          </div>
                          {canEdit && (
                            <div style={{ display: 'flex', gap: '6px', marginTop: '8px', flexWrap: 'wrap' }}>
                              {isLead && status !== 'approved' && (
                                <button type="button" onClick={() => updateApprovalStatus(record, 'approved')} style={{ padding: '5px 10px', borderRadius: '6px', border: 'none', backgroundColor: theme.green, color: '#052e16', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}>Approve</button>
                              )}
                              {isLead && status !== 'rejected' && (
                                <button type="button" onClick={() => updateApprovalStatus(record, 'rejected')} style={{ padding: '5px 10px', borderRadius: '6px', border: `1px solid ${theme.yellow}`, backgroundColor: 'transparent', color: theme.yellow, fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}>Exclude</button>
                              )}
                              <button type="button" onClick={() => startEditRecord(record, 'history')} style={{ padding: '5px 10px', borderRadius: '6px', border: `1px solid ${theme.green}`, backgroundColor: 'transparent', color: theme.green, fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}>Edit</button>
                              {confirmDeleteId === record.id ? (
                                <>
                                  <button type="button" onClick={() => { deleteScoutingRecord(record); setConfirmDeleteId(null); }} style={{ padding: '5px 10px', borderRadius: '6px', border: 'none', backgroundColor: theme.red, color: 'white', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}>Confirm Delete</button>
                                  <button type="button" onClick={() => setConfirmDeleteId(null)} style={{ padding: '5px 10px', borderRadius: '6px', border: `1px solid ${theme.border}`, backgroundColor: 'transparent', color: theme.muted, fontSize: '11px', cursor: 'pointer' }}>Cancel</button>
                                </>
                              ) : (
                                <button type="button" onClick={() => setConfirmDeleteId(record.id)} style={{ padding: '5px 10px', borderRadius: '6px', border: `1px solid ${theme.red}`, backgroundColor: 'transparent', color: theme.red, fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}>Delete</button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default HuskyScout;

