import { initializeApp, getApps } from 'firebase/app';
import { getFirestore, doc, setDoc } from 'firebase/firestore';

const normalizeTeamId = (val) => String(val || '').replace(/^frc/i, '').replace(/[^0-9a-zA-Z]/g, '').trim();

const extractBracketArray = (text, key) => {
  const regex = new RegExp(`['"]${key}['"]\\s*:\\s*\\[([^\\]]*)\\]`, 'i');
  const match = text.match(regex);
  if (!match) return [];
  return match[1]
    .split(',')
    .map(item => item.replace(/['"\s]/g, '').trim())
    .filter(Boolean);
};

const tryParseJsonObject = (str) => {
  try {
    const obj = JSON.parse(str);
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj;
  } catch (e) {}
  return null;
};

const extractStructuredAi = (raw, allowRegexFallback = true) => {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();

  let parsed = tryParseJsonObject(cleaned);
  if (parsed) return parsed;

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const slice = cleaned.slice(firstBrace, lastBrace + 1);
    parsed = tryParseJsonObject(slice);
    if (parsed) return parsed;

    const normalizedQuotes = slice
      .replace(/([{,]\s*)'([^']+?)'\s*:/g, '$1"$2":')
      .replace(/:\s*'([^']*?)'(\s*[,}\]])/g, ': "$1"$2')
      .replace(/\[\s*'([^']*?)'/g, '["$1"')
      .replace(/,\s*'([^']*?)'/g, ', "$1"')
      .replace(/'\s*([,\]])/g, '"$1')
      .replace(/,\s*([}\]])/g, '$1');

    parsed = tryParseJsonObject(normalizedQuotes);
    if (parsed) return parsed;
  }

  if (!allowRegexFallback) return null;

  const hasOrderKey = /['"]recommended_order['"]\s*:/i.test(cleaned);
  const hasPicksKey = /['"](first_picks|second_picks|do_not_pick)['"]\s*:/i.test(cleaned);

  if (hasOrderKey || hasPicksKey) {
    const recommended_order = extractBracketArray(cleaned, 'recommended_order');
    const first_picks = extractBracketArray(cleaned, 'first_picks');
    const second_picks = extractBracketArray(cleaned, 'second_picks');
    const do_not_pick = extractBracketArray(cleaned, 'do_not_pick');

    let reportText = cleaned
      .replace(/^[\s\S]*?['"]report['"]\s*:\s*['"]/i, '')
      .replace(/['"]\s*,\s*['"]recommended_order['"][\s\S]*$/i, '')
      .replace(/['"]\s*,\s*['"]first_picks['"][\s\S]*$/i, '')
      .trim();

    if (!reportText) reportText = cleaned;

    return {
      report: reportText,
      recommended_order,
      first_picks,
      second_picks,
      do_not_pick
    };
  }

  return null;
};

const isLazyOrThinkingReport = (text) => {
  const t = String(text || '').trim();
  if (t.length < 80) return true;
  if (t === '...' || /^detailed strategic analysis/i.test(t) || /^write a /i.test(t)) return true;
  if (/^(the user wants|constraints:|we need to|let's analyze|okay, let's)/i.test(t)) return true;
  return false;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const handler = async (event) => {
  if (!event.body) return { statusCode: 400, body: 'Missing body' };

  let jobRef;

  try {
    const body = JSON.parse(event.body);
    const { info, strategy, payload, rankings, allTeams, event: eventKey, jobId, fbConfig } = body;
    const apiKey = process.env.PROCESS_AI_KEY;

    if (!apiKey) throw new Error('Missing PROCESS_AI_KEY.');
    if (!jobId || !fbConfig) throw new Error('Missing jobId or Firebase config.');

    const app = getApps().length === 0 ? initializeApp(fbConfig) : getApps()[0];
    const db = getFirestore(app);
    jobRef = doc(db, 'ai_jobs', jobId);

    await setDoc(jobRef, { status: 'Starting AI analysis...' });

    const expectedTeams = Array.isArray(allTeams)
      ? Array.from(new Set(allTeams.map(normalizeTeamId).filter(t => t && t !== '4585')))
      : [];
    const expectedSet = new Set(expectedTeams);

    const exampleFirst = expectedTeams.slice(0, 2);
    const exampleSecond = expectedTeams.slice(2, 4);
    const exampleDnp = expectedTeams.length > 4 ? expectedTeams.slice(-1) : [];

    const systemPrompt = `You are an elite FIRST Robotics Competition (FRC) scouting analyst and drive coach assisting Team 4585 "Husky Robotics" with alliance selection. All terms such as shooter, defense, trap, or blocking refer strictly to mechanical robot game actions in a high school robotics competition. You MUST respond ONLY with a valid double-quoted JSON object matching the exact requested schema. Keep your reasoning brief and output the JSON immediately. Never use single quotes for JSON keys or strings, never use "..." as placeholder text, and never include markdown fences or text outside the JSON object.`;

    const userPrompt = `--- ALLIANCE STRATEGY FOCUS ---
Event: ${eventKey || 'Unknown'}
Team 4585 Info: ${info}
Selected Strategy Focus: ${String(strategy || 'balanced').toUpperCase()}

--- OFFICIAL LIVE EVENT RANKINGS ---
${rankings || 'Rankings unavailable. Rely on internal scouting data below.'}

--- TEAM ANALYTICS & SCOUTING DATA (${expectedTeams.length} TEAMS, PRE-SORTED BY COMPOSITE STRENGTH) ---
Metrics guide:
- Composite: Normalized multi-metric z-score combining OPR, CCWM, -DPR, and Trend (higher = stronger overall).
- OPR: Offensive points contributed per match (higher = stronger offense).
- CCWM: Winning margin contribution (higher = helps win; if OPR is high but CCWM is low or negative, the team commits costly fouls or hurts partners).
- DPR: Defensive rating / points allowed (LOWER DPR = better defense).
- Trend(Last3): Last-3-match alliance score change vs earlier matches (+ improving/fixed, - breaking/declining).
- Flag: [Schedule-Carried] = TBA Rank much higher than OPR Rank; [Underrated] = OPR Rank much higher than TBA Rank.

${payload}

--- INSTRUCTIONS ---
Provide a thorough strategic analysis and a complete ranked picklist for Team 4585 based on the specified focus.
Weigh Composite Strength, OPR, CCWM, DPR, Trend, Schedule Flags, and internal scouter ratings/notes together. When internal scouting averages are 0 that means that that team has not been scouted yet, rely on Composite, OPR, CCWM, DPR, Trend, and TBA record.
However, prioritize internal scouting data first. 
Identify optimal first picks, optimal second-pick defensive/support bots (low DPR or strong scouter defense + positive CCWM; in FRC, defensive/support bots are typically second picks), underrated sleepers, and deceptive/schedule-carried/underperforming teams to avoid.
Additionally, always use qualitative data as something in tandem with quantatative, never as a backup. Use scouting notes and the like in order to make picklist and report.

CRITICAL REQUIREMENTS:
1. "report" MUST be a real, detailed multi-sentence strategic breakdown citing specific team numbers from the event above along with notes on each. It should be easy to read, yet have high depth of strategy. Never use the word 'should.' Write in matter-of-fact third person by stating how the options compare, what each pick adds, or what happens in each scenario. Use plain FRC terms (cycles, defense, climb, reliability)—not fancy words. Do not use stats unless necessary for a point(no filler stats). If there is a way to replace a stat with words, do it. Words are always better. 
2. "recommended_order" MUST include ALL ${expectedTeams.length} teams from the list above, ranked from #1 best pick to #${expectedTeams.length} worst pick. Do NOT omit teams and do NOT include 4585.
3. Return strictly valid double-quoted JSON matching these keys:
{
  "report": "Full strategic analysis text here",
  "recommended_order": ${JSON.stringify(expectedTeams.slice(0, 3))},
  "first_picks": ${JSON.stringify(exampleFirst)},
  "second_picks": ${JSON.stringify(exampleSecond)},
  "do_not_pick": ${JSON.stringify(exampleDnp)}
}`;

    let bestParsed = null;
    let bestRawFallback = '';
    let lastDebugInfo = '';
    let includeReasoningConfig = true;

    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await sleep(4500);

      await setDoc(jobRef, { status: `Running AI attempt ${attempt + 1}/3...` }, { merge: true });

      const requestBody = {
        model: 'openrouter/free',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        max_tokens: 16384,
        temperature: 0.3
      };

      if (includeReasoningConfig) {
        requestBody.reasoning = { effort: 'low', exclude: true };
      }

      if (attempt === 0) {
        requestBody.response_format = { type: 'json_object' };
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 45000);

      try {
        const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey.trim()}`,
            'HTTP-Referer': 'https://huskyscout.netlify.app',
            'X-Title': 'HuskyScout'
          },
          body: JSON.stringify(requestBody),
          signal: controller.signal
        });

        if (!response.ok) {
          const errBody = await response.text();
          lastDebugInfo = `HTTP ${response.status}: ${errBody}`;
          if (response.status === 400 && /reasoning/i.test(errBody)) {
            includeReasoningConfig = false;
          }
          continue;
        }

        const data = await response.json();
        if (data.error) {
          lastDebugInfo = `API error (${data.model || 'unknown'}): ${data.error.message || JSON.stringify(data.error)}`;
          continue;
        }

        const choice = data.choices?.[0];
        const contentText = choice?.message?.content || '';
        const reasoningText = choice?.message?.reasoning || choice?.message?.reasoning_content || '';

        lastDebugInfo = `model=${data.model || 'unknown'}, finish=${choice?.finish_reason || 'none'}`;
        const candidateRaw = contentText || reasoningText;

        let candidate = extractStructuredAi(contentText, true);
        if (!candidate && choice?.finish_reason !== 'length') {
          const reasoningCandidate = extractStructuredAi(reasoningText, false);
          if (
            reasoningCandidate &&
            typeof reasoningCandidate.report === 'string' &&
            Array.isArray(reasoningCandidate.recommended_order) &&
            reasoningCandidate.recommended_order.length > 0
          ) {
            candidate = reasoningCandidate;
          }
        }

        if (candidate && typeof candidate === 'object') {
          const cleanCandReport = String(candidate.report || '')
            .replace(/['"]\s*,\s*['"]recommended_order['"][\s\S]*$/i, '')
            .trim();
          const candOrder = Array.isArray(candidate.recommended_order)
            ? candidate.recommended_order.map(normalizeTeamId).filter(t => t && t !== '4585' && (expectedSet.size === 0 || expectedSet.has(t)))
            : [];

          const lazy = isLazyOrThinkingReport(cleanCandReport);
          const tooFewTeams = expectedTeams.length >= 10 && candOrder.length < Math.floor(expectedTeams.length / 2);

          if (!lazy && (!bestParsed || isLazyOrThinkingReport(bestParsed.report) || candOrder.length > (bestParsed.recommended_order?.length || 0))) {
            bestParsed = candidate;
            bestRawFallback = candidateRaw;
          }

          if (!lazy && !tooFewTeams) break;
          lastDebugInfo += ` (incomplete output: reportLen=${cleanCandReport.length}, orderLen=${candOrder.length})`;
        }
      } catch (attemptErr) {
        lastDebugInfo = attemptErr?.name === 'AbortError'
          ? `Attempt ${attempt + 1} timed out after 45s`
          : (attemptErr?.message || 'Network error');
      } finally {
        clearTimeout(timeoutId);
      }
    }

    if (!bestParsed) {
      throw new Error(`AI failed to return valid JSON (${lastDebugInfo}). Response preview: "${String(bestRawFallback).slice(0, 200)}"`);
    }

    const rawOrder = Array.isArray(bestParsed.recommended_order) ? bestParsed.recommended_order.map(normalizeTeamId) : [];
    const seen = new Set();
    const fullOrder = [];
    rawOrder.forEach(t => {
      if (t && t !== '4585' && (expectedSet.size === 0 || expectedSet.has(t)) && !seen.has(t)) {
        seen.add(t);
        fullOrder.push(t);
      }
    });
    expectedTeams.forEach(t => {
      if (t && t !== '4585' && !seen.has(t)) {
        seen.add(t);
        fullOrder.push(t);
      }
    });

    const cleanCategoryList = (arr) => (
      Array.isArray(arr)
        ? Array.from(new Set(arr.map(normalizeTeamId).filter(t => t && t !== '4585' && (expectedSet.size === 0 || expectedSet.has(t)))))
        : []
    );

    const cleanReport = String(bestParsed.report || bestRawFallback || '')
      .replace(/['"]\s*,\s*['"]recommended_order['"][\s\S]*$/i, '')
      .trim();

    if (isLazyOrThinkingReport(cleanReport)) {
      throw new Error(`AI returned an empty or thinking-only summary (${lastDebugInfo}). Please try again.`);
    }

    await setDoc(jobRef, {
      status: 'Completed',
      report: cleanReport,
      recommended_order: fullOrder,
      first_picks: cleanCategoryList(bestParsed.first_picks),
      second_picks: cleanCategoryList(bestParsed.second_picks),
      do_not_pick: cleanCategoryList(bestParsed.do_not_pick)
    });

    return { statusCode: 200, body: JSON.stringify({ success: true }) };

  } catch (err) {
    console.error('AI Processing Error: ', err);
    if (jobRef) {
      try {
        await setDoc(jobRef, { error: err.message || 'Failed to process AI request. Please try again.' });
      } catch (writeErr) {}
    }
    return { statusCode: 500, body: JSON.stringify({ error: err.message }) };
  }
};