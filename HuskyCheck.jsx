import React, { useState, useEffect, useRef } from 'react';

const CATEGORIES = ['Mechanical', 'Electrical', 'Pneumatics', 'Controls & Code'];
const BATTERY_LIST = ['Battery #1', 'Battery #2', 'Battery #3', 'Battery #4'];
const BATTERY_STATES = {
  CHARGING: { label: 'CHARGING', color: '#F59E0B', bg: '#78350F' },
  READY: { label: 'READY', color: '#22C55E', bg: '#064E3B' },
  IN_USE: { label: 'IN USE', color: '#3B82F6', bg: '#1E3A8A' },
  DEPLETED: { label: 'DEPLETED', color: '#EF4444', bg: '#7F1D1D' }
};

const HuskyCheck = ({
  isLead,
  isPracticeMode,
  isEventEnded,
  checkTab,
  setCheckTab,
  currentChecklist,
  handleCheckToggle,
  handleFlagToggle,
  handleResetChecklist,
  selectedBattery,
  setSelectedBattery,
  batteryData,
  handleBatteryChange,
  batteryStates,
  transitionBatteryState,
  batteryHealthAlerts,
  schedule,
  targetMatchInput,
  handleTargetMatchChange,
  targetMatchCompletedOnTba,
  targetMatchDone,
  targetMatchClockTime,
  activeMatchObj,
  secondsToMatch,
  isTenMinWarning,
  systemClearToGo,
  batteryFilled,
  compHistory,
  practiceHistory,
  handleLogMatch,
  notificationPermission,
  enableSystemNotifications,
  parseBatteryFromQr,
  theme,
  styles
}) => {
  const [selectedSubCat, setSelectedSubCat] = useState('Mechanical');
  const [customMatchMode, setCustomMatchMode] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [qrInput, setQrInput] = useState('');
  const [qrError, setQrError] = useState('');
  const [cameraSupported, setCameraSupported] = useState(false);

  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const scanTimerRef = useRef(null);

  const canEdit = isLead && !isEventEnded;
  const isSubmitLocked = isEventEnded || targetMatchCompletedOnTba;
  const isInSchedule = schedule.some(s => String(s.matchNum) === String(targetMatchInput));
  const showCustomInput = !isPracticeMode && (schedule.length === 0 || customMatchMode || (!isInSchedule && Boolean(targetMatchInput)));

  const stopScanner = () => {
    if (scanTimerRef.current) {
      clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => {
    if (!qrModalOpen) {
      stopScanner();
      return;
    }

    let cancelled = false;
    const startCameraScanner = async () => {
      setQrError('');
      const hasDetector = typeof window !== 'undefined' && 'BarcodeDetector' in window;
      const hasMedia = typeof navigator !== 'undefined' && navigator.mediaDevices && navigator.mediaDevices.getUserMedia;
      setCameraSupported(Boolean(hasDetector && hasMedia));

      if (!hasDetector || !hasMedia) {
        setQrError('Live QR camera detection is not supported on this browser. Select a battery below or paste QR text.');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (cancelled) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        scanTimerRef.current = setInterval(async () => {
          if (!videoRef.current || videoRef.current.readyState < 2) return;
          try {
            const barcodes = await detector.detect(videoRef.current);
            if (barcodes && barcodes.length > 0) {
              const matched = parseBatteryFromQr(barcodes[0].rawValue);
              if (matched) {
                setSelectedBattery(matched);
                setQrModalOpen(false);
              } else {
                setQrError(`Unrecognized QR: "${barcodes[0].rawValue}"`);
              }
            }
          } catch (e) {}
        }, 350);
      } catch (err) {
        setQrError('Camera access unavailable. Select a battery below or paste QR text.');
      }
    };

    startCameraScanner();
    return () => {
      cancelled = true;
      stopScanner();
    };
  }, [qrModalOpen, parseBatteryFromQr, setSelectedBattery]);

  const handleManualQrApply = (e) => {
    e.preventDefault();
    const matched = parseBatteryFromQr(qrInput);
    if (matched) {
      setSelectedBattery(matched);
      setQrInput('');
      setQrError('');
      setQrModalOpen(false);
    } else {
      setQrError('Enter Battery #1–#4, 1–4, or a ?battery= URL.');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      {isTenMinWarning && (
        <div style={{
          ...styles.card,
          marginBottom: 0,
          backgroundColor: systemClearToGo ? '#064E3B' : '#7F1D1D',
          border: `1px solid ${systemClearToGo ? theme.green : theme.red}`,
          textAlign: 'center'
        }}>
          <div style={{ fontSize: '16px', fontWeight: '900', color: systemClearToGo ? theme.green : '#FFAAAA' }}>
            {systemClearToGo ? 'ALL SUB-SYSTEMS GO' : 'METRICS INCOMPLETE'}
          </div>
          <div style={{ fontSize: '12px', color: theme.text, marginTop: '4px' }}>
            Match #{activeMatchObj.matchNum} ({activeMatchObj.clockTime || 'Soon'}) in {Math.floor(secondsToMatch / 60)}m {secondsToMatch % 60}s
          </div>
        </div>
      )}

      {canEdit && (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          {notificationPermission !== 'granted' ? (
            <button
              type="button"
              onClick={enableSystemNotifications}
              style={{ padding: '6px 10px', borderRadius: '8px', backgroundColor: '#78350F', color: '#F59E0B', border: '1px solid #F59E0B', fontSize: '11px', fontWeight: '800', cursor: 'pointer' }}
            >
              Enable Pit Push Notifications
            </button>
          ) : (
            <span style={{ color: theme.green, fontSize: '11px', fontWeight: '800' }}>● Pit Push Notifications Online</span>
          )}
        </div>
      )}

      <div style={{ display: 'flex', gap: '8px' }}>
        <button type="button" onClick={() => setCheckTab('check')} style={styles.pickerBtn(checkTab === 'check')}>
          {isPracticeMode ? 'PRACTICE CHECKLIST' : 'PIT CHECKLIST'}
        </button>
        <button type="button" onClick={() => setCheckTab('analytics')} style={styles.pickerBtn(checkTab === 'analytics')}>
          BATTERY & LOGS
        </button>
      </div>

      {checkTab === 'check' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', opacity: isEventEnded ? 0.6 : 1 }}>
          <div style={{ ...styles.card, marginBottom: 0 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.2fr', gap: '10px', marginBottom: '8px' }}>
              <div>
                <label style={{ fontSize: '10px', color: theme.muted, fontWeight: '800', display: 'block', marginBottom: '4px' }}>TARGET MATCH</label>
                {isPracticeMode ? (
                  <input style={{ ...styles.input, color: theme.green, fontWeight: '800', padding: '10px 12px', fontSize: '14px' }} value="Practice Session" readOnly />
                ) : showCustomInput ? (
                  <div style={{ display: 'flex', alignItems: 'center', ...styles.input, padding: '0 10px', gap: '4px', opacity: canEdit ? 1 : 0.65 }}>
                    <span style={{ color: canEdit ? theme.green : theme.muted, fontWeight: '800', fontSize: '14px', flexShrink: 0 }}>Match #</span>
                    <input
                      type="number"
                      min={1}
                      disabled={!canEdit}
                      value={targetMatchInput}
                      onChange={e => handleTargetMatchChange(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '10px 0',
                        border: 'none',
                        backgroundColor: 'transparent',
                        color: canEdit ? theme.green : theme.muted,
                        fontWeight: '800',
                        fontSize: '14px',
                        outline: 'none',
                        cursor: canEdit ? 'text' : 'not-allowed'
                      }}
                    />
                    {schedule.length > 0 && canEdit && (
                      <button
                        type="button"
                        onClick={() => {
                          setCustomMatchMode(false);
                          const nextOpen = schedule.find(s => !s.completedOnTba);
                          if (nextOpen) handleTargetMatchChange(nextOpen.matchNum);
                        }}
                        style={{ background: 'none', border: 'none', color: theme.muted, fontSize: '11px', fontWeight: '700', cursor: 'pointer', flexShrink: 0 }}
                      >
                        List
                      </button>
                    )}
                  </div>
                ) : (
                  <select
                    style={{
                      ...styles.input,
                      padding: '10px 12px',
                      fontSize: '14px',
                      color: canEdit && !targetMatchCompletedOnTba ? theme.green : theme.muted,
                      fontWeight: '800',
                      opacity: canEdit ? 1 : 0.65,
                      cursor: canEdit ? 'pointer' : 'not-allowed'
                    }}
                    disabled={!canEdit}
                    value={targetMatchInput}
                    onChange={e => {
                      if (e.target.value === '__custom__') {
                        setCustomMatchMode(true);
                      } else {
                        setCustomMatchMode(false);
                        handleTargetMatchChange(e.target.value);
                      }
                    }}
                  >
                    {schedule.map(s => (
                      <option
                        key={s.matchNum}
                        value={s.matchNum}
                        disabled={s.completedOnTba}
                        style={{ color: s.completedOnTba ? '#64748B' : 'white' }}
                      >
                        QM {s.matchNum}{s.clockTime ? ` · ${s.clockTime}` : ''}{s.completedOnTba ? ' (Completed)' : (s.status === 'completed' ? ' (Pit Done)' : '')}
                      </option>
                    ))}
                    <option value="__custom__" style={{ color: 'white' }}>Playoff / Custom Match #</option>
                  </select>
                )}
              </div>
              <div>
                <label style={{ fontSize: '10px', color: theme.muted, fontWeight: '800', display: 'block', marginBottom: '4px' }}>BATTERY</label>
                <select
                  style={{ ...styles.input, padding: '10px 12px', fontSize: '14px', opacity: canEdit ? 1 : 0.65, cursor: canEdit ? 'pointer' : 'not-allowed' }}
                  value={selectedBattery}
                  disabled={!canEdit}
                  onChange={e => setSelectedBattery(e.target.value)}
                >
                  {BATTERY_LIST.map(b => {
                    const currentState = batteryStates[b] || 'READY';
                    const stateLabel = BATTERY_STATES[currentState]?.label || currentState;
                    const hasAlert = batteryHealthAlerts[b] ? ' ⚠️' : '';
                    return (
                      <option key={b} value={b}>
                        {b} [{stateLabel}]{hasAlert}
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>

            {!isPracticeMode && (
              <div style={{
                fontSize: '11px',
                fontWeight: '700',
                marginBottom: canEdit ? '10px' : '0',
                color: isEventEnded || targetMatchCompletedOnTba ? theme.muted : (targetMatchDone ? theme.green : theme.amber)
              }}>
                {isEventEnded
                  ? 'Event ended on TBA.'
                  : (targetMatchCompletedOnTba
                    ? `Match #${targetMatchInput || '1'} completed on TBA${targetMatchClockTime ? ` (${targetMatchClockTime})` : ''}.`
                    : (targetMatchDone
                      ? `✓ Match #${targetMatchInput || '1'} already checklisted${targetMatchClockTime ? ` (${targetMatchClockTime})` : ''}.`
                      : `${targetMatchClockTime ? `${targetMatchClockTime} · ` : ''}Complete checklist before match starts.`))}
              </div>
            )}

            {canEdit && (
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => { setQrError(''); setQrModalOpen(true); }}
                  style={{ ...styles.btnOutline, padding: '10px', fontSize: '12px', flex: 1 }}
                >
                  SCAN BATTERY QR
                </button>
                <button
                  type="button"
                  onClick={handleResetChecklist}
                  style={{ ...styles.pickerBtn(false), flex: 0.6, color: theme.muted }}
                >
                  Reset Boxes
                </button>
              </div>
            )}
          </div>

          {qrModalOpen && canEdit && (
            <div style={{ ...styles.card, marginBottom: 0, border: `1px solid ${theme.green}` }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                <span style={{ fontSize: '13px', fontWeight: '900', color: theme.green }}>SCAN BATTERY QR</span>
                <button type="button" onClick={() => setQrModalOpen(false)} style={{ background: 'none', border: 'none', color: theme.muted, cursor: 'pointer', fontWeight: 'bold' }}>Close ×</button>
              </div>

              {cameraSupported && (
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  style={{ width: '100%', maxHeight: '220px', borderRadius: '12px', backgroundColor: '#0F172A', objectFit: 'cover', marginBottom: '10px' }}
                />
              )}

              {qrError && (
                <div style={{ fontSize: '11px', color: theme.amber, marginBottom: '10px', fontWeight: 'bold' }}>
                  {qrError}
                </div>
              )}

              <form onSubmit={handleManualQrApply} style={{ display: 'flex', gap: '8px', marginBottom: '10px' }}>
                <input
                  style={{ ...styles.input, padding: '10px', fontSize: '13px' }}
                  placeholder="Paste QR text or battery # (1-4)"
                  value={qrInput}
                  onChange={e => setQrInput(e.target.value)}
                />
                <button type="submit" style={{ ...styles.btn, width: 'auto', padding: '10px 14px', fontSize: '12px' }}>Set</button>
              </form>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                {BATTERY_LIST.map(b => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => { setSelectedBattery(b); setQrModalOpen(false); }}
                    style={styles.pickerBtn(selectedBattery === b)}
                  >
                    {b}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
            {CATEGORIES.map(cat => (
              <button key={cat} type="button" onClick={() => setSelectedSubCat(cat)} style={styles.pickerBtn(selectedSubCat === cat)}>
                {cat} ({currentChecklist.filter(i => i.cat === cat && i.checked).length}/{currentChecklist.filter(i => i.cat === cat).length})
              </button>
            ))}
          </div>

          <div style={{ ...styles.card, marginBottom: 0, borderLeft: `4px solid ${theme.green}` }}>
            <h3 style={{ margin: '0 0 10px 0', fontSize: '14px', fontWeight: '900' }}>
              {selectedSubCat.toUpperCase()}
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {currentChecklist.filter(item => item.cat === selectedSubCat).map(item => (
                <div
                  key={item.id}
                  style={{
                    ...styles.subCard,
                    padding: '10px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px',
                    border: `1px solid ${item.isFlagged ? theme.red : theme.border}`,
                    backgroundColor: item.isFlagged ? '#7F1D1D44' : '#0F172A'
                  }}
                >
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: '13px', textDecoration: item.checked ? 'line-through' : 'none', color: item.isFlagged ? theme.red : (item.checked ? theme.muted : theme.text), fontWeight: item.isFlagged ? 'bold' : '600' }}>
                      {item.task}
                      {item.checkedBy && <span style={{ fontSize: '11px', color: theme.amber, fontWeight: 'bold', marginLeft: '6px' }}>[{item.checkedBy}]</span>}
                    </div>
                    <div style={{ fontSize: '10px', color: theme.green, marginTop: '3px', fontWeight: 'bold' }}>
                      Tool/Method: {item.tool}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                    {(canEdit || item.isFlagged) && (
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => handleFlagToggle(item.id)}
                        style={{
                          padding: '5px 8px',
                          borderRadius: '8px',
                          fontSize: '10px',
                          fontWeight: 'bold',
                          border: 'none',
                          color: 'white',
                          backgroundColor: item.isFlagged ? theme.red : '#334155',
                          cursor: canEdit ? 'pointer' : 'not-allowed'
                        }}
                      >
                        ALERT
                      </button>
                    )}
                    <input
                      type="checkbox"
                      checked={item.checked}
                      disabled={!canEdit}
                      onChange={() => handleCheckToggle(item.id)}
                      style={{ width: '22px', height: '22px', accentColor: theme.green, cursor: canEdit ? 'pointer' : 'not-allowed' }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div style={{ ...styles.card, marginBottom: 0, borderLeft: `4px solid ${batteryFilled ? theme.green : theme.amber}` }}>
            <h3 style={{ margin: '0 0 12px 0', fontSize: '14px', fontWeight: '900' }}>
              {isPracticeMode ? 'PRACTICE BATTERY METRICS' : 'COMPETITION BATTERY METRICS'}
            </h3>
            <div style={{ fontSize: '10px', color: theme.green, fontWeight: '900', marginBottom: '6px' }}>PRE-USE</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px', marginBottom: '12px' }}>
              <div><label style={{ fontSize: '10px', color: theme.muted }}>VOLTS</label><input disabled={!canEdit} placeholder="13.2" style={{ ...styles.input, padding: '10px', fontSize: '14px', cursor: canEdit ? 'text' : 'not-allowed' }} type="number" step="0.01" value={batteryData.preVolts} onChange={e => handleBatteryChange('preVolts', e.target.value)} /></div>
              <div><label style={{ fontSize: '10px', color: theme.muted }}>% CHARGE</label><input disabled={!canEdit} placeholder="100" style={{ ...styles.input, padding: '10px', fontSize: '14px', cursor: canEdit ? 'text' : 'not-allowed' }} type="number" value={batteryData.preCharge} onChange={e => handleBatteryChange('preCharge', e.target.value)} /></div>
              <div><label style={{ fontSize: '10px', color: theme.muted }}>R (mΩ)</label><input disabled={!canEdit} placeholder="14.1" style={{ ...styles.input, padding: '10px', fontSize: '14px', cursor: canEdit ? 'text' : 'not-allowed' }} type="number" step="0.1" value={batteryData.preResist} onChange={e => handleBatteryChange('preResist', e.target.value)} /></div>
            </div>
            <div style={{ fontSize: '10px', color: theme.amber, fontWeight: '900', marginBottom: '6px' }}>POST-USE</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px' }}>
              <div><label style={{ fontSize: '10px', color: theme.muted }}>VOLTS</label><input disabled={!canEdit} placeholder="12.0" style={{ ...styles.input, padding: '10px', fontSize: '14px', cursor: canEdit ? 'text' : 'not-allowed' }} type="number" step="0.01" value={batteryData.postVolts} onChange={e => handleBatteryChange('postVolts', e.target.value)} /></div>
              <div><label style={{ fontSize: '10px', color: theme.muted }}>% CHARGE</label><input disabled={!canEdit} placeholder="55" style={{ ...styles.input, padding: '10px', fontSize: '14px', cursor: canEdit ? 'text' : 'not-allowed' }} type="number" value={batteryData.postCharge} onChange={e => handleBatteryChange('postCharge', e.target.value)} /></div>
              <div><label style={{ fontSize: '10px', color: theme.muted }}>R (mΩ)</label><input disabled={!canEdit} placeholder="15.8" style={{ ...styles.input, padding: '10px', fontSize: '14px', cursor: canEdit ? 'text' : 'not-allowed' }} type="number" step="0.1" value={batteryData.postResist} onChange={e => handleBatteryChange('postResist', e.target.value)} /></div>
            </div>
          </div>

          {isLead && (
            <button
              type="button"
              disabled={isSubmitLocked}
              onClick={handleLogMatch}
              style={{
                ...styles.btn,
                backgroundColor: isSubmitLocked ? '#334155' : theme.green,
                color: isSubmitLocked ? theme.muted : '#052e16',
                opacity: isSubmitLocked ? 0.65 : 1,
                cursor: isSubmitLocked ? 'not-allowed' : 'pointer'
              }}
            >
              {isEventEnded ? 'EVENT COMPLETED' : (targetMatchCompletedOnTba ? 'MATCH COMPLETED ON TBA' : 'SUBMIT & ARCHIVE CHECKLIST')}
            </button>
          )}
        </div>
      )}

      {checkTab === 'analytics' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ ...styles.card, marginBottom: 0 }}>
            <h3 style={{ margin: '0 0 4px 0', fontSize: '15px', fontWeight: '900', color: theme.text }}>BATTERY POOL</h3>
            <p style={{ color: theme.muted, fontSize: '11px', margin: '0 0 12px 0' }}>
              {canEdit ? 'Tap a state to update all pit devices.' : 'Live battery status & resistance alerts.'}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {BATTERY_LIST.map(b => {
                const currentStatus = batteryStates[b] || 'READY';
                const currentCfg = BATTERY_STATES[currentStatus] || BATTERY_STATES.READY;
                const hasAlert = batteryHealthAlerts[b];
                return (
                  <div key={b} style={{ ...styles.subCard, padding: '10px', border: `1px solid ${hasAlert ? theme.red : theme.border}` }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: canEdit ? '8px' : '0' }}>
                      <span style={{ fontSize: '14px', fontWeight: 'bold' }}>
                        {b}
                        {hasAlert && <span style={{ color: theme.red, fontSize: '10px', marginLeft: '6px', fontWeight: '900' }}>⚠️ HIGH R</span>}
                      </span>
                      <span style={{ fontSize: '10px', fontWeight: '900', color: currentCfg.color, backgroundColor: currentCfg.bg, padding: '4px 8px', borderRadius: '8px' }}>
                        {currentCfg.label}
                      </span>
                    </div>
                    {canEdit && (
                      <div style={{ display: 'flex', gap: '6px' }}>
                        {Object.keys(BATTERY_STATES).map(stateKey => (
                          <button
                            key={stateKey}
                            type="button"
                            onClick={() => transitionBatteryState(b, stateKey)}
                            style={{
                              flex: 1,
                              padding: '6px 2px',
                              borderRadius: '8px',
                              fontSize: '10px',
                              fontWeight: 'bold',
                              cursor: 'pointer',
                              border: 'none',
                              backgroundColor: currentStatus === stateKey ? BATTERY_STATES[stateKey].color : theme.card,
                              color: currentStatus === stateKey ? '#0F172A' : theme.muted
                            }}
                          >
                            {BATTERY_STATES[stateKey].label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div style={{ ...styles.card, marginBottom: 0 }}>
            <h3 style={{ margin: '0 0 10px 0', fontSize: '14px', fontWeight: '900', color: theme.green }}>COMPETITION CHECKLIST LOGS</h3>
            {compHistory.length === 0 ? (
              <p style={{ color: theme.muted, fontSize: '12px', margin: 0 }}>No competition checklist logs yet.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {compHistory.map((entry, idx) => (
                  <div key={entry.id || entry.clientId || idx} style={{ ...styles.subCard, padding: '10px', fontSize: '12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 'bold' }}>
                      <span>{entry.sessionLabel} · {entry.batteryName}</span>
                      <span style={{ color: theme.green }}>{entry.completionPercentage}%</span>
                    </div>
                    <div style={{ color: theme.muted, fontSize: '11px', marginTop: '3px' }}>
                      Pre: {entry.batteryMetrics?.preVolts || '--'}V ({entry.batteryMetrics?.preResist || '--'}mΩ) | Post: {entry.batteryMetrics?.postVolts || '--'}V
                    </div>
                    <div style={{ color: theme.muted, fontSize: '10px', marginTop: '2px' }}>
                      {entry.loggedBy ? `By ${entry.loggedBy} · ` : ''}{entry.timestamp}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div style={{ ...styles.card, marginBottom: 0 }}>
            <h3 style={{ margin: '0 0 10px 0', fontSize: '14px', fontWeight: '900', color: theme.amber }}>PRACTICE SESSION LOGS</h3>
            {practiceHistory.length === 0 ? (
              <p style={{ color: theme.muted, fontSize: '12px', margin: 0 }}>No practice logs yet.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {practiceHistory.map((entry, idx) => (
                  <div key={entry.id || entry.clientId || idx} style={{ ...styles.subCard, padding: '10px', fontSize: '12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 'bold' }}>
                      <span>{entry.sessionLabel} · {entry.batteryName}</span>
                      <span style={{ color: theme.amber }}>{entry.completionPercentage}%</span>
                    </div>
                    <div style={{ color: theme.muted, fontSize: '11px', marginTop: '3px' }}>
                      Pre: {entry.batteryMetrics?.preVolts || '--'}V ({entry.batteryMetrics?.preResist || '--'}mΩ) | Post: {entry.batteryMetrics?.postVolts || '--'}V
                    </div>
                    <div style={{ color: theme.muted, fontSize: '10px', marginTop: '2px' }}>
                      {entry.loggedBy ? `By ${entry.loggedBy} · ` : ''}{entry.timestamp}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default HuskyCheck;