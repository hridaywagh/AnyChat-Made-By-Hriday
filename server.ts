import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { WebSocket, WebSocketServer } from 'ws';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import crypto from 'crypto';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Ensure folders exist
const DATA_DIR = path.join(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const UPLOADS_DIR = path.join(process.cwd(), 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const USERS_FILE = path.join(DATA_DIR, 'users.json');
if (!fs.existsSync(USERS_FILE)) {
  fs.writeFileSync(USERS_FILE, JSON.stringify([]));
}

// Memory databases
interface Session {
  token: string;
  userId: string;
  username: string;
  expiresAt: number;
}

interface DBUser {
  id: string;
  username: string;
  passwordHash: string;
  walletBalance: number;
}

interface Room {
  uid: string;
  creatorId: string;
  passwordHash: string; // SHA-256 room auth hash
  createdAt: number;
  expiresAt: number;
  participants: string[]; // usernames
}

interface Message {
  id: string;
  roomId: string;
  sender: string;
  encryptedContent: string;
  iv: string;
  type: 'text' | 'image' | 'video' | 'system' | 'transfer';
  filename?: string;
  amount?: number;
  timestamp: number;
  readBy: string[];
  delivered: boolean;
}

interface RoomState {
  room: Room;
  messages: Message[];
  sockets: Map<string, WebSocket>; // username -> WebSocket
  typingUsers: Set<string>; // usernames
}

const activeRooms = new Map<string, RoomState>();
const activeSessions = new Map<string, Session>(); // token -> Session

// Load users from persistent file
function getUsers(): DBUser[] {
  try {
    const data = fs.readFileSync(USERS_FILE, 'utf8');
    return JSON.parse(data);
  } catch (error) {
    console.error('Failed to read users file:', error);
    return [];
  }
}

// Save users to persistent file
function saveUsers(users: DBUser[]): void {
  try {
    fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
  } catch (error) {
    console.error('Failed to save users file:', error);
  }
}

// Express setup
const app = express();
app.use(express.json());

// Simple Rate Limiting Middleware
const ipRequestCounts = new Map<string, { count: number; resetTime: number }>();
const rateLimitMiddleware = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  const ip = (req.headers['x-forwarded-for'] as string) || req.socket.remoteAddress || '127.0.0.1';
  const now = Date.now();
  const limitWindow = 60000; // 1 minute
  const maxRequests = 100;

  const rateData = ipRequestCounts.get(ip);
  if (!rateData || now > rateData.resetTime) {
    ipRequestCounts.set(ip, { count: 1, resetTime: now + limitWindow });
    next();
  } else {
    rateData.count++;
    if (rateData.count > maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please try again in a minute.' });
    } else {
      next();
    }
  }
};
app.use(rateLimitMiddleware);

// Get User from Token Helper
function getUserFromToken(req: express.Request): DBUser | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.split(' ')[1];
  const session = activeSessions.get(token);
  if (!session || Date.now() > session.expiresAt) {
    if (session) activeSessions.delete(token);
    return null;
  }
  
  const users = getUsers();
  return users.find(u => u.id === session.userId) || null;
}

// Multer Storage Configuration (for uploading encrypted files)
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const { roomId } = req.params;
    const roomPath = path.join(UPLOADS_DIR, roomId);
    if (!fs.existsSync(roomPath)) {
      fs.mkdirSync(roomPath, { recursive: true });
    }
    cb(null, roomPath);
  },
  filename: (req, file, cb) => {
    const fileId = crypto.randomUUID();
    cb(null, fileId);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
  fileFilter: (req, file, cb) => {
    // Basic file validation
    const allowedTypes = [
      'image/jpeg', 'image/png', 'image/gif', 'image/webp',
      'video/mp4', 'video/webm', 'video/quicktime', 'application/octet-stream' // octet-stream for encrypted blobs
    ];
    if (allowedTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type. Only standard images/videos or encrypted files are allowed.'));
    }
  }
});

// API Routes

// Registration Endpoint
app.post('/api/auth/register', (req, res) => {
  const { username, password } = req.body;
  
  if (!username || !password) {
    res.status(400).json({ error: 'Username and password are required.' });
    return;
  }
  
  const trimmedUser = username.trim();
  if (trimmedUser.length < 3) {
    res.status(400).json({ error: 'Username must be at least 3 characters long.' });
    return;
  }
  
  if (password.length < 6) {
    res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    return;
  }
  
  const users = getUsers();
  if (users.find(u => u.username.toLowerCase() === trimmedUser.toLowerCase())) {
    res.status(400).json({ error: 'Username is already taken.' });
    return;
  }
  
  const passwordHash = bcrypt.hashSync(password, 10);
  const newUser: DBUser = {
    id: crypto.randomUUID(),
    username: trimmedUser,
    passwordHash,
    walletBalance: 0.00
  };
  
  users.push(newUser);
  saveUsers(users);
  
  // Create Session
  const token = crypto.randomBytes(32).toString('hex');
  const session: Session = {
    token,
    userId: newUser.id,
    username: newUser.username,
    expiresAt: Date.now() + 24 * 60 * 60 * 1000 // 24 hours
  };
  activeSessions.set(token, session);
  
  res.json({
    token,
    username: newUser.username,
    walletBalance: newUser.walletBalance
  });
});

// Login Endpoint
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    res.status(400).json({ error: 'Username and password are required.' });
    return;
  }
  
  const users = getUsers();
  const user = users.find(u => u.username.toLowerCase() === username.trim().toLowerCase());
  
  if (!user || !bcrypt.compareSync(password, user.passwordHash)) {
    res.status(401).json({ error: 'Invalid username or password.' });
    return;
  }
  
  const token = crypto.randomBytes(32).toString('hex');
  const session: Session = {
    token,
    userId: user.id,
    username: user.username,
    expiresAt: Date.now() + 24 * 60 * 60 * 1000
  };
  activeSessions.set(token, session);
  
  res.json({
    token,
    username: user.username,
    walletBalance: user.walletBalance
  });
});

// Logout Endpoint
app.post('/api/auth/logout', (req, res) => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.split(' ')[1];
    activeSessions.delete(token);
  }
  res.json({ success: true });
});

// User Profile & Balance Endpoint
app.get('/api/user/profile', (req, res) => {
  const user = getUserFromToken(req);
  if (!user) {
    res.status(401).json({ error: 'Unauthorized.' });
    return;
  }
  res.json({
    username: user.username,
    walletBalance: user.walletBalance
  });
});

// Add Wallet Funds Endpoint (simulating payment gateway gateway)
app.post('/api/wallet/deposit', (req, res) => {
  const user = getUserFromToken(req);
  if (!user) {
    res.status(401).json({ error: 'Unauthorized.' });
    return;
  }
  
  const amount = parseFloat(req.body.amount);
  if (isNaN(amount) || amount <= 0) {
    res.status(400).json({ error: 'Invalid deposit amount.' });
    return;
  }
  
  const users = getUsers();
  const dbUser = users.find(u => u.id === user.id);
  if (dbUser) {
    dbUser.walletBalance = parseFloat((dbUser.walletBalance + amount).toFixed(2));
    saveUsers(users);
    res.json({ walletBalance: dbUser.walletBalance });
  } else {
    res.status(404).json({ error: 'User not found.' });
  }
});

// Withdraw Wallet Funds Endpoint (destroys historical logs instantly upon execution)
app.post('/api/wallet/withdraw', (req, res) => {
  const user = getUserFromToken(req);
  if (!user) {
    res.status(401).json({ error: 'Unauthorized.' });
    return;
  }
  
  const amount = parseFloat(req.body.amount);
  if (isNaN(amount) || amount <= 0) {
    res.status(400).json({ error: 'Invalid withdrawal amount.' });
    return;
  }
  
  const users = getUsers();
  const dbUser = users.find(u => u.id === user.id);
  if (!dbUser) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  
  if (dbUser.walletBalance < amount) {
    res.status(400).json({ error: 'Insufficient wallet balance.' });
    return;
  }
  
  dbUser.walletBalance = parseFloat((dbUser.walletBalance - amount).toFixed(2));
  saveUsers(users);
  
  // Note: We maintain NO separate withdrawal transaction history tables or log lists. 
  // Everything is fully clear-on-complete.
  res.json({ walletBalance: dbUser.walletBalance, message: 'Withdrawal successful. Transaction logs cleared.' });
});

// Create Room Endpoint
app.post('/api/rooms/create', (req, res) => {
  const user = getUserFromToken(req);
  if (!user) {
    res.status(401).json({ error: 'Unauthorized.' });
    return;
  }
  
  const { passwordHash } = req.body;
  if (!passwordHash) {
    res.status(400).json({ error: 'Room auth hash is required.' });
    return;
  }
  
  const roomId = crypto.randomBytes(6).toString('hex').toUpperCase(); // 12 character beautiful secure hex code
  const now = Date.now();
  const expiresAt = now + 15 * 60 * 1000; // exactly 15 minutes hardcoded
  
  const newRoom: Room = {
    uid: roomId,
    creatorId: user.id,
    passwordHash,
    createdAt: now,
    expiresAt,
    participants: [user.username]
  };
  
  activeRooms.set(roomId, {
    room: newRoom,
    messages: [],
    sockets: new Map(),
    typingUsers: new Set()
  });
  
  // Automatically schedule standard destruction
  setTimeout(() => destroyRoom(roomId), 15 * 60 * 1000);
  
  res.json({ roomId, expiresAt });
});

// Join Room Endpoint
app.post('/api/rooms/join', (req, res) => {
  const user = getUserFromToken(req);
  if (!user) {
    res.status(401).json({ error: 'Unauthorized.' });
    return;
  }
  
  const { roomId, passwordHash } = req.body;
  if (!roomId || !passwordHash) {
    res.status(400).json({ error: 'Room ID and auth hash are required.' });
    return;
  }
  
  const roomState = activeRooms.get(roomId.toUpperCase());
  if (!roomState || Date.now() > roomState.room.expiresAt) {
    res.status(404).json({ error: 'Room not found or expired.' });
    return;
  }
  
  // Verify Room Password Hash
  if (roomState.room.passwordHash !== passwordHash) {
    res.status(401).json({ error: 'Incorrect Room Password.' });
    return;
  }
  
  // Check two participant limits
  const isAlreadyParticipant = roomState.room.participants.includes(user.username);
  if (!isAlreadyParticipant) {
    if (roomState.room.participants.length >= 2) {
      res.status(403).json({ error: 'Room is locked. Exactly 2 participants allowed.' });
      return;
    }
    roomState.room.participants.push(user.username);
  }
  
  res.json({
    roomId: roomState.room.uid,
    expiresAt: roomState.room.expiresAt,
    participants: roomState.room.participants
  });
});

// Get Messages History (strictly for verified active participants to reload during active sessions)
app.get('/api/rooms/:roomId/messages', (req, res) => {
  const user = getUserFromToken(req);
  if (!user) {
    res.status(401).json({ error: 'Unauthorized.' });
    return;
  }
  
  const { roomId } = req.params;
  const roomState = activeRooms.get(roomId.toUpperCase());
  if (!roomState || Date.now() > roomState.room.expiresAt) {
    res.status(404).json({ error: 'Room not found or expired.' });
    return;
  }
  
  if (!roomState.room.participants.includes(user.username)) {
    res.status(403).json({ error: 'Access Denied: You are not a participant of this room.' });
    return;
  }
  
  res.json({ messages: roomState.messages });
});

// Send Money Instantly Inside Chat Room
app.post('/api/rooms/:roomId/transfer', (req, res) => {
  const user = getUserFromToken(req);
  if (!user) {
    res.status(401).json({ error: 'Unauthorized.' });
    return;
  }
  
  const { roomId } = req.params;
  const amount = parseFloat(req.body.amount);
  const { encryptedContent, iv } = req.body; // E2EE notification payload for chat
  
  if (isNaN(amount) || amount <= 0) {
    res.status(400).json({ error: 'Invalid transfer amount.' });
    return;
  }
  
  if (!encryptedContent || !iv) {
    res.status(400).json({ error: 'Encrypted notification details are required.' });
    return;
  }
  
  const roomState = activeRooms.get(roomId.toUpperCase());
  if (!roomState || Date.now() > roomState.room.expiresAt) {
    res.status(404).json({ error: 'Room not found or expired.' });
    return;
  }
  
  if (!roomState.room.participants.includes(user.username)) {
    res.status(403).json({ error: 'Access Denied: You are not in this room.' });
    return;
  }
  
  const otherParticipantName = roomState.room.participants.find(p => p !== user.username);
  if (!otherParticipantName) {
    res.status(400).json({ error: 'No other participant has joined this room yet.' });
    return;
  }
  
  const users = getUsers();
  const sender = users.find(u => u.id === user.id);
  const recipient = users.find(u => u.username === otherParticipantName);
  
  if (!sender || !recipient) {
    res.status(404).json({ error: 'Sender or recipient not found.' });
    return;
  }
  
  if (sender.walletBalance < amount) {
    res.status(400).json({ error: 'Insufficient wallet balance.' });
    return;
  }
  
  // Update wallet balances
  sender.walletBalance = parseFloat((sender.walletBalance - amount).toFixed(2));
  recipient.walletBalance = parseFloat((recipient.walletBalance + amount).toFixed(2));
  saveUsers(users);
  
  // Inject money transfer message in chat memory (which expires permanently with the room!)
  const transferMessage: Message = {
    id: crypto.randomUUID(),
    roomId: roomState.room.uid,
    sender: sender.username,
    encryptedContent,
    iv,
    type: 'transfer',
    amount,
    timestamp: Date.now(),
    readBy: [sender.username],
    delivered: false
  };
  
  roomState.messages.push(transferMessage);
  
  // Notify participants via WebSocket
  broadcastToRoom(roomState.room.uid, {
    type: 'message',
    message: transferMessage
  });
  
  res.json({
    success: true,
    walletBalance: sender.walletBalance,
    message: transferMessage
  });
});

// File Upload Endpoint
app.post('/api/rooms/:roomId/upload', (req, res, next) => {
  const user = getUserFromToken(req);
  if (!user) {
    res.status(401).json({ error: 'Unauthorized.' });
    return;
  }
  
  const { roomId } = req.params;
  const roomState = activeRooms.get(roomId.toUpperCase());
  if (!roomState || Date.now() > roomState.room.expiresAt) {
    res.status(404).json({ error: 'Room not found or expired.' });
    return;
  }
  
  if (!roomState.room.participants.includes(user.username)) {
    res.status(403).json({ error: 'Access Denied: You are not in this room.' });
    return;
  }
  
  next();
}, upload.single('file'), (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'File upload failed.' });
    return;
  }
  
  // Return the secure, temporary file path identifier
  res.json({
    fileId: req.file.filename,
    originalName: req.file.originalname,
    mimeType: req.file.mimetype
  });
});

// File Fetch Endpoint (Retrieving encrypted media)
app.get('/api/rooms/:roomId/media/:fileId', (req, res) => {
  const user = getUserFromToken(req);
  if (!user) {
    res.status(401).send('Unauthorized.');
    return;
  }
  
  const { roomId, fileId } = req.params;
  const roomState = activeRooms.get(roomId.toUpperCase());
  if (!roomState || Date.now() > roomState.room.expiresAt) {
    res.status(404).send('Room expired.');
    return;
  }
  
  if (!roomState.room.participants.includes(user.username)) {
    res.status(403).send('Forbidden.');
    return;
  }
  
  const filePath = path.join(UPLOADS_DIR, roomState.room.uid, fileId);
  if (!fs.existsSync(filePath)) {
    res.status(404).send('File not found.');
    return;
  }
  
  res.sendFile(filePath);
});

// Permanently wipe out entire room data from memory and filesystem
function destroyRoom(roomId: string): void {
  const normalizedId = roomId.toUpperCase();
  const roomState = activeRooms.get(normalizedId);
  if (!roomState) return;
  
  console.log(`[DESTRUCT TRIGGER] Destroying Chat Room ${normalizedId} permanently...`);
  
  // Notify sockets that room is expiring
  const expireEvent = JSON.stringify({ type: 'room_expired' });
  for (const [username, ws] of roomState.sockets.entries()) {
    try {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(expireEvent);
        ws.close();
      }
    } catch (e) {
      // Ignore
    }
  }
  
  // Delete uploads directory for this room
  const roomUploadsPath = path.join(UPLOADS_DIR, normalizedId);
  try {
    if (fs.existsSync(roomUploadsPath)) {
      fs.rmSync(roomUploadsPath, { recursive: true, force: true });
      console.log(`[DESTRUCT COMPLETE] Wiped media folder for ${normalizedId}`);
    }
  } catch (err) {
    console.error(`Failed to wipe media uploads for room ${normalizedId}:`, err);
  }
  
  // Clear room state from active memory completely
  activeRooms.delete(normalizedId);
  console.log(`[DESTRUCT COMPLETE] Room ${normalizedId} has been completely erased.`);
}

// Global active check for cleanup to catch missed timers
setInterval(() => {
  const now = Date.now();
  for (const [roomId, state] of activeRooms.entries()) {
    if (now > state.room.expiresAt) {
      destroyRoom(roomId);
    }
  }
}, 5000);

// WebSocket Room Broadcasting Helpers
function broadcastToRoom(roomId: string, data: any, excludeUsername?: string): void {
  const state = activeRooms.get(roomId.toUpperCase());
  if (!state) return;
  
  const messageStr = JSON.stringify(data);
  for (const [username, ws] of state.sockets.entries()) {
    if (excludeUsername && username === excludeUsername) continue;
    try {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(messageStr);
      }
    } catch (err) {
      console.error(`Socket broadcast error to ${username}:`, err);
    }
  }
}

// Server Startup and Binding
const server = http.createServer(app);

// WebSocket Setup
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url || '', `http://${request.headers.host}`);
  if (url.pathname === '/api/socket') {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  } else {
    socket.destroy();
  }
});

wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
  const url = new URL(req.url || '', `http://${req.headers.host}`);
  const token = url.searchParams.get('token');
  const roomId = url.searchParams.get('roomId')?.toUpperCase();
  
  if (!token || !roomId) {
    ws.close(4000, 'Missing token or roomId.');
    return;
  }
  
  const session = activeSessions.get(token);
  if (!session || Date.now() > session.expiresAt) {
    ws.close(4001, 'Invalid session token.');
    return;
  }
  
  const roomState = activeRooms.get(roomId);
  if (!roomState || Date.now() > roomState.room.expiresAt) {
    ws.close(4002, 'Room expired or not found.');
    return;
  }
  
  if (!roomState.room.participants.includes(session.username)) {
    ws.close(4003, 'Unauthorized room access.');
    return;
  }
  
  const username = session.username;
  roomState.sockets.set(username, ws);
  
  console.log(`[WS CONNECT] User ${username} connected to Room ${roomId}`);
  
  // Inform everyone user joined
  broadcastToRoom(roomId, {
    type: 'presence',
    username,
    status: 'joined',
    activeParticipants: Array.from(roomState.sockets.keys())
  });
  
  // Send typing users list
  ws.send(JSON.stringify({
    type: 'typing_update',
    typingUsers: Array.from(roomState.typingUsers)
  }));
  
  // WebSocket Message Router
  ws.on('message', (rawMsg: string) => {
    try {
      const data = JSON.parse(rawMsg);
      const nowRoomState = activeRooms.get(roomId);
      if (!nowRoomState || Date.now() > nowRoomState.room.expiresAt) {
        ws.send(JSON.stringify({ type: 'room_expired' }));
        ws.close();
        return;
      }
      
      switch (data.type) {
        case 'chat_message': {
          const { encryptedContent, iv, messageType, filename, amount } = data;
          
          const newMessage: Message = {
            id: crypto.randomUUID(),
            roomId,
            sender: username,
            encryptedContent,
            iv,
            type: messageType || 'text',
            filename,
            amount,
            timestamp: Date.now(),
            readBy: [username],
            delivered: nowRoomState.sockets.size > 1
          };
          
          nowRoomState.messages.push(newMessage);
          
          broadcastToRoom(roomId, {
            type: 'message',
            message: newMessage
          });
          break;
        }
        
        case 'typing': {
          const { isTyping } = data;
          if (isTyping) {
            nowRoomState.typingUsers.add(username);
          } else {
            nowRoomState.typingUsers.delete(username);
          }
          
          broadcastToRoom(roomId, {
            type: 'typing_update',
            typingUsers: Array.from(nowRoomState.typingUsers)
          }, username);
          break;
        }
        
        case 'read_receipt': {
          const { messageId } = data;
          const msg = nowRoomState.messages.find(m => m.id === messageId);
          if (msg && !msg.readBy.includes(username)) {
            msg.readBy.push(username);
            broadcastToRoom(roomId, {
              type: 'message_read',
              messageId,
              readBy: msg.readBy
            });
          }
          break;
        }
        
        case 'ping': {
          ws.send(JSON.stringify({ type: 'pong' }));
          break;
        }
      }
    } catch (err) {
      console.error('WS Message parsing error:', err);
    }
  });
  
  ws.on('close', () => {
    const nowState = activeRooms.get(roomId);
    if (nowState) {
      nowState.sockets.delete(username);
      nowState.typingUsers.delete(username);
      
      console.log(`[WS DISCONNECT] User ${username} disconnected from Room ${roomId}`);
      
      broadcastToRoom(roomId, {
        type: 'presence',
        username,
        status: 'left',
        activeParticipants: Array.from(nowState.sockets.keys())
      });
      
      broadcastToRoom(roomId, {
        type: 'typing_update',
        typingUsers: Array.from(nowState.typingUsers)
      });
    }
  });
  
  ws.on('error', (error) => {
    console.error(`Socket error for ${username}:`, error);
  });
});

// Serve frontend assets
async function startServer() {
  const PORT = 3000;
  
  if (process.env.NODE_ENV !== 'production') {
    // Integrate Vite as Middleware in Dev Mode
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    // Serve Static Assets in Production
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }
  
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`===================================================`);
    console.log(`[SERVER START] Temporary Chat App listening on port ${PORT}`);
    console.log(`===================================================`);
  });
}

startServer();
