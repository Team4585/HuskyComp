export const handler = async (event) => {
  const rawEvent = event.queryStringParameters?.event || '';
  const eventKey = rawEvent.trim().toLowerCase();
  const tbaKey = (process.env.PROCESS_TBA_AUTH_KEY || process.env.TBA_API_KEY || '').trim();

  if (!eventKey) {
    return {
      statusCode: 400,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Missing event parameter' })
    };
  }

  if (!tbaKey) {
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Missing PROCESS_TBA_AUTH_KEY in environment' })
    };
  }

  try {
    const res = await fetch(`https://www.thebluealliance.com/api/v3/event/${encodeURIComponent(eventKey)}/rankings`, {
      headers: {
        'X-TBA-Auth-Key': tbaKey,
        'Accept': 'application/json'
      }
    });

    if (!res.ok) {
      return {
        statusCode: res.status,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: `TBA returned ${res.status} for rankings` })
      };
    }

    const data = await res.json();

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data.rankings || [])
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: err.message })
    };
  }
};