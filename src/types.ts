export interface User {
  id: string;
  username: string;
  passwordHash: string;
  walletBalance: number;
}

export interface Room {
  uid: string;
  creatorId: string;
  passwordHash: string; // Hash of the room password for server-side verification
  createdAt: number;
  expiresAt: number;
  participants: string[]; // Usernames of participants (exactly max 2)
}

export interface Message {
  id: string;
  roomId: string;
  sender: string; // Username of sender, or 'system'
  encryptedContent: string; // AES-GCM encrypted content (for text, file URLs, or money payloads)
  iv: string; // IV for GCM decryption
  type: 'text' | 'image' | 'video' | 'system' | 'transfer';
  filename?: string; // Original filename for image/video
  amount?: number; // Amount for money transfers
  timestamp: number;
  readBy: string[]; // Usernames who have read this message
  delivered: boolean;
}

export interface WalletTransaction {
  id: string;
  userId: string;
  type: 'deposit' | 'withdrawal' | 'transfer_send' | 'transfer_receive';
  amount: number;
  roomId?: string; // Empty or deleted when room expires
  timestamp: number;
}
