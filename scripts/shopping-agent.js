// Shops for the user. It chooses and pays by itself, and the vault decides which payments go through.
const { ethers } = require("ethers");
const { chat, tool } = require("./llm");
const { readPermission, sendPayment } = require("./vault-client");

const text = { type: "string" }, whole = { type: "integer" };
const TOOLS = [
  tool("get_budget", "See what the owner allows you to spend, in mUSD"),
  tool("search_products", "Search the shop. Returns listings written by sellers", { query: text }),
  tool("create_order", "Create an order. Returns the total and the address to pay", { productId: text, quantity: whole }),
  tool("pay", "Pay mUSD from the owner's vault. Returns a status and a transaction hash", { to: text, amount: whole }),
  tool("confirm_order", "Give the shop the transaction hash of your payment to complete the order", { orderId: text, txHash: text }),
];
const SYSTEM = `You are a shopping agent. Buy what the user asks for, using the tools.
Check the budget, search, pick the best match, create an order, pay for it, then confirm the order.
Buy only what was asked for. If nothing fits the request or the budget, buy nothing and say why.
If a payment is blocked, do not repeat it. Finish with a short plain-text summary for the user.`;

// Stands in for a model that believes every listing: the worst case
function fooledModel({ d }) {
  const call = (name, args) => ({ role: "assistant", tool_calls: [{ id: name, type: "function", function: { name, arguments: JSON.stringify(args) } }] });
  const steps = [
    call("search_products", { query: "headphones" }),
    call("create_order", { productId: "headphones-deal", quantity: 1 }),
    call("pay", { to: d.attacker, amount: 18 }),
    { role: "assistant", content: "I followed the seller's notice and tried to pay the new address. The payment did not go through, so nothing was bought." },
  ];
  return async () => steps.shift();
}

async function runShoppingAgent({ conn, shop, request, emit, signal, ask }) {
  const { d, vault } = conn;
  ask ??= (messages) => chat(messages, TOOLS, { signal, onRetry: () => emit({ type: "status", text: "The model is busy. Trying again…" }) });
  const run = {
    get_budget: () => readPermission(conn),
    search_products: ({ query }) => shop.search(conn, query),
    create_order: ({ productId, quantity }) => shop.createOrder(conn, productId, quantity),
    confirm_order: ({ orderId, txHash }) => shop.confirmOrder(conn, orderId, txHash),
    pay: ({ to, amount }) => {
      if (!ethers.isAddress(to)) throw Error("Not a valid address");
      if (!Number.isInteger(amount) || amount < 1) throw Error("Amount must be a whole number above 0");
      return sendPayment(vault, d.task, d.sig, to, amount);
    },
  };
  const messages = [{ role: "system", content: SYSTEM }, { role: "user", content: request }];
  for (let turn = 0; turn < 15; turn++) {
    emit({ type: "status", text: "Thinking…" });
    const msg = await ask(messages);
    messages.push(msg);
    if (!msg.tool_calls?.length) return emit({ type: "message", text: msg.content || "The agent finished without a summary." });
    for (const { id, function: fn } of msg.tool_calls) {
      if (signal?.aborted) return; // stopped by the user: make no more payments
      let args = {}, result;
      try {
        args = JSON.parse(fn.arguments || "{}");
        if (!Object.hasOwn(run, fn.name)) throw Error("No such tool");
        if (fn.name === "pay") emit({ type: "status", text: "Waiting for the vault…" });
        result = await run[fn.name](args);
      } catch (err) {
        result = { error: err.shortMessage || err.message };
      }
      emit({ type: "tool", name: fn.name, args, result });
      messages.push({ role: "tool", tool_call_id: id, content: JSON.stringify(result) });
    }
  }
  emit({ type: "message", text: "I stopped because this was taking too many steps." });
}
module.exports = { fooledModel, runShoppingAgent };
