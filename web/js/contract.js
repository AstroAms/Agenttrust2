// Smart contract & MetaMask integration — preserves exact AgentWallet contract model

export const ABI = [
  "function owner() view returns(address)",
  "function agent() view returns(address)",
  "function expiry() view returns(uint256)",
  "function dailyLimit() view returns(uint256)",
  "function spentOn(uint256) view returns(uint256)",
  "function setRecipient(address,bool)",
  "function revoke()",
  "event Paid(address indexed to,uint256 amount,string memo)",
];

export const SEPOLIA_RPC = "https://ethereum-sepolia-rpc.publicnode.com";
export const SEPOLIA_CHAIN_ID = 11155111n;
export const SEPOLIA_HEX = "0xaa36a7";
export const HOODI_RPC = "https://ethereum-hoodi-rpc.publicnode.com";
export const HOODI_CHAIN_ID = 560048n;
const SEPOLIA = { chainId: SEPOLIA_HEX, chainName: "Ethereum Sepolia", rpcUrls: [SEPOLIA_RPC], blockExplorerUrls: ["https://sepolia.etherscan.io"] };
const HOODI = { chainId: "0x88bb0", chainName: "Ethereum Hoodi", rpcUrls: [HOODI_RPC], blockExplorerUrls: ["https://hoodi.etherscan.io"] };
const LOCAL = { chainId: "0x7a69", chainName: "Hardhat local", rpcUrls: ["http://127.0.0.1:8545"] };
export const LOCAL_CHAIN_ID = 31337n;
export const IS_LOCAL = ["localhost", "127.0.0.1"].includes(location.hostname);

export function isMetaMaskInstalled() {
  return Boolean(window.ethereum);
}

export const switchToSepolia = () => switchNetwork(SEPOLIA);

// Connects MetaMask on the right network and checks that the selected account owns the vault
export async function connectOwner(local, owner) {
  if (!isMetaMaskInstalled()) throw new Error("Install MetaMask to use the owner controls.");
  await window.ethereum.request({ method: "eth_requestAccounts" });
  await switchNetwork(local ? LOCAL : HOODI);
  const wallet = new window.ethers.BrowserProvider(window.ethereum);
  if ((await wallet.getNetwork()).chainId !== (local ? LOCAL_CHAIN_ID : HOODI_CHAIN_ID)) throw new Error("MetaMask is on the wrong network. Switch it and try again.");
  const signer = await wallet.getSigner();
  if (signer.address.toLowerCase() !== owner.toLowerCase()) {
    throw new Error(`Only the owner (${owner.slice(0, 6)}…${owner.slice(-4)}) can do this. Switch account in MetaMask.`);
  }
  return signer;
}

async function switchNetwork(network) {
  if (!isMetaMaskInstalled()) {
    throw new Error("MetaMask is not installed. Install MetaMask, then reload.");
  }
  try {
    await window.ethereum.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: network.chainId }],
    });
  } catch (err) {
    const code = err?.code ?? err?.info?.error?.code;
    if (code === 4902) {
      await window.ethereum.request({
        method: "wallet_addEthereumChain",
        params: [{ ...network, nativeCurrency: { name: "Test Ether", symbol: "ETH", decimals: 18 } }],
      });
      return;
    }
    throw err;
  }
}

export function createReadOnlyDemoConnection(demo) {
  const { ethers } = window;
  const provider = new ethers.JsonRpcProvider(SEPOLIA_RPC, 11155111, {
    staticNetwork: true,
  });
  const contract = new ethers.Contract(demo.wallet, ABI, provider);
  return {
    provider,
    contract,
    mode: "readonly",
    account: null,
    chainId: SEPOLIA_CHAIN_ID,
  };
}

export async function createWalletConnection(addressInput, demo) {
  const { ethers } = window;
  if (!isMetaMaskInstalled()) {
    throw new Error("MetaMask is not installed. Install MetaMask, then reload.");
  }

  const address = addressInput.trim();
  if (!ethers.isAddress(address)) {
    throw new Error("Enter a valid wallet contract address.");
  }

  // Request account access explicitly on user action only
  const accounts = await window.ethereum.request({
    method: "eth_requestAccounts",
  });
  if (!Array.isArray(accounts) || !accounts.length) {
    throw new Error("No MetaMask account connected. Unlock MetaMask and try again.");
  }

  const isDemoAddress =
    demo && address.toLowerCase() === demo.wallet.toLowerCase();
  if (isDemoAddress) {
    await switchToSepolia();
  }

  const provider = new ethers.BrowserProvider(window.ethereum);
  const network = await provider.getNetwork();
  const signer = await provider.getSigner();
  const account = await signer.getAddress();

  const code = await provider.getCode(address);
  if (code === "0x") {
    const wrongNetNote =
      network.chainId !== SEPOLIA_CHAIN_ID && network.chainId !== LOCAL_CHAIN_ID
        ? " You are not connected to Ethereum Sepolia."
        : "";
    throw new Error(
      `No contract found at this address on the selected network.${wrongNetNote}`
    );
  }

  const contract = new ethers.Contract(address, ABI, signer);
  return {
    provider,
    contract,
    mode: "connected",
    account,
    chainId: network.chainId,
  };
}

export async function reconnectContract(address) {
  const { ethers } = window;
  if (!isMetaMaskInstalled()) {
    throw new Error("MetaMask is not installed. Install MetaMask, then reload.");
  }
  const provider = new ethers.BrowserProvider(window.ethereum);
  const network = await provider.getNetwork();
  const signer = await provider.getSigner();
  const account = await signer.getAddress();
  const code = await provider.getCode(address);
  if (code === "0x") {
    throw new Error("No contract found at this address on the selected network.");
  }
  const contract = new ethers.Contract(address, ABI, signer);
  return {
    provider,
    contract,
    mode: "connected",
    account,
    chainId: network.chainId,
  };
}

export async function fetchWalletSnapshot(provider, contract, account = null) {
  const { ethers } = window;
  const latestBlock = await provider.getBlock("latest");
  const day = BigInt(latestBlock.timestamp) / 86400n;

  const [balance, spentToday, dailyLimit, ownerAddress, agentAddress, expiry, network] =
    await Promise.all([
      provider.getBalance(contract.target),
      contract.spentOn(day),
      contract.dailyLimit(),
      contract.owner(),
      contract.agent(),
      contract.expiry(),
      provider.getNetwork(),
    ]);

  const isOwner = Boolean(
    account && ownerAddress && account.toLowerCase() === ownerAddress.toLowerCase()
  );

  return {
    address: contract.target,
    balance,
    spentToday,
    dailyLimit,
    ownerAddress,
    isOwner,
    agentAddress,
    revoked: agentAddress === ethers.ZeroAddress,
    expiry,
    chainId: network.chainId,
    isSepolia: network.chainId === SEPOLIA_CHAIN_ID,
    isLocalChain: network.chainId === LOCAL_CHAIN_ID,
  };
}

// Public endpoints limit how many blocks one search covers, so search in steps
export async function fetchPayments(provider, contract, demo) {
  const end = await provider.getBlockNumber();
  const known =
    demo && contract.target.toLowerCase() === demo.wallet.toLowerCase();
  const out = [];
  for (let b = known ? demo.block : Math.max(0, end - 5000); b <= end; b += 45000) {
    const chunk = await contract.queryFilter(
      "Paid",
      b,
      Math.min(b + 44999, end)
    );
    out.push(...chunk);
  }
  return out.reverse();
}
