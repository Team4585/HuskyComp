import { initializeApp, getApps } from 'firebase/app';
import { getFirestore, doc, setDoc } from 'firebase/firestore';

const extractJson = (raw) => {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch (e) {}

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    } catch (e) {}
  }

  return null;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const handler = async (event) => {
  if (!event.body) return { statusCode: 400, body: 'Missing body' };

  let jobRef;

  try {
    const body = JSON.parse(event.body);
    const { info, strategy, payload, rankings, jobId, fbConfig } = body;
    const apiKey = process.env.PROCESS_AI_KEY;

    if (!apiKey) throw new Error('Missing PROCESS_AI_KEY.');

    const app = getApps().length === 0 ? initializeApp(fbConfig) : getApps()[0];
    const db = getFirestore(app);
    jobRef = doc(db, 'ai_jobs', jobId);

    const systemPrompt = `You are an elite FIRST Robotics Competition (FRC) scouting analyst and drive coach assisting Team 4585 "Husky Robotics" with alliance selection for the 2026 FRC game REBUILT. All terms such as shooter, defense, trap, or blocking refer strictly to mechanical robot game actions in a high school robotics competition. You MUST respond ONLY with a valid JSON object matching the requested schema, with no markdown fences or extra commentary outside the JSON.`;

    const userPrompt = `--- ALLIANCE STRATEGY FOCUS ---
Team 4585 Info: ${info}
Selected Strategy Focus: ${String(strategy || 'balanced').toUpperCase()}

--- OFFICIAL LIVE EVENT RANKINGS ---
${rankings || 'Rankings unavailable. Do not predict ranks, rely ONLY on the scouting data provided below.'}

--- INTERNAL SCOUTING DATA & HYBRID METRICS ---
Here is the ranked picklist compiled from our internal scouting data:
${payload}

--- INSTRUCTIONS ---
Provide a detailed strategic analysis and a recommended picklist order based on the specified focus.
Identify optimal first picks, optimal second-pick support/blocking bots, and potential underperforming/deceptive teams.
Keep in mind the 2026 FRC game REBUILT, where defensive bots are typically second picks.

Return a valid JSON object with EXACTLY this structure:
{
  "report": "Detailed strategic analysis...",
  "recommended_order": ["TeamNumber1", "TeamNumber2", "TeamNumber3"],
  "first_picks": ["TeamNumber1", "TeamNumber2"],
  "second_picks": ["TeamNumber3", "TeamNumber4", "TeamNumber5"],
  "do_not_pick": ["TeamNumber6", "TeamNumber7"]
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

      parsed = extractJson(contentText) || extractJson(reasoningText);
      if (parsed && typeof parsed === 'object') break;
    }

    if (!parsed) {
      throw new Error(`AI failed to return valid JSON (${lastDebugInfo}). Response preview: "${String(rawFallbackText).slice(0, 200)}"`);
    }

    await setDoc(jobRef, {
      report: parsed.report || rawFallbackText,
      recommended_order: Array.isArray(parsed.recommended_order) ? parsed.recommended_order : [],
      first_picks: Array.isArray(parsed.first_picks) ? parsed.first_picks : [],
      second_picks: Array.isArray(parsed.second_picks) ? parsed.second_picks : [],
      do_not_pick: Array.isArray(parsed.do_not_pick) ? parsed.do_not_pick : []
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