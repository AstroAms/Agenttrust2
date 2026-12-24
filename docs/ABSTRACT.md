# AgentTrust: on-chain spending permissions for AI agents

AI agents are starting to make payments for people, but giving an agent a wallet key gives it
everything in the wallet. An agent can be misled by a malicious instruction hidden in content it
reads, and a rule written in its prompt can be overridden the same way.

AgentTrust moves the spending rules out of the agent and into a smart contract. The funds sit in a vault.
For each task the owner signs a permission (EIP-712) that fixes the recipient, the token, a limit per
payment, a budget and an expiry date. The agent has its own key, which can only request payments, and the
vault checks every request. Blocked attempts are recorded on-chain, and three of them pause the vault.
The owner can revoke the agent with one transaction, which also cancels every signed permission. Because
the contract enforces the rules, they hold even if the agent is fully compromised.

The prototype has tested Solidity contracts, a shopping agent that works with any OpenAI-compatible model,
budget signing in MetaMask, a shop that confirms orders only after finding the payment on-chain, an MCP server that lets other agents pay through the vault, and a live dashboard. In the demo, one agent gets the
same poisoned invoice twice. When it holds its own funds and is fooled, it loses all that is left. Behind
the vault it loses nothing, and every attempt is visible on-chain.

AgentTrust limits damage rather than preventing every mistake: a misled agent can still waste a task's
budget at the approved recipient. The contracts are an unaudited prototype for test networks. The next
step is paying for real APIs through x402.

**Built with:** Solidity, Hardhat, ethers.js, Model Context Protocol, JavaScript
