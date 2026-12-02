import React, { useState, useEffect, useMemo } from 'react';
import ReactDOM from 'react-dom/client';
import { initializeApp, getApps } from 'firebase/app';
import { getFirestore, collection, doc, setDoc, getDocs, deleteDoc, onSnapshot } from 'firebase/firestore';

const secureHash = async (username, password) => {
  const msgBuffer = new TextEncoder().encode(username.toLowerCase().trim() + password);
  const hashBuffer = await crypto.subtle.digest('SHA-256', msgBuffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
};

const getEnv = (key) => {
  const p = typeof process !== 'undefined' && process.env ? process.env : {};
  const m = typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env : {};
  return p[`REACT_APP_${key}`] || m[`VITE_${key}`] || p[key] || m[key] || '';
};

const safeSetStorage = (key, value) => {
  try {
    localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
  } catch (e) {
    console.warn('Storage quota exceeded or unavailable', e);
  }
};

const getRecordTimestamp = (item) => {
  if (item.createdAt) return Number(item.createdAt);
  const parsed = parseInt(String(item.id || '').split('_')[0], 10);
  return Number.isNaN(parsed) ? 0 : parsed;
};

const CONFIG = {
  APPROVED_NAMES: getEnv('APPROVED_NAMES') ? getEnv('APPROVED_NAMES').split(',').map(n => n.trim()).filter(Boolean) : [],
  TEAM_KEY: 'frc4585',
  YEAR: new Date().getFullYear(),
};

const theme = { green: '#22C55E', bg: '#0F172A', card: '#1E293B', text: '#F8FAFC', muted: '#94A3B8', border: '#334155', yellow: '#EAB308', red: '#EF4444' };

const styles = {
  container: { backgroundColor: theme.bg, minHeight: '100vh', padding: '16px', color: theme.text, fontFamily: 'sans-serif', boxSizing: 'border-box' },
  card: { backgroundColor: theme.card, borderRadius: '16px', padding: '20px', marginBottom: '16px', border: `1px solid ${theme.border}`, boxSizing: 'border-box' },
  input: { width: '100%', padding: '12px', borderRadius: '10px', border: `1px solid ${theme.border}`, backgroundColor: '#0F172A', color: 'white', fontSize: '16px', outline: 'none', boxSizing: 'border-box' },
  btn: { width: '100%', padding: '16px', borderRadius: '12px', border: 'none', backgroundColor: theme.green, color: '#052e16', fontWeight: '900', fontSize: '16px', cursor: 'pointer', boxSizing: 'border-box' },
  btnOutline: { width: '100%', padding: '16px', borderRadius: '12px', border: `2px solid ${theme.green}`, backgroundColor: 'transparent', color: theme.green, fontWeight: '900', fontSize: '16px', cursor: 'pointer', boxSizing: 'border-box' },
  pickerBtn: (active) => ({
    padding: '10px', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer', fontSize: '12px', flex: 1,
    backgroundColor: active ? theme.green : '#0F172A', color: active ? '#052e16' : 'white', border: active ? `1px solid ${theme.green}` : `1px solid ${theme.border}`
  }),
};

const getLocalDateString = () => {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const getDaysDifference = (dateStr1, dateStr2) => {
  const d1 = new Date(dateStr1 + 'T00:00:00');
  const d2 = new Date(dateStr2 + 'T00:00:00');
  return Math.ceil((d1 - d2) / (1000 * 60 * 60 * 24));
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

const Counter = ({ label, value, onUpdate }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
    <span style={{ fontSize: '14px', fontWeight: '600' }}>{label}</span>
    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
      <button
        type="button"
        onClick={() => onUpdate(Math.max(0, (parseInt(value, 10) || 0) - 1))}
        style={{ width: '40px', height: '40px', borderRadius: '10px', border: `1px solid ${theme.border}`, backgroundColor: '#1E293B', color: 'white', fontWeight: 'bold', cursor: 'pointer' }}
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
        style={{ width: '40px', height: '40px', borderRadius: '10px', border: 'none', backgroundColor: theme.green, color: '#000', fontWeight: 'bold', cursor: 'pointer' }}
      >
        +
      </button>
    </div>
  </div>
);

const HuskyScout = () => {
  const [db, setDb] = useState(null);
  const [firebaseConfig, setFirebaseConfig] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);
  const [view, setView] = useState('menu');
  const [events, setEvents] = useState([]);

  const [selectedEvent, setSelectedEvent] = useState('');
  const [debouncedEvent, setDebouncedEvent] = useState('');

  const [matches, setMatches] = useState([]);
  const [oprs, setOprs] = useState({});
  const [rankings, setRankings] = useState([]);
  const [history, setHistory] = useState([]);
  const [customOrders, setCustomOrders] = useState({});
  const [teamCategories, setTeamCategories] = useState({});
  const [isOnline, setIsOnline] = useState(navigator.onLine);

  const [manualEventMode, setManualEventMode] = useState(false);
  const [showDefaultStats, setShowDefaultStats] = useState(false);
  const [stationSlot, setStationSlot] = useState(() => localStorage.getItem('husky_scout_station') || 'manual');
  const [manualPitTeam, setManualPitTeam] = useState(false);

  const [editingRecord, setEditingRecord] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  const [aiStrategy, setAiStrategy] = useState('balanced');
  const [ourInfo, setOurInfo] = useState('Swerve drive, 20bps drum shooter, slow intake, no climb');

  const [aiSuggestions, setAiSuggestions] = useState('');
  const [aiRecommendedOrder, setAiRecommendedOrder] = useState([]);
  const [aiRecommendedCategories, setAiRecommendedCategories] = useState({});
  const [previewAiOrder, setPreviewAiOrder] = useState(false);
  const [loadingAi, setLoadingAi] = useState(false);
  const [aiError, setAiError] = useState('');

  const [loginName, setLoginName] = useState(CONFIG.APPROVED_NAMES[0] || '');
  const [loginPass, setLoginPass] = useState('');
  const [loginError, setLoginError] = useState('');

  const [expandedTeam, setExpandedTeam] = useState(null);

  const emptyMatch = { match: '', team: '', autoPieces: 0, teleopPieces: 0, climb: false, defenseQuality: 0, defenseFouls: 0, notes: '' };
  const emptyPit = { team: '', drivetrain: 'Swerve', mechanism: 'None', notes: '', photos: [] };
  const [matchData, setMatchData] = useState({ ...emptyMatch });
  const [pitData, setPitData] = useState({ ...emptyPit });

  const todayStr = useMemo(() => getLocalDateString(), []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedEvent(selectedEvent);
    }, 600);
    return () => clearTimeout(timer);
  }, [selectedEvent]);

  const activeEventDetails = useMemo(() => {
    return events.find(e => e.key === selectedEvent);
  }, [events, selectedEvent]);

  const appMode = useMemo(() => {
    if (manualEventMode) return 'active';
    if (!activeEventDetails || !activeEventDetails.start_date || !activeEventDetails.end_date) return 'test';
    if (todayStr > activeEventDetails.end_date) return 'active';

    const daysToStart = getDaysDifference(activeEventDetails.start_date, todayStr);

    if (todayStr >= activeEventDetails.start_date && todayStr <= activeEventDetails.end_date) return 'active';
    else if (daysToStart > 0 && daysToStart <= 7) return 'preevent';
    return 'test';
  }, [activeEventDetails, todayStr, manualEventMode]);

  const resolvedEvent = useMemo(() => {
    return String(selectedEvent || 'test_event').trim();
  }, [selectedEvent]);

  const unsyncedCount = useMemo(() => {
    return history.filter(h => !h.synced).length;
  }, [history]);

  useEffect(() => {
    const handleOnlineStatus = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', handleOnlineStatus);
    window.addEventListener('offline', handleOnlineStatus);
    return () => {
      window.removeEventListener('online', handleOnlineStatus);
      window.removeEventListener('offline', handleOnlineStatus);
    };
  }, []);

  useEffect(() => {
    const savedUser = localStorage.getItem('husky_scout_current_user');
    if (savedUser) setCurrentUser(savedUser);
    try {
      const savedHistory = localStorage.getItem('husky_scout_history');
      if (savedHistory) {
        const parsed = JSON.parse(savedHistory);
        if (Array.isArray(parsed)) {
          const valid = parsed.filter(item => !(item.isTest && item.dateString && item.dateString !== todayStr));
          setHistory(valid);
          if (valid.length !== parsed.length) safeSetStorage('husky_scout_history', valid);
        }
      }
      const savedCats = localStorage.getItem('husky_scout_categories');
      if (savedCats) setTeamCategories(JSON.parse(savedCats));
      const savedOrders = localStorage.getItem('husky_scout_orders');
      if (savedOrders) setCustomOrders(JSON.parse(savedOrders));
    } catch (e) {}
  }, [todayStr]);

  useEffect(() => {
    if (Object.keys(teamCategories).length > 0) safeSetStorage('husky_scout_categories', teamCategories);
  }, [teamCategories]);

  useEffect(() => {
    if (Object.keys(customOrders).length > 0) safeSetStorage('husky_scout_orders', customOrders);
  }, [customOrders]);

  useEffect(() => {
    safeSetStorage('husky_scout_station', stationSlot);
  }, [stationSlot]);

  useEffect(() => {
    const initFirebase = async () => {
      let config = null;
      try {
        const cached = localStorage.getItem('husky_scout_firebase_config');
        if (cached) config = JSON.parse(cached);
      } catch (e) {}

      if (isOnline) {
        try {
          const res = await fetch('/.netlify/functions/get-config');
          if (res.ok) {
            const remoteConfig = await res.json();
            if (remoteConfig.apiKey) {
              config = remoteConfig;
              safeSetStorage('husky_scout_firebase_config', remoteConfig);
            }
          }
        } catch (e) {}
      }
      if (config && config.apiKey) {
        try {
          setFirebaseConfig(config);
          const existingApps = getApps();
          const app = existingApps.length === 0 ? initializeApp(config) : existingApps[0];
          setDb(getFirestore(app));
        } catch (e) { console.error(e); }
      }
    };
    initFirebase();
  }, [isOnline]);

  useEffect(() => {
    if (!db || !resolvedEvent) return;
    const unsub = onSnapshot(doc(db, 'event_picklists', resolvedEvent), (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        if (data.order) setCustomOrders(prev => ({ ...prev, [resolvedEvent]: data.order }));
        if (data.categories) setTeamCategories(prev => ({ ...prev, [resolvedEvent]: data.categories }));
      }
    });
    return () => unsub();
  }, [db, resolvedEvent]);

  const updateFirebasePicklist = async (newOrder, newCategories) => {
    if (!db || !isOnline || !resolvedEvent) return;
    try {
      await setDoc(doc(db, 'event_picklists', resolvedEvent), {
        order: newOrder,
        categories: newCategories,
        updatedAt: Date.now()
      }, { merge: true });
    } catch (e) {
      console.error('Error syncing picklist', e);
    }
  };

  useEffect(() => {
    if (!db) return;
    const q = collection(db, 'scouting_data');
    const unsub = onSnapshot(q, (snapshot) => {
      const remoteData = [];
      snapshot.forEach(docSnap => {
        const docData = docSnap.data();
        remoteData.push({ ...docData, id: docData.id || docSnap.id, firestoreId: docSnap.id, synced: true });
      });

      setHistory(prevLocalHistory => {
        const unsyncedLocal = prevLocalHistory.filter(item => !item.synced);
        const mergedMap = new Map();

        remoteData.forEach(item => mergedMap.set(String(item.id), item));
        unsyncedLocal.forEach(item => mergedMap.set(String(item.id), item));

        const mergedList = Array.from(mergedMap.values()).sort((a, b) => getRecordTimestamp(a) - getRecordTimestamp(b));
        safeSetStorage('husky_scout_history', mergedList);
        return mergedList;
      });
    }, (error) => {
      console.warn('Real-time scouting listener permission denied. Check Rules.', error);
    });

    return () => unsub();
  }, [db]);

  const pushUnsyncedDataAndClearTest = async () => {
    if (!db || !isOnline) return;
    let localData = [];
    try { localData = JSON.parse(localStorage.getItem('husky_scout_history') || '[]'); } catch (e) {}

    const originalLength = localData.length;
    localData = localData.filter(item => !(item.isTest && item.dateString && item.dateString !== todayStr));
    const removedExpiredTest = localData.length !== originalLength;

    const unsynced = localData.filter(item => !item.synced);
    const updatedLocalData = [...localData];
    let pushedAny = false;

    for (const item of unsynced) {
      try {
        const { synced, firestoreId, ...toUpload } = item;
        const docId = firestoreId || String(item.id);
        await setDoc(doc(db, 'scouting_data', docId), toUpload);
        item.synced = true;
        item.firestoreId = docId;
        pushedAny = true;
      } catch (e) { break; }
    }

    try {
      const querySnapshot = await getDocs(collection(db, 'scouting_data'));
      for (const docSnap of querySnapshot.docs) {
        const docData = docSnap.data();
        if (docData.isTest && docData.dateString && docData.dateString !== todayStr) {
          try { await deleteDoc(doc(db, 'scouting_data', docSnap.id)); } catch (err) {}
        }
      }
    } catch (e) {}

    if (pushedAny || removedExpiredTest) {
      safeSetStorage('husky_scout_history', updatedLocalData);
      setHistory(updatedLocalData);
    }
  };

  useEffect(() => {
    pushUnsyncedDataAndClearTest();
  }, [db, isOnline, todayStr]);

  useEffect(() => {
    if (!currentUser) return;
    const fetchTBA = async () => {
      const todayStrLocal = getLocalDateString();

      const setAppropriateDefaultEvent = (eventsList) => {
        setSelectedEvent(current => {
          if (current) return current;
          const activeOrFuture = eventsList.find(ev => {
            if (!ev.start_date || !ev.end_date) return false;
            const daysToStart = getDaysDifference(ev.start_date, todayStrLocal);
            return (todayStrLocal >= ev.start_date && todayStrLocal <= ev.end_date) || (daysToStart > 0 && daysToStart <= 7);
          });
          return activeOrFuture ? activeOrFuture.key : '';
        });
      };

      try {
        const cached = localStorage.getItem('husky_scout_events');
        if (cached) {
          const cachedEvents = JSON.parse(cached);
          setEvents(cachedEvents);
          if (cachedEvents.length > 0) setAppropriateDefaultEvent(cachedEvents);
        }
      } catch (e) {}

      if (!isOnline) return;

      try {
        const res = await fetch('/.netlify/functions/get-events');
        if (res.ok) {
          const data = await res.json();
          const filtered = data.filter(ev => ev.year >= CONFIG.YEAR);
          setEvents(filtered);
          safeSetStorage('husky_scout_events', filtered);
          if (filtered.length > 0) setAppropriateDefaultEvent(filtered);
        }
      } catch (e) { console.error(e); }
    };
    fetchTBA();
  }, [currentUser, isOnline]);

  useEffect(() => {
    if (!debouncedEvent) return;
    const fetchMatches = async () => {
      let cachedMatches = [];
      try {
        const cached = localStorage.getItem(`husky_scout_matches_${debouncedEvent}`);
        if (cached) {
          cachedMatches = JSON.parse(cached);
          setMatches(cachedMatches);
        }
      } catch (e) {}

      if (!isOnline) return;

      try {
        const res = await fetch(`/.netlify/functions/get-matches?event=${debouncedEvent}`);
        if (res.ok) {
          const text = await res.text();
          try {
            const data = JSON.parse(text);
            if (Array.isArray(data)) {
              const qmMatches = data.filter(m => m.comp_level === 'qm').sort((a, b) => a.match_number - b.match_number);
              setMatches(qmMatches);
              safeSetStorage(`husky_scout_matches_${debouncedEvent}`, qmMatches);
            }
          } catch (e) {}
        } else {
          if (cachedMatches.length === 0) setMatches([]);
        }
      } catch (e) {
        if (cachedMatches.length === 0) setMatches([]);
      }
    };
    fetchMatches();
  }, [debouncedEvent, isOnline]);

  useEffect(() => {
    if (!debouncedEvent) return;
    const fetchOprs = async () => {
      try {
        const cached = localStorage.getItem(`husky_scout_oprs_${debouncedEvent}`);
        if (cached) setOprs(JSON.parse(cached));
      } catch (e) {}

      if (!isOnline) return;

      try {
        const res = await fetch(`/.netlify/functions/get-oprs?event=${debouncedEvent}`);
        if (res.ok) {
          const text = await res.text();
          try {
            const data = JSON.parse(text);
            if (data && data.oprs) {
              const normalized = {};
              Object.keys(data.oprs).forEach(k => normalized[String(k.replace(/^frc/, '')).trim()] = parseFloat(data.oprs[k].toFixed(1)));
              setOprs(normalized);
              safeSetStorage(`husky_scout_oprs_${debouncedEvent}`, normalized);
            }
          } catch (e) {}
        }
      } catch (e) {}
    };
    fetchOprs();
  }, [debouncedEvent, isOnline]);

  useEffect(() => {
    if (!debouncedEvent) return;
    const fetchRankings = async () => {
      try {
        const cached = localStorage.getItem(`husky_scout_rankings_${debouncedEvent}`);
        if (cached) setRankings(JSON.parse(cached));
      } catch (e) {}

      if (!isOnline) return;

      try {
        const res = await fetch(`/.netlify/functions/get-rankings?event=${debouncedEvent}`);
        if (res.ok) {
          const text = await res.text();
          try {
            const data = JSON.parse(text);
            if (Array.isArray(data)) {
              setRankings(data);
              safeSetStorage(`husky_scout_rankings_${debouncedEvent}`, data);
            }
          } catch (e) {}
        }
      } catch (e) {}
    };
    fetchRankings();
  }, [debouncedEvent, isOnline]);

  const teamsInMatch = useMemo(() => {
    const foundMatch = matches.find(m => String(m.match_number) === String(matchData.match));
    return foundMatch
      ? [
          ...foundMatch.alliances.red.teams.map((t, idx) => ({ team: String(t.replace(/^frc/, '')).trim(), alliance: 'red', slot: `red-${idx}`, label: `Red ${idx + 1}` })),
          ...foundMatch.alliances.blue.teams.map((t, idx) => ({ team: String(t.replace(/^frc/, '')).trim(), alliance: 'blue', slot: `blue-${idx}`, label: `Blue ${idx + 1}` }))
        ]
      : [];
  }, [matches, matchData.match]);

  useEffect(() => {
    if (editingRecord) return;
    if (teamsInMatch.length > 0) {
      if (stationSlot !== 'manual') {
        const assigned = teamsInMatch.find(t => t.slot === stationSlot);
        if (assigned) {
          setMatchData(prev => prev.team === assigned.team ? prev : { ...prev, team: assigned.team });
          return;
        }
      }
      const matchTeams = teamsInMatch.map(t => t.team);
      setMatchData(prev => {
        if (!matchTeams.includes(prev.team)) return { ...prev, team: matchTeams[0] };
        return prev;
      });
    }
  }, [teamsInMatch, stationSlot, editingRecord]);

  const eventTeams = useMemo(() => {
    const set = new Set();
    matches.forEach(m => {
      if (m.alliances?.red?.teams) m.alliances.red.teams.forEach(t => set.add(String(t.replace(/^frc/, '')).trim()));
      if (m.alliances?.blue?.teams) m.alliances.blue.teams.forEach(t => set.add(String(t.replace(/^frc/, '')).trim()));
    });
    rankings.forEach(r => {
      if (r.team_key) set.add(String(r.team_key).replace(/^frc/, '').trim());
    });
    Object.keys(oprs).forEach(t => set.add(String(t).trim()));
    return Array.from(set).filter(Boolean).sort((a, b) => (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0));
  }, [matches, rankings, oprs]);

  const pitScoutedTeams = useMemo(() => {
    const set = new Set();
    history.forEach(h => {
      if (h.type === 'pit' && h.event === resolvedEvent && h.data?.team) {
        set.add(String(h.data.team).trim());
      }
    });
    return set;
  }, [history, resolvedEvent]);

  const ourMatches = useMemo(() => {
    return matches.filter(m => {
      const red = m.alliances?.red?.teams || [];
      const blue = m.alliances?.blue?.teams || [];
      return red.some(t => String(t.replace(/^frc/, '')).trim() === '4585') ||
             blue.some(t => String(t.replace(/^frc/, '')).trim() === '4585');
    });
  }, [matches]);

  const scoutedEventsInHistory = useMemo(() => {
    const set = new Set();
    history.forEach(h => { if (h.event) set.add(h.event); });
    return Array.from(set);
  }, [history]);

  const picklist = useMemo(() => {
    if (!resolvedEvent) return [];

    const uniqueTeams = new Set();
    matches.forEach(m => {
      if (m.alliances?.red?.teams) m.alliances.red.teams.forEach(t => uniqueTeams.add(String(t.replace(/^frc/, '')).trim()));
      if (m.alliances?.blue?.teams) m.alliances.blue.teams.forEach(t => uniqueTeams.add(String(t.replace(/^frc/, '')).trim()));
    });
    history.forEach(h => {
      if (h.event === resolvedEvent && h.data?.team) uniqueTeams.add(String(h.data.team).trim());
    });

    if (customOrders[resolvedEvent]) {
      customOrders[resolvedEvent].forEach(t => uniqueTeams.add(String(t).trim()));
    }

    const allTeams = Array.from(uniqueTeams);

    const teamsWithStats = allTeams.map(t => {
      const teamMatches = history.filter(h => h.type === 'match' && h.event === resolvedEvent && String(h.data.team).trim() === String(t).trim());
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

    const activeOrder = showDefaultStats ? null : ((previewAiOrder && aiRecommendedOrder.length > 0) ? aiRecommendedOrder : customOrders[resolvedEvent]);

    if (activeOrder) {
      const savedSet = new Set(activeOrder.map(val => String(val).trim()));
      const inSaved = activeOrder.map(tNum => teamsWithStats.find(t => String(t.team).trim() === String(tNum).trim())).filter(Boolean);
      const notInSaved = teamsWithStats.filter(t => !savedSet.has(String(t.team).trim())).sort((a, b) => b.hybrid - a.hybrid);
      return [...inSaved, ...notInSaved];
    } else {
      return teamsWithStats.sort((a, b) => b.hybrid - a.hybrid);
    }
  }, [resolvedEvent, history, matches, customOrders, previewAiOrder, aiRecommendedOrder, showDefaultStats]);

  const moveTeam = async (index, direction) => {
    const newIndex = direction === 'up' ? index - 1 : index + 1;
    if (newIndex < 0 || newIndex >= picklist.length) return;
    const updated = [...picklist];
    const [movedItem] = updated.splice(index, 1);
    updated.splice(newIndex, 0, movedItem);

    const newOrder = updated.map(t => String(t.team).trim());
    setCustomOrders(prev => ({ ...prev, [resolvedEvent]: newOrder }));
    await updateFirebasePicklist(newOrder, teamCategories[resolvedEvent] || {});
  };

  const toggleCategory = (team, cat) => {
    if (previewAiOrder) {
      const currentVal = aiRecommendedCategories[team] ?? (teamCategories[resolvedEvent] || {})[team];
      const nextVal = currentVal === cat ? null : cat;
      setAiRecommendedCategories(prev => ({ ...prev, [team]: nextVal }));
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
    if (!isOnline) {
      setAiError('AI picklist needs an internet connection.');
      return;
    }
    setLoadingAi(true);
    setAiError('');
    setAiSuggestions('');

    try {
      if (picklist.length === 0) throw new Error('No teams are in the current event.');
      if (!db || !firebaseConfig) throw new Error('Firebase configuration missing for background processing job.');

      const jobId = 'job_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
      const jobRef = doc(db, 'ai_jobs', jobId);

      const payloadData = picklist.map((item, index) => {
        const teamHistory = history.filter(h => h.event === resolvedEvent && String(h.data.team).trim() === String(item.team).trim());
        const pitRecords = teamHistory.filter(h => h.type === 'pit');
        const matchRecords = teamHistory.filter(h => h.type === 'match');
        const pitNotes = pitRecords.map(h => h.data.notes).filter(Boolean).join(' | ');
        const matchNotes = matchRecords.map(h => h.data.notes).filter(Boolean).join(' | ');
        const drivetrains = Array.from(new Set(pitRecords.map(h => h.data.drivetrain).filter(Boolean))).join(', ') || 'Unknown';
        const mechanisms = Array.from(new Set(pitRecords.map(h => h.data.mechanism).filter(Boolean))).join(', ') || 'Unknown';

        return `Rank #${index + 1} - Team ${item.team}: Offense: ${item.avgOff}, Defense: ${item.avgDef}, Hybrid: ${item.hybrid} | Pits: [${drivetrains}, ${mechanisms}] | Notes: ${pitNotes} | ${matchNotes}`;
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
          event: resolvedEvent,
          info: ourInfo,
          strategy: aiStrategy,
          payload: payloadData,
          rankings: rankingsSummary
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
              setAiError(data.error);
              setLoadingAi(false);
            } else if (data.report || data.recommended_order) {
              isFinished = true;
              clearTimeout(timeoutId);
              unsubscribe();

              setAiSuggestions(data.report || 'No analysis report returned.');

              const parsedPendingCats = {};
              (data.first_picks || []).forEach(t => parsedPendingCats[String(t).trim()] = 'first');
              (data.second_picks || []).forEach(t => parsedPendingCats[String(t).trim()] = 'second');
              (data.do_not_pick || []).forEach(t => parsedPendingCats[String(t).trim()] = 'dnp');

              setAiRecommendedCategories(parsedPendingCats);

              if (Array.isArray(data.recommended_order)) {
                setAiRecommendedOrder(data.recommended_order.map(val => String(val).trim()));
                setPreviewAiOrder(true);
                setShowDefaultStats(false);
              }
              setLoadingAi(false);
            }
          }
        },
        () => {
          isFinished = true;
          clearTimeout(timeoutId);
          setAiError('Permission denied reading AI results. Check Firebase Rules.');
          setLoadingAi(false);
        }
      );

      timeoutId = setTimeout(() => {
        if (!isFinished) {
          unsubscribe();
          setLoadingAi(false);
          setAiError('AI request timed out waiting for Firebase response.');
        }
      }, 15 * 60 * 1000);

    } catch (err) {
      setAiError(err.message || 'Error generating AI suggestions.');
      setLoadingAi(false);
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginError('');
    if (!loginName) return setLoginError('No user selected');

    const localKey = 'husky_scout_offline_' + loginName.toLowerCase().trim();
    const localHash = await secureHash(loginName, loginPass);

    if (!isOnline) {
      if (localStorage.getItem(localKey) === localHash) {
        setCurrentUser(loginName);
        safeSetStorage('husky_scout_current_user', loginName);
      } else setLoginError('Incorrect password');
      return;
    }

    try {
      const res = await fetch('/.netlify/functions/verify-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: loginPass })
      });
      const result = await res.json();
      if (res.ok && result.success) {
        setCurrentUser(loginName);
        safeSetStorage('husky_scout_current_user', loginName);
        safeSetStorage(localKey, localHash);
      } else setLoginError(result.error || 'Incorrect password');
    } catch (err) { setLoginError('Error verifying password'); }
  };

  const handleLogout = () => {
    localStorage.removeItem('husky_scout_current_user');
    setCurrentUser(null);
    setView('menu');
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
    const isEditing = Boolean(editingRecord);
    const recordId = isEditing ? editingRecord.id : `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const record = {
      id: recordId,
      createdAt: isEditing ? getRecordTimestamp(editingRecord) : Date.now(),
      type,
      scouter: isEditing ? (editingRecord.scouter || currentUser) : currentUser,
      event: isEditing ? (editingRecord.event || resolvedEvent) : resolvedEvent,
      data: { ...data, team: String(data.team).trim() },
      timestamp: new Date().toLocaleTimeString(),
      isTest: isEditing ? Boolean(editingRecord.isTest) : appMode === 'test',
      dateString: isEditing ? (editingRecord.dateString || todayStr) : todayStr,
      synced: false,
      ...(isEditing && editingRecord.firestoreId ? { firestoreId: editingRecord.firestoreId } : {})
    };

    const updated = isEditing
      ? history.map(h => String(h.id) === String(recordId) ? record : h)
      : [...history, record];

    setHistory(updated);
    safeSetStorage('husky_scout_history', updated);

    if (db && isOnline) {
      try {
        const { synced, firestoreId, ...toUpload } = record;
        const docId = firestoreId || String(record.id);
        await setDoc(doc(db, 'scouting_data', docId), toUpload);
        const syncedList = updated.map(item => String(item.id) === String(record.id) ? { ...item, synced: true, firestoreId: docId } : item);
        setHistory(syncedList);
        safeSetStorage('husky_scout_history', syncedList);
      } catch (e) { console.error(e); }
    }

    if (isEditing) {
      setEditingRecord(null);
      setMatchData({ ...emptyMatch });
      setPitData({ ...emptyPit });
      setManualPitTeam(false);
      setView('history');
    } else {
      if (type === 'match') setMatchData({ ...emptyMatch, match: String((parseInt(data.match, 10) || 0) + 1) });
      if (type === 'pit') {
        setPitData({ ...emptyPit });
        setManualPitTeam(false);
      }
      setView('menu');
    }
  };

  const deleteRecord = async (record) => {
    const updated = history.filter(h => String(h.id) !== String(record.id));
    setHistory(updated);
    safeSetStorage('husky_scout_history', updated);
    setConfirmDeleteId(null);

    if (db && isOnline) {
      try {
        const docId = record.firestoreId || String(record.id);
        await deleteDoc(doc(db, 'scouting_data', docId));
      } catch (e) { console.error(e); }
    }
  };

  const startEditRecord = (record) => {
    setEditingRecord(record);
    setConfirmDeleteId(null);
    if (record.type === 'match') {
      setMatchData({
        match: record.data.match || '',
        team: String(record.data.team || '').trim(),
        autoPieces: record.data.autoPieces ?? 0,
        teleopPieces: record.data.teleopPieces ?? 0,
        climb: Boolean(record.data.climb),
        defenseQuality: record.data.defenseQuality ?? 0,
        defenseFouls: record.data.defenseFouls ?? 0,
        notes: record.data.notes || ''
      });
      setView('match');
    } else if (record.type === 'pit') {
      const teamStr = String(record.data.team || '').trim();
      setManualPitTeam(eventTeams.length > 0 && !eventTeams.includes(teamStr));
      setPitData({
        team: teamStr,
        drivetrain: record.data.drivetrain || 'Swerve',
        mechanism: record.data.mechanism || 'None',
        notes: record.data.notes || '',
        photos: Array.isArray(record.data.photos) ? record.data.photos : []
      });
      setView('pit');
    }
  };

  const cancelForm = () => {
    if (editingRecord) {
      setEditingRecord(null);
      setMatchData({ ...emptyMatch });
      setPitData({ ...emptyPit });
      setManualPitTeam(false);
      setView('history');
    } else {
      setView('menu');
    }
  };

  if (!currentUser) {
    return (
      <div style={styles.container}>
        <div style={{ maxWidth: '400px', margin: '40px auto', ...styles.card, textAlign: 'center' }}>
          <h1 style={{ fontSize: '24px', fontWeight: '900', margin: '0 0 20px 0' }}>HUSKY<span style={{ color: theme.green }}>SCOUT</span></h1>
          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
            <div>
              <label style={{ fontSize: '10px', color: theme.muted, display: 'block', textAlign: 'left', marginBottom: '5px' }}>SCOUTER NAME</label>
              {CONFIG.APPROVED_NAMES.length > 0 ? (
                <select style={styles.input} value={loginName} onChange={(e) => setLoginName(e.target.value)}>
                  {CONFIG.APPROVED_NAMES.map(name => <option key={name} value={name}>{name}</option>)}
                </select>
              ) : (
                <input type="text" style={styles.input} placeholder="Scouter Name" value={loginName} onChange={(e) => setLoginName(e.target.value)} required />
              )}
            </div>
            <div>
              <label style={{ fontSize: '10px', color: theme.muted, display: 'block', textAlign: 'left', marginBottom: '5px' }}>PASSWORD</label>
              <input type="password" style={styles.input} value={loginPass} onChange={(e) => setLoginPass(e.target.value)} required />
            </div>
            {loginError && <span style={{ color: '#ef4444', fontSize: '12px', fontWeight: 'bold' }}>{loginError}</span>}
            <button type="submit" style={styles.btn}>Log In</button>
          </form>
          <div style={{ marginTop: '15px', fontSize: '12px', fontWeight: 'bold', color: isOnline ? theme.green : '#F59E0B' }}>
            {isOnline ? 'Online Mode' : 'Offline Mode'}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={styles.container}>
      <header style={{ textAlign: 'center', marginBottom: '20px' }}>
        <h1 style={{ fontSize: '24px', fontWeight: '900', margin: 0 }}>HUSKY<span style={{ color: theme.green }}>SCOUT</span></h1>
        <p style={{ margin: '5px 0 0 0', fontSize: '12px', color: theme.muted }}>
          Active: {currentUser} | <span onClick={handleLogout} style={{ color: '#EF4444', cursor: 'pointer', textDecoration: 'underline' }}>Logout</span>
        </p>
        <div style={{ marginTop: '8px', fontSize: '12px', fontWeight: 'bold', color: isOnline ? theme.green : '#F59E0B' }}>
          {isOnline ? 'ONLINE MODE' : 'OFFLINE MODE'}
        </div>
      </header>

      <main style={{ maxWidth: '500px', margin: '0 auto' }}>
        {unsyncedCount > 0 && (
          <div style={{ ...styles.card, border: '1px solid #F59E0B', textAlign: 'center', padding: '12px', marginBottom: '16px' }}>
            <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#F59E0B' }}>{unsyncedCount} DATA SAVED ON DEVICE</span>
            {isOnline && db && (
              <button onClick={pushUnsyncedDataAndClearTest} style={{ ...styles.btn, marginTop: '8px', padding: '10px', fontSize: '12px', backgroundColor: '#F59E0B', color: 'black' }}>
                SYNC DATA NOW
              </button>
            )}
          </div>
        )}

        {view === 'menu' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
            <div style={styles.card}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                <label style={{ fontSize: '10px', color: theme.green, fontWeight: '800' }}>ACTIVE EVENT</label>
                <label style={{ fontSize: '10px', color: theme.muted, display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer' }}>
                  <input type="checkbox" checked={manualEventMode} onChange={e => { setManualEventMode(e.target.checked); setSelectedEvent(''); setDebouncedEvent(''); }} style={{ accentColor: theme.green }} />
                  Manual
                </label>
              </div>

              {manualEventMode ? (
                <input style={styles.input} placeholder="Event Code (e.g. 2026utwv)" value={selectedEvent} onChange={e => setSelectedEvent(e.target.value)} />
              ) : (
                <input style={{ ...styles.input, backgroundColor: '#0F172A', color: theme.muted, cursor: 'not-allowed', border: `1px solid ${theme.border}` }} value={activeEventDetails ? activeEventDetails.name : (selectedEvent || 'No active event detected')} readOnly />
              )}
              <div style={{ marginTop: '10px', fontSize: '12px', fontWeight: 'bold', textAlign: 'center' }}>
                {appMode === 'test' && <span style={{ color: '#F59E0B' }}>TEST MODE (Data auto-deletes)</span>}
                {appMode === 'preevent' && <span style={{ color: '#3B82F6' }}>PRE-EVENT MODE (Pit scout only)</span>}
                {appMode === 'active' && <span style={{ color: theme.green }}>EVENT ACTIVE</span>}
              </div>
            </div>

            <button onClick={() => { if (appMode !== 'preevent') { setEditingRecord(null); setView('match'); } }} disabled={appMode === 'preevent'} style={{ ...styles.btn, backgroundColor: appMode === 'preevent' ? '#334155' : theme.green, color: appMode === 'preevent' ? theme.muted : '#052e16', cursor: appMode === 'preevent' ? 'not-allowed' : 'pointer' }}>
              {appMode === 'preevent' ? 'MATCH SCOUTING (LOCKED)' : 'MATCH SCOUTING'}
            </button>
            <button onClick={() => { setEditingRecord(null); setManualPitTeam(false); setView('pit'); }} style={{ ...styles.btn, backgroundColor: '#3B82F6', color: 'white' }}>PIT SCOUTING</button>
            <button onClick={() => { if (appMode !== 'preevent') setView('picklist'); }} disabled={appMode === 'preevent'} style={{ ...styles.btn, backgroundColor: appMode === 'preevent' ? '#334155' : '#8B5CF6', color: appMode === 'preevent' ? theme.muted : 'white', cursor: appMode === 'preevent' ? 'not-allowed' : 'pointer' }}>
              {appMode === 'preevent' ? 'ALLIANCE PICKLIST (LOCKED)' : 'ALLIANCE PICKLIST'}
            </button>
            <button onClick={() => setView('ourMatches')} style={{ ...styles.btn, backgroundColor: '#EC4899', color: 'white' }}>OUR MATCHES (4585)</button>
            <button onClick={() => setView('history')} style={styles.btnOutline}>VIEW ARCHIVE ({scoutedEventsInHistory.length} Events)</button>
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
                <div style={{ marginBottom: '15px' }}>
                  <label style={{ fontSize: '10px', color: theme.muted, display: 'block', marginBottom: '4px' }}>ASSIGNED STATION</label>
                  <select style={styles.input} value={stationSlot} onChange={e => setStationSlot(e.target.value)}>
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
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '15px' }}>
                <div>
                  <label style={{ fontSize: '10px', color: theme.muted }}>MATCH #</label>
                  <input type="number" style={styles.input} value={matchData.match} onChange={e => setMatchData({ ...matchData, match: e.target.value })} required />
                </div>
                <div>
                  <label style={{ fontSize: '10px', color: theme.muted }}>TEAM #</label>
                  {teamsInMatch.length > 0 ? (
                    <select style={styles.input} value={matchData.team} onChange={e => setMatchData({ ...matchData, team: String(e.target.value).trim() })} required>
                      <option value="" disabled>Select Team...</option>
                      <optgroup label="Red Alliance" style={{ color: '#EF4444' }}>{teamsInMatch.filter(t => t.alliance === 'red').map(t => <option key={t.team} value={t.team} style={{ color: 'white' }}>{t.label}: {t.team}</option>)}</optgroup>
                      <optgroup label="Blue Alliance" style={{ color: '#3B82F6' }}>{teamsInMatch.filter(t => t.alliance === 'blue').map(t => <option key={t.team} value={t.team} style={{ color: 'white' }}>{t.label}: {t.team}</option>)}</optgroup>
                    </select>
                  ) : (
                    <input type="number" style={styles.input} placeholder="Type team #" value={matchData.team} onChange={e => setMatchData({ ...matchData, team: String(e.target.value).trim() })} required />
                  )}
                </div>
              </div>
              <Counter label="Auto Pieces" value={matchData.autoPieces} onUpdate={v => setMatchData({ ...matchData, autoPieces: v })} />
              <Counter label="Teleop Pieces" value={matchData.teleopPieces} onUpdate={v => setMatchData({ ...matchData, teleopPieces: v })} />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '15px', marginBottom: '15px' }}>
                <span style={{ fontSize: '14px', fontWeight: '700' }}>Climb Successful?</span>
                <input type="checkbox" checked={matchData.climb} onChange={e => setMatchData({ ...matchData, climb: e.target.checked })} style={{ width: '24px', height: '24px', accentColor: theme.green }} />
              </div>
              <div style={{ marginBottom: '15px' }}>
                <label style={{ fontSize: '10px', color: theme.muted }}>DEFENSE QUALITY</label>
                <div style={{ display: 'flex', gap: '4px', marginTop: '5px' }}>
                  {[0, 1, 2, 3, 4, 5].map(q => <button key={q} type="button" onClick={() => setMatchData({ ...matchData, defenseQuality: q })} style={styles.pickerBtn(matchData.defenseQuality === q)}>{q === 0 ? 'None' : q}</button>)}
                </div>
              </div>
              <Counter label="Defense Fouls" value={matchData.defenseFouls} onUpdate={v => setMatchData({ ...matchData, defenseFouls: v })} />
              <div style={{ margin: '15px 0', padding: '12px', borderRadius: '10px', backgroundColor: '#0F172A', display: 'flex', justifyContent: 'space-between', alignItems: 'center', border: `1px solid ${theme.border}` }}>
                <span style={{ fontSize: '14px', fontWeight: '700', color: theme.muted }}>Est. Match Points</span>
                <span style={{ fontSize: '18px', fontWeight: '900', color: theme.green }}>{calculateScore(matchData.autoPieces, matchData.teleopPieces, matchData.climb)}</span>
              </div>
              <textarea style={{ ...styles.input, height: '60px', resize: 'none' }} placeholder="Match notes..." value={matchData.notes} onChange={e => setMatchData({ ...matchData, notes: e.target.value })} />
            </div>
            <button type="submit" style={styles.btn}>{editingRecord ? 'SAVE CHANGES' : 'SUBMIT'}</button>
          </form>
        )}

        {view === 'pit' && (
          <form onSubmit={e => { e.preventDefault(); saveToHistory('pit', pitData); }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '10px' }}>
              <button type="button" onClick={cancelForm} style={{ background: 'none', border: 'none', color: theme.muted, cursor: 'pointer' }}>← {editingRecord ? 'Cancel Edit' : 'Back'}</button>
              <span style={{ fontWeight: 'bold', color: '#3B82F6' }}>{editingRecord ? 'EDIT PIT RECORD' : 'PIT SCOUTING'}</span>
            </div>
            <div style={styles.card}>
              <div style={{ marginBottom: '15px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '5px' }}>
                  <label style={{ fontSize: '10px', color: theme.muted }}>
                    TEAM # {eventTeams.length > 0 && `(${eventTeams.filter(t => pitScoutedTeams.has(t)).length}/${eventTeams.length} scouted)`}
                  </label>
                  {eventTeams.length > 0 && (
                    <label style={{ fontSize: '10px', color: theme.muted, display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer' }}>
                      <input type="checkbox" checked={manualPitTeam} onChange={e => { setManualPitTeam(e.target.checked); setPitData(prev => ({ ...prev, team: '' })); }} style={{ accentColor: '#3B82F6' }} />
                      Manual #
                    </label>
                  )}
                </div>
                {eventTeams.length > 0 && !manualPitTeam ? (
                  <select style={styles.input} value={pitData.team} onChange={e => setPitData({ ...pitData, team: String(e.target.value).trim() })} required>
                    <option value="" disabled>Select Team...</option>
                    {eventTeams.map(t => (
                      <option key={t} value={t}>
                        Team {t} {pitScoutedTeams.has(t) ? '✓ (Scouted)' : ''}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input type="number" style={styles.input} placeholder="Type team #" value={pitData.team} onChange={e => setPitData({ ...pitData, team: String(e.target.value).trim() })} required />
                )}
              </div>
              <div style={{ marginBottom: '15px' }}>
                <label style={{ fontSize: '10px', color: theme.muted }}>DRIVETRAIN</label>
                <div style={{ display: 'flex', gap: '5px', marginTop: '5px' }}>
                  {['Swerve', 'Tank', 'Mecanum'].map(opt => <button key={opt} type="button" onClick={() => setPitData({ ...pitData, drivetrain: opt })} style={styles.pickerBtn(pitData.drivetrain === opt)}>{opt}</button>)}
                </div>
              </div>
              <div style={{ marginBottom: '15px' }}>
                <label style={{ fontSize: '10px', color: theme.muted }}>PRIMARY MECHANISM</label>
                <div style={{ display: 'flex', gap: '5px', marginTop: '5px' }}>
                  {['Elevator', 'Arm', 'Shooter', 'None'].map(opt => <button key={opt} type="button" onClick={() => setPitData({ ...pitData, mechanism: opt })} style={styles.pickerBtn(pitData.mechanism === opt)}>{opt}</button>)}
                </div>
              </div>
              <div style={{ marginBottom: '15px' }}>
                <label style={{ fontSize: '10px', color: theme.muted, display: 'block', marginBottom: '8px' }}>PHOTOS (MAX 3)</label>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {(pitData.photos || []).map((photo, index) => (
                    <div key={index} style={{ position: 'relative', width: '80px', height: '80px', borderRadius: '8px', border: `1px solid ${theme.border}`, overflow: 'hidden' }}>
                      <img src={photo} alt={`pit-${index}`} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      <button type="button" onClick={() => removePhoto(index)} style={{ position: 'absolute', top: '2px', right: '2px', backgroundColor: '#EF4444', color: 'white', border: 'none', borderRadius: '50%', width: '18px', height: '18px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', fontSize: '10px', fontWeight: 'bold' }}>×</button>
                    </div>
                  ))}
                  {(pitData.photos || []).length < 3 && (
                    <label style={{ width: '80px', height: '80px', borderRadius: '8px', border: `2px dashed ${theme.border}`, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', backgroundColor: '#0F172A' }}>
                      <span style={{ fontSize: '18px', color: theme.muted }}>+</span><span style={{ fontSize: '9px', color: theme.muted }}>Add Image</span>
                      <input type="file" accept="image/*" capture="environment" onChange={handlePhotoUpload} style={{ display: 'none' }} multiple />
                    </label>
                  )}
                </div>
              </div>
              <textarea style={{ ...styles.input, height: '80px', resize: 'none' }} placeholder="Specs, weight, auto capabilities..." value={pitData.notes} onChange={e => setPitData({ ...pitData, notes: e.target.value })} />
            </div>
            <button type="submit" style={{ ...styles.btn, backgroundColor: '#3B82F6', color: 'white' }}>{editingRecord ? 'SAVE CHANGES' : 'SUBMIT'}</button>
          </form>
        )}

        {view === 'picklist' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '15px' }}>
              <button onClick={() => setView('menu')} style={{ background: 'none', border: 'none', color: theme.muted, cursor: 'pointer' }}>← Back</button>
              <span style={{ fontWeight: 'bold', color: '#8B5CF6' }}>ALLIANCE PICKLIST</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '12px' }}>
              <span style={{ fontSize: '11px', color: theme.muted }}>{showDefaultStats ? 'SHOWING DEFAULT STATS' : 'CUSTOM DRAG & DROP ORDER'}</span>
              <button onClick={() => setShowDefaultStats(!showDefaultStats)} style={{ background: 'none', border: 'none', color: '#ef4444', fontSize: '11px', cursor: 'pointer', fontWeight: 'bold' }}>
                {showDefaultStats ? 'View Custom Order' : 'View Default Stats'}
              </button>
            </div>

            {previewAiOrder && (aiRecommendedOrder.length > 0 || Object.keys(aiRecommendedCategories).length > 0) && (
              <div style={{ ...styles.card, border: `1px solid #F59E0B`, padding: '12px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                <div><span style={{ fontSize: '13px', fontWeight: 'bold', color: '#F59E0B', display: 'block' }}>PREVIEWING SUGGESTED AI PICKS</span><span style={{ fontSize: '11px', color: theme.muted }}>Review recommendations below. Click Approve to save.</span></div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button onClick={() => {
                    const newOrder = aiRecommendedOrder;
                    const newCats = { ...(teamCategories[resolvedEvent] || {}), ...aiRecommendedCategories };
                    setCustomOrders(prev => ({ ...prev, [resolvedEvent]: newOrder }));
                    setTeamCategories(prev => ({ ...prev, [resolvedEvent]: newCats }));
                    updateFirebasePicklist(newOrder, newCats);
                    setPreviewAiOrder(false);
                  }} style={{ padding: '8px 12px', borderRadius: '8px', border: 'none', backgroundColor: theme.green, color: '#052e16', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer' }}>Approve</button>
                  <button onClick={() => { setPreviewAiOrder(false); setAiRecommendedOrder([]); setAiRecommendedCategories({}); }} style={{ padding: '8px 12px', borderRadius: '8px', border: `1px solid ${theme.border}`, backgroundColor: 'transparent', color: 'white', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer' }}>Discard</button>
                </div>
              </div>
            )}

            {picklist.length === 0 ? (
              <div style={{ ...styles.card, textAlign: 'center', color: theme.muted }}>No teams found. Enter match schedule or scout to populate.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {picklist.map((item, index) => {
                  const isExpanded = expandedTeam === item.team;
                  const teamHistory = history.filter(h => h.event === resolvedEvent && String(h.data.team).trim() === String(item.team).trim());
                  const pits = teamHistory.filter(h => h.type === 'pit');
                  const matchesFiltered = teamHistory.filter(h => h.type === 'match');
                  const teamOpr = oprs[item.team] !== undefined ? oprs[item.team] : 'N/A';
                  const tbaRankData = rankings.find(r => String(r.team_key).replace('frc', '') === String(item.team));
                  const tbaRank = tbaRankData ? tbaRankData.rank : 'N/A';
                  const eventCats = teamCategories[resolvedEvent] || {};
                  const myCat = previewAiOrder ? (aiRecommendedCategories[item.team] !== undefined ? aiRecommendedCategories[item.team] : eventCats[item.team]) : eventCats[item.team];

                  let cardStyle = { ...styles.card, margin: 0, padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: '4px' };
                  if (myCat === 'first') cardStyle.borderLeft = `5px solid ${theme.green}`;
                  else if (myCat === 'second') cardStyle.borderLeft = `5px solid ${theme.yellow}`;
                  else if (myCat === 'dnp') { cardStyle.borderLeft = `5px solid ${theme.red}`; cardStyle.backgroundColor = '#1F1111'; }

                  return (
                    <div key={item.team} style={cardStyle}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                        <div onClick={() => setExpandedTeam(isExpanded ? null : item.team)} style={{ display: 'flex', alignItems: 'flex-start', gap: '15px', cursor: 'pointer', flex: 1 }}>
                          <span style={{ fontSize: '16px', fontWeight: '900', color: theme.green, minWidth: '24px', marginTop: '2px' }}>#{index + 1}</span>
                          <div>
                            <span style={{ fontSize: '16px', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '6px' }}>Team {item.team}<span style={{ fontSize: '10px', color: theme.muted, fontWeight: 'normal' }}>{isExpanded ? '▲ hide details' : '▼ show details'}</span></span>
                            <div style={{ fontSize: '11px', color: theme.muted, marginTop: '2px' }}>Off Avg: {item.avgOff} | Def Avg: {item.avgDef} | Hybrid: {item.hybrid}</div>
                            <div style={{ fontSize: '11px', color: '#3B82F6', marginTop: '2px', fontWeight: '600' }}>TBA Rank: {tbaRank} {tbaRankData && `(${tbaRankData.record.wins}-${tbaRankData.record.losses})`} | OPR: {teamOpr}</div>
                            <div style={{ display: 'flex', gap: '6px', marginTop: '8px' }}>
                              <button onClick={(e) => { e.stopPropagation(); toggleCategory(item.team, 'first'); }} style={{ fontSize: '9px', fontWeight: 'bold', padding: '3px 6px', borderRadius: '4px', backgroundColor: myCat === 'first' ? theme.green : 'transparent', color: myCat === 'first' ? '#000' : theme.green, border: `1px solid ${theme.green}`, cursor: 'pointer' }}>1st Pick</button>
                              <button onClick={(e) => { e.stopPropagation(); toggleCategory(item.team, 'second'); }} style={{ fontSize: '9px', fontWeight: 'bold', padding: '3px 6px', borderRadius: '4px', backgroundColor: myCat === 'second' ? theme.yellow : 'transparent', color: myCat === 'second' ? '#000' : theme.yellow, border: `1px solid ${theme.yellow}`, cursor: 'pointer' }}>2nd Pick</button>
                              <button onClick={(e) => { e.stopPropagation(); toggleCategory(item.team, 'dnp'); }} style={{ fontSize: '9px', fontWeight: 'bold', padding: '3px 6px', borderRadius: '4px', backgroundColor: myCat === 'dnp' ? theme.red : 'transparent', color: myCat === 'dnp' ? '#fff' : theme.red, border: `1px solid ${theme.red}`, cursor: 'pointer' }}>DNP</button>
                            </div>
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: '6px' }}>
                          <button type="button" disabled={index === 0 || previewAiOrder || showDefaultStats} onClick={(e) => { e.stopPropagation(); moveTeam(index, 'up'); }} style={{ width: '32px', height: '32px', borderRadius: '6px', border: `1px solid ${theme.border}`, backgroundColor: '#1E293B', color: (index === 0 || previewAiOrder || showDefaultStats) ? theme.border : 'white', fontWeight: 'bold', cursor: (index === 0 || previewAiOrder || showDefaultStats) ? 'not-allowed' : 'pointer' }}>▲</button>
                          <button type="button" disabled={index === picklist.length - 1 || previewAiOrder || showDefaultStats} onClick={(e) => { e.stopPropagation(); moveTeam(index, 'down'); }} style={{ width: '32px', height: '32px', borderRadius: '6px', border: `1px solid ${theme.border}`, backgroundColor: '#1E293B', color: (index === picklist.length - 1 || previewAiOrder || showDefaultStats) ? theme.border : 'white', fontWeight: 'bold', cursor: (index === picklist.length - 1 || previewAiOrder || showDefaultStats) ? 'not-allowed' : 'pointer' }}>▼</button>
                        </div>
                      </div>
                      {isExpanded && (
                        <div style={{ borderTop: `1px solid ${theme.border}`, paddingTop: '12px', marginTop: '8px' }}>
                          {pits.length > 0 ? (
                            <div style={{ marginBottom: '12px' }}>
                              <h4 style={{ margin: '0 0 6px 0', fontSize: '11px', color: '#3B82F6', fontWeight: '900' }}>PIT DATA</h4>
                              {pits.map(p => (
                                <div key={p.id} style={{ fontSize: '12px', backgroundColor: '#0F172A', padding: '10px', borderRadius: '8px', border: `1px solid ${theme.border}`, marginBottom: '6px' }}>
                                  <div style={{ color: theme.muted, fontSize: '10px', marginBottom: '4px' }}>Scouted by: {p.scouter || 'Unknown'}</div>
                                  <div>Drivetrain: {p.data.drivetrain} | Mechanism: {p.data.mechanism}</div>
                                  {p.data.notes && <div style={{ fontStyle: 'italic', color: theme.muted, marginTop: '4px' }}>"{p.data.notes}"</div>}
                                  {p.data.photos && p.data.photos.length > 0 && <div style={{ display: 'flex', gap: '6px', marginTop: '8px', flexWrap: 'wrap' }}>{p.data.photos.map((pht, idx) => <img key={idx} src={pht} alt="pit-img" style={{ width: '60px', height: '60px', borderRadius: '6px', objectFit: 'cover', border: `1px solid ${theme.border}` }} />)}</div>}
                                </div>
                              ))}
                            </div>
                          ) : <div style={{ fontSize: '11px', color: theme.muted, marginBottom: '12px', fontStyle: 'italic' }}>No pit data.</div>}
                          {matchesFiltered.length > 0 ? (
                            <div>
                              <h4 style={{ margin: '0 0 6px 0', fontSize: '11px', color: theme.green, fontWeight: '900' }}>MATCH HISTORY ({matchesFiltered.length})</h4>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                {matchesFiltered.map(m => (
                                  <div key={m.id} style={{ fontSize: '12px', backgroundColor: '#0F172A', padding: '10px', borderRadius: '8px', border: `1px solid ${theme.border}` }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 'bold' }}><span>QM {m.data.match}</span><span style={{ color: theme.green }}>Score: {calculateScore(m.data.autoPieces, m.data.teleopPieces, m.data.climb)} pts</span></div>
                                    <div style={{ color: theme.muted, fontSize: '10px', marginBottom: '4px' }}>Scouted by: {m.scouter || 'Unknown'}</div>
                                    <div style={{ marginTop: '2px' }}>Auto: {m.data.autoPieces} | Teleop: {m.data.teleopPieces} | Climb: {m.data.climb ? 'Yes' : 'No'}</div>
                                    <div>Def Quality: {m.data.defenseQuality} | Fouls: {m.data.defenseFouls}</div>
                                    {m.data.notes && <div style={{ fontStyle: 'italic', color: theme.muted, marginTop: '4px' }}>"{m.data.notes}"</div>}
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : <div style={{ fontSize: '11px', color: theme.muted, fontStyle: 'italic' }}>No match data.</div>}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            <div style={{ ...styles.card, marginTop: '20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}><span style={{ fontSize: '14px', fontWeight: '800', color: '#8B5CF6' }}>AI Strategy</span></div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '15px' }}>
                <div>
                  <label style={{ fontSize: '10px', color: theme.muted }}>Strategy</label>
                  <select style={{ ...styles.input, marginTop: '5px' }} value={aiStrategy} onChange={e => setAiStrategy(e.target.value)}>
                    <option value="balanced">Balanced</option><option value="offense">Offense</option><option value="defense">Defense</option>
                  </select>
                </div>
                <div><label style={{ fontSize: '10px', color: theme.muted }}>Info</label><textarea style={{ ...styles.input, height: '60px', resize: 'none' }} value={ourInfo} onChange={e => setOurInfo(e.target.value)} /></div>
              </div>
              <button onClick={runRemoteAiAnalysis} disabled={loadingAi} style={{ ...styles.btn, backgroundColor: '#8B5CF6', color: 'white' }}>{loadingAi ? 'Loading' : 'Generate Suggestions'}</button>
              {aiError && <div style={{ color: '#EF4444', fontSize: '12px', marginTop: '10px', fontWeight: 'bold' }}>{aiError}</div>}
              {aiSuggestions && (
                <div style={{ marginTop: '15px', padding: '12px', backgroundColor: '#0F172A', borderRadius: '10px', border: `1px solid ${theme.border}`, maxHeight: '300px', overflowY: 'auto' }}>
                  <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'sans-serif', fontSize: '12px', color: theme.text, margin: 0, lineHeight: '1.5' }}>{aiSuggestions}</pre>
                </div>
              )}
            </div>
          </div>
        )}

        {view === 'ourMatches' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '15px' }}>
              <button onClick={() => setView('menu')} style={{ background: 'none', border: 'none', color: theme.muted, cursor: 'pointer' }}>← Back</button><span style={{ fontWeight: 'bold', color: '#EC4899' }}>4585 MATCHES</span>
            </div>
            {ourMatches.length === 0 ? (
              <div style={{ ...styles.card, textAlign: 'center', color: theme.muted }}>No matches loaded.</div>
            ) : (
              ourMatches.map(m => {
                const isRed = m.alliances.red.teams.some(t => String(t.replace(/^frc/, '')).trim() === '4585');
                return (
                  <div key={m.match_number} style={{ ...styles.card, borderLeft: `4px solid ${isRed ? '#EF4444' : '#3B82F6'}` }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}><span style={{ fontWeight: 'bold' }}>Match QM {m.match_number}</span><span style={{ fontSize: '12px', color: isRed ? '#EF4444' : '#3B82F6', fontWeight: 'bold' }}>{isRed ? 'RED ALLIANCE' : 'BLUE ALLIANCE'}</span></div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                      <div style={{ padding: '6px', borderRadius: '6px', backgroundColor: '#EF44441F', border: '1px solid #EF44443F' }}>
                        <div style={{ fontSize: '10px', color: '#EF4444', fontWeight: 'bold', marginBottom: '4px' }}>RED</div>
                        {m.alliances.red.teams.map(t => { const num = String(t.replace(/^frc/, '')).trim(); return <div key={t} style={{ fontSize: '13px', fontWeight: num === '4585' ? 'bold' : 'normal', color: num === '4585' ? theme.green : 'white' }}>Team {num} {num === '4585' && '★'}</div>; })}
                      </div>
                      <div style={{ padding: '6px', borderRadius: '6px', backgroundColor: '#3B82F61F', border: '1px solid #3B82F63F' }}>
                        <div style={{ fontSize: '10px', color: '#3B82F6', fontWeight: 'bold', marginBottom: '4px' }}>BLUE</div>
                        {m.alliances.blue.teams.map(t => { const num = String(t.replace(/^frc/, '')).trim(); return <div key={t} style={{ fontSize: '13px', fontWeight: num === '4585' ? 'bold' : 'normal', color: num === '4585' ? theme.green : 'white' }}>Team {num} {num === '4585' && '★'}</div>; })}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {view === 'history' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '15px' }}><button onClick={() => { setConfirmDeleteId(null); setView('menu'); }} style={{ background: 'none', border: 'none', color: theme.muted, cursor: 'pointer' }}>← Back</button><span style={{ fontWeight: 'bold', color: theme.green }}>ARCHIVE</span></div>
            {scoutedEventsInHistory.length === 0 ? <div style={{ ...styles.card, textAlign: 'center', color: theme.muted }}>No records yet.</div> : scoutedEventsInHistory.map(eventKey => {
              const eventName = eventKey === 'test_event' ? 'TEST MODE' : (events.find(e => e.key === eventKey)?.name || eventKey.toUpperCase());
              const eventRecords = history.filter(h => h.event === eventKey);
              const matchRecords = eventRecords.filter(h => h.type === 'match');
              const pitRecords = eventRecords.filter(h => h.type === 'pit');
              return (
                <div key={eventKey} style={{ ...styles.card, marginBottom: '20px' }}>
                  <h2 style={{ fontSize: '18px', color: theme.green, margin: '0 0 15px 0', borderBottom: `1px solid ${theme.border}`, paddingBottom: '8px' }}>{eventName}</h2>
                  <div style={{ marginBottom: '20px' }}>
                    <h3 style={{ fontSize: '14px', color: '#3B82F6', margin: '0 0 10px 0', fontWeight: '900' }}>PIT SCOUTING</h3>
                    {pitRecords.length === 0 ? <div style={{ fontSize: '12px', color: theme.muted, fontStyle: 'italic' }}>No pit records.</div> : <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      {pitRecords.map(record => (
                        <div key={record.id} style={{ padding: '12px', borderRadius: '10px', backgroundColor: '#0F172A', border: `1px solid ${theme.border}` }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: theme.muted }}><span style={{ fontWeight: 'bold', color: '#3B82F6' }}>Team {record.data.team}</span><span>{record.timestamp}</span></div>
                          <div style={{ fontSize: '10px', color: theme.muted, fontStyle: 'italic', marginBottom: '4px' }}>Scouted by: {record.scouter || 'Unknown'}</div>
                          <div style={{ marginTop: '6px', fontSize: '13px' }}>
                            <div>Drivetrain: {record.data.drivetrain} | Mechanism: {record.data.mechanism}</div>
                            {record.data.notes && <div style={{ color: theme.muted, marginTop: '4px', fontStyle: 'italic' }}>"{record.data.notes}"</div>}
                            {record.data.photos && record.data.photos.length > 0 && (
                              <div style={{ display: 'flex', gap: '6px', marginTop: '8px', flexWrap: 'wrap' }}>
                                {record.data.photos.map((pht, idx) => <img key={idx} src={pht} alt="pit-img" style={{ width: '50px', height: '50px', borderRadius: '6px', objectFit: 'cover', border: `1px solid ${theme.border}` }} />)}
                              </div>
                            )}
                          </div>
                          <div style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
                            <button type="button" onClick={() => startEditRecord(record)} style={{ padding: '5px 10px', borderRadius: '6px', border: `1px solid #3B82F6`, backgroundColor: 'transparent', color: '#3B82F6', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}>Edit</button>
                            {confirmDeleteId === record.id ? (
                              <>
                                <button type="button" onClick={() => deleteRecord(record)} style={{ padding: '5px 10px', borderRadius: '6px', border: 'none', backgroundColor: theme.red, color: 'white', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}>Confirm Delete</button>
                                <button type="button" onClick={() => setConfirmDeleteId(null)} style={{ padding: '5px 10px', borderRadius: '6px', border: `1px solid ${theme.border}`, backgroundColor: 'transparent', color: theme.muted, fontSize: '11px', cursor: 'pointer' }}>Cancel</button>
                              </>
                            ) : (
                              <button type="button" onClick={() => setConfirmDeleteId(record.id)} style={{ padding: '5px 10px', borderRadius: '6px', border: `1px solid ${theme.red}`, backgroundColor: 'transparent', color: theme.red, fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}>Delete</button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>}
                  </div>
                  <div>
                    <h3 style={{ fontSize: '14px', color: theme.green, margin: '0 0 10px 0', fontWeight: '900' }}>MATCH SCOUTING</h3>
                    {matchRecords.length === 0 ? <div style={{ fontSize: '12px', color: theme.muted, fontStyle: 'italic' }}>No match records.</div> : <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      {matchRecords.map(record => (
                        <div key={record.id} style={{ padding: '12px', borderRadius: '10px', backgroundColor: '#0F172A', border: `1px solid ${theme.border}` }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: theme.muted }}><span style={{ fontWeight: 'bold', color: theme.green }}>Match {record.data.match} | Team {record.data.team}</span><span>{record.timestamp}</span></div>
                          <div style={{ fontSize: '10px', color: theme.muted, fontStyle: 'italic', marginBottom: '4px' }}>Scouted by: {record.scouter || 'Unknown'}</div>
                          <div style={{ marginTop: '6px', fontSize: '13px' }}>
                            <div>Auto: {record.data.autoPieces} | Teleop: {record.data.teleopPieces} | Climb: {record.data.climb ? 'Yes' : 'No'}</div>
                            <div>Defense Quality: {record.data.defenseQuality} (Fouls: {record.data.defenseFouls})</div>
                            <div style={{ fontWeight: 'bold', color: theme.green, marginTop: '4px' }}>Est. Score: {calculateScore(record.data.autoPieces, record.data.teleopPieces, record.data.climb)} pts</div>
                            {record.data.notes && <div style={{ color: theme.muted, marginTop: '4px', fontStyle: 'italic' }}>"{record.data.notes}"</div>}
                          </div>
                          <div style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
                            <button type="button" onClick={() => startEditRecord(record)} style={{ padding: '5px 10px', borderRadius: '6px', border: `1px solid ${theme.green}`, backgroundColor: 'transparent', color: theme.green, fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}>Edit</button>
                            {confirmDeleteId === record.id ? (
                              <>
                                <button type="button" onClick={() => deleteRecord(record)} style={{ padding: '5px 10px', borderRadius: '6px', border: 'none', backgroundColor: theme.red, color: 'white', fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}>Confirm Delete</button>
                                <button type="button" onClick={() => setConfirmDeleteId(null)} style={{ padding: '5px 10px', borderRadius: '6px', border: `1px solid ${theme.border}`, backgroundColor: 'transparent', color: theme.muted, fontSize: '11px', cursor: 'pointer' }}>Cancel</button>
                              </>
                            ) : (
                              <button type="button" onClick={() => setConfirmDeleteId(record.id)} style={{ padding: '5px 10px', borderRadius: '6px', border: `1px solid ${theme.red}`, backgroundColor: 'transparent', color: theme.red, fontSize: '11px', fontWeight: 'bold', cursor: 'pointer' }}>Delete</button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
};

const rootElement = document.getElementById('root');
if (rootElement) ReactDOM.createRoot(rootElement).render(<HuskyScout />);

export default HuskyScout;