// Adds five fresh, test-only accounts to .env. Prints addresses, never keys.
const fs = require("fs");
const { Wallet } = require("ethers");

const old = fs.existsSync(".env") ? fs.readFileSync(".env", "utf8") : "";
if (/^(OWNER|AGENT|SHOP|ATTACKER|GUARDIAN)_PRIVATE_KEY=./m.test(old)) {
  console.error(".env already has account keys, so nothing was changed.");
  process.exit(1);
}
const names = ["OWNER", "AGENT", "SHOP", "ATTACKER", "GUARDIAN"];
const wallets = names.map(() => Wallet.createRandom());
fs.appendFileSync(".env", `${old && !old.endsWith("\n") ? "\n" : ""}# TEST-ONLY accounts. Never send real funds to them. Never commit this file.
${names.map((n, i) => `${n}_PRIVATE_KEY=${wallets[i].privateKey}`).join("\n")}\n`, { mode: 0o600 });
names.forEach((n, i) => console.log(`${n}: ${wallets[i].address}`));
console.log("Send Hoodi faucet ETH to OWNER.");
