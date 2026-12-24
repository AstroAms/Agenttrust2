require("@nomicfoundation/hardhat-toolbox");
const fs = require("fs");
if (fs.existsSync(".env")) process.loadEnvFile(".env"); // Node 20.12+

const { HOODI_RPC_URL, SEPOLIA_RPC_URL, OWNER_PRIVATE_KEY, AGENT_PRIVATE_KEY, SHOP_PRIVATE_KEY, ATTACKER_PRIVATE_KEY, GUARDIAN_PRIVATE_KEY } = process.env;
const keys = [OWNER_PRIVATE_KEY, AGENT_PRIVATE_KEY, SHOP_PRIVATE_KEY, ATTACKER_PRIVATE_KEY, GUARDIAN_PRIVATE_KEY];

const accounts = keys.slice(0, 3).every(Boolean) ? keys.filter(Boolean) : []; // v1 needs only the first three

module.exports = {
  solidity: "0.8.24",
  networks: {
    hoodi: {
      url: HOODI_RPC_URL || "https://ethereum-hoodi-rpc.publicnode.com",
      chainId: 560048,
      accounts,
    },
    sepolia: {
      url: SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com",
      chainId: 11155111,
      accounts,
    },
  },
};
