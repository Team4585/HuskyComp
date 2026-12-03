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

    let masterPassword = process.env.PROCESS_MASTER_PASSWORD;
    let scouterPassword = process.env.PROCESS_SCOUTER_PASSWORD;
    const leadNamesRaw = process.env.LEAD_NAMES || process.env.VITE_LEAD_NAMES || process.env.REACT_APP_LEAD_NAMES || '';
    const leadNames = leadNamesRaw.split(',').map(n => n.trim().toLowerCase()).filter(Boolean);

    if (!masterPassword && !scouterPassword) {
      return {
        statusCode: 500,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ success: false, error: 'Server password configuration is missing. Please redeploy.' })
      };
    }

    masterPassword = masterPassword ? masterPassword.trim().replace(/^['"]|['"]$/g, '') : '';
    scouterPassword = scouterPassword ? scouterPassword.trim().replace(/^['"]|['"]$/g, '') : '';

    if (!password) {
      return {
        statusCode: 400,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ success: false, error: 'Please enter a password' })
      };
    }

    if (masterPassword && password === masterPassword) {
      if (leadNames.length === 0) {
        return {
          statusCode: 500,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ success: false, error: 'Server LEAD_NAMES configuration is missing.' })
        };
      }
      if (!username || !leadNames.includes(username)) {
        return {
          statusCode: 401,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ success: false, error: 'Selected user is not on the Lead list' })
        };
      }
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ success: true, role: 'lead' })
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