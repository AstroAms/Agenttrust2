const { ethers } = require("hardhat");
const TYPES = { Task: ["bytes32 id","address agent","address token","address recipient","uint256 maxPerTx","uint256 budget","uint256 expiry","uint256 epoch"]
  .map((s) => { const [type, name] = s.split(" "); return { type, name }; }) };

async function sign(owner, vault, task) {
  const { chainId } = await ethers.provider.getNetwork();
  return owner.signTypedData({ name: "AgentTrust", version: "1", chainId, verifyingContract: vault.target }, TYPES, task);
}

async function deploy(name, args = []) {
  return (await ethers.deployContract(name, args)).waitForDeployment();
}

async function setup(cap = 100n, budget = 80n) {
  const [owner, agent, shop, attacker, guardian] = await ethers.getSigners();
  const router = await deploy("PolicyRouter");
  const vault = await deploy("AgentVault", [agent.address, guardian.address, router.target]);
  const token = await deploy("MockUSD");
  await (await token.mint(vault.target, 1000n)).wait();
  await (await vault.setDailyCap(token.target, cap)).wait();
  const task = { id: ethers.id("api-credits"), agent: agent.address, token: token.target, recipient: shop.address,
    maxPerTx: 50n, budget, expiry: BigInt((await ethers.provider.getBlock("latest")).timestamp + 30 * 86400), epoch: 0n };
  return { owner, agent, shop, attacker, guardian, router, vault, token, task, sig: await sign(owner, vault, task) };
}
module.exports = { setup, sign };
