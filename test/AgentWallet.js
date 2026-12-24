const { expect } = require("chai");
const { ethers } = require("hardhat");
const e = ethers.parseEther;

describe("AgentWallet", () => {
  let w, agent, shop, other;
  beforeEach(async () => {
    [, agent, shop, other] = await ethers.getSigners();
    const now = (await ethers.provider.getBlock("latest")).timestamp;
    w = await ethers.deployContract("AgentWallet",
      [agent.address, e("0.1"), e("0.15"), now + 7 * 86400], { value: e("1") });
    await w.setRecipient(shop.address, true);
  });
  const pay = (to, amt) => w.connect(agent).pay(to.address, e(amt), "t");

  it("pays within limits", async () => {
    await expect(pay(shop, "0.1")).to.changeEtherBalance(shop, e("0.1"));
  });
  it("blocks unknown recipients", async () => {
    await expect(pay(other, "0.01")).to.be.revertedWithCustomError(w, "RecipientNotAllowed");
  });
  it("enforces both limits", async () => {
    await expect(pay(shop, "0.11")).to.be.revertedWithCustomError(w, "OverTxLimit");
    await pay(shop, "0.1");
    await expect(pay(shop, "0.1")).to.be.revertedWithCustomError(w, "OverDailyLimit");
  });
  it("stops a revoked agent", async () => {
    await w.revoke();
    await expect(pay(shop, "0.01")).to.be.revertedWithCustomError(w, "NotAgent");
  });
});
