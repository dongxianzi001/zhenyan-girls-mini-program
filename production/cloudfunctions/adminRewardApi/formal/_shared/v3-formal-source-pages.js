// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { createHash } = require("node:crypto");
const { eventPage } = require("./v3-weekly-source-scan");
const { runTransactionWithRetry } = require("./transaction-retry");
const scope = { domain: "V3", fundDomain: "FORMAL", isTestData: false };
const collection = "v3FormalSettlementItems";
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const first = { after: "", checked: 0, pages: 0, complete: false, chain: "" };
function invalid() { throw Object.assign(new Error("封账来源分页不一致"), { code: "V3_FORMAL_SCAN_CONFLICT" }); }
async function record(db, id) { return (await db.collection(collection).where({ _id:id, ...scope }).limit(1).get()).data[0]; }

// A page contains only verified source data. The progress marker and its page commit together.
// No settlement credit, wallet or payout is created here.
async function prepareSourcePage({ db, key, fence, expected, window, verifyFence, derive, size = 10 }) {
  const signature = hash(fence), scanId = "V3_FORMAL_SCAN:" + key;
  const old = await record(db, scanId);
  if (old && old.signature !== signature) invalid();
  if (old?.complete) return old;
  const previous = old || first;
  const events = await eventPage(db, window, previous.after, size);
  const rows = [];
  for (const event of events) rows.push(await derive(event));
  const checked = previous.checked + rows.length;
  if (checked > expected || events.length < size && checked !== expected) invalid();
  // Exact page boundaries need a final empty read to establish end-of-range.
  const complete = events.length < size;
  const after = events.length ? events[events.length - 1]._id : previous.after;
  const digest = hash([previous.chain, previous.after, after, rows]);
  const pageId = scanId + ":PAGE:" + previous.pages;
  const result = await runTransactionWithRetry(db, async tx => {
    if (hash(await verifyFence(tx)) !== signature) invalid();
    const current = await record(tx, scanId);
    if (current && current.signature !== signature) invalid();
    if ((current?.pages || 0) !== previous.pages || current?.complete) return current;
    const page = { ...scope, _id:pageId, scanId, index:previous.pages, signature, after, previous:previous.after, rows, digest };
    await tx.collection(collection).add({data:page});
    const state = { signature, checked, after, complete, pages:previous.pages+1, chain:digest };
    if (current) await tx.collection(collection).doc(scanId).update({data:state});
    else await tx.collection(collection).add({data:{ ...scope, _id:scanId, ...state }});
    return state;
  }, {step:"formal-finance-source-page"});
  return result.result ?? result;
}
async function verifiedRows(db, key, fence, expected) {
  const scanId = "V3_FORMAL_SCAN:" + key, head = await record(db,scanId);
  if (!head?.complete || head.signature !== hash(fence) || head.checked !== expected) invalid();
  let index = 0, after = "", chain = "";
  const rows = [];
  while (index < head.pages) {
    const pages = (await db.collection(collection).where({ ...scope, scanId, index:db.command.gte(index) }).orderBy("index","asc").limit(50).get()).data;
    if (!pages.length) invalid();
    for (const page of pages) {
      if (page.index !== index || page.signature !== head.signature || page.previous !== after || page._id !== scanId + ":PAGE:" + index ||
          !Array.isArray(page.rows) || page.digest !== hash([chain,after,page.after,page.rows])) invalid();
      rows.push(...page.rows); chain = page.digest; after = page.after; index++;
    }
  }
  if (index !== head.pages || chain !== head.chain || after !== head.after || rows.length !== expected) invalid();
  return rows;
}
module.exports = { prepareSourcePage, verifiedRows };
