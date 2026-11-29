const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const supportedHosts = /^(?:fcm\.googleapis\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com)$/;

function supportedEndpoint(value) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !u.port && !u.username && !u.password &&
      !u.hash && supportedHosts.test(u.hostname);
  } catch {
    return false;
  }
}

async function sendOne(device, payload, config, fetcher, generate) {
  if (!supportedEndpoint(device.endpoint)) return "failed";
  let request;
  try {
    request = generate(device, JSON.stringify(payload), {
      TTL: 600, urgency: "high", contentEncoding: "aes128gcm", vapidDetails: config.vapid,
    });
  } catch {
    return "failed";
  }
  try {
    const response = await fetcher(device.endpoint, {
      method: "POST", headers: request.headers, body: request.body,
      redirect: "manual", signal: AbortSignal.timeout(10000),
    });
    if (response.ok) return "accepted";
    if ([404, 410].includes(response.status)) return "expired";
    return "failed";
  } catch {
    // A network timeout can follow a provider acceptance. Retrying would duplicate it.
    return "uncertain";
  }
}

export function createNudgeHandler(config, fetcher, generate) {
  async function rpc(name, args) {
    const headers = { "Content-Type": "application/json", apikey: config.serviceKey };
    if (!config.serviceKey.startsWith("sb_secret_")) {
      headers.Authorization = "Bearer " + config.serviceKey;
    }
    return fetcher(config.supabaseUrl + "/rest/v1/rpc/" + name, {
      method: "POST", headers, body: JSON.stringify(args), signal: AbortSignal.timeout(10000),
    });
  }

  return async function nudge(req) {
    const headers = {
      "Access-Control-Allow-Origin": config.appOrigin || "null",
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Cache-Control": "no-store", Vary: "Origin",
    };
    const reply = (status, body) => Response.json(body, { status, headers });
    const origin = req.headers.get("Origin");
    if (!config.appOrigin || (origin && config.appOrigin !== origin)) {
      return reply(403, { error: "This origin has no access." });
    }
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (req.method !== "POST") return reply(405, { error: "Use POST." });
    const auth = req.headers.get("Authorization");
    if (!auth || !/^Bearer \S+$/i.test(auth)) return reply(401, { error: "Sign in first." });

    let input;
    try { input = await req.json(); } catch { return reply(400, { error: "Invalid request." }); }
    if (!uuid.test(input?.plan_id) || !["meet","heading"].includes(input?.kind)) {
      return reply(400, { error: "Choose a morning and nudge." });
    }
    let claimed = false;
    try {
      // Supabase Auth authenticates the real bearer token. Identity never comes from the body.
      const check = await fetcher(config.supabaseUrl + "/auth/v1/user", {
        headers: { apikey: config.publicKey, Authorization: auth }, signal: AbortSignal.timeout(10000),
      });
      if (!check.ok) {
        return [400, 401, 403].includes(check.status) ? reply(401, { error: "Sign in again." })
          : reply(503, { error: "Sign-in service is unavailable." });
      }
      const { id } = await check.json();
      if (!uuid.test(id)) return reply(401, { error: "Sign in again." });
      const claim = await rpc("claim_nudge", { p_actor: id, p_plan_id: input.plan_id, p_kind: input.kind });
      if (!claim.ok) {
        const { code } = await claim.json();
        if (code === "42501") return reply(403, { error: "This account cannot send this nudge." });
        if (code === "22023") return reply(409, { error: "This morning is no longer active." });
        return reply(503, { error: "The nudge service is unavailable." });
      }
      const receipt = await claim.json();
      if (receipt.status !== "claimed") return reply(200, { status: receipt.status });
      claimed = true;
      const payload = { title: "Our Usual", body: input.kind === "meet" ? "Meet me back here ☕" : "Heading back.",
        planId: input.plan_id, kind: input.kind };
      const results = await Promise.all(receipt.devices.map(device =>
        sendOne(device, payload, config, fetcher, generate)));
      const status = results.includes("accepted") ? "accepted" :
        results.includes("uncertain") ? "uncertain" :
        results.every(r => r === "expired") ? "unavailable" : "failed";
      const expired = receipt.devices.filter((_, i) => results[i] === "expired").map(d => d.endpoint);
      const finished = await rpc("finish_nudge", { p_ticket: receipt.ticket, p_status: status, p_expired: expired });
      if (!finished.ok) return reply(200, { status: "uncertain" });
      const acceptedDevices = results.filter(r => r === "accepted").length;
      if (acceptedDevices && acceptedDevices < results.length) {
        return reply(200, { status, acceptedDevices, totalDevices: results.length });
      }
      return reply(200, { status });
    } catch {
      return claimed ? reply(200, { status: "uncertain" })
        : reply(503, { error: "Could not reach the nudge service." });
    }
  };
}
