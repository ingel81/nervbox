export type ChatMessageType = 'text' | 'gif' | 'shekel-transaction' | 'remix';

export interface ChatMessage {
  id?: number;
  userId: number;
  username: string;
  message: string;
  messageType?: ChatMessageType;
  gifUrl?: string;
  createdAt: string;
}
