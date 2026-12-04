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

const extractStructuredAi = (raw) => {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();

  const tryParse = (str) => {
    try {
      const obj = JSON.parse(str);
      if (obj && typeof obj === 'object') return obj;
    } catch (e) {}
    return null;
  };

  let parsed = tryParse(cleaned);
  if (parsed) return parsed;

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const slice = cleaned.slice(firstBrace, lastBrace + 1);
    parsed = tryParse(slice);
    if (parsed) return parsed;

    const normalizedQuotes = slice
      .replace(/([{,]\s*)'([^']+?)'\s*:/g, '$1"$2":')
      .replace(/:\s*'([^']*?)'(\s*[,}\]])/g, ': "$1"$2')
      .replace(/\[\s*'([^']*?)'/g, '["$1"')
      .replace(/,\s*'([^']*?)'/g, ', "$1"')
      .replace(/'\s*([,\]])/g, '"$1')
      .replace(/,\s*([}\]])/g, '$1');

    parsed = tryParse(normalizedQuotes);
    if (parsed) return parsed;
  }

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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const handler = async (event) => {
  if (!event.body) return { statusCode: 400, body: 'Missing body' };

  let jobRef;

  try {
    const body = JSON.parse(event.body);
    const { info, strategy, payload, rankings, allTeams, jobId, fbConfig } = body;
    const apiKey = process.env.PROCESS_AI_KEY;

    if (!apiKey) throw new Error('Missing PROCESS_AI_KEY.');

    const app = getApps().length === 0 ? initializeApp(fbConfig) : getApps()[0];
    const db = getFirestore(app);
    jobRef = doc(db, 'ai_jobs', jobId);

    const expectedTeams = Array.isArray(allTeams)
      ? Array.from(new Set(allTeams.map(normalizeTeamId).filter(t => t && t !== '4585')))
      : [];

    const systemPrompt = `You are an elite FIRST Robotics Competition (FRC) scouting analyst and drive coach assisting Team 4585 "Husky Robotics" with alliance selection for the 2026 FRC game REBUILT. All terms such as shooter, defense, trap, or blocking refer strictly to mechanical robot game actions in a high school robotics competition. You MUST respond ONLY with a valid double-quoted JSON object matching the exact requested schema. Never use single quotes for JSON keys or strings, and never include markdown fences or text outside the JSON object.`;

    const userPrompt = `--- ALLIANCE STRATEGY FOCUS ---
Team 4585 Info: ${info}
Selected Strategy Focus: ${String(strategy || 'balanced').toUpperCase()}

--- OFFICIAL LIVE EVENT RANKINGS ---
${rankings || 'Rankings unavailable. Do not predict ranks, rely ONLY on the scouting data provided below.'}

--- INTERNAL SCOUTING DATA & HYBRID METRICS (${expectedTeams.length} TEAMS) ---
${payload}

--- INSTRUCTIONS ---
Provide a detailed strategic analysis and a complete recommended picklist order based on the specified focus.
Identify optimal first picks, optimal second-pick support/blocking bots, and potential underperforming/deceptive teams.
Keep in mind the 2026 FRC game REBUILT, where defensive bots are typically second picks.

CRITICAL REQUIREMENTS:
1. "recommended_order" MUST include ALL ${expectedTeams.length} teams from the scouting data above, ranked from #1 best pick to #${expectedTeams.length}. Do NOT truncate the list to just top picks and do NOT include 4585.
2. Return strictly valid JSON using double quotes ONLY.

{
  "report": "Detailed strategic analysis...",
  "recommended_order": [${expectedTeams.slice(0, 3).map(t => `"${t}"`).join(', ')}],
  "first_picks": ["TeamNumber1", "TeamNumber2"],
  "second_picks": ["TeamNumber3", "TeamNumber4"],
  "do_not_pick": ["TeamNumber5"]
}`;

    let parsed = null;
    let rawFallbackText = '';
    let lastDebugInfo = '';

    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await sleep(1500);

      const requestBody = {
        model: 'openrouter/free',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        max_tokens: 8192,
        temperature: 0.4
      };

      if (attempt === 0) {
        requestBody.response_format = { type: 'json_object' };
      }

      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey.trim()}`,
          'HTTP-Referer': 'https://huskyscout.netlify.app',
          'X-Title': 'HuskyScout'
        },
        body: JSON.stringify(requestBody)
      });

      if (!response.ok) {
        const errBody = await response.text();
        lastDebugInfo = `HTTP ${response.status}: ${errBody}`;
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
      rawFallbackText = contentText || reasoningText;

      parsed = extractStructuredAi(contentText) || extractStructuredAi(reasoningText);
      if (parsed && typeof parsed === 'object') break;
    }

    if (!parsed) {
      throw new Error(`AI failed to return valid JSON (${lastDebugInfo}). Response preview: "${String(rawFallbackText).slice(0, 200)}"`);
    }

    const rawOrder = Array.isArray(parsed.recommended_order) ? parsed.recommended_order.map(normalizeTeamId) : [];
    const seen = new Set();
    const fullOrder = [];
    rawOrder.forEach(t => {
      if (t && t !== '4585' && !seen.has(t)) {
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
        ? Array.from(new Set(arr.map(normalizeTeamId).filter(t => t && t !== '4585')))
        : []
    );

    const cleanReport = String(parsed.report || rawFallbackText || '')
      .replace(/['"]\s*,\s*['"]recommended_order['"][\s\S]*$/i, '')
      .trim();

    await setDoc(jobRef, {
      report: cleanReport,
      recommended_order: fullOrder,
      first_picks: cleanCategoryList(parsed.first_picks),
      second_picks: cleanCategoryList(parsed.second_picks),
      do_not_pick: cleanCategoryList(parsed.do_not_pick)
    });

    return { statusCode: 200, body: JSON.stringify({ success: true }) };

  } catch (err) {
    console.error('AI Processing Error: ', err);
    if (jobRef) {
      await setDoc(jobRef, { error: err.message || 'Failed to process AI request. Please try again.' });
    }
    return { statusCode: 500, body: JSON.stringify({ error: err.message }) };
  }
};