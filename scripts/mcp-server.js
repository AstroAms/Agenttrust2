// MCP server: lets any MCP client (Claude, Cursor, ...) pay through the vault. NETWORK=localhost or hoodi.
// stdout belongs to the MCP protocol: log to stderr only.
const { ethers } = require("ethers");
const { z } = require("zod");
const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");
const { StdioServerTransport } = require("@modelcontextprotocol/sdk/server/stdio.js");
const { connectAgent, loadEnv, payFromVault, readPermission } = require("./vault-client");

async function main() {
  loadEnv();
  const conn = await connectAgent(process.env.NETWORK || "localhost");
  const text = (t, isError = false) => ({ content: [{ type: "text", text: t }], isError });

  let queue = Promise.resolve(); // clients may call pay in parallel, but nonces must go one at a time
  const server = new McpServer({ name: "agenttrust", version: "1.0.0" });
  server.registerTool("get_permission", { description: "Show what the owner allows this agent to spend, in mUSD" },
    async () => text(JSON.stringify(await readPermission(conn))));
  server.registerTool("pay", {
    description: "Pay mUSD from the vault. The contract enforces the owner's rules, and three blocked payments pause the vault.",
    inputSchema: { to: z.string().refine(ethers.isAddress, "Not a valid address"), amount: z.number().int().positive() },
  }, async ({ to, amount }) => {
    const result = await (queue = queue.then(() => payFromVault(conn.vault, conn.d.task, conn.d.sig, to, amount)));
    return text(result, result !== "PAID");
  });
  await server.connect(new StdioServerTransport());
}
main().catch((err) => { console.error(err.message); process.exit(1); });
