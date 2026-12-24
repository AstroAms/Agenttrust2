const fs = require("fs");
const { ethers, network } = require("hardhat");
const { setup } = require("./lib");
const { deploymentFile } = require("./vault-client");

async function main() {
  if (!["localhost", "hoodi"].includes(network.name)) throw Error("Use --network localhost or --network hoodi");
  const signers = await ethers.getSigners();
  if (signers.length < 5) throw Error("Five accounts are needed. Run `npm run setup:testnet` first.");
  const [owner, agent] = signers;
  const agentGas = ethers.parseEther(network.name === "hoodi" ? "0.05" : "0");
  const { maxFeePerGas, gasPrice } = await ethers.provider.getFeeData();
  const needed = agentGas + 4_000_000n * (maxFeePerGas ?? gasPrice); // deployment uses about 3.3 million gas
  const balance = await ethers.provider.getBalance(owner.address);
  if (balance < needed) {
    throw Error(`Owner ${owner.address} has ${ethers.formatEther(balance)} ETH, needs about ${ethers.formatEther(needed)}`);
  }

  const block = await ethers.provider.getBlockNumber();
  const s = await setup(300n, 900n); // enough budget to repeat the demo
  const out = { block, vault: s.vault.target, token: s.token.target, owner: owner.address, agent: agent.address,
    shop: s.shop.address, attacker: s.attacker.address, task: s.task, sig: s.sig };
  // The signature is safe to publish: only the agent's key can use it
  fs.writeFileSync(deploymentFile(network.name),
    JSON.stringify(out, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
  if (agentGas > 0n) await (await owner.sendTransaction({ to: agent.address, value: agentGas })).wait();
  console.log("Vault:", s.vault.target);
  if (network.name === "hoodi") console.log(`https://hoodi.etherscan.io/address/${s.vault.target}`);
}
main().catch((err) => { console.error(err.message); process.exit(1); });
