// Client-side End-to-End Encryption (E2EE) utilities using Web Crypto API.
// Plaintext room password is kept strictly client-side and used to derive the AES key.

// Helper to convert ArrayBuffer to Hex string
function bufferToHex(buffer: ArrayBuffer): string {
  const hashArray = Array.from(new Uint8Array(buffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

// Helper to convert ArrayBuffer to Base64
function bufferToBase64(buffer: ArrayBuffer): string {
  let binary = '';
  const bytes = new Uint8Array(buffer);
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary);
}

// Helper to convert Base64 to ArrayBuffer
function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binaryString = window.atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes.buffer;
}

// SHA-256 hashing helper
export async function hashRoomPassword(password: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(password);
  const hashBuffer = await window.crypto.subtle.digest('SHA-256', data);
  return bufferToHex(hashBuffer);
}

// Derive a secure CryptoKey from a password using Web Crypto
export async function deriveKeyFromPassword(password: string): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const data = encoder.encode(password + "_E2EE_SALT_KEY"); // Salt key to distinguish from auth hash
  const hashBuffer = await window.crypto.subtle.digest('SHA-256', data);
  
  return window.crypto.subtle.importKey(
    'raw',
    hashBuffer,
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt']
  );
}

// Encrypt plain text using derived key
export async function encryptText(text: string, key: CryptoKey): Promise<{ cipherText: string; iv: string }> {
  const encoder = new TextEncoder();
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  
  const encryptedBuffer = await window.crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: iv
    },
    key,
    encoder.encode(text)
  );
  
  return {
    cipherText: bufferToBase64(encryptedBuffer),
    iv: bufferToHex(iv.buffer)
  };
}

// Decrypt text using derived key
export async function decryptText(cipherText: string, ivHex: string, key: CryptoKey): Promise<string> {
  try {
    const encryptedBuffer = base64ToArrayBuffer(cipherText);
    const ivBytes = new Uint8Array(
      ivHex.match(/.{1,2}/g)!.map(byte => parseInt(byte, 16))
    );
    
    const decryptedBuffer = await window.crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: ivBytes
      },
      key,
      encryptedBuffer
    );
    
    const decoder = new TextDecoder();
    return decoder.decode(decryptedBuffer);
  } catch (error) {
    console.error('Failed to decrypt text message:', error);
    return '[Decryption Failed: Incorrect Key or Corrupted Message]';
  }
}

// Encrypt ArrayBuffer (for file attachments)
export async function encryptBytes(buffer: ArrayBuffer, key: CryptoKey): Promise<{ cipherBase64: string; iv: string }> {
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  
  const encryptedBuffer = await window.crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: iv
    },
    key,
    buffer
  );
  
  return {
    cipherBase64: bufferToBase64(encryptedBuffer),
    iv: bufferToHex(iv.buffer)
  };
}

// Decrypt ArrayBuffer (for file attachments)
export async function decryptBytes(cipherBase64: string, ivHex: string, key: CryptoKey): Promise<ArrayBuffer> {
  const encryptedBuffer = base64ToArrayBuffer(cipherBase64);
  const ivBytes = new Uint8Array(
    ivHex.match(/.{1,2}/g)!.map(byte => parseInt(byte, 16))
  );
  
  return window.crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: ivBytes
    },
    key,
    encryptedBuffer
  );
}
