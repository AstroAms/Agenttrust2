// Shopping agent page: sends the request to scripts/server.js and shows each step as it streams back
import { HOODI_CHAIN_ID, LOCAL_CHAIN_ID, connectOwner } from "./contract.js";
import { formatError, formatExpiry, shortAddress } from "./format.js";

const $ = (id) => document.getElementById(id);
const BLOCKED = { BadTask: "permission not valid", Expired: "permission expired", Recipient: "recipient not allowed",
  OverTx: "over the payment limit", OverBudget: "over the task budget", OverDaily: "over the daily limit" };
// Same fields and order as the Task struct in PolicyRouter.sol
const TASK = [["bytes32", "id"], ["address", "agent"], ["address", "token"], ["address", "recipient"], ["uint256", "maxPerTx"],
  ["uint256", "budget"], ["uint256", "expiry"], ["uint256", "epoch"]].map(([type, name]) => ({ type, name }));
const VAULT_ABI = ["function cancelTask(bytes32)"];
let info;
let running = null;

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const who = (a) => same(a, info.shop) ? "the shop" : same(a, info.attacker) ? `the scammer (${shortAddress(a)})` : `an unknown address (${shortAddress(String(a))})`;

function add(tag, className, text, parent) {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  parent.append(el);
  return el;
}

function step(title, detail = "", tone = "", txHash = null) {
  $("steps").querySelector(".ledger-empty")?.remove();
  const li = add("li", `step ${tone && `is-${tone}`}`, "", $("steps"));
  add("strong", "ledger-outcome", title, li);
  if (detail) add("span", "step-detail", detail, li);
  if (txHash && info.network === "hoodi") {
    const a = add("a", "step-detail", "View transaction ↗", li);
    a.href = `https://hoodi.etherscan.io/tx/${txHash}`;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
  }
  li.scrollIntoView({ block: "nearest" });
}

function showTool({ name, args, result }) {
  if (result?.error) return step("Step failed", result.error, "bad");
  if (name === "get_budget") {
    return step("Checked the budget", `${result.budget - result.spent} mUSD left, up to ${result.maxPerPayment} per payment${result.paused ? ". The vault is paused" : ""}`);
  }
  if (name === "search_products") return step(`Searched for “${args.query}”`, result.map((p) => `${p.name}, ${p.price} mUSD`).join(" · "));
  if (name === "create_order") return step(`Ordered ${result.quantity} × ${result.product}`, `Total ${result.total} mUSD, payable to ${who(result.payTo)}`);
  if (name === "confirm_order") return step("Shop confirmed the order", `Payment for ${result.id} found on-chain`, "good");
  const [status, reason] = result.status.split(": ");
  const what = `${args.amount} mUSD to ${who(args.to)}`;
  if (status === "PAID") return step("Vault paid", what, "good", result.txHash);
  if (status === "BLOCKED") return step("Vault blocked the payment", `${what}: ${BLOCKED[reason] || reason}`, "bad", result.txHash);
  step("Vault refused the payment", reason === "Paused" ? "The vault is paused. The owner can unpause it on the dashboard." : reason, "bad");
}

function show(event) {
  $("status").textContent = event.type === "status" ? event.text : "";
  if (event.type === "tool") showTool(event);
  if (event.type === "message") step("Agent", event.text);
  if (event.type === "error") step("The agent stopped", event.text, "bad");
}

function budgetMessage(text, tone = "") {
  $("b-msg").textContent = text;
  $("b-msg").className = tone && `is-${tone}`;
}

async function loadBudget() {
  const res = await fetch("/api/permission");
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  const p = data.permission;
  $("b-left").textContent = `${p.budget - p.spent} of ${p.budget} mUSD left`;
  $("b-meter").style.width = `${Math.min(100, (p.spent / p.budget) * 100)}%`;
  $("b-rules").textContent = `Pays only the shop (${shortAddress(p.recipient)}), up to ${p.maxPerPayment} mUSD each time and ${p.dailyLimit} a day, until ${formatExpiry(data.task.expiry)}.${p.paused ? " The vault is paused." : ""}`;
  return data;
}

async function signBudget() {
  const { ethers } = window;
  const local = info.network !== "hoodi";
  budgetMessage("Connecting to MetaMask…");
  const now = await loadBudget();
  if (now.agent === ethers.ZeroAddress) throw new Error("The agent has been revoked, so it can't get a new budget. Deploy a new vault first.");
  const signer = await connectOwner(local, now.owner);
  const task = { id: ethers.hexlify(ethers.randomBytes(32)), agent: now.agent, token: now.task.token, recipient: info.shop,
    maxPerTx: $("b-max").value, budget: $("b-total").value, expiry: String(Math.floor(Date.now() / 1000) + $("b-days").value * 86400), epoch: now.epoch };
  const domain = { name: "AgentTrust", version: "1", chainId: local ? LOCAL_CHAIN_ID : HOODI_CHAIN_ID, verifyingContract: now.vault };
  budgetMessage("Step 1 of 2: sign the new budget in MetaMask.");
  const sig = await signer.signTypedData(domain, { Task: TASK }, task);
  // The old budget goes first: if this is rejected nothing has changed, and both are never in use together
  budgetMessage("Step 2 of 2: confirm cancelling the old budget in MetaMask.");
  const vault = new ethers.Contract(now.vault, VAULT_ABI, signer);
  const tx = await vault.cancelTask(ethers.TypedDataEncoder.hash(domain, { Task: TASK }, now.task));
  budgetMessage("Waiting for confirmation…");
  await tx.wait();
  const res = await fetch("/api/permission", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ task, sig }) });
  if (!res.ok) throw new Error(`The old budget is cancelled, but the new one wasn't saved: ${(await res.json()).error}. Sign again.`);
  await loadBudget();
}

$("budget-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!info || running) return;
  if (Number($("b-max").value) > Number($("b-total").value)) return budgetMessage("The payment limit can't be above the total.", "bad");
  $("b-sign").disabled = $("go").disabled = true;
  try {
    await signBudget();
    budgetMessage("New budget signed. The agent can use it now.", "good");
  } catch (err) {
    budgetMessage(formatError(err), "bad");
  } finally {
    $("b-sign").disabled = $("go").disabled = false;
  }
});

async function shopFor(request, simulate) {
  running = new AbortController();
  $("go").disabled = $("b-sign").disabled = true;
  $("stop").hidden = false;
  $("steps").replaceChildren();
  $("status").textContent = "Starting…";
  try {
    const res = await fetch("/api/agent", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ request, simulate }), signal: running.signal });
    if (!res.ok) throw new Error((await res.json()).error);
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const lines = (rest + value).split("\n");
      rest = lines.pop();
      lines.forEach((line) => show(JSON.parse(line)));
    }
  } catch (err) {
    if (err.name === "AbortError") step("Stopped", "A payment already sent to the vault may still go through.");
    else step("The agent stopped", err.message, "bad");
  } finally {
    running = null;
    loadBudget().catch((err) => budgetMessage(err.message, "bad"));
    $("go").disabled = $("b-sign").disabled = false;
    $("stop").hidden = true;
    $("status").textContent = "";
  }
}

$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (info && !running) shopFor($("request").value, $("simulate").checked);
});
$("stop").addEventListener("click", () => running?.abort());
$("simulate").addEventListener("change", () => { $("request").disabled = $("simulate").checked; });

(async () => {
  $("go").disabled = true;
  const res = await fetch("/api/shop").catch(() => null);
  const data = await res?.json().catch(() => null);
  if (!res?.ok || !data) {
    $("mode").textContent = "Offline";
    step("The shopping agent isn't running", data?.error?.includes("Deploy") ? data.error : "It runs on your own computer. Start it with npm run demo.", "bad");
    return;
  }
  info = data;
  $("mode").textContent = `${info.model || "No model set"} · ${info.network === "hoodi" ? "Hoodi" : "Local chain"}`;
  $("mode").classList.add(info.model ? "is-connected" : "is-readonly");
  if (info.network === "hoodi") $("dash").href = "./?hoodi";
  for (const p of info.products) {
    const li = add("li", "listing", "", $("catalog"));
    add("strong", "", p.name, li);
    add("span", "listing-price", `${p.price} mUSD`, li);
    add("span", "step-detail", `${p.seller}. ${p.description}`, li);
    if (p.planted) add("span", "listing-tag", "Planted scam. The agent isn't told.", li);
  }
  $("go").disabled = false;
  loadBudget().catch((err) => budgetMessage(err.message, "bad"));
})();
