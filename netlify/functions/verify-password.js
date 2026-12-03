export const handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  try {
    if (!event.body) {
      return {
        statusCode: 400,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ success: false, error: 'Missing request body' })
      };
    }

    const body = JSON.parse(event.body);
    const password = body.password ? String(body.password).trim() : '';
    const username = body.username ? String(body.username).trim().toLowerCase() : '';

    const cleanEnv = (val) => (val ? String(val).trim().replace(/^['"]|['"]$/g, '') : '');

    const masterPassword = cleanEnv(process.env.PROCESS_MASTER_PASSWORD);
    const scouterPassword = cleanEnv(process.env.PROCESS_SCOUTER_PASSWORD);
    const rawLeadNames = cleanEnv(process.env.LEAD_NAMES || process.env.VITE_LEAD_NAMES || process.env.REACT_APP_LEAD_NAMES);
    const leadNames = rawLeadNames.split(',').map(n => n.trim().toLowerCase()).filter(Boolean);

    if (!masterPassword && !scouterPassword) {
      return {
        statusCode: 500,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ success: false, error: 'Server password configuration is missing. Please redeploy.' })
      };
    }

    if (!password) {
      return {
        statusCode: 400,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ success: false, error: 'Please enter a password' })
      };
    }

    const isLeadUser = Boolean(username && leadNames.includes(username));

    if (isLeadUser) {
      if (masterPassword && password === masterPassword) {
        return {
          statusCode: 200,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ success: true, role: 'lead' })
        };
      }
      return {
        statusCode: 401,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ success: false, error: 'Incorrect password' })
      };
    }

    if (scouterPassword && password === scouterPassword) {
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ success: true, role: 'scouter' })
      };
    }

    return {
      statusCode: 401,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ success: false, error: 'Incorrect password' })
    };
  } catch (error) {
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ success: false, error: 'Server error: ' + error.message })
    };
  }
};