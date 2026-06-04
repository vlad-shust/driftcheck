// scripts/test-audit-prod.mjs — one-shot end-to-end audit submission against
// prod. Tests V1.6 AI column mapping path + full Stripe→PDF pipeline.
// Usage: STRIPE_KEY=rk_test_... EMAIL=you@example.com node scripts/test-audit-prod.mjs

import sodium from "libsodium-wrappers";

const BASE = "https://www.driftcheck.io";
const STRIPE_KEY = process.env.STRIPE_KEY;
const EMAIL = process.env.EMAIL ?? "audit-test@driftcheck.io";

if (!STRIPE_KEY) {
  console.error("STRIPE_KEY env var is required");
  process.exit(1);
}

const CSV = [
  "User ID,Email Address,Sub State,Subscription Tier,Trial Ends,Next Renewal",
  "usr_abc123,jane@acme.test,ACTIVE,Pro,,2026-05-20",
  "usr_def456,bob@globex.test,CANCELED,Starter,,",
  "usr_ghi789,kim@initech.test,PAST_DUE,Pro,,2026-04-30",
  "usr_jkl012,sam@umbrella.test,TRIALING,Starter,2026-06-01,2026-06-01",
].join("\n");

function step(label) {
  console.log(`\n→ ${label}`);
}

async function postJson(path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { raw: text }; }
  return { status: res.status, json };
}

(async () => {
  await sodium.ready;

  // 1. AI column mapping
  step("AI column mapping (suggest-mapping)");
  const headers = CSV.split("\n")[0].split(",");
  const samples = CSV.split("\n").slice(1).map((r) => r.split(","));
  const map = await postJson("/api/intake/suggest-mapping", { headers, samples });
  console.log(`  status=${map.status} aiUsed=${map.json.aiUsed}`);
  if (!map.json.ok) {
    console.error("  AI mapping failed:", map.json);
    process.exit(1);
  }
  const mapping = Object.fromEntries(
    map.json.suggestions.map((s) => [s.sourceHeader, s.targetField])
  );
  console.log("  mapping:", JSON.stringify(mapping));

  // 2. Presign + Stripe key validation
  step("presign (validates Stripe key + mints intentToken)");
  const pre = await postJson("/api/audit/presign", {
    email: EMAIL,
    stripeKey: STRIPE_KEY,
    hasCsv: true,
    source: "prod-smoke-test",
  });
  console.log(`  status=${pre.status}`);
  if (pre.status !== 200) {
    console.error("  presign failed:", pre.json);
    process.exit(1);
  }
  const { intentToken, libsodiumPublicKey, signedUpload, csvBlobRef, auditId } = pre.json;
  console.log(`  auditId=${auditId}`);
  console.log(`  csvBlobRef=${csvBlobRef}`);
  console.log(`  signedUpload.url=${signedUpload.url?.slice(0, 80)}...`);

  // 3. Encrypt CSV with libsodium sealed_box
  step("encrypt CSV with sealed_box");
  const pub = sodium.from_base64(libsodiumPublicKey, sodium.base64_variants.ORIGINAL);
  const plaintext = new TextEncoder().encode(CSV);
  const cipher = sodium.crypto_box_seal(plaintext, pub);
  console.log(`  plaintext=${plaintext.length}B  cipher=${cipher.length}B`);

  // 4. PUT to Supabase signed upload URL
  step("PUT encrypted CSV to storage");
  const put = await fetch(signedUpload.url, {
    method: "PUT",
    headers: { ...signedUpload.headers, "Content-Type": "application/octet-stream" },
    body: cipher,
  });
  console.log(`  status=${put.status}`);
  if (!put.ok) {
    console.error("  upload failed:", await put.text());
    process.exit(1);
  }

  // 5. Finalize audit
  step("finalize audit (POST /api/audit)");
  const fin = await postJson("/api/audit", {
    intentToken,
    mapping,
  });
  console.log(`  status=${fin.status}`);
  console.log("  response:", JSON.stringify(fin.json, null, 2));

  if (fin.status === 200 && fin.json.auditRunId) {
    console.log(`\n✓ Audit submitted. Run page: ${BASE}/audits/${fin.json.auditRunId}`);
  }
})();
