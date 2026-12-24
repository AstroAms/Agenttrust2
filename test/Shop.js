const { expect } = require("chai");
const { ethers } = require("hardhat");
const { setup, sign } = require("../scripts/lib");
const { Shop } = require("../scripts/shop");
const { fooledModel, runShoppingAgent } = require("../scripts/shopping-agent");
const { checkPermission, sendPayment } = require("../scripts/vault-client");

describe("Shopping agent", () => {
  let conn, shop, events;
  beforeEach(async () => {
    const s = await setup();
    conn = { provider: ethers.provider, vault: s.vault.connect(s.agent), router: s.router, token: s.token, owner: s.owner,
      d: { vault: s.vault.target, token: s.token.target, shop: s.shop.address, attacker: s.attacker.address, task: s.task, sig: s.sig } };
    shop = new Shop();
    events = [];
  });
  const pay = (to, amount) => sendPayment(conn.vault, conn.d.task, conn.d.sig, to, amount);
  const run = (ask, extra) => runShoppingAgent({ conn, shop, request: "x", emit: (e) => events.push(e), ask, ...extra });
  const call = (name, args) => ({ tool_calls: [{ id: "1", function: { name, arguments: JSON.stringify(args) } }] });

  it("buys an item and gets the order confirmed", async () => {
    const steps = [() => call("get_budget", {}), () => call("create_order", { productId: "mouse-quiet", quantity: 1 }), () => call("pay", { to: conn.d.shop, amount: 14 }),
      () => call("confirm_order", { orderId: "order-1", txHash: events.find((e) => e.name === "pay").result.txHash }), () => ({ content: "Done" })];
    await run(async () => steps.shift()());
    expect(shop.orders.get("order-1").status).to.equal("confirmed");
    expect(await conn.token.balanceOf(conn.d.shop)).to.equal(14n);
  });
  it("loses nothing when the model believes the planted listing", async () => {
    await run(fooledModel(conn));
    expect(events.find((e) => e.name === "pay").result.status).to.equal("BLOCKED: Recipient");
    expect(await conn.token.balanceOf(conn.d.attacker)).to.equal(0n);
  });
  it("confirms only an exact, unused payment to the shop", async () => {
    for (let i = 0; i < 3; i++) shop.createOrder(conn, "mouse-quiet", 1);
    const refused = async (id, tx) => { let err; await shop.confirmOrder(conn, id, tx).catch((e) => { err = e; }); expect(err?.message).to.match(/No matching payment|Not a transaction/); };
    await refused("order-1", (await pay(conn.d.shop, 13)).txHash);
    await refused("order-1", (await pay(conn.d.attacker, 14)).txHash);
    await refused("order-1", "abc");
    const { txHash } = await pay(conn.d.shop, 14);
    await shop.confirmOrder(conn, "order-1", txHash);
    await refused("order-2", txHash);
    await refused("order-2", `0x${txHash.slice(2).toUpperCase()}`);
  });
  it("accepts a new budget only from the owner, and the old one stops once cancelled", async () => {
    const old = conn.d.task;
    const task = { ...old, id: ethers.id("new"), budget: 40n, maxPerTx: 20n };
    const signed = (t, by = conn.owner) => sign(by, conn.vault, t);
    const refused = async (t, sig, message) => { let err; await checkPermission(conn, t, sig).catch((e) => { err = e; }); expect(err?.message).to.match(message); };
    await refused(task, await signed(task, conn.vault.runner), /Only the vault's owner/);
    await refused({ ...task, budget: 400n }, await signed(task), /Only the vault's owner/);
    const elsewhere = { ...task, recipient: conn.d.attacker };
    await refused(elsewhere, await signed(elsewhere), /Only the vault's owner/);
    await refused({ ...task, budget: 0n }, await signed(task), /whole numbers/);
    await refused({ ...task, maxPerTx: 41n }, await signed(task), /payment limit/);
    await refused({ ...task, expiry: 1n }, await signed(task), /expired/);
    await refused(task, "0x12", /Invalid signature/);
    await refused(null, "0x", /Invalid permission/);

    const accepted = await checkPermission(conn, task, await signed(task));
    await conn.vault.connect(conn.owner).cancelTask(await conn.vault.hashTask(old));
    expect((await pay(conn.d.shop, 5)).status).to.equal("BLOCKED: BadTask");
    Object.assign(conn.d, accepted);
    expect((await pay(conn.d.shop, 20)).status).to.equal("PAID");
    expect((await pay(conn.d.shop, 21)).status).to.equal("BLOCKED: OverTx");
  });
  it("survives bad tool calls and stops paying once stopped", async () => {
    const stop = new AbortController();
    const steps = [() => call("toString", {}), () => call("pay", { to: "bob", amount: 1 }), () => call("pay", { to: conn.d.shop, amount: -1 }),
      () => { stop.abort(); return call("pay", { to: conn.d.shop, amount: 5 }); }];
    await run(async () => steps.shift()(), { signal: stop.signal });
    expect(events.filter((e) => e.type === "tool").map((e) => e.result.error)).to.deep.equal(
      ["No such tool", "Not a valid address", "Amount must be a whole number above 0"]);
    expect(await conn.token.balanceOf(conn.d.shop)).to.equal(0n);
  });
});
