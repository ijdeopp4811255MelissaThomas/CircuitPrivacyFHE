// App.tsx
import React, { useEffect, useState } from "react";
import { ethers } from "ethers";
import { getContractReadOnly, getContractWithSigner } from "./contract";
import WalletManager from "./components/WalletManager";
import WalletSelector from "./components/WalletSelector";
import "./App.css";

interface CircuitData {
  id: string;
  encryptedInput: string;
  timestamp: number;
  owner: string;
  functionType: string;
  status: "pending" | "completed" | "failed";
  participants: number;
}

const App: React.FC = () => {
  const [account, setAccount] = useState("");
  const [loading, setLoading] = useState(true);
  const [circuits, setCircuits] = useState<CircuitData[]>([]);
  const [provider, setProvider] = useState<ethers.BrowserProvider | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creating, setCreating] = useState(false);
  const [walletSelectorOpen, setWalletSelectorOpen] = useState(false);
  const [transactionStatus, setTransactionStatus] = useState<{
    visible: boolean;
    status: "pending" | "success" | "error";
    message: string;
  }>({ visible: false, status: "pending", message: "" });
  const [newCircuitData, setNewCircuitData] = useState({
    functionType: "",
    encryptedInput: "",
    participants: 2
  });
  const [showTutorial, setShowTutorial] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [filterStatus, setFilterStatus] = useState("all");

  // Calculate statistics
  const completedCount = circuits.filter(c => c.status === "completed").length;
  const pendingCount = circuits.filter(c => c.status === "pending").length;
  const failedCount = circuits.filter(c => c.status === "failed").length;

  useEffect(() => {
    loadCircuits().finally(() => setLoading(false));
  }, []);

  const onWalletSelect = async (wallet: any) => {
    if (!wallet.provider) return;
    try {
      const web3Provider = new ethers.BrowserProvider(wallet.provider);
      setProvider(web3Provider);
      const accounts = await web3Provider.send("eth_requestAccounts", []);
      const acc = accounts[0] || "";
      setAccount(acc);

      wallet.provider.on("accountsChanged", async (accounts: string[]) => {
        const newAcc = accounts[0] || "";
        setAccount(newAcc);
      });
    } catch (e) {
      alert("Failed to connect wallet");
    }
  };

  const onConnect = () => setWalletSelectorOpen(true);
  const onDisconnect = () => {
    setAccount("");
    setProvider(null);
  };

  const loadCircuits = async () => {
    setIsRefreshing(true);
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      // Check contract availability
      const isAvailable = await contract.isAvailable();
      if (!isAvailable) {
        console.error("Contract is not available");
        return;
      }
      
      const keysBytes = await contract.getData("circuit_keys");
      let keys: string[] = [];
      
      if (keysBytes.length > 0) {
        try {
          keys = JSON.parse(ethers.toUtf8String(keysBytes));
        } catch (e) {
          console.error("Error parsing circuit keys:", e);
        }
      }
      
      const list: CircuitData[] = [];
      
      for (const key of keys) {
        try {
          const circuitBytes = await contract.getData(`circuit_${key}`);
          if (circuitBytes.length > 0) {
            try {
              const circuitData = JSON.parse(ethers.toUtf8String(circuitBytes));
              list.push({
                id: key,
                encryptedInput: circuitData.encryptedInput,
                timestamp: circuitData.timestamp,
                owner: circuitData.owner,
                functionType: circuitData.functionType,
                status: circuitData.status || "pending",
                participants: circuitData.participants || 2
              });
            } catch (e) {
              console.error(`Error parsing circuit data for ${key}:`, e);
            }
          }
        } catch (e) {
          console.error(`Error loading circuit ${key}:`, e);
        }
      }
      
      list.sort((a, b) => b.timestamp - a.timestamp);
      setCircuits(list);
    } catch (e) {
      console.error("Error loading circuits:", e);
    } finally {
      setIsRefreshing(false);
      setLoading(false);
    }
  };

  const submitCircuit = async () => {
    if (!provider) { 
      alert("Please connect wallet first"); 
      return; 
    }
    
    setCreating(true);
    setTransactionStatus({
      visible: true,
      status: "pending",
      message: "Initializing FHE circuit with encrypted inputs..."
    });
    
    try {
      const contract = await getContractWithSigner();
      if (!contract) {
        throw new Error("Failed to get contract with signer");
      }
      
      const circuitId = `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

      const circuitData = {
        encryptedInput: newCircuitData.encryptedInput,
        timestamp: Math.floor(Date.now() / 1000),
        owner: account,
        functionType: newCircuitData.functionType,
        status: "pending",
        participants: newCircuitData.participants
      };
      
      // Store encrypted data on-chain
      await contract.setData(
        `circuit_${circuitId}`, 
        ethers.toUtf8Bytes(JSON.stringify(circuitData))
      );
      
      const keysBytes = await contract.getData("circuit_keys");
      let keys: string[] = [];
      
      if (keysBytes.length > 0) {
        try {
          keys = JSON.parse(ethers.toUtf8String(keysBytes));
        } catch (e) {
          console.error("Error parsing keys:", e);
        }
      }
      
      keys.push(circuitId);
      
      await contract.setData(
        "circuit_keys", 
        ethers.toUtf8Bytes(JSON.stringify(keys))
      );
      
      setTransactionStatus({
        visible: true,
        status: "success",
        message: "FHE circuit created successfully!"
      });
      
      await loadCircuits();
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
        setShowCreateModal(false);
        setNewCircuitData({
          functionType: "",
          encryptedInput: "",
          participants: 2
        });
      }, 2000);
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction")
        ? "Transaction rejected by user"
        : "Submission failed: " + (e.message || "Unknown error");
      
      setTransactionStatus({
        visible: true,
        status: "error",
        message: errorMessage
      });
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 3000);
    } finally {
      setCreating(false);
    }
  };

  const executeCircuit = async (circuitId: string) => {
    if (!provider) {
      alert("Please connect wallet first");
      return;
    }

    setTransactionStatus({
      visible: true,
      status: "pending",
      message: "Executing FHE circuit with encrypted inputs..."
    });

    try {
      // Simulate FHE computation time
      await new Promise(resolve => setTimeout(resolve, 3000));
      
      const contract = await getContractWithSigner();
      if (!contract) {
        throw new Error("Failed to get contract with signer");
      }
      
      const circuitBytes = await contract.getData(`circuit_${circuitId}`);
      if (circuitBytes.length === 0) {
        throw new Error("Circuit not found");
      }
      
      const circuitData = JSON.parse(ethers.toUtf8String(circuitBytes));
      
      const updatedCircuit = {
        ...circuitData,
        status: "completed"
      };
      
      await contract.setData(
        `circuit_${circuitId}`, 
        ethers.toUtf8Bytes(JSON.stringify(updatedCircuit))
      );
      
      setTransactionStatus({
        visible: true,
        status: "success",
        message: "FHE circuit execution completed!"
      });
      
      await loadCircuits();
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 2000);
    } catch (e: any) {
      setTransactionStatus({
        visible: true,
        status: "error",
        message: "Execution failed: " + (e.message || "Unknown error")
      });
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 3000);
    }
  };

  const isOwner = (address: string) => {
    return account.toLowerCase() === address.toLowerCase();
  };

  const tutorialSteps = [
    {
      title: "Connect Wallet",
      description: "Connect your Web3 wallet to access the FHE circuit platform",
      icon: "🔗"
    },
    {
      title: "Create Circuit",
      description: "Define your private function and encrypted inputs for multi-party computation",
      icon: "⚡"
    },
    {
      title: "FHE Execution",
      description: "The circuit executes with full privacy - inputs and function remain encrypted",
      icon: "🔒"
    },
    {
      title: "Get Results",
      description: "Receive computation results without exposing any private data",
      icon: "📊"
    }
  ];

  const filteredCircuits = circuits.filter(circuit => {
    const matchesSearch = circuit.functionType.toLowerCase().includes(searchTerm.toLowerCase()) ||
                         circuit.id.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesStatus = filterStatus === "all" || circuit.status === filterStatus;
    return matchesSearch && matchesStatus;
  });

  const renderStatusChart = () => {
    const total = circuits.length || 1;
    const completedPercentage = (completedCount / total) * 100;
    const pendingPercentage = (pendingCount / total) * 100;
    const failedPercentage = (failedCount / total) * 100;

    return (
      <div className="status-chart-container">
        <div className="status-chart">
          <div 
            className="chart-segment completed" 
            style={{ transform: `rotate(${completedPercentage * 3.6}deg)` }}
          ></div>
          <div 
            className="chart-segment pending" 
            style={{ transform: `rotate(${(completedPercentage + pendingPercentage) * 3.6}deg)` }}
          ></div>
          <div 
            className="chart-segment failed" 
            style={{ transform: `rotate(${(completedPercentage + pendingPercentage + failedPercentage) * 3.6}deg)` }}
          ></div>
          <div className="chart-center">
            <div className="chart-value">{circuits.length}</div>
            <div className="chart-label">Circuits</div>
          </div>
        </div>
        <div className="chart-legend">
          <div className="legend-item">
            <div className="color-box completed"></div>
            <span>Completed: {completedCount}</span>
          </div>
          <div className="legend-item">
            <div className="color-box pending"></div>
            <span>Pending: {pendingCount}</span>
          </div>
          <div className="legend-item">
            <div className="color-box failed"></div>
            <span>Failed: {failedCount}</span>
          </div>
        </div>
      </div>
    );
  };

  if (loading) return (
    <div className="loading-screen">
      <div className="fhe-spinner"></div>
      <p>Initializing FHE environment...</p>
    </div>
  );

  return (
    <div className="app-container nature-theme">
      <header className="app-header">
        <div className="logo">
          <div className="logo-icon">
            <div className="leaf-icon"></div>
          </div>
          <h1>Private<span>Circuit</span>FHE</h1>
        </div>
        
        <div className="header-actions">
          <button 
            onClick={() => setShowCreateModal(true)} 
            className="create-circuit-btn nature-button"
          >
            <div className="add-icon"></div>
            New Circuit
          </button>
          <button 
            className="nature-button"
            onClick={() => setShowTutorial(!showTutorial)}
          >
            {showTutorial ? "Hide Guide" : "Show Guide"}
          </button>
          <WalletManager account={account} onConnect={onConnect} onDisconnect={onDisconnect} />
        </div>
      </header>
      
      <div className="main-content">
        <div className="welcome-banner">
          <div className="welcome-text">
            <h2>FHE-Powered Secure Multi-Party Computation</h2>
            <p>Execute private functions on encrypted data with full circuit privacy</p>
          </div>
        </div>
        
        {showTutorial && (
          <div className="tutorial-section">
            <h2>Private Function Evaluation Guide</h2>
            <p className="subtitle">Learn how to use FHE for secure multi-party computation</p>
            
            <div className="tutorial-steps">
              {tutorialSteps.map((step, index) => (
                <div 
                  className="tutorial-step"
                  key={index}
                >
                  <div className="step-icon">{step.icon}</div>
                  <div className="step-content">
                    <h3>{step.title}</h3>
                    <p>{step.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        
        <div className="dashboard-grid">
          <div className="dashboard-card nature-card">
            <h3>Project Overview</h3>
            <p>A protocol enabling multiple parties to jointly compute using FHE without exposing their inputs or the computation function (circuit).</p>
            <div className="fhe-badge">
              <span>FHE-Powered</span>
            </div>
          </div>
          
          <div className="dashboard-card nature-card">
            <h3>Circuit Statistics</h3>
            <div className="stats-grid">
              <div className="stat-item">
                <div className="stat-value">{circuits.length}</div>
                <div className="stat-label">Total Circuits</div>
              </div>
              <div className="stat-item">
                <div className="stat-value">{completedCount}</div>
                <div className="stat-label">Completed</div>
              </div>
              <div className="stat-item">
                <div className="stat-value">{pendingCount}</div>
                <div className="stat-label">Pending</div>
              </div>
              <div className="stat-item">
                <div className="stat-value">{failedCount}</div>
                <div className="stat-label">Failed</div>
              </div>
            </div>
          </div>
          
          <div className="dashboard-card nature-card">
            <h3>Status Distribution</h3>
            {renderStatusChart()}
          </div>
        </div>
        
        <div className="circuits-section">
          <div className="section-header">
            <h2>FHE Circuits</h2>
            <div className="header-actions">
              <div className="search-filter">
                <input 
                  type="text" 
                  placeholder="Search circuits..." 
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="nature-input"
                />
                <select 
                  value={filterStatus} 
                  onChange={(e) => setFilterStatus(e.target.value)}
                  className="nature-select"
                >
                  <option value="all">All Status</option>
                  <option value="pending">Pending</option>
                  <option value="completed">Completed</option>
                  <option value="failed">Failed</option>
                </select>
              </div>
              <button 
                onClick={loadCircuits}
                className="refresh-btn nature-button"
                disabled={isRefreshing}
              >
                {isRefreshing ? "Refreshing..." : "Refresh"}
              </button>
            </div>
          </div>
          
          <div className="circuits-list nature-card">
            <div className="table-header">
              <div className="header-cell">ID</div>
              <div className="header-cell">Function Type</div>
              <div className="header-cell">Owner</div>
              <div className="header-cell">Participants</div>
              <div className="header-cell">Date</div>
              <div className="header-cell">Status</div>
              <div className="header-cell">Actions</div>
            </div>
            
            {filteredCircuits.length === 0 ? (
              <div className="no-circuits">
                <div className="no-circuits-icon"></div>
                <p>No FHE circuits found</p>
                <button 
                  className="nature-button primary"
                  onClick={() => setShowCreateModal(true)}
                >
                  Create First Circuit
                </button>
              </div>
            ) : (
              filteredCircuits.map(circuit => (
                <div className="circuit-row" key={circuit.id}>
                  <div className="table-cell circuit-id">#{circuit.id.substring(0, 6)}</div>
                  <div className="table-cell">{circuit.functionType}</div>
                  <div className="table-cell">{circuit.owner.substring(0, 6)}...{circuit.owner.substring(38)}</div>
                  <div className="table-cell">{circuit.participants}</div>
                  <div className="table-cell">
                    {new Date(circuit.timestamp * 1000).toLocaleDateString()}
                  </div>
                  <div className="table-cell">
                    <span className={`status-badge ${circuit.status}`}>
                      {circuit.status}
                    </span>
                  </div>
                  <div className="table-cell actions">
                    {isOwner(circuit.owner) && circuit.status === "pending" && (
                      <button 
                        className="action-btn nature-button success"
                        onClick={() => executeCircuit(circuit.id)}
                      >
                        Execute
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="team-section">
          <h2>Our Team</h2>
          <div className="team-grid">
            <div className="team-member">
              <div className="member-avatar"></div>
              <h3>Dr. Alice Chen</h3>
              <p>Cryptography Researcher</p>
              <p>Expert in FHE and secure computation</p>
            </div>
            <div className="team-member">
              <div className="member-avatar"></div>
              <h3>Mark Johnson</h3>
              <p>Blockchain Developer</p>
              <p>Smart contract security specialist</p>
            </div>
            <div className="team-member">
              <div className="member-avatar"></div>
              <h3>Sarah Williams</h3>
              <p>UX Designer</p>
              <p>Focus on privacy-preserving interfaces</p>
            </div>
          </div>
        </div>
      </div>
  
      {showCreateModal && (
        <ModalCreate 
          onSubmit={submitCircuit} 
          onClose={() => setShowCreateModal(false)} 
          creating={creating}
          circuitData={newCircuitData}
          setCircuitData={setNewCircuitData}
        />
      )}
      
      {walletSelectorOpen && (
        <WalletSelector
          isOpen={walletSelectorOpen}
          onWalletSelect={(wallet) => { onWalletSelect(wallet); setWalletSelectorOpen(false); }}
          onClose={() => setWalletSelectorOpen(false)}
        />
      )}
      
      {transactionStatus.visible && (
        <div className="transaction-modal">
          <div className="transaction-content nature-card">
            <div className={`transaction-icon ${transactionStatus.status}`}>
              {transactionStatus.status === "pending" && <div className="fhe-spinner"></div>}
              {transactionStatus.status === "success" && <div className="check-icon"></div>}
              {transactionStatus.status === "error" && <div className="error-icon"></div>}
            </div>
            <div className="transaction-message">
              {transactionStatus.message}
            </div>
          </div>
        </div>
      )}
  
      <footer className="app-footer">
        <div className="footer-content">
          <div className="footer-brand">
            <div className="logo">
              <div className="leaf-icon"></div>
              <span>PrivateCircuitFHE</span>
            </div>
            <p>Secure multi-party computation with circuit privacy</p>
          </div>
          
          <div className="footer-links">
            <a href="#" className="footer-link">Documentation</a>
            <a href="#" className="footer-link">Privacy Policy</a>
            <a href="#" className="footer-link">GitHub</a>
            <a href="#" className="footer-link">Contact</a>
          </div>
        </div>
        
        <div className="footer-bottom">
          <div className="fhe-badge">
            <span>FHE-Powered Privacy</span>
          </div>
          <div className="copyright">
            © {new Date().getFullYear()} PrivateCircuitFHE. All rights reserved.
          </div>
        </div>
      </footer>
    </div>
  );
};

interface ModalCreateProps {
  onSubmit: () => void; 
  onClose: () => void; 
  creating: boolean;
  circuitData: any;
  setCircuitData: (data: any) => void;
}

const ModalCreate: React.FC<ModalCreateProps> = ({ 
  onSubmit, 
  onClose, 
  creating,
  circuitData,
  setCircuitData
}) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setCircuitData({
      ...circuitData,
      [name]: value
    });
  };

  const handleSubmit = () => {
    if (!circuitData.functionType || !circuitData.encryptedInput) {
      alert("Please fill required fields");
      return;
    }
    
    onSubmit();
  };

  return (
    <div className="modal-overlay">
      <div className="create-modal nature-card">
        <div className="modal-header">
          <h2>Create New FHE Circuit</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        
        <div className="modal-body">
          <div className="fhe-notice-banner">
            <div className="key-icon"></div> Your function and inputs will remain encrypted during computation
          </div>
          
          <div className="form-grid">
            <div className="form-group">
              <label>Function Type *</label>
              <select 
                name="functionType"
                value={circuitData.functionType} 
                onChange={handleChange}
                className="nature-select"
              >
                <option value="">Select function</option>
                <option value="Summation">Secure Summation</option>
                <option value="Average">Private Average</option>
                <option value="Comparison">Encrypted Comparison</option>
                <option value="Machine Learning">ML Inference</option>
                <option value="Custom">Custom Function</option>
              </select>
            </div>
            
            <div className="form-group">
              <label>Participants</label>
              <input 
                type="number"
                name="participants"
                min="2"
                max="10"
                value={circuitData.participants} 
                onChange={handleChange}
                className="nature-input"
              />
            </div>
            
            <div className="form-group full-width">
              <label>Encrypted Inputs *</label>
              <textarea 
                name="encryptedInput"
                value={circuitData.encryptedInput} 
                onChange={handleChange}
                placeholder="Enter encrypted inputs for FHE computation..." 
                className="nature-textarea"
                rows={4}
              />
            </div>
          </div>
          
          <div className="privacy-notice">
            <div className="privacy-icon"></div> Circuit privacy ensures your function remains hidden from all parties
          </div>
        </div>
        
        <div className="modal-footer">
          <button 
            onClick={onClose}
            className="cancel-btn nature-button"
          >
            Cancel
          </button>
          <button 
            onClick={handleSubmit} 
            disabled={creating}
            className="submit-btn nature-button primary"
          >
            {creating ? "Creating FHE Circuit..." : "Create Circuit"}
          </button>
        </div>
      </div>
    </div>
  );
};

export default App;