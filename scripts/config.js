// Amounts (in ETH) and output file for each network. Sepolia is small because faucets are.
module.exports = {
  localhost: {
    file: "deployment.json", days: 7,
    fund: "1", perTx: "0.1", daily: "0.25", agentGas: "0",
    normal: "0.05", theft: "0.9", large: "0.5",
  },
  sepolia: {
    file: "web/sepolia.json", days: 30,
    fund: "0.01", perTx: "0.001", daily: "0.0025", agentGas: "0.003",
    normal: "0.0005", theft: "0.009", large: "0.005",
  },
};
