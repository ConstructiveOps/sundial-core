// sendAcumaticaOnce against a real local web server, counting what truly arrives (D-099 am. 5).
// node --experimental-test-module-mocks --test lib/acumatica-send-once.test.js
import test, { mock, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

const seen = { tokens: 0, puts: [] };
let onPut = (_req, res) => res.end("{}");
let onToken = (res) => res.end(JSON.stringify({ access_token: `t${seen.tokens}`, expires_in: 3600 }));
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c)).on("end", () => {
    if (req.url.includes("/identity/")) { seen.tokens++; return onToken(res); }
    seen.puts.push({ method: req.method, url: req.url, auth: req.headers.authorization, body });
    onPut(req, res);
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
after(() => { server.closeAllConnections(); server.close(); });
const base = `http://127.0.0.1:${server.address().port}`;
mock.module("./secrets.js", { namedExports: { getSecret: async () => ({ base_url: base, client_id: "c@Example", client_secret: "s", username: "u", password: "p" }) } });
const { sendAcumaticaOnce } = await import("./acumatica.js");
const send = (opts) => { seen.puts.length = 0; return sendAcumaticaOnce("PurchaseOrder", { A: { value: 1 } }, { query: { $expand: "Details" }, ...opts }); };

test("sign-in, then beforeSend, then one PUT", async () => {
  const order = [];
  onPut = (_q, res) => { order.push("put"); res.end('{"OrderNbr":{"value":"T1"}}'); };
  const r = await send({ beforeSend: async () => { order.push(`before, signed in ${seen.tokens}`); } });
  assert.deepEqual([r.answered, r.ok, r.status, r.data.OrderNbr.value], [true, true, 200, "T1"]);
  assert.deepEqual(order, ["before, signed in 1", "put"]);
  assert.deepEqual([seen.puts.length, seen.puts[0].method, seen.puts[0].body], [1, "PUT", '{"A":{"value":1}}']);
  assert.match(decodeURIComponent(seen.puts[0].url), /\/PurchaseOrder\?\$expand=Details$/);
});

test("dropped, half answered, too slow, 401, redirect, 503: one request each, and it never throws", async () => {
  const cases = {
    dropped: [(q) => q.socket.destroy(), [false, null, "connection"]],
    "half answered": [(q, res) => { res.writeHead(200, { "Content-Length": "500" }); res.write("{"); setTimeout(() => q.socket.destroy(), 20); }, [false, 200, "connection"]],
    "too slow": [() => {}, [false, null, "timeout"]],
    401: [(_q, res) => { res.statusCode = 401; res.end(); }, [true, 401, undefined]],
    redirect: [(_q, res) => { res.writeHead(307, { Location: `${base}/entity/again` }); res.end(); }, [true, 307, undefined]],
    503: [(_q, res) => { res.statusCode = 503; res.end("<html>busy</html>"); }, [true, 503, undefined]],
  };
  for (const [what, [answer, want]] of Object.entries(cases)) {
    onPut = answer;
    const r = await send({ timeoutMs: 250 });
    await new Promise((x) => setTimeout(x, 60)); // time for a repeat to show itself
    assert.deepEqual([r.answered, r.status, r.reason], want, what);
    assert.deepEqual([r.ok, seen.puts.length], [false, 1], what);
  }
});

test("after a 401 the next call signs in again; a failed sign-in or beforeSend throws, and nothing leaves", async () => {
  onPut = (_q, res) => { res.statusCode = 401; res.end(); };
  await send();
  const before = seen.tokens;
  onPut = (_q, res) => res.end("{}");
  await send();
  assert.equal(seen.tokens, before + 1);
  await assert.rejects(send({ beforeSend: async () => { throw new Error("no stamp"); } }), /no stamp/);
  assert.equal(seen.puts.length, 0);
  onPut = (_q, res) => { res.statusCode = 401; res.end(); };
  await send();
  onToken = (res) => { res.statusCode = 400; res.end('{"error":"invalid_grant"}'); };
  await assert.rejects(send(), /token request failed/);
  onToken = () => {};
  await assert.rejects(send({ signInTimeoutMs: 100 }));
  assert.equal(seen.puts.length, 0);
});
