// Shared by the agents, the website and the MCP server. No Hardhat import: it would print to the MCP server's stdout.
const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");

const REASONS = ["Ok", "BadTask", "Expired", "Recipient", "OverTx", "OverBudget", "OverDaily"]; // same order as PolicyRouter.sol
const FILES = { localhost: "vault.local.json", hoodi: "vault.hoodi.json" };
const root = path.join(__dirname, "..");
const deploymentFile = (network) => path.join(root, "web", FILES[network]);

function loadEnv() {
  const file = path.join(root, ".env");
  if (fs.existsSync(file)) process.loadEnvFile(file);
}

function loadDeployment(network) {
  if (!FILES[network]) throw Error("Network must be localhost or hoodi");
  const file = deploymentFile(network);
  if (!fs.existsSync(file)) throw Error(`${file} not found. Deploy the vault first.`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

const abi = (name) => JSON.parse(fs.readFileSync(path.join(root, `artifacts/contracts/v2/${name}.sol/${name}.json`), "utf8")).abi;

// Connects with the agent's key, which can only request payments
async function connectAgent(network) {
  const d = loadDeployment(network);
  const local = network === "localhost";
  const provider = new ethers.JsonRpcProvider(
    local ? "http://127.0.0.1:8545" : process.env.HOODI_RPC_URL || "https://ethereum-hoodi-rpc.publicnode.com",
    local ? 31337 : 560048,
    // a cached nonce breaks payments made in quick succession
    { staticNetwork: true, cacheTimeout: -1, pollingInterval: local ? 250 : 4000 });
  // Local: Hardhat's public test account 1, the agent in deploy-vault.js
  const agent = local
    ? ethers.HDNodeWallet.fromPhrase("test test test test test test test test test test test junk", "", "m/44'/60'/0'/0/1").connect(provider)
    : new ethers.Wallet(process.env.AGENT_PRIVATE_KEY, provider);
  const vault = new ethers.Contract(d.vault, abi("AgentVault"), agent);
  const router = new ethers.Contract(await vault.router(), abi("PolicyRouter"), provider);
  return { d, provider, vault, router };
}

async function readPermission({ d, vault, router }) {
  const day = Math.floor(Date.now() / 86400000);
  const [spent, today, cap, paused] = await Promise.all([
    vault.hashTask(d.task).then((h) => router.spent(d.vault, h)),
    router.daySpent(d.vault, d.token, day), vault.dailyCap(d.token), vault.paused()]);
  return { recipient: d.task.recipient, maxPerPayment: String(d.task.maxPerTx), budget: String(d.task.budget), spent: String(spent),
    dailyLimit: String(cap), spentToday: String(today), expires: new Date(Number(d.task.expiry) * 1000).toISOString(), paused };
}

// Accepts a permission only if the vault would: signed by the owner, for this agent, shop and token
async function checkPermission({ d, vault }, input, sig) {
  const whole = (v) => { if (!/^[1-9]\d{0,17}$/.test(v)) throw Error("Amounts must be whole numbers above 0"); return String(v); };
  const [agent, owner, epoch] = await Promise.all([vault.agent(), vault.owner(), vault.epoch()]);
  if (agent !== vault.runner.address) throw Error("The agent has been revoked, so it can't get a new budget");
  if (!ethers.isHexString(input?.id, 32)) throw Error("Invalid permission");
  // Fixed fields come from the vault, so a permission for anything else fails the signature check
  const task = { id: input.id, agent, token: d.token, recipient: d.shop, maxPerTx: whole(input.maxPerTx),
    budget: whole(input.budget), expiry: whole(input.expiry), epoch: String(epoch) };
  if (BigInt(task.maxPerTx) > BigInt(task.budget)) throw Error("The payment limit can't be above the budget");
  if (Number(task.expiry) * 1000 <= Date.now()) throw Error("The permission has already expired");
  const hash = await vault.hashTask(task);
  let signature, signer;
  try {
    signature = ethers.Signature.from(sig).serialized;
    signer = ethers.recoverAddress(hash, signature);
  } catch { throw Error("Invalid signature"); }
  if (signer !== owner) throw Error("Only the vault's owner can sign a budget");
  if (await vault.cancelled(hash)) throw Error("This permission was cancelled");
  return { task, sig: signature };
}

function savePermission(network, { task, sig }) {
  const file = deploymentFile(network);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ ...loadDeployment(network), task, sig }, null, 2) + "\n");
  fs.renameSync(`${file}.tmp`, file); // never leaves a half-written file
}

// status is "PAID", "BLOCKED: <reason>" (recorded on-chain) or "REFUSED: <error>" (reverted, not recorded)
async function sendPayment(vault, task, sig, to, amount) {
  let receipt;
  try {
    receipt = await (await vault.pay(task, sig, to, amount)).wait();
  } catch (err) {
    return { status: `REFUSED: ${err.revert?.name || /custom error '(\w+)/.exec(err.message)?.[1] || err.shortMessage || err.message}` };
  }
  const events = receipt.logs.map((l) => vault.interface.parseLog(l));
  const blocked = events.find((e) => e?.name === "Blocked");
  return { status: blocked ? `BLOCKED: ${REASONS[blocked.args.reason]}` : "PAID", txHash: receipt.hash };
}
const payFromVault = async (...args) => (await sendPayment(...args)).status;

module.exports = { checkPermission, connectAgent, deploymentFile, loadDeployment, loadEnv, payFromVault, readPermission, savePermission, sendPayment };
