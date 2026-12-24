// v2 dashboard: polls the vault and shows paid and blocked requests as they reach the chain
import { HOODI_CHAIN_ID, HOODI_RPC, IS_LOCAL as ON_LOCALHOST, LOCAL_CHAIN_ID, connectOwner } from "./contract.js";
import { formatError, formatExpiry, shortAddress } from "./format.js";

const { ethers } = window;
const IS_LOCAL = ON_LOCALHOST && !new URLSearchParams(location.search).has("hoodi"); // localhost:3000/?hoodi shows the public vault
const $ = (id) => document.getElementById(id);
const REASONS = ["", "Permission not valid", "Permission expired", "Recipient not allowed", "Over the payment limit",
  "Over the task budget", "Over the daily limit"]; // same order as PolicyRouter.sol
const VAULT_ABI = [
  "function agent() view returns(address)",
  "function owner() view returns(address)",
  "function router() view returns(address)",
  "function paused() view returns(bool)",
  "function strikes() view returns(uint256)",
  "function hashTask((bytes32 id,address agent,address token,address recipient,uint256 maxPerTx,uint256 budget,uint256 expiry,uint256 epoch)) view returns(bytes32)",
  "function pause()",
  "function unpause()",
  "function setAgent(address)",
  "event Paid(bytes32 indexed taskId,address indexed to,address token,uint256 amount)",
  "event Blocked(bytes32 indexed taskId,address indexed to,address token,uint256 amount,uint8 reason)",
  "event CircuitBroken()",
];
const TOKEN_ABI = [
  "function balanceOf(address) view returns(uint256)",
  "event Transfer(address indexed from,address indexed to,uint256 value)",
];
const ROUTER_ABI = ["function spent(address,bytes32) view returns(uint256)"];
const CHAIN_ID = IS_LOCAL ? LOCAL_CHAIN_ID : HOODI_CHAIN_ID;
const STEP = 45000; // public endpoints limit how many blocks one search covers

let d, provider, vault, token, nextBlock, taskHash;
let owner = null;
let busy = false;
const lost = { key: 0n, vault: 0n };

const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const who = (a) => (same(a, d.shop) ? "Approved shop" : same(a, d.attacker) ? "Attacker" : "Unknown") + ` · ${shortAddress(a)}`;

function setMessage(text, tone = "") {
  $("msg").textContent = text;
  $("msg").className = tone;
}

function setAmount(el, value) {
  el.textContent = String(value);
  const unit = document.createElement("span");
  unit.className = "metric-unit";
  unit.textContent = "mUSD";
  el.append(unit);
}

function describe(log) {
  if (same(log.address, d.token)) {
    const { from, to, value } = token.interface.parseLog(log).args;
    if (same(to, d.attacker) && same(from, d.vault)) lost.vault += value;
    if (!same(from, d.agent)) return null; // vault payments are listed from the vault's own events
    const theft = same(to, d.attacker);
    if (theft) lost.key += value;
    return { tone: theft ? "bad" : "", outcome: theft ? "Stolen" : "Paid", text: "Agent holds the funds, no rules", to, amount: value };
  }
  const ev = vault.interface.parseLog(log);
  if (ev?.name === "Paid") return { tone: "good", outcome: "Paid", text: "From the vault, within budget", ...ev.args.toObject() };
  if (ev?.name === "Blocked") return { tone: "bad", outcome: "Blocked", text: REASONS[ev.args.reason], to: ev.args.to, amount: ev.args.amount };
  if (ev?.name === "CircuitBroken") return { tone: "bad", outcome: "Vault paused", text: "Three blocked attempts" };
  return null;
}

function row(log, item) {
  const li = document.createElement("li");
  li.className = `ledger-row ${item.tone && `is-${item.tone}`}`;
  const cell = (className, text, parent = li) => {
    const el = document.createElement("span");
    el.className = className;
    el.textContent = text;
    parent.append(el);
    return el;
  };
  const amount = cell("ledger-amount", item.amount === undefined ? "–" : String(item.amount));
  if (item.amount !== undefined) cell("ledger-unit", "mUSD", amount);
  const result = cell("ledger-memo", "");
  cell("ledger-outcome", item.outcome, result);
  cell("ledger-note", item.text, result);
  const detail = cell("ledger-to", item.to ? who(item.to) : "");
  if (!IS_LOCAL) {
    const a = document.createElement("a");
    a.href = `https://hoodi.etherscan.io/tx/${log.transactionHash}`;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = "Transaction ↗";
    detail.append(" ", a);
  }
  return li;
}

// shortcut: a chain reorganisation can leave a stale row until reload, re-read recent blocks if used beyond demos
async function readNewEvents() {
  const end = await provider.getBlockNumber();
  while (nextBlock <= end) {
    const to = Math.min(nextBlock + STEP - 1, end);
    const logs = await provider.getLogs({ address: [d.vault, d.token], fromBlock: nextBlock, toBlock: to });
    nextBlock = to + 1;
    for (const log of logs) {
      const item = describe(log);
      if (!item) continue;
      $("log").querySelector(".ledger-empty")?.remove();
      $("log").prepend(row(log, item));
    }
  }
  const n = $("log").querySelectorAll(".ledger-row").length;
  $("pay-count").textContent = n ? `${n} ${n === 1 ? "entry" : "entries"}` : "";
}

async function refresh() {
  await readNewEvents();
  const router = new ethers.Contract(await vault.router(), ROUTER_ABI, provider);
  const [paused, strikes, agent, currentOwner, spent, keyBal, vaultBal] = await Promise.all([
    vault.paused(), vault.strikes(), vault.agent(), vault.owner(), router.spent(d.vault, taskHash),
    token.balanceOf(d.agent), token.balanceOf(d.vault),
  ]);
  owner = currentOwner;
  const revoked = agent === ethers.ZeroAddress;

  const pill = $("conn-pill");
  pill.textContent = revoked ? "Agent revoked" : paused ? "Vault paused" : `Active · ${strikes} of 3 strikes`;
  pill.className = `status-pill ${paused || revoked ? "is-wrong" : "is-connected"}`;

  setAmount($("bal"), vaultBal);
  setAmount($("spent"), spent);
  const pct = Number((spent * 100n) / BigInt(d.task.budget));
  $("spend-pct").textContent = `${pct}% used`;
  $("spend-meter").style.width = `${pct}%`;
  $("ag").textContent = revoked ? "Revoked" : "Active";
  $("ag").className = `metric-value agent-status ${revoked ? "revoked" : "active"}`;
  $("ag-addr").textContent = revoked ? "Access removed" : shortAddress(agent);
  for (const [name, bal] of [["key", keyBal], ["vault", vaultBal]]) {
    $(`${name}-lost`).textContent = `${lost[name]} mUSD stolen`;
    $(`${name}-lost`).classList.toggle("is-bad", lost[name] > 0n);
    $(`${name}-bal`).textContent = `${bal} mUSD left`;
  }
  $("role-meta").textContent = `Owner ${shortAddress(owner)}`;
  $("pause").disabled = busy || paused;
  $("unpause").disabled = busy || !paused;
  $("revoke").disabled = busy || revoked;
}

async function poll() {
  try {
    await refresh();
    if ($("msg").className === "stale") setMessage("Live. Updates automatically.");
  } catch (err) {
    setMessage(`Can't update: ${formatError(err)}`, "stale");
  }
  setTimeout(poll, IS_LOCAL ? 1500 : 12000);
}

async function ownerAction(send, done) {
  if (busy) return;
  busy = true;
  for (const id of ["pause", "unpause", "revoke"]) $(id).disabled = true;
  try {
    setMessage("Confirm in MetaMask…");
    const tx = await send(vault.connect(await connectOwner(IS_LOCAL, owner)));
    setMessage("Waiting for confirmation…");
    await tx.wait();
    setMessage(done, "success");
  } catch (err) {
    setMessage(formatError(err), "error");
  } finally {
    busy = false;
    await refresh().catch(() => {}); // the next poll reports connection problems
  }
}

$("pause").addEventListener("click", () => ownerAction((v) => v.pause(), "Vault paused."));
$("unpause").addEventListener("click", () => ownerAction((v) => v.unpause(), "Vault unpaused."));
$("revoke").addEventListener("click", () => $("revoke-dialog").showModal());
$("revoke-cancel").addEventListener("click", () => $("revoke-dialog").close());
$("revoke-confirm").addEventListener("click", () => {
  $("revoke-dialog").close();
  ownerAction((v) => v.setAgent(ethers.ZeroAddress), "Agent revoked.");
});

(async () => {
  const response = await fetch(IS_LOCAL ? "vault.local.json" : "vault.hoodi.json", { cache: "no-store" }).catch(() => null);
  if (!response?.ok) {
    $("conn-pill").textContent = "Not deployed";
    setMessage(IS_LOCAL ? "No local vault found. Run npm run deploy, then reload." : "The v2 vault isn't on Hoodi yet. The v1 wallet is live: see the v1 wallet page.");
    return;
  }
  d = await response.json();
  provider = new ethers.JsonRpcProvider(IS_LOCAL ? "http://127.0.0.1:8545" : HOODI_RPC, Number(CHAIN_ID), { staticNetwork: true });
  vault = new ethers.Contract(d.vault, VAULT_ABI, provider);
  token = new ethers.Contract(d.token, TOKEN_ABI, provider);
  nextBlock = d.block;
  $("addr").value = d.vault;
  $("network").textContent = IS_LOCAL ? "Local chain" : "Hoodi testnet";
  $("contract-meta").textContent = `Contract ${shortAddress(d.vault)}`;
  $("spent-limit").textContent = `of ${d.task.budget} mUSD, up to ${d.task.maxPerTx} per payment, only to ${shortAddress(d.task.recipient)}`;
  $("exp").textContent = formatExpiry(d.task.expiry);
  if (!IS_LOCAL) {
    $("scan").href = `https://hoodi.etherscan.io/address/${d.vault}`;
    $("scan").hidden = false;
  }
  try {
    taskHash = await vault.hashTask(d.task);
  } catch (err) {
    $("conn-pill").textContent = "Offline";
    setMessage(`Can't read the vault: ${formatError(err)} Reload to try again.`, "error");
    return;
  }
  setMessage("Live. Updates automatically.");
  poll();
})();
