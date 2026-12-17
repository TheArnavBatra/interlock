/** A piece's average colour (sprites and cellColors both provide it). */
export interface Tone { hue: number; sat: number; light: number }

/**
 * "Show pieces" colour groups (spec §3.3). Each puzzle names regions of its art;
 * a piece belongs to a group by where it sits in the picture or by its colour.
 */
export type GroupRule =
  | { by: 'area'; from: number; to: number } // vertical band of the picture, 0 = top
  | { by: 'hue'; from: number; to: number; minSat?: number }
  | { by: 'light'; max?: number; min?: number };

export interface ColorGroup {
  name: string;
  rule: GroupRule;
}

export function inGroup(rule: GroupRule, idx: number, cut: { cols: number; rows: number }, sprite: Tone): boolean {
  if (rule.by === 'area') {
    const mid = (Math.floor(idx / cut.cols) + 0.5) / cut.rows;
    return mid >= rule.from && mid < rule.to;
  }
  if (rule.by === 'hue') {
    const inRange = rule.from <= rule.to
      ? sprite.hue >= rule.from && sprite.hue < rule.to
      : sprite.hue >= rule.from || sprite.hue < rule.to;
    return inRange && sprite.sat >= (rule.minSat ?? 0.15);
  }
  return sprite.light <= (rule.max ?? 1) && sprite.light >= (rule.min ?? 0);
}

/** Groups for a photo without names: split the pieces by their dominant colour family. */
export const PHOTO_GROUPS: ColorGroup[] = [
  { name: 'Warm', rule: { by: 'hue', from: 330, to: 75 } },
  { name: 'Green', rule: { by: 'hue', from: 75, to: 165 } },
  { name: 'Blue', rule: { by: 'hue', from: 165, to: 270 } },
  { name: 'Dark', rule: { by: 'light', max: 0.22 } },
];
