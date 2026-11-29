import { test } from "node:test";
import assert from "node:assert/strict";
import { createNudgeHandler } from "../functions/nudge/handler.mjs";

const origin = "https://example.github.io";
const actor = "00000000-0000-4000-8000-000000000002";
const planId = "00000000-0000-4000-8000-000000000012";
const ticket = "00000000-0000-4000-8000-000000000022";
const endpoint = "https://web.push.apple.com/example";
const result = (status, data) => Response.json(data, { status });
const jsonRequest = (headers = {}, body = { plan_id: planId, kind: "meet" }) =>
  new Request("https://example.invalid/functions/v1/nudge", {
    method: "POST", headers: { Origin: origin, Authorization: "Bearer synthetic-user", ...headers },
    body: JSON.stringify(body),
  });

function fixture(options = {}) {
  const outgoing = [];
  const completions = [];
  const claims = [];
  const config = {
    appOrigin: origin, supabaseUrl: "https://example.invalid", publicKey: "example-public",
    serviceKey: "sb_secret_fixture", vapid: {},
  };
  const handler = createNudgeHandler(config, async (url, request) => {
    if (url.endsWith("/auth/v1/user")) {
      assert.equal(request.headers.Authorization, "Bearer synthetic-user");
      assert.equal(request.headers.apikey, config.publicKey);
      return options.auth || result(200, { id: actor });
    }
    if (url.includes("/rest/v1/rpc/")) {
      assert.equal(request.headers.apikey, config.serviceKey);
      assert.equal(request.headers.Authorization, undefined);
      const args = JSON.parse(request.body);
      if (url.endsWith("claim_nudge")) {
        claims.push(args);
        return options.claim || result(200, {
          status: "claimed", ticket, devices: (options.endpoints || [endpoint]).map(endpoint => ({ endpoint })),
        });
      }
      assert.ok(url.endsWith("finish_nudge"));
      completions.push(args);
      return options.finish || new Response(null, { status: 204 });
    }
    outgoing.push(url);
    assert.equal(request.redirect, "manual");
    assert.equal(request.headers.apikey, undefined);
    return options.provider ? options.provider(url) : new Response(null, { status: 201 });
  }, (_device, data, opts) => {
    assert.deepEqual(JSON.parse(data), {
      planId, kind: "meet", title: "Our Usual", body: "Meet me back here ☕",
    });
    assert.equal(opts.contentEncoding, "aes128gcm");
    return { headers: {}, body: new Uint8Array() };
  });
  return { handler, claims, outgoing, completions };
}

test("missing bearer and invalid users never claim a nudge", async () => {
  const f = fixture({ auth: result(401, {}) });
  assert.equal((await f.handler(jsonRequest({ Authorization: "" }))).status, 401);
  assert.equal((await f.handler(jsonRequest())).status, 401);
  assert.equal(f.claims.length, 0);
  assert.equal(f.outgoing.length, 0);
});

test("authenticated unapproved account receives 403 with no device access", async () => {
  const f = fixture({ claim: result(403, { code: "42501" }) });
  assert.equal((await f.handler(jsonRequest())).status, 403);
  assert.deepEqual(f.claims, [{ p_actor: actor, p_plan_id: planId, p_kind: "meet" }]);
  assert.equal(f.outgoing.length, 0);
});

test("duplicate claims never call a push provider", async () => {
  for (const status of ["already_sent", "pending", "unavailable", "uncertain"]) {
    const f = fixture({ claim: result(200, { status }) });
    assert.deepEqual(await (await f.handler(jsonRequest())).json(), { status });
    assert.equal(f.outgoing.length, 0);
  }
});

test("provider outcomes are recorded and ambiguous delivery stays uncertain", async () => {
  for (const [code, status] of [[201, "accepted"], [410, "unavailable"], [429, "failed"], [0, "uncertain"]]) {
    const f = fixture({ provider: () => {
      if (!code) throw new Error("simulated interrupted response");
      return new Response(null, { status: code });
    } });
    assert.deepEqual(await (await f.handler(jsonRequest())).json(), { status });
    assert.deepEqual(f.completions, [{ p_ticket: ticket, p_status: status, p_expired: code === 410 ? [endpoint] : [] }]);
  }
});

test("one accepted device completes the nudge, while expired devices are removed", async () => {
  const expired = "https://web.push.apple.com/expired";
  const f = fixture({ endpoints: [endpoint, expired], provider: url => new Response(null, {
    status: url === expired ? 410 : 201,
  }) });
  assert.deepEqual(await (await f.handler(jsonRequest())).json(), { status: "accepted", acceptedDevices: 1, totalDevices: 2 });
  assert.deepEqual(f.completions, [{ p_ticket: ticket, p_status: "accepted", p_expired: [expired] }]);
});

test("failed completion after a provider response is ambiguous", async () => {
  const f = fixture({ finish: result(503, {}) });
  assert.deepEqual(await (await f.handler(jsonRequest())).json(), { status: "uncertain" });
});

test("unsupported provider origin and unsupported application origin make no outgoing push request", async () => {
  const f = fixture({ endpoints: ["https://unrecognized.example.test/device"] });
  assert.equal((await f.handler(jsonRequest({ Origin: "https://other.example" }))).status, 403);
  assert.deepEqual(await (await f.handler(jsonRequest())).json(), { status: "failed" });
  assert.equal(f.outgoing.length, 0);
});

test("CORS permits the configured Pages origin and expected headers", async () => {
  const f = fixture();
  const res = await f.handler(new Request("https://example.invalid", { method: "OPTIONS", headers: { Origin: origin } }));
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), origin);
  assert.match(res.headers.get("Access-Control-Allow-Headers"), /apikey/);
});
