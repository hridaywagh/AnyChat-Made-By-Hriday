import React, { useState } from 'react';
import { Shield, Eye, EyeOff, User, Lock, AlertTriangle } from 'lucide-react';

interface AuthProps {
  onAuthSuccess: (token: string, username: string, balance: number) => void;
}

export default function Auth({ onAuthSuccess }: AuthProps) {
  const [isRegister, setIsRegister] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const validateForm = () => {
    if (!username.trim() || !password) {
      setError('All fields are required.');
      return false;
    }
    if (username.trim().length < 3) {
      setError('Username must be at least 3 characters.');
      return false;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return false;
    }
    if (isRegister && password !== confirmPassword) {
      setError('Passwords do not match.');
      return false;
    }
    setError('');
    return true;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateForm()) return;

    setLoading(true);
    setError('');

    const url = isRegister ? '/api/auth/register' : '/api/auth/login';

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });

      const contentType = response.headers.get('content-type');
      let data: any = {};

      if (contentType && contentType.includes('application/json')) {
        data = await response.json();
      } else {
        const text = await response.text();
        // If it looks like HTML (staring with <), it's likely a generic proxy or server error page
        if (text.trim().startsWith('<') || text.includes('<!DOCTYPE') || text.includes('The page cannot be found')) {
          throw new Error('The gateway or server is currently initializing or unreachable. Please try again in a moment.');
        }
        throw new Error(text || `Server responded with status ${response.status}`);
      }

      if (!response.ok) {
        throw new Error(data.error || 'Something went wrong.');
      }

      onAuthSuccess(data.token, data.username, data.walletBalance);
    } catch (err: any) {
      setError(err.message || 'Authentication failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#050505] text-[#e0e0e0] px-4 font-sans relative overflow-hidden">
      {/* Ambient background grid pattern or radial glow */}
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,rgba(40,40,40,0.15),transparent)] pointer-events-none"></div>

      <div className="w-full max-w-md bg-[#080808] border border-white/10 rounded-2xl p-8 shadow-2xl relative overflow-hidden transition-all duration-300 z-10">
        
        {/* Top Minimal Status Indicator */}
        <div className="flex items-center gap-3 mb-8 justify-center">
          <div className="w-2.5 h-2.5 rounded-full bg-green-500 shadow-[0_0_8px_rgba(34,197,94,0.6)] animate-pulse"></div>
          <span className="text-[10px] font-bold tracking-[0.2em] uppercase text-white/50">Secure Access Gateway v4.2</span>
        </div>

        <div className="flex flex-col items-center mb-8">
          <h1 className="text-xl font-light tracking-tight text-white">
            {isRegister ? 'Register Cryptographic Node' : 'Initialize Channel Session'}
          </h1>
          <p className="text-[11px] text-white/40 mt-2 text-center uppercase tracking-wide">
            {isRegister
              ? 'Zero-metadata account creation. No identifiers stored.'
              : 'Enter authorization keys to connect.'}
          </p>
        </div>

        {error && (
          <div className="mb-6 p-4 bg-red-500/5 border border-red-500/20 text-red-400 text-xs rounded-xl flex items-start gap-3">
            <AlertTriangle className="w-4 h-4 shrink-0 text-red-500" />
            <span className="font-mono">{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label className="block text-[10px] uppercase tracking-widest text-white/40 mb-1.5 font-medium">
              Username ID
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-white/30">
                <User className="w-4 h-4" />
              </span>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="E.g. anon-agent-77"
                className="w-full pl-10 pr-4 py-3 bg-white/5 border border-white/10 rounded-xl text-sm text-white placeholder-white/20 focus:outline-none focus:border-white/30 transition-all"
                autoComplete="off"
              />
            </div>
          </div>

          <div>
            <label className="block text-[10px] uppercase tracking-widest text-white/40 mb-1.5 font-medium">
              Passkey Certificate
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-white/30">
                <Lock className="w-4 h-4" />
              </span>
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="w-full pl-10 pr-10 py-3 bg-white/5 border border-white/10 rounded-xl text-sm text-white placeholder-white/20 focus:outline-none focus:border-white/30 transition-all"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-white/30 hover:text-white transition-colors"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {isRegister && (
            <div>
              <label className="block text-[10px] uppercase tracking-widest text-white/40 mb-1.5 font-medium">
                Verify Passkey
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-white/30">
                  <Lock className="w-4 h-4" />
                </span>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter verification password"
                  className="w-full pl-10 pr-4 py-3 bg-white/5 border border-white/10 rounded-xl text-sm text-white placeholder-white/20 focus:outline-none focus:border-white/30 transition-all"
                />
              </div>
            </div>
          )}

          {/* Privacy Notification Block */}
          <div className="p-4 bg-white/5 border border-white/10 text-white/60 text-xs rounded-xl space-y-2">
            <span className="font-semibold text-[10px] tracking-wider uppercase text-white/80 block flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-white/50" />
              NON-RECOVERABLE PROTOCOL
            </span>
            <p className="leading-relaxed text-white/50">
              Credentials are client-hashed. There are no backup logs, database backups, or email options. If lost, your channel balance is permanently incinerated.
            </p>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 bg-white/10 hover:bg-white/20 border border-white/20 disabled:opacity-40 text-white text-[11px] uppercase tracking-widest font-bold rounded-xl transition-all"
          >
            {loading ? 'Validating Signatures...' : isRegister ? 'Establish Credentials' : 'Authorize Node Connection'}
          </button>
        </form>

        <div className="mt-6 text-center text-xs border-t border-white/5 pt-5 flex items-center justify-between">
          <span className="text-white/40">
            {isRegister ? 'Node registered?' : 'Need private node?'}
          </span>{' '}
          <button
            onClick={() => {
              setIsRegister(!isRegister);
              setError('');
              setPassword('');
              setConfirmPassword('');
            }}
            className="text-white hover:text-white/80 font-bold uppercase tracking-wider text-[10px] transition-colors"
          >
            {isRegister ? 'Authorize Sign In' : 'Generate Identity'}
          </button>
        </div>
      </div>
    </div>
  );
}
