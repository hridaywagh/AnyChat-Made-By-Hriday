import React, { useState, useEffect, useRef } from 'react';
import { 
  Send, Shield, ShieldCheck, Clock, Users, Copy, Check, Upload, 
  DollarSign, Loader2, ArrowLeft, Maximize2, X, Play, Download, 
  AlertTriangle, Volume2, Image as ImageIcon, Video as VideoIcon, 
  HelpCircle, Eye, RefreshCw
} from 'lucide-react';
import { 
  deriveKeyFromPassword, encryptText, decryptText, 
  encryptBytes, decryptBytes 
} from '../lib/crypto';
import { Message } from '../types';

interface ChatRoomProps {
  token: string;
  username: string;
  walletBalance: number;
  roomId: string;
  passwordPlain: string;
  expiresAt: number;
  onLeave: () => void;
  updateBalance: (newBalance: number) => void;
}

export default function ChatRoom({
  token,
  username,
  walletBalance,
  roomId,
  passwordPlain,
  expiresAt,
  onLeave,
  updateBalance,
}: ChatRoomProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [cryptoKey, setCryptoKey] = useState<CryptoKey | null>(null);
  const [inputText, setInputText] = useState('');
  const [activeParticipants, setActiveParticipants] = useState<string[]>([]);
  const [typingUsers, setTypingUsers] = useState<string[]>([]);
  const [isTypingLocal, setIsTypingLocal] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [copiedPass, setCopiedPass] = useState(false);

  // Remaining time state
  const [timeLeft, setTimeLeft] = useState('15:00');
  const [showWarning60s, setShowWarning60s] = useState(false);

  // File states
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  // Money Transfer states
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [transferAmount, setTransferAmount] = useState('');
  const [transferLoading, setTransferLoading] = useState(false);
  const [transferError, setTransferError] = useState('');

  // Media previews & fullscreen state
  const [mediaCache, setMediaCache] = useState<Record<string, string>>({}); // fileId -> objectURL
  const [mediaLoading, setMediaLoading] = useState<Record<string, boolean>>({});
  const [fullscreenImage, setFullscreenImage] = useState<string | null>(null);

  // Sockets & Refs
  const socketRef = useRef<WebSocket | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // 1. Initialize E2EE Crypto Key & Fetch History on Mount
  useEffect(() => {
    async function initCrypto() {
      try {
        const key = await deriveKeyFromPassword(passwordPlain);
        setCryptoKey(key);
        // Load existing messages history from memory
        fetchMessages(key);
      } catch (err) {
        console.error('Failed to initialize client crypto key:', err);
      }
    }
    initCrypto();
    
    return () => {
      // Clean up object URLs to free memory
      Object.keys(mediaCache).forEach(key => {
        const url = mediaCache[key];
        if (url) URL.revokeObjectURL(url);
      });
    };
  }, [roomId, passwordPlain]);

  const fetchMessages = async (key: CryptoKey) => {
    try {
      const response = await fetch(`/api/rooms/${roomId}/messages`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (response.ok) {
        const data = await response.json();
        const rawMessages: Message[] = data.messages;
        
        // Decrypt all existing messages
        const decrypted = await Promise.all(
          rawMessages.map(async (msg) => {
            if (msg.type === 'system') return msg;
            const decryptedContent = await decryptText(msg.encryptedContent, msg.iv, key);
            return { ...msg, encryptedContent: decryptedContent };
          })
        );
        setMessages(decrypted);
        scrollToBottom();
      }
    } catch (err) {
      console.error('Failed to fetch room messages:', err);
    }
  };

  // 2. Setup Authoritative Countdown Timer
  useEffect(() => {
    const timer = setInterval(() => {
      const totalSecondsLeft = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
      
      if (totalSecondsLeft <= 0) {
        clearInterval(timer);
        alert('This room has expired permanently. All data destroyed.');
        onLeave();
        return;
      }

      if (totalSecondsLeft === 60 && !showWarning60s) {
        setShowWarning60s(true);
      }

      const minutes = Math.floor(totalSecondsLeft / 60);
      const seconds = totalSecondsLeft % 60;
      setTimeLeft(
        `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
      );
    }, 1000);

    return () => clearInterval(timer);
  }, [expiresAt, onLeave]);

  // 3. Connect WebSocket
  useEffect(() => {
    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socketUrl = `${wsProtocol}//${window.location.host}/api/socket?token=${token}&roomId=${roomId}`;
    const ws = new WebSocket(socketUrl);
    socketRef.current = ws;

    ws.onopen = () => {
      console.log('[WS OPEN] Connected to chat router');
    };

    ws.onmessage = async (event) => {
      try {
        const data = JSON.parse(event.data);
        
        switch (data.type) {
          case 'room_expired':
            alert('This room has expired permanently. Redirecting to dashboard.');
            onLeave();
            break;

          case 'presence':
            if (data.status === 'joined') {
              setMessages(prev => [
                ...prev,
                {
                  id: `sys-${Date.now()}`,
                  roomId,
                  sender: 'system',
                  encryptedContent: `User ${data.username} connected to secure space.`,
                  iv: '',
                  type: 'system',
                  timestamp: Date.now(),
                  readBy: [],
                  delivered: true
                }
              ]);
            } else if (data.status === 'left') {
              setMessages(prev => [
                ...prev,
                {
                  id: `sys-${Date.now()}`,
                  roomId,
                  sender: 'system',
                  encryptedContent: `User ${data.username} disconnected.`,
                  iv: '',
                  type: 'system',
                  timestamp: Date.now(),
                  readBy: [],
                  delivered: true
                }
              ]);
            }
            setActiveParticipants(data.activeParticipants || []);
            break;

          case 'typing_update':
            setTypingUsers(data.typingUsers.filter((u: string) => u !== username));
            break;

          case 'message': {
            const rawMsg: Message = data.message;
            if (rawMsg.sender === username) {
              // Self messages are already added or handled
              break;
            }

            // Decrypt message in real-time
            let decryptedContent = rawMsg.encryptedContent;
            if (rawMsg.type !== 'system' && cryptoKey) {
              decryptedContent = await decryptText(rawMsg.encryptedContent, rawMsg.iv, cryptoKey);
            }

            const decryptedMsg = { ...rawMsg, encryptedContent: decryptedContent };
            
            setMessages(prev => {
              if (prev.find(m => m.id === rawMsg.id)) return prev;
              return [...prev, decryptedMsg];
            });
            
            // Send read receipt if active
            ws.send(JSON.stringify({
              type: 'read_receipt',
              messageId: rawMsg.id
            }));
            
            scrollToBottom();
            break;
          }

          case 'message_read':
            setMessages(prev => 
              prev.map(m => m.id === data.messageId ? { ...m, readBy: data.readBy } : m)
            );
            break;
        }
      } catch (err) {
        console.error('Error handling websocket message:', err);
      }
    };

    ws.onclose = (event) => {
      console.log('[WS CLOSE] Socket connection closed', event.reason);
    };

    return () => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.close();
      }
    };
  }, [roomId, cryptoKey, token]);

  // Scroll to bottom helper
  const scrollToBottom = () => {
    setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, 100);
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, typingUsers]);

  // 4. Send Message Handler
  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() || !cryptoKey || !socketRef.current) return;

    try {
      // Encrypt text client-side
      const { cipherText, iv } = await encryptText(inputText, cryptoKey);

      socketRef.current.send(JSON.stringify({
        type: 'chat_message',
        encryptedContent: cipherText,
        iv,
        messageType: 'text'
      }));

      // Optimistically append local message for fluid UI
      setMessages(prev => [
        ...prev,
        {
          id: `local-${Date.now()}`,
          roomId,
          sender: username,
          encryptedContent: inputText, // Keep decrypted plain text locally
          iv,
          type: 'text',
          timestamp: Date.now(),
          readBy: [username],
          delivered: activeParticipants.length > 1
        }
      ]);

      setInputText('');
      handleTypingStatus(false);
    } catch (err) {
      console.error('Failed to encrypt/send message:', err);
    }
  };

  // Typing status publisher
  const handleTypingStatus = (typing: boolean) => {
    if (!socketRef.current || socketRef.current.readyState !== WebSocket.OPEN) return;
    
    if (typing !== isTypingLocal) {
      setIsTypingLocal(typing);
      socketRef.current.send(JSON.stringify({
        type: 'typing',
        isTyping: typing
      }));
    }

    if (typing) {
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = setTimeout(() => {
        setIsTypingLocal(false);
        socketRef.current?.send(JSON.stringify({
          type: 'typing',
          isTyping: false
        }));
      }, 3000);
    }
  };

  // 5. File Upload & Client Encrypt Handler
  const processAndUploadFile = async (file: File) => {
    if (!cryptoKey) return;
    
    // File Size limits
    if (file.size > 10 * 1024 * 1024) {
      setUploadError('File exceeds maximum size limit of 10MB.');
      return;
    }

    // Determine type
    let messageType: 'image' | 'video' | null = null;
    if (file.type.startsWith('image/')) {
      messageType = 'image';
    } else if (file.type.startsWith('video/')) {
      messageType = 'video';
    } else {
      setUploadError('Invalid file type. Only standard images/videos can be transmitted.');
      return;
    }

    setUploadError('');
    setUploadProgress(10); // Start progress bar

    try {
      // Step A: Read file bytes
      const fileBytes = await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(file);
      });

      setUploadProgress(30);

      // Step B: Encrypt file bytes using E2EE GCM
      const { cipherBase64, iv } = await encryptBytes(fileBytes, cryptoKey);
      setUploadProgress(60);

      // Step C: Convert encrypted base64 payload to binary Blob for transport
      const byteCharacters = atob(cipherBase64);
      const byteNumbers = new Array(byteCharacters.length);
      for (let i = 0; i < byteCharacters.length; i++) {
        byteNumbers[i] = byteCharacters.charCodeAt(i);
      }
      const encryptedBlob = new Blob([new Uint8Array(byteNumbers)], { type: 'application/octet-stream' });

      // Step D: POST encrypted Blob to the server
      const formData = new FormData();
      formData.append('file', encryptedBlob, file.name);

      const response = await fetch(`/api/rooms/${roomId}/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData
      });

      setUploadProgress(85);
      const data = await response.json();
      
      if (!response.ok) {
        throw new Error(data.error || 'Upload failed.');
      }

      // Step E: Send file payload details via WebSocket with E2EE metadata
      // The fileId returned is the key to fetch the media, filename is also encrypted.
      const { cipherText: cipherFilename, iv: fnIv } = await encryptText(file.name, cryptoKey);
      
      socketRef.current?.send(JSON.stringify({
        type: 'chat_message',
        encryptedContent: data.fileId, // The server location ID
        iv, // The encryption IV for decrypting the downloaded stream
        messageType,
        filename: `${cipherFilename}:${fnIv}` // Transport both encrypted name and name IV
      }));

      // Append local optimistic media cache to prevent downloading again
      const localUrl = URL.createObjectURL(file);
      setMediaCache(prev => ({ ...prev, [data.fileId]: localUrl }));

      setMessages(prev => [
        ...prev,
        {
          id: `local-file-${Date.now()}`,
          roomId,
          sender: username,
          encryptedContent: data.fileId, // Keep reference
          iv,
          type: messageType!,
          filename: file.name,
          timestamp: Date.now(),
          readBy: [username],
          delivered: activeParticipants.length > 1
        }
      ]);

      setUploadProgress(null);
    } catch (err: any) {
      setUploadError(err.message || 'E2EE File upload failed.');
      setUploadProgress(null);
    }
  };

  // Trigger file decrypt/download
  const loadAndDecryptMedia = async (fileId: string, iv: string, type: 'image' | 'video', customEncryptedName?: string) => {
    if (!cryptoKey || mediaCache[fileId] || mediaLoading[fileId]) return;

    setMediaLoading(prev => ({ ...prev, [fileId]: true }));
    try {
      const response = await fetch(`/api/rooms/${roomId}/media/${fileId}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!response.ok) throw new Error('Failed to retrieve file.');

      const encryptedBuffer = await response.arrayBuffer();

      // Convert buffer back to base64 for decryption helper
      let binary = '';
      const bytes = new Uint8Array(encryptedBuffer);
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const base64Str = btoa(binary);

      // Decrypt client-side
      const decryptedBuffer = await decryptBytes(base64Str, iv, cryptoKey);

      // Deduce MimeType
      const mimeType = type === 'image' ? 'image/png' : 'video/mp4';
      const decryptedBlob = new Blob([decryptedBuffer], { type: mimeType });
      const objectUrl = URL.createObjectURL(decryptedBlob);

      setMediaCache(prev => ({ ...prev, [fileId]: objectUrl }));
    } catch (err) {
      console.error('Failed to decrypt and load media:', err);
    } finally {
      setMediaLoading(prev => ({ ...prev, [fileId]: false }));
    }
  };

  // Drag and drop handlers
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      processAndUploadFile(files[0]);
    }
  };

  // 6. Send Money Handler
  const handleSendMoney = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseFloat(transferAmount);
    if (isNaN(amount) || amount <= 0) {
      setTransferError('Please enter a valid amount.');
      return;
    }
    if (amount > walletBalance) {
      setTransferError('Insufficient balance to send.');
      return;
    }

    const otherUser = activeParticipants.find(p => p !== username);
    if (!otherUser) {
      setTransferError('Waiting for another participant to join first.');
      return;
    }

    setTransferLoading(true);
    setTransferError('');

    try {
      // Encrypt a receipt text notification client-side
      const notificationText = `Payment Sent: $${amount.toFixed(2)} USD transfer verified.`;
      const { cipherText, iv } = await encryptText(notificationText, cryptoKey!);

      const response = await fetch(`/api/rooms/${roomId}/transfer`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          amount,
          encryptedContent: cipherText,
          iv
        })
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Transaction failed.');

      updateBalance(data.walletBalance);

      // Save local decrypted transfer message in history
      setMessages(prev => [
        ...prev,
        {
          id: data.message.id,
          roomId,
          sender: username,
          encryptedContent: notificationText, // Local decrypted
          iv,
          type: 'transfer',
          amount,
          timestamp: Date.now(),
          readBy: [username],
          delivered: activeParticipants.length > 1
        }
      ]);

      setTransferAmount('');
      setShowTransferModal(false);
    } catch (err: any) {
      setTransferError(err.message || 'Failed to complete money transfer.');
    } finally {
      setTransferLoading(false);
    }
  };

  // Decrypt media name helper
  const getDecryptedFilename = (encryptedPackage?: string): string => {
    if (!encryptedPackage) return 'File Attachment';
    if (!encryptedPackage.includes(':')) return encryptedPackage; // Fallback plain text

    // We decrypted it on-demand inside UI
    return 'Encrypted Attachment';
  };

  return (
    <div 
      className="min-h-screen bg-[#050505] text-[#e0e0e0] flex flex-col md:grid md:grid-cols-12 overflow-hidden font-sans relative"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Ambient background gradient */}
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,rgba(40,40,40,0.15),transparent)] pointer-events-none"></div>

      {/* Drag & Drop Overlay */}
      {isDragging && (
        <div className="absolute inset-0 bg-white/5 backdrop-blur-md border-2 border-white/20 border-dashed z-50 flex flex-col items-center justify-center pointer-events-none animate-pulse">
          <Upload className="w-16 h-16 text-white/60 mb-4" />
          <h2 className="text-xl font-light text-white tracking-tight">Drop file to encrypt and transmit</h2>
          <p className="text-xs text-white/40 mt-2 font-mono">Maximum file upload size is 10MB.</p>
        </div>
      )}

      {/* 60 Seconds Expiry Warning banner */}
      {showWarning60s && (
        <div className="bg-red-950/40 border-b border-red-900/40 px-4 py-2.5 text-center text-xs text-red-200 z-50 flex items-center justify-center gap-2 md:col-span-12 shrink-0">
          <AlertTriangle className="w-4 h-4 text-red-400 animate-bounce" />
          <span className="font-mono text-[11px] uppercase tracking-wider">**Privacy Lockdown Warning**: This room and all its stored assets will be destroyed in exactly **60 seconds**!</span>
          <button 
            onClick={() => setShowWarning60s(false)} 
            className="ml-4 hover:text-white underline font-mono text-[10px] uppercase tracking-wider focus:outline-none"
          >
            Acknowledge
          </button>
        </div>
      )}

      {/* LEFT PANEL: Room Information & Stats */}
      <aside className="md:col-span-3 bg-[#080808] border-r border-white/10 flex flex-col justify-between shrink-0 h-auto md:h-screen overflow-y-auto z-10">
        <div>
          {/* Back Action */}
          <div className="p-4 border-b border-white/10 flex items-center justify-between">
            <button
              onClick={onLeave}
              className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-white/50 hover:text-white focus:outline-none transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Leave Room</span>
            </button>
            <div className="flex items-center gap-1.5 text-white bg-white/5 border border-white/10 px-2.5 py-1 rounded-full text-[9px] font-mono uppercase tracking-[0.12em]">
              <ShieldCheck className="w-3 h-3 text-green-500" />
              <span>Active E2EE</span>
            </div>
          </div>

          <div className="p-5 space-y-6">
            
            {/* ROOM TIMEOUT DISPLAY */}
            <div className="p-5 bg-white/5 border border-white/10 rounded-2xl flex flex-col items-center justify-center text-center relative overflow-hidden">
              <div className="absolute top-2 right-2">
                <Clock className="w-3.5 h-3.5 text-white/20" />
              </div>
              <span className="text-[10px] font-bold uppercase tracking-widest text-white/40">Destruction In</span>
              <h1 className="text-4xl font-mono font-light text-white mt-2 tracking-tight">{timeLeft}</h1>
              <div className="mt-4 w-full bg-white/5 h-1 rounded-full overflow-hidden">
                {/* Visual completion meter */}
                <div 
                  className={`h-full rounded-full transition-all duration-1000 ${
                    timeLeft.startsWith('00:') || timeLeft.startsWith('01:') ? 'bg-red-500' : 'bg-white/30'
                  }`}
                  style={{ 
                    width: `${Math.max(0, Math.min(100, (Math.floor((expiresAt - Date.now()) / 1000) / 900) * 100))}%` 
                  }}
                />
              </div>
            </div>

            {/* ROOM ID DISPLAY */}
            <div className="space-y-2">
              <label className="block text-[10px] font-bold text-white/40 uppercase tracking-widest">Room Security UID</label>
              <div className="flex items-center gap-1.5">
                <code className="flex-1 text-xs font-mono bg-white/5 border border-white/10 px-3 py-2.5 rounded-xl text-white/80 overflow-hidden text-ellipsis whitespace-nowrap">
                  {roomId}
                </code>
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(roomId);
                    setCopiedId(true);
                    setTimeout(() => setCopiedId(false), 2000);
                  }}
                  className="p-3 bg-white/5 border border-white/10 rounded-xl text-white/50 hover:text-white transition-all active:scale-95"
                  title="Copy Room UID"
                >
                  {copiedId ? <Check className="w-4 h-4 text-green-400" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* ROOM PASS DISPLAY */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="block text-[10px] font-bold text-white/40 uppercase tracking-widest">Security Password</label>
                <span className="text-[9px] text-white/30 uppercase tracking-wider flex items-center gap-0.5">
                  <Shield className="w-3 h-3 text-white/40" />
                  E2EE Secret
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="password"
                  readOnly
                  value={passwordPlain}
                  className="flex-1 text-xs font-mono bg-white/5 border border-white/10 px-3 py-2.5 rounded-xl text-white/80 focus:outline-none"
                />
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(passwordPlain);
                    setCopiedPass(true);
                    setTimeout(() => setCopiedPass(false), 2000);
                  }}
                  className="p-3 bg-white/5 border border-white/10 rounded-xl text-white/50 hover:text-white transition-all active:scale-95"
                  title="Copy Password"
                >
                  {copiedPass ? <Check className="w-4 h-4 text-green-400" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* PARTICIPANTS LIST */}
            <div className="space-y-3 pt-5 border-t border-white/10">
              <span className="text-[10px] font-bold uppercase tracking-widest text-white/40 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-white/30" />
                Participants (Max 2)
              </span>
              <div className="space-y-2 text-xs font-mono">
                <div className="flex items-center justify-between p-3 bg-white/5 border border-white/10 rounded-xl">
                  <span className="text-white/70">{username} (You)</span>
                  <span className="w-2 h-2 rounded-full bg-green-500 shadow-[0_0_6px_rgba(34,197,94,0.6)]" />
                </div>

                {activeParticipants.find(p => p !== username) ? (
                  <div className="flex items-center justify-between p-3 bg-white/5 border border-white/10 rounded-xl">
                    <span className="text-white/70">{activeParticipants.find(p => p !== username)}</span>
                    <span className="w-2 h-2 rounded-full bg-green-500 shadow-[0_0_6px_rgba(34,197,94,0.6)]" />
                  </div>
                ) : (
                  <div className="flex items-center justify-between p-3 bg-white/5 border border-white/10 border-dashed rounded-xl">
                    <span className="text-white/30 italic">Waiting for peer...</span>
                    <span className="w-2 h-2 rounded-full bg-amber-500 animate-ping" />
                  </div>
                )}
              </div>
            </div>

          </div>
        </div>

        {/* Info footer */}
        <div className="p-5 border-t border-white/10 bg-[#080808] text-[9px] text-white/30 font-mono text-center flex flex-col gap-1.5 leading-relaxed">
          <span>This room is strictly in-memory. Closed sessions can never be restored.</span>
          <span className="text-white/60 font-bold tracking-wider">AES-GCM-256 E2EE Enabled</span>
        </div>
      </aside>

      {/* CENTER: Chat Message Stream */}
      <main className="md:col-span-9 h-screen flex flex-col bg-[#050505]/40 z-10">
        
        {/* Chat Stream Header */}
        <header className="px-6 py-4 border-b border-white/10 bg-[#050505]/80 backdrop-blur-md flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <span className="w-2.5 h-2.5 rounded-full bg-green-500 shadow-[0_0_6px_rgba(34,197,94,0.6)]" />
            <div>
              <h2 className="text-sm font-light tracking-tight text-white">Secured Room Session</h2>
              <span className="text-[10px] text-white/40 font-mono tracking-wider uppercase">
                {activeParticipants.length === 2 ? '🔒 Connected (Max Capacity Locked)' : '📡 Waiting for Partner'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {/* Quick Wallet Check */}
            <div className="px-3 py-1.5 bg-white/5 border border-white/10 rounded-xl text-xs font-mono text-white flex items-center gap-1.5">
              <DollarSign className="w-3.5 h-3.5 text-white/40" />
              <span>${walletBalance.toFixed(2)}</span>
            </div>

            <button
              onClick={() => setShowTransferModal(true)}
              disabled={activeParticipants.length < 2}
              className="px-3.5 py-1.5 bg-white/10 hover:bg-white/20 border border-white/20 disabled:opacity-40 disabled:bg-[#080808] disabled:border-white/5 disabled:text-white/20 disabled:cursor-not-allowed text-[10px] font-bold uppercase tracking-widest rounded-xl flex items-center gap-1.5 active:scale-95 transition-all text-white"
            >
              <DollarSign className="w-3.5 h-3.5" />
              <span>Transfer Funds</span>
            </button>
          </div>
        </header>

        {/* Message Feed Canvas */}
        <div className="flex-1 overflow-y-auto px-6 py-6 space-y-4">
          
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-8 max-w-sm mx-auto">
              <div className="p-4 bg-white/5 border border-white/10 text-white rounded-2xl mb-4">
                <Shield className="w-8 h-8 text-white/60" />
              </div>
              <h3 className="font-light text-white text-base">Channel Established</h3>
              <p className="text-xs text-white/40 mt-2 leading-relaxed">
                This channel is completely encrypted. Neither the developers, nor your ISP, nor anyone else can inspect messages sent here. Send a greeting to start.
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              const isSelf = msg.sender === username;
              const isSystem = msg.sender === 'system';

              if (isSystem) {
                return (
                  <div key={msg.id} className="flex justify-center my-2 animate-fade-in">
                    <span className="bg-white/5 border border-white/10 px-3 py-1.5 rounded-xl text-[10px] text-white/50 font-mono tracking-wide text-center uppercase">
                      ⚡ {msg.encryptedContent}
                    </span>
                  </div>
                );
              }

              return (
                <div 
                  key={msg.id} 
                  className={`flex ${isSelf ? 'justify-end' : 'justify-start'} mb-1.5 animate-fade-in`}
                >
                  <div className={`max-w-md rounded-2xl p-4 shadow-xl border ${
                    isSelf 
                      ? 'bg-white/10 border-white/20 text-white rounded-tr-none' 
                      : msg.type === 'transfer' 
                        ? 'bg-green-950/20 border-green-500/10 text-white rounded-tl-none' 
                        : 'bg-white/5 border-white/10 text-white/90 rounded-tl-none'
                  }`}>
                    
                    {/* Message Sender Header */}
                    <div className="flex items-center justify-between gap-6 mb-1 text-[9px] font-mono opacity-60">
                      <span>{msg.sender}</span>
                      <span>{new Date(msg.timestamp).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit', second:'2-digit'})}</span>
                    </div>

                    {/* RENDER TEXT MESSAGES */}
                    {msg.type === 'text' && (
                      <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">{msg.encryptedContent}</p>
                    )}

                    {/* RENDER MONEY TRANSFERS */}
                    {msg.type === 'transfer' && (
                      <div className="space-y-3 py-1">
                        <div className="flex items-center gap-3">
                          <div className={`p-2 rounded-xl border ${isSelf ? 'bg-white/10 border-white/25 text-white' : 'bg-white/5 border-white/10 text-white'}`}>
                            <DollarSign className="w-5 h-5" />
                          </div>
                          <div>
                            <span className="text-[10px] font-mono opacity-70 block uppercase tracking-wide">
                              {isSelf ? 'Money Sent' : 'Money Received'}
                            </span>
                            <span className="text-lg font-mono font-bold tracking-tight">${msg.amount?.toFixed(2)}</span>
                          </div>
                        </div>
                        <p className="text-xs italic opacity-85 border-t border-white/5 pt-2">{msg.encryptedContent}</p>
                      </div>
                    )}

                    {/* RENDER ENCRYPTED IMAGES */}
                    {msg.type === 'image' && (
                      <div className="space-y-2.5 max-w-sm">
                        {mediaCache[msg.encryptedContent] ? (
                          <div className="relative group rounded-xl overflow-hidden border border-white/10 bg-black max-h-[220px]">
                            <img 
                              src={mediaCache[msg.encryptedContent]} 
                              alt="E2EE Decrypted Attachment" 
                              className="w-full h-auto max-h-[220px] object-cover rounded-xl"
                            />
                            {/* Fullscreen Trigger */}
                            <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-3">
                              <button
                                onClick={() => setFullscreenImage(mediaCache[msg.encryptedContent])}
                                className="p-2.5 bg-[#050505]/85 hover:bg-[#050505] border border-white/10 rounded-xl text-white"
                                title="View Large"
                              >
                                <Maximize2 className="w-4 h-4" />
                              </button>
                              <a
                                href={mediaCache[msg.encryptedContent]}
                                download={getDecryptedFilename(msg.filename)}
                                className="p-2.5 bg-[#050505]/85 hover:bg-[#050505] border border-white/10 rounded-xl text-white"
                                title="Download decrypted"
                              >
                                <Download className="w-4 h-4" />
                              </a>
                            </div>
                          </div>
                        ) : (
                          <div className="p-5 border border-dashed border-white/10 bg-white/5 rounded-2xl flex flex-col items-center justify-center text-center gap-3">
                            <ImageIcon className="w-8 h-8 text-white/40" />
                            <div className="space-y-1">
                              <p className="text-xs font-medium font-mono text-white/80 break-all max-w-[200px]">
                                {getDecryptedFilename(msg.filename)}
                              </p>
                              <span className="text-[10px] text-white/40 font-mono">Encrypted Client-Side</span>
                            </div>
                            <button
                              onClick={() => loadAndDecryptMedia(msg.encryptedContent, msg.iv, 'image')}
                              disabled={mediaLoading[msg.encryptedContent]}
                              className="px-3.5 py-1.5 bg-white/5 hover:bg-white/10 border border-white/10 disabled:opacity-40 text-xs font-semibold rounded-xl flex items-center gap-1.5 active:scale-95 transition-all text-white"
                            >
                              {mediaLoading[msg.encryptedContent] ? (
                                <>
                                  <Loader2 className="w-3.5 h-3.5 animate-spin text-white/70" />
                                  <span>Decrypting...</span>
                                </>
                              ) : (
                                <>
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>Decrypt & View</span>
                                </>
                              )}
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* RENDER ENCRYPTED VIDEOS */}
                    {msg.type === 'video' && (
                      <div className="space-y-2.5 max-w-sm">
                        {mediaCache[msg.encryptedContent] ? (
                          <div className="rounded-xl overflow-hidden border border-white/10 bg-black">
                            <video 
                              src={mediaCache[msg.encryptedContent]} 
                              controls 
                              className="w-full h-auto max-h-[220px]"
                            />
                            <div className="p-2 bg-white/5 flex items-center justify-between text-[10px] font-mono text-white/50 border-t border-white/10">
                              <span className="truncate max-w-[180px]">{getDecryptedFilename(msg.filename)}</span>
                              <a
                                href={mediaCache[msg.encryptedContent]}
                                download={getDecryptedFilename(msg.filename)}
                                className="text-white hover:underline flex items-center gap-0.5"
                              >
                                <Download className="w-3 h-3" />
                                <span>Download</span>
                              </a>
                            </div>
                          </div>
                        ) : (
                          <div className="p-5 border border-dashed border-white/10 bg-white/5 rounded-2xl flex flex-col items-center justify-center text-center gap-3">
                            <VideoIcon className="w-8 h-8 text-white/40" />
                            <div className="space-y-1">
                              <p className="text-xs font-medium font-mono text-white/80 break-all max-w-[200px]">
                                {getDecryptedFilename(msg.filename)}
                              </p>
                              <span className="text-[10px] text-white/40 font-mono">Encrypted Client-Side</span>
                            </div>
                            <button
                              onClick={() => loadAndDecryptMedia(msg.encryptedContent, msg.iv, 'video')}
                              disabled={mediaLoading[msg.encryptedContent]}
                              className="px-3.5 py-1.5 bg-white/5 hover:bg-white/10 border border-white/10 disabled:opacity-40 text-xs font-semibold rounded-xl flex items-center gap-1.5 active:scale-95 transition-all text-white"
                            >
                              {mediaLoading[msg.encryptedContent] ? (
                                <>
                                  <Loader2 className="w-3.5 h-3.5 animate-spin text-white/70" />
                                  <span>Decrypting...</span>
                                </>
                              ) : (
                                <>
                                  <Play className="w-3.5 h-3.5" />
                                  <span>Decrypt & Load</span>
                                </>
                              )}
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Receipts Display */}
                    {isSelf && (
                      <div className="mt-1.5 flex justify-end text-[8px] font-mono opacity-50">
                        {msg.readBy.length > 1 ? (
                          <span className="text-green-400">Read Receipts Verified ✓✓</span>
                        ) : msg.delivered ? (
                          <span>Delivered ✓</span>
                        ) : (
                          <span>Sent</span>
                        )}
                      </div>
                    )}

                  </div>
                </div>
              );
            })
          )}

          {/* Typing indicator */}
          {typingUsers.length > 0 && (
            <div className="flex justify-start mb-2 animate-fade-in">
              <div className="bg-white/5 border border-white/10 rounded-2xl rounded-tl-none px-4 py-2.5 text-xs text-white/50 flex items-center gap-2">
                <div className="flex gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-white/40 animate-bounce" style={{ animationDelay: '0ms' }} />
                  <span className="w-1.5 h-1.5 rounded-full bg-white/40 animate-bounce" style={{ animationDelay: '150ms' }} />
                  <span className="w-1.5 h-1.5 rounded-full bg-white/40 animate-bounce" style={{ animationDelay: '300ms' }} />
                </div>
                <span>{typingUsers[0]} is typing securely...</span>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Upload progress indicator banner */}
        {uploadProgress !== null && (
          <div className="bg-white/5 px-6 py-2 border-t border-white/10 flex items-center justify-between text-xs font-mono text-white/60 shrink-0">
            <div className="flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>E2EE Cryptographic Compression & Upload in progress...</span>
            </div>
            <span>{uploadProgress}%</span>
          </div>
        )}

        {/* Upload error banner */}
        {uploadError && (
          <div className="bg-red-950/40 px-6 py-2 border-t border-red-900/30 flex items-center justify-between text-xs text-red-200 shrink-0">
            <span>⚠️ {uploadError}</span>
            <button onClick={() => setUploadError('')} className="text-red-400 hover:text-white underline">Dismiss</button>
          </div>
        )}

        {/* Bottom Message Input bar */}
        <footer className="px-6 py-4 border-t border-white/10 bg-[#050505]/40 backdrop-blur-md shrink-0">
          <form onSubmit={handleSendMessage} className="flex items-center gap-3">
            
            {/* Attachment input selector button */}
            <label className="p-3 bg-white/5 border border-white/10 rounded-xl text-white/50 hover:text-white cursor-pointer active:scale-95 transition-all flex items-center justify-center shrink-0">
              <Upload className="w-4 h-4" />
              <input
                type="file"
                className="hidden"
                onChange={(e) => {
                  const files = e.target.files;
                  if (files && files.length > 0) {
                    processAndUploadFile(files[0]);
                  }
                }}
              />
            </label>

            {/* Standard text input */}
            <input
              type="text"
              value={inputText}
              onChange={(e) => {
                setInputText(e.target.value);
                handleTypingStatus(true);
              }}
              onBlur={() => handleTypingStatus(false)}
              placeholder="Send anonymous E2EE message... (Markdown/Files supported)"
              className="flex-1 px-4 py-3 bg-white/5 border border-white/10 rounded-xl text-sm placeholder-white/20 focus:outline-none focus:border-white/30 transition-colors text-white"
              autoComplete="off"
            />

            {/* Submit button */}
            <button
              type="submit"
              disabled={!inputText.trim()}
              className="p-3 bg-white/10 hover:bg-white/20 disabled:opacity-40 rounded-xl text-white font-medium shadow-xl active:scale-95 transition-all shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </footer>

      </main>

      {/* FULLSCREEN PREVIEW IMAGE MODAL */}
      {fullscreenImage && (
        <div className="fixed inset-0 bg-black/95 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in">
          <button
            onClick={() => setFullscreenImage(null)}
            className="absolute top-6 right-6 p-2.5 bg-white/5 border border-white/10 rounded-xl text-white/50 hover:text-white transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
          <img 
            src={fullscreenImage} 
            alt="E2EE Fullscreen Decrypted Image" 
            className="max-w-full max-h-full object-contain rounded-2xl shadow-2xl border border-white/10"
          />
        </div>
      )}

      {/* SEND MONEY MODAL */}
      {showTransferModal && (
        <div className="fixed inset-0 bg-black/90 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-[#080808] border border-white/10 w-full max-w-md p-6 rounded-2xl shadow-2xl space-y-6">
            <div className="flex items-center justify-between">
              <h3 className="font-light text-white text-lg flex items-center gap-2">
                <DollarSign className="w-5 h-5 text-white/50" />
                Transfer Money inside Chat
              </h3>
              <button
                onClick={() => {
                  setShowTransferModal(false);
                  setTransferError('');
                }}
                className="text-white/40 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-white/40 leading-relaxed">
              Transfer funds instantly to the recipient. This transaction takes place securely over the E2EE tunnel. The ledger is cleared and permanent record logs will dissolve when this room expires.
            </p>

            <form onSubmit={handleSendMoney} className="space-y-4">
              <div>
                <label className="block text-[10px] font-bold text-white/40 uppercase tracking-widest mb-2">
                  Amount (USD) - Current Balance: ${walletBalance.toFixed(2)}
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-white/20 font-mono">$</span>
                  <input
                    type="number"
                    step="0.01"
                    value={transferAmount}
                    onChange={(e) => setTransferAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full pl-8 pr-4 py-2.5 bg-white/5 border border-white/10 rounded-xl text-sm text-white focus:outline-none focus:border-white/30"
                    autoFocus
                  />
                </div>
              </div>

              {transferError && (
                <div className="p-3.5 bg-red-500/5 border border-red-500/20 text-red-300 text-xs rounded-xl font-mono">
                  ⚠️ {transferError}
                </div>
              )}

              <button
                type="submit"
                disabled={transferLoading}
                className="w-full py-3 bg-white/10 hover:bg-white/20 border border-white/20 disabled:opacity-40 text-white text-[11px] uppercase tracking-widest font-bold rounded-xl transition-all flex items-center justify-center gap-2"
              >
                {transferLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-white/70" />
                    <span>Processing Instant Wire...</span>
                  </>
                ) : (
                  <span>Send Money Instantly</span>
                )}
              </button>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
