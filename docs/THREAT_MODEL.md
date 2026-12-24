# Threat model

Assets: vault funds. Trusted: the owner key, the router the owner selects, the token contract.

| Threat | Defence | Remaining risk |
|---|---|---|
| Prompt-injected or compromised agent | Owner-signed task fixes recipient, token, per-payment limit, budget, expiry | Can spend the task budget on the approved recipient |
| Attacker fools the agent on purpose to pause the vault | Funds stay safe; the owner can unpause | Legitimate payments stop until the owner acts |
| Stolen agent key | Same limits; 3 strikes pause; `setAgent` | Can spend remaining budgets, or pause the vault on purpose |
| Signature replay or tampering | EIP-712 domain (chain, vault); budget tracked by task hash; epoch; cancel | An owner signing a new task id grants a new budget. The shop page cancels the old one first |
| Stolen owner key | Guardian can pause | Thief can unpause, withdraw, or change the guardian. Use a multisig owner |
| Malicious guardian | 2-day recovery delay; owner can cancel | Can pause repeatedly, or take over if the owner does not react |
| Malicious owner | Out of scope: the funds are the owner's | |
| Reentrancy | Accounting updated before transfer | |

Limits: unaudited. Blocked means a policy check failed, not that intent was detected. Reverted calls (wrong sender, paused, failed transfer) are not counted. Fee-on-transfer and rebasing tokens are unsupported.

## Why not an ordinary smart wallet?
Several smart wallets already offer session keys and spending limits. AgentTrust's focus is narrower: owner-signed per-task budgets, an on-chain record of blocked attempts, and an automatic pause.
