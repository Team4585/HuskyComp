import React, { useState, useEffect, useMemo, useRef } from 'react';
import ReactDOM from 'react-dom/client';
import { initializeApp, getApps } from 'firebase/app';
import { getFirestore, collection, doc, setDoc, addDoc, getDocs, deleteDoc, onSnapshot, query, orderBy } from 'firebase/firestore';
import HuskyScout from './HuskyScout.jsx';
import HuskyCheck from './HuskyCheck.jsx';
import HuskyStrat from './HuskyStrat.jsx';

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

const parseNameList = (val) => {
  if (!val) return [];
  if (Array.isArray(val)) return val.map(n => String(n).trim()).filter(Boolean);
  return String(val).split(',').map(n => n.trim()).filter(Boolean);
};

const safeSetStorage = (key, value) => {
  try {
    localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
  } catch (e) {
    console.warn('Storage quota exceeded or unavailable', e);
  }
};

const sanitizeForFirestore = (obj) => {
  return JSON.parse(JSON.stringify(obj));
};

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

const normalizeTbaMetricMap = (rawObj) => {
  const out = {};
  if (!rawObj || typeof rawObj !== 'object') return out;
  Object.keys(rawObj).forEach(k => {
    const val = Number(rawObj[k]);
    if (!Number.isNaN(val)) {
      out[String(k.replace(/^frc/, '')).trim()] = parseFloat(val.toFixed(1));
    }
  });
  return out;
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

const formatMatchClock = (epochSeconds) => {
  if (!epochSeconds) return '';
  return new Date(Number(epochSeconds) * 1000).toLocaleString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
};

const isMatchCompletedOnTba = (match) => {
  if (!match) return false;
  if (match.actual_time) return true;
  if (match.post_result_time) return true;
  const redScore = match?.alliances?.red?.score;
  const blueScore = match?.alliances?.blue?.score;
  return (typeof redScore === 'number' && redScore >= 0) || (typeof blueScore === 'number' && blueScore >= 0);
};

const BATTERY_LIST = ['Battery #1', 'Battery #2', 'Battery #3', 'Battery #4'];

const parseBatteryFromQr = (raw) => {
  if (!raw) return null;
  let candidate = String(raw).trim();
  try {
    if (candidate.startsWith('http://') || candidate.startsWith('https://') || candidate.includes('?')) {
      const url = new URL(candidate, window.location.origin);
      const param = url.searchParams.get('battery');
      if (param) candidate = param;
    }
  } catch (e) {}
  const normalized = candidate.toLowerCase().trim();
  const exact = BATTERY_LIST.find(b => b.toLowerCase() === normalized);
  if (exact) return exact;
  const digitMatch = normalized.match(/(\d+)/);
  if (digitMatch) {
    const num = parseInt(digitMatch[1], 10);
    if (num >= 1 && num <= BATTERY_LIST.length) {
      return BATTERY_LIST[num - 1];
    }
  }
  return null;
};

const DEFAULT_COMP_CHECKLIST = [
  { id: 'cm1', task: 'Inspect chassis and frame structural bolts', cat: 'Mechanical', tool: 'Wrenches / Allens', checked: false, checkedBy: '', isFlagged: false },
  { id: 'cm2', task: 'Check all drive chains, belts, and pulley tension', cat: 'Mechanical', tool: 'Hand test', checked: false, checkedBy: '', isFlagged: false },
  { id: 'cm3', task: 'Verify all wheels rotate smoothly without binding', cat: 'Mechanical', tool: 'Manual spin', checked: false, checkedBy: '', isFlagged: false },
  { id: 'ce1', task: 'Verify main battery quick-connect is locked tight', cat: 'Electrical', tool: 'Visual / Tug', checked: false, checkedBy: '', isFlagged: false },
  { id: 'ce2', task: 'Inspect major power wires for exposed copper', cat: 'Electrical', tool: 'Flashlight', checked: false, checkedBy: '', isFlagged: false },
  { id: 'cp1', task: 'Pressurize system and check for audible air leaks', cat: 'Pneumatics', tool: 'Listening test', checked: false, checkedBy: '', isFlagged: false },
  { id: 'cc1', task: 'Confirm wireless radio links to driver station laptop', cat: 'Controls & Code', tool: 'Ping test', checked: false, checkedBy: '', isFlagged: false },
  { id: 'cc2', task: 'Verify correct Autonomous Routine is selected', cat: 'Controls & Code', tool: 'Dashboard', checked: false, checkedBy: '', isFlagged: false }
];

const DEFAULT_PRACTICE_CHECKLIST = [
  { id: 'pm1', task: 'Confirm structural practice bumpers are secure', cat: 'Mechanical', tool: 'Hand test', checked: false, checkedBy: '', isFlagged: false },
  { id: 'pm2', task: 'Wipe down frame and grease gear assemblies if dry', cat: 'Mechanical', tool: 'Grease Gun', checked: false, checkedBy: '', isFlagged: false },
  { id: 'pe1', task: 'Check battery lead integrity at the charging station', cat: 'Electrical', tool: 'Visual', checked: false, checkedBy: '', isFlagged: false },
  { id: 'pe2', task: 'Inspect tether cable and radio bypass configurations', cat: 'Electrical', tool: 'Physical check', checked: false, checkedBy: '', isFlagged: false },
  { id: 'pp1', task: 'Drain compressor moisture manual release valve', cat: 'Pneumatics', tool: 'Manual turn', checked: false, checkedBy: '', isFlagged: false },
  { id: 'pc1', task: 'Deploy development code updates and test user inputs', cat: 'Controls & Code', tool: 'VSCode / Joystick', checked: false, checkedBy: '', isFlagged: false }
];

const CONFIG = {
  APPROVED_NAMES: parseNameList(getEnv('APPROVED_NAMES')),
  LEAD_NAMES: parseNameList(getEnv('LEAD_NAMES')),
  TEAM_KEY: 'frc4585',
  YEAR: new Date().getFullYear()
};

const STATION_SLOTS = [
  { key: 'red-0', label: 'Red 1', alliance: 'red', idx: 0 },
  { key: 'red-1', label: 'Red 2', alliance: 'red', idx: 1 },
  { key: 'red-2', label: 'Red 3', alliance: 'red', idx: 2 },
  { key: 'blue-0', label: 'Blue 1', alliance: 'blue', idx: 0 },
  { key: 'blue-1', label: 'Blue 2', alliance: 'blue', idx: 1 },
  { key: 'blue-2', label: 'Blue 3', alliance: 'blue', idx: 2 }
];

const EMPTY_MATCH = { match: '', team: '', alliance: 'red', autoStartPos: null, autoPieces: 0, teleopPieces: 0, climb: false, defenseQuality: 0, defenseFouls: 0, notes: '' };
const EMPTY_BATTERY_DATA = { preVolts: '', preCharge: '', preResist: '', postVolts: '', postCharge: '', postResist: '' };

const theme = { green: '#22C55E', bg: '#0F172A', card: '#1E293B', text: '#F8FAFC', muted: '#94A3B8', border: '#334155', yellow: '#EAB308', red: '#EF4444', amber: '#F59E0B' };

const styles = {
  container: { backgroundColor: theme.bg, minHeight: '100vh', padding: '16px', color: theme.text, fontFamily: 'sans-serif', boxSizing: 'border-box' },
  card: { backgroundColor: theme.card, borderRadius: '24px', padding: '12px', marginBottom: '12px', border: `1px solid ${theme.border}`, boxSizing: 'border-box' },
  subCard: { backgroundColor: '#0F172A', borderRadius: '12px', padding: '6px', border: `1px solid ${theme.border}`, boxSizing: 'border-box' },
  tile: (accentColor, disabled = false) => ({
    backgroundColor: theme.card,
    borderRadius: '16px',
    padding: '12px',
    border: `1px solid ${theme.border}`,
    borderLeft: `4px solid ${disabled ? theme.border : accentColor}`,
    textAlign: 'left',
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.55 : 1,
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
    gap: '4px',
    width: '100%',
    boxSizing: 'border-box',
    color: theme.text
  }),
  input: { width: '100%', padding: '12px', borderRadius: '12px', border: `1px solid ${theme.border}`, backgroundColor: '#0F172A', color: 'white', fontSize: '16px', outline: 'none', boxSizing: 'border-box' },
  btn: { width: '100%', padding: '14px', borderRadius: '12px', border: 'none', backgroundColor: theme.green, color: '#052e16', fontWeight: '900', fontSize: '16px', cursor: 'pointer', boxSizing: 'border-box' },
  btnOutline: { width: '100%', padding: '14px', borderRadius: '12px', border: `2px solid ${theme.green}`, backgroundColor: 'transparent', color: theme.green, fontWeight: '900', fontSize: '16px', cursor: 'pointer', boxSizing: 'border-box' },
  pickerBtn: (active) => ({
    padding: '10px', borderRadius: '12px', fontWeight: 'bold', cursor: 'pointer', fontSize: '12px', flex: 1,
    backgroundColor: active ? theme.green : '#0F172A', color: active ? '#052e16' : 'white', border: active ? `1px solid ${theme.green}` : `1px solid ${theme.border}`
  })
};

const HuskyComp = () => {
  const [db, setDb] = useState(null);
  const [firebaseConfig, setFirebaseConfig] = useState(null);
  const [remoteNames, setRemoteNames] = useState({ approved: [], lead: [] });
  const [currentUser, setCurrentUser] = useState(null);
  const [userRole, setUserRole] = useState('scouter');
  const [isOnline, setIsOnline] = useState(navigator.onLine);

  const [activeSection, setActiveSection] = useState('home');
  const [scoutView, setScoutView] = useState('menu');
  const [checkTab, setCheckTab] = useState('check');
  const [showOurMatches, setShowOurMatches] = useState(false);

  const [events, setEvents] = useState([]);
  const [selectedEvent, setSelectedEvent] = useState('');
  const [debouncedEvent, setDebouncedEvent] = useState('');
  const [globalSettings, setGlobalSettings] = useState({ manualEventMode: false, manualEventKey: '' });

  const [matches, setMatches] = useState([]);
  const [oprs, setOprs] = useState({});
  const [dprs, setDprs] = useState({});
  const [ccwms, setCcwms] = useState({});
  const [rankings, setRankings] = useState([]);
  const [tbaError, setTbaError] = useState('');
  const [syncError, setSyncError] = useState('');

  const [history, setHistory] = useState([]);
  const [customOrders, setCustomOrders] = useState({});
  const [teamCategories, setTeamCategories] = useState({});
  const [assignments, setAssignments] = useState({});
  const [matchStrategies, setMatchStrategies] = useState({});
  const [stratMatchNum, setStratMatchNum] = useState('');

  const [stationSlot, setStationSlot] = useState(() => localStorage.getItem('husky_scout_station') || 'assigned');
  const [matchData, setMatchData] = useState({ ...EMPTY_MATCH });
  const [editingRecord, setEditingRecord] = useState(null);
  const [editReturnView, setEditReturnView] = useState('history');

  const [compChecklist, setCompChecklist] = useState(DEFAULT_COMP_CHECKLIST);
  const [practiceChecklist, setPracticeChecklist] = useState(DEFAULT_PRACTICE_CHECKLIST);
  const [selectedBattery, setSelectedBattery] = useState(BATTERY_LIST[0]);
  const [batteryData, setBatteryData] = useState({ ...EMPTY_BATTERY_DATA });
  const [targetMatchInput, setTargetMatchInput] = useState('1');
  const [remoteCompHistory, setRemoteCompHistory] = useState([]);
  const [remotePracticeHistory, setRemotePracticeHistory] = useState([]);
  const [batteryStates, setBatteryStates] = useState(() => {
    const initial = {};
    BATTERY_LIST.forEach(b => { initial[b] = 'READY'; });
    return initial;
  });
  const [checkPendingQueue, setCheckPendingQueue] = useState([]);

  const [secondsToMatch, setSecondsToMatch] = useState(0);
  const [alertedQueuing, setAlertedQueuing] = useState(false);
  const [alertedTenMin, setAlertedTenMin] = useState(false);
  const [autoSetInUseForMatch, setAutoSetInUseForMatch] = useState(false);
  const [pitAlertBanner, setPitAlertBanner] = useState(null);
  const [notificationPermission, setNotificationPermission] = useState(
    typeof Notification !== 'undefined' ? Notification.permission : 'default'
  );

  const [loginName, setLoginName] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [loginError, setLoginError] = useState('');

  const settingsSyncTimerRef = useRef(null);
  const historyRef = useRef(history);
  const checkPendingRef = useRef(checkPendingQueue);
  const manualMatchOverrideRef = useRef(false);

  useEffect(() => {
    historyRef.current = history;
  }, [history]);

  useEffect(() => {
    checkPendingRef.current = checkPendingQueue;
  }, [checkPendingQueue]);

  const todayStr = useMemo(() => getLocalDateString(), []);
  const isLead = userRole === 'lead';

  const allLoginNames = useMemo(() => {
    const set = new Set([...CONFIG.APPROVED_NAMES, ...CONFIG.LEAD_NAMES, ...remoteNames.approved, ...remoteNames.lead]);
    return Array.from(set).filter(Boolean);
  }, [remoteNames]);

  useEffect(() => {
    if (!loginName && allLoginNames.length > 0) {
      setLoginName(allLoginNames[0]);
    }
  }, [allLoginNames, loginName]);

  const activeEventKey = globalSettings.manualEventMode ? String(globalSettings.manualEventKey || '').trim().toLowerCase() : selectedEvent;

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedEvent(activeEventKey);
    }, 600);
    return () => clearTimeout(timer);
  }, [activeEventKey]);

  const activeEventDetails = useMemo(() => {
    return events.find(e => String(e.key).toLowerCase() === String(activeEventKey).toLowerCase());
  }, [events, activeEventKey]);

  const appMode = useMemo(() => {
    if (globalSettings.manualEventMode) return String(globalSettings.manualEventKey || '').trim() ? 'active' : 'test';
    if (!activeEventDetails || !activeEventDetails.start_date || !activeEventDetails.end_date) return 'test';
    if (todayStr > activeEventDetails.end_date) return 'active';
    const daysToStart = getDaysDifference(activeEventDetails.start_date, todayStr);
    if (todayStr >= activeEventDetails.start_date && todayStr <= activeEventDetails.end_date) return 'active';
    if (daysToStart > 0 && daysToStart <= 7) return 'preevent';
    return 'test';
  }, [activeEventDetails, todayStr, globalSettings.manualEventMode, globalSettings.manualEventKey]);

  const resolvedEvent = useMemo(() => {
    return String(activeEventKey || 'test_event').trim().toLowerCase();
  }, [activeEventKey]);

  const isPracticeMode = appMode !== 'active';

  useEffect(() => {
    manualMatchOverrideRef.current = false;
    setStratMatchNum('');
    setMatches([]);
    setOprs({});
    setDprs({});
    setCcwms({});
    setRankings([]);
    setTbaError('');
  }, [resolvedEvent]);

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
    const params = new URLSearchParams(window.location.search);
    const batteryParam = params.get('battery');
    if (batteryParam) {
      const matched = parseBatteryFromQr(batteryParam);
      if (matched) {
        setSelectedBattery(matched);
        setActiveSection('check');
        setCheckTab('check');
      }
    }
  }, []);

  useEffect(() => {
    const savedUser = localStorage.getItem('husky_scout_current_user');
    const savedRole = localStorage.getItem('husky_scout_current_role');
    if (savedUser) {
      setCurrentUser(savedUser);
      setUserRole(savedRole === 'lead' ? 'lead' : 'scouter');
    }
    try {
      const savedConfig = localStorage.getItem('husky_scout_firebase_config');
      if (savedConfig) {
        const parsedConfig = JSON.parse(savedConfig);
        setRemoteNames({
          approved: parseNameList(parsedConfig.approvedNames),
          lead: parseNameList(parsedConfig.leadNames)
        });
      }
      const savedHistory = localStorage.getItem('husky_scout_history');
      if (savedHistory) {
        const parsed = JSON.parse(savedHistory);
        if (Array.isArray(parsed)) {
          const valid = parsed.filter(item => !(item.isTest && item.dateString && item.dateString !== todayStr));
          setHistory(valid);
          if (valid.length !== parsed.length) safeSetStorage('husky_scout_history', valid);
        }
      }
      const savedSettings = localStorage.getItem('husky_scout_global_settings');
      if (savedSettings) setGlobalSettings(prev => ({ ...prev, ...JSON.parse(savedSettings) }));
      const savedCats = localStorage.getItem('husky_scout_categories');
      if (savedCats) setTeamCategories(JSON.parse(savedCats));
      const savedOrders = localStorage.getItem('husky_scout_orders');
      if (savedOrders) setCustomOrders(JSON.parse(savedOrders));
      const savedAssignments = localStorage.getItem('husky_scout_assignments');
      if (savedAssignments) setAssignments(JSON.parse(savedAssignments));
      const savedStrategies = localStorage.getItem('husky_strat_strategies');
      if (savedStrategies) setMatchStrategies(JSON.parse(savedStrategies));

      const savedCompCheck = localStorage.getItem('husky_check_live_comp');
      if (savedCompCheck) {
        const parsed = JSON.parse(savedCompCheck);
        setCompChecklist(DEFAULT_COMP_CHECKLIST.map(item => parsed[item.id] ? { ...item, ...parsed[item.id] } : item));
      }
      const savedPracticeCheck = localStorage.getItem('husky_check_live_practice');
      if (savedPracticeCheck) {
        const parsed = JSON.parse(savedPracticeCheck);
        setPracticeChecklist(DEFAULT_PRACTICE_CHECKLIST.map(item => parsed[item.id] ? { ...item, ...parsed[item.id] } : item));
      }
      const savedCompHist = localStorage.getItem('husky_check_comp_history');
      if (savedCompHist) setRemoteCompHistory(JSON.parse(savedCompHist));
      const savedPracticeHist = localStorage.getItem('husky_check_practice_history');
      if (savedPracticeHist) setRemotePracticeHistory(JSON.parse(savedPracticeHist));
      const savedBatteryStates = localStorage.getItem('husky_check_battery_states');
      if (savedBatteryStates) setBatteryStates(prev => ({ ...prev, ...JSON.parse(savedBatteryStates) }));
      const savedCheckQueue = localStorage.getItem('husky_check_pending_queue');
      if (savedCheckQueue) setCheckPendingQueue(JSON.parse(savedCheckQueue));
    } catch (e) {}
  }, [todayStr]);

  useEffect(() => {
    if (Object.keys(teamCategories).length > 0) safeSetStorage('husky_scout_categories', teamCategories);
  }, [teamCategories]);

  useEffect(() => {
    if (Object.keys(customOrders).length > 0) safeSetStorage('husky_scout_orders', customOrders);
  }, [customOrders]);

  useEffect(() => {
    if (Object.keys(assignments).length > 0) safeSetStorage('husky_scout_assignments', assignments);
  }, [assignments]);

  useEffect(() => {
    if (Object.keys(matchStrategies).length > 0) safeSetStorage('husky_strat_strategies', matchStrategies);
  }, [matchStrategies]);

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
            setRemoteNames({
              approved: parseNameList(remoteConfig.approvedNames),
              lead: parseNameList(remoteConfig.leadNames)
            });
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
    if (!db) return;
    const unsub = onSnapshot(doc(db, 'app_settings', 'global'), (docSnap) => {
      if (docSnap.exists() && !docSnap.metadata.hasPendingWrites) {
        const data = docSnap.data();
        const synced = {
          manualEventMode: Boolean(data.manualEventMode),
          manualEventKey: data.manualEventKey || ''
        };
        setGlobalSettings(synced);
        safeSetStorage('husky_scout_global_settings', synced);
      }
    });
    return () => unsub();
  }, [db]);

  const updateGlobalSettings = (patch, immediate = false) => {
    if (!isLead) return;
    const next = { ...globalSettings, ...patch };
    setGlobalSettings(next);
    safeSetStorage('husky_scout_global_settings', next);

    if (settingsSyncTimerRef.current) clearTimeout(settingsSyncTimerRef.current);
    const persistRemote = async () => {
      if (db && isOnline) {
        try {
          await setDoc(doc(db, 'app_settings', 'global'), { ...next, updatedAt: Date.now() }, { merge: true });
        } catch (e) { console.error(e); }
      }
    };

    if (immediate) persistRemote();
    else settingsSyncTimerRef.current = setTimeout(persistRemote, 400);
  };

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

  useEffect(() => {
    if (!db || !resolvedEvent) return;
    const unsub = onSnapshot(doc(db, 'event_assignments', resolvedEvent), (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        if (data.assignments) {
          setAssignments(prev => ({ ...prev, [resolvedEvent]: data.assignments }));
        }
      }
    });
    return () => unsub();
  }, [db, resolvedEvent]);

  useEffect(() => {
    if (!db || !resolvedEvent) return;
    const unsub = onSnapshot(doc(db, 'match_strategies', resolvedEvent), (docSnap) => {
      if (docSnap.exists() && !docSnap.metadata.hasPendingWrites) {
        const data = docSnap.data();
        if (data.strategies) {
          setMatchStrategies(prev => {
            const currentEvent = { ...(prev[resolvedEvent] || {}), ...data.strategies };
            const pendingOps = checkPendingQueue.filter(op => op.type === 'strategy' && op.eventKey === resolvedEvent);
            pendingOps.forEach(op => {
              currentEvent[op.matchNum] = op.data;
            });
            const next = { ...prev, [resolvedEvent]: currentEvent };
            safeSetStorage('husky_strat_strategies', next);
            return next;
          });
        }
      }
    });
    return () => unsub();
  }, [db, resolvedEvent, checkPendingQueue]);

  useEffect(() => {
    if (!db) return;
    const unsub = onSnapshot(collection(db, 'scouting_data'), (snapshot) => {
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
      console.warn('Real-time scouting listener error', error);
    });
    return () => unsub();
  }, [db]);

  useEffect(() => {
    if (!db) return;
    const qComp = query(collection(db, 'compHistory'), orderBy('createdAt', 'desc'));
    const unsubComp = onSnapshot(qComp, (snapshot) => {
      const list = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
      setRemoteCompHistory(list);
      safeSetStorage('husky_check_comp_history', list);
    });

    const qPractice = query(collection(db, 'practiceHistory'), orderBy('createdAt', 'desc'));
    const unsubPractice = onSnapshot(qPractice, (snapshot) => {
      const list = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
      setRemotePracticeHistory(list);
      safeSetStorage('husky_check_practice_history', list);
    });

    const unsubBatteries = onSnapshot(collection(db, 'batteryStates'), (snapshot) => {
      const liveStates = {};
      snapshot.docs.forEach(d => { liveStates[d.id] = d.data().status; });
      BATTERY_LIST.forEach(b => { if (!liveStates[b]) liveStates[b] = 'READY'; });
      setBatteryStates(liveStates);
      safeSetStorage('husky_check_battery_states', liveStates);
    });

    const unsubColComp = onSnapshot(doc(db, 'liveChecklist_comp', 'singleton_state'), (snapshot) => {
      if (snapshot.exists() && !snapshot.metadata.hasPendingWrites) {
        const remoteData = snapshot.data();
        setCompChecklist(DEFAULT_COMP_CHECKLIST.map(item => remoteData[item.id] ? { ...item, ...remoteData[item.id] } : item));
        safeSetStorage('husky_check_live_comp', remoteData);
      }
    });

    const unsubColPractice = onSnapshot(doc(db, 'liveChecklist_practice', 'singleton_state'), (snapshot) => {
      if (snapshot.exists() && !snapshot.metadata.hasPendingWrites) {
        const remoteData = snapshot.data();
        setPracticeChecklist(DEFAULT_PRACTICE_CHECKLIST.map(item => remoteData[item.id] ? { ...item, ...remoteData[item.id] } : item));
        safeSetStorage('husky_check_live_practice', remoteData);
      }
    });

    return () => {
      unsubComp();
      unsubPractice();
      unsubBatteries();
      unsubColComp();
      unsubColPractice();
    };
  }, [db]);

  const compHistory = useMemo(() => {
    const pending = checkPendingQueue
      .filter(q => q.type === 'history' && q.collectionName === 'compHistory')
      .map(q => q.data)
      .filter(p => !remoteCompHistory.some(r => r.clientId && r.clientId === p.clientId));
    return [...pending, ...remoteCompHistory].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  }, [remoteCompHistory, checkPendingQueue]);

  const practiceHistory = useMemo(() => {
    const pending = checkPendingQueue
      .filter(q => q.type === 'history' && q.collectionName === 'practiceHistory')
      .map(q => q.data)
      .filter(p => !remotePracticeHistory.some(r => r.clientId && r.clientId === p.clientId));
    return [...pending, ...remotePracticeHistory].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  }, [remotePracticeHistory, checkPendingQueue]);

  const unsyncedCount = useMemo(() => {
    return history.filter(h => !h.synced).length + checkPendingQueue.length;
  }, [history, checkPendingQueue]);

  const pushUnsyncedDataAndClearTest = async () => {
    if (!db || !isOnline) return;
    setSyncError('');
    let storedData = [];
    try { storedData = JSON.parse(localStorage.getItem('husky_scout_history') || '[]'); } catch (e) {}

    const combinedMap = new Map();
    storedData.forEach(item => combinedMap.set(String(item.id), item));
    (historyRef.current || []).forEach(item => {
      const existing = combinedMap.get(String(item.id));
      if (!existing || !item.synced) combinedMap.set(String(item.id), item);
    });

    let localData = Array.from(combinedMap.values()).sort((a, b) => getRecordTimestamp(a) - getRecordTimestamp(b));
    const originalLength = localData.length;
    localData = localData.filter(item => !(item.isTest && item.dateString && item.dateString !== todayStr));
    const removedExpiredTest = localData.length !== originalLength;

    const updatedLocalData = localData.map(item => ({ ...item }));
    const unsynced = updatedLocalData.filter(item => !item.synced);
    let pushedAny = false;

    for (const item of unsynced) {
      try {
        const { synced, firestoreId, ...toUpload } = item;
        const cleanPayload = sanitizeForFirestore(toUpload);
        const docId = firestoreId || String(item.id);
        await setDoc(doc(db, 'scouting_data', docId), cleanPayload);
        item.synced = true;
        item.firestoreId = docId;
        pushedAny = true;
      } catch (e) {
        setSyncError(e.message || 'Failed to sync with Firebase.');
        break;
      }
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

    const pendingCheck = [...(checkPendingRef.current || [])];
    if (pendingCheck.length > 0) {
      const remaining = [];
      for (const op of pendingCheck) {
        try {
          if (op.type === 'history') {
            await addDoc(collection(db, op.collectionName), sanitizeForFirestore(op.data));
          } else if (op.type === 'batteryState') {
            await setDoc(doc(db, 'batteryStates', op.batteryName), { status: op.status, updatedAt: op.updatedAt });
          } else if (op.type === 'checklist') {
            await setDoc(doc(db, op.collectionName, 'singleton_state'), op.syncObj);
          } else if (op.type === 'strategy') {
            await setDoc(doc(db, 'match_strategies', op.eventKey), {
              strategies: { [op.matchNum]: op.data },
              updatedAt: Date.now()
            }, { merge: true });
          }
        } catch (e) {
          setSyncError(e.message || 'Failed to sync offline data with Firebase.');
          remaining.push(op);
        }
      }
      setCheckPendingQueue(remaining);
      safeSetStorage('husky_check_pending_queue', remaining);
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
          const text = await res.text();
          if (text.trim().startsWith('<')) return;
          const data = JSON.parse(text);
          if (Array.isArray(data)) {
            const filtered = data.filter(ev => ev.year >= CONFIG.YEAR);
            setEvents(filtered);
            safeSetStorage('husky_scout_events', filtered);
            if (filtered.length > 0) setAppropriateDefaultEvent(filtered);
          }
        }
      } catch (e) { console.error(e); }
    };
    fetchTBA();
  }, [currentUser, isOnline]);

  useEffect(() => {
    const cleanEvent = String(debouncedEvent || '').trim().toLowerCase();
    if (!cleanEvent || cleanEvent === 'test_event') {
      setMatches([]);
      setTbaError('');
      return;
    }

    let cancelled = false;
    const fetchMatches = async () => {
      let cachedMatches = [];
      try {
        const cached = localStorage.getItem(`husky_scout_matches_${cleanEvent}`);
        if (cached) {
          cachedMatches = JSON.parse(cached);
          if (!cancelled) setMatches(cachedMatches);
        }
      } catch (e) {}

      if (!isOnline) return;

      try {
        const res = await fetch(`/.netlify/functions/get-matches?event=${encodeURIComponent(cleanEvent)}`);
        const text = await res.text();
        if (cancelled) return;
        if (text.trim().startsWith('<')) {
          if (cachedMatches.length === 0) setMatches([]);
          setTbaError('');
          return;
        }
        if (res.status === 404) {
          if (cachedMatches.length === 0) setMatches([]);
          setTbaError('');
          return;
        }
        if (res.ok) {
          const data = JSON.parse(text);
          if (Array.isArray(data)) {
            const qmMatches = data.filter(m => m.comp_level === 'qm').sort((a, b) => a.match_number - b.match_number);
            setMatches(qmMatches);
            setTbaError('');
            safeSetStorage(`husky_scout_matches_${cleanEvent}`, qmMatches);
          }
        } else {
          if (cachedMatches.length === 0) setMatches([]);
          let msg = '';
          try {
            const errJson = JSON.parse(text);
            msg = errJson.error || '';
          } catch (e) {}
          if (msg.includes('404')) {
            setTbaError('');
          } else {
            setTbaError(msg || `Failed to load matches (${res.status})`);
          }
        }
      } catch (e) {
        if (!cancelled) {
          if (cachedMatches.length === 0) setMatches([]);
          setTbaError('Failed to fetch TBA matches');
        }
      }
    };
    fetchMatches();
    return () => { cancelled = true; };
  }, [debouncedEvent, isOnline]);

  useEffect(() => {
    const cleanEvent = String(debouncedEvent || '').trim().toLowerCase();
    if (!cleanEvent || cleanEvent === 'test_event') {
      setOprs({});
      setDprs({});
      setCcwms({});
      return;
    }

    let cancelled = false;
    const fetchOprs = async () => {
      try {
        const cached = localStorage.getItem(`husky_scout_oprs_${cleanEvent}`);
        if (cached && !cancelled) {
          const parsed = JSON.parse(cached);
          if (parsed && parsed.oprs) {
            setOprs(parsed.oprs || {});
            setDprs(parsed.dprs || {});
            setCcwms(parsed.ccwms || {});
          } else if (parsed && typeof parsed === 'object') {
            setOprs(parsed);
          }
        }
      } catch (e) {}

      if (!isOnline) return;

      try {
        const res = await fetch(`/.netlify/functions/get-oprs?event=${encodeURIComponent(cleanEvent)}`);
        if (res.ok) {
          const text = await res.text();
          if (cancelled || text.trim().startsWith('<')) return;
          const data = JSON.parse(text);
          if (data && data.oprs) {
            const normOprs = normalizeTbaMetricMap(data.oprs);
            const normDprs = normalizeTbaMetricMap(data.dprs);
            const normCcwms = normalizeTbaMetricMap(data.ccwms);
            setOprs(normOprs);
            setDprs(normDprs);
            setCcwms(normCcwms);
            safeSetStorage(`husky_scout_oprs_${cleanEvent}`, { oprs: normOprs, dprs: normDprs, ccwms: normCcwms });
          }
        }
      } catch (e) {}
    };
    fetchOprs();
    return () => { cancelled = true; };
  }, [debouncedEvent, isOnline]);

  useEffect(() => {
    const cleanEvent = String(debouncedEvent || '').trim().toLowerCase();
    if (!cleanEvent || cleanEvent === 'test_event') {
      setRankings([]);
      return;
    }

    let cancelled = false;
    const fetchRankings = async () => {
      try {
        const cached = localStorage.getItem(`husky_scout_rankings_${cleanEvent}`);
        if (cached && !cancelled) setRankings(JSON.parse(cached));
      } catch (e) {}

      if (!isOnline) return;

      try {
        const res = await fetch(`/.netlify/functions/get-rankings?event=${encodeURIComponent(cleanEvent)}`);
        if (res.ok) {
          const text = await res.text();
          if (cancelled || text.trim().startsWith('<')) return;
          const data = JSON.parse(text);
          if (Array.isArray(data)) {
            setRankings(data);
            safeSetStorage(`husky_scout_rankings_${cleanEvent}`, data);
          }
        }
      } catch (e) {}
    };
    fetchRankings();
    return () => { cancelled = true; };
  }, [debouncedEvent, isOnline]);

  const eventAssignments = useMemo(() => {
    return assignments[resolvedEvent] || {};
  }, [assignments, resolvedEvent]);

  const eventStrategies = useMemo(() => {
    return matchStrategies[resolvedEvent] || {};
  }, [matchStrategies, resolvedEvent]);

  const saveMatchStrategy = async (matchNum, strategyObj) => {
    if (!isLead) return;
    const key = String(matchNum);
    const cleanStrategy = sanitizeForFirestore({
      ...strategyObj,
      updatedBy: currentUser,
      updatedAt: Date.now()
    });

    setMatchStrategies(prev => {
      const currentEvent = prev[resolvedEvent] || {};
      const next = { ...prev, [resolvedEvent]: { ...currentEvent, [key]: cleanStrategy } };
      safeSetStorage('husky_strat_strategies', next);
      return next;
    });

    if (db && isOnline && resolvedEvent) {
      try {
        await setDoc(doc(db, 'match_strategies', resolvedEvent), {
          strategies: { [key]: cleanStrategy },
          updatedAt: Date.now()
        }, { merge: true });
        return true;
      } catch (e) {
        console.error('Error syncing strategy', e);
      }
    }

    setCheckPendingQueue(prev => {
      const filtered = prev.filter(op => !(op.type === 'strategy' && op.eventKey === resolvedEvent && op.matchNum === key));
      const next = [...filtered, { type: 'strategy', eventKey: resolvedEvent, matchNum: key, data: cleanStrategy }];
      safeSetStorage('husky_check_pending_queue', next);
      return next;
    });
    return true;
  };

  const saveEventAssignments = async (updatedEventAssignments) => {
    setAssignments(prev => ({ ...prev, [resolvedEvent]: updatedEventAssignments }));
    if (db && isOnline && resolvedEvent) {
      try {
        await setDoc(doc(db, 'event_assignments', resolvedEvent), {
          assignments: updatedEventAssignments,
          updatedAt: Date.now()
        }, { merge: true });
      } catch (e) { console.error('Error syncing assignments', e); }
    }
  };

  const updateFirebasePicklist = async (newOrder, newCategories) => {
    if (!db || !isOnline || !resolvedEvent) return;
    try {
      await setDoc(doc(db, 'event_picklists', resolvedEvent), {
        order: newOrder,
        categories: newCategories,
        updatedAt: Date.now()
      }, { merge: true });
    } catch (e) { console.error('Error syncing picklist', e); }
  };

  const myAssignedMatches = useMemo(() => {
    if (!currentUser || matches.length === 0) return [];
    const list = [];
    matches.forEach(tbaMatch => {
      const num = tbaMatch.match_number;
      const slotMap = eventAssignments[String(num)] || {};
      const redTeams = getAllianceTeams(tbaMatch, 'red');
      const blueTeams = getAllianceTeams(tbaMatch, 'blue');
      STATION_SLOTS.forEach(s => {
        const assignee = slotMap[s.key];
        if (assignee && assignee.toLowerCase() === currentUser.toLowerCase()) {
          const teamNum = s.alliance === 'red' ? (redTeams[s.idx] || '') : (blueTeams[s.idx] || '');
          const matchingRecord = history.find(h =>
            h.type === 'match' &&
            h.event === resolvedEvent &&
            String(h.data.match) === String(num) &&
            (!teamNum || String(h.data.team).trim() === teamNum) &&
            h.approvalStatus !== 'rejected'
          );
          list.push({
            matchNumber: num,
            slot: s.key,
            slotLabel: s.label,
            alliance: s.alliance,
            team: teamNum,
            status: matchingRecord ? (matchingRecord.approvalStatus === 'pending' ? 'pending' : 'done') : 'todo'
          });
        }
      });
    });
    return list;
  }, [matches, eventAssignments, currentUser, history, resolvedEvent]);

  const nextAssignedMatch = useMemo(() => {
    return myAssignedMatches.find(m => m.status === 'todo') || null;
  }, [myAssignedMatches]);

  const ourMatches = useMemo(() => {
    return matches.filter(m => {
      return getAllianceTeams(m, 'red').includes('4585') || getAllianceTeams(m, 'blue').includes('4585');
    });
  }, [matches]);

  const batteryHealthAlerts = useMemo(() => {
    const alerts = {};
    const fullHistory = [...compHistory, ...practiceHistory].sort(
      (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
    );
    BATTERY_LIST.forEach(b => {
      alerts[b] = false;
      const bHistory = fullHistory.filter(h => h.batteryName === b && h.batteryMetrics);
      if (bHistory.length > 0) {
        const newest = bHistory[0].batteryMetrics;
        const preR = parseFloat(newest.preResist);
        const postR = parseFloat(newest.postResist);
        if ((Number.isFinite(preR) && preR > 15.0) || (Number.isFinite(postR) && postR > 15.0)) {
          alerts[b] = true;
        }
      }
    });
    return alerts;
  }, [compHistory, practiceHistory]);

  const allOurMatchesCompletedOnTba = useMemo(() => {
    return ourMatches.length > 0 && ourMatches.every(isMatchCompletedOnTba);
  }, [ourMatches]);

  const isEventEnded = useMemo(() => {
    if (isPracticeMode) return false;
    return Boolean(activeEventDetails?.end_date && todayStr > activeEventDetails.end_date);
  }, [isPracticeMode, activeEventDetails, todayStr]);

  const schedule = useMemo(() => {
    if (isPracticeMode || ourMatches.length === 0) return [];
    let foundUpcoming = false;
    return ourMatches.map(m => {
      const matchNum = String(m.match_number);
      const isDone = compHistory.some(h => String(h.matchNum) === matchNum);
      const completedOnTba = isMatchCompletedOnTba(m);
      const displayEpoch = m.actual_time || m.predicted_time || m.time || null;
      const clockTime = formatMatchClock(displayEpoch);
      const targetEpoch = m.predicted_time || m.time || null;

      if (isDone) {
        return {
          matchNum,
          status: 'completed',
          clockTime,
          completedOnTba,
          statusNote: '✓ Pit Done',
          timeLabel: clockTime ? `${clockTime} · ✓ Pit Done` : '✓ Pit Done',
          predictedTime: targetEpoch
        };
      }

      if (completedOnTba) {
        return {
          matchNum,
          status: 'missed',
          clockTime,
          completedOnTba,
          statusNote: 'Completed on TBA',
          timeLabel: clockTime ? `${clockTime} · Completed on TBA` : 'Completed on TBA',
          predictedTime: targetEpoch
        };
      }

      if (!foundUpcoming) {
        foundUpcoming = true;
        const mins = Math.floor(secondsToMatch / 60);
        const secs = secondsToMatch % 60;
        const countdown = secondsToMatch > 0
          ? `${mins}m ${secs < 10 ? '0' : ''}${secs}s away`
          : 'Delayed / Awaiting Field';
        return {
          matchNum,
          status: 'upcoming',
          clockTime,
          completedOnTba: false,
          statusNote: countdown,
          timeLabel: clockTime ? `${clockTime} · ${countdown}` : countdown,
          predictedTime: targetEpoch
        };
      }

      return {
        matchNum,
        status: 'scheduled',
        clockTime,
        completedOnTba: false,
        statusNote: 'Checklist Before Start',
        timeLabel: clockTime ? `${clockTime} · Checklist Before Start` : 'Checklist Before Start',
        predictedTime: targetEpoch
      };
    });
  }, [ourMatches, compHistory, isPracticeMode, secondsToMatch]);

  const activeMatchObj = useMemo(() => {
    return schedule.find(m => m.status === 'upcoming') || { matchNum: null, timeLabel: 'Checklist Before Start', clockTime: '', completedOnTba: false, predictedTime: null };
  }, [schedule]);

  useEffect(() => {
    if (!stratMatchNum && ourMatches.length > 0) {
      const nextUnplayed = ourMatches.find(m => !isMatchCompletedOnTba(m));
      setStratMatchNum(String(nextUnplayed ? nextUnplayed.match_number : ourMatches[0].match_number));
    }
  }, [ourMatches, stratMatchNum]);

  useEffect(() => {
    if (!isPracticeMode && !manualMatchOverrideRef.current) {
      if (activeMatchObj.matchNum) {
        setTargetMatchInput(String(activeMatchObj.matchNum));
      } else if (ourMatches.length > 0 && !isEventEnded && allOurMatchesCompletedOnTba) {
        setTargetMatchInput(String(ourMatches[ourMatches.length - 1].match_number + 1));
      } else if (ourMatches.length > 0) {
        setTargetMatchInput(String(ourMatches[ourMatches.length - 1].match_number));
      } else {
        setTargetMatchInput('1');
      }
    }
  }, [activeMatchObj.matchNum, isPracticeMode, ourMatches, isEventEnded, allOurMatchesCompletedOnTba]);

  const handleTargetMatchChange = (val) => {
    if (!isLead || isEventEnded) return;
    manualMatchOverrideRef.current = true;
    const cleaned = val === '' ? '' : String(Math.max(1, parseInt(val, 10) || 1));
    setTargetMatchInput(cleaned);
  };

  const resolvedTargetMatchNum = String(targetMatchInput || '').trim() || '1';
  const targetMatchTbaObj = useMemo(() => {
    if (isPracticeMode) return null;
    return ourMatches.find(m => String(m.match_number) === resolvedTargetMatchNum) || null;
  }, [isPracticeMode, ourMatches, resolvedTargetMatchNum]);

  const targetMatchCompletedOnTba = Boolean(
    !isPracticeMode &&
    targetMatchTbaObj &&
    isMatchCompletedOnTba(targetMatchTbaObj)
  );

  const targetMatchDone = Boolean(
    !isPracticeMode &&
    compHistory.some(h => String(h.matchNum) === resolvedTargetMatchNum)
  );

  const targetMatchClockTime = targetMatchTbaObj
    ? formatMatchClock(targetMatchTbaObj.actual_time || targetMatchTbaObj.predicted_time || targetMatchTbaObj.time)
    : '';

  const isCheckLocked = isEventEnded || targetMatchCompletedOnTba;
  const currentSessionLabel = isPracticeMode
    ? 'Practice Session'
    : (isEventEnded ? 'Event Completed' : `Match #${resolvedTargetMatchNum}`);
  const currentChecklist = isPracticeMode ? practiceChecklist : compChecklist;
  const allChecked = currentChecklist.every(item => item.checked);
  const batteryFilled = Boolean(batteryData.preVolts && batteryData.preCharge && batteryData.preResist);
  const systemClearToGo = allChecked && batteryFilled;
  const isTenMinWarning = !isPracticeMode && !isEventEnded && Boolean(activeMatchObj.matchNum) && secondsToMatch <= 600 && secondsToMatch > 0;

  useEffect(() => {
    setAlertedQueuing(false);
    setAlertedTenMin(false);
    setAutoSetInUseForMatch(false);

    if (isPracticeMode || isEventEnded || !activeMatchObj.matchNum) {
      setSecondsToMatch(0);
      return;
    }

    if (activeMatchObj.predictedTime) {
      const nowSecs = Math.floor(Date.now() / 1000);
      const delta = activeMatchObj.predictedTime - nowSecs;
      setSecondsToMatch(delta > 0 ? delta : 0);
    } else {
      setSecondsToMatch(720);
    }
  }, [activeMatchObj.matchNum, activeMatchObj.predictedTime, isPracticeMode, isEventEnded]);

  useEffect(() => {
    if (isPracticeMode || isEventEnded || secondsToMatch <= 0) return;
    const timer = setInterval(() => {
      setSecondsToMatch(prev => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [secondsToMatch, isPracticeMode, isEventEnded]);

  const dispatchSystemAlert = (title, message, severity = 'amber') => {
    setPitAlertBanner({ title, message, severity });
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification(title, { body: message });
      } catch (e) {}
    }
  };

  const transitionBatteryState = async (batteryName, targetStateKey) => {
    const nextStates = { ...batteryStates, [batteryName]: targetStateKey };
    setBatteryStates(nextStates);
    safeSetStorage('husky_check_battery_states', nextStates);
    const updatedAt = new Date().toISOString();

    if (db && isOnline) {
      try {
        await setDoc(doc(db, 'batteryStates', batteryName), { status: targetStateKey, updatedAt });
        return;
      } catch (err) {
        console.error(err);
      }
    }

    setCheckPendingQueue(prev => {
      const filtered = prev.filter(op => !(op.type === 'batteryState' && op.batteryName === batteryName));
      const next = [...filtered, { type: 'batteryState', batteryName, status: targetStateKey, updatedAt }];
      safeSetStorage('husky_check_pending_queue', next);
      return next;
    });
  };

  useEffect(() => {
    if (!currentUser || isPracticeMode || isEventEnded || !activeMatchObj.matchNum || secondsToMatch <= 0) return;

    if (secondsToMatch <= 720 && !autoSetInUseForMatch) {
      if (isLead && batteryStates[selectedBattery] !== 'IN_USE') {
        transitionBatteryState(selectedBattery, 'IN_USE');
      }
      setAutoSetInUseForMatch(true);
    }
    if (secondsToMatch <= 720 && secondsToMatch > 600 && !alertedQueuing) {
      dispatchSystemAlert(
        `Match #${activeMatchObj.matchNum} Queuing Call`,
        'Complete checklist before match start and proceed to field queue.',
        'amber'
      );
      setAlertedQueuing(true);
    }
    if (secondsToMatch <= 600 && !alertedTenMin) {
      dispatchSystemAlert(
        '10 Minutes Remaining',
        `Match #${activeMatchObj.matchNum} (${activeMatchObj.clockTime || 'Soon'}) starts in 10 minutes. Complete checklist before start.`,
        'red'
      );
      setAlertedTenMin(true);
    }
  }, [secondsToMatch, isPracticeMode, isEventEnded, alertedQueuing, alertedTenMin, autoSetInUseForMatch, activeMatchObj.matchNum, activeMatchObj.clockTime, selectedBattery, batteryStates, isLead, currentUser]);

  const enableSystemNotifications = async () => {
    if (!isLead) return;
    if (typeof Notification !== 'undefined') {
      const permission = await Notification.requestPermission();
      setNotificationPermission(permission);
    }
  };

  const syncChecklistToFirebase = async (updatedList, practiceModeFlag = isPracticeMode) => {
    const syncObj = {};
    updatedList.forEach(item => {
      syncObj[item.id] = { checked: item.checked, checkedBy: item.checkedBy, isFlagged: item.isFlagged };
    });
    const storageKey = practiceModeFlag ? 'husky_check_live_practice' : 'husky_check_live_comp';
    const colName = practiceModeFlag ? 'liveChecklist_practice' : 'liveChecklist_comp';
    safeSetStorage(storageKey, syncObj);

    if (db && isOnline) {
      try {
        await setDoc(doc(db, colName, 'singleton_state'), syncObj);
        return;
      } catch (e) {
        console.error(e);
      }
    }

    setCheckPendingQueue(prev => {
      const filtered = prev.filter(op => !(op.type === 'checklist' && op.collectionName === colName));
      const next = [...filtered, { type: 'checklist', collectionName: colName, syncObj }];
      safeSetStorage('husky_check_pending_queue', next);
      return next;
    });
  };

  const handleCheckToggle = (id) => {
    if (!isLead || isEventEnded) return;
    const next = currentChecklist.map(item =>
      item.id === id
        ? { ...item, checked: !item.checked, checkedBy: !item.checked ? currentUser : '' }
        : item
    );
    if (isPracticeMode) setPracticeChecklist(next);
    else setCompChecklist(next);
    syncChecklistToFirebase(next, isPracticeMode);
  };

  const handleFlagToggle = (id) => {
    if (!isLead || isEventEnded) return;
    let flaggedTaskName = null;
    const next = currentChecklist.map(item => {
      if (item.id === id) {
        const newFlagState = !item.isFlagged;
        if (newFlagState) flaggedTaskName = item.task;
        return { ...item, isFlagged: newFlagState };
      }
      return item;
    });
    if (isPracticeMode) setPracticeChecklist(next);
    else setCompChecklist(next);
    if (flaggedTaskName) {
      dispatchSystemAlert('CRITICAL CRASH FLAG', `Task Flagged: "${flaggedTaskName}" needs immediate pit support.`, 'red');
    }
    syncChecklistToFirebase(next, isPracticeMode);
  };

  const handleResetChecklist = () => {
    if (!isLead || isEventEnded) return;
    const base = isPracticeMode ? DEFAULT_PRACTICE_CHECKLIST : DEFAULT_COMP_CHECKLIST;
    const cleared = base.map(item => ({ ...item, checked: false, checkedBy: '', isFlagged: false }));
    if (isPracticeMode) setPracticeChecklist(cleared);
    else setCompChecklist(cleared);
    syncChecklistToFirebase(cleared, isPracticeMode);
  };

  const handleBatteryChange = (field, val) => {
    if (!isLead || isEventEnded) return;
    setBatteryData(prev => ({ ...prev, [field]: val }));
  };

  const handleLogMatch = async () => {
    if (!isLead || isCheckLocked) return;
    const clientId = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const colName = isPracticeMode ? 'practiceHistory' : 'compHistory';
    const submittedMatchNum = isPracticeMode ? `Practice_${Date.now()}` : resolvedTargetMatchNum;
    const submittedLabel = isPracticeMode ? 'Practice Session' : `Match #${submittedMatchNum}`;
    const logEntry = {
      clientId,
      matchNum: submittedMatchNum,
      sessionLabel: submittedLabel,
      batteryName: selectedBattery,
      batteryMetrics: { ...batteryData },
      completionPercentage: ((currentChecklist.filter(c => c.checked).length / currentChecklist.length) * 100).toFixed(0),
      loggedBy: currentUser,
      timestamp: new Date().toLocaleTimeString(),
      createdAt: new Date().toISOString()
    };

    const autoNextState = batteryData.postVolts || batteryData.postCharge ? 'CHARGING' : 'DEPLETED';
    const base = isPracticeMode ? DEFAULT_PRACTICE_CHECKLIST : DEFAULT_COMP_CHECKLIST;
    const cleared = base.map(item => ({ ...item, checked: false, checkedBy: '', isFlagged: false }));

    if (isPracticeMode) setPracticeChecklist(cleared);
    else setCompChecklist(cleared);
    setBatteryData({ ...EMPTY_BATTERY_DATA });

    manualMatchOverrideRef.current = false;
    if (!isPracticeMode && !activeMatchObj.matchNum) {
      setTargetMatchInput(String((parseInt(submittedMatchNum, 10) || 1) + 1));
    }

    await transitionBatteryState(selectedBattery, autoNextState);
    await syncChecklistToFirebase(cleared, isPracticeMode);

    if (db && isOnline) {
      try {
        await addDoc(collection(db, colName), sanitizeForFirestore(logEntry));
        dispatchSystemAlert(
          isPracticeMode ? 'Practice Summary Saved' : `${submittedLabel} Archived`,
          `${selectedBattery} set to ${autoNextState}. Checklist reset.`,
          'green'
        );
        return;
      } catch (e) {
        console.error(e);
      }
    }

    setCheckPendingQueue(prev => {
      const next = [...prev, { type: 'history', collectionName: colName, data: logEntry }];
      safeSetStorage('husky_check_pending_queue', next);
      return next;
    });
    dispatchSystemAlert(
      'Saved Offline',
      `${submittedLabel} queued locally (${selectedBattery} → ${autoNextState}).`,
      'amber'
    );
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginError('');
    if (!loginName) return setLoginError('No user selected');

    const localKey = 'husky_scout_offline_' + loginName.toLowerCase().trim();
    const localRoleKey = 'husky_scout_offline_role_' + loginName.toLowerCase().trim();
    const localHash = await secureHash(loginName, loginPass);

    if (!isOnline) {
      if (localStorage.getItem(localKey) === localHash) {
        const storedRole = localStorage.getItem(localRoleKey) === 'lead' ? 'lead' : 'scouter';
        setCurrentUser(loginName);
        setUserRole(storedRole);
        safeSetStorage('husky_scout_current_user', loginName);
        safeSetStorage('husky_scout_current_role', storedRole);
      } else setLoginError('Incorrect password');
      return;
    }

    try {
      const res = await fetch('/.netlify/functions/verify-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: loginPass, username: loginName })
      });
      const result = await res.json();
      if (res.ok && result.success) {
        const assignedRole = result.role === 'lead' ? 'lead' : 'scouter';
        setCurrentUser(loginName);
        setUserRole(assignedRole);
        safeSetStorage('husky_scout_current_user', loginName);
        safeSetStorage('husky_scout_current_role', assignedRole);
        safeSetStorage(localKey, localHash);
        safeSetStorage(localRoleKey, assignedRole);
      } else setLoginError('Incorrect password');
    } catch (err) { setLoginError('Error verifying password'); }
  };

  const handleLogout = () => {
    localStorage.removeItem('husky_scout_current_user');
    localStorage.removeItem('husky_scout_current_role');
    setCurrentUser(null);
    setUserRole('scouter');
    setEditingRecord(null);
    setScoutView('menu');
    setCheckTab('check');
    setShowOurMatches(false);
    setActiveSection('home');
  };

  const saveScoutingRecord = async (record) => {
    setSyncError('');
    const isEditing = Boolean(editingRecord);
    const updated = isEditing
      ? history.map(h => String(h.id) === String(record.id) ? record : h)
      : [...history, record];

    setHistory(updated);
    safeSetStorage('husky_scout_history', updated);

    if (db && isOnline) {
      try {
        const { synced, firestoreId, ...toUpload } = record;
        const cleanPayload = sanitizeForFirestore(toUpload);
        const docId = firestoreId || String(record.id);
        await setDoc(doc(db, 'scouting_data', docId), cleanPayload);
        const syncedList = updated.map(item => String(item.id) === String(record.id) ? { ...item, synced: true, firestoreId: docId } : item);
        setHistory(syncedList);
        safeSetStorage('husky_scout_history', syncedList);
      } catch (e) {
        console.error(e);
        setSyncError(e.message || 'Failed to sync with Firebase.');
      }
    }
  };

  const updateApprovalStatus = async (record, status) => {
    if (!isLead) return;
    setSyncError('');
    const updatedRecord = { ...record, approvalStatus: status, approvedBy: currentUser, synced: false };
    const updated = history.map(h => String(h.id) === String(record.id) ? updatedRecord : h);
    setHistory(updated);
    safeSetStorage('husky_scout_history', updated);

    if (db && isOnline) {
      try {
        const { synced, firestoreId, ...toUpload } = updatedRecord;
        const docId = firestoreId || String(updatedRecord.id);
        await setDoc(doc(db, 'scouting_data', docId), sanitizeForFirestore(toUpload));
        const syncedList = updated.map(item => String(item.id) === String(record.id) ? { ...item, synced: true, firestoreId: docId } : item);
        setHistory(syncedList);
        safeSetStorage('husky_scout_history', syncedList);
      } catch (e) {
        console.error(e);
        setSyncError(e.message || 'Failed to sync with Firebase.');
      }
    }
  };

  const approveScouterPending = async (name) => {
    if (!isLead) return;
    setSyncError('');
    const targetIds = new Set(
      history
        .filter(h => h.approvalStatus === 'pending' && (h.scouter || 'Unknown') === name)
        .map(p => String(p.id))
    );
    if (targetIds.size === 0) return;

    const updated = history.map(h => targetIds.has(String(h.id)) ? { ...h, approvalStatus: 'approved', approvedBy: currentUser, synced: false } : h);
    setHistory(updated);
    safeSetStorage('husky_scout_history', updated);

    if (db && isOnline) {
      const updatedCopy = [...updated];
      for (const item of updatedCopy) {
        if (targetIds.has(String(item.id))) {
          try {
            const { synced, firestoreId, ...toUpload } = item;
            const docId = firestoreId || String(item.id);
            await setDoc(doc(db, 'scouting_data', docId), sanitizeForFirestore(toUpload));
            item.synced = true;
            item.firestoreId = docId;
          } catch (e) {
            setSyncError(e.message || 'Failed to sync with Firebase.');
          }
        }
      }
      setHistory(updatedCopy);
      safeSetStorage('husky_scout_history', updatedCopy);
    }
  };

  const deleteScoutingRecord = async (record) => {
    if (!isLead && (record.scouter !== currentUser || record.approvalStatus !== 'pending')) return;
    const updated = history.filter(h => String(h.id) !== String(record.id));
    setHistory(updated);
    safeSetStorage('husky_scout_history', updated);

    if (db && isOnline) {
      try {
        const docId = record.firestoreId || String(record.id);
        await deleteDoc(doc(db, 'scouting_data', docId));
      } catch (e) { console.error(e); }
    }
  };

  const checkedCount = currentChecklist.filter(c => c.checked).length;
  const savedStratCount = Object.keys(eventStrategies).length;

  if (!currentUser) {
    return (
      <div style={styles.container}>
        <div style={{ maxWidth: '400px', margin: '40px auto', ...styles.card, textAlign: 'center' }}>
          <h1 style={{ fontSize: '24px', fontWeight: '900', margin: '4px 0 16px 0' }}>HUSKY<span style={{ color: theme.green }}>COMP</span></h1>
          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div>
              <label style={{ fontSize: '10px', color: theme.muted, display: 'block', textAlign: 'left', marginBottom: '5px' }}>NAME</label>
              {allLoginNames.length > 0 ? (
                <select style={styles.input} value={loginName} onChange={(e) => setLoginName(e.target.value)}>
                  {allLoginNames.map(name => <option key={name} value={name}>{name}</option>)}
                </select>
              ) : (
                <input type="text" style={styles.input} placeholder="Name" value={loginName} onChange={(e) => setLoginName(e.target.value)} required />
              )}
            </div>
            <div>
              <label style={{ fontSize: '10px', color: theme.muted, display: 'block', textAlign: 'left', marginBottom: '5px' }}>PASSWORD</label>
              <input type="password" style={styles.input} value={loginPass} onChange={(e) => setLoginPass(e.target.value)} required />
            </div>
            {loginError && <span style={{ color: '#ef4444', fontSize: '12px', fontWeight: 'bold' }}>{loginError}</span>}
            <button type="submit" style={styles.btn}>Log In</button>
          </form>
          <div style={{ marginTop: '12px', fontSize: '12px', fontWeight: 'bold', color: isOnline ? theme.green : '#F59E0B' }}>
            {isOnline ? 'Online Mode' : 'Offline Mode'}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={styles.container}>
      <header style={{ maxWidth: '500px', margin: '0 auto 12px auto', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h1
            onClick={() => { setShowOurMatches(false); setActiveSection('home'); }}
            style={{ fontSize: '20px', fontWeight: '900', margin: 0, letterSpacing: '0.5px', cursor: 'pointer' }}
          >
            HUSKY<span style={{ color: theme.green }}>COMP</span>
          </h1>
          <div style={{ fontSize: '12px', color: theme.muted, marginTop: '2px' }}>
            {currentUser} · <span onClick={handleLogout} style={{ color: theme.red, cursor: 'pointer', fontWeight: '600' }}>Logout</span>
          </div>
        </div>
        <div style={{
          padding: '5px 10px',
          borderRadius: '999px',
          fontSize: '11px',
          fontWeight: '800',
          backgroundColor: isOnline ? '#22C55E22' : '#F59E0B22',
          color: isOnline ? theme.green : '#F59E0B',
          border: `1px solid ${isOnline ? '#22C55E55' : '#F59E0B55'}`
        }}>
          ● {isOnline ? 'ONLINE' : 'OFFLINE'}
        </div>
      </header>

      {(activeSection !== 'home' || showOurMatches) && (
        <nav style={{ maxWidth: '500px', margin: '0 auto 14px auto', display: 'flex', gap: '6px', alignItems: 'center' }}>
          <button
            type="button"
            onClick={() => { setShowOurMatches(false); setActiveSection('home'); }}
            style={{
              padding: '10px',
              borderRadius: '12px',
              fontWeight: 'bold',
              cursor: 'pointer',
              fontSize: '11px',
              backgroundColor: '#0F172A',
              color: theme.muted,
              border: `1px solid ${theme.border}`,
              flexShrink: 0
            }}
          >
            ← Home
          </button>
          <button
            type="button"
            onClick={() => { setShowOurMatches(false); setActiveSection('scout'); }}
            style={{ ...styles.pickerBtn(activeSection === 'scout' && !showOurMatches), padding: '10px 6px', fontSize: '11px' }}
          >
            SCOUT
          </button>
          <button
            type="button"
            onClick={() => { setShowOurMatches(false); setActiveSection('check'); }}
            style={{ ...styles.pickerBtn(activeSection === 'check' && !showOurMatches), padding: '10px 6px', fontSize: '11px' }}
          >
            CHECK
          </button>
          <button
            type="button"
            onClick={() => { setShowOurMatches(false); setActiveSection('strat'); }}
            style={{ ...styles.pickerBtn(activeSection === 'strat' && !showOurMatches), padding: '10px 6px', fontSize: '11px' }}
          >
            STRAT
          </button>
        </nav>
      )}

      <main style={{ maxWidth: '500px', margin: '0 auto' }}>
        {unsyncedCount > 0 && (
          <div style={{ ...styles.card, border: '1px solid #F59E0B', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#F59E0B' }}>{unsyncedCount} DATA SAVED ON DEVICE</span>
            {isOnline && db && (
              <button onClick={pushUnsyncedDataAndClearTest} style={{ ...styles.btn, padding: '12px', fontSize: '12px', backgroundColor: '#F59E0B', color: 'black' }}>
                SYNC DATA NOW
              </button>
            )}
            {syncError && (
              <div style={{ fontSize: '11px', color: theme.red, fontWeight: 'bold' }}>
                {syncError}
              </div>
            )}
          </div>
        )}

        {pitAlertBanner && (
          <div style={{
            ...styles.card,
            border: `1px solid ${pitAlertBanner.severity === 'red' ? theme.red : (pitAlertBanner.severity === 'green' ? theme.green : theme.amber)}`,
            borderLeft: `4px solid ${pitAlertBanner.severity === 'red' ? theme.red : (pitAlertBanner.severity === 'green' ? theme.green : theme.amber)}`,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '10px'
          }}>
            <div>
              <div style={{ fontSize: '12px', fontWeight: '900', color: pitAlertBanner.severity === 'red' ? theme.red : (pitAlertBanner.severity === 'green' ? theme.green : theme.amber) }}>
                {pitAlertBanner.title}
              </div>
              <div style={{ fontSize: '12px', color: theme.text, marginTop: '2px' }}>{pitAlertBanner.message}</div>
            </div>
            <button
              type="button"
              onClick={() => setPitAlertBanner(null)}
              style={{ background: 'none', border: 'none', color: theme.muted, fontSize: '16px', fontWeight: 'bold', cursor: 'pointer', flexShrink: 0 }}
            >
              ×
            </button>
          </div>
        )}

        {showOurMatches ? (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '15px' }}>
              <button onClick={() => setShowOurMatches(false)} style={{ background: 'none', border: 'none', color: theme.muted, cursor: 'pointer' }}>← Back</button>
              <span style={{ fontWeight: 'bold', color: '#EC4899' }}>4585 MATCHES</span>
            </div>
            {ourMatches.length === 0 ? (
              <div style={{ ...styles.card, textAlign: 'center', color: theme.muted }}>
                No Team 4585 matches loaded.
              </div>
            ) : (
              ourMatches.map(m => {
                const redTeams = getAllianceTeams(m, 'red');
                const blueTeams = getAllianceTeams(m, 'blue');
                const isRed = redTeams.includes('4585');
                const schedItem = schedule.find(s => String(s.matchNum) === String(m.match_number));
                const matchTime = formatMatchClock(m.actual_time || m.predicted_time || m.time);
                const hasStrat = Boolean(eventStrategies[String(m.match_number)]);
                return (
                  <div key={m.match_number} style={{ ...styles.card, borderLeft: `4px solid ${isRed ? '#EF4444' : '#3B82F6'}` }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '6px', gap: '8px' }}>
                      <div>
                        <div style={{ fontWeight: 'bold' }}>Match QM {m.match_number}</div>
                        <div style={{ fontSize: '11px', color: theme.muted, marginTop: '2px', fontWeight: '600' }}>
                          {matchTime || 'Time TBD'}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                        {schedItem && (
                          <span style={{
                            fontSize: '10px',
                            fontWeight: '800',
                            padding: '3px 7px',
                            borderRadius: '6px',
                            backgroundColor: schedItem.status === 'completed' ? '#22C55E22' : (schedItem.status === 'upcoming' ? '#F59E0B22' : '#0F172A'),
                            color: schedItem.status === 'completed' ? theme.green : (schedItem.status === 'missed' ? theme.muted : (schedItem.status === 'upcoming' ? theme.amber : theme.muted)),
                            border: `1px solid ${schedItem.status === 'completed' ? '#22C55E55' : (schedItem.status === 'upcoming' ? '#F59E0B55' : theme.border)}`
                          }}>
                            {schedItem.status === 'completed' ? '✓ Pit Done' : (schedItem.status === 'missed' ? 'Completed' : (schedItem.status === 'upcoming' ? 'Checklist Due' : 'Before Start'))}
                          </span>
                        )}
                        <span style={{ fontSize: '12px', color: isRed ? '#EF4444' : '#3B82F6', fontWeight: 'bold' }}>
                          {isRed ? 'RED' : 'BLUE'}
                        </span>
                      </div>
                    </div>
                    {schedItem && schedItem.status !== 'completed' && (
                      <div style={{ fontSize: '11px', color: schedItem.status === 'upcoming' ? theme.amber : theme.muted, marginBottom: '8px', fontWeight: '700' }}>
                        {schedItem.statusNote}
                      </div>
                    )}
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                      <div style={{ padding: '8px', borderRadius: '12px', backgroundColor: '#EF44441F', border: '1px solid #EF44443F' }}>
                        <div style={{ fontSize: '10px', color: '#EF4444', fontWeight: 'bold', marginBottom: '4px' }}>RED</div>
                        {redTeams.map(num => <div key={num} style={{ fontSize: '13px', fontWeight: num === '4585' ? 'bold' : 'normal', color: num === '4585' ? theme.green : 'white' }}>Team {num} {num === '4585' && '★'}</div>)}
                      </div>
                      <div style={{ padding: '8px', borderRadius: '12px', backgroundColor: '#3B82F61F', border: '1px solid #3B82F63F' }}>
                        <div style={{ fontSize: '10px', color: '#3B82F6', fontWeight: 'bold', marginBottom: '4px' }}>BLUE</div>
                        {blueTeams.map(num => <div key={num} style={{ fontSize: '13px', fontWeight: num === '4585' ? 'bold' : 'normal', color: num === '4585' ? theme.green : 'white' }}>Team {num} {num === '4585' && '★'}</div>)}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
                      <button
                        type="button"
                        onClick={() => { setStratMatchNum(String(m.match_number)); setShowOurMatches(false); setActiveSection('strat'); }}
                        style={{ ...styles.btnOutline, padding: '9px', fontSize: '12px', borderColor: '#8B5CF6', color: '#C4B5FD', flex: 1 }}
                      >
                        {hasStrat ? 'View Strat ✓ →' : 'Strat →'}
                      </button>
                      {schedItem?.status === 'upcoming' && !isEventEnded && (
                        <button
                          type="button"
                          onClick={() => { setShowOurMatches(false); setActiveSection('check'); setCheckTab('check'); }}
                          style={{ ...styles.btn, padding: '9px', fontSize: '12px', flex: 1 }}
                        >
                          Pit Checklist →
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : activeSection === 'home' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ ...styles.card, marginBottom: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '10px', color: theme.muted, fontWeight: '800', letterSpacing: '0.5px' }}>ACTIVE EVENT</div>
                  <div style={{ fontSize: '14px', fontWeight: '800', color: theme.text, marginTop: '2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {activeEventDetails ? activeEventDetails.name : (activeEventKey || 'Test Event')}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                  <span style={{
                    padding: '4px 8px',
                    borderRadius: '8px',
                    fontSize: '10px',
                    fontWeight: '800',
                    backgroundColor: appMode === 'active' ? '#22C55E22' : (appMode === 'preevent' ? '#3B82F622' : '#F59E0B22'),
                    color: appMode === 'active' ? theme.green : (appMode === 'preevent' ? '#3B82F6' : '#F59E0B'),
                    border: `1px solid ${appMode === 'active' ? '#22C55E55' : (appMode === 'preevent' ? '#3B82F655' : '#F59E0B55')}`
                  }}>
                    {appMode === 'test' && 'TEST MODE'}
                    {appMode === 'preevent' && 'PRE-EVENT'}
                    {appMode === 'active' && 'ACTIVE'}
                  </span>
                  {isLead && (
                    <label style={{ fontSize: '11px', color: theme.muted, display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={globalSettings.manualEventMode}
                        onChange={e => updateGlobalSettings({ manualEventMode: e.target.checked, manualEventKey: '' }, true)}
                        style={{ accentColor: theme.green }}
                      />
                      Manual
                    </label>
                  )}
                </div>
              </div>

              {isLead && globalSettings.manualEventMode && (
                <input
                  style={{ ...styles.input, marginTop: '10px', padding: '10px 12px', fontSize: '14px' }}
                  placeholder="Event Code (e.g. 2026utwv)"
                  value={globalSettings.manualEventKey}
                  onChange={e => updateGlobalSettings({ manualEventKey: e.target.value })}
                />
              )}

              {tbaError && (
                <div style={{ marginTop: '8px', fontSize: '11px', color: theme.red, fontWeight: 'bold' }}>
                  TBA: {tbaError}
                </div>
              )}
            </div>

            <div style={{
              ...styles.card,
              marginBottom: 0,
              border: `1px solid ${isEventEnded ? theme.border : (systemClearToGo ? '#22C55E66' : '#F59E0B66')}`,
              borderLeft: `4px solid ${isEventEnded ? theme.muted : (systemClearToGo ? theme.green : theme.amber)}`,
              backgroundColor: '#162032'
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '10px', fontWeight: '900', color: isEventEnded ? theme.muted : (systemClearToGo ? theme.green : theme.amber), letterSpacing: '0.5px' }}>
                  {isPracticeMode ? 'PIT PRACTICE STATUS' : 'NEXT 4585 MATCH'}
                </span>
                <span
                  onClick={() => setShowOurMatches(true)}
                  style={{ fontSize: '11px', color: theme.muted, cursor: 'pointer', fontWeight: '700' }}
                >
                  All 4585 Matches ({ourMatches.length}) ›
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
                <div>
                  <div style={{ fontSize: '17px', fontWeight: '900' }}>
                    {isEventEnded ? 'No Upcoming Matches' : currentSessionLabel}
                    {!isEventEnded && (
                      <span style={{
                        marginLeft: '8px',
                        fontSize: '10px',
                        fontWeight: '900',
                        padding: '3px 7px',
                        borderRadius: '6px',
                        backgroundColor: systemClearToGo ? '#22C55E22' : '#EF444422',
                        color: systemClearToGo ? theme.green : theme.red,
                        border: `1px solid ${systemClearToGo ? '#22C55E55' : '#EF444455'}`
                      }}>
                        {systemClearToGo ? 'GO' : 'INCOMPLETE'}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: '12px', color: theme.muted, marginTop: '3px', fontWeight: '600' }}>
                    {isPracticeMode
                      ? `${checkedCount}/${currentChecklist.length} Checked`
                      : (isEventEnded
                        ? `${ourMatches.length} Matches Completed on TBA`
                        : (activeMatchObj.matchNum
                          ? `${activeMatchObj.timeLabel} · ${checkedCount}/${currentChecklist.length} Checked`
                          : (allOurMatchesCompletedOnTba
                            ? `Quals Complete · Playoff Ready · ${checkedCount}/${currentChecklist.length} Checked`
                            : `Complete before start · ${checkedCount}/${currentChecklist.length} Checked`)))}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => { setActiveSection('check'); setCheckTab('check'); }}
                  style={{
                    padding: '10px 14px',
                    borderRadius: '12px',
                    border: 'none',
                    backgroundColor: theme.green,
                    color: '#052e16',
                    fontWeight: '900',
                    fontSize: '13px',
                    cursor: 'pointer',
                    flexShrink: 0
                  }}
                >
                  Checklist →
                </button>
              </div>
            </div>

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
                    onClick={() => { setActiveSection('scout'); setScoutView('myAssignments'); }}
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
                      setStationSlot(nextAssignedMatch.slot);
                      setMatchData({ ...EMPTY_MATCH, match: String(nextAssignedMatch.matchNumber), team: nextAssignedMatch.team || '', alliance: nextAssignedMatch.alliance || 'red', autoStartPos: null });
                      setActiveSection('scout');
                      setScoutView('match');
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

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <button
                type="button"
                onClick={() => { setActiveSection('scout'); setScoutView('menu'); }}
                style={styles.tile(theme.green)}
              >
                <div style={{ fontSize: '15px', fontWeight: '900' }}>HUSKYSCOUT</div>
                <div style={{ fontSize: '11px', color: theme.muted }}>
                  Match, Pit & Analytics
                </div>
              </button>

              <button
                type="button"
                onClick={() => { setActiveSection('check'); setCheckTab('check'); }}
                style={styles.tile(theme.amber)}
              >
                <div style={{ fontSize: '15px', fontWeight: '900' }}>HUSKYCHECK</div>
                <div style={{ fontSize: '11px', color: theme.muted }}>
                  {isEventEnded ? 'Event Completed' : `${checkedCount}/${currentChecklist.length} Checked · ${currentSessionLabel}`}
                </div>
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <button
                type="button"
                onClick={() => setActiveSection('strat')}
                style={styles.tile('#8B5CF6')}
              >
                <div style={{ fontSize: '15px', fontWeight: '900' }}>HUSKYSTRAT</div>
                <div style={{ fontSize: '11px', color: theme.muted }}>
                  {savedStratCount > 0 ? `${savedStratCount} Saved Plans · Board` : 'Matchup & Whiteboard'}
                </div>
              </button>

              <button
                type="button"
                onClick={() => setShowOurMatches(true)}
                style={styles.tile('#EC4899')}
              >
                <div style={{ fontSize: '14px', fontWeight: '900' }}>4585 MATCHES</div>
                <div style={{ fontSize: '11px', color: theme.muted }}>
                  {ourMatches.length > 0 ? `${ourMatches.length} Matches (QM ${ourMatches[0].match_number}+)` : 'No matches loaded'}
                </div>
              </button>
            </div>
          </div>
        ) : activeSection === 'scout' ? (
          <HuskyScout
            db={db}
            firebaseConfig={firebaseConfig}
            currentUser={currentUser}
            userRole={userRole}
            isLead={isLead}
            isOnline={isOnline}
            todayStr={todayStr}
            events={events}
            appMode={appMode}
            resolvedEvent={resolvedEvent}
            matches={matches}
            oprs={oprs}
            dprs={dprs}
            ccwms={ccwms}
            rankings={rankings}
            tbaError={tbaError}
            history={history}
            saveScoutingRecord={saveScoutingRecord}
            updateApprovalStatus={updateApprovalStatus}
            approveScouterPending={approveScouterPending}
            deleteScoutingRecord={deleteScoutingRecord}
            customOrders={customOrders}
            setCustomOrders={setCustomOrders}
            teamCategories={teamCategories}
            setTeamCategories={setTeamCategories}
            updateFirebasePicklist={updateFirebasePicklist}
            eventAssignments={eventAssignments}
            saveEventAssignments={saveEventAssignments}
            myAssignedMatches={myAssignedMatches}
            nextAssignedMatch={nextAssignedMatch}
            allLoginNames={allLoginNames}
            view={scoutView}
            setView={setScoutView}
            stationSlot={stationSlot}
            setStationSlot={setStationSlot}
            matchData={matchData}
            setMatchData={setMatchData}
            editingRecord={editingRecord}
            setEditingRecord={setEditingRecord}
            editReturnView={editReturnView}
            setEditReturnView={setEditReturnView}
            theme={theme}
            styles={styles}
          />
        ) : activeSection === 'check' ? (
          <HuskyCheck
            isLead={isLead}
            isPracticeMode={isPracticeMode}
            isEventEnded={isEventEnded}
            checkTab={checkTab}
            setCheckTab={setCheckTab}
            currentChecklist={currentChecklist}
            handleCheckToggle={handleCheckToggle}
            handleFlagToggle={handleFlagToggle}
            handleResetChecklist={handleResetChecklist}
            selectedBattery={selectedBattery}
            setSelectedBattery={setSelectedBattery}
            batteryData={batteryData}
            handleBatteryChange={handleBatteryChange}
            batteryStates={batteryStates}
            transitionBatteryState={transitionBatteryState}
            batteryHealthAlerts={batteryHealthAlerts}
            schedule={schedule}
            targetMatchInput={targetMatchInput}
            handleTargetMatchChange={handleTargetMatchChange}
            targetMatchCompletedOnTba={targetMatchCompletedOnTba}
            targetMatchDone={targetMatchDone}
            targetMatchClockTime={targetMatchClockTime}
            activeMatchObj={activeMatchObj}
            secondsToMatch={secondsToMatch}
            isTenMinWarning={isTenMinWarning}
            systemClearToGo={systemClearToGo}
            batteryFilled={batteryFilled}
            compHistory={compHistory}
            practiceHistory={practiceHistory}
            handleLogMatch={handleLogMatch}
            notificationPermission={notificationPermission}
            enableSystemNotifications={enableSystemNotifications}
            parseBatteryFromQr={parseBatteryFromQr}
            theme={theme}
            styles={styles}
          />
        ) : (
          <HuskyStrat
            isLead={isLead}
            isOnline={isOnline}
            resolvedEvent={resolvedEvent}
            matches={matches}
            ourMatches={ourMatches}
            schedule={schedule}
            oprs={oprs}
            dprs={dprs}
            ccwms={ccwms}
            rankings={rankings}
            history={history}
            eventStrategies={eventStrategies}
            saveMatchStrategy={saveMatchStrategy}
            stratMatchNum={stratMatchNum}
            setStratMatchNum={setStratMatchNum}
            theme={theme}
            styles={styles}
          />
        )}
      </main>
    </div>
  );
};

const rootElement = document.getElementById('root');
if (rootElement) ReactDOM.createRoot(rootElement).render(<HuskyComp />);

export default HuskyComp;