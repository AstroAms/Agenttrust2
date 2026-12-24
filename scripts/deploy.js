const fs = require("fs");
const { ethers, network } = require("hardhat");
const c = require("./config")[network.name];

async function main() {
  if (!c) throw Error("Use --network localhost or --network sepolia");
  const [owner, agent, shop] = await ethers.getSigners();
  if (!shop) throw Error("No accounts. Run `npm run setup:testnet` first.");
  const e = ethers.parseEther;
  const balance = await ethers.provider.getBalance(owner.address);
  const needed = e(c.fund) + e(c.agentGas) + e("0.005"); // last part is for deployment gas
  if (balance < needed) {
    throw Error(`Owner ${owner.address} has ${ethers.formatEther(balance)} ETH, needs about ${ethers.formatEther(needed)}`);
  }

  const expiry = Math.floor(Date.now() / 1000) + c.days * 86400;
  const w = await ethers.deployContract("AgentWallet",
    [agent.address, e(c.perTx), e(c.daily), expiry], { value: e(c.fund) });
  const receipt = await w.deploymentTransaction().wait();
  // Saved straight away, so the address is kept even if a later step fails
  fs.writeFileSync(c.file, JSON.stringify({
    wallet: w.target, shop: shop.address, block: receipt.blockNumber,
  }) + "\n");
  console.log("Wallet:", w.target);

  await (await w.setRecipient(shop.address, true)).wait();
  console.log("Approved shop:", shop.address);
  if (e(c.agentGas) > 0n) {
    await (await owner.sendTransaction({ to: agent.address, value: e(c.agentGas) })).wait();
    console.log(`Sent agent ${c.agentGas} ETH for gas`);
  }
  if (network.name === "sepolia") console.log(`https://sepolia.etherscan.io/address/${w.target}`);
}
main().catch((err) => { console.error(err.message); process.exit(1); });
