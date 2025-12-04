// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { FHE, euint32, ebool, euint64 } from "@fhevm/solidity/lib/FHE.sol";
import { SepoliaConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

contract CircuitPrivacyFHE is SepoliaConfig {
    struct EncryptedInput {
        uint256 id;
        address participant;
        euint32[] encryptedData;
        euint32 encryptedCircuitHash;
        uint256 timestamp;
    }

    struct ComputationResult {
        euint32 encryptedOutput;
        bool isRevealed;
        uint256 timestamp;
    }

    mapping(uint256 => EncryptedInput) public participantInputs;
    mapping(uint256 => ComputationResult) public computationResults;
    uint256 public inputCount;
    uint256 public circuitCount;
    
    mapping(uint256 => uint256) private requestToComputation;
    mapping(address => bool) public authorizedParticipants;

    event InputSubmitted(uint256 indexed id, address indexed participant);
    event ComputationRequested(address indexed requester);
    event ResultComputed(uint256 indexed computationId);
    event ResultRevealed(uint256 indexed computationId);

    modifier onlyParticipant() {
        require(authorizedParticipants[msg.sender], "Unauthorized participant");
        _;
    }

    /// @notice Authorize a new participant
    function authorizeParticipant(address participant) public {
        authorizedParticipants[participant] = true;
    }

    /// @notice Submit encrypted input and circuit
    function submitInput(
        euint32[] memory data,
        euint32 circuitHash
    ) public onlyParticipant {
        inputCount++;
        participantInputs[inputCount] = EncryptedInput({
            id: inputCount,
            participant: msg.sender,
            encryptedData: data,
            encryptedCircuitHash: circuitHash,
            timestamp: block.timestamp
        });

        emit InputSubmitted(inputCount, msg.sender);
    }

    /// @notice Request secure computation
    function requestComputation(uint256 computationId) public onlyParticipant {
        bytes32[] memory ciphertexts = new bytes32[](inputCount * 2);
        
        uint counter = 0;
        for (uint i = 1; i <= inputCount; i++) {
            EncryptedInput storage input = participantInputs[i];
            for (uint j = 0; j < input.encryptedData.length; j++) {
                ciphertexts[counter++] = FHE.toBytes32(input.encryptedData[j]);
            }
            ciphertexts[counter++] = FHE.toBytes32(input.encryptedCircuitHash);
        }

        uint256 reqId = FHE.requestDecryption(ciphertexts, this.performComputation.selector);
        requestToComputation[reqId] = computationId;

        emit ComputationRequested(msg.sender);
    }

    /// @notice Perform secure computation
    function performComputation(
        uint256 requestId,
        bytes memory cleartexts,
        bytes memory proof
    ) public {
        uint256 computationId = requestToComputation[requestId];
        require(computationId != 0, "Invalid request");

        FHE.checkSignatures(requestId, cleartexts, proof);

        uint32[] memory values = abi.decode(cleartexts, (uint32[]));
        
        // Verify all participants used the same circuit
        uint32 expectedCircuitHash = values[1]; // First circuit hash
        for (uint i = 1; i < inputCount; i++) {
            require(values[i*2+1] == expectedCircuitHash, "Circuit mismatch");
        }

        // Simplified computation (real implementation would execute actual circuit)
        euint32 result = FHE.asEuint32(0);
        for (uint i = 0; i < inputCount; i++) {
            result = FHE.add(result, FHE.asEuint32(values[i*2])); // Sum all inputs
        }

        computationResults[computationId] = ComputationResult({
            encryptedOutput: result,
            isRevealed: false,
            timestamp: block.timestamp
        });

        emit ResultComputed(computationId);
    }

    /// @notice Request result reveal
    function requestResultReveal(uint256 computationId) public onlyParticipant {
        require(!computationResults[computationId].isRevealed, "Already revealed");
        require(FHE.isInitialized(computationResults[computationId].encryptedOutput), "No result");

        bytes32[] memory ciphertexts = new bytes32[](1);
        ciphertexts[0] = FHE.toBytes32(computationResults[computationId].encryptedOutput);

        uint256 reqId = FHE.requestDecryption(ciphertexts, this.finalizeReveal.selector);
        requestToComputation[reqId] = computationId;
    }

    /// @notice Finalize result reveal
    function finalizeReveal(
        uint256 requestId,
        bytes memory cleartexts,
        bytes memory proof
    ) public {
        uint256 computationId = requestToComputation[requestId];
        require(computationId != 0, "Invalid request");

        FHE.checkSignatures(requestId, cleartexts, proof);

        computationResults[computationId].isRevealed = true;
        emit ResultRevealed(computationId);
    }

    /// @notice Get input count
    function getInputCount() public view returns (uint256) {
        return inputCount;
    }

    /// @notice Check if computation is complete
    function isComputationComplete(uint256 computationId) public view returns (bool) {
        return FHE.isInitialized(computationResults[computationId].encryptedOutput);
    }
}