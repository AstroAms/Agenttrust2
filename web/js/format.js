// Formatting and error-mapping helpers for AgentTrust frontend

export function shortAddress(address) {
  if (!address || address.length < 10) return address || "–";
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function formatEth(wei) {
  return window.ethers.formatEther(wei);
}

export function formatExpiry(unixSeconds) {
  return new Date(Number(unixSeconds) * 1000).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function formatChainLabel(chainId) {
  if (chainId === 11155111n) return "Sepolia";
  if (chainId === 31337n) return "Localhost (31337)";
  if (chainId === 1n) return "Ethereum Mainnet";
  return `Chain ${chainId}`;
}

export function formatError(err) {
  const { ethers } = window;
  // ethers wraps wallet errors it doesn't recognise as "could not coalesce error": use the wallet's own
  const inner = err?.code === "UNKNOWN_ERROR" ? err.error : null;
  const code = inner?.code ?? err?.code ?? err?.info?.error?.code;

  if (code === 4001 || code === "ACTION_REJECTED") {
    return "Request rejected in MetaMask.";
  }
  if (code === -32002) {
    return "A MetaMask request is already pending. Open MetaMask to continue.";
  }
  if (err?.message === "Failed to fetch") {
    return "Can't reach the blockchain. Your network may block it: try another connection.";
  }
  if (err?.data === ethers.id("NotOwner()").slice(0, 10)) {
    return "Only the wallet's owner can do this. Switch account in MetaMask.";
  }
  if (err?.data === ethers.id("NotAgent()").slice(0, 10)) {
    return "Only the active agent can execute payments.";
  }
  if (inner) {
    const text = inner.data?.message || inner.message || "Unknown wallet error";
    return /block tag|nonce/i.test(text)
      ? `MetaMask remembers an older local chain. Clear this account's activity in MetaMask, restart the browser, then try again. (${text})`
      : `MetaMask: ${text}`;
  }
  return err?.shortMessage || err?.message || "An unexpected error occurred.";
}
