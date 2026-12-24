const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time, loadFixture } = require("@nomicfoundation/hardhat-network-helpers");
const { setup, sign } = require("../scripts/lib");
const { payFromVault } = require("../scripts/vault-client");
const fx = () => setup();

describe("AgentVault", () => {
  let s;
  beforeEach(async () => { s = await loadFixture(fx); });
  const pay = (amt, to = s.shop.address, task = s.task, sig = s.sig) => s.vault.connect(s.agent).pay(task, sig, to, amt);
  const blocked = async (tx, reason) => {
    await expect(tx).to.emit(s.vault, "Blocked").withArgs(s.task.id, (x) => true, s.token.target, (x) => true, reason);
  };

  it("pays tokens within the task", async () => {
    await pay(50n);
    expect(await s.token.balanceOf(s.shop.address)).to.equal(50n);
  });
  it("pays ETH", async () => {
    await s.owner.sendTransaction({ to: s.vault.target, value: 100n });
    await s.vault.setDailyCap(ethers.ZeroAddress, 100n);
    const t = { ...s.task, token: ethers.ZeroAddress };
    await expect(pay(10n, s.shop.address, t, await sign(s.owner, s.vault, t))).to.changeEtherBalance(s.shop, 10n);
  });
  it("records each violation type", async () => {
    await blocked(pay(1n, s.attacker.address), 3);
    await blocked(pay(51n), 4);
    await pay(50n);
    await blocked(pay(31n), 5);
    expect(await s.vault.violations()).to.equal(3n);
  });
  it("rejects a tampered task, a foreign signer and a cancelled task", async () => {
    await blocked(pay(1n, s.attacker.address, { ...s.task, recipient: s.attacker.address }), 1);
    await blocked(pay(1n, s.shop.address, s.task, await sign(s.agent, s.vault, s.task)), 1);
    await s.vault.cancelTask(await s.vault.hashTask(s.task));
    await blocked(pay(1n), 1);
  });
  it("expires tasks and enforces the daily cap", async () => {
    await s.vault.setDailyCap(s.token.target, 10n);
    await blocked(pay(11n), 6);
    await time.increaseTo(s.task.expiry);
    await blocked(pay(1n), 2);
  });
  it("trips the breaker after three strikes", async () => {
    for (let i = 0; i < 3; i++) await pay(1n, s.attacker.address);
    await expect(pay(1n)).to.be.revertedWithCustomError(s.vault, "Paused");
    await s.vault.unpause();
    await pay(1n);
  });
  it("ignores outsiders and restricts admin calls", async () => {
    await expect(s.vault.connect(s.attacker).pay(s.task, s.sig, s.attacker.address, 1n)).to.be.revertedWithCustomError(s.vault, "NotAllowed");
    await expect(s.vault.connect(s.attacker).withdraw(s.token.target, 1n)).to.be.revertedWithCustomError(s.vault, "NotAllowed");
    expect(await s.vault.strikes()).to.equal(0n);
  });
  it("cancels old tasks on agent rotation", async () => {
    await s.vault.setAgent(s.agent.address);
    await blocked(pay(1n), 1);
  });
  it("recovers ownership only after the delay", async () => {
    await s.vault.connect(s.guardian).startRecovery(s.attacker.address);
    await expect(s.vault.connect(s.attacker).finishRecovery()).to.be.revertedWithCustomError(s.vault, "NotAllowed");
    await time.increase(2 * 86400);
    await s.vault.connect(s.attacker).finishRecovery();
    expect(await s.vault.owner()).to.equal(s.attacker.address);
    expect(await s.vault.paused()).to.equal(true);
  });
  it("lets the owner cancel a recovery", async () => {
    await s.vault.connect(s.guardian).startRecovery(s.attacker.address);
    await s.vault.cancelRecovery();
    await time.increase(2 * 86400);
    await expect(s.vault.connect(s.attacker).finishRecovery()).to.be.revertedWithCustomError(s.vault, "NotAllowed");
  });
  it("lets the guardian pause but not unpause, start a recovery to zero or withdraw", async () => {
    const g = s.vault.connect(s.guardian);
    await expect(s.vault.connect(s.attacker).pause()).to.be.revertedWithCustomError(s.vault, "NotAllowed");
    await g.pause();
    await expect(pay(1n)).to.be.revertedWithCustomError(s.vault, "Paused");
    await expect(g.unpause()).to.be.revertedWithCustomError(s.vault, "NotAllowed");
    await expect(g.startRecovery(ethers.ZeroAddress)).to.be.revertedWithCustomError(s.vault, "NotAllowed");
    await expect(g.withdraw(s.token.target, 1n)).to.be.revertedWithCustomError(s.vault, "NotAllowed");
  });
  it("lets the owner withdraw tokens while paused", async () => {
    await s.vault.pause();
    await s.vault.withdraw(s.token.target, 1000n);
    expect(await s.token.balanceOf(s.owner.address)).to.equal(1000n);
  });
  it("does not use up budget when a transfer fails", async () => {
    await s.vault.withdraw(s.token.target, 1000n);
    await expect(pay(50n)).to.be.revertedWithCustomError(s.vault, "TransferFailed");
    await s.token.mint(s.vault.target, 80n);
    await pay(50n);
    await pay(30n);
    expect(await s.token.balanceOf(s.shop.address)).to.equal(80n);
  });
  it("tells the agent what happened to each payment", async () => {
    const send = (to, amount) => payFromVault(s.vault.connect(s.agent), s.task, s.sig, to, amount);
    expect(await send(s.shop.address, 10n)).to.equal("PAID");
    for (let i = 0; i < 3; i++) expect(await send(s.attacker.address, 10n)).to.equal("BLOCKED: Recipient");
    expect(await send(s.shop.address, 10n)).to.equal("REFUSED: Paused");
  });
  it("randomized invariant: never exceeds budget, never pays others", async () => {
    let seed = 7;
    const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 200; i++) {
      if (await s.vault.paused()) await s.vault.unpause();
      await pay(BigInt(rnd(70)), rnd(3) ? s.shop.address : s.attacker.address);
      expect(await s.token.balanceOf(s.shop.address)).to.be.lte(s.task.budget);
      expect(await s.token.balanceOf(s.attacker.address)).to.equal(0n);
    }
  });
});
