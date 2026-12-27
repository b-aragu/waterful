import { MatchPhase, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '@waterful/shared';

export interface RoomEntry {
  code: string;
  roomId: string;
  isPrivate: boolean;
  phase: MatchPhase;
  playerCount: number;
  maxClients: number;
  createdAt: number;
}

class RoomCodeRegistry {
  private entries = new Map<string, RoomEntry>();

  generateCode(): string {
    for (let attempt = 0; attempt < 200; attempt++) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
        code += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
      }
      if (!this.entries.has(code)) return code;
    }
    throw new Error('Failed to generate a unique room code');
  }

  register(entry: RoomEntry): void {
    this.entries.set(entry.code, entry);
  }

  update(code: string, patch: Partial<Pick<RoomEntry, 'phase' | 'playerCount'>>): void {
    const existing = this.entries.get(code);
    if (!existing) return;
    if (patch.phase !== undefined) existing.phase = patch.phase;
    if (patch.playerCount !== undefined) existing.playerCount = patch.playerCount;
  }

  get(code: string): RoomEntry | undefined {
    return this.entries.get(code.toUpperCase());
  }

  remove(code: string): void {
    this.entries.delete(code);
  }

  size(): number {
    return this.entries.size;
  }

  getStats(): { activeRooms: number; playersOnline: number; waitingPublicRooms: number } {
    let playersOnline = 0;
    let waitingPublicRooms = 0;
    for (const entry of this.entries.values()) {
      playersOnline += entry.playerCount;
      if (!entry.isPrivate && entry.phase === 'waiting' && entry.playerCount < entry.maxClients) {
        waitingPublicRooms++;
      }
    }
    return {
      activeRooms: this.entries.size,
      playersOnline,
      waitingPublicRooms,
    };
  }

  clear(): void {
    this.entries.clear();
  }
}

export const roomRegistry = new RoomCodeRegistry();
