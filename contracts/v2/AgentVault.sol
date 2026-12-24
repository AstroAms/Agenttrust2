// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;
import "./PolicyRouter.sol";

contract AgentVault {
    uint256 public constant MAX_STRIKES = 3;
    uint256 public constant RECOVERY_DELAY = 2 days;
    bytes32 private constant TASK_TYPE = keccak256(
        "Task(bytes32 id,address agent,address token,address recipient,uint256 maxPerTx,uint256 budget,uint256 expiry,uint256 epoch)");

    address public owner;
    address public guardian;
    address public agent;
    address public pendingOwner;
    uint256 public recoveryAt;
    uint256 public epoch;      // bumping it cancels every signed task
    uint256 public strikes;    // since last unpause
    uint256 public violations; // lifetime
    bool public paused;
    PolicyRouter public router;
    mapping(address => uint256) public dailyCap;
    mapping(bytes32 => bool) public cancelled;

    event Paid(bytes32 indexed taskId, address indexed to, address token, uint256 amount);
    event Blocked(bytes32 indexed taskId, address indexed to, address token, uint256 amount, Reason reason);
    event CircuitBroken();

    error NotAllowed();
    error Paused();
    error TransferFailed();

    modifier onlyOwner() { if (msg.sender != owner) revert NotAllowed(); _; }

    constructor(address _agent, address _guardian, PolicyRouter _router) {
        owner = msg.sender; agent = _agent; guardian = _guardian; router = _router;
    }
    receive() external payable {}

    function hashTask(Task calldata t) public view returns (bytes32) {
        bytes32 domain = keccak256(abi.encode(
            keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
            keccak256("AgentTrust"), keccak256("1"), block.chainid, address(this)));
        return keccak256(abi.encodePacked("\x19\x01", domain, keccak256(abi.encode(TASK_TYPE, t))));
    }

    /// Policy violations return (not revert) so that they stay recorded on-chain.
    function pay(Task calldata t, bytes calldata sig, address to, uint256 amount) external returns (Reason r) {
        if (msg.sender != agent) revert NotAllowed(); // outsiders cannot add strikes
        if (paused) revert Paused();
        bytes32 h = hashTask(t);
        if (t.agent != agent || t.epoch != epoch || cancelled[h] || _signer(h, sig) != owner) r = Reason.BadTask;
        else r = router.consume(t, h, to, amount, dailyCap[t.token]);

        if (r != Reason.Ok) {
            violations++;
            emit Blocked(t.id, to, t.token, amount, r);
            if (++strikes >= MAX_STRIKES) { paused = true; emit CircuitBroken(); }
            return r;
        }
        emit Paid(t.id, to, t.token, amount);
        _send(t.token, to, amount);
    }

    function _signer(bytes32 h, bytes calldata sig) private pure returns (address) {
        if (sig.length != 65) return address(0);
        return ecrecover(h, uint8(sig[64]), bytes32(sig[:32]), bytes32(sig[32:64]));
    }

    function _send(address token, address to, uint256 amount) private {
        bool ok; bytes memory data;
        if (token == address(0)) (ok, ) = to.call{value: amount}("");
        else {
            (ok, data) = token.call(abi.encodeWithSignature("transfer(address,uint256)", to, amount));
            ok = ok && token.code.length > 0 && (data.length == 0 || abi.decode(data, (bool)));
        }
        if (!ok) revert TransferFailed();
    }

    function setDailyCap(address token, uint256 cap) external onlyOwner { dailyCap[token] = cap; }
    function cancelTask(bytes32 h) external onlyOwner { cancelled[h] = true; }
    function setAgent(address a) external onlyOwner { agent = a; epoch++; } // zero address revokes
    function setRouter(PolicyRouter p) external onlyOwner { router = p; epoch++; }
    function setGuardian(address g) external onlyOwner { guardian = g; }
    function withdraw(address token, uint256 amount) external onlyOwner { _send(token, owner, amount); }

    function pause() external {
        if (msg.sender != owner && msg.sender != guardian) revert NotAllowed();
        paused = true;
    }
    function unpause() external onlyOwner { paused = false; strikes = 0; }

    function startRecovery(address next) external {
        if (msg.sender != guardian || next == address(0)) revert NotAllowed();
        pendingOwner = next; recoveryAt = block.timestamp + RECOVERY_DELAY;
    }
    function cancelRecovery() external onlyOwner { delete pendingOwner; delete recoveryAt; }
    function finishRecovery() external {
        if (msg.sender != pendingOwner || block.timestamp < recoveryAt) revert NotAllowed();
        owner = pendingOwner; epoch++; paused = true;
        delete pendingOwner; delete recoveryAt;
    }
}
