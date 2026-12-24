// AgentTrust UI controller — MetaMask lifecycle & role-aware status

import {
  IS_LOCAL,
  SEPOLIA_CHAIN_ID,
  createReadOnlyDemoConnection,
  createWalletConnection,
  fetchPayments,
  fetchWalletSnapshot,
  isMetaMaskInstalled,
  reconnectContract,
  switchToSepolia,
} from "./contract.js";
import {
  formatChainLabel,
  formatError,
  formatEth,
  formatExpiry,
  shortAddress,
} from "./format.js";

const $ = (id) => document.getElementById(id);

const state = {
  provider: null,
  contract: null,
  demo: null,
  mode: "disconnected", // "disconnected" | "readonly" | "connected"
  account: null,
  chainId: null,
  isOwner: false,
  ownerAddress: null,
  contractLoaded: false,
  busy: false,
  listenersAttached: false,
};

function isCorrectNetwork() {
  if (state.chainId === null) return false;
  if (state.chainId === SEPOLIA_CHAIN_ID) return true;
  if (IS_LOCAL && state.chainId === 31337n) return true;
  return false;
}

function setStatus(text, tone = "neutral") {
  const el = $("msg");
  el.textContent = text;
  el.className = tone === "neutral" ? "" : tone;
}

function setBusy(nextBusy) {
  state.busy = nextBusy;
  $("load").disabled = nextBusy;
  syncOwnerControls();
}

function syncConnectionPill() {
  const pill = $("conn-pill");
  pill.className = "status-pill";

  if (state.mode === "readonly") {
    pill.textContent = "Read-only · Sepolia";
    pill.classList.add("is-readonly");
    return;
  }

  if (state.mode === "connected") {
    if (!isCorrectNetwork()) {
      pill.textContent = `Wrong network · ${formatChainLabel(state.chainId)}`;
      pill.classList.add("is-wrong");
      return;
    }
    pill.textContent = `Connected · ${formatChainLabel(state.chainId)}`;
    pill.classList.add("is-connected");
    return;
  }

  pill.textContent = "Wallet disconnected";
}

function syncOwnerControls() {
  const canWrite =
    !state.busy &&
    state.mode === "connected" &&
    state.contractLoaded &&
    isCorrectNetwork() &&
    state.isOwner;

  $("rec").disabled = !canWrite;
  $("allow").disabled = !canWrite;
  $("block").disabled = !canWrite;
  $("revoke").disabled = !canWrite;

  const roleEl = $("role-meta");
  roleEl.className = "band-meta";

  if (!state.contractLoaded) {
    roleEl.textContent = "Contract not loaded";
    setRecipientFeedback("Connect an owner wallet to modify recipient permissions.");
    return;
  }
  if (state.mode === "readonly") {
    roleEl.textContent = "Read-only · Connect owner wallet";
    setRecipientFeedback("Read-only view. Connect the contract owner wallet to edit.");
    return;
  }
  if (state.mode !== "connected") {
    roleEl.textContent = "Wallet disconnected";
    setRecipientFeedback("Connect an owner wallet to modify recipient permissions.");
    return;
  }
  if (!isCorrectNetwork()) {
    roleEl.textContent = "Incorrect network · Switch to Sepolia";
    roleEl.classList.add("is-warn");
    setRecipientFeedback("Switch MetaMask to Ethereum Sepolia to edit permissions.");
    return;
  }
  if (state.isOwner) {
    roleEl.textContent = `Owner connected · ${shortAddress(state.account)}`;
    roleEl.classList.add("is-owner");
    updateRecipientFeedback();
    return;
  }
  roleEl.textContent = `Non-owner wallet · ${shortAddress(state.account)}`;
  roleEl.classList.add("is-non-owner");
  setRecipientFeedback(`Only contract owner ${shortAddress(state.ownerAddress)} can edit.`);
}

function setRecipientFeedback(text, tone = "neutral") {
  const el = $("rec-hint");
  if (!el) return;
  el.textContent = text;
  el.className = "field-feedback";
  if (tone === "valid") el.classList.add("is-valid");
  if (tone === "invalid") el.classList.add("is-invalid");
}

function updateRecipientFeedback() {
  const raw = $("rec").value.trim();
  if (!raw) {
    setRecipientFeedback("Enter an EVM address to allow or block.");
    return;
  }
  if (window.ethers.isAddress(raw)) {
    setRecipientFeedback("Valid recipient address.", "valid");
  } else {
    setRecipientFeedback("Enter a valid 0x EVM address.", "invalid");
  }
}

function setEthMetric(el, wei) {
  const amount = document.createElement("span");
  amount.textContent = formatEth(wei);
  const unit = document.createElement("span");
  unit.className = "metric-unit";
  unit.textContent = "ETH";
  el.replaceChildren(amount, unit);
}

function updateScanLink(isSepolia, address) {
  const link = $("scan");
  link.hidden = !(isSepolia && address);
  if (isSepolia && address) {
    link.href = `https://sepolia.etherscan.io/address/${address}`;
  }
}

function updateSwitchButton(show) {
  $("switch-net").hidden = !show;
}

function updateSpendMeter(spentToday, dailyLimit) {
  const fill = $("spend-meter");
  const pctEl = $("spend-pct");
  if (dailyLimit <= 0n) {
    fill.style.width = "0%";
    fill.className = "meter-fill";
    pctEl.textContent = "–";
    pctEl.className = "metric-pct mono";
    return;
  }
  const pct = Math.min(100, Number((spentToday * 10000n) / dailyLimit) / 100);
  fill.style.width = `${pct}%`;
  fill.className = "meter-fill";
  pctEl.textContent = `${pct % 1 === 0 ? pct.toFixed(0) : pct.toFixed(1)}% used`;
  pctEl.className = "metric-pct mono";
  if (pct >= 100) {
    fill.classList.add("is-full");
    pctEl.classList.add("is-full");
  } else if (pct >= 75) {
    fill.classList.add("is-near");
    pctEl.classList.add("is-near");
  }
}

function resetOverview(message = "No wallet loaded.") {
  state.contractLoaded = false;
  state.isOwner = false;
  state.ownerAddress = null;

  $("bal").textContent = "–";
  $("spent").textContent = "–";
  $("spent-limit").textContent = "UTC daily window";
  updateSpendMeter(0n, 0n);

  const agentEl = $("ag");
  agentEl.textContent = "–";
  agentEl.className = "metric-value agent-status";
  $("ag-addr").textContent = "Execution authority";

  $("exp").textContent = "–";
  $("contract-meta").textContent = "No contract loaded";
  $("pay-count").textContent = "0 entries";

  const empty = document.createElement("li");
  empty.className = "ledger-empty";
  const title = document.createElement("strong");
  title.className = "ledger-empty-title";
  title.textContent = message;
  const note = document.createElement("span");
  note.textContent = "Connect a deployed AgentWallet contract above to inspect on-chain payments.";
  empty.append(title, note);
  $("log").replaceChildren(empty);

  updateScanLink(false, null);
  syncConnectionPill();
  syncOwnerControls();
}

function renderPayments(events) {
  const list = $("log");
  const count = $("pay-count");

  if (!events.length) {
    const empty = document.createElement("li");
    empty.className = "ledger-empty";
    const title = document.createElement("strong");
    title.className = "ledger-empty-title";
    title.textContent = "No payments recorded";
    const note = document.createElement("span");
    note.textContent = "Approved agent payments emitted by this contract will appear here.";
    empty.append(title, note);
    list.replaceChildren(empty);
    count.textContent = "0 entries";
    return;
  }

  count.textContent = `${events.length} ${events.length === 1 ? "entry" : "entries"}`;

  const rows = events.map((ev) => {
    const li = document.createElement("li");
    li.className = "ledger-row";

    const amount = document.createElement("span");
    amount.className = "ledger-amount";
    const num = document.createElement("span");
    num.textContent = formatEth(ev.args.amount);
    const unit = document.createElement("span");
    unit.className = "ledger-unit";
    unit.textContent = "ETH";
    amount.append(num, unit);

    const memo = document.createElement("span");
    memo.className = "ledger-memo";
    memo.textContent = ev.args.memo || "—";

    const to = document.createElement("span");
    to.className = "ledger-to";
    to.textContent = ev.args.to;

    li.append(amount, memo, to);
    return li;
  });

  list.replaceChildren(...rows);
}

async function refresh() {
  const [snap, events] = await Promise.all([
    fetchWalletSnapshot(state.provider, state.contract, state.account),
    fetchPayments(state.provider, state.contract, state.demo),
  ]);

  state.chainId = snap.chainId;
  state.ownerAddress = snap.ownerAddress;
  state.isOwner = snap.isOwner;
  state.contractLoaded = true;

  setEthMetric($("bal"), snap.balance);
  setEthMetric($("spent"), snap.spentToday);
  $("spent-limit").textContent = `of ${formatEth(snap.dailyLimit)} ETH daily limit`;
  updateSpendMeter(snap.spentToday, snap.dailyLimit);

  const agentEl = $("ag");
  agentEl.textContent = snap.revoked ? "Revoked" : "Active";
  agentEl.className = `metric-value agent-status ${snap.revoked ? "revoked" : "active"}`;
  $("ag-addr").textContent = snap.revoked
    ? "Access terminated"
    : shortAddress(snap.agentAddress);

  $("exp").textContent = formatExpiry(snap.expiry);
  $("contract-meta").textContent = `Contract ${shortAddress(snap.address)}`;

  updateScanLink(snap.isSepolia, snap.address);
  updateSwitchButton(state.mode === "connected" && !isCorrectNetwork());
  syncConnectionPill();
  syncOwnerControls();
  renderPayments(events);
}

function attachWalletListeners() {
  if (state.listenersAttached || !isMetaMaskInstalled()) return;
  if (typeof window.ethereum.on !== "function") return;
  state.listenersAttached = true;

  window.ethereum.on("accountsChanged", async (accounts) => {
    if (!Array.isArray(accounts) || !accounts.length) {
      state.provider = null;
      state.contract = null;
      state.mode = "disconnected";
      state.account = null;
      updateSwitchButton(false);
      resetOverview("Wallet disconnected.");
      setStatus("Wallet disconnected. Click Connect and load to reconnect.", "neutral");
      return;
    }

    state.account = accounts[0];
    const targetAddress = state.contract?.target;
    if (state.contractLoaded && state.mode === "connected" && targetAddress) {
      await run(async () => {
        const conn = await reconnectContract(targetAddress);
        state.provider = conn.provider;
        state.contract = conn.contract;
        state.account = conn.account;
        state.chainId = conn.chainId;
        await refresh();
      }, `Account switched to ${shortAddress(accounts[0])}`);
    } else {
      syncConnectionPill();
      syncOwnerControls();
    }
  });

  window.ethereum.on("chainChanged", async (hexChainId) => {
    try {
      state.chainId = BigInt(hexChainId);
    } catch {
      state.chainId = null;
    }
    updateSwitchButton(state.mode === "connected" && !isCorrectNetwork());
    syncConnectionPill();
    syncOwnerControls();

    if (!isCorrectNetwork()) {
      setStatus(
        `Incorrect network (${formatChainLabel(state.chainId)}). Switch to Ethereum Sepolia.`,
        "error"
      );
      return;
    }

    const targetAddress = state.contract?.target;
    if (state.mode === "connected" && targetAddress) {
      await run(async () => {
        const conn = await reconnectContract(targetAddress);
        state.provider = conn.provider;
        state.contract = conn.contract;
        state.account = conn.account;
        state.chainId = conn.chainId;
        await refresh();
      }, `Switched to ${formatChainLabel(state.chainId)}`);
    }
  });
}

async function run(task, successMessage = "Done") {
  if (state.busy) return;
  setBusy(true);
  try {
    setStatus("Working…");
    await task();
    setStatus(successMessage, "success");
  } catch (err) {
    setStatus(formatError(err), "error");
  } finally {
    setBusy(false);
  }
}

function requireOwnerSigner() {
  if (state.mode !== "connected" || !state.contract?.runner?.sendTransaction) {
    throw new Error("Connect your wallet and load the contract first.");
  }
  if (!isCorrectNetwork()) {
    throw new Error("Switch MetaMask to Ethereum Sepolia first.");
  }
  if (!state.isOwner) {
    throw new Error(
      `Only the contract owner (${shortAddress(state.ownerAddress)}) can perform this action.`
    );
  }
}

function validateRecipientAddress() {
  const recipient = $("rec").value.trim();
  if (!window.ethers.isAddress(recipient)) {
    throw new Error("Enter a valid recipient address (0x…).");
  }
  return recipient;
}

// Initial safe UI state (never auto-requests wallet access on load)
syncConnectionPill();
syncOwnerControls();

if (!isMetaMaskInstalled()) {
  setStatus(
    "MetaMask not detected. Install MetaMask to connect a wallet and manage permissions.",
    "neutral"
  );
}

$("rec").addEventListener("input", () => {
  if (state.mode === "connected" && state.isOwner && isCorrectNetwork()) {
    updateRecipientFeedback();
  }
});

$("load").addEventListener("click", () =>
  run(async () => {
    attachWalletListeners();
    const conn = await createWalletConnection($("addr").value, state.demo);
    state.provider = conn.provider;
    state.contract = conn.contract;
    state.mode = conn.mode;
    state.account = conn.account;
    state.chainId = conn.chainId;
    await refresh();
  }, "Wallet and contract loaded")
);

$("switch-net").addEventListener("click", () =>
  run(async () => {
    attachWalletListeners();
    await switchToSepolia();
    if ($("addr").value.trim()) {
      const conn = await createWalletConnection($("addr").value, state.demo);
      state.provider = conn.provider;
      state.contract = conn.contract;
      state.mode = conn.mode;
      state.account = conn.account;
      state.chainId = conn.chainId;
      await refresh();
    }
  }, "Switched to Ethereum Sepolia")
);

const runOwnerAction = (fn, successMessage) => () =>
  run(async () => {
    requireOwnerSigner();
    const tx = await fn();
    setStatus("Waiting for confirmation…");
    await tx.wait();
    await refresh();
  }, successMessage);

$("allow").addEventListener(
  "click",
  runOwnerAction(
    () => state.contract.setRecipient(validateRecipientAddress(), true),
    "Recipient allowed"
  )
);

$("block").addEventListener(
  "click",
  runOwnerAction(
    () => state.contract.setRecipient(validateRecipientAddress(), false),
    "Recipient blocked"
  )
);

// Revoke confirmation dialog (prevents accidental irreversible click)
const revokeDialog = $("revoke-dialog");

$("revoke").addEventListener("click", () => {
  try {
    requireOwnerSigner();
  } catch (err) {
    setStatus(formatError(err), "error");
    return;
  }
  if (typeof revokeDialog.showModal === "function") {
    revokeDialog.showModal();
  } else if (window.confirm("Permanently revoke this agent? This cannot be undone.")) {
    runOwnerAction(() => state.contract.revoke(), "Agent revoked")();
  }
});

$("revoke-cancel").addEventListener("click", () => revokeDialog.close());

$("revoke-confirm").addEventListener("click", () => {
  revokeDialog.close();
  runOwnerAction(() => state.contract.revoke(), "Agent revoked")();
});

// Hosted demo: show the live wallet read-only, without requesting MetaMask
(async () => {
  if (IS_LOCAL) return;
  const response = await fetch("sepolia.json").catch(() => null);
  if (!response?.ok) return;
  state.demo = await response.json();
  $("addr").value = state.demo.wallet;
  await run(async () => {
    const conn = createReadOnlyDemoConnection(state.demo);
    state.provider = conn.provider;
    state.contract = conn.contract;
    state.mode = conn.mode;
    state.account = conn.account;
    state.chainId = conn.chainId;
    await refresh();
  }, "Live Sepolia demo loaded (read-only)");
})();
