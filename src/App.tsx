import { useState, useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import Auth from './components/Auth';
import Dashboard from './components/Dashboard';
import ChatRoom from './components/ChatRoom';

interface ActiveRoomInfo {
  roomId: string;
  passwordPlain: string;
  role: 'creator' | 'joiner';
  expiresAt: number;
}

export default function App() {
  const [token, setToken] = useState<string | null>(localStorage.getItem('anon_token'));
  const [username, setUsername] = useState<string | null>(localStorage.getItem('anon_username'));
  const [walletBalance, setWalletBalance] = useState<number>(() => {
    const cached = localStorage.getItem('anon_balance');
    return cached ? parseFloat(cached) : 0;
  });

  const [activeRoom, setActiveRoom] = useState<ActiveRoomInfo | null>(null);

  // Synchronize localStorage
  useEffect(() => {
    if (token) {
      localStorage.setItem('anon_token', token);
    } else {
      localStorage.removeItem('anon_token');
    }
  }, [token]);

  useEffect(() => {
    if (username) {
      localStorage.setItem('anon_username', username);
    } else {
      localStorage.removeItem('anon_username');
    }
  }, [username]);

  useEffect(() => {
    localStorage.setItem('anon_balance', walletBalance.toString());
  }, [walletBalance]);

  const handleAuthSuccess = (newToken: string, newUsername: string, balance: number) => {
    setToken(newToken);
    setUsername(newUsername);
    setWalletBalance(balance);
  };

  const handleLogout = async () => {
    try {
      // Notify the server to destroy the active session
      if (token) {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` }
        });
      }
    } catch (err) {
      console.error('Failed to logout gracefully:', err);
    } finally {
      setToken(null);
      setUsername(null);
      setWalletBalance(0);
      setActiveRoom(null);
      localStorage.clear();
    }
  };

  const handleEnterRoom = (roomId: string, passwordPlain: string, role: 'creator' | 'joiner') => {
    // Rooms automatically last exactly 15 minutes (900,000ms)
    const expiresAt = Date.now() + 15 * 60 * 1000;
    setActiveRoom({
      roomId,
      passwordPlain,
      role,
      expiresAt
    });
  };

  const handleLeaveRoom = () => {
    setActiveRoom(null);
    // Refresh user balance when leaving a room to capture updates
    if (token) {
      fetch('/api/user/profile', {
        headers: { Authorization: `Bearer ${token}` }
      })
      .then(res => res.json())
      .then(data => {
        if (data.walletBalance !== undefined) {
          setWalletBalance(data.walletBalance);
        }
      })
      .catch(err => console.error('Failed to sync balance on leave:', err));
    }
  };

  return (
    <div className="bg-black min-h-screen text-slate-100 font-sans selection:bg-indigo-500/30 selection:text-white">
      <AnimatePresence mode="wait">
        {!token ? (
          <motion.div
            key="auth"
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -15 }}
            transition={{ duration: 0.25, ease: 'easeOut' }}
            className="w-full"
          >
            <Auth onAuthSuccess={handleAuthSuccess} />
          </motion.div>
        ) : activeRoom ? (
          <motion.div
            key="chatroom"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
            className="w-full"
          >
            <ChatRoom
              token={token}
              username={username || ''}
              walletBalance={walletBalance}
              roomId={activeRoom.roomId}
              passwordPlain={activeRoom.passwordPlain}
              expiresAt={activeRoom.expiresAt}
              onLeave={handleLeaveRoom}
              updateBalance={setWalletBalance}
            />
          </motion.div>
        ) : (
          <motion.div
            key="dashboard"
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98 }}
            transition={{ duration: 0.25, ease: 'easeOut' }}
            className="w-full"
          >
            <Dashboard
              token={token}
              username={username || ''}
              walletBalance={walletBalance}
              onLogout={handleLogout}
              onEnterRoom={handleEnterRoom}
              updateBalance={setWalletBalance}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
