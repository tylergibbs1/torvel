/**
 * What a replay file carries: the floor, the objects on it and where every entity was. The
 * exporter (replay.export) builds it from a run and its layout; the player only draws it, so it
 * holds no engine and computes nothing that could differ from the run.
 */
export interface ReplayData {
  readonly title: string;
  /** One line under the title: scenario, seed, replication, window. */
  readonly subtitle: string;
  /** Run time the player starts at and stops at, ms of model time. */
  readonly fromMs: number;
  readonly toMs: number;
  /** Floor rectangle in metres: everything placed lies inside it. */
  readonly floor: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly depth: number;
  };
  readonly objects: readonly ReplayObject[];
  /** Drawn routes of transport links: entities travelling on one follow it. */
  readonly paths: readonly ReplayPath[];
  /** Named rectangles drawn on the floor (work cells, zones). */
  readonly areas: readonly ReplayArea[];
  /** Stays as the engine's motion log records them; `object` indexes `objects`. */
  readonly stays: ReplayStays;
  /** Resource units walking between objects; `from`/`to` index `objects`. */
  readonly walks: ReplayWalks;
  /** False when the run recorded more stays than the motion bound kept. */
  readonly complete: boolean;
}

export type ReplayRole =
  | "source"
  | "queue"
  | "station"
  | "transport"
  | "sink"
  | "resource"
  | "other";

export interface ReplayObject {
  readonly id: string;
  readonly name: string;
  /** How the player draws it and colours entities inside it. */
  readonly role: ReplayRole;
  /** Centre in metres, rotation in degrees, size in metres. Null: not placed on the floor. */
  readonly placement: {
    readonly x: number;
    readonly y: number;
    readonly rotation: number;
    readonly width: number;
    readonly depth: number;
    readonly height: number;
  } | null;
}

export interface ReplayPath {
  /** Index into `objects` of the transport link. */
  readonly object: number;
  readonly points: readonly { readonly x: number; readonly y: number }[];
}

export interface ReplayArea {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly depth: number;
}

/** Columns, one entry per stay, sorted by `inMs`. -1: not yet (by `toMs`) or none. */
export interface ReplayStays {
  readonly entity: readonly number[];
  readonly object: readonly number[];
  readonly inMs: readonly number[];
  readonly doneMs: readonly number[];
  readonly outMs: readonly number[];
}

export interface ReplayWalks {
  readonly from: readonly number[];
  readonly to: readonly number[];
  readonly startMs: readonly number[];
  readonly endMs: readonly number[];
}
