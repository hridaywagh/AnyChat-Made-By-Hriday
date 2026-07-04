import React, { useState, useEffect } from 'react';
import { LogOut, PlusCircle, ArrowUpRight, Wallet, User, MessageSquare, Plus, ArrowDownLeft, AlertCircle, Coins, ShieldAlert } from 'lucide-react';
import { hashRoomPassword } from '../lib/crypto';

interface DashboardProps {
  token: string;
  username: string;
  walletBalance: number;
  onLogout: () => void;
  onEnterRoom: (roomId: string, passwordPlain: string, role: 'creator' | 'joiner') => void;
  updateBalance: (newBalance: number) => void;
}

export default function Dashboard({
  token,
  username,
  walletBalance,
  onLogout,
  onEnterRoom,
  updateBalance,
}: DashboardProps) {
  const [activeTab, setActiveTab] = useState<'rooms' | 'wallet'>('rooms');
  
  // Room states
  const [roomPassword, setRoomPassword] = useState('');
  const [joinRoomId, setJoinRoomId] = useState('');
  const [joinPassword, setJoinPassword] = useState('');
  const [roomError, setRoomError] = useState('');
  const [roomLoading, setRoomLoading] = useState(false);

  // Wallet states
  const [depositAmount, setDepositAmount] = useState('');
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [walletError, setWalletError] = useState('');
  const [walletSuccess, setWalletSuccess] = useState('');
  const [walletLoading, setWalletLoading] = useState(false);

  // Fetch updated balance on mount
  useEffect(() => {
    fetchProfile();
  }, []);

  const fetchProfile = async () => {
    try {
      const response = await fetch('/api/user/profile', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (response.ok) {
        const data = await response.json();
        updateBalance(data.walletBalance);
      }
    } catch (err) {
      console.error('Failed to load profile:', err);
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roomPassword) {
      setRoomError('A Room Password is required to secure E2EE payloads.');
      return;
    }
    if (roomPassword.length < 4) {
      setRoomError('Room password must be at least 4 characters.');
      return;
    }

    setRoomLoading(true);
    setRoomError('');

    try {
      // Clients never send the raw plaintext password. 
      // Instead, we derive a room auth hash using SHA-256 and transmit that.
      const authHash = await hashRoomPassword(roomPassword);

      const response = await fetch('/api/rooms/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ passwordHash: authHash }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to create room.');
      }

      onEnterRoom(data.roomId, roomPassword, 'creator');
    } catch (err: any) {
      setRoomError(err.message || 'Failed to create room. Please try again.');
    } finally {
      setRoomLoading(false);
    }
  };

  const handleJoinRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinRoomId.trim() || !joinPassword) {
      setRoomError('Both Room ID and Room Password are required to join.');
      return;
    }

    setRoomLoading(true);
    setRoomError('');

    try {
      const authHash = await hashRoomPassword(joinPassword);

      const response = await fetch('/api/rooms/join', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          roomId: joinRoomId.trim().toUpperCase(),
          passwordHash: authHash,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to join room.');
      }

      onEnterRoom(data.roomId, joinPassword, 'joiner');
    } catch (err: any) {
      setRoomError(err.message || 'Access Denied: Incorrect credentials or room is locked.');
    } finally {
      setRoomLoading(false);
    }
  };

  const handleDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseFloat(depositAmount);
    if (isNaN(amount) || amount <= 0) {
      setWalletError('Please enter a valid deposit amount.');
      return;
    }

    setWalletLoading(true);
    setWalletError('');
    setWalletSuccess('');

    try {
      const response = await fetch('/api/wallet/deposit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ amount }),
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Deposit failed.');

      updateBalance(data.walletBalance);
      setWalletSuccess(`Successfully added $${amount.toFixed(2)} to wallet!`);
      setDepositAmount('');
    } catch (err: any) {
      setWalletError(err.message || 'Deposit failed. Please try again.');
    } finally {
      setWalletLoading(false);
    }
  };

  const handleWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseFloat(withdrawAmount);
    if (isNaN(amount) || amount <= 0) {
      setWalletError('Please enter a valid withdrawal amount.');
      return;
    }
    if (amount > walletBalance) {
      setWalletError('Insufficient balance to perform this withdrawal.');
      return;
    }

    setWalletLoading(true);
    setWalletError('');
    setWalletSuccess('');

    try {
      const response = await fetch('/api/wallet/withdraw', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ amount }),
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Withdrawal failed.');

      updateBalance(data.walletBalance);
      setWalletSuccess(`Successfully redeemed $${amount.toFixed(2)}! Internal ledger records destroyed permanently.`);
      setWithdrawAmount('');
    } catch (err: any) {
      setWalletError(err.message || 'Withdrawal failed. Please try again.');
    } finally {
      setWalletLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#050505] text-[#e0e0e0] font-sans flex flex-col relative overflow-hidden">
      {/* Ambient background gradient */}
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,rgba(40,40,40,0.15),transparent)] pointer-events-none"></div>

      {/* Navigation Header */}
      <header className="border-b border-white/10 bg-[#050505]/80 backdrop-blur-md sticky top-0 z-50">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-2.5 h-2.5 rounded-full bg-green-500 shadow-[0_0_8px_rgba(34,197,94,0.6)]"></div>
            <span className="font-mono text-xs uppercase tracking-[0.15em] text-white">Secure Node Gateway</span>
          </div>

          <div className="flex items-center gap-4">
            <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 bg-white/5 border border-white/10 rounded-xl text-xs font-mono text-white/70">
              <User className="w-3.5 h-3.5 text-white/40" />
              <span>{username}</span>
            </div>

            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-white/5 border border-white/10 rounded-xl text-xs font-mono text-white">
              <Wallet className="w-3.5 h-3.5 text-white/40" />
              <span>${walletBalance.toFixed(2)}</span>
            </div>

            <button
              onClick={onLogout}
              className="p-2.5 bg-white/5 border border-white/10 rounded-xl text-white/50 hover:text-white hover:bg-white/10 active:scale-95 transition-all"
              title="Logout"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Workspace Grid */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-8 grid grid-cols-1 md:grid-cols-12 gap-8 z-10">
        
        {/* Left Column - Sidebar controls */}
        <div className="md:col-span-4 space-y-4">
          <div className="bg-[#080808] border border-white/10 rounded-2xl p-2 flex flex-col gap-1.5">
            <button
              onClick={() => setActiveTab('rooms')}
              className={`w-full py-2.5 px-4 rounded-xl text-xs font-bold uppercase tracking-wider flex items-center gap-3 transition-all ${
                activeTab === 'rooms'
                  ? 'bg-white/10 text-white border border-white/20 shadow-xl'
                  : 'text-white/40 hover:text-white hover:bg-white/5 border border-transparent'
              }`}
            >
              <MessageSquare className="w-4 h-4" />
              <span>Chat Rooms</span>
            </button>

            <button
              onClick={() => setActiveTab('wallet')}
              className={`w-full py-2.5 px-4 rounded-xl text-xs font-bold uppercase tracking-wider flex items-center gap-3 transition-all ${
                activeTab === 'wallet'
                  ? 'bg-white/10 text-white border border-white/20 shadow-xl'
                  : 'text-white/40 hover:text-white hover:bg-white/5 border border-transparent'
              }`}
            >
              <Wallet className="w-4 h-4" />
              <span>Secure Wallet</span>
            </button>
          </div>

          {/* Privacy Note Banner */}
          <div className="bg-[#080808] border border-white/10 rounded-2xl p-6 space-y-4">
            <h3 className="text-[11px] font-bold uppercase tracking-widest text-white/50 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-white/40" />
              Anonymity Protocol
            </h3>
            <ul className="text-xs text-white/50 space-y-3.5 list-none">
              <li className="flex items-start gap-2.5 leading-relaxed">
                <span className="text-white/30 font-bold shrink-0">•</span>
                <span>Each chat room exists for <strong className="text-white/80">exactly 15 minutes</strong> before complete data destruction.</span>
              </li>
              <li className="flex items-start gap-2.5 leading-relaxed">
                <span className="text-white/30 font-bold shrink-0">•</span>
                <span>Messages and media are encrypted client-side using End-to-End Encryption (E2EE). The server can never inspect your conversations.</span>
              </li>
              <li className="flex items-start gap-2.5 leading-relaxed">
                <span className="text-white/30 font-bold shrink-0">•</span>
                <span>Once a room expires, all files, messages, passwords, and room transactions are permanently shredded and unrecoverable.</span>
              </li>
            </ul>
          </div>
        </div>

        {/* Right Column - Workspaces */}
        <div className="md:col-span-8">
          
          {/* Active Tab: Rooms */}
          {activeTab === 'rooms' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 h-full items-stretch">
              
              {/* Create Room Box */}
              <div className="bg-[#080808] border border-white/10 rounded-2xl p-6 flex flex-col justify-between h-full">
                <div>
                  <div className="p-3 bg-white/5 border border-white/10 text-white/70 rounded-xl w-fit mb-4">
                    <PlusCircle className="w-5 h-5" />
                  </div>
                  <h2 className="text-base font-light tracking-tight text-white mb-1">Create Private Chat Room</h2>
                  <p className="text-xs text-white/40 mb-6 leading-relaxed">
                    Generate a new room UID. Secure it with a local password to encrypt your conversations client-side.
                  </p>
                </div>

                <form onSubmit={handleCreateRoom} className="space-y-4 mt-auto">
                  <div>
                    <label className="block text-[10px] uppercase tracking-widest text-white/40 mb-1.5 font-medium">
                      Room Security Password
                    </label>
                    <input
                      type="password"
                      value={roomPassword}
                      onChange={(e) => setRoomPassword(e.target.value)}
                      placeholder="Create a password for this room"
                      className="w-full px-3.5 py-2.5 bg-white/5 border border-white/10 rounded-xl text-sm text-white placeholder-white/20 focus:outline-none focus:border-white/30 transition-colors"
                    />
                  </div>

                  {roomError && (
                    <div className="p-3 bg-red-500/5 border border-red-500/20 text-red-400 text-xs rounded-xl flex gap-2">
                      <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />
                      <span className="font-mono">{roomError}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={roomLoading}
                    className="w-full py-3 bg-white/10 hover:bg-white/20 border border-white/20 disabled:opacity-40 text-white text-[11px] uppercase tracking-widest font-bold rounded-xl transition-all"
                  >
                    {roomLoading ? 'Generating Room...' : 'Create Secure Room'}
                  </button>
                </form>
              </div>

              {/* Join Room Box */}
              <div className="bg-[#080808] border border-white/10 rounded-2xl p-6 flex flex-col justify-between h-full">
                <div>
                  <div className="p-3 bg-white/5 border border-white/10 text-white/70 rounded-xl w-fit mb-4">
                    <ArrowUpRight className="w-5 h-5" />
                  </div>
                  <h2 className="text-base font-light tracking-tight text-white mb-1">Join Secure Chat Room</h2>
                  <p className="text-xs text-white/40 mb-6 leading-relaxed">
                    Enter the shared unique Room UID and Room Password to connect with your partner.
                  </p>
                </div>

                <form onSubmit={handleJoinRoom} className="space-y-4 mt-auto">
                  <div className="space-y-3">
                    <div>
                      <label className="block text-[10px] uppercase tracking-widest text-white/40 mb-1.5 font-medium">
                        Room UID
                      </label>
                      <input
                        type="text"
                        value={joinRoomId}
                        onChange={(e) => setJoinRoomId(e.target.value)}
                        placeholder="Enter 12-char unique Room ID"
                        className="w-full px-3.5 py-2.5 bg-white/5 border border-white/10 rounded-xl text-sm text-white placeholder-white/20 focus:outline-none focus:border-white/30 transition-colors uppercase font-mono tracking-wider"
                        autoComplete="off"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] uppercase tracking-widest text-white/40 mb-1.5 font-medium">
                        Room Password
                      </label>
                      <input
                        type="password"
                        value={joinPassword}
                        onChange={(e) => setJoinPassword(e.target.value)}
                        placeholder="Enter room password"
                        className="w-full px-3.5 py-2.5 bg-white/5 border border-white/10 rounded-xl text-sm text-white placeholder-white/20 focus:outline-none focus:border-white/30 transition-colors"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={roomLoading}
                    className="w-full py-3 bg-white/10 hover:bg-white/20 border border-white/20 disabled:opacity-40 text-white text-[11px] uppercase tracking-widest font-bold rounded-xl transition-all"
                  >
                    {roomLoading ? 'Authorizing...' : 'Connect to Room'}
                  </button>
                </form>
              </div>

            </div>
          )}

          {/* Active Tab: Wallet */}
          {activeTab === 'wallet' && (
            <div className="space-y-6">
              
              {/* Wallet Header & Balance */}
              <div className="bg-[#080808] border border-white/10 rounded-2xl p-8 flex flex-col sm:flex-row items-center justify-between gap-6">
                <div className="flex items-center gap-4">
                  <div className="p-3.5 bg-white/5 border border-white/10 text-white rounded-2xl">
                    <Coins className="w-8 h-8 text-white/60" />
                  </div>
                  <div>
                    <span className="text-[10px] text-white/40 font-bold uppercase tracking-widest">Total Available Balance</span>
                    <h2 className="text-3xl font-light text-white tracking-tight mt-1">${walletBalance.toFixed(2)}</h2>
                  </div>
                </div>

                <div className="text-xs text-white/40 max-w-sm text-center sm:text-right leading-relaxed font-mono">
                  Balances are securely bound to your anonymous account on our servers. Active transaction history records are cleared as soon as a session or transaction completes.
                </div>
              </div>

              {/* Deposit & Withdraw Columns */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                
                {/* Add Funds Form */}
                <div className="bg-[#080808] border border-white/10 rounded-2xl p-6">
                  <h3 className="font-light text-white text-base mb-1.5 flex items-center gap-2">
                    <Plus className="w-4 h-4 text-green-500" />
                    Load Wallet Funds
                  </h3>
                  <p className="text-xs text-white/40 mb-6 leading-relaxed">
                    Instantly load mock USD credit into your anonymous wallet balance.
                  </p>

                  <form onSubmit={handleDeposit} className="space-y-4">
                    <div>
                      <label className="block text-[10px] uppercase tracking-widest text-white/40 mb-1.5 font-medium">
                        Amount (USD)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={depositAmount}
                        onChange={(e) => setDepositAmount(e.target.value)}
                        placeholder="0.00"
                        className="w-full px-3.5 py-2.5 bg-white/5 border border-white/10 rounded-xl text-sm text-white placeholder-white/20 focus:outline-none focus:border-white/30 transition-colors"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={walletLoading}
                      className="w-full py-3 bg-white/10 hover:bg-white/20 border border-white/20 disabled:opacity-40 text-white text-[11px] uppercase tracking-widest font-bold rounded-xl transition-all"
                    >
                      {walletLoading ? 'Processing Deposit...' : 'Add Balance Now'}
                    </button>
                  </form>
                </div>

                {/* Redeem / Withdraw Form */}
                <div className="bg-[#080808] border border-white/10 rounded-2xl p-6">
                  <h3 className="font-light text-white text-base mb-1.5 flex items-center gap-2">
                    <ArrowDownLeft className="w-4 h-4 text-red-500" />
                    Redeem & Clear Ledger
                  </h3>
                  <p className="text-xs text-white/40 mb-6 leading-relaxed">
                    Redeem wallet credit. All logs of this withdrawal will be immediately destroyed.
                  </p>

                  <form onSubmit={handleWithdraw} className="space-y-4">
                    <div>
                      <label className="block text-[10px] uppercase tracking-widest text-white/40 mb-1.5 font-medium">
                        Amount (USD)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={withdrawAmount}
                        onChange={(e) => setWithdrawAmount(e.target.value)}
                        placeholder="0.00"
                        className="w-full px-3.5 py-2.5 bg-white/5 border border-white/10 rounded-xl text-sm text-white placeholder-white/20 focus:outline-none focus:border-white/30 transition-colors"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={walletLoading}
                      className="w-full py-3 bg-[#080808] border border-red-900/50 hover:bg-red-950/20 disabled:opacity-40 text-red-500 text-[11px] uppercase tracking-widest font-bold rounded-xl transition-all"
                    >
                      {walletLoading ? 'Processing Payout...' : 'Redeem & Wipe Ledger'}
                    </button>
                  </form>
                </div>

              </div>

              {/* Wallet Notifications */}
              {walletError && (
                <div className="p-4 bg-red-500/5 border border-red-500/20 text-red-400 text-xs rounded-xl flex gap-2">
                  <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />
                  <span className="font-mono">{walletError}</span>
                </div>
              )}

              {walletSuccess && (
                <div className="p-4 bg-green-500/5 border border-green-500/20 text-green-400 text-xs rounded-xl flex gap-2">
                  <AlertCircle className="w-4 h-4 text-green-500 shrink-0" />
                  <span className="font-mono">{walletSuccess}</span>
                </div>
              )}

            </div>
          )}

        </div>

      </main>
    </div>
  );
}
