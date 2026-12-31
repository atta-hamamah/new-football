// Wire format. First byte = message type. Rare lobby messages are JSON; the two
// hot messages (inputs 60/s, snapshots 60/s) are compact binary.

import { MAX_BEND } from '../match/swipe';
import type { Input, Team } from '../match/types';

export const PROTOCOL_VERSION = 16;

export const enum Msg {
  Hello = 1,
  Welcome = 2,
  Lobby = 3,
  Team = 4,
  Start = 5,
  Input = 6,
  Snap = 7,
  Bye = 8,
  /** A player picks what their team plays (any time, also mid-match). */
  Tactics = 9,
  /** A player opens or closes the pause menu; and the host tells everybody who has it open. */
  Pause = 10,
  Paused = 11,
}

export interface LobbyPlayer {
  slot: number;
  name: string;
  team: Team;
}

/** Whose tactics a team kicks off with: the player who has been in the game longest. */
export function captainOf(players: readonly LobbyPlayer[], team: Team): LobbyPlayer | undefined {
  return players.filter((p) => p.team === team).sort((a, b) => a.slot - b.slot)[0];
}

export interface HelloMsg {
  name: string;
  version: number;
}
export interface WelcomeMsg {
  slot: number;
}
export interface LobbyMsg {
  players: LobbyPlayer[];
  hostName: string;
  started: boolean;
}
export interface TeamMsg {
  team: Team;
}
export interface StartMsg {
  duration: number;
  players: LobbyPlayer[];
}
export interface ByeMsg {
  /** See farewell.ts; older versions only send the words. */
  code?: string;
  reason: string;
}
export interface PauseMsg {
  on: boolean;
}
export interface PausedMsg {
  by: number[];
}
export interface TacticsMsg {
  style: string;
  attack: string;
  defence: string;
  extras: readonly string[];
}

const enc = new TextEncoder();
const dec = new TextDecoder();

export function encodeJson(type: Msg, body: unknown): Uint8Array {
  const json = enc.encode(JSON.stringify(body));
  const out = new Uint8Array(1 + json.length);
  out[0] = type;
  out.set(json, 1);
  return out;
}

export function decodeJson<T>(data: Uint8Array): T {
  return JSON.parse(dec.decode(data.subarray(1))) as T;
}

export function msgType(data: Uint8Array): Msg {
  return data[0] as Msg;
}

/** The furthest from the middle, and the highest, a penalty can be aimed (m): fits a byte with centimetres to spare. */
export const AIM_X = 4.6;
export const AIM_Y = 3.2;

const clampByte = (v: number) => Math.max(-127, Math.min(127, Math.round(v * 127)));

export function encodeInput(inp: Input): Uint8Array {
  const out = new Uint8Array(10);
  const dv = new DataView(out.buffer);
  out[0] = Msg.Input;
  dv.setInt8(1, clampByte(inp.mx));
  dv.setInt8(2, clampByte(inp.my));
  out[3] = (inp.pass ? 1 : 0) | (inp.shoot ? 2 : 0) | (inp.long ? 4 : 0) | (inp.through ? 8 : 0) | (inp.fever ? 16 : 0);
  dv.setInt8(4, inp.dive);
  dv.setInt8(5, clampByte(inp.ax / AIM_X));
  dv.setInt8(6, clampByte(inp.ay / AIM_Y));
  dv.setInt8(7, clampByte(inp.sx));
  dv.setInt8(8, clampByte(inp.sy));
  dv.setInt8(9, clampByte(inp.bend / MAX_BEND));
  return out;
}

export function decodeInput(data: Uint8Array): Input {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let mx = dv.getInt8(1) / 127;
  let my = dv.getInt8(2) / 127;
  // Re-normalise so "pushed to the edge" survives the 8-bit rounding.
  const mag = Math.hypot(mx, my);
  if (mag > 0.985) {
    mx /= mag;
    my /= mag;
  }
  return {
    mx,
    my,
    pass: (data[3] & 1) !== 0,
    shoot: (data[3] & 2) !== 0,
    long: (data[3] & 4) !== 0,
    through: (data[3] & 8) !== 0,
    fever: (data[3] & 16) !== 0,
    dive: dv.getInt8(4),
    ax: (dv.getInt8(5) / 127) * AIM_X,
    ay: (dv.getInt8(6) / 127) * AIM_Y,
    sx: dv.getInt8(7) / 127,
    sy: dv.getInt8(8) / 127,
    bend: (dv.getInt8(9) / 127) * MAX_BEND,
  };
}

export function encodeSnap(floats: Float32Array): Uint8Array {
  const out = new Uint8Array(4 + floats.byteLength);
  out[0] = Msg.Snap;
  out.set(new Uint8Array(floats.buffer, floats.byteOffset, floats.byteLength), 4);
  return out;
}

export function decodeSnapFloats(data: Uint8Array): Float32Array {
  // Copy into an aligned buffer (the incoming view may be at any byte offset).
  const bytes = data.slice(4);
  return new Float32Array(bytes.buffer, 0, bytes.byteLength / 4);
}
